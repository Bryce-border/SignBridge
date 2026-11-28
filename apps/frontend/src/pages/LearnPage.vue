<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import PanelDivider from '@/components/PanelDivider.vue';
import LearningQuiz from '@/components/LearningQuiz.vue';
import LearningCamera from '@/components/LearningCamera.vue';
import { dictionaryImageUrl } from '@/composables/useDictionaryImages';
import { api } from '@/services/api';
import { isSupplementList, lessonScenes, surfaceSupplement } from '@/learning/curriculum';
import type { LearningWord, Supplement } from '@/learning/curriculum';

const scene = ref(lessonScenes[0]);
const selection = ref<string[]>([scene.value.words[0]]);
const sentence = ref('');
const practicing = ref(false);
const dictionary = ref<LearningWord[]>([]);
const supplements = ref<Supplement[]>([]);
const loading = ref(true);
const errors = ref<string[]>([]);
const failedImages = ref(new Set<string>());
const container = ref<HTMLElement>();
const containerWidth = ref(900);
const listWidth = ref(248);
const maxListWidth = computed(() => Math.max(160, Math.min(480, containerWidth.value - 370)));
const actualWidth = computed(() => Math.max(160, Math.min(maxListWidth.value, listWidth.value)));
let observer: ResizeObserver | undefined;

const additions = computed(() => supplements.value.filter((item) => item.scene === scene.value.id));
const courseWords = computed(() => {
  const entries = new Map(dictionary.value.map((word) => [word.gloss, word]));
  for (const item of additions.value) {
    const added = surfaceSupplement(item);
    if (added) entries.set(item.gloss, added);
  }
  return entries;
});
const wordNames = computed(() => [...new Set([
  ...scene.value.words, ...additions.value.filter((item) => courseWords.value.has(item.gloss)).map((item) => item.gloss),
])]);
const practiceWords = computed(() => wordNames.value.flatMap((gloss) => {
  const word = courseWords.value.get(gloss);
  return word && word.pictures.every(({ src }) => !failedImages.value.has(src)) ? [word] : [];
}));
const selectedWords = computed(() => selection.value.map((gloss) => ({ gloss, data: courseWords.value.get(gloss) })));
const expectedSteps = computed(() => selectedWords.value.flatMap(word => word.data?.components ?? [word.gloss]));
const canFollow = computed(() => selectedWords.value.every((word) => word.data?.cameraAvailable));
const pending = computed(() => supplements.value.filter((item) => {
  const word = surfaceSupplement(item);
  return !word || word.pictures.some(({ src }) => failedImages.value.has(src));
}));

function verifyPicture(src: string): Promise<void> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve();
    image.onerror = () => { failedImages.value.add(src); resolve(); };
    image.src = src;
  });
}

async function load() {
  loading.value = true;
  errors.value = [];
  const [lexicon, additional] = await Promise.allSettled([
    api.signDictionary(),
    fetch('/learning/supplement.json', { cache: 'no-cache' }).then(async (response) => {
      if (!response.ok) throw new Error('读取失败');
      const list: unknown = await response.json();
      if (!isSupplementList(list)) throw new Error('填写格式错误');
      return list;
    }),
  ]);
  if (lexicon.status === 'fulfilled' && Array.isArray(lexicon.value?.items)) {
    dictionary.value = lexicon.value.items.map((entry) => {
      const parts = entry.composedFrom?.length ? entry.composedFrom : [entry];
      return {
        gloss: entry.gloss,
        components: parts.map(part => part.gloss),
        description: entry.actionDescription ?? '',
        pictures: parts.flatMap((part) => {
          const src = dictionaryImageUrl(part.imagePath);
          return src ? [{ label: part.gloss, src }] : [];
        }),
        source: entry.matchType === 'composed' ? '词典词条拼合示例' : 'SignTrace · 以手寻语',
        cameraAvailable: true,
      };
    });
  } else errors.value.push('本地手语词库暂未连接，仍可练习示例词序。');
  failedImages.value = new Set();
  if (additional.status === 'fulfilled') {
    supplements.value = additional.value;
    await Promise.all(supplements.value.flatMap((item) =>
      surfaceSupplement(item)?.pictures.map(({ src }) => verifyPicture(src)) ?? [],
    ));
  } else errors.value.push('补词清单未能读取，请检查 supplement.json。');
  loading.value = false;
}

function select(words: string[], text = '') {
  sentence.value = text;
  selection.value = words;
}

function changeScene(next: typeof scene.value) {
  if (scene.value.id === next.id) return;
  scene.value = next;
  practicing.value = false;
  select([next.words[0]]);
}

