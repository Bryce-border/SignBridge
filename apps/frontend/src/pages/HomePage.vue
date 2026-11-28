<script setup lang="ts">
import { ref } from 'vue';
import HomeHandDiagram from '@/components/HomeHandDiagram.vue';
import HomeMoments from '@/components/HomeMoments.vue';
import HomeCursor from '@/components/HomeCursor.vue';
import { useHomeMotion } from '@/composables/useHomeMotion';

const sections = [
  ['problem', '问题'], ['channels', '通道'], ['pipeline', '链路'], ['moments', '影像'], ['boundary', '边界'],
];
const words = ['我', '你', '医院', '挂号', '谢谢', '你好', '喝水', '等一下', '多少钱', '在哪里', '可以吗', '再见'];
const facts = [
  ['50', '条日常手语词条'], ['56', '张本地线描动作图'], ['8', '个翻译执行阶段'], ['0', '条经手语使用者核验'],
];
const channels = [
  ['自采模板匹配', 'Template DTW · 浏览器本地', '浏览器按手部运动切分片段，将关键点轨迹与本地样本比对。距离超过词条门限时会提示重新比划。', '49', 'SAMPLES'],
  ['手形规则', 'Handshape rules · 演示映射', '缺少本地动作模板时，可用六类手形演示沟通流程。界面会标出映射来源和核验状态。', '6', 'ARCHETYPES'],
  ['多模态整段理解', 'Multimodal · 抽帧上云', '摄像头按时间采样，视觉模型对照词库中的手形、方向和动作顺序识别词语，再交给语言模型整理成中文。', '24', 'FRAMES'],
];
const stages = [
  ['接收识别', 'recognize'], ['读取上下文', 'context'], ['检索近期对话', 'memory'], ['检索场景知识', 'knowledge'],
  ['歧义判断', 'ambiguity'], ['等待确认', 'confirm'], ['生成译文', 'translate'], ['更新上下文', 'update'],
];
const limits = [
  ['识别范围', '对照已收录词条的完整动作'], ['图片来源', '词库显示出处和核验状态'],
  ['连续手语', '快速动作与相似词仍需真人验证'], ['执行过程', '可展开查看实际调用、词序和用量'],
];
const home = ref<HTMLElement | null>(null);
const { animated, loaded, showLoader, bootCount, leaving, progress, solid, enterApp } = useHomeMotion(home);
</script>

