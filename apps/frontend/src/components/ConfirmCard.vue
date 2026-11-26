<script setup lang="ts">
import { ref } from 'vue';
import type { Candidate } from '@signbridge/shared';

const props = defineProps<{ question: string; candidates: Candidate[]; busy?: boolean }>();
const emit = defineEmits<{ (e: 'confirm', text: string): void }>();

const custom = ref('');
const showInput = ref(false);

function choose(candidate: Candidate) {
  emit('confirm', candidate.meaning);
}

function submitCustom() {
  const text = custom.value.trim();
  if (!text || props.busy) return;
  emit('confirm', text);
  custom.value = '';
  showInput.value = false;
}
</script>

<template>
  <div class="confirm">
    <div class="head">
      <span class="q">{{ question }}</span>
    </div>

    <div class="options">
      <button
        v-for="c in candidates"
        :key="c.meaning"
        class="option"
        :disabled="busy"
        @click="choose(c)"
      >
        <span class="text">{{ c.meaning }}</span>
      </button>
    </div>

    <div v-if="showInput" class="custom">
      <input
        v-model="custom"
        class="input"
        aria-label="补充你的意思"
        :disabled="busy"
        placeholder="用一两句话说明你的意思"
        @keyup.enter="submitCustom"
      />
      <button class="btn sm primary" :disabled="busy || !custom.trim()" @click="submitCustom">确认</button>
    </div>

    <button v-else class="link" :disabled="busy" @click="showInput = true">都不是，我自己说</button>
  </div>
</template>

<style scoped>
.confirm {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  background: var(--accent-soft);
  border: 2px solid var(--ink);
  box-shadow: 4px 4px 0 var(--ink);
}

.head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.q {
  font-size: 14.5px;
  line-height: 1.6;
  color: var(--ink);
}

.options {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 7px 12px;
  min-height: 38px;
  border: 1px solid var(--ink);
  background: var(--panel);
  color: var(--text);
  text-align: left;
  transition: border-color 0.15s ease, background 0.15s ease;
}

.option:hover {
  background: var(--ink);
  color: var(--bg);
}

.text {
  font-size: 14.5px;
}

.custom {
  display: flex;
  gap: 8px;
}

.input {
  flex: 1;
  padding: 9px 12px;
  min-width: 0;
  border: 1px solid var(--line-strong);
  background: var(--panel-2);
  outline: none;
}

.input:focus {
  border-color: rgb(var(--warn-rgb) / 0.6);
}

.link {
  align-self: flex-start;
  background: none;
  border: none;
  padding: 0;
  color: var(--text-dim);
  font-size: 12.5px;
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
