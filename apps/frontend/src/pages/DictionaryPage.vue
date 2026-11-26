<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PanelDivider from '@/components/PanelDivider.vue';
import { api } from '@/services/api';
import type { SignDictionaryItem, SignDictionaryResponse } from '@/services/api';

const query = ref('你');
const lookupWidth = ref(286);
const entries = ref<SignDictionaryItem[]>([]);
const source = ref<SignDictionaryResponse['source'] | null>(null);
const selectedGloss = ref('你');
const loading = ref(true);
const error = ref<string | null>(null);
const imageFailed = ref(false);
const imageFallback = ref(false);

const filteredEntries = computed(() => {
  const term = query.value.trim().toLocaleLowerCase();
  const matches = entries.value.filter((entry) => {
    if (!term) return true;
    return [entry.gloss, ...entry.aliases, entry.pinyin].some((value) =>
      value.toLocaleLowerCase().includes(term),
    );
  });

  return matches.sort((left, right) => {
    const leftExact = [left.gloss, ...left.aliases].some((value) => value.toLocaleLowerCase() === term);
    const rightExact = [right.gloss, ...right.aliases].some((value) => value.toLocaleLowerCase() === term);
    return Number(rightExact) - Number(leftExact);
  });
});

const selectedEntry = computed(
  () => entries.value.find((entry) => entry.gloss === selectedGloss.value) ?? null,
);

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

const matchLabel = computed(() => matchLabelFor(selectedEntry.value?.matchType ?? null));

const selectedImageSrc = computed(() => {
  const entry = selectedEntry.value;
  if (!entry) return null;
  if (imageFallback.value && entry.imageUrl) return entry.imageUrl;
  if (entry.imagePath) {
    const file = entry.imagePath.split('/').pop();
    return `/api/sign-dictionary/image/${encodeURIComponent(file ?? '')}`;
  }
  return entry.imageUrl;
});

function handleImageError() {
  if (selectedEntry.value?.imageUrl && !imageFallback.value) {
    imageFallback.value = true;
    return;
  }
  imageFailed.value = true;
}

function syncSelection() {
  const term = query.value.trim().toLocaleLowerCase();
  const exactEntry = filteredEntries.value.find((entry) =>
    [entry.gloss, ...entry.aliases].some((value) => value.toLocaleLowerCase() === term),
  );
  if (exactEntry) {
    selectedGloss.value = exactEntry.gloss;
    return;
  }
  if (!filteredEntries.value.some((entry) => entry.gloss === selectedGloss.value)) {
    selectedGloss.value = filteredEntries.value[0]?.gloss ?? '';
  }
}

function searchFor(term: string) {
  query.value = term;
  syncSelection();
}

function selectEntry(entry: SignDictionaryItem) {
  selectedGloss.value = entry.gloss;
}

function phaseLabel(entry: SignDictionaryItem, index: number): string {
  if (entry.composedFrom?.length) return entry.composedFrom[index]?.gloss ?? `第 ${index + 1} 步`;
  if (entry.sharedPrefixWith && index === 0) return `与「${entry.sharedPrefixWith}」共用`;
  if (entry.distinguishingPhaseStart === index + 1) return '区别动作';
  return `第 ${index + 1} 步`;
}

/** 拼合词条每个部件各取一张线描图 */
function partImageSrc(path: string | null): string | null {
  if (!path) return null;
  const file = path.split('/').pop();
  return file ? `/api/sign-dictionary/image/${encodeURIComponent(file)}` : null;
}

async function loadDictionary() {
  loading.value = true;
  error.value = null;
  try {
    const response = await api.signDictionary();
    entries.value = response.items;
    source.value = response.source;
    syncSelection();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '词库加载失败';
  } finally {
    loading.value = false;
  }
}

onMounted(() => void loadDictionary());
watch(selectedGloss, () => {
  imageFailed.value = false;
  imageFallback.value = false;
});
</script>

