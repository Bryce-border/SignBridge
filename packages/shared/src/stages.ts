/** 系统可观察的执行阶段 */
export const AGENT_STAGES = [
  'recognition_received',
  'context_loaded',
  'memory_retrieved',
  'knowledge_retrieved',
  'ambiguity_check',
  'awaiting_confirmation',
  'translation_generated',
  'context_updated',
  'dictionary_retrieved',
  'vision_recognized',
  'confirmation_resolved',
] as const;

export type AgentStage = (typeof AGENT_STAGES)[number];

export const STAGE_LABELS: Record<AgentStage, string> = {
  recognition_received: '已接收识别结果',
  context_loaded: '已读取会话上下文',
  memory_retrieved: '已检索近期对话',
  knowledge_retrieved: '已检索场景知识',
  ambiguity_check: '已完成歧义判断',
  awaiting_confirmation: '等待用户确认',
  translation_generated: '已生成译文',
  context_updated: '已更新会话上下文',
  dictionary_retrieved: '已检索日常手语词库',
  vision_recognized: '已对比连续画面与词库',
  confirmation_resolved: '已记录确认结果',
};

export const STAGE_ORDER: Record<AgentStage, number> = {
  recognition_received: 1,
  context_loaded: 2,
  memory_retrieved: 3,
  knowledge_retrieved: 4,
  ambiguity_check: 5,
  awaiting_confirmation: 6,
  translation_generated: 7,
  context_updated: 8,
  dictionary_retrieved: 4,
  vision_recognized: 1,
  confirmation_resolved: 8,
};
