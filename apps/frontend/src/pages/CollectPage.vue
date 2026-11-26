<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { dtwDistance, resampleFrames, frameDistance, suggestThreshold } from '@signbridge/shared';
import { trimStaticEdges } from '@/vision/normalize';
import CameraStage from '@/components/CameraStage.vue';
import { api, ApiRequestError } from '@/services/api';
import { useClassifier } from '@/composables/useClassifier';
import { VERDICT_TEXT, runLeaveOneOut } from '@/vision/selfTest';
import type { SelfTestResult } from '@/vision/selfTest';

const FRAME_COUNT = 16;
const TARGET_REPS = 20;
const RECORD_MS = 2000;

interface Sample {
  gloss: string;
  sequence: number[][];
  frames: number;
  motion: number;
  at: number;
}

const GREETING_WORDS = ['我', '你', '来', '去', '你好', '你们好', '大家好', '早上好', '爱'];

const cameraOn = ref(false);
const allGlosses = ref<string[]>([]);
const gloss = ref('你好');
const signerId = ref(localStorage.getItem('signbridge.signerId') ?? 'signer-1');

const phase = ref<'idle' | 'counting' | 'recording'>('idle');
const countdown = ref(3);
const progress = ref(0);
const tip = ref<string | null>(null);
const warning = ref<string | null>(null);
const samples = ref<Sample[]>([]);
const saving = ref(false);
const saveResult = ref<{ words: number; sequences: number; threshold: number } | null>(null);
const serverStatus = ref<{ exists: boolean; totalSequences: number; words: number; threshold: number } | null>(null);

/** 保存后 samples 会被清空，但自测还需要看这批数据，所以留一份快照 */
const lastSaved = ref<Sample[] | null>(null);
const testing = ref(false);
const selfTest = ref<SelfTestResult | null>(null);


const { loadTemplates, stats, profiles } = useClassifier();

const camState = ref<'idle' | 'loading' | 'running' | 'error'>('idle');

const camStateText = computed(
  () =>
    ({ idle: '未开启', loading: '加载模型', running: '实时', error: '不可用' })[camState.value],
);

const repProgress = computed(() => Math.min(1, currentCount.value / TARGET_REPS));

/** 已保存模板的质量：类内离散度越大，说明同一个词每次比得越不一样 */
const qualityOf = computed(() => {
  const map = new Map<string, { spread: number; quality: string; count: number }>();
  for (const p of profiles.value) {
    map.set(p.gloss, { spread: p.spread, quality: p.quality, count: p.rawCount });
  }
  return map;
});

/** 只有一段样本时无法验证一致性，和"录得很散"一样不可靠 */
const isWeak = (q?: string) => q === 'poor' || q === 'single';

const poorCount = computed(() => profiles.value.filter((p) => isWeak(p.quality)).length);

function onCameraState(payload: { state: 'idle' | 'loading' | 'running' | 'error' }) {
  camState.value = payload.state;
  // 摄像头启动失败（没授权、设备被占用）时把开关复位，避免按钮和状态打架
  if (payload.state === 'error') cameraOn.value = false;
}

let buffer: number[][] = [];
let captureStart = 0;
let timers: Array<ReturnType<typeof setTimeout>> = [];

const counts = computed(() => {
  const map = new Map<string, number>();
  for (const s of samples.value) map.set(s.gloss, (map.get(s.gloss) ?? 0) + 1);
  return map;
});

const currentCount = computed(() => counts.value.get(gloss.value) ?? 0);
const totalSamples = computed(() => samples.value.length);
const touchedWords = computed(() => counts.value.size);
const canSave = computed(() => samples.value.length > 0 && !saving.value);

const orderedWords = computed(() => allGlosses.value);

function clearTimers() {
  timers.forEach(clearTimeout);
  timers = [];
}

function setGloss(word: string) {
  if (phase.value !== 'idle') return;
  gloss.value = word;
  tip.value = null;
  warning.value = null;
}

