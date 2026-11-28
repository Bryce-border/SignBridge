<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { SCENE_LABELS, SIGN_VISION_MODEL, SOURCE_LABELS } from '@signbridge/shared';
import type { GlossToken, RecognitionResult, SignDictionaryAction, SignRecognitionResponse, WsEvent } from '@signbridge/shared';
import CameraStage from '@/components/CameraStage.vue';
import FloatingCamera from '@/components/FloatingCamera.vue';
import ChatStream from '@/components/ChatStream.vue';
import GlossList from '@/components/GlossList.vue';
import PanelDivider from '@/components/PanelDivider.vue';
import SourceBadge from '@/components/SourceBadge.vue';
import { api, ApiRequestError } from '@/services/api';
import { tokenLabel } from '@/services/turnMetrics';
import { Segmenter } from '@/vision/segmenter';
import { CAPTURE_LIMIT, visionRequestFrames, type VisionSample } from '@/vision/visionSamples';
import { DEMO_MAPPING } from '@/vision/handshapeMap';
import { useClassifier } from '@/composables/useClassifier';
import { useDictionaryImages } from '@/composables/useDictionaryImages';
import { useCameraShortcut } from '@/composables/useCameraShortcut';
import { useSessionStore } from '@/stores/session';
import { useConversationStore } from '@/stores/conversation';
import { useTraceStore } from '@/stores/trace';

const session = useSessionStore();
const conv = useConversationStore();
const trace = useTraceStore();
const { images: glossImages, load: loadGlossImages } = useDictionaryImages();
const mode = ref<'sign' | 'text'>('sign');
const cameraOn = ref(false);
const multimodalEnabled = ref(false);
const localActive = computed(() => cameraOn.value && !multimodalEnabled.value);
const multimodalBusy = ref(false);
const finalizingVision = ref(false);
const previewFailed = ref(false);
let lastPreviewSize = 0;
let visionRequest: AbortController | null = null;
let visionGroup = '';
const visionFrames = ref<VisionSample[]>([]);
const cameraStage = ref<InstanceType<typeof CameraStage> | null>(null);
// 本地连续识别：整段录像交给本机 TFNet，不再向云端发送采样帧。
const localCslr = ref(true);
const localRecording = ref(false);
const signRecognition = ref<SignRecognitionResponse | null>(null);
const tokens = ref<GlossToken[]>([]);
const alternatives = ref<Array<{ gloss: string; distance?: number }>>([]);
const meta = ref<{ mode: string; source: string; modelId: string; note?: string } | null>(null);
const collecting = ref(false);
const notice = ref<string | null>(null);
const textInput = ref('');
const manualGloss = ref('');
const glossOptions = ref<string[]>([]);
const lastFrame = ref<number[] | null>(null);
const recentFrames = ref<number[][]>([]);
const manualQueue = ref<string[]>([]);
const cameraWindowOpen = ref(false);
const cameraLauncher = ref<HTMLButtonElement | null>(null);
const activeField = ref<HTMLInputElement | HTMLTextAreaElement | null>(null);
const cameraError = ref('');
const cameraLoading = ref(false);
const chatEl = ref<HTMLElement | null>(null);
const chatHeight = ref(650);
const composerHeight = ref(206);
const maxComposerHeight = computed(() => Math.max(137, Math.floor(chatHeight.value * 0.52)));
const composerSize = computed(() => Math.max(137, Math.min(maxComposerHeight.value, composerHeight.value)));
const quickWords = computed(() => ['我', '你', '你们', '爱', '谢谢', '喝水', '去', '医院'].filter(g => glossOptions.value.includes(g)).slice(0, 6));
const roundCount = computed(() => new Set(
  conv.messages.filter(m => m.traceId || m.role !== 'system').map(m => m.traceId ?? m.id),
).size);
const sessionUsageLabel = computed(() => {
  const usage = session.snapshot?.usage;
  if (usage && !conv.messages.length && !usage.legacyTurns && !usage.reportedCalls &&
      !usage.unreportedCalls && !usage.localCalls) return '0 token';
  return tokenLabel(usage);
});

let layoutObserver: ResizeObserver | null = null;
onMounted(() => {
  layoutObserver = new ResizeObserver(([entry]) => { chatHeight.value = entry.contentRect.height; });
  if (chatEl.value) layoutObserver.observe(chatEl.value);
});
onBeforeUnmount(() => {
  layoutObserver?.disconnect();
});

/** 这一轮已经产生的执行阶段，用来在对话里实时显示 */
const runStart = ref(0);
const liveSteps = computed(() => trace.entries.filter((entry) => entry.id > runStart.value));
function startTrace() {
  runStart.value = trace.entries.at(-1)?.id ?? 0;
}

/** 正在组句：比完一个词先攒着，停顿后整句提交，避免一词一次请求 */
const sentence = ref<Array<{ gloss: string; confidence: number; distance?: number }>>([]);
const committing = ref(false);
/** 句尾判定：停这么久没有新手势就认为这句说完了 */
const SENTENCE_GAP_MS = 1600;
const MAX_SENTENCE_WORDS = 8;

