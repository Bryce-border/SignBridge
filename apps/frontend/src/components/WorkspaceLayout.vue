<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useSessionStore } from '@/stores/session';
import PanelDivider from '@/components/PanelDivider.vue';
import SessionHistory from '@/components/SessionHistory.vue';

const links = [
  { to: '/app', label: '双向沟通' }, { to: '/context', label: '上下文' },
  { to: '/dictionary', label: '手语词库' }, { to: '/learn', label: '一起学手语' },
];
const session = useSessionStore();
const router = useRouter();
const route = useRoute();
const activeLabel = computed(() => links.find(link => link.to === route.path)?.label ?? '双向沟通');
const small = window.matchMedia('(max-width: 900px)');
const narrow = ref(small.matches);
const collapsed = ref(false);
const drawer = ref<HTMLDialogElement | null>(null);
const drawerOpen = ref(false);
const navigation = ref<HTMLDetailsElement | null>(null);
const historyWidth = ref(282);

function closeNavigation() {
  if (navigation.value) navigation.value.open = false;
}

function syncViewport() {
  drawer.value?.close();
  closeNavigation();
  drawerOpen.value = false;
  narrow.value = small.matches;
}

function toggleHistory() {
  if (!narrow.value) { collapsed.value = !collapsed.value; return; }
  if (drawer.value?.open) drawer.value.close();
  else { drawer.value?.showModal(); drawerOpen.value = !!drawer.value?.open; }
}

function returnToConversation() {
  drawer.value?.close();
  void router.push('/app');
}

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape' && navigation.value?.open) {
    navigation.value.open = false;
    navigation.value.querySelector('summary')?.focus();
  }
  if (event.key !== '[' || event.altKey || event.ctrlKey || event.metaKey || event.repeat ||
      (event.target instanceof HTMLElement && event.target.closest('input,textarea,select,[contenteditable="true"]'))) return;
  event.preventDefault();
  toggleHistory();
}

function closeOutside(event: PointerEvent) {
  if (navigation.value?.open && event.target instanceof Node && !navigation.value.contains(event.target)) navigation.value.open = false;
}

onMounted(() => {
  small.addEventListener('change', syncViewport);
  document.addEventListener('keydown', onKey);
  document.addEventListener('pointerdown', closeOutside);
  void session.init().catch(() => {});
});
onBeforeUnmount(() => {
  small.removeEventListener('change', syncViewport);
  document.removeEventListener('keydown', onKey);
  document.removeEventListener('pointerdown', closeOutside);
});
</script>

<template>
  <div class="shell">
    <a class="skip-link" href="#workspace-main">跳到当前页面</a>
    <header class="app-top">
      <button class="menu-btn" type="button" aria-label="打开会话历史" aria-controls="session-history"
        :aria-expanded="drawerOpen" @click="toggleHistory">
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" stroke-width="1.7"/></svg>
      </button>
      <RouterLink class="brand" to="/" aria-label="灵语桥首页">
        <span class="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-linecap="round">
            <path d="M3 21.5c4.4-9.2 21.6-9.2 26 0M3 21.5V27M29 21.5V27" stroke-width="2"/>
            <path d="M10 21.8v-3.6M16 21.8v-5.4M22 21.8v-3.6" stroke-width="1.4" opacity=".55"/>
          </svg>
        </span>
        <span class="brand-word">灵语桥<small>SignBridge</small></span>
      </RouterLink>
      <div class="crumb"><span>体验页</span><b>/ {{ activeLabel }}</b></div>
      <div class="app-top-right">
        <nav class="wide-nav" aria-label="主导航">
          <RouterLink v-for="link in links" :key="link.to" :to="link.to">{{ link.label }}</RouterLink>
        </nav>
        <details ref="navigation" class="compact-nav">
          <summary>导航</summary>
          <nav aria-label="页面导航">
            <RouterLink v-for="link in links" :key="link.to" :to="link.to" @click="closeNavigation">{{ link.label }}</RouterLink>
          </nav>
        </details>
        <RouterLink class="back-link" to="/" aria-label="返回首页"><span aria-hidden="true">←</span><span>返回首页</span></RouterLink>
      </div>
    </header>
    <div class="workspace" :class="{ 'with-history': !narrow, collapsed: !narrow && collapsed }"
      :style="{ '--history-width': historyWidth + 'px' }">
      <template v-if="!narrow">
        <aside id="session-history" class="side history-panel" aria-label="会话历史">
          <SessionHistory :collapsed="collapsed" @toggle="toggleHistory" @select="returnToConversation" />
        </aside>
        <PanelDivider v-show="!collapsed" v-model="historyWidth" orientation="vertical" :min="180" :max="420"
          :default-size="282" label="调整会话历史宽度" controls="session-history" storage-key="signbridge:history-width:v1" />
      </template>
      <main id="workspace-main" tabindex="-1"><RouterView /></main>
    </div>
    <dialog v-if="narrow" ref="drawer" id="session-history" class="history-drawer" aria-label="会话历史"
      @close="drawerOpen = false" @click="($event.target === drawer) && drawer?.close()">
      <SessionHistory drawer @toggle="drawer?.close()" @select="returnToConversation" />
    </dialog>
  </div>