function startCapture() {
  if (phase.value !== 'idle' || !gloss.value) return;
  clearTimers();
  warning.value = null;
  tip.value = null;
  countdown.value = 3;
  phase.value = 'counting';

  const tick = () => {
    if (countdown.value > 1) {
      countdown.value -= 1;
      timers.push(setTimeout(tick, 700));
      return;
    }
    beginRecording();
  };
  timers.push(setTimeout(tick, 700));
}

function beginRecording() {
  buffer = [];
  progress.value = 0;
  captureStart = performance.now();
  phase.value = 'recording';
  timers.push(setTimeout(finishCapture, RECORD_MS + 150));
}

function onFrame(payload: { frame: number[]; hands: number; ts: number }) {
  if (phase.value !== 'recording') return;
  if (payload.hands > 0) buffer.push(payload.frame);
  progress.value = Math.min(1, (payload.ts - captureStart) / RECORD_MS);
}

function finishCapture() {
  clearTimers();
  phase.value = 'idle';
  progress.value = 0;

  const frames = buffer;
  buffer = [];

  if (frames.length < 10) {
    warning.value = `只抓到 ${frames.length} 帧有效画面，太少了。把手完整放进画面，再录一次。`;
    return;
  }

  if (!cameraOn.value) {
    warning.value = '摄像头已关闭，这次录制无效。';
    return;
  }

  const sequence = resampleFrames(trimStaticEdges(frames), FRAME_COUNT);
  let motion = 0;
  for (let i = 1; i < sequence.length; i += 1) {
    motion += frameDistance(sequence[i], sequence[i - 1]);
  }
  motion = motion / Math.max(1, sequence.length - 1);

  samples.value.push({
    gloss: gloss.value,
    sequence,
    frames: frames.length,
    motion: Number(motion.toFixed(4)),
    at: Date.now(),
  });

  if (motion < 0.004) {
    warning.value = '这次几乎没动。如果这个词本来就有动作，建议重录一次；如果是静态词可以保留。';
  } else {
    tip.value = `已记录「${gloss.value}」第 ${currentCount.value} 次（${frames.length} 帧）。`;
  }
}

function undoLast() {
  const list = samples.value.filter((s) => s.gloss === gloss.value);
  if (list.length === 0) return;
  const last = list[list.length - 1];
  samples.value = samples.value.filter((s) => s !== last);
  tip.value = `已撤销「${gloss.value}」一次。`;
}

function clearWord() {
  samples.value = samples.value.filter((s) => s.gloss !== gloss.value);
  tip.value = `已清空「${gloss.value}」的样本。`;
}

const r4 = (v: number) => Math.round(v * 10000) / 10000;

async function save() {
  if (!canSave.value) return;
  saving.value = true;
  tip.value = null;
  warning.value = null;

  const grouped = new Map<string, number[][][]>();
  for (const s of samples.value) {
    const list = grouped.get(s.gloss) ?? [];
    list.push(s.sequence.map((frame) => frame.map(r4)));
    grouped.set(s.gloss, list);
  }

  try {
    const res = await api.saveRecordings({
      signerId: signerId.value || 'signer-1',
      frameCount: FRAME_COUNT,
      words: [...grouped.entries()].map(([word, sequences]) => ({ gloss: word, sequences })),
    });
    saveResult.value = { words: res.words, sequences: res.sequences, threshold: res.threshold };
    lastSaved.value = samples.value;
    samples.value = [];
    await loadTemplates();
    await refreshStatus();
    tip.value = `已保存到服务器（${res.file}）。回到沟通页刷新，就会走模板匹配通道。`;
  } catch (err) {
    warning.value =
      err instanceof ApiRequestError ? err.message : ((err as Error).message ?? '保存失败');
  } finally {
    saving.value = false;
  }
}

const testPool = computed(() =>
  samples.value.length > 0 ? samples.value : (lastSaved.value ?? []),
);

/** 自测用的是"刚保存的那批"还是"还没保存的这批" */
const testPoolIsSaved = computed(() => samples.value.length === 0 && testPool.value.length > 0);