onMounted(() => {
  void load();
  if (container.value) {
    observer = new ResizeObserver(([entry]) => { containerWidth.value = entry.contentRect.width; });
    observer.observe(container.value);
  }
});
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <section ref="container" class="learn-page" aria-labelledby="learn-title">
    <header class="page-head">
      <div>
        <h2 id="learn-title">一起学手语</h2>
        <p>看词图、学例句，再试着自己比划。</p>
      </div>
      <button v-if="!practicing" type="button" class="btn primary" :disabled="loading" @click="practicing = true">开始场景练习</button>
    </header>
    <nav class="scenes" aria-label="学习场景">
      <button v-for="item in lessonScenes" :key="item.id" class="scene" type="button"
        :aria-pressed="scene.id === item.id" @click="changeScene(item)">{{ item.title }}</button>
    </nav>
    <div v-if="errors.length" class="load-issue" role="status">
      <span>{{ errors.join(' ') }}</span>
      <button type="button" class="btn sm" :disabled="loading" @click="load">重新读取</button>
    </div>
    <LearningQuiz v-if="practicing" :key="scene.id" :scene="scene" :words="practiceWords" @close="practicing = false" />
    <div v-else class="lesson" :style="{ '--list-width': actualWidth + 'px' }">
      <aside id="learn-index" class="index panel">
        <h3>{{ scene.title }}</h3>
        <h4>场景词汇</h4>
        <div class="terms">
          <button v-for="word in wordNames" :key="word" type="button" :aria-pressed="!sentence && selection[0] === word"
            @click="select([word])">{{ word }}</button>
        </div>
        <h4>示例句子</h4>
        <div class="sentences">
          <button v-for="item in scene.sentences" :key="item.text" type="button" :aria-pressed="sentence === item.text"
            @click="select(item.words, item.text)">{{ item.text }}</button>
        </div>
      </aside>
      <PanelDivider v-model="listWidth" class="learn-divider" orientation="vertical" :min="160" :max="maxListWidth"
        :default-size="248" label="调整课程目录宽度" controls="learn-index" storage-key="signbridge:learning-width:v1" />
      <article class="lesson-detail panel">
        <header class="detail-head">
          <span>{{ sentence ? '句子示例' : '词语示范' }}</span>
          <h3>{{ sentence || selection[0] }}</h3>
          <p v-if="sentence">演示词序　{{ selection.join(' → ') }}</p>
        </header>
        <p v-if="loading" role="status">正在加载动作词图…</p>
        <template v-else>
          <ol class="word-sequence" :class="{ single: !sentence }">
            <li v-for="(word, index) in selectedWords" :key="index" class="word">
              <div class="illustrations">
                <figure v-for="(picture, partIndex) in word.data?.pictures" :key="picture.src">
                  <img v-if="!failedImages.has(picture.src)" :src="picture.src" :alt="`${picture.label}的手语动作线描图`"
                    @error="failedImages.add(picture.src)" />
                  <div v-else class="unavailable">图片暂未加载</div>
                  <figcaption v-if="word.data && word.data.pictures.length > 1">{{ partIndex + 1 }}　{{ picture.label }}</figcaption>
                </figure>
                <div v-if="!word.data?.pictures.length" class="unavailable">暂无动作图</div>
              </div>
              <div class="explanation">
                <h4>{{ sentence ? (index + 1) + ' · ' + word.gloss : '动作说明' }}</h4>
                <p>{{ word.data?.description || '动作说明尚未载入。' }}</p>
                <small v-if="word.data">{{ word.data.source }}</small>
              </div>
            </li>
          </ol>
          <p v-if="sentence" class="reference">这组词序用于课堂演示，待手语使用者校订。</p>
          <LearningCamera v-if="canFollow" :key="scene.id + '|' + selection.join('|')" :expected="selection" :expected-steps="expectedSteps" />
        </template>
      </article>
    </div>
    <details v-if="!practicing" class="supplement">
      <summary>学习素材清单<span v-if="pending.length"> · {{ pending.length }} 个词待补</span></summary>
      <div class="supplement-grid">
        <div v-for="item in lessonScenes" :key="item.id">
          <h4>{{ item.title }}</h4>
          <p>{{ pending.filter((word) => word.scene === item.id).map((word) => word.gloss).join('、') || '暂无待补词' }}</p>
        </div>
      </div>
      <div class="supplement-links">
        <a href="/learning/supplement.json" download="supplement.json">下载补词清单</a>
        <a href="/learning/填写说明.md" download="填写说明.md">下载图片与说明填写指南</a>
      </div>
    </details>
  </section>
