import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { AgentStage, ExecutionStep } from '@signbridge/shared';
import { STAGE_LABELS } from '@signbridge/shared';
import type { WsEvent } from '@signbridge/shared';

export interface TraceEntry {
  id: number;
  stage: AgentStage;
  label: string;
  message: string;
  at: number;
  detail?: { count?: number; ids?: string[] };
}

let seq = 0;

export function traceEntry(event: ExecutionStep): TraceEntry {
  const stage = event.stage as AgentStage;
  return { id: ++seq, stage, label: STAGE_LABELS[stage] ?? event.stage,
    message: event.message, at: event.at, detail: event.detail };
}

export const useTraceStore = defineStore('trace', () => {
  const entries = ref<TraceEntry[]>([]);
  const connected = ref(false);
  const currentTraceId = ref<string | null>(null);

  function reset() {
    entries.value = [];
    currentTraceId.value = null;
  }

  function push(event: { stage: string; message: string; at: number; detail?: any }) {
    entries.value.push(traceEntry(event));
    if (entries.value.length > 40) entries.value.shift();
  }

  function handleSocketEvent(payload: WsEvent) {
    if (payload.type === 'agent.stage') {
      currentTraceId.value = payload.traceId;
      push({
        stage: payload.stage,
        message: payload.message,
        at: payload.at,
        detail: payload.detail,
      });
    }
  }

  return { entries, connected, currentTraceId, reset, push, handleSocketEvent };
});
