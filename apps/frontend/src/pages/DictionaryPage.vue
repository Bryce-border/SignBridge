<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api } from '@/services/api';
import type { SignDictionaryItem, SignDictionaryResponse } from '@/services/api';
import { dictionaryImageUrl } from '@/composables/useDictionaryImages';

interface SceneMeta {
  key: string;
  label: string;
  en: string;
  glyph: string;
  blurb: string;
}

/** 卡片顺序即浏览顺序：先日常开口词，再按生活动线排场景 */
const SCENES: SceneMeta[] = [
  { key: 'uncategorized', label: '日常基础', en: 'DAILY BASICS', glyph: '你', blurb: '我、你、谢谢、再见，开口就能用的第一组词' },
  { key: 'people', label: '人物', en: 'PEOPLE', glyph: '人', blurb: '爸爸、姐姐、邻居、警察与身边的称呼' },
  { key: 'time', label: '时间', en: 'TIME', glyph: '时', blurb: '刚才、后天、假期、分钟这类时间说法' },
  { key: 'food', label: '饮食', en: 'FOOD', glyph: '食', blurb: '菜单、餐厅、饺子、咖啡与一日三餐' },
  { key: 'hospital', label: '医院', en: 'HOSPITAL', glyph: '医', blurb: '挂号、发烧、处方、化验与取药' },
  { key: 'campus', label: '校园', en: 'CAMPUS', glyph: '校', blurb: '成绩、报名、毕业、讲座与课堂' },
  { key: 'shopping', label: '购物', en: 'SHOPPING', glyph: '购', blurb: '打折、刷卡、收据、商品与价格' },
  { key: 'transport', label: '出行', en: 'TRANSPORT', glyph: '行', blurb: '地铁、公交、导航、堵车与方向' },
  { key: 'admin', label: '办事', en: 'ADMIN', glyph: '办', blurb: '表格、材料、地址、合同与窗口' },
  { key: 'emotion', label: '情绪', en: 'EMOTION', glyph: '情', blurb: '高兴、担心、紧张、感谢与感受' },
  { key: 'verbs', label: '动作', en: 'VERBS', glyph: '动', blurb: '吃、喝、穿、借、告诉这些基础动作' },
];

const PAGE_SIZE = 60;

const query = ref('');
const activeCategory = ref<string | null>(null);
const entries = ref<SignDictionaryItem[]>([]);
const categories = ref<Array<{ key: string; count: number }>>([]);
const source = ref<SignDictionaryResponse['source'] | null>(null);
const libraryTotal = ref(0);
const total = ref(0);
const hasMore = ref(false);

const metaLoading = ref(true);
const loading = ref(false);
const loadingMore = ref(false);
const error = ref<string | null>(null);

const selected = ref<SignDictionaryItem | null>(null);
const imageFallback = ref(false);
const imageFailed = ref(false);
const dialogEl = ref<HTMLElement>();
const closeButton = ref<HTMLButtonElement>();
let lastTrigger: HTMLElement | null = null;

const trimmedQuery = computed(() => query.value.trim());
const showingScenes = computed(() => !trimmedQuery.value && !activeCategory.value);

/** 场景卡按固定顺序出，只保留词库里真有词的场景 */
const sceneCards = computed(() => {
  const counts = new Map(categories.value.map((item) => [item.key, item.count]));
  const cards: Array<SceneMeta & { count: number; index: number }> = [];
  for (const scene of SCENES) {
    const count = counts.get(scene.key) ?? 0;
    if (!count) continue;
    cards.push({ ...scene, count, index: cards.length + 1 });
  }
  for (const item of categories.value) {
    if (SCENES.some((scene) => scene.key === item.key)) continue;
    cards.push({
      key: item.key,
      label: item.key,
      en: '',
      glyph: item.key.slice(0, 1),
      blurb: '',
      count: item.count,
      index: cards.length + 1,
    });
  }
  return cards;
});

const activeScene = computed(
  () => sceneCards.value.find((scene) => scene.key === activeCategory.value) ?? null,
);

const viewTitle = computed(() => {
  if (trimmedQuery.value) return `搜索「${trimmedQuery.value}」`;
  return activeScene.value?.label ?? '词条';
});

const viewHint = computed(() => {
  if (trimmedQuery.value) return `全库匹配 · 共 ${total.value} 条`;
  return activeScene.value ? `${activeScene.value.en} · ${activeScene.value.blurb}` : '';
});

const selectedParts = computed(() => selected.value?.composedFrom ?? []);

