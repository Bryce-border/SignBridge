<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { FilesetResolver, HandLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { HAND_CONNECTIONS } from '@/vision/constants';
import { buildFrame } from '@/vision/normalize';
import { trackHands, wristOf } from '@/vision/tracking';
import { FALLBACK_BODY, bodyFrameFromPose } from '@/vision/body';
import type { BodyFrame } from '@/vision/body';
import type { Landmark } from '@/vision/normalize';
import { frameChange, SAMPLE_INTERVAL_MS, type VisionSample } from '@/vision/visionSamples';

const props = defineProps<{
  active: boolean;
  showSkeleton?: boolean;
  enableLocalTracking?: boolean;
  emitVisionFrames?: boolean;
  /** 由页面自己提供开关时，隐藏底部操作条，画面铺满容器 */
  bare?: boolean;
}>();
const emit = defineEmits<{
  (e: 'frame', payload: { frame: number[]; hands: number; ts: number }): void;
  (e: 'vision-frame', sample: VisionSample): void;
  (e: 'state', payload: { state: 'idle' | 'loading' | 'running' | 'error'; message?: string }): void;
}>();

const videoEl = ref<HTMLVideoElement | null>(null);
const canvasEl = ref<HTMLCanvasElement | null>(null);
const fps = ref(0);
const hands = ref(0);
const loading = ref(false);
const running = ref(false);
const errorMsg = ref<string | null>(null);
const usingFallbackWasm = ref(false);

let landmarker: HandLandmarker | null = null;
let stream: MediaStream | null = null;
let rafId = 0;
let lastVideoTime = -1;
let frameCount = 0;
let fpsClock = performance.now();
let lastEmitTs = 0;
let lastVisionEmitTs = 0;
const capture = document.createElement('canvas');
const thumbnail = document.createElement('canvas');
thumbnail.width = 32;
thumbnail.height = 24;
const thumbContext = thumbnail.getContext('2d', { willReadFrequently: true });
let previousThumbnail: Uint8ClampedArray | undefined;
let cameraGeneration = 0;
let disposed = false;
let loadingHand: Promise<HandLandmarker> | null = null;
let loadingPose: Promise<void> | null = null;
// 双手槽位跟踪：避免左右手在帧间互换，导致特征向量跳变
let previousWrists: Array<Landmark | null> = [null, null];
// 人体参照：用于把手腕位置换算到"以肩宽为单位"的坐标系
let poseLandmarker: PoseLandmarker | null = null;
let bodyFrame: BodyFrame = FALLBACK_BODY;
let poseTick = 0;
let filesetRef: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>> | null = null;

const POSE_MODEL = '/models/pose_landmarker_lite.task';

const MODEL_CANDIDATES = [
  '/models/hand_landmarker.task',
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
];

const WASM_CANDIDATES = [
  '/wasm',
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm',
];

const statusText = computed(() => {
  if (errorMsg.value) return '不可用';
  if (loading.value) return '加载模型';
  if (running.value) return '实时';
  return '未开启';
});

function ensureLandmarker(): Promise<HandLandmarker> {
  if (landmarker) return Promise.resolve(landmarker);
  return loadingHand ??= loadHandModel().finally(() => { loadingHand = null; });
}

async function loadHandModel(): Promise<HandLandmarker> {
  let fileset: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>> | null = null;
  let lastErr: Error | null = null;

  for (const wasmPath of WASM_CANDIDATES) {
    if (disposed) throw new Error('摄像头已关闭');
    try {
      fileset = await FilesetResolver.forVisionTasks(wasmPath);
      usingFallbackWasm.value = wasmPath !== '/wasm';
      break;
    } catch (err) {
      lastErr = err as Error;
    }
  }
  if (!fileset) throw new Error(`无法加载 MediaPipe 运行时：${lastErr?.message ?? '未知错误'}`);
  filesetRef = fileset;

  for (const modelPath of MODEL_CANDIDATES) {
    for (const delegate of ['GPU', 'CPU'] as const) {
      if (disposed) throw new Error('摄像头已关闭');
      try {
        const model = await HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: modelPath, delegate },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        if (disposed) {
          model.close();
          throw new Error('摄像头已关闭');
        }
        return landmarker = model;
      } catch (err) {
        lastErr = err as Error;
      }
    }
  }

  throw new Error(
    `无法加载手部模型。请运行 npm run setup:cv 下载模型文件。${lastErr ? `（${lastErr.message}）` : ''}`,
  );
}