function runSelfTest() {
  if (testPool.value.length === 0) return;
  warning.value = null;
  selfTest.value = null;
  testing.value = true;

  try {
    const outcome = runLeaveOneOut(
      testPool.value.map((s) => ({ gloss: s.gloss, sequence: s.sequence })),
      { frameCount: FRAME_COUNT },
    );
    if (!outcome.ok) {
      warning.value = `${outcome.reason}。现在是：${
        outcome.excluded.length ? `${outcome.excluded.join('、')} 段数不够` : '0 个词达标'
      }。`;
      return;
    }
    selfTest.value = outcome.result;
  } finally {
    testing.value = false;
  }
}

const verdictText = computed(() => (selfTest.value ? VERDICT_TEXT[selfTest.value.verdict] : ''));

const MIN_PER_WORD = 4;

async function refreshStatus() {
  try {
    const s = await api.templateStatus();
    serverStatus.value = {
      exists: s.exists,
      totalSequences: s.totalSequences,
      words: s.words.length,
      threshold: s.threshold,
    };
  } catch {
    serverStatus.value = null;
  }
}

async function loadGlosses() {
  try {
    const { assets } = await api.assets();
    allGlosses.value = Array.from(new Set(assets.map((a) => a.gloss)));
  } catch {
    allGlosses.value = [];
  }
}

function onSignerChange() {
  localStorage.setItem('signbridge.signerId', signerId.value);
}

onMounted(async () => {
  await loadGlosses();
  await loadTemplates();
  await refreshStatus();
});
</script>

