import { ref } from 'vue';

export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'sb-theme';
const theme = ref<Theme>('light');

function syncMeta(next: Theme) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', next === 'dark' ? '#0f1113' : '#f3f0e9');
}

export function applyTheme(next: Theme) {
  theme.value = next;
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* 隐私模式下写不进去，忽略 */
  }
  syncMeta(next);
}

export function initTheme() {
  const saved = (() => {
    try {
      return localStorage.getItem(STORAGE_KEY) as Theme | null;
    } catch {
      return null;
    }
  })();
  const prefersDark =
    typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(saved ?? (prefersDark ? 'dark' : 'light'));
}

export function useTheme() {
  return {
    theme,
    toggle: () => applyTheme(theme.value === 'dark' ? 'light' : 'dark'),
  };
}
