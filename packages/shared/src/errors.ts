export const ERROR_CODES = [
  'NO_HAND_DETECTED',
  'LOW_RECOGNITION_CONFIDENCE',
  'UNKNOWN_GLOSS',
  'MODEL_UNAVAILABLE',
  'SIGN_ASSET_NOT_FOUND',
  'NEEDS_USER_CONFIRMATION',
  'LLM_TIMEOUT',
  'SESSION_NOT_FOUND',
  'VALIDATION_ERROR',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export const ERROR_HTTP: Record<ErrorCode, number> = {
  NO_HAND_DETECTED: 200,
  LOW_RECOGNITION_CONFIDENCE: 200,
  UNKNOWN_GLOSS: 200,
  MODEL_UNAVAILABLE: 503,
  SIGN_ASSET_NOT_FOUND: 200,
  NEEDS_USER_CONFIRMATION: 200,
  LLM_TIMEOUT: 200,
  SESSION_NOT_FOUND: 404,
  VALIDATION_ERROR: 400,
  INTERNAL_ERROR: 500,
};

export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  NO_HAND_DETECTED: '画面中没有检测到手，请把手放到摄像头前再试一次。',
  LOW_RECOGNITION_CONFIDENCE: '这次识别的把握不大，请确认一下是不是这个意思。',
  UNKNOWN_GLOSS: '这个词还不在当前词表里，可以换一种说法或手动输入。',
  MODEL_UNAVAILABLE: '识别模型暂时不可用，可以切换到演示样例继续体验。',
  SIGN_ASSET_NOT_FOUND: '素材库里还没有对应的手语动作，这里不会播放替代动作。',
  NEEDS_USER_CONFIRMATION: '这句话有几种可能的意思，需要确认一下。',
  LLM_TIMEOUT: '语言模型响应超时，已使用离线规则生成结果。',
  SESSION_NOT_FOUND: '会话不存在或已过期，已为你新建一个会话。',
  VALIDATION_ERROR: '请求参数不符合接口约定。',
  INTERNAL_ERROR: '服务出现未预期的错误。',
};

/** WebSocket 推送事件 */
export interface WsStageEvent {
  type: 'agent.stage';
  traceId: string;
  stage: string;
  message: string;
  at: number;
  detail?: { count?: number; ids?: string[] };
}

export interface WsErrorEvent {
  type: 'error';
  code: ErrorCode;
  message: string;
  traceId?: string;
}

export interface WsHelloEvent {
  type: 'hello';
  sessionId: string;
  serverTime: number;
}

export type WsEvent = WsStageEvent | WsErrorEvent | WsHelloEvent | { type: 'execution.updated'; traceId: string };
