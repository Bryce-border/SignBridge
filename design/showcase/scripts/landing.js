/* =========================================================
   展示页交互
   载入序列 / 光标 / 滚动编排 / 数字计数 / 照片带
   轮播 / 磁吸按钮 / 手部关键点画布
   ========================================================= */
(function () {
  'use strict';

  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // ?static=1 用于截图与打印：跳过载入动画，所有内容直接呈现
  var STATIC = false;
  try { STATIC = new URLSearchParams(window.location.search).has('static'); } catch (e) {}
  if (STATIC) document.documentElement.classList.add('static');
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  /* ---------- 0. 载入序列 ---------- */
  function boot() {
    var pre = $('#preloader');
    var count = $('#pre-count');
    var bar = $('#pre-bar');
    document.body.style.overflow = 'hidden';

    function finish() {
      if (pre) {
        pre.classList.add('done');
        setTimeout(function () { pre.remove(); }, 950);
      }
      document.documentElement.classList.add('loaded');
      document.body.style.overflow = '';
    }

    if (!pre || reduce || STATIC) {
      if (pre) pre.remove();
      document.documentElement.classList.add('loaded');
      document.body.style.overflow = '';
      return;
    }

    var start = performance.now();
    var DUR = 880;
    function tick(now) {
      var p = Math.min(1, (now - start) / DUR);
      var eased = 1 - Math.pow(1 - p, 3);
      var v = Math.round(eased * 100);
      if (count) count.textContent = String(v).padStart(2, '0');
      if (bar) bar.style.width = v + '%';
      if (p < 1) requestAnimationFrame(tick);
      else setTimeout(finish, 120);
    }
    requestAnimationFrame(tick);
  }

  /* ---------- 1. 光标 ---------- */
  function cursor() {
    if (reduce || !window.matchMedia('(pointer: fine)').matches) return;
    var dot = $('#cursor-dot');
    var ring = $('#cursor-ring');
    if (!dot || !ring) return;
    document.body.classList.add('cursor-on');

    var x = window.innerWidth / 2, y = window.innerHeight / 2;
    var rx = x, ry = y;

    window.addEventListener('mousemove', function (e) {
      x = e.clientX;
      y = e.clientY;
      dot.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
    }, { passive: true });

    window.addEventListener('mouseover', function (e) {
      var hot = e.target.closest('a, button, [data-hover], .shot, .channel');
      ring.classList.toggle('hot', Boolean(hot));
    });

    document.addEventListener('mouseleave', function () {
      dot.style.opacity = '0';
      ring.style.opacity = '0';
    });
    document.addEventListener('mouseenter', function () {
      dot.style.opacity = '1';
      ring.style.opacity = '1';
    });

    (function loop() {
      rx += (x - rx) * 0.22;
      ry += (y - ry) * 0.22;
      ring.style.transform = 'translate3d(' + rx + 'px,' + ry + 'px,0)';
      requestAnimationFrame(loop);
    })();
  }

  /* ---------- 2. 滚动进度 / 导航状态 ---------- */
  function scrollUI() {
    var bar = $('#progress');
    var nav = $('#nav');
    var ghost = $('.hero-ghost');
    var ticking = false;

    function run() {
      var top = window.scrollY || document.documentElement.scrollTop;
      var max = document.documentElement.scrollHeight - window.innerHeight;
      if (bar) bar.style.transform = 'scaleX(' + (max > 0 ? top / max : 0) + ')';
      if (nav) nav.classList.toggle('solid', top > 36);
      if (ghost && !reduce) ghost.style.transform = 'translate(-50%, calc(-50% + ' + top * 0.18 + 'px))';
      ticking = false;
    }

    window.addEventListener('scroll', function () {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(run);
      }
    }, { passive: true });
    run();
  }

  /* ---------- 3. 入场揭示 ---------- */
  function reveals() {
    var items = $$('[data-reveal]');
    if (!items.length) return;
    if (reduce || STATIC || !('IntersectionObserver' in window)) {
      items.forEach(function (el) { el.classList.add('in'); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) {
          en.target.classList.add('in');
          io.unobserve(en.target);
        }
      });
    }, { threshold: 0.14, rootMargin: '0px 0px -6% 0px' });
    items.forEach(function (el) { io.observe(el); });
  }

  /* ---------- 4. 数字计数 ---------- */
  function counters() {
    var nodes = $$('[data-count]');
    if (!nodes.length) return;

    function run(el) {
      var target = Number(el.dataset.count) || 0;
      if (reduce || STATIC || target === 0) {
        el.textContent = String(target);
        return;
      }
      var start = performance.now();
      var dur = 1250;
      function step(now) {
        var p = Math.min(1, (now - start) / dur);
        var e = 1 - Math.pow(1 - p, 3);
        el.textContent = String(Math.round(target * e));
        if (p < 1) requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    }

    if (!('IntersectionObserver' in window)) {
      nodes.forEach(run);
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) {
          run(en.target);
          io.unobserve(en.target);
        }
      });
    }, { threshold: 0.5 });
    nodes.forEach(function (n) { io.observe(n); });
  }

  /* ---------- 5. 流水线描线 ---------- */
  function pipeline() {
    var flow = $('#flow');
    if (!flow) return;
    if (reduce || !('IntersectionObserver' in window)) {
      flow.classList.add('in');
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) {
          flow.classList.add('in');
          io.disconnect();
        }
      });
    }, { threshold: 0.3 });
    io.observe(flow);
  }

  /* ---------- 6. 词条跑马灯：复制一份实现无缝 ---------- */
  function ticker() {
    var track = $('#tickerTrack');
    if (!track) return;
    track.innerHTML += track.innerHTML;
  }

  /* ---------- 7. 照片带 ---------- */
  var PHOTOS = [
    { src: 'assets/photos/p1.jpg', cap: '两双手之间的一个词', meta: 'HANDS / 01', alt: '一双手在胸前比划手语的特写' },
    { src: 'assets/photos/p2.jpg', cap: '翻译员站在人群前方', meta: 'COMMUNITY / 02', alt: '社区活动中手语翻译员在人群前方打手语' },
    { src: 'assets/photos/p3.jpg', cap: '同一张桌子上的两种语言', meta: 'CAFE / 03', alt: '两个人在咖啡馆用手语交谈' },
    { src: 'assets/photos/p4.jpg', cap: '无障碍不是额外照顾', meta: 'SPACE / 04', alt: '不同能力的人围坐交流' },
    { src: 'assets/photos/p5.jpg', cap: '听见，或者被看见', meta: 'PORTRAIT / 05', alt: '戴助听器的年长女性肖像' },
    { src: 'assets/photos/p6.jpg', cap: '连接的形状', meta: 'LIGHT / 06', alt: '逆光中两双手相互连接' }
  ];

  function photoBand() {
    var rowA = $('#bandRow');
    var rowB = $('#bandRowRev');
    if (!rowA || !rowB) return;

    function card(p) {
      var f = document.createElement('figure');
      f.className = 'shot';
      f.innerHTML =
        '<img src="' + p.src + '" alt="' + p.alt + '" loading="lazy" decoding="async">' +
        '<figcaption><span>' + p.cap + '</span><span>' + p.meta + '</span></figcaption>';
      return f;
    }

    var once = PHOTOS.map(card);
    once.forEach(function (n) { rowA.appendChild(n); });
    once.forEach(function (n) { rowA.appendChild(n.cloneNode(true)); });
    PHOTOS.map(card).forEach(function (n) { rowB.appendChild(n); });
    PHOTOS.map(card).forEach(function (n) { rowB.appendChild(n); });
  }

  /* ---------- 8. 影像轮播 ---------- */
  var ROT_TEXT = [
    '手语不是把汉语逐词比出来。它有自己的语序，也有大量省略——「我」「医院」两个词，可以是一句完整的请求。',
    '社区活动上的手语翻译，常常是整个房间唯一的语言通道。它不显眼，但缺了就断。',
    '同一张桌子上，一个人在说，一个人在比。中间隔着的不是听力，是翻译。',
    '无障碍不是给少数人的特殊照顾，它只是把默认设置调宽了一点。',
    '助听器让声音变大，但不等于听清。看口型、看表情、看手势，都是沟通的一部分。',
    '连接不需要声音。两双手之间的空气，也可以是一条桥。'
  ];

  function rotator() {
    var stage = $('#rotStage');
    var dots = $('#rotDots');
    var idxEl = $('#rotIndex');
    var textEl = $('#rotText');
    var tag = $('.rot-tag', stage);
    var cap = $('.rot-caption', stage);
    if (!stage || !dots) return;

    var frames = PHOTOS.map(function (p, i) {
      var d = document.createElement('div');
      d.className = 'rot-frame';
      d.innerHTML = '<img src="' + p.src + '" alt="' + p.alt + '"' + (i ? ' loading="lazy"' : '') + '>';
      stage.insertBefore(d, stage.firstChild);
      return d;
    });

    var buttons = PHOTOS.map(function (p, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-label', '第 ' + (i + 1) + ' 张：' + p.cap);
      b.addEventListener('click', function () { go(i); });
      dots.appendChild(b);
      return b;
    });

    var index = 0;
    var timer = null;
    var paused = false;

    function paint() {
      frames.forEach(function (f, i) { f.classList.toggle('on', i === index); });
      buttons.forEach(function (b, i) {
        b.classList.toggle('now', i === index);
        b.classList.toggle('done', i < index);
        b.setAttribute('aria-selected', String(i === index));
      });
      if (idxEl) idxEl.textContent = String(index + 1).padStart(2, '0');
      if (tag) tag.textContent = 'MOMENT ' + String(index + 1).padStart(2, '0') + ' / 06';
      if (cap) cap.textContent = PHOTOS[index].cap;
      if (textEl) textEl.textContent = ROT_TEXT[index];
    }

    function go(next) {
      index = (next + PHOTOS.length) % PHOTOS.length;
      paint();
      restart();
    }

    function restart() {
      if (timer) clearInterval(timer);
      if (reduce || paused) return;
      // 重置进度条动画
      var now = buttons[index];
      if (now) {
        now.classList.remove('now');
        void now.offsetWidth;
        now.classList.add('now');
      }
      timer = setInterval(function () { go(index + 1); }, 6000);
    }

    var box = $('#rotator');
    if (box) {
      box.addEventListener('mouseenter', function () { if (timer) clearInterval(timer); });
      box.addEventListener('mouseleave', restart);
      box.addEventListener('focusin', function () { if (timer) clearInterval(timer); });
      box.addEventListener('focusout', restart);
    }
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { if (timer) clearInterval(timer); }
      else restart();
    });
    stage.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(index - 1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); go(index + 1); }
    });
    stage.setAttribute('tabindex', '0');

    $('#rotPrev') && $('#rotPrev').addEventListener('click', function () { go(index - 1); });
    $('#rotNext') && $('#rotNext').addEventListener('click', function () { go(index + 1); });

    var playBtn = $('#rotPlay');
    if (playBtn) {
      playBtn.addEventListener('click', function () {
        paused = !paused;
        playBtn.textContent = paused ? '▶' : '❙❙';
        playBtn.setAttribute('aria-pressed', String(paused));
        playBtn.setAttribute('aria-label', paused ? '继续自动播放' : '暂停自动播放');
        if (paused) {
          if (timer) clearInterval(timer);
        } else {
          restart();
        }
      });
    }

    paint();
    restart();
  }

  /* ---------- 9. 磁吸按钮 ---------- */
  function magnetic() {
    if (reduce || !window.matchMedia('(pointer: fine)').matches) return;
    $$('[data-magnetic]').forEach(function (el) {
      el.addEventListener('mousemove', function (e) {
        var r = el.getBoundingClientRect();
        var dx = (e.clientX - (r.left + r.width / 2)) / r.width;
        var dy = (e.clientY - (r.top + r.height / 2)) / r.height;
        el.style.transform = 'translate3d(' + dx * 10 + 'px,' + (dy * 8 - 2) + 'px,0)';
      }, { passive: true });
      el.addEventListener('mouseleave', function () {
        el.style.transform = '';
      });
    });
  }

  /* ---------- 10. 页面转场 ---------- */
  function transitions() {
    $$('[data-go-app]').forEach(function (a) {
      a.addEventListener('click', function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        var href = a.getAttribute('href');
        if (reduce) { window.location.href = href; return; }
        document.body.classList.add('leaving');
        setTimeout(function () { window.location.href = href; }, 520);
      });
    });

    var cta = $('.cta-btn');
    if (cta) {
      cta.addEventListener('click', function (e) {
        if (reduce) return;
        var r = cta.getBoundingClientRect();
        var s = document.createElement('span');
        s.className = 'rip';
        var size = Math.max(r.width, r.height);
        s.style.width = s.style.height = size + 'px';
        s.style.left = (e.clientX - r.left - size / 2) + 'px';
        s.style.top = (e.clientY - r.top - size / 2) + 'px';
        cta.appendChild(s);
        setTimeout(function () { s.remove(); }, 720);
      });
    }
  }

  /* ---------- 11. 手部关键点画布 ---------- */
  function handCanvas() {
    var cv = $('#handCanvas');
    if (!cv) return;
    var ctx = cv.getContext('2d');
    var w = 0, h = 0, dpr = 1;
    var mx = 0, my = 0, tmx = 0, tmy = 0;

    // 21 个手部关键点的近似比例（腕 → 五指），按 MediaPipe 拓扑排列
    var HAND = [
      [0.500, 0.952],
      [0.408, 0.862], [0.334, 0.792], [0.286, 0.726], [0.246, 0.668],
      [0.424, 0.664], [0.412, 0.534], [0.405, 0.446], [0.399, 0.374],
      [0.492, 0.644], [0.489, 0.502], [0.486, 0.404], [0.484, 0.326],
      [0.558, 0.658], [0.564, 0.522], [0.568, 0.432], [0.571, 0.358],
      [0.620, 0.690], [0.644, 0.584], [0.657, 0.506], [0.667, 0.438]
    ];
    var BONES = [
      [0, 1], [1, 2], [2, 3], [3, 4],
      [0, 5], [5, 6], [6, 7], [7, 8],
      [0, 9], [9, 10], [10, 11], [11, 12],
      [0, 13], [13, 14], [14, 15], [15, 16],
      [0, 17], [17, 18], [18, 19], [19, 20],
      [5, 9], [9, 13], [13, 17]
    ];
    var TIPS = [4, 8, 12, 16, 20];

    function colors() {
      var s = getComputedStyle(document.documentElement);
      var accent = s.getPropertyValue('--accent').trim() || '#ffdd00';
      var ink = s.getPropertyValue('--ink').trim() || '#111110';
      // 硬核主题里黄色细线在纸白上几乎看不见：骨骼改墨色，指尖用信号红
      var brutal = document.documentElement.dataset.theme === 'brutal';
      return {
        accent: accent,
        ink: ink,
        line: s.getPropertyValue('--line').trim() || 'rgba(0,0,0,.15)',
        bone: brutal ? ink : accent,
        tip: brutal ? '#ff3b1f' : accent,
        palm: accent
      };
    }
    var C = colors();

    function size() {
      var r = cv.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = Math.max(1, r.width);
      h = Math.max(1, r.height);
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function hand(t, time, ox, oy, sc, mirror, alpha, phase) {
      // 手部坐标的包围盒中心约在 (0.485, 0.60)，先把它对齐到画布上的定位点
      ctx.save();
      ctx.translate(ox - sc * 0.485 * (mirror ? -1 : 1), oy - sc * 0.6);
      ctx.scale(mirror ? -sc : sc, sc);
      ctx.globalAlpha = alpha;

      var pts = HAND.map(function (p, i) {
        var depth = Math.min(1, (0.955 - p[1]) / 0.7);
        var wob = Math.sin(time * 0.9 + i * 0.62 + phase) * 0.007 * (0.35 + depth);
        var wob2 = Math.cos(time * 0.7 + i * 0.41 + phase) * 0.006 * (0.35 + depth);
        var pull = 0.012 * depth;
        return [
          p[0] + wob + mx * pull,
          p[1] + wob2 + my * pull
        ];
      });

      // 手掌面：用腕部两侧 + 四个掌指关节点围成梯形，比单点扇形更像手
      var palm = [
        [0.444, 0.928], pts[5], pts[9], pts[13], pts[17], [0.562, 0.934]
      ];
      ctx.beginPath();
      palm.forEach(function (p, k) {
        if (k === 0) ctx.moveTo(p[0], p[1]);
        else ctx.lineTo(p[0], p[1]);
      });
      ctx.closePath();
      ctx.fillStyle = C.palm;
      ctx.globalAlpha = alpha * 0.12;
      ctx.fill();
      ctx.globalAlpha = alpha;

      // 骨骼
      ctx.lineWidth = 1.25 / sc;
      ctx.strokeStyle = C.bone;
      ctx.lineCap = 'round';
      BONES.forEach(function (b) {
        ctx.beginPath();
        ctx.moveTo(pts[b[0]][0], pts[b[0]][1]);
        ctx.lineTo(pts[b[1]][0], pts[b[1]][1]);
        ctx.stroke();
      });

      // 关节点
      pts.forEach(function (p, i) {
        var tip = TIPS.indexOf(i) >= 0;
        ctx.beginPath();
        ctx.arc(p[0], p[1], tip ? 0.011 : 0.0075, 0, Math.PI * 2);
        ctx.fillStyle = tip ? C.tip : C.ink;
        ctx.fill();
        if (!tip) {
          ctx.lineWidth = 0.7 / sc;
          ctx.strokeStyle = C.bone;
          ctx.stroke();
        }
      });

      // 指尖脉冲
      TIPS.forEach(function (i, k) {
        var r = 0.016 + 0.008 * (0.5 + 0.5 * Math.sin(time * 1.6 + k * 1.1 + phase));
        ctx.beginPath();
        ctx.arc(pts[i][0], pts[i][1], r, 0, Math.PI * 2);
        ctx.strokeStyle = C.tip;
        ctx.globalAlpha = alpha * 0.35;
        ctx.lineWidth = 0.7 / sc;
        ctx.stroke();
        ctx.globalAlpha = alpha;
      });

      ctx.restore();
    }

    var t0 = performance.now();

    function draw(now) {
      var time = (now - t0) / 1000;
      mx += (tmx - mx) * 0.05;
      my += (tmy - my) * 0.05;

      ctx.clearRect(0, 0, w, h);

      // 扫描线
      var sy = ((time * 0.06) % 1) * h;
      var g = ctx.createLinearGradient(0, sy - 30, 0, sy + 30);
      g.addColorStop(0, 'transparent');
      g.addColorStop(0.5, C.accent);
      g.addColorStop(1, 'transparent');
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = g;
      ctx.fillRect(0, sy - 30, w, 60);
      ctx.globalAlpha = 1;

      var base = Math.min(w, h);
      hand(1, time, w * 0.28, h * 0.53, base * 0.76, false, 1, 0);
      hand(2, time, w * 0.73, h * 0.49, base * 0.67, true, 0.72, 1.6);

      // 角标
      ctx.fillStyle = C.ink;
      ctx.globalAlpha = 0.32;
      ctx.font = '10px ui-monospace, Consolas, monospace';
      ctx.fillText('LANDMARK / 21', 14, h - 16);
      ctx.textAlign = 'right';
      ctx.fillText('LIVE', w - 14, h - 16);
      ctx.textAlign = 'left';
      ctx.globalAlpha = 1;
    }

    function loop(now) {
      draw(now);
      requestAnimationFrame(loop);
    }

    window.addEventListener('mousemove', function (e) {
      tmx = (e.clientX / window.innerWidth - 0.5) * 2;
      tmy = (e.clientY / window.innerHeight - 0.5) * 2;
    }, { passive: true });


    if ('ResizeObserver' in window) {
      new ResizeObserver(function () { size(); if (reduce || STATIC) draw(performance.now()); }).observe(cv);
    } else {
      window.addEventListener('resize', function () { size(); if (reduce || STATIC) draw(performance.now()); });
    }

    size();
    if (reduce || STATIC) {
      // 等一帧，确保网格布局与 aspect-ratio 已经算完再取尺寸
      requestAnimationFrame(function () {
        size();
        draw(performance.now());
      });
    } else {
      requestAnimationFrame(loop);
    }
  }

  /* ---------- 启动 ---------- */
  boot();
  cursor();
  scrollUI();
  reveals();
  counters();
  pipeline();
  ticker();
  photoBand();
  rotator();
  magnetic();
  transitions();
  handCanvas();
})();
