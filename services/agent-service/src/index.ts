export { createAgent } from './pipeline';
export type { Agent } from './pipeline';
export type { AgentDeps, LlmClient, LlmReasoning, ReasoningRequest, StageEmitter } from './types';

export { openDatabase, getDatabase, setDatabase } from './db/index';
export type { SqliteDb, SqliteStatement } from './db/types';
export { migrate, integrityCheck, SCHEMA_VERSION } from './db/schema';
export { seedDatabase } from './db/seed';
export { loadData } from './data/loadData';
export { createDictionaryAction, indexDictionaryTerms } from './translation/dictionaryPlanner';
export type {
  DataBundle,
  GlossRecord,
  AssetRecord,
  KnowledgeRecord,
  SignDictionaryRecord,
  SignDictionarySource,
} from './data/loadData';

export { createLlmClient, llmConfigFromEnv } from './llm/client';
export type { LlmConfig } from './llm/client';
export { createMockProvider } from './llm/providers/mock';

export { AgentError } from './errors';
export {
  createSession,
  deleteSession,
  getSession,
  recordRecognition,
  persistTranslation,
  resetSession,
} from './repository';
export { readContext, applyContextDelta, ensureContext, switchScene, resetContext } from './context/contextManager';
export { appendTurn, recentTurns, countTurns, retrieveMemories, saveMemory } from './memory/memoryStore';
export { retrieveKnowledge } from './rag/retriever';
export { linkVisionTurn, recordExecution, turnExecution, sessionUsage } from './execution';