const modalImageSrc = computed(() => {
  const entry = selected.value;
  if (!entry) return null;
  if (imageFallback.value && entry.imageUrl) return entry.imageUrl;
  return dictionaryImageUrl(entry.imagePath) ?? entry.imageUrl;
});

function matchLabelFor(matchType: SignDictionaryItem['matchType']): string {
  switch (matchType) {
    case 'exact':
      return '词典原条目';
    case 'partial':
      return '基词释义';
    case 'composed':
      return '拼合演示';
    case 'candidate_entry':
      return '备选词条';
    default:
      return '待核对';
  }
}

function matchShortLabel(matchType: SignDictionaryItem['matchType']): string {
  switch (matchType) {
    case 'exact':
      return '原文';
    case 'partial':
      return '基词';
    case 'composed':
      return '拼合';
    case 'candidate_entry':
      return '备选';
    default:
      return '待核';
  }
}

const matchLabel = computed(() => matchLabelFor(selected.value?.matchType ?? null));

function phaseLabel(entry: SignDictionaryItem, index: number): string {
  if (entry.composedFrom?.length) return entry.composedFrom[index]?.gloss ?? `第 ${index + 1} 步`;
  if (entry.sharedPrefixWith && index === 0) return `与「${entry.sharedPrefixWith}」共用`;
  if (entry.distinguishingPhaseStart === index + 1) return '区别动作';
  return `第 ${index + 1} 步`;
}

function partImageSrc(path: string | null): string | null {
  return dictionaryImageUrl(path);
}

function handleImageError() {
  if (selected.value?.imageUrl && !imageFallback.value) {
    imageFallback.value = true;
    return;
  }
  imageFailed.value = true;
}

async function loadMeta() {
  metaLoading.value = true;
  error.value = null;
  try {
    const response = await api.signDictionary({ limit: 1 });
    categories.value = response.categories;
    libraryTotal.value = response.libraryTotal;
    source.value = response.source;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '词库加载失败';
  } finally {
    metaLoading.value = false;
  }
}

/** 快速改词时只认最后一次请求，避免旧结果盖掉新结果 */
let requestSeq = 0;

async function loadWords(reset = true) {
  const seq = ++requestSeq;
  if (reset) {
    loading.value = true;
    entries.value = [];
    total.value = 0;
    hasMore.value = false;
  } else {
    loadingMore.value = true;
  }
  error.value = null;
  const search = trimmedQuery.value;
  try {
    const response = await api.signDictionary({
      q: search || undefined,
      category: search ? undefined : activeCategory.value ?? undefined,
      limit: PAGE_SIZE,
      offset: reset ? 0 : entries.value.length,
    });
    if (seq !== requestSeq) return;
    categories.value = response.categories;
    source.value = response.source;
    libraryTotal.value = response.libraryTotal;
    entries.value = reset ? response.items : [...entries.value, ...response.items];
    total.value = response.total;
    hasMore.value = response.hasMore;
  } catch (cause) {
    if (seq !== requestSeq) return;
    error.value = cause instanceof Error ? cause.message : '词条加载失败';
  } finally {
    if (seq === requestSeq) {
      loading.value = false;
      loadingMore.value = false;
    }
  }
}

function scrollToTop() {
  document.getElementById('workspace-main')?.scrollTo({ top: 0, behavior: 'smooth' });
}

/** 清空搜索框时不要触发防抖重载，交给调用方决定后续视图 */
let skipQueryWatch = false;
function resetQuery() {
  if (!query.value) return;
  skipQueryWatch = true;
  query.value = '';
}

function selectScene(key: string) {
  resetQuery();
  activeCategory.value = key;
  void loadWords(true);
  scrollToTop();
}

function backToScenes() {
  resetQuery();
  activeCategory.value = null;
  entries.value = [];
  total.value = 0;
  hasMore.value = false;
  error.value = null;
  scrollToTop();
}

function openEntry(entry: SignDictionaryItem, event: MouseEvent) {
  lastTrigger = (event.currentTarget as HTMLElement | null) ?? null;
  selected.value = entry;
  imageFallback.value = false;
  imageFailed.value = false;
  void nextTick(() => closeButton.value?.focus());
}

function closeEntry() {
  selected.value = null;
  const trigger = lastTrigger;
  lastTrigger = null;
  void nextTick(() => trigger?.focus());
}

