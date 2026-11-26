import type { TokenUsageSummary } from '@signbridge/shared';

export function durationLabel(ms: number): string {
  return ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(1) + ' s';
}

export function tokenLabel(usage?: TokenUsageSummary): string {
  if (!usage) return 'Token 未统计';
  const remote = usage.reportedCalls + usage.unreportedCalls;
  if (!remote) return usage.localCalls && !usage.legacyTurns ? '0 token · 本地处理' : 'Token 未统计';
  if (usage.missingTotalCalls >= remote) {
    return 'Token 总数未上报';
  }
  const partial = usage.missingTotalCalls > 0 || usage.legacyTurns > 0;
  return (partial ? '已知 ' : '') + usage.totalTokens.toLocaleString() + ' token' + (partial ? ' · 部分未统计' : '');
}