function ensurePose(): Promise<void> {
  if (disposed || poseLandmarker || !filesetRef) return Promise.resolve();
  return loadingPose ??= loadPoseModel(filesetRef).finally(() => { loadingPose = null; });
}

async function loadPoseModel(fileset: NonNullable<typeof filesetRef>): Promise<void> {
  try {
    const model = await PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: POSE_MODEL, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numPoses: 1,
    });
    if (disposed) model.close();
    else poseLandmarker = model;
  } catch {
    // 姿态模型不可用时退回画面坐标，主链路不受影响
    poseLandmarker = null;
  }
}

function draw(result: { landmarks: NormalizedLandmark[][] } | null) {
  const canvas = canvasEl.value;
  const video = videoEl.value;
  if (!canvas || !video) return;

  const w = video.videoWidth || 1280;
  const h = video.videoHeight || 720;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, w, h);

  if (!result || !props.showSkeleton) return;

  const toX = (x: number) => (1 - x) * w;
  const toY = (y: number) => y * h;

  for (const hand of result.landmarks) {
    ctx.strokeStyle = 'rgb(var(--accent-rgb) / 0.9)';
    ctx.lineWidth = Math.max(2, w / 500);
    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      const pa = hand[a];
      const pb = hand[b];
      if (!pa || !pb) continue;
      ctx.moveTo(toX(pa.x), toY(pa.y));
      ctx.lineTo(toX(pb.x), toY(pb.y));
    }
    ctx.stroke();

    for (const p of hand) {
      ctx.beginPath();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.arc(toX(p.x), toY(p.y), Math.max(2.5, w / 420), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function loop() {
  const video = videoEl.value;
  if (!video || !running.value) return;

  if (video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const now = performance.now();

    try {
      const tracking = props.enableLocalTracking !== false && landmarker !== null;
      const result = tracking ? landmarker!.detectForVideo(video, now) : null;
      hands.value = result?.landmarks?.length ?? 0;

      if (tracking && poseLandmarker && poseTick++ % 2 === 0) {
        try {
          const pose = poseLandmarker.detectForVideo(video, now + 0.01);
          bodyFrame = bodyFrameFromPose(pose.landmarks?.[0] as never);
        } catch {
          /* 姿态失败就沿用上一次的参照 */
        }
      }
      draw(result as never);

      frameCount += 1;
      if (now - fpsClock >= 500) {
        fps.value = Math.round((frameCount * 1000) / (now - fpsClock));
        frameCount = 0;
        fpsClock = now;
      }

      if (result?.landmarks?.length && now - lastEmitTs > 45) {
        lastEmitTs = now;
        const detected = result.landmarks.map((points, i) => ({
          points,
          score: result.handedness?.[i]?.[0]?.score ?? 0.8,
          handedness: result.handedness?.[i]?.[0]?.categoryName ?? 'Right',
        }));
        const slots = trackHands(detected, previousWrists);
        previousWrists = wristOf(slots);
        emit('frame', { frame: buildFrame(slots, bodyFrame), hands: detected.length, ts: now });
      }

      if (props.emitVisionFrames && now - lastVisionEmitTs >= SAMPLE_INTERVAL_MS) {
        lastVisionEmitTs = now;
        try {
          const sample = captureVisionSample(video);
          if (sample) emit('vision-frame', sample);
        } catch {
          /* 单帧编码失败不影响摄像头预览和关键点追踪 */
        }
      }
    } catch (err) {
      errorMsg.value = (err as Error).message;
    }
  }

  rafId = requestAnimationFrame(loop);
}

function captureVisionSample(video: HTMLVideoElement): VisionSample | undefined {
  if (!video.videoWidth || !video.videoHeight) return;
  const context = capture.getContext('2d');
  if (!context) return;
  let change = 0;
  if (thumbContext) {
    thumbContext.drawImage(video, 0, 0, thumbnail.width, thumbnail.height);
    const pixels = thumbContext.getImageData(0, 0, thumbnail.width, thumbnail.height).data;
    change = frameChange(pixels, previousThumbnail);
    previousThumbnail = pixels;
  }
  // Keep even highly textured webcam images within the 3 MiB gateway limit at 24 frames.
  let scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
  for (;;) {
    const w = Math.max(1, Math.round(video.videoWidth * scale));
    const h = Math.max(1, Math.round(video.videoHeight * scale));
    if (capture.width !== w) capture.width = w;
    if (capture.height !== h) capture.height = h;
    context.drawImage(video, 0, 0, w, h);
    const url = capture.toDataURL('image/jpeg', 0.72);
    if (url.length <= 120_000) return { url, change };
    scale *= 0.75;
  }
}

async function start() {
  if (running.value || loading.value) return;
  const generation = ++cameraGeneration;
  errorMsg.value = null;
  loading.value = true;
  emit('state', { state: 'loading' });

  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('此页面无法访问摄像头，请使用 localhost 或 HTTPS 打开，或手动选词。');
    }
    const acquired = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
      audio: false,
    });
    if (generation !== cameraGeneration) {
      acquired.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = acquired;
    for (const track of acquired.getVideoTracks()) {
      track.onended = () => {
        if (generation !== cameraGeneration) return;
        stop();
        errorMsg.value = '摄像头已断开，重新连接后可再试，或手动选词。';
        emit('state', { state: 'error', message: errorMsg.value });
      };
    }
    const video = videoEl.value;
    if (!video) throw new Error('视频元素尚未就绪');
    video.srcObject = stream;
    await video.play();
    if (generation !== cameraGeneration) return;

    if (props.enableLocalTracking !== false) {
      await ensureLandmarker();
      await ensurePose();
    }
    if (generation !== cameraGeneration) return;
    running.value = true;
    loading.value = false;
    fpsClock = performance.now();
    frameCount = 0;
    lastVideoTime = -1;
    lastVisionEmitTs = -Infinity;
    previousThumbnail = undefined;
    emit('state', { state: 'running' });
    loop();
  } catch (err) {
    if (generation !== cameraGeneration) return;
    loading.value = false;
    running.value = false;
    const cause = err as Error;
    errorMsg.value = cause.name === 'NotAllowedError'
      ? '摄像头权限未开启。请在浏览器中允许摄像头，或在输入区手动选词。'
      : cause.name === 'NotFoundError'
        ? '未找到摄像头。连接摄像头后可重试，也可以手动选词。'
        : cause.name === 'NotReadableError'
          ? '摄像头暂时无法读取。请关闭占用摄像头的其他应用后重试，或手动选词。'
          : cause.message;
    emit('state', { state: 'error', message: errorMsg.value });
    stopStream();
  }
}