const segmenter = new Segmenter();
const { loadTemplates, classify, lastReject, profiles, loaded: localLoaded, source: classifierSource } = useClassifier();
const refreshingTemplates = ref(false);
async function refreshTemplates() {
  if (refreshingTemplates.value || cameraOn.value) return;
  refreshingTemplates.value = true;
  try { await loadTemplates(); }
  finally { refreshingTemplates.value = false; }
}
const localWords = computed(() => classifierSource.value === 'template'
  ? profiles.value.map(word => word.gloss)
  : Object.values(DEMO_MAPPING).flatMap(item => item.gloss ? [item.gloss] : []));
const localLabel = computed(() => classifierSource.value === 'template' ? '本地动作模板' : '本地手形演示规则');

let sentenceTimer: ReturnType<typeof setTimeout> | null = null;
let lastChannel = { source: 'mediapipe_classifier', modelId: 'template-dtw-v1' };

let ws: WebSocket | null = null;
let retry = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let visionEpoch = 0;
let mounted = true;

const pending = computed(() => conv.pending);

/** 类内离散度较大的词，显示本地模板的识别质量提示 */
const poorWords = computed(() =>
  profiles.value.filter((p) => p.quality === 'poor').map((p) => p.gloss),
);

const recognizedDictionaryActions = computed(
  () =>
    signRecognition.value?.recognizedSequence.map((word, index) => ({
      ...word.dictionaryAction,
      sequence: index + 1,
      confidence: word.confidence,
    })) ?? [],
);

/** 规则通道必须显式说明：这个词不是从手语数据学来的 */
const mappingNote = computed(() =>
  meta.value?.modelId === 'rules-v1' ? '这个结果来自手形规则映射，尚未通过完整动作样本验证。' : '',
);

const sceneLabel = computed(() => SCENE_LABELS[session.scene] ?? '');

function switchMode(next: 'sign' | 'text') {
  mode.value = next;
  if (next === 'text') {
    closeCameraWindow(false);
  }
}

function openCameraWindow() {
  mode.value = 'sign';
  cameraWindowOpen.value = true;
}

function closeCameraWindow(returnFocus = true) {
  const wasOpen = cameraWindowOpen.value;
  cameraWindowOpen.value = false;
  cameraOn.value = false;
  stopMultimodalRecognition();
  cameraError.value = '';
  clearSentence();
  collecting.value = false;
  recentFrames.value = [];
  lastFrame.value = null;
  segmenter.reset();
  if (returnFocus && wasOpen) void nextTick(() => cameraLauncher.value?.focus());
}

const recognitionDisabled = computed(() =>
  localActive.value || !session.sessionId || session.switching || conv.busy || finalizingVision.value ||
  (multimodalEnabled.value && (localCslr.value ? !localRecording.value : visionFrames.value.length < 3)));

useCameraShortcut(() => {
  openCameraWindow();
  if (!recognitionDisabled.value) toggleMultimodalRecognition();
});

function applySuggestion(suggestion: { mode: 'sign' | 'text'; words?: string[]; text?: string }) {
  switchMode(suggestion.mode);
  if (suggestion.mode === 'text') textInput.value = suggestion.text ?? '';
  else {
    manualGloss.value = '';
    manualQueue.value = suggestion.words?.slice(0, MAX_SENTENCE_WORDS) ?? [];
  }
  void nextTick(() => activeField.value?.focus());
}

function toggleCamera() {
  cameraError.value = '';
  if (cameraOn.value) {
    stopMultimodalRecognition();
    cameraOn.value = false;
    return;
  }
  cameraOn.value = true;
}

function stopMultimodalRecognition() {
  visionEpoch += 1;
  visionRequest?.abort();
  visionRequest = null;
  finalizingVision.value = false;
  previewFailed.value = false;
  lastPreviewSize = 0;
  multimodalEnabled.value = false;
  visionFrames.value = [];
  localRecording.value = false;
  multimodalBusy.value = false;
}

function toggleMultimodalRecognition() {
  if (multimodalEnabled.value) {
    if (localCslr.value ? localRecording.value : visionFrames.value.length >= 3) void recognizeVisionBatch(true);
    return;
  }
  if (recognitionDisabled.value) return;
  cameraError.value = '';
  clearSentence();
  segmenter.reset();
  conv.lastTranslation = null;
  mode.value = 'sign';
  signRecognition.value = null;
  notice.value = null;
  visionFrames.value = [];
  visionGroup = crypto.randomUUID();
  multimodalEnabled.value = true;
  cameraOn.value = true;
}

function onVisionFrame(sample: VisionSample) {
  if (!multimodalEnabled.value || finalizingVision.value || mode.value !== 'sign') return;
  visionFrames.value.push(sample);
  if (visionFrames.value.length >= CAPTURE_LIMIT) void recognizeVisionBatch(true);
  else if (visionFrames.value.length - lastPreviewSize >= 12) void recognizeVisionBatch();
}