function trapFocus(event: KeyboardEvent) {
  const root = dialogEl.value;
  if (!root) return;
  const focusables = [...root.querySelectorAll<HTMLElement>(
    'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
  )].filter((node) => !node.hasAttribute('disabled'));
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

function onKeydown(event: KeyboardEvent) {
  if (!selected.value) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    closeEntry();
    return;
  }
  if (event.key === 'Tab') trapFocus(event);
}

let searchTimer: ReturnType<typeof setTimeout> | null = null;
watch(query, () => {
  if (skipQueryWatch) {
    skipQueryWatch = false;
    return;
  }
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (!trimmedQuery.value && !activeCategory.value) {
      entries.value = [];
      total.value = 0;
      hasMore.value = false;
      error.value = null;
      return;
    }
    void loadWords(true);
  }, 220);
});

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  void loadMeta();
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  if (searchTimer) clearTimeout(searchTimer);
});
</script>

<template>
  <div class="dictionary-page">
    <header class="page-head">
      <div class="head-copy">
        <span class="eyebrow">SIGN LEXICON · 手语词库</span>
        <h2>手语词库</h2>
        <p>先点场景卡片翻出词语，再点词语，就能看到对应的手语线描图和动作说明。</p>
      </div>
      <div class="library-count">
        <strong>{{ libraryTotal }}</strong>
        <span>个词条<br />{{ sceneCards.length }} 个场景</span>
      </div>
    </header>

    <div class="toolbar">
      <form class="search" role="search" @submit.prevent>
        <span class="search-icon" aria-hidden="true">⌕</span>
        <label class="sr-only" for="dictionary-query">搜索词语、别名或拼音</label>
        <input
          id="dictionary-query"
          v-model="query"
          type="search"
          autocomplete="off"
          placeholder="搜索词语、别名或拼音，例如：挂号、医生"
        />
        <button v-if="query" class="search-clear" type="button" aria-label="清除搜索" @click="query = ''">
          ×
        </button>
      </form>
      <p class="toolbar-hint">点场景卡浏览，或用搜索直接定位词条</p>
    </div>

    <!-- 场景总览 -->
    <section v-if="metaLoading" class="scene-grid" aria-hidden="true">
      <div v-for="n in 8" :key="n" class="scene-card skeleton" />
    </section>

    <section v-else-if="showingScenes && error" class="state">
      <p>{{ error }}</p>
      <button class="btn" type="button" @click="loadMeta">重新读取词库</button>
    </section>

    <section v-else-if="showingScenes" class="scene-grid" aria-label="按场景浏览手语词库">
      <button
        v-for="scene in sceneCards"
        :key="scene.key"
        class="scene-card"
        type="button"
        @click="selectScene(scene.key)"
      >
        <span class="scene-top">
          <span class="scene-no">{{ String(scene.index).padStart(2, '0') }}</span>
          <span class="scene-count">{{ scene.count }}<i>词</i></span>
        </span>
        <span class="scene-glyph" aria-hidden="true">{{ scene.glyph }}</span>
        <span class="scene-name">{{ scene.label }}</span>
        <span v-if="scene.en" class="scene-en">{{ scene.en }}</span>
        <span class="scene-blurb">{{ scene.blurb }}</span>
        <span class="scene-enter">查看词语 <i aria-hidden="true">→</i></span>
      </button>
    </section>

    <!-- 词条网格 -->
    <section v-else class="word-view" aria-live="polite">
      <div class="view-head">
        <button class="back" type="button" @click="backToScenes">← 全部场景</button>
        <div class="view-title">
          <h3>{{ viewTitle }}</h3>
          <p v-if="viewHint">{{ viewHint }}</p>
        </div>
        <span v-if="!loading" class="view-count">{{ total }} 词条</span>
      </div>

      <div v-if="loading" class="word-grid" aria-hidden="true">
        <div v-for="n in 12" :key="n" class="word-card skeleton" />
      </div>

      <div v-else-if="error" class="state">
        <p>{{ error }}</p>
        <button class="btn" type="button" @click="loadWords(true)">重试</button>
      </div>

      <div v-else-if="!entries.length" class="state">
        <p>没有匹配的词条，换个说法，或回到场景里逐组浏览。</p>
        <button class="btn" type="button" @click="backToScenes">回到场景</button>
      </div>

      <template v-else>
        <div class="word-grid">
          <button
            v-for="entry in entries"
            :key="entry.gloss"
            class="word-card"
            type="button"
            @click="openEntry(entry, $event)"
          >
            <span class="word-row">
              <span class="word-tag" :class="entry.matchType ?? 'pending'">
                {{ matchShortLabel(entry.matchType) }}
              </span>
              <span v-if="entry.dictionarySignId" class="word-sign">#{{ entry.dictionarySignId }}</span>
            </span>
            <strong class="word-gloss">{{ entry.gloss }}</strong>
            <span v-if="entry.pinyin || entry.aliases.length" class="word-sub">
              {{ entry.pinyin || entry.aliases.join('、') }}
            </span>
            <span class="word-open">看图与说明 <i aria-hidden="true">↗</i></span>
          </button>
        </div>

        <div v-if="hasMore" class="more-row">
          <button class="btn" type="button" :disabled="loadingMore" @click="loadWords(false)">
            {{ loadingMore ? '正在载入…' : `加载更多（还有 ${total - entries.length} 条）` }}
          </button>
        </div>
      </template>
    </section>

    <!-- 词条弹窗：手语图 + 动作说明 -->
    <Teleport to="body">
      <Transition name="dialog">
        <div v-if="selected" class="dialog-backdrop" @click.self="closeEntry">
          <article
            ref="dialogEl"
            class="dialog"
            role="dialog"
            aria-modal="true"
            :aria-label="`${selected.gloss} 的手语词条`"
          >
            <header class="dialog-head">
              <div class="dialog-title">
                <span class="dialog-eyebrow">
                  {{ activeScene?.label ?? (trimmedQuery ? '搜索结果' : '手语词条') }} · {{ matchLabel }}
                </span>
                <h3>{{ selected.gloss }}</h3>
                <p v-if="selected.pinyin">{{ selected.pinyin }}</p>
                <p v-else-if="selected.dictionaryLabel !== selected.gloss">
                  词条：{{ selected.dictionaryLabel }}
                </p>
                <div class="dialog-tags">
                  <span class="tag" :class="selected.matchType ?? 'pending'">{{ matchLabel }}</span>
                  <span class="tag" :class="selected.signerVerified ? 'ok' : 'warn'">
                    {{ selected.signerVerified ? '已由手语使用者核验' : '待手语使用者核验' }}
                  </span>
                </div>
              </div>
              <button ref="closeButton" class="dialog-close" type="button" aria-label="关闭" @click="closeEntry">
                ×
              </button>
            </header>

            <div class="dialog-body">
              <div class="dialog-media">
                <div v-if="selectedParts.length" class="composed-media">
                  <figure v-for="(part, i) in selectedParts" :key="part.gloss" class="composed-item">
                    <img
                      v-if="partImageSrc(part.imagePath)"
                      :src="partImageSrc(part.imagePath) ?? ''"
                      :alt="`「${selected.gloss}」的组成词「${part.gloss}」动作线描图`"
                      referrerpolicy="no-referrer"
                    />
                    <figcaption><i>{{ i + 1 }}</i>{{ part.gloss }}</figcaption>
                  </figure>
                </div>

                <figure v-else class="trace-image">
                  <img
                    v-if="modalImageSrc && !imageFailed"
                    :src="modalImageSrc"
                    :alt="`手语词条「${selected.dictionaryLabel}」的动作线描图`"
                    referrerpolicy="no-referrer"
                    @error="handleImageError"
                  />
                  <figcaption v-else>
                    {{ modalImageSrc ? '线描图暂时无法读取' : '线描图待补' }}
                  </figcaption>
                </figure>

                <p class="media-caption">
                  {{ selectedParts.length ? '按顺序完成下列组成词的动作' : '手语线描图 · 依词典动作说明绘制' }}
                </p>
              </div>

              <div class="dialog-copy">
                <section class="copy-block">
                  <h4>{{ selected.matchType === 'exact' ? '词典动作说明' : '参考动作说明' }}</h4>
                  <p v-if="selected.matchType === 'composed'" class="entry-origin">
                    由下列词典词条按顺序拼合，作为演示候选。
                  </p>
                  <p v-else-if="selected.matchType === 'partial'" class="entry-origin">
                    当前采用相关基词的词典释义，整词动作仍待核验。
                  </p>
                  <p v-else-if="selected.matchType === 'candidate_entry'" class="entry-origin">
                    当前引用一个相关备选词条，整词对应关系仍待核验。
                  </p>
                  <p v-if="selected.actionDescription && selected.actionPhases.length <= 1" class="description">
                    {{ selected.actionDescription }}
                  </p>
                  <p v-else-if="!selected.actionPhases.length" class="pending-description">
                    该词条的动作说明尚未从词典录入。
                  </p>

                  <ol v-if="selected.actionPhases.length > 1" class="action-phases">
                    <li
                      v-for="(phase, index) in selected.actionPhases"
                      :key="`${selected.gloss}-${index}`"
                      :class="{
                        shared: selected.sharedPrefixWith && index === 0,
                        distinctive: selected.distinguishingPhaseStart === index + 1,
                      }"
                    >
                      <span>{{ phaseLabel(selected, index) }}</span>
                      <p>{{ phase }}</p>
                    </li>
                  </ol>
                </section>

                <p v-if="selected.confusableWith.length" class="confusion-note">
                  相似词条 {{ selected.confusableWith.join('、') }}，请结合后续动作区分。
                </p>
                <p v-if="selected.sharedPrefixWith" class="shared-note">
                  「{{ selected.gloss }}」先完成「{{ selected.sharedPrefixWith }}」的动作，再看后续区别动作。
                </p>
                <p v-if="selected.reviewNote" class="review-note">{{ selected.reviewNote }}</p>
                <p v-if="selected.dictionaryNote" class="review-note">{{ selected.dictionaryNote }}</p>
                <div v-if="selected.dictionaryCandidates.length" class="candidate-list">
                  词典检索候选：{{ selected.dictionaryCandidates.join('、') }}
                </div>
              </div>
            </div>

            <footer class="dialog-foot">
              <span>
                {{ source?.name }} · {{ source?.dictionaryAttribution }}
                <template v-if="selected.dictionaryCheckedAt"> · 检索于 {{ selected.dictionaryCheckedAt }}</template>
              </span>
              <a :href="selected.entryUrl" target="_blank" rel="noreferrer">查看词典原条目 ↗</a>
            </footer>
          </article>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.dictionary-page {
  min-height: 100%;
  max-width: 1560px;
  margin: 0 auto;
  padding: clamp(18px, 2.4vw, 30px) clamp(16px, 2.6vw, 34px) 56px;
  display: flex;
  flex-direction: column;
  gap: clamp(16px, 2vw, 24px);
}

