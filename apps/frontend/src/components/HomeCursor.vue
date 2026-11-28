<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue';

const dot = ref<HTMLElement | null>(null);
const ring = ref<HTMLElement | null>(null);
const fine = matchMedia('(pointer: fine)');
let surface: HTMLElement | null = null;
let magnet: HTMLElement | null = null;
let frame = 0;
let x = 0, y = 0, ringX = 0, ringY = 0;

function position(el: HTMLElement, left: number, top: number) {
  el.style.transform = 'translate3d(' + left + 'px,' + top + 'px,0)';
}
function follow() {
  frame = 0;
  ringX += (x - ringX) * .22;
  ringY += (y - ringY) * .22;
  if (Math.abs(x - ringX) + Math.abs(y - ringY) < .25) { ringX = x; ringY = y; }
  position(ring.value!, ringX, ringY);
  if (ringX !== x || ringY !== y) frame = requestAnimationFrame(follow);
}
function clearMagnet() { magnet?.style.removeProperty('transform'); magnet = null; }
function hide() {
  surface?.classList.remove('with-cursor');
  cancelAnimationFrame(frame);
  frame = 0;
  clearMagnet();
}
function track(event: PointerEvent) {
  if (!fine.matches || event.pointerType !== 'mouse' || !(event.target instanceof Element)) { hide(); return; }
  const first = !surface!.classList.contains('with-cursor');
  x = event.clientX;
  y = event.clientY;
  if (first) { ringX = x; ringY = y; }
  position(dot.value!, x, y);
  ring.value!.classList.toggle('hot', !!event.target.closest('a, button, .photo-row figure, .channel'));
  surface!.classList.add('with-cursor');
  if (!frame) follow();
  const target = event.target.closest<HTMLElement>('.home-button');
  if (target !== magnet) clearMagnet();
  if (target) {
    magnet = target;
    const box = target.getBoundingClientRect();
    position(target, ((x - box.left) / box.width - .5) * 10, ((y - box.top) / box.height - .5) * 8 - 2);
  }
}
function crossed(event: PointerEvent) {
  if (magnet && (!(event.relatedTarget instanceof Node) || !magnet.contains(event.relatedTarget))) clearMagnet();
}
onMounted(() => {
  surface = dot.value!.closest<HTMLElement>('.home');
  surface!.addEventListener('pointermove', track, { passive: true });
  surface!.addEventListener('pointerover', track, { passive: true });
  surface!.addEventListener('pointerout', crossed);
  surface!.addEventListener('pointerleave', hide);
  fine.addEventListener('change', hide);
  window.addEventListener('blur', hide);
});
onBeforeUnmount(() => {
  hide();
  surface?.removeEventListener('pointermove', track);
  surface?.removeEventListener('pointerover', track);
  surface?.removeEventListener('pointerout', crossed);
  surface?.removeEventListener('pointerleave', hide);
  fine.removeEventListener('change', hide);
  window.removeEventListener('blur', hide);
});
</script>

<template>
  <i ref="ring" class="home-cursor ring" aria-hidden="true"></i>
  <i ref="dot" class="home-cursor dot" aria-hidden="true"></i>
</template>