<template>
  <div ref="home" class="home" :class="{ animated, loaded, leaving }">
    <div v-if="showLoader" class="home-loader" aria-hidden="true"><div>
      <p><span>SignBridge / 灵语桥</span><span>建立连接</span></p>
      <b>{{ String(bootCount).padStart(2, '0') }}</b><span class="loader-track"><i :style="{ width: bootCount + '%' }"></i></span>
      <small>正在装载词库与动作图 …</small>
    </div></div>
    <HomeCursor v-if="animated" />
    <div class="home-wipe" aria-hidden="true"></div>
    <a class="skip-link" href="#home-main">跳到主要内容</a>
    <header class="home-nav" :class="{ solid }">
      <div class="reading-progress" :style="{ transform: 'scaleX(' + progress + ')' }" aria-hidden="true"></div>
      <RouterLink class="brand" to="/" aria-label="灵语桥首页">
        <span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-linecap="round">
          <path d="M3 27v-5.5c4.4-9.2 21.6-9.2 26 0V27" stroke-width="2"/><path d="M10 21.8v-3.6M16 21.8v-5.4M22 21.8v-3.6" opacity=".55"/>
        </svg></span><span class="brand-word">灵语桥<small>SignBridge</small></span>
      </RouterLink>
      <nav aria-label="展示页导航"><a v-for="[id, label] in sections" :key="id" :href="'#' + id">{{ label }}</a></nav>
      <RouterLink class="home-button nav-enter" to="/app" @click.capture="enterApp">进入体验 <span aria-hidden="true">→</span></RouterLink>
    </header>
    <main id="home-main">
      <section class="intro">
        <span class="ghost" aria-hidden="true">灵语桥</span>
        <div class="wrap intro-grid">
          <div class="intro-copy">
            <span class="eyebrow">双向手语沟通 · 黑客松 MVP</span>
            <h1><span class="title-line"><span>让 AI 不只</span></span><span class="title-line"><span><mark>看见手势</mark></span></span><span class="title-line"><span>更理解表达</span></span></h1>
            <p class="intro-description">面向听障人士与健听人士的双向沟通工具。手语一侧，动作变成词，词结合上下文变成一句<b>自然的普通话</b>。普通话一侧，对方说的话拆成动作，从本地词库调出<b>线描动作图</b>。</p>
            <div class="hero-actions"><RouterLink class="home-button primary" to="/app" @click.capture="enterApp">点击体验 <span aria-hidden="true">→</span></RouterLink><a class="text-link" href="#problem">它到底怎么工作？</a></div>
            <dl class="intro-facts">
              <div><dt>词库</dt><dd>50 条 · 56 张线描</dd></div><div><dt>识别通道</dt><dd>规则 / 模板 / 多模态</dd></div>
              <div><dt>Agent</dt><dd>8 个执行阶段</dd></div><div><dt>核验状态</dt><dd>0 条通过</dd></div>
            </dl>
            <a class="scroll-link" href="#moments">向下滚动</a>
          </div>
          <HomeHandDiagram :animated="animated" />
        </div>
      </section>
      <div class="word-band" aria-hidden="true"><div><span v-for="(word, i) in [...words, ...words]" :key="i">{{ word }}</span></div></div>
      <HomeMoments variant="band" :animated="animated" />
      <section id="problem" class="wrap home-section">
        <header class="home-section-head"><small>01 / 问题</small><h2 data-reveal>把手势翻成词，只是第一步</h2><p data-reveal>手语有自己的语序、省略和语境。表达一句话时，动作之间的关系同样重要。</p></header>
        <div class="statement"><p data-reveal>手语有自己的语序。<br><em>它是一门语言。</em></p>
          <div><p data-reveal>灵语桥先把手形、轨迹和时序与词库描述对照，再结合会话上下文整理词序。出现多个可能的理解时，可以在对话中确认。</p>
            <blockquote data-reveal>「让 AI 不只看见手势，更理解表达。」</blockquote></div>
        </div>
        <dl class="numbers"><div v-for="([value, label], i) in facts" :key="label" data-reveal :style="{ '--delay': i * 80 + 'ms' }"><dt :data-count="value">{{ animated ? 0 : value }}</dt><dd>{{ label }}</dd></div></dl>
      </section>
      <section id="channels" class="wrap home-section">
        <header class="home-section-head"><small>02 / 通道</small><h2 data-reveal>三条识别通道，<br>各自知道自己有多准</h2><p data-reveal>沟通页默认使用多模态模型。摄像头的识别选项还提供浏览器本地模板与手形演示。</p></header>
        <article v-for="([title, label, description, count, unit], i) in channels" :key="label" class="channel" tabindex="0" data-reveal :style="{ '--delay': i * 80 + 'ms' }">
          <span class="serial">{{ String(i + 1).padStart(2, '0') }}</span><h3>{{ title }}<small>{{ label }}</small></h3>
          <p>{{ description }}</p><div class="channel-number">{{ count }}<small>{{ unit }}</small></div>
        </article>
      </section>
      <section id="pipeline" class="wrap home-section">
        <header class="home-section-head"><small>03 / 链路</small><h2 data-reveal>八个阶段，每一步都看得见</h2><p data-reveal>在每轮对话的「执行过程」里，可以看到实际经过的阶段。需要确认时，在对话中选择候选词。</p></header>
        <ol class="pipeline"><li v-for="([label, key], i) in stages" :key="key"><i>{{ String(i + 1).padStart(2, '0') }}</i><b>{{ label }}</b><small>{{ key }}</small></li></ol>
      </section>
      <HomeMoments variant="carousel" :animated="animated" />
      <section id="boundary" class="limits home-section"><div class="wrap">
        <header class="home-section-head"><small>05 / 边界</small><h2 data-reveal>目前能识别哪些表达</h2><p data-reveal>动作匹配、线描图与学习练习都有词表范围和复核状态。</p></header>
        <dl><div v-for="([label, description], i) in limits" :key="label" data-reveal :style="{ '--delay': i * 70 + 'ms' }"><dt>{{ label }}</dt><dd>{{ description }}</dd></div></dl>
      </div></section>
      <section class="call-to-action home-section"><span class="ghost" aria-hidden="true">体验</span><div class="wrap">
        <h2 data-reveal>现在，试着比一句话</h2><p data-reveal>打开摄像头识别手语，或输入「我要喝水」查看对应动作图。之后可以从会话历史重新打开对话。</p>
        <RouterLink class="home-button primary" to="/app" @click.capture="enterApp">点击体验 <span aria-hidden="true">→</span></RouterLink>
      </div></section>
    </main>
    <footer class="home-footer"><div class="wrap footer-links"><div class="brand-word">灵语桥<small>SignBridge</small></div>
      <div><b>项目</b><RouterLink to="/app">双向沟通</RouterLink><RouterLink to="/dictionary">手语词库</RouterLink><RouterLink to="/learn">一起学手语</RouterLink></div>
      <div><b>数据</b><span>50 条日常词条</span><span>56 张线描动作图</span></div>
      <div><b>声明</b><span>影像为生成示意</span><span>手语素材待使用者核验</span></div>
    </div></footer>
  </div>
</template>

<style src="../styles/home.css"></style>
