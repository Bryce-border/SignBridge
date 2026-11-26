"""Train a small frame encoder + bidirectional GRU with CTC on a CSL manifest."""

import argparse
import json
import re
from itertools import groupby
from pathlib import Path

import numpy as np
from PIL import Image
import torch
from torch import nn


def read_frames(path, stride):
    size = (64, 64)
    frames = []
    if path.is_dir():
        def frame_key(p):
            return tuple(int(x) if i % 2 else x.casefold()
                         for i, x in enumerate(re.split(r"(\d+)", p.name)))
        images = sorted((p for p in path.iterdir() if p.suffix.lower() in
                         {".jpg", ".jpeg", ".png", ".webp"}), key=frame_key)
        for p in images[::stride]:
            with Image.open(p) as image:
                frames.append(np.array(image.convert("RGB").resize(size, Image.Resampling.BILINEAR)))
    else:
        import av
        with av.open(str(path)) as media:
            for i, frame in enumerate(media.decode(video=0)):
                if i % stride == 0:
                    frames.append(frame.reformat(width=size[0], height=size[1],
                                                  format="rgb24").to_ndarray())
    if not frames:
        raise ValueError(f"未解码到视频帧 {path}")
    return torch.from_numpy(np.stack(frames)).permute(0, 3, 1, 2).float().div_(255)


class Recognizer(nn.Module):
    def __init__(self, classes):
        super().__init__()
        self.frames = nn.Sequential(
            nn.Conv2d(3, 16, 5, stride=2, padding=2), nn.ReLU(), nn.MaxPool2d(2),
            nn.Conv2d(16, 32, 3, stride=2, padding=1), nn.ReLU(),
            nn.AdaptiveAvgPool2d((3, 3)), nn.Flatten(),
        )
        self.temporal = nn.GRU(32 * 3 * 3, 64, bidirectional=True)
        self.labels = nn.Linear(128, classes)

    def forward(self, video):
        sequence, _ = self.temporal(self.frames(video).unsqueeze(1))
        return self.labels(sequence).log_softmax(dim=-1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["train", "predict"])
    parser.add_argument("--root", type=Path, default=Path("CSL数据集/CE-CSL"))
    parser.add_argument("--manifest", type=Path, default=Path("var/csl/manifest.jsonl"))
    parser.add_argument("--checkpoint", type=Path, default=Path("var/csl/baseline.pt"))
    parser.add_argument("--predictions", type=Path, default=Path("var/csl/predictions.jsonl"))
    parser.add_argument("--split", choices=["dev", "test"], default="dev")
    parser.add_argument("--epochs", type=int, default=1)
    parser.add_argument("--stride", type=int, default=2)
    args = parser.parse_args()
    if min(args.epochs, args.stride) < 1:
        parser.error("epochs 和 stride 必须为正整数")
    samples = [json.loads(line) for line in args.manifest.read_text(encoding="utf-8-sig").splitlines()
               if line.strip()]
    split = "train" if args.command == "train" else args.split
    samples = [sample for sample in samples if sample["split"] == split]
    if not samples:
        parser.error(f"清单没有 {split} 样本")
    torch.manual_seed(17)
    torch.set_num_threads(min(4, torch.get_num_threads()))

    if args.command == "train":
        vocabulary = sorted({word for sample in samples for word in sample["glosses"]})
        ids = {word: i + 1 for i, word in enumerate(vocabulary)}
        model = Recognizer(len(vocabulary) + 1)
        optimizer = torch.optim.Adam(model.parameters(), lr=0.001)
        loss_fn = nn.CTCLoss(blank=0)
        for epoch in range(args.epochs):
            total = 0.0
            for index in torch.randperm(len(samples)).tolist():
                sample = samples[index]
                video = read_frames(args.root / sample["video"], args.stride)
                labels = [ids[word] for word in sample["glosses"]]
                required = len(labels) + sum(a == b for a, b in zip(labels, labels[1:]))
                if len(video) < required:
                    raise ValueError(f"{sample['sampleId']} 帧数不足以对齐动作，请降低 --stride")
                optimizer.zero_grad()
                loss = loss_fn(model(video), torch.tensor(labels), [len(video)], [len(labels)])
                if not torch.isfinite(loss):
                    raise ValueError(f"{sample['sampleId']} CTC loss 非有限值")
                loss.backward()
                nn.utils.clip_grad_norm_(model.parameters(), 5)
                optimizer.step()
                total += loss.item()
            print(f"epoch {epoch + 1} / {args.epochs}, samples {len(samples)}, mean CTC loss {total / len(samples):.4f}")
        output = args.checkpoint
        output.parent.mkdir(parents=True, exist_ok=True)
        temp = output.with_suffix(".tmp.pt")
        torch.save({"weights": model.state_dict(), "vocabulary": vocabulary, "stride": args.stride}, temp)
        temp.replace(output)
    else:
        checkpoint = torch.load(args.checkpoint, map_location="cpu", weights_only=True)
        vocabulary = checkpoint["vocabulary"]
        model = Recognizer(len(vocabulary) + 1)
        model.load_state_dict(checkpoint["weights"])
        model.eval()
        output = args.predictions
        output.parent.mkdir(parents=True, exist_ok=True)
        temp = output.with_suffix(".tmp.jsonl")
        with torch.inference_mode(), temp.open("w", encoding="utf-8") as stream:
            for sample in samples:
                video = read_frames(args.root / sample["video"], checkpoint["stride"])
                best = model(video).squeeze(1).argmax(dim=-1).tolist()
                words = [vocabulary[label - 1] for label, _ in groupby(best) if label != 0]
                stream.write(json.dumps({"sampleId": sample["sampleId"], "glosses": words},
                                        ensure_ascii=False) + "\n")
        temp.replace(output)
    print(output)


if __name__ == "__main__":
    main()