/* ---------- 页头 ---------- */
.page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
  flex-wrap: wrap;
  padding-bottom: 14px;
  border-bottom: 3px solid var(--line);
}

.eyebrow {
  display: block;
  margin-bottom: 8px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  letter-spacing: 0.2em;
  color: var(--muted);
}

.page-head h2 {
  margin: 0;
  font-family: var(--serif);
  font-size: clamp(30px, 4.4vw, 52px);
  line-height: 0.98;
  letter-spacing: -0.01em;
}

.page-head p {
  margin: 10px 0 0;
  max-width: 48ch;
  font-size: var(--fs-sm);
  line-height: 1.7;
  color: var(--text-dim);
}

.library-count {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding-bottom: 4px;
}

.library-count strong {
  font-family: var(--font-display);
  font-size: clamp(28px, 3.4vw, 44px);
  line-height: 0.9;
  letter-spacing: -0.03em;
}

.library-count span {
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--muted);
  letter-spacing: 0.06em;
}

/* ---------- 检索 ---------- */
.toolbar {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}

.search {
  position: relative;
  display: flex;
  align-items: center;
  flex: 1 1 300px;
  max-width: 520px;
  border: 2px solid var(--line);
  background: var(--surface);
  transition: box-shadow var(--dur) var(--ease);
}