function onCameraState(state: { state: 'idle' | 'loading' | 'running' | 'error'; message?: string }) {
  cameraOn.value = state.state === 'running' || state.state === 'loading';
  cameraLoading.value = state.state === 'loading';
  if (state.state === 'running' && multimodalEnabled.value && localCslr.value && !localRecording.value) {
    localRecording.value = cameraStage.value?.startRecording() ?? false;
    if (!localRecording.value) {
      cameraError.value = '此浏览器无法录制视频，请改用 Chrome 或 Edge。';
      cameraOn.value = false;
      stopMultimodalRecognition();
    }
  }
  if (state.state === 'error') {
    cameraError.value = state.message ?? '摄像头启动失败。可以在输入区手动选词。';
    stopMultimodalRecognition();
  }
}

async function recognizeLocalVideo() {
  if (!session.sessionId || finalizingVision.value) return;
  finalizingVision.value = true;
  visionEpoch += 1;
  const epoch = visionEpoch;
  const sessionId = session.sessionId;
  visionRequest = new AbortController();
  try {
    const video = await cameraStage.value?.stopRecording();
    localRecording.value = false;
    if (!video) {
      cameraError.value = '没有录到视频，请重新开始。';
      return;
    }
    const result = await api.recognizeVideo(sessionId, video, visionGroup, visionRequest.signal);
    if (epoch !== visionEpoch) return;
    signRecognition.value = null;
    tokens.value = result.glosses.map((gloss) => ({ gloss }));
    meta.value = { mode: 'continuous', source: 'tfnet_cslr', modelId: result.modelId, note: '整段视频在本机识别' };
    if (result.status === 'unavailable') cameraError.value = result.notice ?? '本地识别服务不可用。';
    else if (!tokens.value.length) notice.value = result.notice ?? null;
    else {
      await runSign({
        sessionId,
        source: 'tfnet_cslr',
        recognitionMode: 'continuous',
        glossSequence: tokens.value,
        status: result.status === 'success' ? 'success' : 'uncertain',
        timestamp: Date.now(),
        modelMeta: { modelId: result.modelId, frames: result.frames },
      }, undefined, visionGroup);
    }
  } catch (err) {
    if (epoch === visionEpoch) cameraError.value = errorText(err);
  } finally {
    if (epoch === visionEpoch) {
      cameraOn.value = false;
      stopMultimodalRecognition();
    }
  }
}

async function recognizeVisionBatch(final = false) {
  if (!multimodalEnabled.value || !session.sessionId || finalizingVision.value) return;
  if (localCslr.value) {
    if (final) await recognizeLocalVideo();
    return;
  }
  if (!final && multimodalBusy.value) return;
  if (final) {
    finalizingVision.value = true;
    visionEpoch += 1;
    visionRequest?.abort();
  }
  multimodalBusy.value = true;
  const epoch = visionEpoch;
  const sessionId = session.sessionId;
  const frames = visionRequestFrames(visionFrames.value);
  lastPreviewSize = visionFrames.value.length;
  visionRequest = new AbortController();
  try {
    const result = await api.recognizeSign(sessionId, frames, visionRequest.signal, {
      visionGroup, stage: final ? 'vision_final' : 'vision_preview',
    });
    if (epoch !== visionEpoch || !multimodalEnabled.value) return;
    previewFailed.value = !final && result.status === 'unavailable' && !!result.outputIssue;
    if (previewFailed.value) return;
    signRecognition.value = result;
    if (result.status === 'unavailable' && !final) cameraError.value = result.notice ?? '模型暂时不可用。';
    else notice.value = result.notice ?? null;
    tokens.value = result.recognizedSequence.map((word) => ({
      gloss: word.gloss,
      confidence: word.confidence,
    }));
    alternatives.value =
      result.recognizedSequence[0]?.alternatives.map((item) => ({
        gloss: item.gloss,
        distance: 1 - item.confidence,
      })) ?? [];
    meta.value = {
      mode: 'continuous',
      source: 'qwen_multimodal',
      modelId: result.modelId,
      note: '根据连续采样画面与词库动作描述进行匹配',
    };

    if (result.incompleteTurn) {
      conv.applySignResult(result.incompleteTurn, SOURCE_LABELS.qwen_multimodal);
      notice.value = null;
      void session.refresh();
    } else if (final && result.status !== 'unavailable' && tokens.value.length) {
      await runSign({
        sessionId,
        source: 'qwen_multimodal',
        recognitionMode: 'continuous',
        glossSequence: tokens.value,
        status: result.status,
        timestamp: Date.now(),
        modelMeta: { modelId: result.modelId, frames: frames.length },
      }, recognizedDictionaryActions.value, visionGroup);
      if (epoch !== visionEpoch) return;
    }
    if (result.status === 'unavailable' || final) {
      cameraOn.value = false;
      stopMultimodalRecognition();
    }
  } catch (err) {
    if (epoch === visionEpoch) {
      cameraError.value = errorText(err);
      cameraOn.value = false;
      stopMultimodalRecognition();
    }
  } finally {
    if (epoch === visionEpoch) {
      multimodalBusy.value = false;
    }
  }
}