</template>

<style scoped>
.learn-page { padding: clamp(16px, 2.3vw, 32px); margin: 0 auto; max-width: 1540px; container-type: inline-size; }
.page-head, .load-issue { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.page-head h2 { margin: 0; font-family: var(--serif); font-size: clamp(26px, 3.2vw, 40px); line-height: 1.25; }
.page-head p { color: var(--text-dim); margin: 6px 0 0; }
.scenes { display: flex; flex-wrap: wrap; border-bottom: 2px solid var(--ink); margin: 18px 0; gap: 4px; }
.scene { padding: 8px 10px; color: var(--ink); border: 0; background: transparent; }
.scene:hover { background: var(--surface-2); }
.scene[aria-pressed="true"] { color: var(--bg); background: var(--ink); font-weight: 600; }
.load-issue { margin-bottom: 14px; color: var(--warn); font-size: var(--fs-sm); }
.lesson { display: grid; grid-template-columns: var(--list-width) 14px minmax(0, 1fr); }
.index { padding: 18px; align-self: stretch; }
.index h3, .detail-head h3 { margin: 0; font-family: var(--serif); }
.index h3 { font-size: 22px; }
.index h4, .detail-head > span, .supplement h4 { margin: 18px 0 8px; color: var(--muted); font-size: var(--fs-xs); font-weight: 500; }
.terms, .sentences { display: flex; flex-wrap: wrap; gap: 6px; }
.terms button, .sentences button { background: var(--surface); border: 2px solid var(--line); text-align: start; padding: 5px 10px; }
.sentences { flex-direction: column; }
.sentences button { border-color: transparent; padding-inline: 6px; }
.terms button:hover, .sentences button:hover { border-color: var(--line-strong); }
.terms button[aria-pressed="true"], .sentences button[aria-pressed="true"] { color: var(--ink); background: var(--accent); border-color: var(--ink); }
.lesson-detail { padding: clamp(16px, 2.5vw, 32px); min-width: 0; }
.detail-head h3 { font-size: clamp(28px, 4vw, 44px); line-height: 1.25; margin-top: 5px; }
.detail-head p, .reference, .supplement p { margin: 5px 0 0; color: var(--text-dim); font-size: var(--fs-sm); }
.word-sequence { display: grid; gap: 14px; grid-template-columns: repeat(auto-fit, minmax(min(160px, 100%), 1fr)); padding: 0; margin: 20px 0; list-style: none; }
.word-sequence.single { display: block; }
.single .word { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: center; gap: clamp(14px, 2vw, 30px); }
.word { min-width: 0; }
.illustrations { display: flex; gap: 6px; align-items: start; }
.illustrations figure { margin: 0; min-width: 0; flex: 1; }
.illustrations img, .unavailable { display: block; width: 100%; aspect-ratio: 1; object-fit: contain; background: var(--surface-2); border: 1px solid var(--line); border-radius: var(--r-sm); }
.unavailable { display: grid; place-items: center; color: var(--muted); font-size: var(--fs-sm); }
figcaption, .explanation small { font-size: var(--fs-xs); color: var(--muted); }
.explanation h4 { margin: 8px 0 4px; font-size: var(--fs-md); }
.explanation p { white-space: pre-line; overflow-wrap: anywhere; font-size: var(--fs-sm); margin: 0 0 10px; }
.single .explanation p { font-size: var(--fs-lg); line-height: 1.75; }
.reference { margin: 0 0 16px; }
.supplement { border-top: 1px solid var(--line); margin-top: 18px; padding: 10px 0; font-size: var(--fs-sm); }
.supplement summary { cursor: pointer; width: fit-content; color: var(--text-dim); }
.supplement summary span { color: var(--muted); }
.supplement-grid { display: flex; flex-wrap: wrap; gap: 24px; }
.supplement h4 { margin-block: 10px 0; }
.supplement-links { display: flex; flex-wrap: wrap; gap: 14px; margin-top: 12px; color: var(--ink); }
.supplement-links a { text-decoration: underline; text-underline-offset: 3px; }
@container (max-width: 660px) {
  .lesson { grid-template-columns: minmax(0, 1fr); gap: 10px; }
  .learn-divider { display: none; }
  .sentences { flex-direction: row; }
  .index { padding: 14px; }
  .index h3 { font-size: 18px; }
  .index h4 { margin-top: 9px; }
}
@container (max-width: 460px) {
  .page-head p, .detail-head > span, .supplement summary span { display: none; }
  .single .word { grid-template-columns: minmax(0, 1fr); }
  .single .illustrations { max-width: 260px; }
}
</style>
