<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue';
import hands from '@/assets/moments/p1.jpg';
import community from '@/assets/moments/p2.jpg';
import cafe from '@/assets/moments/p3.jpg';
import group from '@/assets/moments/p4.jpg';
import portrait from '@/assets/moments/p5.jpg';
import light from '@/assets/moments/p6.jpg';

const props = defineProps<{ variant: 'band' | 'carousel'; animated: boolean }>();
const photos = [
  { src: hands, title: '两双手之间的一个词', alt: '在胸前比划手语的双手', tag: 'HANDS' },
  { src: community, title: '翻译员站在人群前方', alt: '社区活动中的手语翻译员', tag: 'COMMUNITY' },
  { src: cafe, title: '同一张桌子上的两种语言', alt: '两人在咖啡馆用手语交谈', tag: 'CAFE' },
  { src: group, title: '一起围坐，一起交流', alt: '围坐交流的人们', tag: 'SPACE' },
  { src: portrait, title: '听见，或者被看见', alt: '一位戴着助听器的年长女性', tag: 'PORTRAIT' },
  { src: light, title: '连接的形状', alt: '逆光中相互连接的两双手', tag: 'LIGHT' },
];
const index = ref(0);
const photo = computed(() => photos[index.value]);
const paused = ref(false);
const hovering = ref(false);
const focused = ref(false);
const rotator = ref<HTMLElement | null>(null);
const visible = ref(!document.hidden);
const playing = computed(() => props.animated && !paused.value && visible.value && !hovering.value && !focused.value);
function advance(direction: number) { index.value = (index.value + direction + photos.length) % photos.length; }
function syncVisibility() { visible.value = !document.hidden; }
onMounted(() => { if (rotator.value) document.addEventListener('visibilitychange', syncVisibility); });
onBeforeUnmount(() => document.removeEventListener('visibilitychange', syncVisibility));
</script>

<template>
  <section v-if="variant === 'band'" id="moments" class="photo-band" aria-labelledby="band-title">
    <header class="wrap band-head"><h2 id="band-title" data-reveal>他们正在被听见</h2><p data-reveal>会议室、咖啡馆、社区活动室里的沟通瞬间。影像为示意。</p></header>
    <div v-for="row in 2" :key="row" class="photo-row" :class="{ reverse: row === 2 }" aria-hidden="true">
      <figure v-for="(item, i) in [...photos, ...photos]" :key="i">
        <img :src="item.src" alt="" loading="lazy" /><figcaption>{{ item.title }} <small>{{ item.tag }}</small></figcaption>
      </figure>
    </div>
  </section>
  <section v-else ref="rotator" class="wrap carousel" aria-label="沟通发生的六个瞬间"
    @pointerenter="hovering = true" @pointerleave="hovering = false" @focusin="focused = true"
    @focusout="focused = rotator?.contains($event.relatedTarget as Node) ?? false">
    <header class="home-section-head"><small>04 / 影像</small><h2 data-reveal>沟通发生的六个瞬间</h2><p data-reveal>自动轮播，悬停暂停，也可以手动选择影像。</p></header>
    <div class="carousel-grid">
      <figure tabindex="0" @keydown.left.prevent="advance(-1)" @keydown.right.prevent="advance(1)">
        <img v-for="(item, i) in photos" :key="item.src" :src="item.src" :alt="i === index ? item.alt : ''"
          :aria-hidden="i !== index" :class="{ selected: i === index }" loading="lazy" />
        <figcaption>{{ photo.title }}</figcaption>
      </figure>
      <div class="carousel-controls">
        <p class="counter"><b>{{ String(index + 1).padStart(2, '0') }}</b> / 06</p><p>{{ photo.alt }}</p>
        <div class="arrows">
          <button aria-label="上一张影像" @click="advance(-1)">←</button><button aria-label="下一张影像" @click="advance(1)">→</button>
          <button v-if="animated" :aria-label="paused ? '继续自动播放' : '暂停自动播放'" :aria-pressed="paused" @click="paused = !paused">{{ paused ? '▶' : 'Ⅱ' }}</button>
        </div>
        <div class="dots" aria-label="选择影像"><button v-for="(item, i) in photos" :key="item.src"
          :aria-label="'查看' + item.title" :aria-current="i === index ? 'true' : undefined" :class="{ previous: i < index }" @click="index = i">
          <i v-if="i === index" :style="{ animationPlayState: playing ? 'running' : 'paused' }" @animationend="playing && advance(1)"></i>
        </button></div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.photo-band { overflow: hidden; padding-block: clamp(56px, 8vw, 96px) 32px; }
.band-head { display: flex; align-items: baseline; justify-content: space-between; gap: 18px; margin-bottom: 24px; }
.band-head h2 { font-size: clamp(22px, 3vw, 34px); }
.band-head p { max-width: 34ch; font-size: 13px; color: var(--muted); }
.photo-row { display: flex; width: max-content; animation: slide 58s linear infinite; }
.photo-row.reverse { margin-top: 18px; animation-direction: reverse; animation-duration: 72s; }
.photo-band:hover .photo-row { animation-play-state: paused; }
.photo-row figure { width: clamp(250px, 26vw, 380px); aspect-ratio: 4 / 3; margin-right: 18px; }
.reverse figure { width: clamp(200px, 20vw, 280px); aspect-ratio: 5 / 4; }
.photo-row img { transform: scale(1.02); transition: transform .9s var(--ease), filter .6s ease; }
.photo-row figure:hover img { transform: scale(1.08); }
.reverse img { filter: grayscale(1) contrast(1.05); }
.reverse figure:hover img { filter: grayscale(0); }
@keyframes slide { to { transform: translateX(-50%); } }
figure { position: relative; overflow: hidden; border: 1px solid var(--line); }
figure img { width: 100%; height: 100%; object-fit: cover; }
figcaption { position: absolute; inset: auto 0 0; display: flex; align-items: center; justify-content: space-between; padding: 28px 14px 12px; color: white; background: linear-gradient(transparent, #111b); font-size: 13px; }
small, .counter { font-family: var(--font-mono); }
.carousel { padding-bottom: clamp(64px, 9vw, 120px); }
.carousel-grid { display: grid; grid-template-columns: 2fr 1fr; gap: clamp(24px, 4vw, 56px); align-items: center; }
.carousel-grid figure { aspect-ratio: 16 / 10; }
.carousel-grid figure img { position: absolute; inset: 0; opacity: 0; transform: scale(1.06); transition: opacity .9s ease, transform 6.5s linear; }
.carousel-grid figure img.selected { opacity: 1; transform: scale(1); }
.carousel-grid figcaption { font: 700 clamp(18px, 3vw, 36px) var(--font-display); }
.counter b { font: 700 clamp(46px, 6vw, 88px) var(--font-display); }
.arrows, .dots { display: flex; gap: 8px; margin-top: 18px; }
.arrows button { width: 44px; height: 44px; border: 1px solid var(--line); }
.arrows button:hover { background: var(--accent); }
.dots button { position: relative; width: 26px; height: 22px; padding: 0; }
.dots button::before, .dots i { content: ''; position: absolute; inset: auto 0 4px; height: 3px; background: var(--surface-2); }
.dots button.previous::before, .dots i { background: var(--ink); }
.dots i { transform-origin: left; animation: photo-progress 6s linear forwards; }
@keyframes photo-progress { from { transform: scaleX(0); } to { transform: scaleX(1); } }
@media(max-width: 700px) { .carousel-grid { grid-template-columns: 1fr; } .band-head { display: grid; } }
</style>
