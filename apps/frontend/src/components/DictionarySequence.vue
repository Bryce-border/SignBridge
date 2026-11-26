<script setup lang="ts">
import { computed, ref } from 'vue';
import type { SignDictionaryAction } from '@signbridge/shared';
import { dictionaryImageUrl } from '@/composables/useDictionaryImages';
import type { GlossImage } from '@/composables/useDictionaryImages';

const props = defineProps<{
  items: SignDictionaryAction[];
  glosses?: string[];
  glossImages?: Record<string, GlossImage[]>;
  variant?: 'grid' | 'strip';
  unmatched?: string[];
}>();
const failed = ref(new Set<string>());
const cards = computed(() => {
  if (props.items.length) return props.items.map((item) => {
    const parts = item.composedFrom?.length ? item.composedFrom : [item];
    return {
      gloss: item.gloss,
      description: item.actionDescription,
      pictures: parts.map((part) => ({ label: part.gloss, src: dictionaryImageUrl(part.imagePath) })),
    };
  });
  return (props.glosses ?? []).flatMap((gloss) => {
    const pictures = props.glossImages?.[gloss];
    return pictures?.length ? [{ gloss, description: '', pictures }] : [];
  });
});
</script>

<template>
  <ol v-if="cards.length" class="dict-strip" :class="{ grid: variant === 'grid' }" aria-label="手语动作图">
    <li v-for="(card, index) in cards" :key="index" class="dict-card">
      <div class="pictures">
        <figure v-for="(part, i) in card.pictures" :key="i">
          <img v-if="part.src && !failed.has(part.src)" :src="part.src" :alt="`「${part.label}」的手语动作线描图`"
            loading="lazy" @error="failed.add(part.src!)" />
          <span v-else class="missing">{{ part.label }} · 暂无图</span>
          <figcaption v-if="card.pictures.length > 1">{{ i + 1 }} · {{ part.label }}</figcaption>
        </figure>
      </div>
      <div class="dict-body">
        <strong>{{ card.gloss }}</strong>
        <p v-if="card.description" class="dict-desc" :title="card.description">{{ card.description }}</p>
      </div>
    </li>
  </ol>
</template>

<style scoped>
.dict-strip { display: flex; gap: 12px; margin: 18px 0 0; padding: 0 0 6px; list-style: none; overflow-x: auto; scroll-snap-type: x proximity; }
.dict-strip.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 215px), 1fr)); }
.dict-card { flex: 0 0 min(232px, 88%); scroll-snap-align: start; border: 2px solid var(--ink); background: var(--panel); min-width: 0; }
.pictures { display: flex; aspect-ratio: 4 / 3; border-bottom: 2px solid var(--ink); overflow: hidden; background: #fff; }
.pictures figure { position: relative; display: grid; grid-template-rows: minmax(0, 1fr) auto; place-items: center; flex: 1; min-width: 0; margin: 0; aspect-ratio: auto; border: 0; }
.pictures figure + figure { border-left: 1px solid #d9d7cc; }
.pictures img { position: static; width: 100%; height: 100%; min-height: 0; object-fit: contain; }
.pictures figcaption, .missing { color: #55554f; font-size: 11px; padding: 2px 4px; }
.dict-body { padding: 10px 12px 12px; }
.dict-body strong { font-size: 15px; line-height: 1.4; }
.dict-desc { margin: 6px 0 0; font-size: 11.5px; line-height: 1.65; color: var(--text-dim); display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
@container console (max-width: 440px) {
  .dict-desc { display: none; }
  .dict-strip { gap: 8px; }
}
</style>
