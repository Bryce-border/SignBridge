"""Recognize one complete MP4 with the CE-CSL TFNet release, entirely locally."""

import argparse
import json
import sys
from pathlib import Path
from time import perf_counter
from unittest.mock import patch
import unicodedata

import av
import cv2
import numpy as np
import torch
from torch import nn


class WindowedFrameEncoder(nn.Module):
    """Keep all time steps while bounding the spatial backbone's peak memory."""

    def __init__(self, backbone, window):
        super().__init__()
        self.backbone = backbone
        self.window = window

    def forward(self, video):
        # Each of the four motor-attention blocks has four 3-tap temporal
        # convolutions. All other backbone layers have temporal kernel size 1.
        margin = 16
        assert video.shape[0] == 1
        length = video.shape[2]
        features = []
        for start in range(0, length, self.window):
            stop = min(start + self.window, length)
            left, right = max(0, start - margin), min(length, stop + margin)
            chunk = self.backbone(video[:, :, left:right])[0]
            features.append(chunk[start - left:stop - left].contiguous())
        return torch.cat(features), None, None, None


def load_model(repo, checkpoint, window, device):
    if not (repo / "Net.py").is_file():
        raise SystemExit(f"缺少 TFNet 作者源码：{repo}")
    sys.path.insert(0, str(repo.resolve()))
    import DataProcessMoudle
    import Module
    import Net

    label_dir = repo / "data" / "CE-CSL"
    label_files = [label_dir / f"{split}.csv" for split in ("train", "dev", "test")]
    _, _, words = DataProcessMoudle.Word2Id(*label_files, "CE-CSL")
    # Upstream saves a NumPy float64 metric alongside the tensor state dict.
    with torch.serialization.safe_globals([np.core.multiarray.scalar, np.dtype, type(np.dtype("float64"))]):
        state = torch.load(checkpoint, weights_only=True, map_location="cpu", mmap=True)["moduleNet_state_dict"]
    hidden, classes = state["classifier55.weight"].shape
    if classes != len(words):
        raise ValueError(f"分类层有 {classes} 个输出，作者词表有 {len(words)} 个标签")
    # The checkpoint already includes the entire ResNet. Construct the exact
    # upstream backbone without its redundant ImageNet download.
    def backbone():
        return Module.ResNet34MAM(Module.BasicBlock, [3, 4, 6, 3])

    with patch.object(Module, "resnet34MAM", backbone):
        model = Net.moduleNet(hidden, classes, moduleChoice="TFNet", device=device, dataSetName="CE-CSL")
    model.load_state_dict(state, strict=True)
    if window:
        model.conv2d = WindowedFrameEncoder(model.conv2d, window)
    return model.to(device).eval(), words, DataProcessMoudle.collate_fn


def prepare_video(path):
    frames = []
    with av.open(str(path)) as media:
        for frame in media.decode(video=0):
            # Reproduce the author's OpenCV resize + JPEG round trip in memory.
            bgr = cv2.resize(frame.to_ndarray(format="bgr24"), (256, 256))
            ok, jpeg = cv2.imencode(".jpg", bgr)
            if not ok:
                raise ValueError(f"无法编码第 {len(frames) + 1} 帧")
            rgb = cv2.cvtColor(cv2.imdecode(jpeg, cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB)
            frames.append(rgb[16:240, 16:240].copy())
    if not frames:
        raise ValueError(f"未解码到视频帧：{path}")
    return torch.from_numpy(np.stack(frames)).permute(0, 3, 1, 2).float().div_(127.5).sub_(1)


def decode_ctc(logits, width=10):
    """Prefix beam search with separate blank and nonblank masses per prefix."""
    beam = {(): (1., 0.)}
    probabilities = logits.double().softmax(-1)
    top_values, top_indices = probabilities.topk(min(40, logits.shape[-1]), dim=-1)
    for blank, values, indices in zip(probabilities[:, 0].tolist(), top_values.tolist(), top_indices.tolist()):
        # Keep the blank transition explicitly even if blank is outside top-k.
        next_beam = {}
        for prefix, (ends_blank, ends_label) in beam.items():
            total = ends_blank + ends_label
            same = next_beam.setdefault(prefix, [0., 0.])
            same[0] += total * blank
            for label, probability in zip(indices, values):
                if label == 0:
                    continue
                mass = total
                if prefix and prefix[-1] == label:
                    same[1] += ends_label * probability
                    mass = ends_blank
                if mass:
                    extended = next_beam.setdefault(prefix + (label,), [0., 0.])
                    extended[1] += mass * probability
        ranked = sorted(next_beam, key=lambda p: sum(next_beam[p]), reverse=True)[:width]
        scale = sum(next_beam[ranked[0]])
        beam = {p: (next_beam[p][0] / scale, next_beam[p][1] / scale) for p in ranked}
    return max(beam, key=lambda prefix: sum(beam[prefix]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path, nargs="+")
    parser.add_argument("--repo", type=Path, default=Path("var/csl/TFNet"))
    parser.add_argument("--checkpoint", type=Path, default=Path("CSL数据集/TFNet-CE-CSL-CSLDaily-32.46.pth"))
    parser.add_argument("--window", type=int, default=32, help="每批空间特征的帧数，0 为整段")
    parser.add_argument("--device", choices=("cpu", "cuda"), default="cpu")
    parser.add_argument("--output", type=Path, help="另存逐视频 JSONL 结果")
    args = parser.parse_args()
    if args.window < 0:
        parser.error("--window 必须大于等于 0")
    for path in [args.checkpoint, *args.video]:
        if not path.is_file():
            parser.error(f"找不到文件：{path}")
    torch.set_num_threads(min(4, torch.get_num_threads()))
    cv2.setNumThreads(1)
    device = torch.device(args.device)
    model, words, collate = load_model(args.repo, args.checkpoint, args.window, device)
    results = []
    with torch.inference_mode():
        for path in args.video:
            start = perf_counter()
            video = prepare_video(path)
            batch = collate([{"video": video, "label": [], "info": path.stem}])
            outputs = model(batch["video"].to(device), batch["videoLength"], isTrain=False)
            length = int(outputs[5].item())
            labels = decode_ctc(outputs[0][:length, 0].cpu())
            raw = [words[label] for label in labels]
            glosses = [w for w in raw if not all(unicodedata.category(c).startswith("P") for c in w)]
            result = {"sampleId": path.stem, "frames": len(video), "rawLabels": raw,
                      "glosses": glosses, "seconds": round(perf_counter() - start, 2)}
            line = json.dumps(result, ensure_ascii=False)
            print(line, flush=True)
            results.append(line)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text("\n".join(results) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