.search:focus-within {
  box-shadow: 4px 4px 0 var(--accent);
}

.search-icon {
  padding-left: 12px;
  font-size: 17px;
  line-height: 1;
  color: var(--muted);
}

.search input {
  flex: 1;
  min-width: 0;
  padding: 11px 10px;
  border: 0;
  background: transparent;
  font-size: var(--fs-sm);
  outline: none;
}

.search input::-webkit-search-cancel-button {
  display: none;
}

.search-clear {
  width: 30px;
  height: 30px;
  margin-right: 5px;
  display: grid;
  place-items: center;
  font-size: 18px;
  line-height: 1;
  color: var(--muted);
}

.search-clear:hover {
  background: var(--surface-2);
  color: var(--ink);
}

.toolbar-hint {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.06em;
  color: var(--muted);
}

/* ---------- 场景卡片 ---------- */
.scene-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 234px), 1fr));
  gap: 14px;
}

.scene-card {
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-height: 216px;
  padding: 13px 15px 14px;
  border: 2px solid var(--line);
  background: var(--surface);
  color: var(--ink);
  text-align: left;
  transition: transform var(--dur) var(--ease), box-shadow var(--dur) var(--ease),
    background var(--dur) var(--ease);
}

.scene-card:hover {
  transform: translate(-3px, -3px);
  box-shadow: 6px 6px 0 var(--ink);
  background: var(--accent);
}

