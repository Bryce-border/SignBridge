import type { SignPlan, SignPlanAction } from '@signbridge/shared';
import type { AssetRecord } from '../data/loadData';

export interface PlanValidation {
  plan: SignPlan;
  /** 模型提出但不在封闭词表里的概念（幻觉信号，同时也会告知用户"不支持"） */
  rejected: string[];
}

/**
 * SignPlan 校验器。
 * 模型只能提概念名，signAssetId 由服务端查表填充 —— 结构上就不可能编造素材 id。
 *
 * 可播放条件：placeholder 允许播放（UI 强制标注未核验）；video/gif 必须 verified。
 */
export function validatePlan(
  intent: string,
  concepts: string[],
  assetByGloss: Map<string, AssetRecord>,
  knownGlosses: Set<string>,
  participants: string[] = ['signer', 'staff'],
): PlanValidation {
  const actions: SignPlanAction[] = [];
  const unsupported: string[] = [];
  const rejected: string[] = [];

  const seen = new Set<string>();
  for (const concept of concepts) {
    const name = concept.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);

    if (!knownGlosses.has(name)) {
      // 词表里没有：既不能表达，也说明模型越界了，两件事都要记录
      rejected.push(name);
      unsupported.push(name);
      continue;
    }

    const asset = assetByGloss.get(name);
    if (!asset) {
      unsupported.push(name);
      continue;
    }

    const playable = asset.verified || asset.mediaType === 'placeholder';
    if (!playable) {
      unsupported.push(name);
      continue;
    }

    actions.push({
      concept: name,
      signAssetId: asset.id,
      sequence: actions.length + 1,
      verified: asset.verified,
      mediaType: asset.mediaType,
      path: asset.path,
    });
  }

  const status: SignPlan['status'] =
    actions.length === 0 ? 'unsupported' : unsupported.length > 0 ? 'partial' : 'complete';

  return {
    plan: {
      intent,
      participants,
      actions,
      verified: actions.length > 0 && actions.every((a) => a.verified),
      unsupportedConcepts: unsupported,
      status,
    },
    rejected,
  };
}
