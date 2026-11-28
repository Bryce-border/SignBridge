import { z } from 'zod';
import type { TokenUsageSummary, TurnExecution, ModelCall } from './execution';

/* ------------------------------------------------------------------ *
 * 基础枚举
 * ------------------------------------------------------------------ */

export const SCENES = ['general', 'hospital', 'campus', 'greeting'] as const;
export type Scene = (typeof SCENES)[number];

export const SCENE_LABELS: Record<Scene, string> = {
  general: '日常沟通',
  hospital: '医院',
  campus: '校园',
  greeting: '问候',
};

/** 识别模式。manual 用于手动输入 Gloss，必须与真实识别区分开 */
export const RECOGNITION_MODES = ['static', 'dynamic', 'continuous', 'demo', 'manual'] as const;
export type RecognitionMode = (typeof RECOGNITION_MODES)[number];

/** 识别来源。demo 与 manual 必须在 UI 上显式标注，不得伪装为实时识别 */
export const RECOGNITION_SOURCES = [
  'browser_rules',
  'mediapipe_classifier',
  'qwen_multimodal',
  'lanta_cslr',
  'tfnet_cslr',
  'demo',
  'manual',
] as const;
export type RecognitionSource = (typeof RECOGNITION_SOURCES)[number];

export const SOURCE_LABELS: Record<RecognitionSource, string> = {
  browser_rules: '手形规则 · 映射未核验',
  mediapipe_classifier: '模板匹配 · 自采样本',
  qwen_multimodal: '多帧理解 · Qwen',
  lanta_cslr: '模型识别 · Lanta-CSLR',
  tfnet_cslr: '本地识别 · TFNet CE-CSL',
  demo: '演示样例（非实时）',
  manual: '手动输入',
};

export const RECOGNITION_STATUSES = ['success', 'uncertain', 'no_detection'] as const;
export type RecognitionStatus = (typeof RECOGNITION_STATUSES)[number];

/** 实体槽位。所有槽位由 Gloss / 上下文抽取，不允许 LLM 凭空生成 */
export const ENTITY_KEYS = ['department', 'symptom', 'time', 'place', 'person', 'course'] as const;
export type EntityKey = (typeof ENTITY_KEYS)[number];

export const ENTITY_LABELS: Record<EntityKey, string> = {
  department: '科室',
  symptom: '症状',
  time: '时间',
  place: '地点',
  person: '人物',
  course: '课程',
};

export type EntityValue = string | string[] | null;
export type Entities = Partial<Record<EntityKey, EntityValue>>;

/* ------------------------------------------------------------------ *
 * 识别结果
 * ------------------------------------------------------------------ */

export const glossTokenSchema = z.object({
  gloss: z.string().min(1),
  confidence: z.number().min(0).max(1).optional(),
  startMs: z.number().int().nonnegative().optional(),
  endMs: z.number().int().nonnegative().optional(),
});
export type GlossToken = z.infer<typeof glossTokenSchema>;

export const recognitionResultSchema = z.object({
  sessionId: z.string().min(1),
  recognitionMode: z.enum(RECOGNITION_MODES),
  source: z.enum(RECOGNITION_SOURCES),
  status: z.enum(RECOGNITION_STATUSES),
  glossSequence: z.array(glossTokenSchema).max(16),
  /** 识别层自己也拿不准时的备选词（SCOPE 思路：把不确定性传给下游，而不是硬选一个） */
  alternatives: z.array(glossTokenSchema).max(4).optional(),
  timestamp: z.number().int().nonnegative(),
  modelMeta: z
    .object({
      modelId: z.string(),
      modelVersion: z.string().optional(),
      frames: z.number().int().nonnegative().optional(),
    })
    .optional(),
});
export type RecognitionResult = z.infer<typeof recognitionResultSchema>;

/* ------------------------------------------------------------------ *
 * 证据与候选
 * ------------------------------------------------------------------ */

export interface EvidenceRef {
  kind: 'kb' | 'context' | 'memory';
  id: string;
  title: string;
  verified: boolean;
}

export interface Candidate {
  meaning: string;
  score: number;
  evidenceIds: string[];
}

export interface Degradation {
  llm: 'ok' | 'mock' | 'timeout' | 'invalid_output' | 'not_used';
  note?: string;
}

export interface KnowledgeHit {
  id: string;
  scene: Scene;
  topic: string;
  title: string;
  body: string;
  tags: string[];
  source: string;
  verified: boolean;
  score: number;
}

/* ------------------------------------------------------------------ *
 * 正向：手语 → 普通话
 * ------------------------------------------------------------------ */

