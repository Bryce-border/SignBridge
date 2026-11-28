<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { SIGN_VISION_MODEL } from '@signbridge/shared';
import CameraStage from '@/components/CameraStage.vue';
import FloatingCamera from '@/components/FloatingCamera.vue';
import { useCameraShortcut } from '@/composables/useCameraShortcut';
import { api } from '@/services/api';
import { useSessionStore } from '@/stores/session';
import { scoreRecognition } from '@/learning/curriculum';
import { CAPTURE_LIMIT, visionRequestFrames, type VisionSample } from '@/vision/visionSamples';

const props = defineProps<{ expected: string[]; expectedSteps: string[] }>();
const session = useSessionStore();
const floating = ref(false);
const launcher = ref<HTMLButtonElement | null>(null);
const cameraOn = ref(false);
const cameraReady = ref(false);
const recording = ref(false);
const frames = ref<VisionSample[]>([]);
const busy = ref(false);
const notice = ref('');
const recognized = ref<string[]>([]);
const score = ref<number | null>(null);
const usedModel = ref('');
let request: AbortController | undefined;

function openCamera(record = false) {
  notice.value = '';
  recognized.value = [];
  usedModel.value = '';
  score.value = null;
  floating.value = true;
  cameraReady.value = false;
  recording.value = record;
  cameraOn.value = recording.value;
}

function stopCamera() {
  floating.value = false;
  cameraOn.value = false;
  cameraReady.value = false;
  recording.value = false;
  frames.value = [];
}

function closeCamera() {
  stopCamera();
  notice.value = '';
  void nextTick(() => launcher.value?.focus({ preventScroll: true }));
}

function recordOrSubmit() {
  if (busy.value || session.switching || !session.sessionId) return;
  if (!floating.value) openCamera(true);
  else if (frames.value.length >= 3) void submit();
  else if (!frames.value.length && !recording.value) {
    recording.value = true;
    cameraOn.value = true;
  }
}

useCameraShortcut(recordOrSubmit);

function cameraState(event: { state: string; message?: string }) {
  cameraReady.value = event.state === 'running';
  if (event.state === 'error') {
    stopCamera();
    notice.value = event.message ?? '摄像头未能开启，请检查浏览器权限和设备连接。';
  }
}

function takeFrame(frame: VisionSample) {
  if (!recording.value || !cameraReady.value || frames.value.length >= CAPTURE_LIMIT) return;
  frames.value.push(frame);
  if (frames.value.length === CAPTURE_LIMIT) {
    recording.value = false;
    notice.value = '已录满本段，请提交评分或取消重录。';
  }
}

async function submit() {
  if (busy.value || frames.value.length < 3 || !session.sessionId) return;
  const captured = visionRequestFrames(frames.value);
  const id = session.sessionId;
  stopCamera();
  busy.value = true;
  notice.value = '正在对比词库动作说明…';
  const controller = new AbortController();
  request = controller;
  try {
    const result = await api.recognizeSign(id, captured, controller.signal, { stage: 'vision_practice' });
    if (id === session.sessionId) void session.refresh();
    if (controller.signal.aborted || id !== session.sessionId) return;
    usedModel.value = result.modelId;
    recognized.value = result.recognizedSequence.map(item => item.gloss);
    score.value = scoreRecognition(props.expected, result, props.expectedSteps);
    if (score.value === null) {
      notice.value = (result.notice || '模型未能确定完整词序，请重新比划。') + ' 本次未计分。';
      return;
    }
    notice.value = '按识别词语和练习目标的顺序匹配度计分。';
  } catch (e) {
    if (!controller.signal.aborted) notice.value = (e instanceof Error ? e.message : '识别服务未能响应。') + ' 本次未计分。';
  } finally {
    if (!controller.signal.aborted) busy.value = false;
  }
}

watch(() => session.sessionId, () => {
  request?.abort();
  stopCamera();
  busy.value = false;
  score.value = null;
  usedModel.value = '';
  notice.value = '';
  recognized.value = [];
});
onBeforeUnmount(() => request?.abort());
</script>

<template>
  <section class="camera-practice">
    <div class="camera-head">
      <div>
        <h4>摄像头跟练</h4>
        <p>目标词序　{{ expected.join(' → ') }}</p>
      </div>
      <button v-if="!floating && !busy" ref="launcher" class="btn" type="button" :disabled="!session.sessionId || session.switching"
        title="打开跟练浮窗，Alt + Shift + S 直接开始录制" @click="openCamera()">
        {{ score !== null || notice ? '重新跟练' : '开启摄像头' }}<kbd>Alt + Shift + S</kbd>
      </button>
    </div>
    <p v-if="!session.sessionId" class="hint">连接本地服务后可开启摄像头跟练。</p>
    <FloatingCamera v-if="floating" @close="closeCamera">
      <template #view>
        <CameraStage bare :active="cameraOn" :enable-local-tracking="false"
          :emit-vision-frames="recording" @vision-frame="takeFrame" @state="cameraState" />
      </template>
      <template #action>
        <p class="goal">跟练目标 · {{ expected.join(' → ') }}</p>
        <div class="controls">
          <button v-if="!recording && !frames.length" type="button" class="btn primary" aria-keyshortcuts="Alt+Shift+S"
            :disabled="!session.sessionId || session.switching" @click="recordOrSubmit">开始录制</button>
          <button v-else type="button" class="btn primary" aria-keyshortcuts="Alt+Shift+S"
            :disabled="frames.length < 3" @click="submit">提交评分</button>
          <span v-if="recording" role="status">{{ frames.length ? '正在录制，可以开始比划。' : '正在开启摄像头…' }}</span>
        </div>
      </template>
      <template #details>
        <p class="practice-hint">提交后由 {{ SIGN_VISION_MODEL }} 识别本段画面。<kbd>Alt + Shift + S</kbd></p>
      </template>
    </FloatingCamera>
    <div v-if="notice" class="report" role="status">
      <small v-if="usedModel">{{ usedModel }}</small>
      <strong v-if="score !== null">词序匹配 {{ score }} 分</strong>
      <span v-if="recognized.length">识别到　{{ recognized.join(' → ') }}</span>
      <span>{{ notice }}</span>
    </div>
  </section>
</template>

<style scoped>
.camera-practice { padding-top: 18px; border-top: 1px solid var(--line); }
.camera-head, .controls { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.camera-head { justify-content: space-between; }
.camera-head h4, .camera-head p { margin: 0; }
.camera-head h4 { font-size: var(--fs-md); }
.camera-head p, .hint, .report, .controls span { color: var(--text-dim); font-size: var(--fs-sm); }
.camera-head kbd, .practice-hint kbd { font: 10px var(--font-mono, var(--mono)); }
.controls .btn.primary { background: var(--accent); color: var(--ink); border-color: var(--ink); }
.goal, .practice-hint { margin: 0; font-size: 12px; color: var(--ink); }
.goal { margin-bottom: 6px; overflow-wrap: anywhere; }
@container camera (max-width: 275px) { .practice-hint kbd, .controls span { display: none; } }
@container (max-width: 520px) { .camera-head kbd { display: none; } }
.report { display: grid; gap: 2px; margin-top: 12px; }
.report strong { font-size: var(--fs-md); color: var(--ink); }
</style>