<template>
  <div class="dictionary-page">
    <header class="page-head">
      <div>
        <h2>手语词库</h2>
        <p>检索本地记录的日常词条与动作说明。</p>
      </div>
      <div class="library-count">
        <strong>{{ entries.length }}</strong>
        <span>个词条</span>
      </div>
    </header>

    <div class="workspace" :style="{ '--lookup-width': lookupWidth + 'px' }">
      <aside id="dictionary-lookup" class="lookup-panel panel">
        <form class="search" @submit.prevent="syncSelection">
          <label for="dictionary-query">搜索词语或拼音</label>
          <div class="search-row">
            <input
              id="dictionary-query"
              v-model="query"
              class="input"
              type="search"
              autocomplete="off"
              placeholder="例如：你、爱、我"
              @input="syncSelection"
            />
            <button class="btn primary" type="submit">搜索</button>
          </div>
          <div class="quick-search" aria-label="常用检索词">
            <button v-for="word in ['你', '爱', '我']" :key="word" type="button" @click="searchFor(word)">
              {{ word }}
            </button>
          </div>
        </form>

        <div class="results-head">
          <span>词条</span>
          <span>{{ filteredEntries.length }} / {{ entries.length }}</span>
        </div>

        <p v-if="loading" class="state-message">正在读取本地词库…</p>
        <p v-else-if="error" class="state-message error-message">{{ error }}</p>
        <p v-else-if="filteredEntries.length === 0" class="state-message">
          没有匹配的词条，试试“你”“爱”或“我”。
        </p>
        <div v-else class="result-list" role="listbox" aria-label="手语词条检索结果">
          <button
            v-for="entry in filteredEntries"
            :key="entry.gloss"
            class="result-row"
            :class="{ selected: selectedGloss === entry.gloss }"
            type="button"
            role="option"
            :aria-selected="selectedGloss === entry.gloss"
            @click="selectEntry(entry)"
          >
            <span class="result-term">
              <strong>{{ entry.gloss }}</strong>
              <small v-if="entry.aliases.length">{{ entry.aliases.join('、') }}</small>
            </span>
            <span class="entry-status" :class="entry.matchType ?? 'pending'">
              {{ matchLabelFor(entry.matchType) }}
            </span>
          </button>
        </div>
      </aside>

      <PanelDivider v-model="lookupWidth" class="lookup-divider" orientation="vertical" :min="200"
        :max="380" :default-size="286" controls="dictionary-lookup" label="调整词条列表宽度"
        storage-key="signbridge:dictionary-width:v1" />
      <section class="detail-panel panel" aria-live="polite">
        <template v-if="selectedEntry">
          <header class="detail-head">
            <div>
              <h3>{{ selectedEntry.gloss }}</h3>
              <p>{{ selectedEntry.dictionaryLabel }}</p>
              <span class="match-kind">{{ matchLabel }}</span>
            </div>
            <span class="badge" :class="selectedEntry.signerVerified ? 'ok' : 'warn'">
              {{ selectedEntry.signerVerified ? '已核验' : '待手语使用者核验' }}
            </span>
          </header>

          <div v-if="selectedEntry.confusableWith.length" class="confusion-note">
            相似词条 {{ selectedEntry.confusableWith.join('、') }}，请结合后续动作区分。
          </div>

          <div class="entry-content">
            <div v-if="selectedEntry.composedFrom?.length" class="composed-media">
              <figure v-for="(part, i) in selectedEntry.composedFrom" :key="part.gloss" class="composed-item">
                <img
                  v-if="partImageSrc(part.imagePath)"
                  :src="partImageSrc(part.imagePath) ?? ''"
                  :alt="`「${selectedEntry.gloss}」的组成词「${part.gloss}」动作线描图`"
                  referrerpolicy="no-referrer"
                />
                <figcaption><i>{{ i + 1 }}</i>{{ part.gloss }}</figcaption>
              </figure>
            </div>

            <figure v-else class="trace-image">
              <img
                v-if="selectedImageSrc && !imageFailed"
                :src="selectedImageSrc"
                :alt="`手语词条「${selectedEntry.dictionaryLabel}」的动作线描图`"
                referrerpolicy="no-referrer"
                @error="handleImageError"
              />
              <figcaption v-else>
                {{ selectedImageSrc ? '线描图暂时无法读取' : '线描图待补' }}
              </figcaption>
            </figure>

            <section class="action-copy">
              <h4>{{ selectedEntry.matchType === 'exact' ? '词典动作说明' : '参考动作说明' }}</h4>
              <p v-if="selectedEntry.matchType === 'composed'" class="entry-origin">
                由下列词典词条按顺序拼合，作为演示候选。
              </p>
              <p v-else-if="selectedEntry.matchType === 'partial'" class="entry-origin">
                当前采用相关基词的词典释义，整词动作仍待核验。
              </p>
              <p v-else-if="selectedEntry.matchType === 'candidate_entry'" class="entry-origin">
                当前引用一个相关备选词条，整词对应关系仍待核验。
              </p>
              <p v-if="selectedEntry.actionDescription && !selectedEntry.composedFrom?.length" class="description">
                {{ selectedEntry.actionDescription }}
              </p>
              <p v-else-if="!selectedEntry.composedFrom?.length" class="pending-description">
                该词条的动作说明尚未从词典录入。
              </p>

              <ol v-if="selectedEntry.actionPhases.length > 1" class="action-phases">
                <li
                  v-for="(phase, index) in selectedEntry.actionPhases"
                  :key="`${selectedEntry.gloss}-${index}`"
                  :class="{
                    shared: selectedEntry.sharedPrefixWith && index === 0,
                    distinctive: selectedEntry.distinguishingPhaseStart === index + 1,
                  }"
                >
                  <span>{{ phaseLabel(selectedEntry, index) }}</span>
                  <p>{{ phase }}</p>
                </li>
              </ol>

              <p v-if="selectedEntry.reviewNote" class="review-note">{{ selectedEntry.reviewNote }}</p>
              <p v-if="selectedEntry.dictionaryNote" class="review-note">{{ selectedEntry.dictionaryNote }}</p>

              <div v-if="selectedEntry.dictionaryCandidates.length" class="candidate-list">
                词典检索候选：{{ selectedEntry.dictionaryCandidates.join('、') }}
              </div>

              <div v-if="selectedEntry.sharedPrefixWith" class="shared-note">
                「{{ selectedEntry.gloss }}」先完成「{{ selectedEntry.sharedPrefixWith }}」的动作，
                再看后续区别动作。分段时应把两阶段视作同一个词条。
              </div>
            </section>
          </div>

          <footer class="detail-foot">
            <span>
              {{ source?.name }} · {{ source?.dictionaryAttribution }}
              <template v-if="selectedEntry.dictionaryCheckedAt"> · 检索于 {{ selectedEntry.dictionaryCheckedAt }}</template>
            </span>
            <a :href="selectedEntry.entryUrl" target="_blank" rel="noreferrer">查看词典原条目</a>
          </footer>
        </template>
        <div v-else class="empty-detail">
          <p>{{ loading ? '正在载入词条' : '选择一个词条查看动作说明' }}</p>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.dictionary-page {
  height: 100%;
  padding: 18px 20px 20px;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  gap: 16px;
  overflow: hidden;
}