export const signToTextRequestSchema = z.object({
  sessionId: z.string().min(1),
  visionGroup: z.string().uuid().optional(),
  recognition: recognitionResultSchema,
});
export type SignToTextRequest = z.infer<typeof signToTextRequestSchema>;

export type SignToTextStatus = 'success' | 'needs_confirmation' | 'unsupported';

export interface SignToTextResponse {
  execution?: TurnExecution;
  /** 保留识别输入词序，含未收录词及明确的空检测。 */
  inputGlosses?: string[];
  status: SignToTextStatus;
  translation: string | null;
  scene: Scene;
  intent: string | null;
  candidates: Candidate[];
  needsConfirmation: boolean;
  confirmationQuestion?: string;
  /** 本轮实际使用的上下文来源，可核对 */
  contextUsed: string[];
  evidence: EvidenceRef[];
  /** 系统可观察到的降级情况，不隐藏 */
  degradation: Degradation;
  /** 识别层问题以业务码透出（NO_HAND_DETECTED / UNKNOWN_GLOSS 等） */
  errorCode?: string;
  notice?: string;
  traceId: string;
}

/* ------------------------------------------------------------------ *
 * 反向：普通话 → 手语素材
 * ------------------------------------------------------------------ */

export const textToSignRequestSchema = z.object({
  sessionId: z.string().min(1),
  text: z.string().min(1).max(200),
});
export type TextToSignRequest = z.infer<typeof textToSignRequestSchema>;

export interface SignPlanAction {
  concept: string;
  signAssetId: string | null;
  sequence: number;
  verified: boolean;
  mediaType?: 'video' | 'gif' | 'placeholder';
  path?: string;
}

export interface SignPlan {
  intent: string;
  participants: string[];
  time?: string;
  actions: SignPlanAction[];
  expressionMetadata?: {
    facialExpression?: string;
    bodyPosture?: string;
  };
  /** 全部动作均通过核验素材时才是 true */
  verified: boolean;
  /** 有语义但素材库没有对应条目的概念 */
  unsupportedConcepts: string[];
  status: 'complete' | 'partial' | 'unsupported';
}

export interface TextToSignResponse {
  execution?: TurnExecution;
  semanticIntent: string;
  signPlan: SignPlan;
  /** 来自日常手语词库的顺序匹配结果，图片可由 sign-dictionary 接口本地读取。 */
  dictionaryActions?: SignDictionaryAction[];
  dictionaryUnmatched?: string[];
  degradation: Degradation;
  /** 被模型提出来但不在允许概念表里的词，用于观察幻觉 */
  rejectedConcepts: string[];
  errorCode?: string;
  notice?: string;
  traceId: string;
}

export interface SignDictionaryStep {
  gloss: string;
  dictionaryLabel: string;
  actionDescription: string;
  imagePath: string | null;
}

export interface SignDictionaryAction {
  gloss: string;
  sequence: number;
  matchedText: string;
  dictionaryLabel: string;
  actionDescription: string;
  actionPhases: string[];
  imagePath: string | null;
  composedFrom: SignDictionaryStep[] | null;
  matchType: string | null;
  signerVerified: boolean;
  reviewNote: string | null;
  normalizationNote?: string;
  confidence?: number;
}

export const SIGN_VISION_MODEL = 'qwen3.8-omni-flash' as const;

export const signRecognitionRequestSchema = z.object({
  sessionId: z.string().min(1),
  modelId: z.literal(SIGN_VISION_MODEL).optional(),
  visionGroup: z.string().uuid().optional(),
  stage: z.enum(['vision_preview', 'vision_final', 'vision_practice']).optional(),
  frames: z
    .array(
      z
        .string()
        .max(350_000)
        .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/),
    )
    .min(3)
    .max(24),
});
export type SignRecognitionRequest = z.infer<typeof signRecognitionRequestSchema>;

export interface SignRecognitionWord {
  gloss: string;
  confidence: number;
  dictionaryAction: SignDictionaryAction;
  alternatives: Array<{
    gloss: string;
    confidence: number;
    dictionaryAction: SignDictionaryAction;
  }>;
}

export interface SignRecognitionResponse {
  call?: ModelCall;
  requestedModelId?: string;
  /** 本次模型回复解析失败，进行中的预览可继续采样。 */
  outputIssue?: 'invalid_response' | 'empty_content' | 'truncated' | 'invalid_json' | 'invalid_sequence';
  /** 最终识别没有形成译文时仍保存已提交的这轮识别。 */
  incompleteTurn?: SignToTextResponse;
  status: 'success' | 'uncertain' | 'unavailable';
  modelId: string;
  recognizedSequence: SignRecognitionWord[];
  unmatchedGlosses: string[];
  notice?: string;
}

