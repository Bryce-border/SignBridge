import { onBeforeUnmount, onMounted } from 'vue';

export function useCameraShortcut(action: () => void) {
  function onKey(event: KeyboardEvent) {
    if (event.code !== 'KeyS' || !event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey ||
        event.repeat || event.isComposing || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    action();
  }
  onMounted(() => window.addEventListener('keydown', onKey));
  onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
}