/* ---------- 页头 ---------- */
.page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 18px;
}

.page-head h2 {
  margin: 0;
  font-size: clamp(24px, 3vw, 36px);
  font-weight: 650;
  letter-spacing: -0.01em;
}

.page-head p {
  margin: 4px 0 0;
  color: var(--muted);
  font-size: var(--fs-sm);
}

.library-count {
  display: flex;
  align-items: baseline;
  gap: 7px;
  color: var(--muted);
  font-size: var(--fs-xs);
}

.library-count strong {
  color: var(--ink);
  font-family: var(--mono);
  font-size: 24px;
  font-weight: 600;
  letter-spacing: -0.02em;
}

/* ---------- 工作区 ---------- */
.workspace {
  min-height: 0;
  display: grid;
  grid-template-columns: clamp(200px, var(--lookup-width), 380px) 14px minmax(0, 1fr);
}

.lookup-panel,
.detail-panel {
  min-height: 0;
}

.lookup-panel {
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr);
}

/* ---------- 检索 ---------- */
.search {
  padding: 16px;
  border-bottom: 1px solid var(--line);
}

.search label {
  display: block;
  margin-bottom: 8px;
  color: var(--muted);
  font-size: var(--fs-micro);
  letter-spacing: 0.1em;
}

.search-row {
  display: flex;
  gap: 7px;
}