.scene-card:active {
  transform: none;
  box-shadow: 2px 2px 0 var(--ink);
}

.scene-top {
  position: relative;
  width: 100%;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  letter-spacing: 0.12em;
  color: var(--muted);
}

.scene-card:hover .scene-top {
  color: var(--ink);
}

.scene-count {
  color: var(--ink);
  font-weight: 600;
  letter-spacing: 0.02em;
}

.scene-count i {
  margin-left: 2px;
  font-style: normal;
  font-size: 9.5px;
  opacity: 0.5;
}

.scene-glyph {
  position: absolute;
  right: -8px;
  bottom: -32px;
  font-family: var(--font-display);
  font-size: 128px;
  line-height: 1;
  color: rgb(var(--ink-rgb) / 0.06);
  pointer-events: none;
  transition: color var(--dur) var(--ease), transform var(--dur) var(--ease);
}

.scene-card:hover .scene-glyph {
  color: rgb(var(--ink-rgb) / 0.11);
  transform: translateY(-5px);
}

.scene-name {
  position: relative;
  margin-top: 10px;
  font-family: var(--font-display);
  font-size: 30px;
  line-height: 1.04;
  letter-spacing: -0.01em;
}

.scene-en {
  position: relative;
  margin-top: 4px;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.22em;
  color: var(--muted);
}

.scene-card:hover .scene-en {
  color: var(--ink);
  opacity: 0.62;
}

.scene-blurb {
  position: relative;
  margin-top: 12px;
  max-width: 25ch;
  font-size: 11.5px;
  line-height: 1.65;
  color: var(--text-dim);
}

.scene-card:hover .scene-blurb {
  color: var(--ink);
  opacity: 0.78;
}

.scene-enter {
  position: relative;
  margin-top: auto;
  width: 100%;
  padding-top: 11px;
  display: flex;
  align-items: center;
  gap: 6px;
  border-top: 1px solid rgb(var(--ink-rgb) / 0.16);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.scene-enter i {
  font-style: normal;
  transition: transform var(--dur) var(--ease);
}

.scene-card:hover .scene-enter i {
  transform: translateX(4px);
}

/* ---------- 词条视图 ---------- */
.word-view {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.view-head {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  padding-bottom: 12px;
  border-bottom: 2px solid var(--line);
}

.back {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: 2px solid var(--line);
  background: var(--surface);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  transition: background var(--dur) var(--ease), color var(--dur) var(--ease);
}

.back:hover {
  background: var(--ink);
  color: var(--bg);
}

.view-title h3 {
  margin: 0;
  font-family: var(--serif);
  font-size: clamp(22px, 2.6vw, 32px);
  line-height: 1.15;
}

.view-title p {
  margin: 3px 0 0;
  font-size: 10.5px;
  letter-spacing: 0.04em;
  color: var(--muted);
}

.view-count {
  margin-left: auto;
  font-family: var(--font-mono);
  font-size: 10.5px;
  letter-spacing: 0.08em;
  color: var(--muted);
}

.word-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 166px), 1fr));
  gap: 10px;
}

.word-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  min-height: 132px;
  padding: 10px 12px 11px;
  border: 2px solid var(--line);
  background: var(--surface);
  color: var(--ink);
  text-align: left;
  transition: transform var(--dur) var(--ease), box-shadow var(--dur) var(--ease),
    background var(--dur) var(--ease);
}

.word-card:hover {
  transform: translate(-2px, -2px);
  box-shadow: 4px 4px 0 var(--ink);
  background: var(--accent);
  z-index: 1;
}

.word-card:active {
  transform: none;
  box-shadow: 1px 1px 0 var(--ink);
}

.word-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.word-tag {
  padding: 1px 5px;
  border: 1px solid rgb(var(--ink-rgb) / 0.2);
  font-size: 9.5px;
  letter-spacing: 0.06em;
  color: var(--muted);
}

.word-tag.composed,
.word-tag.candidate_entry {
  border-color: rgb(var(--warn-rgb) / 0.45);
  color: var(--warn);
}

.word-card:hover .word-tag {
  border-color: rgb(var(--ink-rgb) / 0.4);
  color: var(--ink);
}

.word-sign {
  font-family: var(--font-mono);
  font-size: 9px;
  color: rgb(var(--ink-rgb) / 0.34);
}

.word-gloss {
  margin-top: 4px;
  font-family: var(--font-display);
  font-size: 25px;
  line-height: 1.12;
  letter-spacing: -0.01em;
}

