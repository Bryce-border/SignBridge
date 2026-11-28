import type {
  ApiError,
  SaveRecordingsRequest,
  SaveRecordingsResponse,
  TemplateStatus,
  ConversationMessageResponse,
  CreateSessionResponse,
  DemoScript,
  HealthResponse,
  RecognitionResult,
  ResetSessionResponse,
  SessionSnapshot,
  SessionHistoryItem,
  SessionTranscript,
  TokenUsageSummary,
  TurnExecution,
  SignAsset,
  SignToTextResponse,
  SignRecognitionResponse,
  TextToSignResponse,
} from '@signbridge/shared';

export interface VideoRecognitionResponse {
  status: 'success' | 'uncertain' | 'unavailable';
  modelId: string;
  visionGroup: string;
  glosses: string[];
  frames: number;
  seconds: number | null;
  notice?: string;
}

export class ApiRequestError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'ApiRequestError';
    this.code = code;
    this.status = status;
  }
}

export interface SignDictionaryPart {
  gloss: string;
  dictionaryLabel: string;
  signId: number;
  actionDescription: string;
  imagePath: string | null;
  imageUrl: string | null;
}

export interface SignDictionaryItem {
  gloss: string;
  pinyin: string;
  aliases: string[];
  dictionaryLabel: string;
  confusableWith: string[];
  sharedPrefixWith: string | null;
  distinguishingPhaseStart: number | null;
  actionDescription: string | null;
  actionPhases: string[];
  imageUrl: string | null;
  imagePath: string | null;
  composedFrom: SignDictionaryPart[] | null;
  matchType: 'exact' | 'partial' | 'composed' | 'candidate_entry' | null;
  category: string | null;
  dictionaryStatus: 'not_found' | 'needs_review' | null;
  dictionaryCandidates: string[];
  dictionaryNote: string | null;
  dictionarySignId: number | null;
  dictionarySearchRank: number | null;
  dictionaryCheckedAt: string | null;
  reviewNote: string | null;
  entryUrl: string;
  descriptionSource: string | null;
  signerVerified: boolean;
  descriptionStatus: 'recorded' | 'pending';
}

export interface SignDictionaryResponse {
  source: {
    name: string;
    url: string;
    lookupUrlPrefix: string;
    dictionaryAttribution: string;
    accessedAt: string;
    note: string;
  };
  query: string;
  category: string | null;
  categories: Array<{ key: string; count: number }>;
  /** 未筛选的词库总量，与 total（当前筛选结果数）区分开 */
  libraryTotal: number;
  total: number;
  count: number;
  offset: number;
  hasMore: boolean;
  items: SignDictionaryItem[];
}

/** 轻量索引：对话里给识别词配图用，只含配图需要的字段 */
export interface SignDictionaryIndexEntry {
  gloss: string;
  aliases: string[];
  imagePath: string | null;
  composedFrom?: Array<{ gloss: string; imagePath: string | null }> | null;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}), ...(init?.headers ?? {}) },
  });

  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }

  if (!res.ok) {
    const err = (body ?? {}) as ApiError;
    throw new ApiRequestError(
      err.code ?? 'INTERNAL_ERROR',
      err.message ?? `请求失败（${res.status}）`,
      res.status,
    );
  }
  return body as T;
}

export const api = {
  health: () => request<HealthResponse>('/api/health'),

  createSession: (scene: string, clientId?: string) =>
    request<CreateSessionResponse>('/api/session', {
      method: 'POST',
      body: JSON.stringify({ scene, clientId }),
    }),

  getSession: (id: string) => request<SessionSnapshot>(`/api/session/${id}`),

  listSessions: (clientId: string) =>
    request<SessionHistoryItem[]>(`/api/session/history?clientId=${encodeURIComponent(clientId)}`),

  deleteSession: (id: string, clientId: string) =>
    request<void>(`/api/session/${encodeURIComponent(id)}?clientId=${encodeURIComponent(clientId)}`, { method: 'DELETE' }),

  claimSession: (id: string, clientId: string) =>
    request<{ sessionId: string }>(`/api/session/${encodeURIComponent(id)}/claim`, {
      method: 'POST', body: JSON.stringify({ clientId }),
    }),

  getTranscript: (id: string, clientId: string) =>
    request<SessionTranscript>(`/api/session/${encodeURIComponent(id)}/transcript?clientId=${encodeURIComponent(clientId)}`),

  execution: (id: string, clientId: string, traceId: string) =>
    request<{ execution: TurnExecution | null; usage: TokenUsageSummary }>(
      `/api/session/${encodeURIComponent(id)}/execution/${encodeURIComponent(traceId)}?clientId=${encodeURIComponent(clientId)}`,
    ),

  switchScene: (id: string, scene: string) =>
    request<SessionSnapshot>(`/api/session/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ scene }),
    }),

  resetSession: (id: string) =>
    request<ResetSessionResponse>(`/api/session/${id}/reset`, { method: 'POST' }),

  signToText: (sessionId: string, recognition: RecognitionResult, visionGroup?: string) =>
    request<SignToTextResponse>('/api/translation/sign-to-text', {
      method: 'POST',
      body: JSON.stringify({ sessionId, recognition, visionGroup }),
    }),

  textToSign: (sessionId: string, text: string) =>
    request<TextToSignResponse>('/api/translation/text-to-sign', {
      method: 'POST',
      body: JSON.stringify({ sessionId, text }),
    }),

  recognizeSign: (sessionId: string, frames: string[], signal?: AbortSignal,
    capture?: { visionGroup?: string; stage: 'vision_preview' | 'vision_final' | 'vision_practice' }) =>
    request<SignRecognitionResponse>('/api/translation/recognize-sign', {
      method: 'POST',
      body: JSON.stringify({ sessionId, frames, ...capture }),
      signal,
    }),

  recognizeVideo: (sessionId: string, video: Blob, visionGroup?: string, signal?: AbortSignal) =>
    request<VideoRecognitionResponse>(
      `/api/translation/recognize-video?sessionId=${encodeURIComponent(sessionId)}${visionGroup ? `&visionGroup=${encodeURIComponent(visionGroup)}` : ''}`,
      { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: video, signal },
    ),

  confirm: (sessionId: string, text: string, replyTo?: string) =>
    request<ConversationMessageResponse>('/api/conversation/message', {
      method: 'POST',
      body: JSON.stringify({ sessionId, text, replyTo }),
    }),

  demos: () => request<{ scripts: DemoScript[] }>('/api/demo/scripts'),

  assets: () => request<{ assets: SignAsset[] }>('/api/assets'),

  signDictionary: (params: { q?: string; category?: string; limit?: number; offset?: number } = {}) => {
    const search = new URLSearchParams();
    if (params.q) search.set('q', params.q);
    if (params.category) search.set('category', params.category);
    if (params.limit !== undefined) search.set('limit', String(params.limit));
    if (params.offset !== undefined) search.set('offset', String(params.offset));
    const qs = search.toString();
    return request<SignDictionaryResponse>(`/api/sign-dictionary${qs ? `?${qs}` : ''}`);
  },

  signDictionaryIndex: () =>
    request<{ count: number; items: SignDictionaryIndexEntry[] }>('/api/sign-dictionary/index'),

  saveRecordings: (payload: SaveRecordingsRequest) =>
    request<SaveRecordingsResponse>('/api/recordings', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  templateStatus: () => request<TemplateStatus>('/api/recordings/status'),
};
