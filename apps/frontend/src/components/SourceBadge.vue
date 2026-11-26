<script setup lang="ts">
import { computed } from 'vue';
import { SOURCE_LABELS } from '@signbridge/shared';

const props = defineProps<{ source: string; modelId?: string }>();

const label = computed(() => SOURCE_LABELS[props.source as keyof typeof SOURCE_LABELS] ?? props.source);
const tone = computed(() => {
  if (props.source === 'demo') return 'demo';
  if (props.source === 'manual') return '';
  return 'ok';
});
</script>

<template>
  <span class="badge" :class="tone">
    {{ label }}
    <em v-if="modelId" class="mono">{{ modelId }}</em>
  </span>
</template>

<style scoped>
em {
  font-style: normal;
  opacity: 0.7;
}
</style>