.word-sub {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10.5px;
  color: var(--muted);
}

.word-card:hover .word-sub {
  color: var(--ink);
  opacity: 0.7;
}

.word-open {
  margin-top: auto;
  padding-top: 9px;
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 10.5px;
  color: var(--muted);
}

.word-card:hover .word-open {
  color: var(--ink);
}

.word-open i {
  font-style: normal;
}

.more-row {
  display: grid;
  place-items: center;
  padding-top: 4px;
}

/* ---------- 状态 ---------- */
.state {
  display: grid;
  place-items: center;
  gap: 12px;
  padding: 46px 20px;
  border: 2px dashed var(--line);
  background: var(--surface);
  color: var(--muted);
  font-size: var(--fs-sm);
  text-align: center;
}

.state p {
  margin: 0;
  line-height: 1.7;
}

.skeleton {
  background: var(--surface-2);
  border-color: rgb(var(--ink-rgb) / 0.14);
  box-shadow: none;
  animation: pulse 1.5s ease-in-out infinite;
}

.skeleton:hover {
  transform: none;
  box-shadow: none;
  background: var(--surface-2);
}

@keyframes pulse {
  0%,
  100% {
    opacity: 0.5;
  }
  50% {
    opacity: 0.92;
  }
}

/* ---------- 弹窗 ---------- */
.dialog-backdrop {
  position: fixed;
  inset: 0;
  z-index: 140;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: clamp(12px, 3vw, 40px);
  background: rgb(17 17 16 / 0.62);
  backdrop-filter: blur(2px);
}

.dialog {
  width: min(1060px, 100%);
  min-width: 0;
  max-height: min(90dvh, 940px);
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  overflow: hidden;
  border: 3px solid var(--ink);
  background: var(--surface);
  box-shadow: 10px 10px 0 var(--accent);
}

.dialog-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 24px 16px;
  border-bottom: 3px solid var(--line);
}

.dialog-eyebrow {
  display: block;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--muted);
}

.dialog-title h3 {
  margin: 8px 0 0;
  font-family: var(--serif);
  font-size: clamp(30px, 4vw, 48px);
  line-height: 1;
  letter-spacing: 0.01em;
}

.dialog-title p {
  margin: 7px 0 0;
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.08em;
  color: var(--muted);
}

.dialog-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 11px;
}

.tag {
  padding: 2px 7px;
  border: 1px solid rgb(var(--ink-rgb) / 0.22);
  font-size: 10px;
  letter-spacing: 0.04em;
  color: var(--text-dim);
}

.tag.ok {
  border-color: rgb(var(--ok-rgb) / 0.4);
  color: var(--ok);
}

.tag.warn {
  border-color: rgb(var(--warn-rgb) / 0.35);
  background: var(--warn-soft);
  color: var(--warn);
}

.dialog-close {
  flex: none;
  width: 38px;
  height: 38px;
  display: grid;
  place-items: center;
  border: 2px solid var(--line);
  background: var(--surface);
  font-size: 22px;
  line-height: 1;
}

.dialog-close:hover {
  background: var(--ink);
  color: var(--bg);
}

.dialog-body {
  min-height: 0;
  overflow: auto;
  display: grid;
  grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.08fr);
  gap: clamp(18px, 2.6vw, 34px);
  padding: clamp(18px, 2.4vw, 26px);
  align-items: start;
}

.dialog-media {
  display: grid;
  gap: 9px;
}

.trace-image {
  margin: 0;
  aspect-ratio: 1 / 1;
  display: grid;
  place-items: center;
  padding: 14px;
  border: 2px solid var(--line);
  background: #fff;
}

.trace-image img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.trace-image figcaption {
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--muted);
  text-align: center;
}

.composed-media {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.composed-item {
  margin: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 10px;
  border: 2px solid var(--line);
  background: #fff;
}

.composed-item img {
  width: 100%;
  aspect-ratio: 1 / 1;
  object-fit: contain;
}

.composed-item figcaption {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--text-dim);
}

.composed-item figcaption i {
  width: 16px;
  height: 16px;
  display: grid;
  place-items: center;
  border: 1px solid var(--ink);
  font-style: normal;
  font-family: var(--font-mono);
  font-size: 9.5px;
}

.media-caption {
  font-family: var(--font-mono);
  font-size: 9.5px;
  letter-spacing: 0.06em;
  color: var(--muted);
  text-align: center;
}

.dialog-copy {
  min-width: 0;
}

.copy-block h4 {
  margin: 0 0 10px;
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0.16em;
  color: var(--muted);
}