<template>
  <div class="page">
    <header class="head">
      <div class="head-main">
        <h2>样本采集</h2>
        <p>先录 3 个词验可分性，再扩到全部。只存关键点数值，画面不落盘。</p>
      </div>
      <div class="head-side">
        <label class="signer">
          <span>采集人</span>
          <input v-model="signerId" maxlength="32" @change="onSignerChange" />
        </label>
        <span class="badge" :class="stats().words > 0 ? 'ok' : 'warn'">
          模板 {{ stats().words }} 词 / {{ stats().sequences || 0 }} 段
        </span>
      </div>
    </header>

    <div class="layout">
      <!-- 摄像头：页面主体，高度跟随视口，不再压成一条 -->
      <section class="panel stage-panel">
        <div class="panel-head">
          <div class="panel-title">摄像头</div>
          <div class="head-right">
            <span
              class="badge"
              :class="camState === 'running' ? 'ok' : camState === 'error' ? 'danger' : 'warn'"
            >
              {{ camStateText }}
            </span>
            <button
              class="btn sm"
              :class="cameraOn ? 'ghost' : 'primary'"
              @click="cameraOn = !cameraOn"
            >
              {{ cameraOn ? '关闭' : '开启' }}
            </button>
          </div>
        </div>

        <div class="stage-body">
          <CameraStage
            bare
            :active="cameraOn"
            :show-skeleton="true"
            @frame="onFrame"
            @state="onCameraState"
          />
        </div>

        <div class="stage-foot">
          <span v-if="warning" class="warn-line">{{ warning }}</span>
          <span v-else-if="tip" class="tip-line">{{ tip }}</span>
          <span v-else class="muted-line">
            站位 0.8–1.5 米，手完整入画；同一个词换两个距离各录几遍。
          </span>
        </div>
      </section>

      <aside class="controls">
        <!-- 主操作：当前词 + 录制 -->
        <section class="panel now-panel">
          <div class="now-top">
            <span class="now-label">正在录制</span>
            <span class="now-reps"><b>{{ currentCount }}</b> / {{ TARGET_REPS }}</span>
          </div>
          <div class="now-word">{{ gloss }}</div>
          <div class="meter"><i :style="{ width: `${Math.round(repProgress * 100)}%` }"></i></div>

          <button class="record-btn" :disabled="phase !== 'idle' || !cameraOn" @click="startCapture">
            <template v-if="phase === 'counting'">准备 {{ countdown }}</template>
            <template v-else-if="phase === 'recording'">录制中…</template>
            <template v-else>录一次</template>
          </button>

          <div class="record-meta">
            <span>{{ cameraOn ? '倒计时 3 秒后录 2 秒' : '先开启摄像头' }}</span>
            <span class="spacer"></span>
            <button class="link" :disabled="currentCount === 0" @click="undoLast">撤销</button>
            <button class="link" :disabled="currentCount === 0" @click="clearWord">清空该词</button>
          </div>
        </section>

        <!-- 选词 -->
        <section class="panel pick-panel">
          <div class="panel-head">
            <div class="panel-title">选词</div>
            <span class="count-note">
              <template v-if="poorCount">红框 {{ poorCount }} 词样本不足或录得不一致</template>
              <template v-else>{{ touchedWords }} / {{ GREETING_WORDS.length }} 词已有样本</template>
            </span>
          </div>

          <div class="chips">
            <button
              v-for="w in GREETING_WORDS"
              :key="w"
              class="chip"
              :class="{
                on: gloss === w,
                filled: (counts.get(w) ?? 0) > 0,
                poor: isWeak(qualityOf.get(w)?.quality),
              }"
              :title="
                qualityOf.get(w)
                  ? qualityOf.get(w)?.quality === 'single'
                    ? '只录过 1 次，无法验证一致性，建议补录到 15 次'
                    : `已保存模板的类内离散度 ${qualityOf.get(w)?.spread}（越小越稳，>0.35 建议重录）`
                  : '还没有保存过这个词'
              "
              @click="setGloss(w)"
            >
              <span>{{ w }}</span>
              <i class="n">{{ Math.max(counts.get(w) ?? 0, qualityOf.get(w)?.count ?? 0) }}</i>
            </button>
          </div>

          <details class="more">
            <summary>其它词条（医院 / 校园场景）</summary>
            <select v-model="gloss" class="input" :disabled="phase !== 'idle'">
              <option v-for="w in orderedWords" :key="w" :value="w">{{ w }}</option>
            </select>
          </details>
        </section>

        <!-- 验收与保存 -->
        <section class="panel verify-panel">
          <div class="panel-head">
            <div class="panel-title">验收与保存</div>
            <span class="badge">{{ totalSamples }} 段待保存</span>
          </div>

          <div class="panel-body">
            <div class="actions">
              <button
                class="btn"
                :disabled="testing || testPool.length === 0"
                @click="runSelfTest"
              >
                {{ testing ? '自测中…' : `自测（${testPool.length} 段）` }}
              </button>
              <button class="btn primary" :disabled="!canSave" @click="save">
                {{ saving ? '保存中…' : `保存（${touchedWords} 词 / ${totalSamples} 段）` }}
              </button>
            </div>
            <p class="hint">留一验证：每段留出来当新录制，其余当模板。保存前唯一的判断依据。</p>

            <div v-if="selfTest" class="result" :class="selfTest.verdict">
              <div class="score">
                <b>{{ Math.round(selfTest.accuracy * 100) }}%</b>
                <span>
                  留一准确率 · 阈值 {{ selfTest.threshold }} · 拒识 {{ selfTest.rejected }}/{{
                    selfTest.total
                  }}
                  <template v-if="testPoolIsSaved"> · 刚保存的那批</template>
                </span>
              </div>

              <div class="rows">
                <div v-for="w in selfTest.words" :key="w.gloss" class="row">
                  <span class="g">{{ w.gloss }}</span>
                  <span class="n" :class="{ bad: w.correct / w.count < 0.7 }">
                    {{ w.correct }}/{{ w.count }}
                  </span>
                  <span v-if="w.rejected" class="rej">拒识 {{ w.rejected }}</span>
                </div>
              </div>

              <p v-if="selfTest.weakest.length" class="confuse">
                最容易混：{{
                  selfTest.weakest.map((c) => `${c.pair}（${c.count} 次）`).join('、')
                }}
              </p>
              <p v-if="selfTest.excluded.length" class="excluded">
                样本不足 {{ MIN_PER_WORD }} 段、未参与：{{ selfTest.excluded.join('、') }}
              </p>
              <p class="verdict-text">{{ verdictText }}</p>
            </div>

            <p class="save-meta">
              <template v-if="saveResult">
                已生成模板 {{ saveResult.words }} 词 / {{ saveResult.sequences }} 段，阈值
                {{ saveResult.threshold }}
              </template>
              <template v-else-if="serverStatus">
                服务器已有 {{ serverStatus.words }} 词 / {{ serverStatus.totalSequences }} 段，阈值
                {{ serverStatus.threshold }}
              </template>
              <template v-else>还没有已保存的模板</template>
            </p>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.page {
  height: 100%;
  padding: 14px 18px 18px;
  display: grid;
  grid-template-rows: auto auto;
  align-content: start;
  gap: 12px;
  overflow-y: auto;
}

