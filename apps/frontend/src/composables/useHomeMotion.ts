import { onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue';
import { useRouter } from 'vue-router';

/** The landing route owns its animation frames, observers and navigation transition. */
export function useHomeMotion(root: Ref<HTMLElement | null>) {
  const router = useRouter();
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  const staticPage = new URLSearchParams(location.search).has('static');
  const animated = ref(!staticPage && !preference.matches);
  const bootCount = ref(0);
  const loaded = ref(!animated.value);
  const showLoader = ref(animated.value);
  const leaving = ref(false);
  const progress = ref(0);
  const solid = ref(false);
  const frames = new Set<number>();
  const observers: IntersectionObserver[] = [];
  let finishTimer = 0;
  let removeTimer = 0;
  let leaveTimer = 0;
  let scrollFrame = 0;
  let disposed = false;

  function tween(duration: number, update: (fraction: number) => void, done?: () => void) {
    const start = performance.now();
    let frame = requestAnimationFrame(tick);
    frames.add(frame);
    function tick(now: number) {
      frames.delete(frame);
      const progress = Math.min(1, Math.max(0, (now - start) / duration));
      update(1 - (1 - progress) ** 3);
      if (progress === 1) done?.();
      else {
        frame = requestAnimationFrame(tick);
        frames.add(frame);
      }
    }
  }

  function onceVisible(selector: string, threshold: number, enter: (item: HTMLElement) => void, bottom = '0px') {
    const items = root.value?.querySelectorAll<HTMLElement>(selector);
    if (!items?.length) return;
    if (!('IntersectionObserver' in window)) { items.forEach(enter); return; }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        enter(entry.target as HTMLElement);
      }
    }, { threshold, rootMargin: '0px 0px ' + bottom + ' 0px' });
    observers.push(observer);
    items.forEach(item => observer.observe(item));
  }

  function updateScroll() {
    scrollFrame = 0;
    const max = document.documentElement.scrollHeight - innerHeight;
    progress.value = max > 0 ? Math.max(0, Math.min(1, scrollY / max)) : 0;
    solid.value = scrollY > 36;
    root.value?.style.setProperty('--ghost-offset', (animated.value ? scrollY * .18 : 0) + 'px');
  }
  function queueScroll() { if (!scrollFrame) scrollFrame = requestAnimationFrame(updateScroll); }
  function setPreference() { animated.value = !staticPage && !preference.matches; }
  function stopEffects() {
    frames.forEach(cancelAnimationFrame);
    frames.clear();
    observers.splice(0).forEach(observer => observer.disconnect());
    clearTimeout(finishTimer);
    clearTimeout(removeTimer);
  }
  function completeIntro() {
    loaded.value = true;
    removeTimer = window.setTimeout(() => { showLoader.value = false; }, 950);
  }
  function startEffects() {
    stopEffects();
    if (!animated.value) {
      loaded.value = true;
      showLoader.value = false;
      root.value?.querySelectorAll<HTMLElement>('[data-count]').forEach(el => { el.textContent = el.dataset.count!; });
    } else {
      if (!loaded.value) tween(880, fraction => { bootCount.value = Math.round(100 * fraction); }, () => {
        finishTimer = window.setTimeout(completeIntro, 120);
      });
      onceVisible('[data-reveal]', .14, el => el.classList.add('in-view'), '-6%');
      onceVisible('.pipeline', .3, el => el.classList.add('in-view'));
      onceVisible('[data-count]', .5, el => {
        const value = Number(el.dataset.count);
        if (value > 0) tween(1250, fraction => { el.textContent = String(Math.round(fraction * value)); });
      });
    }
    updateScroll();
  }

  function enterApp(event: MouseEvent) {
    if (!animated.value || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    if (leaving.value) return;
    const button = event.currentTarget as HTMLElement;
    const box = button.getBoundingClientRect();
    button.style.setProperty('--ripple-x', (event.detail ? event.clientX - box.left : box.width / 2) + 'px');
    button.style.setProperty('--ripple-y', (event.detail ? event.clientY - box.top : box.height / 2) + 'px');
    button.classList.add('rippling');
    leaving.value = true;
    leaveTimer = window.setTimeout(async () => {
      try { await router.push('/app'); }
      finally {
        if (!disposed) { leaving.value = false; button.classList.remove('rippling'); }
      }
    }, 520);
  }

  onMounted(() => {
    startEffects();
    preference.addEventListener('change', setPreference);
    window.addEventListener('scroll', queueScroll, { passive: true });
    window.addEventListener('resize', queueScroll);
  });
  watch(animated, startEffects, { flush: 'post' });
  onBeforeUnmount(() => {
    disposed = true;
    stopEffects();
    clearTimeout(leaveTimer);
    cancelAnimationFrame(scrollFrame);
    preference.removeEventListener('change', setPreference);
    window.removeEventListener('scroll', queueScroll);
    window.removeEventListener('resize', queueScroll);
  });
  return { animated, loaded, showLoader, bootCount, leaving, progress, solid, enterApp };
}