.description {
  font-size: var(--fs-md);
  line-height: 1.9;
  color: var(--text);
  white-space: pre-line;
}

.pending-description {
  font-size: var(--fs-md);
  color: var(--muted);
}

.entry-origin {
  margin: 0 0 12px;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--muted);
}

.action-phases {
  margin: 18px 0 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  counter-reset: phase;
}

.action-phases li {
  position: relative;
  padding-left: 34px;
  counter-increment: phase;
}

.action-phases li::before {
  content: counter(phase);
  position: absolute;
  left: 0;
  top: 1px;
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border: 2px solid var(--ink);
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--text-dim);
}

.action-phases li.distinctive::before {
  background: var(--accent);
  color: var(--accent-contrast);
}

.action-phases li > span {
  display: block;
  font-size: 10px;
  letter-spacing: 0.08em;
  color: var(--muted);
}

.action-phases li > p {
  margin: 2px 0 0;
  font-size: var(--fs-md);
  line-height: 1.8;
}

.confusion-note {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 18px 0 0;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--text-dim);
}

.confusion-note::before {
  content: '!';
  flex: none;
  width: 15px;
  height: 15px;
  display: grid;
  place-items: center;
  border: 1px solid currentColor;
  background: var(--warn-soft);
  color: var(--warn);
  font-size: 10px;
  font-weight: 700;
}

.shared-note {
  margin-top: 16px;
  padding: 11px 14px;
  border-left: 3px solid var(--accent);
  background: var(--accent-soft);
  font-size: 11.5px;
  line-height: 1.75;
  color: var(--text-dim);
}

.review-note {
  margin: 14px 0 0;
  padding: 10px 13px;
  border: 1px solid rgb(var(--warn-rgb) / 0.24);
  background: var(--warn-soft);
  font-size: 11.5px;
  line-height: 1.75;
  color: var(--warn);
}

.candidate-list {
  margin-top: 12px;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--text-dim);
}

.dialog-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  padding: 11px 24px;
  border-top: 2px solid var(--line);
  font-size: 10.5px;
  color: var(--muted);
}

.dialog-foot a {
  color: var(--ink);
  font-weight: 600;
  border-bottom: 1px solid var(--ink);
  white-space: nowrap;
}

/* ---------- 弹窗动效 ---------- */
.dialog-enter-active,
.dialog-leave-active {
  transition: opacity 180ms ease;
}

.dialog-enter-active .dialog,
.dialog-leave-active .dialog {
  transition: transform 220ms var(--ease), opacity 180ms ease;
}

.dialog-enter-from,
.dialog-leave-to {
  opacity: 0;
}

.dialog-enter-from .dialog,
.dialog-leave-to .dialog {
  transform: translateY(14px) scale(0.985);
  opacity: 0;
}

/* ---------- 响应式 ---------- */
@container page-area (max-width: 860px) {
  .scene-grid {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 200px), 1fr));
  }
  .scene-card {
    min-height: 198px;
  }
  .scene-name {
    font-size: 26px;
  }
}

@container page-area (max-width: 640px) {
  .page-head {
    align-items: flex-start;
  }
  .library-count {
    display: none;
  }
  .word-grid {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 140px), 1fr));
  }
  .scene-grid {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 46%), 1fr));
    gap: 10px;
  }
  .scene-card {
    min-height: 158px;
    padding: 11px 12px 12px;
  }
  .scene-glyph {
    font-size: 96px;
    bottom: -24px;
  }
  .scene-name {
    font-size: 23px;
  }
  .scene-blurb {
    display: -webkit-box;
    margin-top: 8px;
    font-size: 11px;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .toolbar-hint {
    display: none;
  }
}

@container page-area (max-width: 420px) {
  .scene-grid {
    grid-template-columns: 1fr;
  }
  .scene-card {
    min-height: 150px;
  }
  .word-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .word-gloss {
    font-size: 21px;
  }
}

@media (max-width: 860px) {
  .dialog-body {
    grid-template-columns: 1fr;
  }
  .trace-image {
    max-width: 340px;
    margin-inline: auto;
  }
  .dialog-head,
  .dialog-body,
  .dialog-foot {
    padding-left: 16px;
    padding-right: 16px;
  }
}

@media (max-width: 480px) {
  .dialog {
    max-height: 92dvh;
    box-shadow: 6px 6px 0 var(--accent);
  }
  .dialog-title h3 {
    font-size: 28px;
  }
  .dialog-tags .tag {
    font-size: 9px;
  }
}
</style>