.head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
}

.head h2 {
  margin: 0;
  font-size: 22px;
  font-weight: 650;
  letter-spacing: -0.01em;
}

.head p {
  margin: 3px 0 0;
  font-size: 12.5px;
  color: var(--muted);
}

.head-side {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.signer {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--muted);
}

.signer input {
  width: 108px;
  padding: 5px 8px;
  border-radius: 7px;
  border: 1px solid var(--line);
  background: var(--panel-2);
  font-size: 12px;
}

.signer input:focus {
  outline: none;
  border-color: rgb(var(--accent-rgb) / 0.5);
}

.layout {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(344px, 0.8fr);
  gap: 12px;
  align-items: start;
}

/* ---------- 摄像头 ---------- */

.stage-panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.head-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.stage-body {
  padding: 10px 12px 0;
  display: flex;
}

.stage-body > * {
  flex: 1;
  min-width: 0;
}

.stage-foot {
  padding: 0 14px 12px;
  min-height: 20px;
  font-size: 12px;
  line-height: 1.5;
}

.tip-line {
  color: var(--accent);
}

.warn-line {
  color: var(--warn);
}

.muted-line {
  color: var(--muted);
}

/* ---------- 右栏 ---------- */

.controls {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* 当前词 */
.now-panel {
  padding: 14px 16px 12px;
}

.now-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.now-label {
  font-size: 11.5px;
  letter-spacing: 0.06em;
  color: var(--muted);
}

.now-reps {
  font-family: var(--mono);
  font-size: 12px;
  color: var(--muted);
}

.now-reps b {
  font-size: 18px;
  color: var(--accent);
}

.now-word {
  margin-top: 2px;
  font-size: 32px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: 3px;
}

.meter {
  height: 4px;
  margin: 10px 0 12px;
  border-radius: 99px;
  background: rgb(var(--ink-rgb) / 0.07);
  overflow: hidden;
}

.meter i {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, var(--accent), var(--accent-deep));
  transition: width 0.25s ease;
}

.record-btn {
  width: 100%;
  height: 52px;
  border-radius: 11px;
  border: 1px solid rgb(var(--accent-rgb) / 0.5);
  background: linear-gradient(180deg, rgb(var(--accent-rgb) / 0.24), rgb(var(--accent-rgb) / 0.1));
  color: var(--accent-contrast);
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 2px;
  transition: background 0.15s ease;
}

.record-btn:hover:not(:disabled) {
  background: linear-gradient(180deg, rgb(var(--accent-rgb) / 0.34), rgb(var(--accent-rgb) / 0.16));
}

.record-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.record-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
  font-size: 11.5px;
  color: var(--muted);
}

.spacer {
  flex: 1;
}