let recorder: MediaRecorder | null = null;
let recordedChunks: Blob[] = [];

function recorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4']
    .find((type) => MediaRecorder.isTypeSupported(type));
}

/** 从当前摄像头流开始录一整段视频，供本地连续手语识别使用。 */
function startRecording(): boolean {
  if (!stream || recorder) return false;
  const mimeType = recorderMimeType();
  if (!mimeType) return false;
  recordedChunks = [];
  try {
    const next = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_500_000 });
    next.ondataavailable = (event) => {
      if (event.data.size) recordedChunks.push(event.data);
    };
    next.start(500);
    recorder = next;
    return true;
  } catch {
    recorder = null;
    return false;
  }
}

/** 结束录制并返回整段视频；没有录到内容时返回 null。 */
function stopRecording(): Promise<Blob | null> {
  const active = recorder;
  if (!active) return Promise.resolve(null);
  recorder = null;
  return new Promise((resolve) => {
    const finish = () => {
      const blob = new Blob(recordedChunks, { type: active.mimeType });
      recordedChunks = [];
      resolve(blob.size ? blob : null);
    };
    if (active.state === 'inactive') {
      finish();
      return;
    }
    active.onstop = finish;
    active.stop();
  });
}

function discardRecording() {
  const active = recorder;
  recorder = null;
  recordedChunks = [];
  if (!active) return;
  active.ondataavailable = null;
  active.onstop = null;
  try {
    if (active.state !== 'inactive') active.stop();
  } catch {
    /* 录制器已经停止 */
  }
}

function stopStream() {
  discardRecording();
  if (stream) {
    stream.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    stream = null;
  }
  if (videoEl.value) videoEl.value.srcObject = null;
}

function stop() {
  cameraGeneration += 1;
  loading.value = false;
  running.value = false;
  previousWrists = [null, null];
  bodyFrame = FALLBACK_BODY;
  poseTick = 0;
  cancelAnimationFrame(rafId);
  stopStream();
  const ctx = canvasEl.value?.getContext('2d');
  if (ctx && canvasEl.value) ctx.clearRect(0, 0, canvasEl.value.width, canvasEl.value.height);
  emit('state', { state: 'idle' });
}

watch(
  () => props.active,
  (on) => {
    if (on) void start();
    else stop();
  },
  { immediate: true },
);

