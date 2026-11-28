'''Keep the CE-CSL TFNet model loaded and recognize uploaded videos over local HTTP.'''
import argparse
import json
import os
import tempfile
import threading
import unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from time import perf_counter

import cv2
import torch

from tfnet_predict import decode_ctc, load_model, prepare_video

MAX_BYTES = 64 * 1024 * 1024


def recognize(state, data):
    handle, name = tempfile.mkstemp(suffix='.video')
    try:
        with os.fdopen(handle, 'wb') as stream:
            stream.write(data)
        start = perf_counter()
        with state['lock'], torch.inference_mode():
            video = prepare_video(Path(name))
            batch = state['collate']([{'video': video, 'label': [], 'info': 'upload'}])
            outputs = state['model'](batch['video'].to(state['device']), batch['videoLength'], isTrain=False)
            length = int(outputs[5].item())
            labels = decode_ctc(outputs[0][:length, 0].cpu())
        raw = [state['words'][label] for label in labels]
        glosses = [w for w in raw if not all(unicodedata.category(c).startswith('P') for c in w)]
        return {'frames': len(video), 'rawLabels': raw, 'glosses': glosses,
                'seconds': round(perf_counter() - start, 2)}
    finally:
        os.unlink(name)


def make_handler(state):
    class Handler(BaseHTTPRequestHandler):
        def reply(self, status, payload):
            body = json.dumps(payload, ensure_ascii=False).encode('utf-8')
            self.send_response(status)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path == '/health':
                self.reply(200, {'ok': True, 'device': str(state['device']), 'labels': len(state['words'])})
            else:
                self.reply(404, {'error': 'not found'})

        def do_POST(self):
            if self.path != '/recognize':
                return self.reply(404, {'error': 'not found'})
            length = int(self.headers.get('Content-Length') or 0)
            if not 0 < length <= MAX_BYTES:
                return self.reply(413, {'error': f'video size must be 1..{MAX_BYTES} bytes'})
            data = self.rfile.read(length)
            try:
                self.reply(200, recognize(state, data))
            except Exception as error:
                self.reply(422, {'error': f'{type(error).__name__}: {error}'})

        def log_message(self, fmt, *args):
            print(self.address_string(), fmt % args, flush=True)

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', type=Path, default=Path('var/csl/TFNet'))
    parser.add_argument('--checkpoint', type=Path, default=Path('CSL数据集/TFNet-CE-CSL-CSLDaily-32.46.pth'))
    parser.add_argument('--window', type=int, default=32)
    parser.add_argument('--device', choices=('cpu', 'cuda'), default='cuda')
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=8791)
    args = parser.parse_args()
    if not args.checkpoint.is_file():
        parser.error(f'找不到文件：{args.checkpoint}')
    cv2.setNumThreads(1)
    device = torch.device(args.device)
    model, words, collate = load_model(args.repo, args.checkpoint, args.window, device)
    state = {'model': model, 'words': words, 'collate': collate, 'device': device, 'lock': threading.Lock()}
    server = ThreadingHTTPServer((args.host, args.port), make_handler(state))
    print(f'TFNet 识别服务已就绪：http://{args.host}:{args.port}  设备 {device}', flush=True)
    server.serve_forever()


if __name__ == '__main__':
    main()
