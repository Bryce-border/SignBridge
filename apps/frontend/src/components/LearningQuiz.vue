<script setup lang="ts">
import { computed, ref } from 'vue';
import { buildPractice, sequenceScore } from '@/learning/curriculum';
import type { LearningWord, LessonScene } from '@/learning/curriculum';

const props = defineProps<{ scene: LessonScene; words: LearningWord[] }>();
const emit = defineEmits<{ (e: 'close'): void }>();
const questions = ref(buildPractice(props.scene, props.words));
const position = ref(0);
const choices = ref<number[]>([]);
const checked = ref(false);
const imageFailed = ref(false);
const loadedPictures = ref<string[]>([]);
const scores = ref<Array<number | null>>([]);
const question = computed(() => questions.value[position.value]);
const answer = computed(() => choices.value.map((index) => question.value.options[index]));
const graded = computed(() => scores.value.filter((score): score is number => score !== null));
const total = computed(() => graded.value.length
  ? Math.round(graded.value.reduce((sum, score) => sum + score, 0) / graded.value.length)
  : null);
const ready = computed(() => question.value && !checked.value && !imageFailed.value
  && choices.value.length === question.value.expected.length
  && question.value.pictures.every(({ src }) => loadedPictures.value.includes(src)));

function choose(index: number) {
  if (checked.value) return;
  if (question.value.kind === 'word') choices.value = [index];
  else if (!choices.value.includes(index)) choices.value.push(index);
}

function check() {
  if (!ready.value) return;
  scores.value.push(sequenceScore(question.value.expected, answer.value));
  checked.value = true;
}

function next() {
  if (imageFailed.value && !checked.value) scores.value.push(null);
  choices.value = [];
  loadedPictures.value = [];
  checked.value = false;
  imageFailed.value = false;
  position.value++;
}

function retry() {
  questions.value = buildPractice(props.scene, props.words);
  scores.value = [];
  position.value = 0;
  choices.value = [];
  checked.value = false;
  imageFailed.value = false;
  loadedPictures.value = [];
}
</script>

<template>
  <section class="quiz panel">
    <header class="quiz-head">
      <span>{{ scene.title }} · 场景练习</span>
      <button class="btn ghost sm" type="button" @click="emit('close')">返回学习</button>
    </header>
    <div v-if="question" :key="position" class="quiz-body">
      <p class="step">{{ position + 1 }} / {{ questions.length }}　{{ question.kind === 'word' ? '看图选词' : '排列示例词序' }}</p>
      <h3>{{ question.prompt }}</h3>
      <div v-if="question.kind === 'word' && !imageFailed" class="images">
        <img v-for="(picture, index) in question.pictures" :key="index" :src="picture.src"
          :alt="`待辨认动作，第 ${index + 1} 幅`" @load="loadedPictures.push(picture.src)" @error="imageFailed = true" />
      </div>
      <p v-if="imageFailed" role="status">本题动作图未能加载，可跳过此题，成绩按其余题目计算。</p>
      <template v-else>
        <template v-if="question.kind === 'sentence'">
          <p class="instruction">依次选取词语，组成课中示例词序。点已选词可撤回。</p>
          <div class="assembled" aria-label="已选词序">
            <span v-if="!choices.length">从下方选择第一个词</span>
            <button v-for="(index, slot) in choices" :key="index" class="btn sm" type="button"
              :disabled="checked" :aria-label="`移除第 ${slot + 1} 个词：${question.options[index]}`"
              @click="choices.splice(slot, 1)">{{ question.options[index] }}</button>
          </div>
        </template>
        <div class="options" aria-label="备选词语">
          <button v-for="(option, index) in question.options" :key="index" class="btn"
            :class="{ picked: choices.includes(index) }" type="button"
            :disabled="checked || (question.kind === 'sentence' && choices.includes(index))"
            :aria-pressed="choices.includes(index)" @click="choose(index)">{{ option }}</button>
        </div>
        <div v-if="checked" class="feedback" role="status">
          <strong>本题 {{ scores[position] }} 分</strong>
          <span v-if="scores[position] !== 100">你的答案　{{ answer.join(' → ') }}</span>
          <span>参考答案　{{ question.expected.join(' → ') }}</span>
        </div>
      </template>
      <button v-if="checked || imageFailed" class="btn primary" type="button" @click="next">
        {{ imageFailed ? '跳过此题' : position === questions.length - 1 ? '查看成绩' : '下一题' }}
      </button>
      <button v-else class="btn primary" type="button" :disabled="!ready" @click="check">提交答案</button>
    </div>
    <div v-else class="quiz-body results" aria-live="polite">
      <p class="step">{{ scene.title }} · 本轮成绩</p>
      <h3>{{ total === null ? '暂无成绩' : total + ' 分' }}</h3>
      <p>{{ graded.length }} 题计分，{{ graded.filter((s) => s === 100).length }} 题满分<span v-if="scores.length > graded.length">，{{ scores.length - graded.length }} 题跳过</span>。</p>
      <p class="instruction">看图题按所选词计分，排列题按还原示例词序的程度计分。总分为计分题的平均分。</p>
      <div class="options">
        <button class="btn primary" type="button" @click="retry">再练一次</button>
        <button class="btn ghost" type="button" @click="emit('close')">回到课程</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.quiz { width: 100%; min-width: 0; align-self: start; }
.quiz-head, .quiz-body { padding: clamp(16px, 3vw, 32px); }
.quiz-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; border-bottom: 1px solid var(--line); padding-block: 12px; color: var(--text-dim); font-size: var(--fs-sm); }
.quiz-body { display: grid; justify-items: start; gap: 16px; }
.quiz-body p, .quiz-body h3 { margin: 0; }
.step, .instruction, .assembled > span { color: var(--muted); font-size: var(--fs-sm); }
.quiz-body h3 { font: 600 clamp(22px, 4vw, 34px)/1.4 var(--serif); }
.images, .options, .assembled { display: flex; gap: 8px; flex-wrap: wrap; }
.images img { width: clamp(110px, 18vw, 210px); max-width: 100%; aspect-ratio: 1; object-fit: contain; background: var(--surface-2); border: 1px solid var(--line); border-radius: var(--r-sm); }
.assembled { width: 100%; min-height: 55px; align-items: center; padding: 8px 12px; background: var(--panel-2); border-radius: var(--r-sm); }
.picked { background: var(--accent); border-color: var(--ink); color: var(--ink); }
.feedback { border-left: 2px solid var(--accent); padding-left: 12px; display: grid; gap: 2px; color: var(--text-dim); font-size: var(--fs-sm); }
.feedback strong { color: var(--accent-deep); }
.results h3 { font-size: 48px; }
</style>