watch(
  () => props.enableLocalTracking !== false,
  (enabled) => {
    if (!enabled || !props.active || !running.value || landmarker) return;
    const generation = cameraGeneration;
    loading.value = true;
    emit('state', { state: 'loading' });
    void (async () => {
      try {
        await ensureLandmarker();
        await ensurePose();
        if (generation === cameraGeneration && props.active && running.value) emit('state', { state: 'running' });
      } catch (err) {
        if (generation !== cameraGeneration || !props.active) return;
        errorMsg.value = (err as Error).message;
        running.value = false;
        emit('state', { state: 'error', message: errorMsg.value });
        stopStream();
      } finally {
        if (generation === cameraGeneration) loading.value = false;
      }
    })();
  },
);

defineExpose({ startRecording, stopRecording });

onBeforeUnmount(() => {
  disposed = true;
  stop();
  landmarker?.close?.();
  landmarker = null;
  poseLandmarker?.close?.();
  poseLandmarker = null;
});
</script>

<template>
  <div class="camera">
    <div class="stage">
      <video ref="videoEl" playsinline muted class="video" :class="{ hidden: !running }"></video>
      <canvas ref="canvasEl" class="overlay"></canvas>

      <div v-if="!running" class="placeholder">
        <div class="ring"></div>
        <p class="ph-title">{{ loading ? '正在启动摄像头…' : errorMsg ? '摄像头不可用' : '摄像头未开启' }}</p>
        <p v-if="!props.bare || !errorMsg" class="ph-sub">
          {{
            errorMsg
              ? errorMsg
              : props.bare
                ? '点击「开始手语识别」，保持双手与面部在画面内。'
                : '点击下方「开启摄像头」，用摄像头识别手势。没有摄像头时可手动选择词语验证翻译。'
          }}
        </p>
      </div>

      <div class="hud">
        <span v-if="!props.bare" class="badge" :class="running ? 'ok' : 'warn'">
          <i class="dot"></i>{{ statusText }}
        </span>
        <span v-if="running" class="badge info">{{ fps }} FPS</span>
        <span v-if="running && enableLocalTracking !== false" class="badge">{{ hands }} 只手</span>
      </div>
    </div>

    <div v-if="!props.bare" class="bar">
      <button class="btn" :class="running ? 'ghost' : 'primary'" @click="running ? stop() : start()">
        {{ running ? '关闭摄像头' : '开启摄像头' }}
      </button>
      <span class="hint mono">
        {{ usingFallbackWasm ? 'wasm: CDN' : 'wasm: 本地' }} · 关键点不出本机
      </span>
    </div>
  </div>
</template>

<style scoped>
.camera {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  height: 100%;
}

.stage {
  position: relative;
  /* 取景框随面板保持 16:9，其他比例的摄像头画面完整置于框内。 */
  width: 100%;
  aspect-ratio: 16 / 9;
  flex: none;
  border-radius: 12px;
  overflow: hidden;
  background-color: var(--panel-2);
  background-image:
    radial-gradient(120% 120% at 50% 0%, rgb(var(--ink-rgb) / 0.05) 0%, transparent 68%),
    repeating-linear-gradient(0deg, transparent 0 39px, rgb(var(--ink-rgb) / 0.05) 39px 40px),
    repeating-linear-gradient(90deg, transparent 0 39px, rgb(var(--ink-rgb) / 0.05) 39px 40px);
  border: 1px solid var(--line);
}

.video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  transform: scaleX(-1);
}

.video.hidden {
  opacity: 0;
}

.overlay {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  /* 与 video 用同一套 object-fit，否则非 16:9 的摄像头下骨架会偏移 */
  object-fit: contain;
}

.placeholder {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 16px 22px;
  text-align: center;
  overflow: hidden;
}

.ring {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  border: 1px solid rgb(var(--ink-rgb) / 0.22);
  position: relative;
}

.ring::before,
.ring::after {
  content: '';
  position: absolute;
  background: rgb(var(--ink-rgb) / 0.22);
}

.ring::before {
  left: 50%;
  top: -7px;
  bottom: -7px;
  width: 1px;
  transform: translateX(-50%);
}

.ring::after {
  top: 50%;
  left: -7px;
  right: -7px;
  height: 1px;
  transform: translateY(-50%);
}

.ph-title {
  margin: 6px 0 0;
  font-size: var(--fs-md);
  font-weight: 500;
  color: var(--text-dim);
}

.ph-sub {
  margin: 0;
  max-width: 340px;
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--muted);
}

.hud {
  position: absolute;
  left: 12px;
  top: 12px;
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  display: inline-block;
}

.bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.hint {
  color: var(--muted);
  font-size: 11px;
}

@media (max-width: 900px) {
  /* 单栏堆叠时，16:9 的取景框会占掉整屏，压一下高度 */
  .stage {
    max-height: 320px;
  }
}
</style>