.search-row .input {
  min-width: 0;
  flex: 1;
  padding: 8px 11px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-sm);
  background: var(--panel-2);
  color: var(--text);
  outline: none;
  transition: border-color var(--dur) var(--ease), background var(--dur) var(--ease);
}

.search-row .input:focus {
  outline: 2px solid var(--ink);
  background: var(--panel);
}

.quick-search {
  display: flex;
  gap: 6px;
  margin-top: 10px;
}

.quick-search button {
  min-width: 36px;
  padding: 3px 10px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text-dim);
  font-size: var(--fs-xs);
  transition: border-color var(--dur) var(--ease), color var(--dur) var(--ease);
}

.quick-search button:hover {
  background: var(--accent);
  color: var(--ink);
}

/* ---------- 结果列表 ---------- */
.results-head {
  display: flex;
  justify-content: space-between;
  padding: 12px 16px 7px;
  font-size: var(--fs-micro);
  letter-spacing: 0.1em;
  color: var(--muted);
}

.result-list {
  overflow: auto;
  padding: 0 8px 10px;
}

.result-row {
  position: relative;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 10px 9px 14px;
  border: none;
  border-radius: var(--r-sm);
  background: transparent;
  text-align: left;
  color: var(--text);
  transition: background var(--dur) var(--ease);
}

.result-row::before {
  content: '';
  position: absolute;
  left: 4px;
  top: 50%;
  transform: translateY(-50%);
  width: 2px;
  height: 0;
  background: var(--ink);
  transition: height var(--dur) var(--ease);
}

.result-row:hover {
  background: rgb(var(--ink-rgb) / 0.045);
}

.result-row.selected {
  background: var(--accent);
}

.result-row.selected::before {
  height: 60%;
}

.result-term {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.result-term strong {
  font-size: var(--fs-md);
  font-weight: 600;
  letter-spacing: 0.01em;
}

.result-row.selected .result-term strong {
  color: var(--accent-deep);
}

.result-term small {
  font-size: var(--fs-micro);
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.entry-status {
  flex: none;
  font-size: 10.5px;
  letter-spacing: 0.02em;
  color: var(--muted);
}

.entry-status.recorded {
  color: var(--ok);
}

.entry-status.exact {
  color: var(--ink);
}

.entry-status.composed,
.entry-status.candidate_entry {
  color: var(--warn);
}

.state-message {
  margin: 0;
  padding: 18px 16px;
  font-size: var(--fs-sm);
  color: var(--muted);
  line-height: 1.7;
}

.error-message {
  color: var(--danger);
}

/* ---------- 详情 ---------- */
.detail-panel {
  display: flex;
  container: entry / inline-size;
  flex-direction: column;
  overflow: hidden;
}

.detail-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 22px 28px 18px;
  border-bottom: 1px solid var(--line);
}

.detail-head h3 {
  margin: 0;
  font-family: var(--serif);
  font-size: 40px;
  line-height: 1.15;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--ink);
}

.detail-head p {
  margin: 7px 0 0;
  font-size: var(--fs-sm);
  color: var(--muted);
}

.match-kind {
  display: inline-block;
  margin-top: 9px;
  padding: 3px 8px;
  border-radius: var(--r-sm);
  background: var(--accent-soft);
  color: var(--accent-deep);
  font-size: var(--fs-micro);
}

