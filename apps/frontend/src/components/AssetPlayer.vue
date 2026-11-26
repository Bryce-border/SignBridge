<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import type { SignPlan } from '@signbridge/shared';
import SkeletonPlayer from './SkeletonPlayer.vue';
import { useClassifier } from '@/composables/useClassifier';

const props = defineProps<{ plan: SignPlan | null }>();

const { templateFile } = useClassifier();
const index = ref(-1);
const playing = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;

const current = computed(() => {
  if (!props.plan || index.value < 0) return null;
  return props.plan.actions[index.value] ?? null;
});

/**
 * 如果这个词有自采样本，就回放用户自己录的关键点序列，
 * 而不是一张占位卡。对应参考目录里 pose-to-video / 数字人的思路，
 * 但不需要任何第三方视频或 3D 资产。
 */
const currentSequences = computed(() => {
  const concept = current.value?.concept;
  if (!concept) return null;
  const word = templateFile.value?.words.find((w) => w.gloss === concept);
  return word && word.sequences.length > 0 ? word.sequences : null;
});

function clear() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  playing.value = false;
}

function step() {
  if (!props.plan) return;
  if (index.value >= props.plan.actions.length - 1) {
    clear();
    return;
  }
  index.value += 1;
  timer = setTimeout(step, 1600);
}

function play() {
  if (!props.plan || props.plan.actions.length === 0) return;
  clear();
  index.value = 0;
  playing.value = true;
  timer = setTimeout(step, 1600);
}

function stop() {
  clear();
  index.value = -1;
}

onBeforeUnmount(clear);
</script>

<template>
  <div v-if="plan" class="player">
    <div class="head">
      <div class="left">
        <span class="badge" :class="plan.status === 'complete' ? 'ok' : 'warn'">
          {{
            plan.status === 'complete'
              ? '表达完整'
              : plan.status === 'partial'
                ? '部分可表达'
                : '素材库不支持'
          }}
        </span>
        <span v-if="!plan.verified" class="badge warn">素材未核验</span>
      </div>
      <div class="ctrl">
        <button class="btn sm" :disabled="plan.actions.length === 0" @click="playing ? stop() : play()">
          {{ playing ? '停止' : '播放' }}
        </button>
      </div>
    </div>

    <div class="screen">
      <template v-if="current">
        <SkeletonPlayer
          v-if="currentSequences"
          :key="`sk-${current.concept}`"
          :sequences="currentSequences"
          :frame-size="templateFile?.featureSize ?? 91"
        />
        <video
          v-else-if="current.mediaType !== 'placeholder' && current.path"
          :key="current.signAssetId ?? current.concept"
          :src="current.path"
          class="media"
          autoplay
          muted
          loop
          playsinline
        ></video>
        <div v-else class="ph">
          <div class="glyph">{{ current.concept.slice(0, 1) }}</div>
          <div class="concept">{{ current.concept }}</div>
          <div class="note">占位素材 · 未经手语核验</div>
        </div>
        <div class="seq mono">
          {{ index + 1 }} / {{ plan.actions.length }} · {{ current.signAssetId }}
        </div>
      </template>

      <div v-else class="idle">
        <p class="idle-title">
          {{ plan.actions.length === 0 ? '没有可播放的动作' : `${plan.actions.length} 个动作待播放` }}
        </p>
        <p class="idle-sub">
          {{
            plan.actions.length === 0
              ? '这句话里的概念都不在素材库里。系统不会用别的动作凑数。'
              : plan.actions.map((a) => a.concept).join(' → ')
          }}
        </p>
      </div>
    </div>

    <div v-if="plan.actions.length > 0" class="dots">
      <span
        v-for="(a, i) in plan.actions"
        :key="a.concept + i"
        class="dot"
        :class="{ on: i === index, verified: a.verified }"
      ></span>
    </div>

    <div v-if="plan.unsupportedConcepts.length > 0" class="miss">
      素材库暂不支持：<b>{{ plan.unsupportedConcepts.join('、') }}</b>
    </div>
  </div>
</template>

<style scoped>
.player {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.left {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.screen {
  position: relative;
  height: clamp(170px, 26vh, 290px);
  flex: 0 0 auto;
  border-radius: 12px;
  border: 1px solid var(--line);
  background:
    radial-gradient(90% 90% at 50% 0%, rgb(var(--blue-rgb) / 0.08), transparent 60%),
    var(--panel-2);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.media {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.ph {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.glyph {
  width: 74px;
  height: 74px;
  border-radius: 18px;
  display: grid;
  place-items: center;
  font-size: 34px;
  font-weight: 600;
  color: var(--accent);
  background: linear-gradient(180deg, rgb(var(--accent-rgb) / 0.18), rgb(var(--accent-rgb) / 0.05));
  border: 1px solid rgb(var(--accent-rgb) / 0.35);
}

.concept {
  font-size: 20px;
  font-weight: 600;
  letter-spacing: 0.06em;
}

.note {
  font-size: 11.5px;
  color: var(--warn);
}

.seq {
  position: absolute;
  left: 10px;
  top: 10px;
  padding: 2px 8px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.55);
  border: 1px solid rgba(255, 255, 255, 0.16);
  font-family: var(--mono);
  font-size: 10px;
  color: #f2efe9;
  white-space: nowrap;
}

.idle {
  padding: 22px;
  text-align: center;
}

.idle-title {
  margin: 0 0 6px;
  font-size: 14px;
  color: var(--text-dim);
}

.idle-sub {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted);
  line-height: 1.7;
}

.dots {
  display: flex;
  gap: 6px;
  justify-content: center;
}

.dot {
  width: 22px;
  height: 3px;
  border-radius: 2px;
  background: rgb(var(--ink-rgb) / 0.14);
}

.dot.on {
  background: var(--accent);
}

.dot.verified.on {
  background: var(--accent);
}

.miss {
  padding: 9px 12px;
  border-radius: 9px;
  background: var(--warn-soft);
  border: 1px solid rgb(var(--warn-rgb) / 0.28);
  color: var(--warn);
  font-size: 12.5px;
}
</style>