function connectSocket() {
  if (!mounted || !session.sessionId || ws) return;
  try {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws/session/${session.sessionId}`);
    ws.onopen = (event) => {
      if (event.target !== ws) return;
      trace.connected = true;
      retry = 0;
    };
    ws.onmessage = (event) => {
      if (event.target !== ws) return;
      try {
        const payload = JSON.parse(event.data) as WsEvent;
        if (payload.type === 'execution.updated') void session.refreshExecution(payload.traceId);
        else trace.handleSocketEvent(payload);
      } catch {
        /* 非 JSON 事件忽略 */
      }
    };
    ws.onclose = (event) => {
      if (event.target !== ws) return;
      ws = null;
      trace.connected = false;
      if (retry < 5) {
        retry += 1;
        retryTimer = setTimeout(connectSocket, 1000 * 2 ** (retry - 1));
      }
    };
    ws.onerror = (event) => {
      if (event.target === ws) ws?.close();
    };
  } catch {
    trace.connected = false;
  }
}

function closeSocket() {
  trace.connected = false;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  ws?.close();
  ws = null;
}

async function loadGlossOptions() {
  try {
    const { items } = await api.signDictionaryIndex();
    glossOptions.value = items.map((entry) => entry.gloss);
  } catch {
    glossOptions.value = [];
  }
}

function errorText(err: unknown): string {
  if (err instanceof ApiRequestError) return err.message;
  return (err as Error).message ?? '请求失败';
}

async function runSign(recognition: RecognitionResult, dictionaryActions?: SignDictionaryAction[], group?: string): Promise<boolean> {
  if (!session.sessionId || conv.busy || session.switching) return false;
  const revision = session.revision;
  conv.busy = true;
  notice.value = null;
  startTrace();
  try {
    const res = await session.trackTurn(recognition.sessionId, api.signToText(recognition.sessionId, recognition, group));
    if (revision !== session.revision) return false;
    conv.applySignResult(res, SOURCE_LABELS[recognition.source] ?? recognition.source);
    conv.attachTurnMeta({
      glosses: recognition.glossSequence.map((g) => g.gloss),
      dictionaryActions,
    });
    return true;
  } catch (err) {
    if (revision === session.revision) notice.value = errorText(err);
    return false;
  } finally {
    if (revision === session.revision) {
      conv.busy = false;
      startTrace();
      void session.refresh();
    } else {
      void session.refreshHistory();
    }
  }
}

function translateRecent() {
  const frames =
    recentFrames.value.length >= 6 ? [...recentFrames.value] : lastFrame.value ? [lastFrame.value] : [];
  if (frames.length === 0) return;
  handleSegment(frames);
}

function clearSentenceTimer() {
  if (sentenceTimer) {
    clearTimeout(sentenceTimer);
    sentenceTimer = null;
  }
}

function scheduleCommit() {
  clearSentenceTimer();
  sentenceTimer = setTimeout(() => {
    sentenceTimer = null;
    void commitSentence();
  }, SENTENCE_GAP_MS);
}

/**
 * 一个手势段识别完成。
 * 不再立刻请求，而是先攒进句子；停顿够久由 commitSentence 整句提交。
 * 这样比三个词只花一次模型调用，也不会把一句话拆成三条消息。
 */
function handleSegment(buffer: number[][]) {
  collecting.value = false;
  const cls = classify(buffer);

  if (!cls) {
    const rej = lastReject.value;
    if (rej?.reason === 'far' && rej.closest) {
      notice.value =
        `没认出来：最接近「${rej.closest.gloss}」但距离 ${rej.closest.distance} 超过门限 ` +
        `${rej.closest.limit}。调整动作后再试一次。`;
    } else if (classifierSource.value === 'rules') {
      notice.value = '本地规则无法识别这个动作，可以启用多模态理解通路。';
    } else {
      notice.value = '这一下没看清，再比一次试试。';
    }
    return;
  }

  lastChannel =
    cls.channel === 'template'
      ? { source: 'mediapipe_classifier', modelId: 'template-dtw-v1' }
      : { source: 'browser_rules', modelId: 'rules-v1' };

  sentence.value.push({
    gloss: cls.gloss,
    confidence: cls.confidence,
    distance: cls.distance,
  });

  tokens.value = sentence.value.map((x) => ({ gloss: x.gloss, confidence: x.confidence }));
  // 备选只对单个词有意义；已经在组句时展示会让人以为整句有歧义
  alternatives.value = sentence.value.length === 1 ? (cls.alternatives ?? []) : [];
  meta.value = { mode: 'static', ...lastChannel, note: cls.note };

  if (cls.ambiguous && cls.alternatives?.length) {
    notice.value = `「${cls.gloss}」和「${cls.alternatives[0].gloss}」分不开，先记作「${cls.gloss}」，可以点 × 删掉重比。`;
  } else {
    notice.value = null;
  }

  if (sentence.value.length >= MAX_SENTENCE_WORDS) {
    void commitSentence();
    return;
  }
  scheduleCommit();
}

/** 把攒下来的词一次提交 */
async function commitSentence() {
  clearSentenceTimer();
  if (conv.busy || committing.value || sentence.value.length === 0) return;
  if (!session.sessionId) return;

  const items = [...sentence.value];
  const revision = session.revision;
  committing.value = true;
  sentence.value = [];
  alternatives.value = [];

  const uncertain = items.some((x) => x.confidence < 0.55);
  const ok = await runSign({
    sessionId: session.sessionId,
    recognitionMode: 'static',
    source: lastChannel.source as RecognitionResult['source'],
    status: uncertain ? 'uncertain' : 'success',
    glossSequence: items.map((x) => ({ gloss: x.gloss, confidence: x.confidence })),
    timestamp: Date.now(),
    modelMeta: { modelId: lastChannel.modelId },
  });

  // 失败就把句子还回去，别让用户白比一场
  if (revision !== session.revision) return;
  if (!ok) sentence.value = items;
  committing.value = false;
}

function removeWord(index: number) {
  sentence.value.splice(index, 1);
  tokens.value = sentence.value.map((x) => ({ gloss: x.gloss, confidence: x.confidence }));
  if (sentence.value.length === 0) clearSentenceTimer();
  else scheduleCommit();
}

function clearSentence() {
  clearSentenceTimer();
  sentence.value = [];
  tokens.value = [];
  alternatives.value = [];
  meta.value = null;
  notice.value = null;
}

function onFrame(payload: { frame: number[]; hands: number; ts: number }) {
  if (!cameraOn.value || mode.value !== 'sign' || multimodalEnabled.value) return;
  lastFrame.value = payload.frame;
  recentFrames.value.push(payload.frame);
  if (recentFrames.value.length > 24) recentFrames.value.shift();
  if (conv.busy || committing.value) return;

  const result = segmenter.push(payload.frame, payload.ts);
  collecting.value = result.state === 'collecting';
  if (result.state === 'emitted' && result.buffer) handleSegment(result.buffer);
}

async function submitManual() {
  const words = [...manualQueue.value, ...manualGloss.value.trim().split(/[\s/、，,]+/u).filter(Boolean)];
  if (!words.length || !session.sessionId || conv.busy || session.switching || multimodalEnabled.value) return;
  if (words.length > MAX_SENTENCE_WORDS) {
    notice.value = `每轮最多选择 ${MAX_SENTENCE_WORDS} 个词。`;
    return;
  }
  const unknown = words.filter(word => !glossOptions.value.includes(word));
  if (unknown.length) {
    notice.value = `手语词库中没有「${unknown.join('、')}」。可以从输入框的候选词中选择。`;
    return;
  }
  tokens.value = words.map(gloss => ({ gloss, confidence: 1 }));
  alternatives.value = [];
  meta.value = { mode: 'manual', source: 'manual', modelId: 'manual-input' };
  const ok = await runSign({
    sessionId: session.sessionId,
    recognitionMode: 'manual',
    source: 'manual',
    status: 'success',
    glossSequence: tokens.value,
    timestamp: Date.now(),
    modelMeta: { modelId: 'manual-input' },
  });
  if (ok) {
    manualGloss.value = '';
    manualQueue.value = [];
  }
}

function onTextEnter(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  void sendText();
}

async function sendText() {
  const text = textInput.value.trim();
  if (!text || !session.sessionId || conv.busy || session.switching) return;
  const revision = session.revision;
  conv.busy = true;
  notice.value = null;
  const message = conv.addStaff(text, '普通话输入');
  startTrace();
  try {
    const id = session.sessionId;
    const res = await session.trackTurn(id, api.textToSign(id, text));
    if (revision !== session.revision) return;
    conv.applyTextToSign(res, message);
    textInput.value = '';
  } catch (err) {
    if (revision === session.revision) {
      message.failed = true;
      message.notice = errorText(err);
      message.steps = [...liveSteps.value];
      notice.value = null;
    }
  } finally {
    if (revision === session.revision) {
      conv.busy = false;
      void session.refresh();
    } else {
      void session.refreshHistory();
    }
  }
}

async function onConfirm(text: string) {
  if (!session.sessionId || !conv.pending || conv.busy || session.switching) return;
  const revision = session.revision;
  const traceId = conv.pending.traceId;
  conv.busy = true;
  startTrace();
  try {
    const id = session.sessionId;
    const res = await session.trackTurn(id, api.confirm(id, text, traceId));
    if (revision !== session.revision) return;
    conv.resolvePending(res.translation ?? text, res.traceId, res.execution);
    conv.lastTranslation = res.translation ?? text;
    notice.value = null;
    await session.refresh();
  } catch (err) {
    if (revision === session.revision) notice.value = errorText(err);
  } finally {
    if (revision === session.revision) conv.busy = false;
    else void session.refreshHistory();
  }
}

function resetInput() {
  cameraWindowOpen.value = false;
  cameraError.value = '';
  stopMultimodalRecognition();
  cameraOn.value = false;
  signRecognition.value = null;
  lastFrame.value = null;
  recentFrames.value = [];
  textInput.value = '';
  manualGloss.value = '';
  manualQueue.value = [];
  committing.value = false;
  collecting.value = false;
  clearSentence();
  segmenter.reset();
  runStart.value = 0;
}

watch(
  () => session.sessionId,
  (id) => {
    resetInput();
    retry = 0;
    closeSocket();
    if (!id) return;
    connectSocket();
  },
  { flush: 'sync' },
);

onMounted(async () => {
  try {
    await session.init();
  } catch (err) {
    notice.value = errorText(err);
  }
  if (mounted && new URLSearchParams(location.search).get('camera') === '1') openCameraWindow();
  await loadTemplates();
  await loadGlossOptions();
  void loadGlossImages();
  connectSocket();
});

onBeforeUnmount(() => {
  mounted = false;
  stopMultimodalRecognition();
  clearSentenceTimer();
  closeSocket();
});
</script>

<template>
  <div class="console">
    <section ref="chatEl" class="communication" aria-label="双向沟通"
      :style="{ '--composer-size': composerSize + 'px' }">
      <header class="stage-head">
        <div class="stage-title">
          <h1>双向沟通</h1>
          <span class="scene-badge">{{ sceneLabel }} · {{ session.scene }}</span>
        </div>
        <div class="stage-info">
          <span class="live"><i aria-hidden="true"></i>{{ trace.connected ? '实时连接' : '离线' }}</span>
          <span class="round-count">第 {{ roundCount }} 轮</span>
          <button ref="cameraLauncher" class="camera-launch" type="button"
            aria-controls="sign-camera-window" :aria-expanded="cameraWindowOpen"
            aria-label="打开摄像头浮窗" title="打开摄像头浮窗，Alt + Shift + S 开始手语识别"
            @click="openCameraWindow">
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <rect x="2" y="5" width="11" height="10" rx="1"/><path d="m13 8 5-3v10l-5-3"/>
            </svg><span>摄像头</span>
          </button>
        </div>
      </header>

      <ChatStream
        :messages="conv.messages"
        :pending="pending"
        :busy="conv.busy || finalizingVision"
        :live-steps="liveSteps"
        :gloss-images="glossImages"
        :dictionary-size="glossOptions.length || undefined"
        @suggest="applySuggestion"
        @confirm="onConfirm"
      />
      <p v-if="notice" class="notice" role="status">
        {{ notice }}
        <button type="button" aria-label="关闭提示" @click="notice = null">×</button>
      </p>

      <PanelDivider
        v-model="composerHeight" orientation="horizontal" reverse
        :min="137" :max="maxComposerHeight" :default-size="206"
        controls="console-composer" label="调整输入区高度"
        storage-key="signbridge:composer-height:v2"
      />
      <div id="console-composer" class="composer" :class="{ short: composerSize < 185 }">
        <div class="composer-inner">
          <div class="mode-tabs" role="tablist" aria-label="翻译方向">
            <button type="button" role="tab" :aria-selected="mode === 'sign'" @click="switchMode('sign')">手语 → 普通话</button>
            <button type="button" role="tab" :aria-selected="mode === 'text'" @click="switchMode('text')">普通话 → 手语</button>
          </div>
          <div v-if="mode === 'sign' && manualQueue.length" class="tray" aria-label="待翻译词条">
            <span v-for="(word, i) in manualQueue" :key="i" class="tray-chip">
              {{ word }}<button type="button" :aria-label="'移除' + word" @click="manualQueue.splice(i, 1)">×</button>
            </span>
            <button type="button" class="tray-clear" @click="manualQueue = []">清空</button>
          </div>
          <form class="composer-row" @submit.prevent="mode === 'sign' ? submitManual() : sendText()">
            <label class="field">
              <input v-if="mode === 'sign'" ref="activeField" v-model="manualGloss" list="manual-gloss-options"
                aria-label="输入手语词条" placeholder="选择或输入手语词，例如：我 医院" autocomplete="off"
                :disabled="conv.busy || multimodalEnabled" />
              <textarea v-else ref="activeField" v-model="textInput" class="input" rows="1"
                aria-label="输入普通话" placeholder="输入一句话，例如：我要喝水" :disabled="conv.busy"
                @keydown.enter.exact="onTextEnter" />
            </label>
            <datalist id="manual-gloss-options"><option v-for="g in glossOptions" :key="g" :value="g" /></datalist>
            <button class="send" type="submit" :disabled="!session.sessionId || session.switching || conv.busy ||
              (mode === 'sign' ? multimodalEnabled || (!manualQueue.length && !manualGloss.trim()) : !textInput.trim())">
              {{ mode === 'sign' ? '生成译文' : '查找动作' }} <span aria-hidden="true">→</span>
            </button>
          </form>
          <div class="quick" aria-label="常用表达">
            <template v-if="mode === 'sign'">
              <button v-for="g in quickWords" :key="g" type="button" :disabled="manualQueue.length >= MAX_SENTENCE_WORDS || conv.busy || multimodalEnabled"
                @click="manualQueue.push(g)">{{ g }}</button>
            </template>
            <template v-else>
              <button v-for="phrase in ['我要喝水', '谢谢你', '我想去医院挂号']" :key="phrase" type="button"
                @click="applySuggestion({ mode: 'text', text: phrase })">{{ phrase }}</button>
            </template>
          </div>
        </div>
        <footer class="composer-foot">
          <span class="composer-hint">{{ mode === 'sign' ? '打开摄像头识别手语，或选择词条生成译文。' : '按词序检索手语词库，显示命中的动作图。' }}</span>
          <span class="session-usage">会话合计 · {{ sessionUsageLabel }}</span>
        </footer>
      </div>
    </section>

    <FloatingCamera v-if="cameraWindowOpen" :anchor-bottom="chatEl?.querySelector('.stage-head')?.getBoundingClientRect().bottom"
      @close="closeCameraWindow()">
      <template #view>
        <CameraStage ref="cameraStage" bare :active="cameraOn" :enable-local-tracking="!multimodalEnabled"
          :emit-vision-frames="multimodalEnabled && !localCslr" :show-skeleton="true"
          @frame="onFrame" @vision-frame="onVisionFrame" @state="onCameraState" />
      </template>
      <template #action>
        <button v-if="localActive" type="button" class="recognize" @click="toggleCamera">停止本地识别</button>
        <button v-else type="button" class="recognize" :disabled="recognitionDisabled" aria-keyshortcuts="Alt+Shift+S"
          @click="toggleMultimodalRecognition">
          {{ finalizingVision ? '正在翻译…' : cameraLoading ? '正在开启摄像头…' : multimodalEnabled ? '说完了，翻译' : '开始手语识别' }}
          <kbd>Alt + Shift + S</kbd>
        </button>
        <p v-if="multimodalEnabled && tokens.length" class="camera-preview" role="status">
          预览 · {{ tokens.map(t => t.gloss).join(' / ') }}
        </p>
        <p v-if="previewFailed && !finalizingVision" class="camera-disclosure" role="status">本次预览未更新，仍在录制。比划完可点击「说完了，翻译」。</p>
        <p v-else-if="multimodalEnabled && !tokens.length && (localCslr ? localRecording : visionFrames.length) && !finalizingVision" class="camera-disclosure" role="status">正在录制，可以开始比划。</p>
        <p v-if="localActive" class="camera-disclosure">正在使用{{ localLabel }}，画面在浏览器处理。</p>
        <p v-else-if="!multimodalEnabled && !cameraError" class="camera-disclosure">{{ localCslr ? '开始后在本机录制整段视频，由本地 TFNet 识别，画面不上传云端。' : `开始后将采样画面发送给 ${SIGN_VISION_MODEL}。` }}</p>
        <p v-if="cameraError" class="camera-error" role="alert">{{ cameraError }}</p>
      </template>
      <template #details>
        <details class="camera-options">
          <summary>识别选项</summary>
          <button v-if="!multimodalEnabled" type="button" class="camera-link" @click="localCslr = !localCslr">
            {{ localCslr ? '改用云端多模态识别' : '改用本地整段识别' }}
          </button>
          <button v-if="!multimodalEnabled" type="button" class="camera-link" @click="toggleCamera">
            {{ cameraOn ? '关闭本地识别' : '只用本地识别' }}
          </button>
          <button v-if="!multimodalEnabled && recentFrames.length >= 4" type="button" class="camera-link"
            :disabled="conv.busy" @click="translateRecent">翻译最近一段</button>
          <p v-if="localLoaded">{{ localLabel }}可匹配 {{ localWords.length }} 词 · {{ localWords.join('、') }}
            <button type="button" class="camera-link" :disabled="cameraOn || refreshingTemplates" @click="refreshTemplates">
              {{ refreshingTemplates ? '正在读取…' : '刷新模板' }}
            </button>
          </p>
          <p v-else>正在读取本地动作模板…</p>
          <p v-if="poorWords.length">「{{ poorWords.join('、') }}」样本差异较大。</p>
          <div v-if="sentence.length" class="queued-local">{{ sentence.length }} 个词待翻译
            <button type="button" class="camera-link" @click="commitSentence">现在翻</button>
            <button type="button" class="camera-link" @click="clearSentence">清空</button>
          </div>
          <GlossList v-if="tokens.length || collecting" :tokens="tokens" :removable="sentence.length > 0"
            :mode="meta?.mode" :source="meta?.note ?? meta?.source" :model-id="meta?.modelId"
            :collecting="collecting" :note="mappingNote" :alternatives="alternatives" @remove="removeWord" />
          <SourceBadge v-if="meta" :source="meta.source" :model-id="meta.modelId" />
        </details>
      </template>
    </FloatingCamera>
  </div>
</template>

<style scoped>
.console {
  container: console / inline-size;
  height: 100%;
  min-height: 300px;
  min-width: 0;
}
.communication { display: flex; flex-direction: column; height: 100%; min-width: 0; min-height: 0; }
.stage-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 14px;
  border-bottom: 3px solid var(--line); padding: 14px clamp(16px, 3vw, 30px); }
.stage-title, .stage-info { display: flex; align-items: center; gap: 12px; min-width: 0; }
.stage-title h1 { margin: 0; font: 700 22px/1.25 var(--font-display, var(--serif)); white-space: nowrap; }
.scene-badge { color: var(--muted); border: 2px solid var(--line); padding: 0 8px;
  font: 10px/19px var(--font-mono, var(--mono)); white-space: nowrap; }
.stage-info { color: var(--muted); font: 10px var(--font-mono, var(--mono)); white-space: nowrap; }
.live { display: inline-flex; align-items: center; gap: 6px; }
.live i { width: 6px; height: 6px; background: var(--alt); border-radius: 50%; box-shadow: 0 0 0 3px rgb(var(--signal-rgb) / .2); }
.camera-launch { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; padding: 5px 9px;
  border: 2px solid var(--ink); background: var(--surface); color: var(--ink); font-size: 12px; }
.camera-launch svg { width: 17px; height: 17px; }
.camera-launch:hover { background: var(--accent-soft); }
.communication :deep(.stream) { flex: 1; min-height: 0; width: 100%; }
.communication > .panel-divider { flex: 0 0 12px; }
.notice { display: flex; align-items: center; justify-content: space-between; gap: 10px; max-height: 5em; overflow: auto;
  margin: 4px clamp(16px, 3vw, 30px); padding: 5px 10px; border: 1px solid var(--ink); background: var(--accent-soft); font-size: 12px; }
.notice button { color: inherit; background: none; border: 0; font-size: 18px; }
.composer { flex: 0 0 var(--composer-size); min-height: 0; overflow-y: auto; display: flex; flex-direction: column;
  padding: 8px clamp(16px, 3vw, 30px) 9px; border-top: 0; }
.composer-inner, .composer-foot { width: min(100%, 880px); margin-inline: auto; }
.composer-inner { display: flex; flex: 1; flex-direction: column; align-items: stretch; }
.mode-tabs { display: inline-flex; align-self: flex-start; border: 2px solid var(--line); padding: 3px; margin-bottom: 8px; }
.mode-tabs button { border: 0; padding: 6px 12px; color: var(--muted); background: none; min-height: 30px; }
.mode-tabs button[aria-selected='true'] { background: var(--ink); color: var(--bg); }
.composer-row { display: flex; gap: 10px; flex: 1; min-height: 42px; align-items: stretch; }
.field { min-width: 0; flex: 1; display: flex; }
.composer-row .field { min-height: 42px; padding: 0 12px; background: var(--surface); border: 2px solid var(--ink); }
.field input, .field textarea { display: block; align-self: stretch; flex: 1; width: 100%; min-width: 0; background: transparent;
  padding: 10px 0; border: 0; outline: none; font: inherit; font-size: 14px; resize: none; color: var(--ink); }
.field:focus-within { box-shadow: 0 0 0 3px var(--accent-soft); }
.send { flex: none; min-width: 100px; min-height: 42px; align-self: flex-end; border: 2px solid var(--ink);
  padding: 10px 15px; background: var(--accent); color: var(--accent-ink, var(--ink)); box-shadow: 3px 3px 0 var(--ink); }
.quick { display: flex; gap: 6px; margin-top: 8px; overflow: auto; }
.send { display: inline-flex; align-items: center; justify-content: center; gap: 8px; font-size: 14px; }
.send:disabled { cursor: not-allowed; opacity: .45; }
.mode-tabs button { font-size: 12px; }
.quick button { flex: none; padding: 4px 10px; background: var(--surface); color: var(--muted); border: 2px solid var(--ink); font-size: 12px; }
.tray { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 6px; }
.tray-chip { display: inline-flex; align-items: center; gap: 4px; padding: 1px 6px; font-size: 12px; background: var(--accent-soft); border: 1px solid var(--ink); }
.tray-chip button, .tray-clear { border: none; background: transparent; color: inherit; }
.composer-foot { display: flex; justify-content: space-between; align-items: end; gap: 10px; flex: none;
  color: var(--muted); font: 10px/1.4 var(--font-mono, var(--mono)); margin-top: 5px; }
.session-usage { margin-left: auto; white-space: nowrap; font-variant-numeric: tabular-nums; }
.recognize { width: 100%; min-height: 36px; display: flex; align-items: center; justify-content: space-between; gap: 5px;
  border: 2px solid var(--ink); padding: 5px 9px; background: var(--accent); color: var(--accent-ink, var(--ink)); font-weight: 650; }
.recognize:disabled { opacity: .65; }
.recognize kbd { font: 9px var(--font-mono, var(--mono)); padding: 2px; white-space: nowrap; }
.camera-options { font-size: 12px; color: var(--muted); }
.camera-options summary { cursor: pointer; min-height: 22px; }
.camera-options p, .camera-error, .camera-preview { margin: 5px 0; }
.camera-disclosure { margin: 4px 0 0; font-size: 10px; color: var(--muted); }
.camera-preview { overflow-wrap: anywhere; font-size: 12px; }
.camera-error { font-size: 12px; line-height: 1.5; color: var(--ink); }
.camera-link { padding: 3px 0; border: 0; background: none; color: var(--ink); text-decoration: underline; margin-right: 8px; }
.short .quick, .short .composer-hint { display: none; }
@container console (max-width: 680px) { .scene-badge, .round-count, .composer-hint { display: none; } .stage-info { gap: 8px; } }
@container console (max-width: 440px) {
  .quick, .live, .camera-launch span, .send span { display: none; }
  .stage-head { padding: 9px 12px; }
  .composer { padding-inline: 12px; }
  .composer-row { gap: 6px; }
  .composer-row .send { min-width: 68px; padding: 8px; }
}
@container camera (max-width: 275px) { .recognize kbd { display: none; } .recognize { justify-content: center; } }
</style>
