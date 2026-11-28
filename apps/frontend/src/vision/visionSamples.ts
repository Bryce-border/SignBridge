export interface VisionSample {
  url: string;
  change: number;
}

export const SAMPLE_INTERVAL_MS = 120;
export const CAPTURE_LIMIT = 48;
const REQUEST_LIMIT = 24;

// Measure local luminance changes so a moving hand also counts against a mostly static background.
export function frameChange(current: Uint8ClampedArray, previous?: Uint8ClampedArray): number {
  if (!previous || previous.length !== current.length) return 0;
  let energy = 0;
  for (let i = 0; i < current.length; i += 4) {
    const delta = (current[i] - previous[i]) * 0.3 + (current[i + 1] - previous[i + 1]) * 0.59
      + (current[i + 2] - previous[i + 2]) * 0.11;
    energy += delta * delta;
  }
  return Math.sqrt(energy / (current.length / 4));
}

/** Retain both endpoints. Allocate extra frames to changing images while still covering held poses. */
export function visionRequestFrames(samples: readonly VisionSample[]): string[] {
  if (samples.length <= REQUEST_LIMIT) return samples.map(sample => sample.url);
  const weights = [0];
  for (let i = 1; i < samples.length; i++) {
    weights.push(weights[i - 1] + 1 + Math.min(3, samples[i].change / 8));
  }
  const last = samples.length - 1;
  const frames = [samples[0].url];
  let index = 0;
  for (let slot = 1; slot < REQUEST_LIMIT - 1; slot++) {
    const target = weights[last] * slot / (REQUEST_LIMIT - 1);
    const max = last - (REQUEST_LIMIT - 1 - slot);
    index++;
    while (index < max && target > (weights[index] + weights[index + 1]) / 2) index++;
    frames.push(samples[index].url);
  }
  frames.push(samples[last].url);
  return frames;
}
