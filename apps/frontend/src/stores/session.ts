import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { Scene, SessionHistoryItem, SessionSnapshot, SessionTranscript } from '@signbridge/shared';
import { api, ApiRequestError } from '../services/api';
import { useConversationStore } from './conversation';
import { useTraceStore } from './trace';

const STORAGE_KEY = 'signbridge.sessionId.v2';
const CLIENT_KEY = 'signbridge.historyClient.v1';

function browserId() {
  const saved = localStorage.getItem(CLIENT_KEY);
  if (saved) return saved;
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  localStorage.setItem(CLIENT_KEY, id);
  return id;
}

export const useSessionStore = defineStore('session', () => {
  const sessionId = ref<string | null>(null);
  const scene = ref<Scene>('general');
  const snapshot = ref<SessionSnapshot | null>(null);
  const ready = ref(false);
  const switching = ref(false);
  const deletingId = ref<string | null>(null);
  const revision = ref(0);
  const error = ref<string | null>(null);
  const history = ref<SessionHistoryItem[]>([]);
  const historyError = ref<string | null>(null);
  const conversation = useConversationStore();
  const trace = useTraceStore();
  let bootPromise: Promise<void> | null = null;
  let selection = 0;
  let listing = 0;
  let usageRequest = 0;
  const pendingTurns = new Map<string, Set<Promise<unknown>>>();

  // 切走后翻译仍写入原会话。若立即切回来，等这一轮落库再读正文。
  async function trackTurn<T>(id: string, request: Promise<T>): Promise<T> {
    const requests = pendingTurns.get(id) ?? new Set<Promise<unknown>>();
    pendingTurns.set(id, requests);
    requests.add(request);
    try {
      return await request;
    } finally {
      requests.delete(request);
      if (!requests.size) pendingTurns.delete(id);
    }
  }

  async function refreshHistory() {
    const request = ++listing;
    try {
      const items = await api.listSessions(browserId());
      if (listing !== request) return;
      history.value = items;
      historyError.value = null;
    } catch (err) {
      if (listing === request) historyError.value = (err as Error).message;
    }
  }

  async function activate(load: () => Promise<SessionTranscript>) {
    const request = ++selection;
    switching.value = true;
    error.value = null;
    try {
      const transcript = await load();
      if (selection !== request) return false;
      revision.value++;
      snapshot.value = transcript.snapshot;
      scene.value = transcript.snapshot.scene;
      sessionId.value = transcript.snapshot.sessionId;
      conversation.restore(transcript);
      trace.reset();
      localStorage.setItem(STORAGE_KEY, transcript.snapshot.sessionId);
      ready.value = true;
      await refreshHistory();
      return selection === request;
    } catch (err) {
      if (selection === request) error.value = (err as Error).message;
      throw err;
    } finally {
      if (selection === request) switching.value = false;
    }
  }

  async function newTranscript(sceneToUse: Scene) {
    const client = browserId();
    const created = await api.createSession(sceneToUse, client);
    return api.getTranscript(created.sessionId, client);
  }

  async function loadTranscript(id: string) {
    const requests = pendingTurns.get(id);
    if (requests) await Promise.allSettled([...requests]);
    return api.getTranscript(id, browserId());
  }

  async function create(sceneToUse: Scene = 'general') {
    if (deletingId.value) return false;
    return activate(() => newTranscript(sceneToUse));
  }

  async function open(id: string) {
    if (deletingId.value) return false;
    if (sessionId.value === id && !switching.value) return true;
    return activate(() => loadTranscript(id));
  }

  async function doInit() {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        await activate(async () => {
          const client = browserId();
          await api.claimSession(saved, client);
          const transcript = await api.getTranscript(saved, client);
          // 旧版场景会话的消息仍可回看，继续沟通时沿用当前综合模式。
          if (transcript.snapshot.scene !== 'general') {
            transcript.snapshot = await api.switchScene(saved, 'general');
          }
          return transcript;
        });
        return;
      } catch (err) {
        if (!(err instanceof ApiRequestError && err.status === 404)) throw err;
      }
    }
    await create();
  }

  function init() {
    if (!bootPromise) {
      bootPromise = doInit().catch((err) => {
        bootPromise = null;
        throw err;
      });
    }
    return bootPromise;
  }

  async function refresh() {
    const id = sessionId.value;
    const request = ++usageRequest;
    if (!id) return;
    try {
      const snap = await api.getSession(id);
      if (id !== sessionId.value) return;
      if (request !== usageRequest && snapshot.value) snap.usage = snapshot.value.usage;
      snapshot.value = snap;
      scene.value = snap.scene;
      error.value = null;
    } catch (err) {
      if (id === sessionId.value) error.value = (err as Error).message;
    }
    await refreshHistory();
  }

  async function refreshExecution(traceId: string) {
    const id = sessionId.value;
    if (!id) return;
    const request = ++usageRequest;
    const current = revision.value;
    try {
      const result = await api.execution(id, browserId(), traceId);
      if (revision.value !== current) return;
      if (snapshot.value && request === usageRequest) snapshot.value.usage = result.usage;
      if (result.execution) conversation.updateExecution(traceId, result.execution);
    } catch {
      // 下一次成功翻译及重新打开会话仍会从数据库取用量。
    }
  }

  async function setScene(next: Scene) {
    const id = sessionId.value;
    if (!id || next === scene.value) return;
    const snap = await api.switchScene(id, next);
    if (id !== sessionId.value) return;
    snapshot.value = snap;
    scene.value = snap.scene;
  }

  async function remove(id: string) {
    if (deletingId.value || switching.value) return;
    deletingId.value = id;
    const current = sessionId.value === id;
    if (current) switching.value = true;
    try {
      const turns = pendingTurns.get(id);
      if (turns) await Promise.allSettled([...turns]);
      try {
        await api.deleteSession(id, browserId());
      } catch (err) {
        // 另一标签页已经删除时，以服务端状态为准。
        if (!(err instanceof ApiRequestError && err.status === 404 && err.code === 'SESSION_NOT_FOUND')) throw err;
      }
      ++listing;
      history.value = history.value.filter((item) => item.sessionId !== id);
      if (current) {
        revision.value++;
        sessionId.value = null;
        snapshot.value = null;
        conversation.reset();
        trace.reset();
        ready.value = false;
        if (localStorage.getItem(STORAGE_KEY) === id) localStorage.removeItem(STORAGE_KEY);
      }
      await refreshHistory();
      if (current) {
        const next = history.value[0];
        await activate(() => next ? loadTranscript(next.sessionId) : newTranscript('general'));
      }
    } catch (err) {
      if (current && !sessionId.value) bootPromise = null;
      throw err;
    } finally {
      deletingId.value = null;
      if (current) switching.value = false;
    }
  }

  async function reset() {
    const id = sessionId.value;
    if (!id) return create();
    await api.resetSession(id);
    if (id === sessionId.value) await activate(() => api.getTranscript(id, browserId()));
  }

  return {
    sessionId, scene, snapshot, ready, error, history, historyError, switching, deletingId, revision,
    init, create, open, remove, trackTurn, refresh, refreshHistory, refreshExecution, setScene, reset, hardReset: create,
  };
});
