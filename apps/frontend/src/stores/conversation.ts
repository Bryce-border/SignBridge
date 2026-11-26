import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { SOURCE_LABELS } from '@signbridge/shared';
import type {
  Candidate,
  Degradation,
  EvidenceRef,
  SignPlan,
  SignDictionaryAction,
  SessionTranscript,
  SignToTextResponse,
  TextToSignResponse,
  TurnExecution,
} from '@signbridge/shared';
import { traceEntry, type TraceEntry } from './trace';

export type MessageRole = 'signer' | 'staff' | 'system';

export interface Message {
  id: number;
  role: MessageRole;
  text: string;
  at: number;
  source?: string;
  tone?: 'normal' | 'warn' | 'muted';
  traceId?: string;
  execution?: TurnExecution;
  degradation?: Degradation;
  notice?: string;
  contextUsed?: string[];
  evidence?: EvidenceRef[];
  rejectedConcepts?: string[];
  failed?: boolean;
  /** 这一条回复背后的执行阶段，折叠展示在气泡下方 */
  steps?: TraceEntry[];
  /** 这句话由哪几个手语词拼出来，用来在气泡里配线描图 */
  glosses?: string[];
  /** 词库动作图：手语→普通话时是识别到的词，普通话→手语时是拆出的动作 */
  dictionaryActions?: SignDictionaryAction[];
  unmatched?: string[];
}

export interface PendingConfirmation {
  traceId: string;
  question: string;
  candidates: Candidate[];
}

let seq = 0;

function push(list: Message[], msg: Omit<Message, 'id' | 'at'>) {
  const row = { ...msg, id: ++seq, at: Date.now() };
  list.push(row);
  return list[list.length - 1];
}

function setExecution(message: Message, traceId: string, execution?: TurnExecution, degradation?: Degradation) {
  message.traceId = traceId;
  message.degradation = degradation ?? execution?.degradation ?? message.degradation;
  if (execution) {
    message.execution = { ...execution, degradation: message.degradation };
    message.steps = execution.steps.map(traceEntry);
  }
}