/* ------------------------------------------------------------------ *
 * 会话
 * ------------------------------------------------------------------ */

export interface SessionContextState {
  sessionId: string;
  scene: Scene;
  topic: string | null;
  intent: string | null;
  entities: Entities;
  updatedAt: string;
}

export interface ConversationTurn {
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: string;
  traceId?: string | null;
}

export interface SessionSnapshot {
  usage?: TokenUsageSummary;
  sessionId: string;
  scene: Scene;
  context: SessionContextState;
  recent: ConversationTurn[];
  stats: {
    glosses: number;
    assets: number;
    verifiedAssets: number;
    knowledge: number;
  };
}

export interface CreateSessionResponse {
  sessionId: string;
  scene: Scene;
}

export interface SessionHistoryItem {
  sessionId: string;
  title: string;
  updatedAt: string;
}

export type SavedTranslation =
  | { kind: 'text2sign'; result: TextToSignResponse }
  | { kind: 'sign2text'; result: SignToTextResponse; pending: boolean; source?: RecognitionResult['source'] }
  | { kind: 'confirm'; text: string; execution?: TurnExecution };

export interface SessionTranscript {
  snapshot: SessionSnapshot;
  turns: ConversationTurn[];
  translations: Record<string, SavedTranslation>;
}

export interface ResetSessionResponse {
  sessionId: string;
  scene: Scene;
  cleared: { conversations: number; translations: number; recognitions: number };
}

/* ------------------------------------------------------------------ *
 * 对话（确认回答 / 普通文本）
 * ------------------------------------------------------------------ */

export const conversationMessageSchema = z.object({
  sessionId: z.string().min(1),
  text: z.string().min(1).max(500),
  /** 指向上一轮 traceId，用于把确认答案关联回候选集 */
  replyTo: z.string().optional(),
});
export type ConversationMessageRequest = z.infer<typeof conversationMessageSchema>;

export interface ConversationMessageResponse {
  execution?: TurnExecution;
  status: 'success' | 'needs_confirmation';
  translation: string | null;
  contextUpdated: string[];
  needsConfirmation: boolean;
  confirmationQuestion?: string;
  traceId: string;
}

/* ------------------------------------------------------------------ *
 * 演示样例
 * ------------------------------------------------------------------ */

export interface DemoScript {
  id: string;
  act: 1 | 2 | 3;
  title: string;
  description: string;
  scene: Scene;
  /** act 1/2 使用识别输入，act 3 使用文本输入 */
  kind: 'sign' | 'text';
  recognition?: Omit<RecognitionResult, 'sessionId'>;
  text?: string;
  expect: string;
}

/* ------------------------------------------------------------------ *
 * 素材
 * ------------------------------------------------------------------ */

export interface SignAsset {
  id: string;
  gloss: string;
  mediaType: 'video' | 'gif' | 'placeholder';
  path: string;
  source: string;
  verified: boolean;
  reviewer?: string | null;
  license?: string;
}

/* ------------------------------------------------------------------ *
 * 统一错误体
 * ------------------------------------------------------------------ */

export interface ApiError {
  code: string;
  message: string;
  traceId: string;
  details?: unknown;
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  uptimeMs: number;
  db: { ok: boolean; path: string; glosses: number; assets: number; knowledge: number };
  llm: { provider: string; model: string; configured: boolean };
  agent: { mode: string; workflow: string };
}

/* ------------------------------------------------------------------ *
 * 样本采集与模板
 * ------------------------------------------------------------------ */

export const saveRecordingsSchema = z.object({
  signerId: z.string().min(1).max(64),
  frameCount: z.number().int().min(8).max(48).default(16),
  words: z
    .array(
      z.object({
        gloss: z.string().min(1),
        sequences: z.array(z.array(z.array(z.number()))).min(1),
      }),
    )
    .min(1),
});
export type SaveRecordingsRequest = z.infer<typeof saveRecordingsSchema>;

export interface SaveRecordingsResponse {
  saved: boolean;
  file: string;
  words: number;
  sequences: number;
  threshold: number;
  templatesUrl: string;
}

export interface TemplateStatus {
  exists: boolean;
  updatedAt: string | null;
  threshold: number;
  totalSequences: number;
  words: Array<{ gloss: string; count: number; signers: string[] }>;
}
