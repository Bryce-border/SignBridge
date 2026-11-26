import { SEGMENTER } from './constants';
import { frameEnergy } from './normalize';

export interface SegmentResult {
  state: 'idle' | 'collecting' | 'emitted';
  buffer?: number[][];
}

/**
 * 动作分段器 —— "连续识别"这个体验的真正来源。
 * 不用连续手语模型，而是用运动能量判定一句话的起止：
 * 开始动 = utterance 起点，停下 550ms = 终点。
 */
export class Segmenter {
  private buffer: number[][] = [];
  private prev: number[] | null = null;
  private stillSince = 0;
  private collecting = false;

  push(frame: number[], ts: number): SegmentResult {
    const prev = this.prev;
    this.prev = frame;
    if (!prev) return { state: 'idle' };

    const energy = frameEnergy(frame, prev);

    if (!this.collecting) {
      if (energy > SEGMENTER.startEnergy) {
        this.collecting = true;
        this.buffer = [prev, frame];
        this.stillSince = 0;
        return { state: 'collecting' };
      }
      return { state: 'idle' };
    }

    this.buffer.push(frame);

    if (energy < SEGMENTER.stopEnergy) {
      if (this.stillSince === 0) this.stillSince = ts;
      if (ts - this.stillSince >= SEGMENTER.stillMs) return this.flushInternal();
    } else {
      this.stillSince = 0;
    }

    if (this.buffer.length >= SEGMENTER.maxFrames) return this.flushInternal();
    return { state: 'collecting' };
  }

  get isCollecting(): boolean {
    return this.collecting;
  }

  get frameCount(): number {
    return this.buffer.length;
  }

  reset(): void {
    this.buffer = [];
    this.prev = null;
    this.collecting = false;
    this.stillSince = 0;
  }

  private flushInternal(): SegmentResult {
    const buffer = this.buffer;
    this.buffer = [];
    this.collecting = false;
    this.stillSince = 0;

    if (buffer.length < SEGMENTER.minFrames) return { state: 'idle' };
    return { state: 'emitted', buffer };
  }
}