.confusion-note {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 9px 28px;
  font-size: var(--fs-xs);
  line-height: 1.6;
  color: var(--text-dim);
  border-bottom: 1px solid var(--line);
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

.entry-content {
  flex: 1;
  min-height: 0;
  overflow: auto;
  display: grid;
  grid-template-columns: minmax(240px, 0.78fr) minmax(0, 1fr);
  gap: 30px;
  padding: 26px 28px 30px;
  align-items: start;
}

.composed-media {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.composed-item {
  margin: 0;
  /* 线描图本身是白底，卡片跟着走，避免白块套在米色卡片里 */
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  padding: 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.composed-item img {
  width: 100%;
  aspect-ratio: 1 / 1;
  object-fit: contain;
  display: block;
  border-radius: var(--r-xs);
}

.composed-item figcaption {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-sm);
  color: var(--text-dim);
}

.composed-item figcaption i {
  font-style: normal;
  font-family: var(--mono);
  font-size: 10px;
  width: 15px;
  height: 15px;
  display: grid;
  place-items: center;
  border: 1px solid var(--line-strong);
  color: var(--muted);
}

.review-note {
  margin: 18px 0 0;
  padding: 10px 13px;
  border-radius: var(--r-sm);
  background: var(--warn-soft);
  border: 1px solid rgb(var(--warn-rgb) / 0.24);
  font-size: var(--fs-xs);
  line-height: 1.75;
  color: var(--warn);
}

.trace-image {
  margin: 0;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  padding: 18px;
  display: grid;
  place-items: center;
  aspect-ratio: 1 / 1;
}

.trace-image img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
  border-radius: var(--r-xs);
}

.trace-image figcaption {
  font-size: var(--fs-xs);
  color: var(--muted);
  text-align: center;
  line-height: 1.7;
}

.action-copy h4 {
  margin: 0 0 12px;
  font-size: var(--fs-micro);
  font-weight: 600;
  letter-spacing: 0.14em;
  color: var(--muted);
}

.description {
  margin: 0;
  font-size: var(--fs-lg);
  line-height: 1.8;
  color: var(--text);
  white-space: pre-line;
}

.pending-description {
  margin: 0;
  font-size: var(--fs-md);
  color: var(--muted);
}

.entry-origin {
  margin: 0 0 12px;
  font-size: var(--fs-xs);
  line-height: 1.7;
  color: var(--muted);
}

.candidate-list {
  margin-top: 12px;
  font-size: var(--fs-xs);
  line-height: 1.7;
  color: var(--text-dim);
}

.action-phases {
  margin: 20px 0 0;
  padding: 0;
  list-style: none;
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
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--text-dim);
}

.action-phases li.shared::before {
  color: var(--ink);
}

.action-phases li.distinctive::before {
  background: var(--accent);
  color: var(--accent-contrast);
}

.action-phases li > span {
  display: block;
  font-size: var(--fs-micro);
  letter-spacing: 0.08em;
  color: var(--muted);
}

.action-phases li > p {
  margin: 2px 0 0;
  font-size: var(--fs-md);
  line-height: 1.75;
}

.shared-note {
  margin-top: 18px;
  padding: 11px 14px;
  border-left: 2px solid var(--accent);
  background: var(--accent-soft);
  border-radius: 0 var(--r-sm) var(--r-sm) 0;
  font-size: var(--fs-xs);
  line-height: 1.75;
  color: var(--text-dim);
}

.detail-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 11px 28px;
  border-top: 1px solid var(--line);
  font-size: var(--fs-micro);
  color: var(--muted);
}

.detail-foot a {
  color: var(--ink);
  text-decoration: underline;
  white-space: nowrap;
}

.detail-foot a:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.empty-detail {
  flex: 1;
  display: grid;
  place-items: center;
  color: var(--muted);
  font-size: var(--fs-sm);
}

@container entry (max-width: 620px) {
  .entry-content {
    grid-template-columns: 1fr;
    gap: 20px;
  }
  .trace-image {
    max-width: 320px;
  }
}

@container page-area (max-width: 760px) {
  .dictionary-page {
    height: auto;
    overflow: auto;
    grid-template-rows: auto auto;
  }
  .workspace {
    grid-template-columns: 1fr;
    gap: 16px;
  }
  .lookup-divider { display: none; }
  .lookup-panel {
    max-height: 380px;
  }
  .detail-head h3 {
    font-size: 30px;
  }
  .detail-head,
  .entry-content,
  .detail-foot {
    padding-left: 18px;
    padding-right: 18px;
  }
}
@container page-area (max-width: 480px) {
  .dictionary-page { padding: 14px; }
  .page-head p, .quick-search, .entry-status, .result-term small { display: none; }
  .lookup-panel { max-height: 244px; }
}
@container entry (max-width: 400px) {
  .detail-head { gap: 8px; flex-wrap: wrap; }
  .detail-foot { flex-wrap: wrap; }
}
</style>
