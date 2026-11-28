import type {
  Degradation,
  Entities,
  EntityKey,
  GlossToken,
  KnowledgeHit,
  Scene,
  SessionContextState,
  ConversationTurn,
  ModelCall,
} from '@signbridge/shared';
import type { AssetRecord, DataBundle, GlossRecord, KnowledgeRecord } from './data/loadData';
import type { SqliteDb } from './db/types';
import { indexDictionaryTerms } from './translation/dictionaryPlanner';

export interface StageEventPayload {
  sessionId: string;
  traceId: string;
  stage: string;
  message: string;
  at: number;
  detail?: { count?: number; ids?: string[] };
}

export type StageEmitter = (event: StageEventPayload) => void;

/** 传给 LLM 的完整证据包。模型只能在这个范围内表达。 */
export interface ReasoningRequest {
  task: 'sign2text' | 'text2sign';
  scene: Scene;
  glosses: GlossToken[];
  text?: string;
  context: SessionContextState;
  recent: ConversationTurn[];
  knowledge: KnowledgeHit[];
  glossDict: Array<{ gloss: string; meaning: string; scenes: Scene[] }>;
  assetVocabulary: Array<{ concept: string; assetId: string; verified: boolean }>;
  dictionaryVocabulary?: Array<{
    concept: string;
    aliases: string[];
    actionDescription: string;
  }>;
}

export interface LlmCandidateDraft {
  meaning: string;
  evidenceIds: string[];
}

export interface LlmReasoning {
  candidates: LlmCandidateDraft[];
  intent: string | null;
  entities: Entities;
  missingSlots: EntityKey[];
  reply: string | null;
  concepts?: string[];
  degradation: Degradation;
}

export interface LlmClient {
  reason(req: ReasoningRequest, observe?: (call: ModelCall) => void): Promise<LlmReasoning>;
  info(): { provider: string; model: string; configured: boolean };
}

export interface AgentDeps {
  db: SqliteDb;
  data: DataBundle;
  llm: LlmClient;
  emit?: StageEmitter;
}

export interface AgentDataLookups {
  glossByWord: Map<string, GlossRecord>;
  dictionaryTerms: ReturnType<typeof indexDictionaryTerms>;
  assetById: Map<string, AssetRecord>;
  assetByGloss: Map<string, AssetRecord>;
  knowledgeById: Map<string, KnowledgeRecord>;
}

export function buildLookups(data: DataBundle): AgentDataLookups {
  const glossByWord = new Map<string, GlossRecord>();
  for (const g of data.glosses) glossByWord.set(g.gloss, g);

  const assetById = new Map<string, AssetRecord>();
  const assetByGloss = new Map<string, AssetRecord>();
  for (const a of data.assets) {
    assetById.set(a.id, a);
    if (!assetByGloss.has(a.gloss)) assetByGloss.set(a.gloss, a);
  }

  const knowledgeById = new Map<string, KnowledgeRecord>();
  for (const k of data.knowledge) knowledgeById.set(k.id, k);

  return { glossByWord, dictionaryTerms: indexDictionaryTerms(data.signDictionary), assetById, assetByGloss, knowledgeById };
}