.link {
  padding: 0;
  border: none;
  background: none;
  font-size: 11.5px;
  color: var(--muted);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.link:hover:not(:disabled) {
  color: var(--text-dim);
}

.link:disabled {
  opacity: 0.35;
  cursor: default;
}

/* 选词 */
.count-note {
  font-size: 11px;
  color: var(--muted);
}

.chips {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  padding: 10px 14px;
}

.chip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 9px;
  border: 1px solid var(--line);
  background: var(--panel-2);
  color: var(--text-dim);
  font-size: 13px;
  transition: border-color 0.15s ease, background 0.15s ease;
}

.chip:hover {
  border-color: var(--line-strong);
}

.chip .n {
  font-family: var(--mono);
  font-size: 11px;
  font-style: normal;
  color: var(--muted);
}

.chip.filled .n {
  color: var(--accent);
}

/* 已保存模板里这个词前后差别太大，识别必然不稳 */
.chip.poor {
  border-color: rgb(var(--danger-rgb) / 0.45);
}

.chip.poor .n {
  color: var(--danger);
}

.chip.on {
  border-color: rgb(var(--accent-rgb) / 0.5);
  background: var(--accent-soft);
  color: var(--accent);
}

.chip.on .n {
  color: var(--accent);
}

.more {
  padding: 0 16px 12px;
  font-size: 11.5px;
  color: var(--muted);
}

.more summary {
  cursor: pointer;
  list-style: none;
  color: var(--muted);
}

.more summary::-webkit-details-marker {
  display: none;
}

.more summary::before {
  content: '＋ ';
}

.more[open] summary::before {
  content: '－ ';
}

.more .input {
  width: 100%;
  margin-top: 8px;
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--panel-2);
  font-size: 12.5px;
}

/* 验收与保存 */
.verify-panel .panel-body {
  padding: 12px 16px 14px;
}

.hint {
  margin: 7px 0 0;
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--muted);
}

.actions {
  display: flex;
  gap: 8px;
}

.actions .btn:first-child {
  flex: 0 0 auto;
}

.actions .btn:last-child {
  flex: 1;
}

.save-meta {
  margin: 10px 0 0;
  font-size: 11px;
  color: var(--muted);
}

.result {
  margin-top: 10px;
  padding: 11px 12px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: rgb(var(--ink-rgb) / 0.028);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.result.good {
  border-color: rgb(var(--accent-rgb) / 0.4);
  background: linear-gradient(180deg, rgb(var(--accent-rgb) / 0.09), rgb(var(--accent-rgb) / 0.02));
}

.result.weak {
  border-color: rgb(var(--warn-rgb) / 0.4);
  background: linear-gradient(180deg, rgb(var(--warn-rgb) / 0.09), rgb(var(--warn-rgb) / 0.02));
}

.result.poor {
  border-color: rgb(var(--danger-rgb) / 0.45);
  background: linear-gradient(180deg, rgb(var(--danger-rgb) / 0.09), rgb(var(--danger-rgb) / 0.02));
}

.score {
  display: flex;
  align-items: baseline;
  gap: 9px;
}

.score b {
  font-family: var(--mono);
  font-size: 24px;
  letter-spacing: -0.5px;
}

.result.good .score b {
  color: var(--accent);
}

.result.weak .score b {
  color: var(--warn);
}

.result.poor .score b {
  color: var(--danger);
}

.score span {
  font-size: 10.5px;
  line-height: 1.4;
  color: var(--muted);
}

.rows {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
}

.row {
  display: flex;
  align-items: baseline;
  gap: 5px;
  font-size: 12px;
}

.row .g {
  color: var(--text);
}

.row .n {
  font-family: var(--mono);
  font-size: 11px;
  color: var(--muted);
}

.row .n.bad {
  color: var(--warn);
}

.row .rej {
  font-size: 10px;
  color: var(--muted);
  opacity: 0.75;
}

.confuse,
.excluded {
  margin: 0;
  font-size: 11px;
  color: var(--muted);
}

.confuse {
  color: var(--warn);
}

.verdict-text {
  margin: 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--text);
}

.result.poor .verdict-text {
  color: var(--danger);
}

@media (max-width: 1180px) {
  .layout {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
