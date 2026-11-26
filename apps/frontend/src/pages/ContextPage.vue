<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ENTITY_KEYS, ENTITY_LABELS } from '@signbridge/shared';
import type { EntityKey } from '@signbridge/shared';
import { useSessionStore } from '@/stores/session';

const session = useSessionStore();
const loading = ref(false);

const context = computed(() => session.snapshot?.context ?? null);
const recent = computed(() => session.snapshot?.recent ?? []);
const stats = computed(() => session.snapshot?.stats ?? null);

const rows = computed(() => {
  const entities = context.value?.entities ?? {};
  return ENTITY_KEYS.map((key) => {
    const value = entities[key as EntityKey];
    const text = Array.isArray(value) ? value.join('、') : value;
    return { key, label: ENTITY_LABELS[key], value: text ?? null };
  });
});

async function refresh() {
  loading.value = true;
  try {
    await session.init();
    await session.refresh();
  } catch {
    // 会话 store 保留错误说明，用户可用本页刷新按钮重试。
  } finally {
    loading.value = false;
  }
}

onMounted(refresh);
</script>

<template>
  <div class="page">
    <header class="head">
      <div>
        <h2>会话上下文</h2>
        <p>这里的内容都是结构化状态和检索证据，不是模型的隐藏推理过程。</p>
      </div>
      <button class="btn" :disabled="loading" @click="refresh">
        {{ loading ? '刷新中…' : '刷新' }}
      </button>
    </header>

    <p v-if="session.error" class="hint" role="alert">{{ session.error }}</p>
    <div class="grid">
      <section class="panel">
        <div class="panel-head">
          <div class="panel-title">当前状态</div>
          <span class="badge">综合模式</span>
        </div>
        <div class="panel-body">
          <dl class="kv">
            <div class="row">
              <dt>会话</dt>
              <dd class="mono">{{ session.sessionId ?? '—' }}</dd>
            </div>
            <div class="row">
              <dt>主题 topic</dt>
              <dd>{{ context?.topic ?? '未确定' }}</dd>
            </div>
            <div class="row">
              <dt>意图 intent</dt>
              <dd>{{ context?.intent ?? '未确定' }}</dd>
            </div>
            <div class="row">
              <dt>更新时间</dt>
              <dd class="mono">{{ context?.updatedAt ?? '—' }}</dd>
            </div>
          </dl>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div class="panel-title">实体槽位</div>
          <span class="badge">{{ rows.filter((r) => r.value).length }} / {{ rows.length }}</span>
        </div>
        <div class="panel-body">
          <div class="slots">
            <div v-for="r in rows" :key="r.key" class="slot" :class="{ filled: r.value }">
              <span class="slot-label">{{ r.label }}</span>
              <span class="slot-value">{{ r.value ?? '未确定' }}</span>
            </div>
          </div>
          <p class="hint">
            槽位只由 Gloss 与上下文填充。模型如果输出了这里没有的实体，会被幻觉闸门拦下并转为确认。
          </p>
        </div>
      </section>

      <section class="panel wide">
        <div class="panel-head">
          <div class="panel-title">最近对话</div>
          <span class="badge">最多 10 轮</span>
        </div>
        <div class="panel-body">
          <div v-if="recent.length === 0" class="empty">还没有对话记录。</div>
          <ul v-else class="turns">
            <li v-for="(t, i) in recent" :key="i" class="turn">
              <span class="role" :class="t.role">{{ t.role }}</span>
              <span class="content">{{ t.content }}</span>
            </li>
          </ul>
        </div>
      </section>

      <section class="panel wide">
        <div class="panel-head">
          <div class="panel-title">知识库规模</div>
        </div>
        <div class="panel-body">
          <div class="stats">
            <div class="stat">
              <span class="num">{{ stats?.glosses ?? 0 }}</span>
              <span class="lbl">Gloss 词条</span>
            </div>
            <div class="stat">
              <span class="num">{{ stats?.knowledge ?? 0 }}</span>
              <span class="lbl">知识依据</span>
            </div>
            <div class="stat">
              <span class="num">{{ stats?.assets ?? 0 }}</span>
              <span class="lbl">素材条目</span>
            </div>
            <div class="stat warn">
              <span class="num">
                {{ stats?.verifiedAssets ?? 0 }}<i>/ {{ stats?.assets ?? 0 }}</i>
              </span>
              <span class="lbl">已核验素材</span>
            </div>
          </div>
          <p class="hint">
            上面的素材统计来自旧素材库。沟通页使用日常手语词库的动作说明和线描图，可以在「手语词库」查看每个词的来源和复核情况。
          </p>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.page {
  padding: 16px 18px 30px;
  height: 100%;
  overflow: auto;
}

.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}

.head h2 {
  margin: 0;
  font-size: clamp(24px, 3vw, 36px);
  font-weight: 650;
  letter-spacing: -0.01em;
}

.head p {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--muted);
}

.grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.wide {
  grid-column: span 2;
}

.kv {
  margin: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 18px;
}

.row {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  font-size: 13.5px;
}

.row dt {
  font-size: 11px;
  letter-spacing: 0.04em;
  color: var(--muted);
  white-space: nowrap;
}

.row dd {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.slots {
  display: grid;
  /* 6 个实体键正好 3×2；窄屏降到 2 列，不会出现最后一行只剩一个 */
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.slot {
  padding: 9px 11px;
  border: 1px dashed var(--line-strong);
  background: rgb(var(--ink-rgb) / 0.028);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.slot.filled {
  border-style: solid;
  border-color: var(--ink);
  background: var(--accent-soft);
}

.slot-label {
  font-size: 11px;
  color: var(--muted);
}

.slot-value {
  font-size: 14px;
  font-weight: 500;
}

.slot:not(.filled) .slot-value {
  color: var(--muted);
  font-weight: 400;
}

.empty {
  padding: 18px 0;
  text-align: center;
  font-size: 12.5px;
  color: var(--muted);
}

.turns {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.turn {
  display: flex;
  gap: 10px;
  font-size: 13px;
  line-height: 1.6;
}

.role {
  flex: 0 0 66px;
  color: var(--muted);
  font-family: var(--mono);
  font-size: 11px;
  padding-top: 2px;
}

.role.assistant {
  color: var(--ink);
  font-weight: 600;
}

.content {
  min-width: 0;
  word-break: break-word;
}

.stats {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
}

.stat {
  padding: 16px 16px 14px;
  border-radius: var(--r-md);
  border: 1px solid var(--line);
  background: var(--panel);
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.stat.warn {
  border-color: rgb(var(--warn-rgb) / 0.32);
}

.stat.warn .num {
  color: var(--warn);
}

.stat.warn .num i {
  font-size: 14px;
  font-style: normal;
  font-weight: 500;
  opacity: 0.7;
}

.num {
  font-family: var(--mono);
  font-size: 30px;
  font-weight: 600;
  letter-spacing: -0.03em;
  color: var(--ink);
  line-height: 1.1;
}

.lbl {
  font-size: var(--fs-xs);
  letter-spacing: 0.04em;
  color: var(--muted);
}

.hint {
  margin: 12px 0 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--muted);
}

@container page-area (max-width: 850px) {
  .grid {
    grid-template-columns: 1fr;
  }
  .slots {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .wide {
    grid-column: span 1;
  }
  .stats {
    grid-template-columns: repeat(2, 1fr);
  }
}
@container page-area (max-width: 480px) {
  .head p, .panel-body .hint { display: none; }
  .head { align-items: center; }
}
</style>