export const useConversationStore = defineStore('conversation', () => {
  const messages = ref<Message[]>([]);
  const pending = ref<PendingConfirmation | null>(null);
  const lastTranslation = ref<string | null>(null);
  const lastCandidates = ref<Candidate[]>([]);
  const lastEvidence = ref<EvidenceRef[]>([]);
  const lastDegradation = ref<Degradation | null>(null);
  const lastSignPlan = ref<SignPlan | null>(null);
  const lastDictionaryActions = ref<SignDictionaryAction[]>([]);
  const lastDictionaryUnmatched = ref<string[]>([]);
  const lastNotice = ref<string | null>(null);
  const busy = ref(false);

  const hasPending = computed(() => Boolean(pending.value));

  function reset() {
    busy.value = false;
    messages.value = [];
    pending.value = null;
    lastTranslation.value = null;
    lastCandidates.value = [];
    lastEvidence.value = [];
    lastDegradation.value = null;
    lastSignPlan.value = null;
    lastDictionaryActions.value = [];
    lastDictionaryUnmatched.value = [];
    lastNotice.value = null;
  }

  function addSystem(text: string) {
    push(messages.value, { role: 'system', text, tone: 'muted' });
  }

  function addStaff(text: string, source?: string) {
    return push(messages.value, { role: 'staff', text, source });
  }

  function applySignResult(res: SignToTextResponse, sourceLabel: string) {
    lastCandidates.value = res.candidates ?? [];
    lastEvidence.value = res.evidence ?? [];
    lastDegradation.value = res.degradation ?? null;
    lastNotice.value = res.notice ?? null;
    function output(msg: Omit<Message, 'id' | 'at'>) {
      const message = push(messages.value, { ...msg, notice: res.notice, contextUsed: res.contextUsed,
        evidence: res.evidence, glosses: res.inputGlosses });
      setExecution(message, res.traceId, res.execution, res.degradation);
    }

    if (res.status === 'needs_confirmation') {
      lastTranslation.value = null;
      pending.value = {
        traceId: res.traceId,
        question: res.confirmationQuestion ?? '需要确认一下意思。',
        candidates: res.candidates ?? [],
      };
      output({
        role: 'system',
        text: res.confirmationQuestion ?? '需要确认一下意思。',
        tone: 'warn',
      });
      return;
    }

    pending.value = null;

    if (res.status === 'unsupported') {
      lastTranslation.value = null;
      output({
        role: 'system',
        text: res.notice ?? '这次没能理解，可以换一种说法。',
        tone: 'warn',
      });
      return;
    }

    lastTranslation.value = res.translation;
    output({
      role: 'signer',
      text: res.translation ?? '',
      source: sourceLabel,
    });
  }

  function applyTextToSign(res: TextToSignResponse, input?: Message) {
    lastSignPlan.value = res.signPlan;
    lastDictionaryActions.value = res.dictionaryActions ?? [];
    lastDictionaryUnmatched.value = res.dictionaryUnmatched ?? [];
    lastNotice.value = res.notice ?? null;
    lastDegradation.value = res.degradation ?? null;

    // 对方说的那句和它的手语动作属于同一个回合，合并到同一条消息上，
    // 否则一次输入会产生两条「健听方」气泡，对话流看着像重复
    const lastStaff = input ?? [...messages.value].reverse().find((m) => m.role === 'staff');
    const actions = lastDictionaryActions.value.length ? [...lastDictionaryActions.value] : undefined;
    const unmatched = lastDictionaryUnmatched.value.length ? [...lastDictionaryUnmatched.value] : undefined;

    const message = lastStaff && (input || Date.now() - lastStaff.at < 5000)
      ? lastStaff : push(messages.value, {
        role: 'staff',
        text: res.signPlan.actions.map((a) => a.concept).join(' → ') || '（未匹配到动作）',
        source: '手语动作',
      });
    message.dictionaryActions = actions;
    message.unmatched = unmatched;
    message.notice = res.notice;
    message.rejectedConcepts = res.rejectedConcepts;
    setExecution(message, res.traceId, res.execution, res.degradation);
  }

  /** 把刚跑完的那一轮的执行阶段、识别词与动作图挂到最后一条消息上 */
  function attachTurnMeta(meta: {
    steps?: TraceEntry[];
    glosses?: string[];
    dictionaryActions?: SignDictionaryAction[];
    unmatched?: string[];
  }) {
    const last = messages.value[messages.value.length - 1];
    if (!last) return;
    if (meta.steps?.length) last.steps = meta.steps;
    if (meta.glosses?.length) last.glosses = meta.glosses;
    if (meta.dictionaryActions?.length) last.dictionaryActions = meta.dictionaryActions;
    if (meta.unmatched?.length) last.unmatched = meta.unmatched;
  }

  function resolvePending(text: string, traceId?: string, execution?: TurnExecution) {
    pending.value = null;
    // 确认后的这句话是听障方要表达的意思，必须算在听障方一侧
    const message = push(messages.value, { role: 'signer', text, source: '手语（已确认）' });
    if (traceId) setExecution(message, traceId, execution);
  }

  function restore({ turns, translations }: SessionTranscript) {
    reset();
    const rendered = new Set<string>();
    for (const turn of turns) {
      const translation = turn.traceId ? translations[turn.traceId] : undefined;
      const first = messages.value.length;
      if (translation && turn.traceId) {
        if (rendered.has(turn.traceId)) continue;
        rendered.add(turn.traceId);
        if (translation.kind === 'text2sign') {
          const message = addStaff(turn.content.replace(/^\[普通话\]\s*/u, ''), '普通话输入');
          applyTextToSign(translation.result, message);
        } else if (translation.kind === 'sign2text') {
          const glosses = translation.result.inputGlosses ?? turn.content.replace(/^\[手语\]\s*/u, '').split(' / ').filter(Boolean);
          applySignResult(translation.result, translation.source ? SOURCE_LABELS[translation.source] : '手语');
          attachTurnMeta({ glosses });
          if (!translation.pending) pending.value = null;
        } else {
          resolvePending(translation.text, turn.traceId, translation.execution);
          lastTranslation.value = translation.text;
        }
      } else {
        push(messages.value, {
          role: turn.role === 'user' ? 'staff' : 'system',
          text: turn.content,
        });
      }
      const at = Date.parse(turn.createdAt.replace(' ', 'T') + 'Z');
      for (let i = first; i < messages.value.length; i++) messages.value[i].at = at;
    }
  }

  function updateExecution(traceId: string, result: TurnExecution) {
    const message = messages.value.find((m) => m.traceId === traceId);
    if (message && (!message.execution || result.calls.length >= message.execution.calls.length)) {
      setExecution(message, traceId, result);
    }
  }

  return {
    messages,
    pending,
    hasPending,
    lastTranslation,
    lastCandidates,
    lastEvidence,
    lastDegradation,
    lastSignPlan,
    lastDictionaryActions,
    lastDictionaryUnmatched,
    lastNotice,
    busy,
    reset,
    restore,
    updateExecution,
    addSystem,
    addStaff,
    applySignResult,
    applyTextToSign,
    attachTurnMeta,
    resolvePending,
  };
});