</template>

<style scoped>
.shell { height: 100dvh; overflow: hidden; display: grid; grid-template-rows: auto minmax(0, 1fr); }
.app-top, .app-top-right, .crumb, .back-link { display: flex; align-items: center; }
.app-top { position: relative; z-index: 70; gap: 16px; height: 62px; padding-inline: 18px; background: var(--bg); border-bottom: 3px solid var(--line); }
.app-top-right { margin-left: auto; gap: 12px; }
.app-top .brand { gap: 8px; }
.app-top .brand-mark { width: 24px; height: 24px; }
.app-top .brand-word { font-size: 15px; }
.crumb { padding-left: 16px; gap: 8px; border-left: 1px solid var(--line); color: var(--muted); font: 10px var(--font-mono); letter-spacing: .14em; }
.crumb b { color: var(--ink); }
.back-link, .menu-btn { min-height: 40px; border: 2px solid var(--line); }
.back-link { gap: 7px; padding-inline: 14px; font-size: 13px; }
.back-link:hover, .menu-btn:hover { background: var(--ink); color: var(--bg); }
.menu-btn { display: none; width: 40px; place-items: center; }
.menu-btn svg { width: 20px; }
.history-panel { min-height: 0; border-right: 3px solid var(--line); background: var(--bg-elev); }
.workspace { min-height: 0; display: grid; grid-template-columns: minmax(0,1fr); grid-template-rows: minmax(0,1fr); }
.with-history { grid-template-columns: clamp(180px,var(--history-width),420px) 14px minmax(0,1fr); }
.with-history.collapsed { grid-template-columns: 74px minmax(0,1fr); }
#workspace-main { min-height: 0; min-width: 0; overflow: auto; container: page-area / inline-size; }
.wide-nav { display: flex; gap: 4px; align-items: center; }
.wide-nav a, .compact-nav summary, .compact-nav a { padding: 7px 10px; font-size: 13px; white-space: nowrap; font-weight: 600; }
.wide-nav a:hover, .compact-nav a:hover { background: var(--surface-2); }
.wide-nav .router-link-active, .compact-nav .router-link-active { background: var(--ink); color: var(--bg); }
.compact-nav { display: none; position: relative; }
.compact-nav summary { cursor: pointer; border: 2px solid var(--ink); }
.compact-nav nav { position: absolute; right: 0; top: 100%; min-width: 140px; display: grid; border: 2px solid var(--ink); background: var(--surface); box-shadow: var(--shadow-1); }
.history-drawer { position: fixed; inset: 0 auto 0 0; padding: 0; margin: 0; border: 0; border-right: 3px solid var(--ink); width: min(296px,90vw); height: 100%; max-height: 100%; max-width: 100%; background: var(--bg-elev); }
.history-drawer::backdrop { background: rgba(0,0,0,.42); }
@media(max-width: 680px) { .wide-nav { display: none; } .compact-nav { display: block; } }
@media(max-width: 900px) { .menu-btn { display: grid; } .crumb, .app-top .brand-word small { display: none; } }
@media(max-width: 560px) { .app-top { height: 56px; padding-inline: 12px; gap: 10px; } .back-link span:last-child { display: none; } }
@media(max-width: 370px) { .app-top-right { gap: 5px; } .app-top { gap: 8px; } }
</style>

