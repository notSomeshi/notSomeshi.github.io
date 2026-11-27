/**
 * Apple Theme - Main JavaScript
 * 纯原生 JS,零依赖
 * 站内跳转使用 PJAX(fetch + 替换正文),页面不整体重载,
 * 因此雨夜模式的音频与 Canvas 跨页面连续不中断。
 */

document.addEventListener('DOMContentLoaded', function () {

  /* ==========================================
     0. 汇率:由用户浏览器实时获取,失败则回落到内置值
     站点面向中文读者,价格要折算人民币;而写死汇率必然过期。
     策略:localStorage 缓存(12h)→ 公开汇率源(2.5s 超时,双源)→ 内置估算值。
     任何一步失败都不影响页面可用,只是标注里会写明用的是估算值。
     注意:这会让访客浏览器向第三方发一次请求,标注中已如实说明。
     ========================================== */
  var FX = {
    rate: 6.7419,              // 兜底值(2026-08-15 中间价)。取不到实时汇率时用它
    asof: '2026-08-15',
    source: 'fallback',
    live: false
  };
  var FX_KEY = 'bv-fx';
  var FX_TTL = 12 * 3600 * 1000;
  var fxSubs = [];
  function onFxUpdate(fn) { fxSubs.push(fn); }
  function emitFx() { fxSubs.forEach(function (f) { try { f(); } catch (e) {} }); }

  // 明显离谱的值不采信——防止上游返回脏数据把全站价格写错
  function fxApply(rate, asof, source) {
    if (!(rate > 1) || rate > 100) return false;
    FX.rate = Math.round(rate * 10000) / 10000;
    FX.asof = asof || FX.asof;
    FX.source = source;
    FX.live = true;
    return true;
  }

  function fxFetch(url, parse) {
    return new Promise(function (resolve, reject) {
      var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctl) ctl.abort(); reject(new Error('timeout')); }, 2500);
      fetch(url, ctl ? { signal: ctl.signal } : undefined)
        .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error('http ' + r.status)); })
        .then(function (j) { clearTimeout(timer); var v = parse(j); if (v) resolve(v); else reject(new Error('parse')); })
        .catch(function (e) { clearTimeout(timer); reject(e); });
    });
  }

  function initFx() {
    try {
      var c = JSON.parse(localStorage.getItem(FX_KEY) || 'null');
      if (c && c.rate && Date.now() - c.ts < FX_TTL) fxApply(c.rate, c.asof, c.source);
    } catch (e) {}
    if (FX.live) { emitFx(); return; }               // 缓存还新鲜就不再打网络
    if (typeof fetch !== 'function') return;         // 老浏览器直接用兜底值

    var sources = [
      { name: 'jsDelivr', url: 'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json',
        parse: function (j) { return (j && j.usd && j.usd.cny) ? { rate: j.usd.cny, asof: j.date } : null; } },
      { name: 'er-api', url: 'https://open.er-api.com/v6/latest/USD',
        parse: function (j) { return (j && j.rates && j.rates.CNY) ? { rate: j.rates.CNY, asof: (j.time_last_update_utc || '').slice(5, 16) } : null; } }
    ];

    (function tryNext(i) {
      if (i >= sources.length) return;               // 全部失败:静默保留内置值
      fxFetch(sources[i].url, sources[i].parse).then(function (v) {
        if (fxApply(v.rate, v.asof, sources[i].name)) {
          try {
            localStorage.setItem(FX_KEY, JSON.stringify({ rate: FX.rate, asof: FX.asof, source: FX.source, ts: Date.now() }));
          } catch (e) {}
          emitFx();
        }
      }).catch(function () { tryNext(i + 1); });
    })(0);
  }
  initFx();

  /* ==========================================
     1. 显示模式循环:light → dark → rain(圆形扩散动画)
     暗色为默认态(无 data-theme 属性);rain = 暗色 + data-rain
     ========================================== */
  var themeToggle = document.getElementById('themeToggle');
  var THEME_BG = { dark: '#0d0d0f', light: '#f0f0f2', rain: '#0b0c10' };
  var THEME_NEXT = { light: 'dark', dark: 'rain', rain: 'light' };

  function getCurrentTheme() {
    if (document.documentElement.hasAttribute('data-rain')) return 'rain';
    return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  }

  function applyTheme(theme) {
    var root = document.documentElement;
    if (theme === 'light') {
      root.setAttribute('data-theme', 'light');
      root.removeAttribute('data-rain');
    } else if (theme === 'rain') {
      root.removeAttribute('data-theme');
      root.setAttribute('data-rain', '');
    } else {
      root.removeAttribute('data-theme');
      root.removeAttribute('data-rain');
    }
    localStorage.setItem('theme', theme);
    Rain.setEnabled(theme === 'rain');
  }

  function toggleTheme(x, y) {
    var next = THEME_NEXT[getCurrentTheme()];
    var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reduceMotion) {
      applyTheme(next);
      return;
    }

    // 以点击点为圆心、覆盖全屏的扩散半径
    var radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );

    if (document.startViewTransition) {
      var transition = document.startViewTransition(function () {
        applyTheme(next);
      });
      transition.ready.then(function () {
        document.documentElement.animate(
          {
            clipPath: [
              'circle(0px at ' + x + 'px ' + y + 'px)',
              'circle(' + radius + 'px at ' + x + 'px ' + y + 'px)'
            ]
          },
          {
            duration: 500,
            easing: 'ease-in-out',
            pseudoElement: '::view-transition-new(root)'
          }
        );
      });
      return;
    }

    // 降级(Firefox 等):新颜色的圆形 overlay 扩散铺满后再切换
    var ripple = document.createElement('div');
    ripple.className = 'theme-ripple';
    var size = radius * 2;
    ripple.style.width = size + 'px';
    ripple.style.height = size + 'px';
    ripple.style.left = x + 'px';
    ripple.style.top = y + 'px';
    ripple.style.background = THEME_BG[next];
    document.body.appendChild(ripple);

    var anim = ripple.animate(
      { transform: ['translate(-50%, -50%) scale(0)', 'translate(-50%, -50%) scale(1)'] },
      { duration: 500, easing: 'ease-in-out', fill: 'forwards' }
    );
    anim.onfinish = function () {
      applyTheme(next);
      ripple.animate(
        { opacity: [1, 0] },
        { duration: 200, easing: 'ease-out', fill: 'forwards' }
      ).onfinish = function () {
        ripple.remove();
      };
    };
  }

  if (themeToggle) {
    themeToggle.addEventListener('click', function () {
      var rect = themeToggle.getBoundingClientRect();
      toggleTheme(rect.left + rect.width / 2, rect.top + rect.height / 2);
    });
  }

  /* ==========================================
     1b. 大字版:根字号 100% ↔ 125%,并提高弱化文字的对比度
     初始态已由 head.ejs 的内联脚本打好(防止首屏闪烁),这里只管切换
     ========================================== */
  var fontsizeToggle = document.getElementById('fontsizeToggle');

  function applyFontsize(large) {
    var root = document.documentElement;
    if (large) {
      root.setAttribute('data-fontsize', 'large');
    } else {
      root.removeAttribute('data-fontsize');
    }
    if (fontsizeToggle) {
      fontsizeToggle.setAttribute('aria-pressed', large ? 'true' : 'false');
      fontsizeToggle.setAttribute('title', large ? '恢复常规字号' : '大字版:放大字号并提高对比度');
    }
    try { localStorage.setItem('fontsize', large ? 'large' : 'normal'); } catch (e) {}
  }

  if (fontsizeToggle) {
    // 与内联脚本设好的初始态对齐(aria-pressed / title)
    applyFontsize(document.documentElement.getAttribute('data-fontsize') === 'large');

    fontsizeToggle.addEventListener('click', function () {
      applyFontsize(document.documentElement.getAttribute('data-fontsize') !== 'large');
    });
  }

  /* ==========================================
     2. 回到顶部 / 顶栏阴影 / 阅读进度条
     isPostPage 由 initPage() 按当前页内容刷新
     ========================================== */
  var scrollToTopBtn = document.getElementById('scrollToTop');
  var siteHeader = document.getElementById('siteHeader');
  var progressBar = document.getElementById('readingProgress');
  var isPostPage = false;

  function onScroll() {
    var y = window.scrollY;
    if (scrollToTopBtn) {
      scrollToTopBtn.classList.toggle('is-visible', y > 300);
    }
    if (siteHeader) {
      siteHeader.classList.toggle('is-scrolled', y > 10);
    }
    if (progressBar && isPostPage) {
      var max = document.documentElement.scrollHeight - window.innerHeight;
      var progress = max > 0 ? Math.min(Math.max(y / max * 100, 0), 100) : 0;
      progressBar.style.width = progress + '%';
    }
  }

  window.addEventListener('scroll', onScroll, { passive: true });

  if (scrollToTopBtn) {
    scrollToTopBtn.addEventListener('click', function () {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  /* ==========================================
     3. 移动端菜单(事件委托,PJAX 换菜单内容后依然有效)
     ========================================== */
  var mobileMenuToggle = document.getElementById('mobileMenuToggle');
  var mobileNav = document.getElementById('mobileNav');

  function closeMobileNav() {
    if (mobileMenuToggle) mobileMenuToggle.classList.remove('is-active');
    if (mobileNav) mobileNav.classList.remove('is-active');
  }

  if (mobileMenuToggle && mobileNav) {
    mobileMenuToggle.addEventListener('click', function () {
      mobileMenuToggle.classList.toggle('is-active');
      mobileNav.classList.toggle('is-active');
    });
    mobileNav.addEventListener('click', function (e) {
      if (e.target.closest('.mobile-nav-link')) closeMobileNav();
    });
  }

  /* ==========================================
     4. 站内搜索
     ========================================== */
  var searchOverlay = document.getElementById('searchOverlay');
  var searchToggle = document.getElementById('searchToggle');
  var searchInput = document.getElementById('searchInput');
  var searchResults = document.getElementById('searchResults');
  var searchClose = document.getElementById('searchClose');
  var searchBackdrop = document.getElementById('searchBackdrop');
  var searchData = null;

  function openSearch() {
    if (!searchOverlay) return;
    searchOverlay.hidden = false;
    document.body.style.overflow = 'hidden';
    searchInput.focus();
    if (!searchData) {
      fetch('/search.json')
        .then(function (res) { return res.json(); })
        .then(function (data) { searchData = data; })
        .catch(function () {
          searchResults.innerHTML = '<p class="search-hint">搜索数据加载失败</p>';
        });
    }
  }

  function closeSearch() {
    if (!searchOverlay) return;
    searchOverlay.hidden = true;
    document.body.style.overflow = '';
  }

  function escapeHtml(str) {
    var div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function renderResults(keyword) {
    if (!searchData) return;
    var kw = keyword.trim().toLowerCase();
    if (!kw) {
      searchResults.innerHTML = '<p class="search-hint">输入关键词搜索标题、标签与正文</p>';
      return;
    }

    var matches = searchData.filter(function (post) {
      return post.title.toLowerCase().indexOf(kw) !== -1 ||
        post.text.toLowerCase().indexOf(kw) !== -1 ||
        post.tags.some(function (t) { return t.toLowerCase().indexOf(kw) !== -1; }) ||
        post.categories.some(function (c) { return c.toLowerCase().indexOf(kw) !== -1; });
    }).slice(0, 10);

    if (matches.length === 0) {
      searchResults.innerHTML = '<p class="search-hint">没有找到与「' + escapeHtml(keyword) + '」相关的文章</p>';
      return;
    }

    searchResults.innerHTML = matches.map(function (post) {
      var idx = post.text.toLowerCase().indexOf(kw);
      var snippet = '';
      if (idx !== -1) {
        var start = Math.max(0, idx - 40);
        snippet = (start > 0 ? '…' : '') + post.text.slice(start, idx + 80) + '…';
      } else {
        snippet = post.text.slice(0, 100) + '…';
      }
      return '<a class="search-result-item" href="' + post.url + '">' +
        '<span class="search-result-title">' + escapeHtml(post.title) + '</span>' +
        '<span class="search-result-snippet">' + escapeHtml(snippet) + '</span>' +
        '<span class="search-result-meta">' + post.date +
        (post.tags.length ? ' · ' + escapeHtml(post.tags.slice(0, 3).join(' / ')) : '') + '</span>' +
        '</a>';
    }).join('');
  }

  if (searchToggle) searchToggle.addEventListener('click', openSearch);
  if (searchClose) searchClose.addEventListener('click', closeSearch);
  if (searchBackdrop) searchBackdrop.addEventListener('click', closeSearch);
  if (searchInput) {
    searchInput.addEventListener('input', function () {
      renderResults(searchInput.value);
    });
  }

  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (searchOverlay && searchOverlay.hidden) { openSearch(); } else { closeSearch(); }
    }
    if (e.key === 'Escape' && searchOverlay && !searchOverlay.hidden) {
      closeSearch();
    }
  });

  /* ==========================================
     5. 封面页(PRESS ANY KEY)
     ========================================== */
  var cover = document.getElementById('siteCover');
  if (cover && cover.style.display !== 'none') {
    var entered = false;
    var enterSite = function () {
      if (entered) return;
      entered = true;
      try { sessionStorage.setItem('bv-entered', '1'); } catch (e) {}
      document.documentElement.classList.remove('cover-lock');
      cover.classList.add('is-leaving');
      Rain.resumeAudio(); // 点击即用户手势,雨声可在此启动
      document.removeEventListener('keydown', enterSite);
      setTimeout(function () { cover.remove(); }, 700);
    };
    cover.addEventListener('click', enterSite);
    document.addEventListener('keydown', enterSite);
  }

  /* ==========================================
     5.5 黑五弹窗(数据:source/_data/blackfriday.json)
     每条到 data-end 自动移除;全部过期或过了 hardEnd 就整块移除。
     每位访客每天自动弹一次,之后从左下角胶囊再打开。弹窗在 <main> 外,PJAX 换页不受影响
     ========================================== */
  (function initBlackFriday() {
    var root = document.getElementById('bfRoot');
    if (!root) return;
    var start = Date.parse(root.getAttribute('data-start'));
    var hardEnd = Date.parse(root.getAttribute('data-hard-end'));
    if (!(Date.now() >= start && Date.now() < hardEnd)) { root.remove(); return; }

    var overlay = document.getElementById('bfOverlay');
    var panel = overlay.querySelector('.bf-panel');
    var pill = document.getElementById('bfPill');
    var lastFocus = null;
    var timer = null;
    var seenKey = 'bv-' + (root.getAttribute('data-bf-id') || 'bf') + '-seen';

    function pad(n) { return n < 10 ? '0' + n : '' + n; }
    function today() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

    // 刷新剩余时间,移除过期条目;返回还剩几条
    function refresh() {
      var now = Date.now();
      var live = 0;
      root.querySelectorAll('.bf-item').forEach(function (li) {
        var end = Date.parse(li.getAttribute('data-end'));
        if (!(end > now)) { li.remove(); return; }
        live++;
        var ms = end - now;
        var d = Math.floor(ms / 864e5), h = Math.floor(ms % 864e5 / 36e5), m = Math.floor(ms % 36e5 / 6e4);
        var left = li.querySelector('[data-bf-left]');
        if (left) left.textContent = d > 0 ? '还剩 ' + d + ' 天 ' + h + ' 小时' : (h > 0 ? '还剩 ' + h + ' 小时 ' + m + ' 分' : '还剩 ' + Math.max(m, 1) + ' 分钟');
        li.classList.toggle('is-urgent', ms < 864e5);
      });
      root.querySelectorAll('[data-bf-group]').forEach(function (g) {
        if (!g.querySelector('.bf-item')) g.remove();
      });
      if (!live || now >= hardEnd) { teardown(); return 0; }
      var label = live + ' 项进行中';
      var c1 = document.getElementById('bfCount'); if (c1) c1.textContent = label;
      var c2 = document.getElementById('bfPillCount'); if (c2) c2.textContent = live;
      return live;
    }

    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key !== 'Tab') return;
      var f = panel.querySelectorAll('a[href], button:not([disabled])');
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }

    function open() {
      if (!refresh()) return;
      lastFocus = document.activeElement;
      overlay.hidden = false;
      document.documentElement.classList.add('bf-lock');
      document.addEventListener('keydown', onKey);
      var btn = panel.querySelector('.bf-close');
      if (btn) btn.focus({ preventScroll: true });
      try { localStorage.setItem(seenKey, today()); } catch (e) {}
    }

    function close() {
      if (overlay.hidden) return;
      overlay.hidden = true;
      document.documentElement.classList.remove('bf-lock');
      document.removeEventListener('keydown', onKey);
      if (lastFocus && lastFocus.focus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
      else if (pill && document.contains(pill)) pill.focus({ preventScroll: true });
    }

    function teardown() {
      close();
      if (timer) clearInterval(timer);
      root.remove();
    }

    root.addEventListener('click', function (e) {
      if (e.target.closest('[data-bf-close]')) close();
    });
    pill.addEventListener('click', open);

    if (!refresh()) return;
    root.hidden = false;
    timer = setInterval(refresh, 60000);

    // 每天自动弹一次;首页封面(PRESS ANY KEY)还在时,等进站后再弹
    var seen = null;
    try { seen = localStorage.getItem(seenKey); } catch (e) {}
    if (seen === today()) return;
    var autoOpen = function () { setTimeout(open, 900); };
    var html = document.documentElement;
    if (html.classList.contains('cover-lock')) {
      var mo = new MutationObserver(function () {
        if (!html.classList.contains('cover-lock')) { mo.disconnect(); autoOpen(); }
      });
      mo.observe(html, { attributes: true, attributeFilter: ['class'] });
    } else {
      autoOpen();
    }
  })();

  /* ==========================================
     6. 每页初始化(首次载入与每次 PJAX 换页后都会执行)
     ========================================== */
  var pageObservers = [];

  /* ==========================================
     液态玻璃(2026-09-24)
     顶栏、导航、分段切换、天梯行共用一套"玻璃":
     每个 .lg 元素按自身尺寸与形状逐像素生成一张位移贴图 —— 有向距离场(SDF)给出离边缘多远、法线朝哪,
     边缘"斜面"里的背景沿法线向内取样,于是背后的格线、logo 在玻璃边缘被弯折;按钮类再做 RGB 三通道色散。
     只有 Chromium 支持 backdrop-filter: url(#svg);其他浏览器与"减少透明度"用户由 CSS 兜底为磨砂 + 高光。
     ⚠ 坑:祖先带 filter / clip-path / opacity<1 / mask 会成为 Backdrop Root,玻璃只看得到容器内部,
       整块变成一层蒙版(预览 v1 就栽在外层 filter: drop-shadow 上)。玻璃的祖先链上不要放这些属性。
     参考实现与调参记录:.claude/skills/update-site-data/reference/glass-demo/
     ========================================== */
  var LG = (function () {
    var NS = 'http://www.w3.org/2000/svg';
    var UA = navigator.userAgent;
    var mq = function (q) { return window.matchMedia && window.matchMedia(q).matches; };
    var ON = /Chrome\/\d/.test(UA) && !/Firefox\//.test(UA) && !mq('(prefers-reduced-transparency: reduce)');
    // 低配设备:大面积的行(data-lg-heavy)只做磨砂 —— 滚动时每一帧都要重算折射
    var LITE = (navigator.hardwareConcurrency || 8) <= 4;
    var defs = null, cache = {}, uid = 0, watched = [];
    var CM = ['1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0',
              '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0',
              '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0'];

    function ensureDefs() {
      if (defs) return;
      var svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('aria-hidden', 'true');
      svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
      svg.innerHTML = '<defs></defs>' +
        // 天梯重排时水印的"液体扭曲":噪声位移,强度由 jelly() 在 0 → 峰值 → 0 之间推
        '<filter id="lgJelly" x="-30%" y="-30%" width="160%" height="160%">' +
        '<feTurbulence type="fractalNoise" baseFrequency="0.018 0.045" numOctaves="2" seed="7" result="n"/>' +
        '<feDisplacementMap id="lgJellyMap" in="SourceGraphic" in2="n" scale="0" xChannelSelector="R" yChannelSelector="G"/></filter>';
      document.body.appendChild(svg);
      defs = svg.querySelector('defs');
    }

    function sdf(x, y, hw, hh, shape, rad) {
      var qx, qy;
      if (shape === 'pill' || shape === 'round') {
        var r = shape === 'pill' ? Math.min(hh, hw) : Math.min(rad, hh, hw);
        qx = Math.abs(x) - (hw - r); qy = Math.abs(y) - (hh - r);
        return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
      }
      qx = Math.abs(x) - hw; qy = Math.abs(y) - hh;
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0);
    }

    function buildMap(w, h, shape, bevel, rad) {
      var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      var ctx = cv.getContext('2d'), img = ctx.createImageData(w, h), D = img.data;
      var hw = w / 2, hh = h / 2, e = 0.75;
      for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
        var px = x + 0.5 - hw, py = y + 0.5 - hh, d = sdf(px, py, hw, hh, shape, rad), dx = 0, dy = 0;
        if (d < 0 && -d < bevel) {
          var m = Math.pow(1 + d / bevel, 2.2);   // 越靠边位移越大
          var gx = sdf(px + e, py, hw, hh, shape, rad) - sdf(px - e, py, hw, hh, shape, rad);
          var gy = sdf(px, py + e, hw, hh, shape, rad) - sdf(px, py - e, hw, hh, shape, rad);
          var len = Math.hypot(gx, gy) || 1;
          dx = -gx / len * m; dy = -gy / len * m;  // 沿法线向内取样
        }
        var i = (y * w + x) * 4;
        D[i] = 128 + dx * 127; D[i + 1] = 128 + dy * 127; D[i + 2] = 128; D[i + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      return cv.toDataURL();
    }

    function makeFilter(id) {
      var f = document.createElementNS(NS, 'filter');
      f.id = id;
      f.setAttribute('x', 0); f.setAttribute('y', 0);
      f.setAttribute('filterUnits', 'userSpaceOnUse');
      f.setAttribute('primitiveUnits', 'userSpaceOnUse');
      f.setAttribute('color-interpolation-filters', 'sRGB');
      defs.appendChild(f);
      return f;
    }

    function fillFilter(f, w, h, shape, bevel, S, chroma, rad) {
      var html = '<feImage x="0" y="0" width="' + w + '" height="' + h + '" preserveAspectRatio="none" href="' +
                 buildMap(w, h, shape, bevel, rad) + '" result="map"/>';
      if (chroma) {   // 三通道各自位移 → 边缘一圈细彩边
        ['r', 'g', 'b'].forEach(function (ch, k) {
          html += '<feDisplacementMap in="SourceGraphic" in2="map" scale="' + (S * [1, 0.92, 0.84][k]) +
                  '" xChannelSelector="R" yChannelSelector="G" result="d' + ch + '"/>' +
                  '<feColorMatrix in="d' + ch + '" type="matrix" values="' + CM[k] + '" result="' + ch + '"/>';
        });
        html += '<feBlend in="r" in2="g" mode="screen" result="rg"/><feBlend in="rg" in2="b" mode="screen"/>';
      } else {        // 单通道:省三分之二的计算,用在大面积的行上
        html += '<feDisplacementMap in="SourceGraphic" in2="map" scale="' + S + '" xChannelSelector="R" yChannelSelector="G"/>';
      }
      f.setAttribute('width', w); f.setAttribute('height', h);
      f.innerHTML = html;
    }

    function apply(el) {
      if (!el.isConnected) return;
      var w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
      if (w < 4 || h < 4) return;
      var d = el.dataset, shape = d.lgShape || 'rect';
      var bevel = parseFloat(d.lgBevel) || Math.min(h * 0.5, 20);
      var S = parseFloat(d.lgScale) || 34, blur = d.lgBlur || '1', chroma = d.lgChroma !== '0';
      var rad = parseFloat(d.lgRadius) || 20;
      var key = [w, h, shape, bevel, S, chroma ? 1 : 0, rad].join('|');
      if (el._lgKey === key) return;
      el._lgKey = key;
      if (!ON || (LITE && d.lgHeavy)) return;      // 交给 CSS 的磨砂兜底
      ensureDefs();
      var id;
      if (d.lgOwn) {   // 透镜:滑动时宽度逐帧在变,用自己的滤镜原地更新,别塞进缓存
        id = el._lgOwnId || (el._lgOwnId = 'lgo' + (++uid));
        fillFilter(document.getElementById(id) || makeFilter(id), w, h, shape, bevel, S, chroma, rad);
      } else {         // 同尺寸同参数共用一张贴图:天梯 20 行只算一次
        id = cache[key];
        if (!id) { id = cache[key] = 'lg' + (++uid); fillFilter(makeFilter(id), w, h, shape, bevel, S, chroma, rad); }
      }
      el.style.backdropFilter = 'url(#' + id + ') blur(' + blur + 'px) saturate(1.8) brightness(1.03)';
    }

    var ro = 'ResizeObserver' in window ? new ResizeObserver(function (es) {
      es.forEach(function (e) { apply(e.target); });
    }) : null;

    function watch(el) {
      apply(el);
      if (!ro || el._lgWatched) return;
      el._lgWatched = true;
      ro.observe(el);
      watched.push(el);
      // 天梯每次重排都会重建行,把已经离开页面的旧元素放掉
      if (watched.length > 80) {
        watched = watched.filter(function (x) {
          if (x.isConnected) return true;
          ro.unobserve(x); return false;
        });
      }
    }

    /* 分段切换:在容器里垫一块玻璃透镜,跟着 .is-active 走。
       用 MutationObserver 盯 class 变化,不管是谁切的(点击、PJAX 同步、脚本初始化)透镜都会跟过去 */
    function seg(box, itemSel) {
      if (!box || box._lgSeg) return;
      box._lgSeg = true;
      box.classList.add('lg', 'lg-seg');
      box.dataset.lgShape = 'pill';
      var lens = document.createElement('span');
      lens.className = 'lg-lens';
      lens.setAttribute('aria-hidden', 'true');
      lens.innerHTML = '<span class="lg-lens-body lg" data-lg-shape="pill" data-lg-scale="40" data-lg-blur="0" data-lg-bevel="999" data-lg-own="1"></span>';
      box.insertBefore(lens, box.firstChild);
      var cur = null;

      function place(t, animate) {
        if (!t) { lens.classList.add('is-empty'); return; }
        lens.classList.remove('is-empty');
        if (!animate) lens.classList.add('no-anim');
        lens.style.setProperty('--x', t.offsetLeft + 'px');
        lens.style.setProperty('--y', t.offsetTop + 'px');
        lens.style.setProperty('--w', t.offsetWidth + 'px');
        lens.style.setProperty('--h', t.offsetHeight + 'px');
        if (!animate) { void lens.offsetWidth; lens.classList.remove('no-anim'); return; }
        lens.classList.remove('is-moving'); void lens.offsetWidth; lens.classList.add('is-moving');
      }
      function sync(animate) {
        var t = box.querySelector(itemSel + '.is-active');
        if (t === cur) return;
        var had = !!cur;
        cur = t;
        place(t, animate && had);
      }

      sync(false);
      new MutationObserver(function () {
        if (lens.parentNode !== box) box.insertBefore(lens, box.firstChild);  // 被别处的 innerHTML 冲掉了就放回去
        sync(true);
      })
        .observe(box, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
      // 导航点下去就先滑过去,不等 PJAX 取回新页面
      box.addEventListener('click', function (e) {
        var t = e.target.closest(itemSel);
        if (t && t !== cur && box.contains(t)) { cur = t; place(t, true); }
      });
      if (ro) new ResizeObserver(function () { if (cur) place(cur, false); }).observe(box);
      watch(box);
      watch(lens.firstChild);
    }

    /* 水印液体扭曲:0 → 22 → 0,约 800ms。容器挂 .lg-jelly 期间 CSS 给水印套上 #lgJelly 滤镜 */
    var jellyRaf = 0;
    function jelly(box) {
      if (!box || mq('(prefers-reduced-motion: reduce)')) return;
      ensureDefs();
      var map = document.getElementById('lgJellyMap'), t0 = performance.now();
      cancelAnimationFrame(jellyRaf);
      box.classList.remove('lg-jelly'); void box.offsetWidth; box.classList.add('lg-jelly');
      (function step(t) {
        var p = Math.min((t - t0) / 800, 1);
        map.setAttribute('scale', (Math.sin(p * Math.PI) * 22 * (1 - p * 0.35)).toFixed(2));
        if (p < 1) jellyRaf = requestAnimationFrame(step);
        else { map.setAttribute('scale', 0); box.classList.remove('lg-jelly'); }
      })(t0);
    }

    return { watch: watch, seg: seg, jelly: jelly };
  })();

  /* 把玻璃挂到当前页面的组件上。幂等:PJAX 换页后重复调用只会处理新出现的元素 */
  function initGlass() {
    // 顶栏:玻璃垫在一层独立的子元素上,而不是顶栏本身 —— 顶栏若自带背景滤镜,会成为导航玻璃的 Backdrop Root,
    // 导航就只看得到顶栏内部。手机菜单同理,它在顶栏里面,只做 CSS 磨砂,不做折射
    var hdr = document.getElementById('siteHeader');
    if (hdr && !hdr._lgInit) {
      hdr._lgInit = true;
      var layer = document.createElement('span');
      layer.className = 'site-header-glass lg';
      layer.setAttribute('aria-hidden', 'true');
      layer.dataset.lgBevel = '14'; layer.dataset.lgScale = '44'; layer.dataset.lgBlur = '1.2';
      hdr.insertBefore(layer, hdr.firstChild);
      LG.watch(layer);
    }
    LG.seg(document.getElementById('siteNav'), '.nav-link');
    document.querySelectorAll('[data-lg-seg]').forEach(function (b) { LG.seg(b, 'button'); });
    // 天梯下方的说明与来源:和模型行同一种玻璃,不再用边框框起来。
    // 面板里是整段文字,所以折射更弱、模糊更重,背后的演草纸格线不抢字
    document.querySelectorAll('#rankingsApp .rk-notes > .rk-fold, #rankingsApp .rk-notes > .rk-note').forEach(function (el) {
      if (el._lgInit) return;
      el._lgInit = true;
      el.classList.add('lg', 'lg-panel');
      el.dataset.lgShape = 'round'; el.dataset.lgRadius = '20';
      el.dataset.lgChroma = '0'; el.dataset.lgScale = '24'; el.dataset.lgBevel = '18'; el.dataset.lgBlur = '4';
      LG.watch(el);
    });
  }

  function initPage() {
    initGlass();
    // 断开上一页遗留的观察器
    pageObservers.forEach(function (o) { o.disconnect(); });
    pageObservers = [];

    // --- 滚动入场动画 ---
    var animatedElements = document.querySelectorAll('.animate-on-scroll:not(.is-visible)');
    if ('IntersectionObserver' in window && animatedElements.length > 0) {
      var observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            var parent = entry.target.parentElement;
            if (parent) {
              var siblings = parent.querySelectorAll('.animate-on-scroll');
              var index = Array.prototype.indexOf.call(siblings, entry.target);
              entry.target.style.transitionDelay = (Math.min(index, 6) * 0.06) + 's';
            }
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      }, { threshold: 0.1, rootMargin: '0px 0px -40px 0px' });

      animatedElements.forEach(function (el) { observer.observe(el); });
      pageObservers.push(observer);
    } else {
      animatedElements.forEach(function (el) { el.classList.add('is-visible'); });
    }

    var postBody = document.querySelector('.post-body');
    isPostPage = postBody !== null;
    if (progressBar) {
      progressBar.style.display = isPostPage ? '' : 'none';
      progressBar.style.width = '0';
    }

    if (postBody) {
      // --- 外链新窗口打开 ---
      postBody.querySelectorAll('a[href^="http"]').forEach(function (link) {
        if (!link.getAttribute('target')) {
          link.setAttribute('target', '_blank');
          link.setAttribute('rel', 'noopener noreferrer');
        }
      });

      // --- 代码块:复制按钮 + 语言标签 ---
      postBody.querySelectorAll('pre').forEach(function (pre) {
        if (pre.parentElement && pre.parentElement.classList.contains('code-block')) return;
        var code = pre.querySelector('code');
        if (!code) return;

        var wrapper = document.createElement('div');
        wrapper.className = 'code-block';
        pre.parentNode.insertBefore(wrapper, pre);
        wrapper.appendChild(pre);

        var lang = '';
        code.classList.forEach(function (cls) {
          if (cls !== 'hljs' && cls !== 'highlight' && !lang) lang = cls;
        });

        var bar = document.createElement('div');
        bar.className = 'code-block-bar';
        bar.innerHTML = '<span class="code-lang">' + (lang || 'code') + '</span>';

        var btn = document.createElement('button');
        btn.className = 'code-copy';
        btn.type = 'button';
        btn.textContent = '复制';
        btn.addEventListener('click', function () {
          navigator.clipboard.writeText(code.innerText).then(function () {
            btn.textContent = '已复制';
            btn.classList.add('is-copied');
            setTimeout(function () {
              btn.textContent = '复制';
              btn.classList.remove('is-copied');
            }, 1500);
          });
        });
        bar.appendChild(btn);
        wrapper.insertBefore(bar, pre);
      });

      // --- 移动端目录:点完链接自动收起,否则展开的目录会盖住刚跳到的标题 ---
      var mobileToc = document.querySelector('.mobile-toc');
      if (mobileToc) {
        mobileToc.addEventListener('click', function (e) {
          if (e.target.closest('.toc-list-link')) mobileToc.open = false;
        });
      }

      // --- 目录点击跳转 ---
      // hexo 的 toc() 生成的是 URL 编码的 href(#%E4%B8%80...),
      // 而 marked 渲染的标题 id 是未编码中文,浏览器匹配不上导致完全不跳转。
      // 这里手动解码后定位,并让开固定顶栏的高度。
      function scrollToHeading(rawHash, push) {
        var id;
        try { id = decodeURIComponent(rawHash.replace(/^#/, '')); } catch (e) { id = rawHash.replace(/^#/, ''); }
        var el = document.getElementById(id) || document.getElementById(rawHash.replace(/^#/, ''));
        if (!el) return false;
        var headerH = (siteHeader ? siteHeader.getBoundingClientRect().height : 52) + 16;
        var top = el.getBoundingClientRect().top + window.scrollY - headerH;
        var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        window.scrollTo({ top: Math.max(0, top), behavior: reduce ? 'auto' : 'smooth' });
        if (push) history.replaceState(null, '', rawHash);
        return true;
      }

      document.querySelectorAll('.toc-list-link, .mobile-toc a[href^="#"]').forEach(function (a) {
        if (a.dataset.tocBound) return;
        a.dataset.tocBound = '1';
        a.addEventListener('click', function (e) {
          var href = a.getAttribute('href') || '';
          if (href.charAt(0) !== '#') return;
          if (scrollToHeading(href, true)) {
            e.preventDefault();
            // 移动端点完目录自动收起,免得挡住内容
            var det = a.closest('details.mobile-toc');
            if (det) det.open = false;
          }
        });
      });

      // 带 hash 直接访问时,同样需要手动定位
      if (location.hash) {
        setTimeout(function () { scrollToHeading(location.hash, false); }, 60);
      }

      // --- 目录滚动高亮 (Scroll Spy) ---
      var tocLinks = document.querySelectorAll('.toc-list-link');
      if (tocLinks.length > 0 && 'IntersectionObserver' in window) {
        var headings = postBody.querySelectorAll('h2[id], h3[id], h4[id]');
        var linkMap = {};
        tocLinks.forEach(function (link) {
          var id = decodeURIComponent((link.getAttribute('href') || '').replace('#', ''));
          if (id) linkMap[id] = link;
        });

        var activeLink = null;
        var spy = new IntersectionObserver(function (entries) {
          entries.forEach(function (entry) {
            if (entry.isIntersecting) {
              var link = linkMap[entry.target.id];
              if (link) {
                if (activeLink) activeLink.classList.remove('active');
                link.classList.add('active');
                activeLink = link;
              }
            }
          });
        }, { rootMargin: '-64px 0px -70% 0px' });

        headings.forEach(function (h) { spy.observe(h); });
        pageObservers.push(spy);
      }
    }

    initRankings();
    initAdvisor();
    placeTermTips();
    initExpiry();
    onScroll();
  }

  /* ==========================================
     6.56 即将变价面板
     剩余天数必须在访客的浏览器里算:页面是静态构建的,
     若在构建时写死"还有 53 天",一周后再打开就错了一周。
     已过期的条目不隐藏,而是标成「已过 N 天 · 待复核」——
     悄悄消失会让人以为那件事没发生过。
     ========================================== */
  function initExpiry() {
    var box = document.getElementById('rkExpiry');
    if (!box) return;
    var now = new Date();
    // 两边都用「本地年月日」换成 UTC 零点,相减得到的就是纯天数,不受时区和夏令时影响
    var today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    box.querySelectorAll('.rk-expiry-item').forEach(function (li) {
      var p = (li.getAttribute('data-date') || '').split('-').map(Number);
      if (p.length !== 3) return;
      var d = Math.round((Date.UTC(p[0], p[1] - 1, p[2]) - today) / 864e5);
      var el = li.querySelector('.rk-expiry-days');
      li.classList.remove('is-soon', 'is-near', 'is-far', 'is-past');
      if (d < 0) {
        el.textContent = '已过 ' + (-d) + ' 天';
        li.classList.add('is-past');
      } else if (d === 0) {
        el.textContent = '今天';
        li.classList.add('is-soon');
      } else {
        el.textContent = '还有 ' + d + ' 天';
        li.classList.add(d <= 30 ? 'is-soon' : (d <= 90 ? 'is-near' : 'is-far'));
      }
    });
    // 手机上只露最近 3 条(CSS 控制),其余点按钮展开 —— 7 条全摊开要翻一屏多才到天梯
    var more = box.querySelector('.rk-expiry-more');
    if (more) more.addEventListener('click', function () {
      var open = box.classList.toggle('is-open');
      more.setAttribute('aria-expanded', open ? 'true' : 'false');
      more.firstElementChild.textContent = more.getAttribute(open ? 'data-less' : 'data-more');
    });
  }

  /* ==========================================
     6.55 术语气泡对齐
     气泡是 ::after，absolute + left:0，宽 340px。锚点靠右时它会顶出视口右缘：
     弹出时文字被截，而且它虽然 hidden 却照样计入 scrollWidth，
     整页因此常驻一条多余的横向滚动条。按锚点实际位置翻到 right:0，两个问题一起解决。
     ========================================== */
  var TIP_MAX_W = 340;

  function placeTip(el) {
    var vw = document.documentElement.clientWidth;
    var r = el.getBoundingClientRect();
    // 面板隐藏、还没布局的元素量出来全是 0，拿它判方向只会判反
    if (!r.width && !r.height) return;
    var tipW = Math.min(TIP_MAX_W, vw * 0.8); // 跟 CSS 的 max-width: min(340px, 80vw) 同一口径
    var fitsLeft = r.left + tipW <= vw - 12;  // 维持 left:0，气泡向右展开
    var fitsRight = r.right - tipW >= 12;     // 改 right:0，气泡向左展开
    // 两边都放不下就不翻：翻了反而会被左边缘裁掉，比向右溢出更难读
    el.classList.toggle('tip-flip', !fitsLeft && fitsRight);
  }

  function placeTermTips() {
    document.querySelectorAll('.term-tip').forEach(placeTip);
  }

  // 初始那一遍只是为了按掉幽灵滚动条。字体加载、栏宽变化、PJAX 换页都会让
  // 当时的测量过期，所以气泡真要弹出来之前再量一次，才能保证方向是对的。
  document.addEventListener('pointerover', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('.term-tip') : null;
    if (t) placeTip(t);
  });
  document.addEventListener('focusin', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('.term-tip') : null;
    if (t) placeTip(t);
  });

  var tipResizeTimer = null;
  window.addEventListener('resize', function () {
    if (tipResizeTimer) clearTimeout(tipResizeTimer);
    tipResizeTimer = setTimeout(placeTermTips, 150);
  });

  /* ==========================================
     6.6 选购助手(/advisor/)
     五步问卷 → 规则过滤 + 加权匹配 → 结果卡
     ========================================== */
  function initAdvisor() {
    var app = document.getElementById('advApp');
    if (!app || app.dataset.ready) return;
    app.dataset.ready = '1';

    var DATA;
    try {
      DATA = JSON.parse(document.getElementById('advisorData').textContent);
    } catch (e) { return; }

    var PLANS = DATA.plans;

    // 用途 → 能力维度键
    var QUESTIONS = [
      {
        id: 'use', multi: true, title: '你主要拿 AI 做什么?', hint: '可多选,决定看重哪方面能力',
        options: [
          { v: 'coding', label: '写代码 / 做网站或 App', desc: '编程、调试、重构' },
          { v: 'writing', label: '写文章、报告、邮件', desc: '内容创作与润色' },
          { v: 'research', label: '查资料、读论文或长文档', desc: '检索、总结、理解长文' },
          { v: 'data', label: '做表格、分析数据、画图表', desc: '数据处理与可视化' },
          { v: 'finance', label: '金融分析 / 量化研究', desc: '读财报、写回测代码、风控建模(仅工具,非投资建议)' },
          { v: 'daily', label: '日常问答、学习、翻译', desc: '通用助手' }
        ]
      },
      {
        id: 'usage', title: '你大概每天用多久?', hint: '这一问最关键——它决定你需要多大的额度',
        options: [
          { v: 'light', label: '偶尔用一下', desc: '每周几次,每次几个问题' },
          { v: 'medium', label: '每天用一会儿', desc: '半小时以内' },
          { v: 'heavy', label: '每天离不开', desc: '几个小时,是主力工具' },
          { v: 'extreme', label: '挂着让它自动干活', desc: '长任务代理,一跑几小时' }
        ]
      },
      {
        id: 'rhythm', title: '你的使用节奏是哪种?', hint: '这决定「包月」还是「按量」更划算',
        options: [
          { v: 'steady', label: '每天都用,比较平均', desc: '天天要干活,用量稳定' },
          { v: 'burst', label: '阶段性集中猛用', desc: '几天赶一个大项目,之后闲很久' },
          { v: 'occasional', label: '想起来才用', desc: '没有规律,偶尔一次' }
        ]
      },
      {
        id: 'region', title: '你主要在哪用?', hint: '影响是否需要代理',
        options: [
          { v: 'cn', label: '国内网络为主', desc: '希望直连、不折腾' },
          { v: 'global', label: '海外 / 有稳定代理', desc: '不受限制' },
          { v: 'any', label: '都行', desc: '不作为筛选条件' }
        ]
      },
      {
        id: 'prefs', multi: true, optional: true, title: '有什么特别在意的?', hint: '可多选,也可以跳过',
        options: [
          { v: 'chinese', label: '中文表现要好' },
          { v: 'openweight', label: '要能自己部署 / 数据不外传' },
          { v: 'ide', label: '要有编辑器插件(写代码用)' },
          { v: 'multimodal', label: '要能处理图片、视频' },
          { v: 'longdoc', label: '要能读超长文档' }
        ]
      }
    ];

    // 用量档 → 月 token 量级
    var USAGE_TOKENS = { light: 8000000, medium: 30000000, heavy: 120000000, extreme: 350000000 };
    var USAGE_LABEL = { light: '轻度', medium: '中度', heavy: '重度', extreme: '极重度' };

    var state = { step: 0, answers: {}, calcTokens: null };

    var quizEl = document.getElementById('advQuiz');
    var resultEl = document.getElementById('advResult');
    var calcEl = document.getElementById('advCalc');
    var barEl = document.getElementById('advProgressBar');
    var textEl = document.getElementById('advProgressText');

    // 恢复上次作答
    try {
      var saved = sessionStorage.getItem('bv-advisor');
      if (saved) state.answers = JSON.parse(saved) || {};
    } catch (e) {}

    function save() {
      try { sessionStorage.setItem('bv-advisor', JSON.stringify(state.answers)); } catch (e) {}
    }

    function updateProgress() {
      var pct = Math.min(100, (state.step / QUESTIONS.length) * 100);
      barEl.style.width = pct + '%';
      textEl.textContent = state.step >= QUESTIONS.length
        ? '完成'
        : ('0' + (state.step + 1)).slice(-2) + ' / 0' + QUESTIONS.length;
    }

    function renderQuestion() {
      updateProgress();
      if (state.step >= QUESTIONS.length) {
        quizEl.innerHTML = '';
        calcEl.hidden = false;
        renderResult();
        return;
      }
      calcEl.hidden = true;
      resultEl.hidden = true;

      var q = QUESTIONS[state.step];
      var cur = state.answers[q.id];
      var html = '<div class="adv-q">' +
        '<p class="adv-q-index">Q' + (state.step + 1) + '</p>' +
        '<h2 class="adv-q-title">' + q.title + '</h2>' +
        '<p class="adv-q-hint">' + q.hint + '</p>' +
        '<div class="adv-opts">';

      q.options.forEach(function (o) {
        var active = q.multi
          ? (cur || []).indexOf(o.v) !== -1
          : cur === o.v;
        html += '<button type="button" class="adv-opt' + (active ? ' is-on' : '') + '" data-v="' + o.v + '">' +
          '<span class="adv-opt-label">' + o.label + '</span>' +
          (o.desc ? '<span class="adv-opt-desc">' + o.desc + '</span>' : '') +
          '</button>';
      });

      html += '</div><div class="adv-nav">' +
        (state.step > 0 ? '<button type="button" class="adv-btn adv-back">← 上一题</button>' : '') +
        (q.multi || q.optional ? '<button type="button" class="adv-btn adv-next">' + (q.optional ? '跳过 / 下一步 →' : '下一步 →') + '</button>' : '') +
        '</div></div>';

      quizEl.innerHTML = html;

      quizEl.querySelectorAll('.adv-opt').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var raw = btn.dataset.v;
          var val = /^\d+$/.test(raw) ? +raw : raw;
          if (q.multi) {
            var arr = state.answers[q.id] || [];
            var i = arr.indexOf(val);
            if (i === -1) { arr.push(val); } else { arr.splice(i, 1); }
            state.answers[q.id] = arr;
            btn.classList.toggle('is-on');
            save();
          } else {
            state.answers[q.id] = val;
            save();
            state.step++;
            renderQuestion();
          }
        });
      });

      var backBtn = quizEl.querySelector('.adv-back');
      if (backBtn) backBtn.addEventListener('click', function () { state.step--; renderQuestion(); });
      var nextBtn = quizEl.querySelector('.adv-next');
      if (nextBtn) nextBtn.addEventListener('click', function () { state.step++; renderQuestion(); });
    }

    /* ---------- 费用计算 ----------
       按量付费:按输入 70% / 输出 30% 的典型比例估算实际月账单
       订阅制:固定月费 */
    function monthlyCost(plan, need) {
      if (!plan.payg) return plan.price;
      var mTok = need / 1000000;
      return mTok * (plan.priceIn * 0.7 + plan.priceOut * 0.3);
    }

    /* 站点面向中文读者,费用一律「美元 + 人民币折算」双显。
       折算值带 ≈,避免被当成官方定价;汇率取共享的 FX(实时优先,失败回落内置值)。 */
    function cnyTail(usd) {
      if (!usd || usd <= 0) return '';
      var v = usd * FX.rate;
      return ' ≈¥' + (v >= 1000 ? Math.round(v).toLocaleString('en-US')
                    : v >= 10   ? v.toFixed(0)
                                : v.toFixed(1));
    }

    function fmtCost(c) {
      if (c === 0) return '免费';
      if (c < 1) return '< $1';
      return '$' + (c < 10 ? c.toFixed(1) : Math.round(c)) + cnyTail(c);
    }

    /* ---------- 推荐算法 ---------- */
    function score(plan) {
      var a = state.answers;
      var reasons = [], why = [];

      // 硬性过滤(不再按预算过滤——费用在结果里如实列出,由用户自己权衡)
      if (a.region === 'cn' && plan.tags.indexOf('cn-direct') === -1) return null;
      var prefs = a.prefs || [];
      if (prefs.indexOf('openweight') !== -1 && plan.tags.indexOf('openweight') === -1) return null;

      var need = state.calcTokens || USAGE_TOKENS[a.usage] || 30000000;
      var rhythm = a.rhythm || 'steady';
      var cost = monthlyCost(plan, need);

      // 1) 用量与节奏匹配 40 分
      var quotaScore, ratio = need / plan.tokens;
      if (plan.payg) {
        // 按量付费:没有窗口限制,爆发期不会被卡;闲置期不花钱
        if (rhythm === 'burst') {
          quotaScore = 40;
          why.push('没有额度窗口限制,爆发期可以连续猛跑不被卡');
        } else if (rhythm === 'occasional') {
          quotaScore = 38;
          why.push('不用时一分钱不花,偶尔用最划算');
        } else {
          quotaScore = 30;
          reasons.push('每天稳定使用的话,包月订阅通常比按量更省');
        }
      } else if (ratio > 1.15) {
        quotaScore = Math.max(4, 40 - (ratio - 1) * 45);
        reasons.push('额度可能不够用,月中容易撞墙');
      } else if (ratio >= 0.55) {
        quotaScore = 40;
        why.push('额度与你的用量高度匹配,几乎不浪费');
      } else if (ratio >= 0.2) {
        // 额度充裕本身不是缺点(是否"买贵了"由下面的单位成本项判断)
        quotaScore = 38;
        why.push('额度充裕,还有很大余量');
      } else {
        quotaScore = 30;
        reasons.push('额度远超你的需要,如果不打算加量,买小一档更划算');
      }

      // 节奏修正:订阅制在爆发/偶尔使用场景下有结构性缺陷
      if (!plan.payg && plan.price > 0) {
        if (rhythm === 'burst') {
          // 小额度订阅在爆发期会被 5 小时窗口卡住;大额度订阅反而是爆发期的稳妥选择
          if (plan.tokens < 100000000) {
            quotaScore -= 10;
            reasons.push('爆发期集中猛用时,额度窗口容易把你卡住');
          } else {
            quotaScore += 6;
            why.push('额度大,爆发期扛得住,且月费固定不会超支');
          }
        } else if (rhythm === 'occasional') {
          quotaScore -= 8;
          reasons.push('不用的月份月费照扣');
        }
      }

      // 金融/量化场景:准确性远比省钱重要(一个错数字的代价 >> 订阅差价)
      var uses = (a.use && a.use.length) ? a.use : ['daily'];
      var isFinance = uses.indexOf('finance') !== -1;
      var capWeight = isFinance ? 42 : 30;
      var costWeight = isFinance ? 12 : 20;

      // 2) 能力匹配(默认 30 分;金融场景 42 分)
      var capSum = 0;
      uses.forEach(function (u) { capSum += (plan.caps[u] || 60); });
      var capAvg = capSum / uses.length;
      var capScore = (capAvg / 100) * capWeight;
      if (capAvg >= 85) why.push('在你选的用途上是第一梯队水平');
      else if (capAvg < 65) reasons.push('在你选的用途上只能算够用');
      if (isFinance && capAvg < 75) reasons.push('金融数据分析要求高准确性,该方案在此项并非最强');

      // 3) 花得值不值(默认 20 分;金融场景降为 12 分)
      var effPrice = cost > 0 ? cost / (need / 1000000) : 0;
      var costRatio;
      if (cost === 0) { costRatio = 1; why.push('完全免费'); }
      else if (effPrice <= 0.2) { costRatio = 1; why.push('单位成本极低,同等花费下用量最大'); }
      else if (effPrice <= 0.6) costRatio = 0.8;
      else if (effPrice <= 1.5) costRatio = 0.55;
      else if (effPrice <= 4) costRatio = 0.3;
      else { costRatio = 0.1; reasons.push('单位成本偏高,预算敏感的话要算清楚'); }
      var costScore = costRatio * costWeight;

      // 4) 偏好加成 10 分
      var prefHit = 0;
      prefs.forEach(function (p) { if (plan.tags.indexOf(p) !== -1) prefHit++; });
      var prefScore = prefs.length ? (prefHit / prefs.length) * 10 : 7;
      if (prefs.length && prefHit === prefs.length) why.push('满足你提出的全部特殊要求');

      return {
        plan: plan,
        total: Math.round(Math.max(0, quotaScore) + capScore + costScore + prefScore),
        why: why,
        cons: reasons.concat([plan.cons]),
        need: need,
        cost: cost,
        effPrice: effPrice
      };
    }

    function fmtTok(n) {
      if (n >= 100000000) return (n / 100000000).toFixed(1) + ' 亿';
      return Math.round(n / 10000) + ' 万';
    }

    function brandIco(b) { return '<span class="rk-ico b-' + b + '"></span>'; }

    function renderResult() {
      var ranked = PLANS.map(score).filter(Boolean).sort(function (x, y) { return y.total - x.total; });
      resultEl.hidden = false;

      if (!ranked.length) {
        resultEl.innerHTML = '<div class="adv-empty">// 没有完全符合条件的方案——通常是「预算太低 + 要求太多」。试试放宽预算,或取消「必须自己部署」这类硬性要求。</div>';
        return;
      }

      var top = ranked[0], alts = ranked.slice(1, 4);
      var a = state.answers;
      var RHYTHM_LABEL = { steady: '每天稳定使用', burst: '阶段性集中猛用', occasional: '想起来才用' };

      function priceTag(r) {
        if (r.plan.payg) return '按量付费 · 预估 ' + fmtCost(r.cost) + '/月';
        if (r.plan.price === 0) return '免费';
        return '$' + r.plan.price + cnyTail(r.plan.price) + ' / 月';
      }

      // 选了金融用途时,置顶合规提示
      var html = '';
      if ((a.use || []).indexOf('finance') !== -1) {
        html += '<div class="adv-fin-notice">' +
          '<p class="adv-fin-title">⚠ 关于金融用途的重要说明</p>' +
          '<ul>' +
            '<li>以下推荐的是<strong>做研究与分析的工具</strong>(读财报、写回测代码、处理数据),<strong>不是投资建议,也不推荐任何证券标的</strong>。</li>' +
            '<li><strong>AI 会编造财务数据。</strong>实测显示,面对不完整的源文档时,六个主流模型中有四个会<strong>凭空生成看似合理的数字</strong>。任何 AI 给出的财务数据都必须回原始文件核对。</li>' +
            '<li>在中国,未经证监会批准从事证券投资咨询业务属违法行为。<strong>本站不提供、也不评测任何"荐股"类服务</strong>。</li>' +
            '<li>回测结果不代表未来收益;把 AI 输出直接接入实盘交易,风险由使用者自负。</li>' +
          '</ul>' +
          '<p class="adv-fin-more">详见:<a href="/2026/07/27/ai-finance-pitfalls/">《AI 做金融分析的三个致命陷阱》</a></p>' +
        '</div>';
      }

      html += '<div class="adv-card adv-card-top">' +
        '<div class="adv-card-badge">⭐ 最推荐</div>' +
        '<div class="adv-card-head">' + brandIco(top.plan.brand) +
          '<div><a class="adv-card-name" href="' + top.plan.url + '" target="_blank" rel="noopener">' +
          top.plan.platform + ' ' + top.plan.tier + '</a>' +
          '<span class="adv-card-price">' + priceTag(top) + '</span></div>' +
          '<div class="adv-match"><svg viewBox="0 0 36 36" class="adv-ring"><path class="adv-ring-bg" d="M18 2.5a15.5 15.5 0 1 1 0 31 15.5 15.5 0 0 1 0-31"/>' +
          '<path class="adv-ring-fg" style="stroke-dasharray:' + top.total + ',100" d="M18 2.5a15.5 15.5 0 1 1 0 31 15.5 15.5 0 0 1 0-31"/></svg>' +
          '<span class="adv-match-num">' + top.total + '</span><span class="adv-match-label">匹配</span></div>' +
        '</div>' +
        '<div class="adv-card-body">' +
          '<div class="adv-block"><p class="adv-block-title">// 为什么是它</p><ul>' +
            top.why.map(function (w) { return '<li>' + w + '</li>'; }).join('') +
            '<li>额度:' + top.plan.quota + '</li>' +
            '<li>可用模型:' + top.plan.models + '</li>' +
          '</ul></div>' +
          '<div class="adv-block adv-block-warn"><p class="adv-block-title">// 你可能牺牲了</p><ul>' +
            top.cons.slice(0, 3).map(function (c) { return '<li>' + c + '</li>'; }).join('') +
          '</ul></div>' +
        '</div></div>';

      if (alts.length) {
        html += '<p class="adv-alts-title">// 其他值得考虑的方案</p><div class="adv-alts">';
        alts.forEach(function (r) {
          html += '<div class="adv-card adv-card-alt">' +
            '<div class="adv-card-head">' + brandIco(r.plan.brand) +
              '<div><a class="adv-card-name" href="' + r.plan.url + '" target="_blank" rel="noopener">' +
              r.plan.platform + ' ' + r.plan.tier + '</a>' +
              '<span class="adv-card-price">' + priceTag(r) + '</span></div>' +
              '<span class="adv-alt-match">' + r.total + '</span>' +
            '</div>' +
            '<p class="adv-alt-note">' + (r.why[0] || r.plan.quota) + '</p>' +
            '<p class="adv-alt-con">但:' + r.cons[0] + '</p>' +
          '</div>';
        });
        html += '</div>';
      }

      /* ---- 花费一览表(用户要求:费用集中列在最后) ---- */
      var listed = ranked.slice(0, 6);
      var cheapest = listed.reduce(function (m, r) { return r.cost < m.cost ? r : m; }, listed[0]);

      html += '<div class="adv-costs">' +
        '<p class="adv-costs-title">// 大约要花多少钱</p>' +
        '<p class="adv-costs-sub">按你的用量(<strong>' + fmtTok(top.need) + ' token/月</strong>,' +
          (state.calcTokens ? '按自测估算' : USAGE_LABEL[a.usage] + '档') + ' · ' + (RHYTHM_LABEL[a.rhythm] || '') +
          ')估算。<strong>订阅制</strong>是固定月费,用不完不退、用超了要等额度重置;<strong>按量付费</strong>没有月费,账单随实际用量浮动——下面按你的用量算出的是预估值。</p>' +
        '<table class="adv-costs-table"><thead><tr>' +
          '<th>方案</th><th>计费方式</th><th>预估月花费</th><th>说明</th>' +
        '</tr></thead><tbody>';

      listed.forEach(function (r) {
        var isTop = r === top;
        var isCheap = r === cheapest && r.cost > 0;
        html += '<tr' + (isTop ? ' class="is-top"' : '') + '>' +
          '<td class="adv-ct-name">' + brandIco(r.plan.brand) +
            '<a href="' + r.plan.url + '" target="_blank" rel="noopener">' + r.plan.platform + ' ' + r.plan.tier + '</a>' +
            (isTop ? '<em class="adv-ct-flag">最推荐</em>' : '') +
            (isCheap && !isTop ? '<em class="adv-ct-flag adv-ct-cheap">最省</em>' : '') +
          '</td>' +
          '<td>' + (r.plan.payg ? '按量付费' : (r.plan.price === 0 ? '免费' : '订阅制')) + '</td>' +
          '<td class="adv-ct-cost">' + fmtCost(r.cost) +
            (r.plan.payg ? '<em>用多少付多少</em>' : (r.plan.price > 0 ? '<em>固定月费</em>' : '')) + '</td>' +
          '<td class="adv-ct-note">' + (r.plan.payg
            ? '按 $' + r.plan.priceIn + ' 输入 / $' + r.plan.priceOut + ' 输出每百万 token,以 7:3 混合比估算'
            : r.plan.quota) + '</td>' +
        '</tr>';
      });

      html += '</tbody></table>';

      // 订阅 vs 按量 的直接对比提示(只比较额度真能覆盖用量的订阅,避免推荐会撞墙的方案)
      var subs = listed.filter(function (r) {
        return !r.plan.payg && r.plan.price > 0 && r.plan.tokens >= r.need;
      });
      var paygs = listed.filter(function (r) { return r.plan.payg; });
      if (subs.length && paygs.length) {
        var cheapSub = subs.reduce(function (m, r) { return r.cost < m.cost ? r : m; }, subs[0]);
        var cheapPayg = paygs.reduce(function (m, r) { return r.cost < m.cost ? r : m; }, paygs[0]);
        var diff = Math.abs(cheapSub.cost - cheapPayg.cost);
        if (cheapPayg.cost < cheapSub.cost * 0.75) {
          html += '<p class="adv-save">💡 你的用量下,<strong>' + cheapPayg.plan.platform +
            ' 按量付费(约 ' + fmtCost(cheapPayg.cost) + ')比最便宜的订阅(' + cheapSub.plan.platform + ' ' +
            fmtCost(cheapSub.cost) + ')还省约 $' + Math.round(diff) + cnyTail(diff) + '/月</strong>——用量不大或不规律时,不必买会员。</p>';
        } else if (cheapSub.cost < cheapPayg.cost * 0.75) {
          html += '<p class="adv-save">💡 你的用量下,<strong>' + cheapSub.plan.platform + ' ' + cheapSub.plan.tier +
            '(' + fmtCost(cheapSub.cost) + '/月)比按量付费省约 $' + Math.round(diff) + cnyTail(diff) +
            '/月</strong>——用量够大时,包月把成本封顶更划算。</p>';
        }
      } else if (top.cost === 0) {
        html += '<p class="adv-save">💡 你的用量完全在免费额度内,<strong>不必付费</strong>。</p>';
      }

      html += '<p class="adv-warn">⚠ 花费为按公开定价的估算,实际账单受输入/输出比例、缓存命中、错峰折扣影响,可能有较大出入。' +
        'Claude Sonnet 5 现为促销价($2/$10),2026-08-31 后涨至 $3/$15;新发布的 Claude Opus 5 为 $5/$25。各家价格随时变动,请以官网为准。</p>' +
        '</div>';

      // 用量 vs 额度对比图
      html += '<div class="adv-chart"><p class="adv-chart-title">// 你的用量 vs 各方案额度</p>' +
        '<p class="adv-chart-sub">你的预估用量:<strong>' + fmtTok(top.need) + ' token/月</strong>(' +
        (state.calcTokens ? '按自测估算' : USAGE_LABEL[a.usage] + '档') + ')。柱子越长额度越大,黄色虚线是你的用量位置——' +
        '<strong>柱子没到线(标红)就会撞墙</strong>,远超线则是花钱买了用不上的额度;<strong>灰底柱</strong>为按量付费方案(无额度上限,右侧为预估账单)。</p>';

      var maxTok = 500000000;
      var needPct = Math.min(100, (top.need / maxTok) * 100);
      html += '<div class="adv-chart-body" style="--need:' + needPct + '%">';
      ranked.slice(0, 8).forEach(function (r) {
        var isPayg = r.plan.payg;
        var w = isPayg ? 100 : Math.min(100, (r.plan.tokens / maxTok) * 100);
        var enough = isPayg || r.plan.tokens >= r.need;
        html += '<div class="adv-crow">' + brandIco(r.plan.brand) +
          '<span class="adv-cname">' + r.plan.platform + ' ' + r.plan.tier + '</span>' +
          '<div class="adv-cbar"><i class="' + (enough ? '' : 'is-short') + (isPayg ? ' is-payg' : '') + '" style="--w:' + w + '%"></i></div>' +
          '<span class="adv-cprice">' + fmtCost(r.cost) + '</span>' +
          '</div>';
      });
      html += '<div class="adv-needline"><span>你的用量</span></div></div></div>';

      html += '<div class="adv-actions">' +
        '<button type="button" class="adv-btn adv-restart">↺ 重新测一次</button>' +
        '<a class="adv-btn adv-tolist" href="/rankings/">查看完整对照表 →</a>' +
        '</div>';

      resultEl.innerHTML = html;

      var rs = resultEl.querySelector('.adv-restart');
      if (rs) rs.addEventListener('click', function () {
        state.step = 0; state.answers = {}; state.calcTokens = null;
        try { sessionStorage.removeItem('bv-advisor'); } catch (e) {}
        renderQuestion();
        app.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }

    /* ---------- 用量自测(第二期) ---------- */
    var CALC_ROWS = [
      { id: 'chat', label: '每天问答/对话', unit: '条', per: 3000, def: 0, hint: '一问一答约 3 千 token' },
      { id: 'code', label: '每周让 AI 改代码', unit: '次', per: 120000, def: 0, hint: '一次多文件修改约 12 万' },
      { id: 'agent', label: '每周长任务(挂着自动干)', unit: '次', per: 900000, def: 0, hint: '一次长任务约 90 万' },
      { id: 'doc', label: '每周读长文档/论文', unit: '篇', per: 60000, def: 0, hint: '一篇长文约 6 万' },
      { id: 'write', label: '每周写长文/报告', unit: '篇', per: 25000, def: 0, hint: '一篇含多轮修改约 2.5 万' }
    ];

    var calcToggle = document.getElementById('advCalcToggle');
    var calcBody = document.getElementById('advCalcBody');
    var calcRows = document.getElementById('advCalcRows');
    var calcResult = document.getElementById('advCalcResult');

    if (calcToggle) {
      calcToggle.addEventListener('click', function () {
        var open = !calcBody.hidden;
        calcBody.hidden = open;
        calcToggle.textContent = open ? '展开' : '收起';
        if (!open && !calcRows.innerHTML) buildCalc();
      });
    }

    function buildCalc() {
      calcRows.innerHTML = CALC_ROWS.map(function (r) {
        return '<label class="adv-calc-row"><span class="adv-calc-label">' + r.label +
          '<em>' + r.hint + '</em></span>' +
          '<input type="number" min="0" step="1" value="' + r.def + '" data-calc="' + r.id + '">' +
          '<span class="adv-calc-unit">' + r.unit + '</span></label>';
      }).join('');

      calcRows.addEventListener('input', recalc);
      recalc();
    }

    function recalc() {
      var total = 0;
      CALC_ROWS.forEach(function (r) {
        var el = calcRows.querySelector('[data-calc="' + r.id + '"]');
        var n = Math.max(0, +(el && el.value) || 0);
        // 每天的 ×30,每周的 ×4.3
        var monthly = r.id === 'chat' ? n * 30 : n * 4.3;
        total += monthly * r.per;
      });
      if (total <= 0) {
        state.calcTokens = null;
        calcResult.innerHTML = '<span class="adv-calc-empty">// 全部留空 → 使用问卷里的粗略档位</span>';
      } else {
        state.calcTokens = Math.round(total);
        calcResult.innerHTML = '估算用量:<strong>' + fmtTok(total) + ' token / 月</strong>' +
          '<button type="button" class="adv-btn adv-recalc">用这个数字重算推荐 →</button>';
        var btn = calcResult.querySelector('.adv-recalc');
        if (btn) btn.addEventListener('click', function () {
          renderResult();
          resultEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
    }

    renderQuestion();
  }

  /* ==========================================
     6.5 模型天梯页(/rankings/)
     数据在页面内的 JSON 岛,渲染/筛选/加权/FLIP 动画在此
     ========================================== */
  function initRankings() {
    var app = document.getElementById('rankingsApp');
    if (!app || app.dataset.ready) return;
    app.dataset.ready = '1';

    var DATA;
    try {
      DATA = JSON.parse(document.getElementById('rankingsData').textContent);
    } catch (e) { return; }

    var INSTS = DATA.institutions;
    var DIMS = DATA.dimensions;
    var instKeys = Object.keys(INSTS);

    var state = { dim: 'overall', query: '', sortBy: 'composite', enabled: {}, weights: {} };
    instKeys.forEach(function (k) {
      state.enabled[k] = true;
      state.weights[k] = DATA.defaultWeights[k] || 25;
    });

    var dimsEl = document.getElementById('rkDims');
    var instsEl = document.getElementById('rkInsts');
    var headEl = document.getElementById('rkHead');
    var bodyEl = document.getElementById('rkBody');
    var emptyEl = document.getElementById('rkEmpty');
    var searchEl = document.getElementById('rkSearch');

    function metricOf(inst) { return DIMS[state.dim].metrics[inst]; }

    function rawScore(model, inst) {
      var mk = metricOf(inst);
      if (!mk) return null;
      var s = model.scores[inst];
      return (s && s[mk] != null) ? s[mk] : null;
    }

    function activeInsts() {
      return instKeys.filter(function (k) { return state.enabled[k] && metricOf(k); });
    }

    function compute() {
      var act = activeInsts();
      // 每项机构得分在全部 20 个模型内做 min-max 归一化
      var range = {};
      act.forEach(function (k) {
        var vals = DATA.models
          .map(function (m) { return rawScore(m, k); })
          .filter(function (v) { return v != null; });
        range[k] = { min: Math.min.apply(null, vals), max: Math.max.apply(null, vals) };
      });

      var rows = DATA.models.map(function (m) {
        var cells = {}, wSum = 0, acc = 0, covered = 0;
        act.forEach(function (k) {
          var v = rawScore(m, k);
          if (v == null) { cells[k] = null; return; }
          var r = range[k];
          var norm = r.max > r.min ? (v - r.min) / (r.max - r.min) * 100 : 100;
          cells[k] = { raw: v, norm: norm };
          // 缺失项不计权重:按可用项重新归一
          wSum += state.weights[k];
          acc += norm * state.weights[k];
          covered++;
        });
        return {
          model: m, cells: cells,
          composite: wSum > 0 ? acc / wSum : null,
          coverage: covered, total: act.length
        };
      });

      var q = state.query.trim().toLowerCase();
      if (q) {
        rows = rows.filter(function (r) {
          return (r.model.name + ' ' + r.model.vendor).toLowerCase().indexOf(q) !== -1;
        });
      }

      rows.sort(function (a, b) {
        if (state.sortBy === 'composite') return (b.composite || -1) - (a.composite || -1);
        var av = a.cells[state.sortBy], bv = b.cells[state.sortBy];
        return (bv ? bv.norm : -1) - (av ? av.norm : -1);
      });

      return { rows: rows, act: act };
    }

    function fmt(inst, v) {
      return inst === 'arena' ? String(Math.round(v)) : v.toFixed(1);
    }

    /* 厂商徽章:本地化的官方 logo(见 /img/brands/),字母兜底 */
    var VENDOR_META = {
      'Anthropic': ['anthropic', 'A'],
      'OpenAI': ['openai', 'O'],
      'Google': ['google', 'G'],
      'Moonshot': ['moonshot', 'K'],
      'xAI': ['xai', 'X'],
      'DeepSeek': ['deepseek', 'D'],
      'Alibaba': ['qwen', 'Q'],
      'MiniMax': ['minimax', 'MX'],
      'Z.ai': ['zai', 'Z'],
      'Mistral': ['mistral', 'M'],
      'Meta': ['meta', 'M'],
      'Xiaomi': ['xiaomi', 'Mi'],
      'StepFun': ['stepfun', '阶'],
      'NVIDIA': ['nvidia', 'NV'],
      'Thinking Machines': ['tml', 'TM'],
      'Reflection': ['reflection', 'R']
    };

    /* 厂商水印:品牌 logo 放大、调淡,压在模型名下面当背景(css/brands.css 的 .g-*)。
       GHOST_SVG 之外的厂商用大号首字母代替(Z.ai / xAI 用的是 LobeHub 的智谱、Grok 标,
       不是 Simple Icons 里 X/推特的那个 x —— 那不能冒用)。查不到厂商就不画 —— 以前 Muse Spark 就是因为这里漏了 Meta 而没有图标 */
    var GHOST_SVG = ['anthropic', 'openai', 'google', 'deepseek', 'qwen', 'moonshot', 'minimax', 'mistral', 'meta',
                     'zai', 'xai', 'yuanbao', 'doubao',
                     'cursor', 'github', 'trae', 'codebuddy', 'cline', 'manus', 'm365copilot', 'n8n', 'siliconcloud', 'lovable', 'replit'];

    function ghostSpan(brand, letter) {
      if (brand && GHOST_SVG.indexOf(brand) !== -1) {
        return '<span class="rk-ghost g-' + brand + '" aria-hidden="true"></span>';
      }
      if (!letter) return '';
      return '<span class="rk-ghost is-letter' + (letter.length > 1 ? ' is-wide' : '') +
             '" aria-hidden="true">' + escapeHtml(letter) + '</span>';
    }

    function ghostHtml(vendor) {
      var meta = VENDOR_META[vendor];
      return meta ? ghostSpan(meta[0], meta[1]) : '';
    }

    /* 模态徽章:t=文本 i=图像 a=音频 v=视频(能力矩阵,非评分) */
    var MOD_META = {
      t: ['文', '文本输入输出'],
      i: ['图', '可读图片、截图、图表'],
      a: ['音', '可直接处理音频'],
      v: ['视', '可直接理解视频']
    };

    function modHtml(mod) {
      if (!mod) return '';
      var all = ['t', 'i', 'a', 'v'];
      return '<span class="rk-mods">' + all.map(function (k) {
        var on = mod.indexOf(k) !== -1;
        return '<i class="rk-mod' + (on ? ' is-on' : '') + '" title="' +
          MOD_META[k][1] + (on ? '' : '(不支持)') + '">' + MOD_META[k][0] + '</i>';
      }).join('') + '</span>';
    }

    function render(animate) {
      var res = compute();
      var act = res.act;

      // FLIP 第一步:记录每行旧位置
      var prev = {};
      if (animate) {
        bodyEl.querySelectorAll('tr[data-id]').forEach(function (tr) {
          prev[tr.dataset.id] = tr.getBoundingClientRect().top;
        });
      }

      var h = '<tr><th class="rk-col-rank">#</th><th class="rk-col-model">模型</th>';
      // 维度可以覆盖表头:同一家机构在不同维度下取的是不同指标(如「省心度」里 AA 那一列是可靠性,不是智能指数)
      var colLabels = DIMS[state.dim].labels || {};
      act.forEach(function (k) {
        var lab = colLabels[k] || [INSTS[k].short, INSTS[k].unit];
        h += '<th class="rk-sortable' + (state.sortBy === k ? ' is-sorted' : '') + '" data-sort="' + k + '">' +
          lab[0] + '<span class="rk-unit">' + lab[1] + '</span></th>';
      });
      h += '<th class="rk-sortable rk-col-comp' + (state.sortBy === 'composite' ? ' is-sorted' : '') + '" data-sort="composite">综合分<span class="rk-unit">0-100</span></th>' +
        '<th class="rk-col-cov">覆盖</th></tr>';
      headEl.innerHTML = h;

      bodyEl.innerHTML = res.rows.map(function (r, i) {
        var m = r.model;
        var cellsHtml = act.map(function (k) {
          var c = r.cells[k];
          if (!c) return '<td class="rk-miss" title="该机构暂未收录此模型">—</td>';
          return '<td><span class="rk-raw">' + fmt(k, c.raw) + '</span><span class="rk-norm">' + c.norm.toFixed(0) + '</span></td>';
        }).join('');
        var comp = r.composite == null ? '—' : r.composite.toFixed(1);
        return '<tr data-id="' + m.id + '">' +
          '<td class="rk-col-rank"><span class="rk-row-glass lg" data-lg-shape="pill" data-lg-chroma="0" data-lg-scale="30" data-lg-bevel="22" data-lg-blur="1.4" data-lg-heavy="1" aria-hidden="true"></span>' +
            (i + 1 < 10 ? '0' + (i + 1) : i + 1) + '</td>' +
          '<td class="rk-col-model">' + ghostHtml(m.vendor) + '<span class="rk-mwrap"><span>' +
            '<a class="rk-model-link" href="' + m.url + '" target="_blank" rel="noopener">' + m.name + '</a>' +
            '<span class="rk-vendor">' + m.vendor + (m.open ? ' · <em class="rk-open">开源权重</em>' : '') + '</span>' +
            modHtml(m.mod) +
          '</span></span></td>' +
          cellsHtml +
          '<td class="rk-col-comp"><div class="rk-bar"><i style="width:' + (r.composite || 0) + '%"></i></div><span class="rk-comp-num">' + comp + '</span></td>' +
          '<td class="rk-col-cov">' + r.coverage + '/' + r.total + '</td>' +
          '</tr>';
      }).join('');
      emptyEl.hidden = res.rows.length > 0;
      bodyEl.querySelectorAll('.rk-row-glass').forEach(LG.watch);

      // FLIP 第二步:从旧位置弹到新位置(回弹曲线、逐行错开);新出现的行淡入。
      // 移动的这 0.8 秒里行玻璃降级成普通磨砂(.is-sorting)—— 行在动,折射要逐帧重算,而注意力在弹跳和水印上
      if (animate) {
        var moved = 0;
        app.classList.add('is-sorting');
        clearTimeout(app._sortT);
        app._sortT = setTimeout(function () { app.classList.remove('is-sorting'); }, 1000);
        bodyEl.querySelectorAll('tr[data-id]').forEach(function (tr, idx) {
          var was = prev[tr.dataset.id];
          if (was == null) {
            tr.style.opacity = '0';
            requestAnimationFrame(function () {
              tr.style.transition = 'opacity 0.3s ease';
              tr.style.opacity = '1';
            });
            return;
          }
          var dy = was - tr.getBoundingClientRect().top;
          if (dy) {
            moved++;
            tr.style.transform = 'translateY(' + dy + 'px)';
            tr.style.transition = 'none';
            requestAnimationFrame(function () {
              tr.style.transition = 'transform 0.78s var(--lg-spring) ' + (Math.min(idx, 20) * 18) + 'ms';
              tr.style.transform = '';
            });
          }
        });
        if (moved) LG.jelly(bodyEl);
      }
    }

    function renderInsts() {
      instsEl.innerHTML = instKeys.map(function (k) {
        var has = !!metricOf(k);
        if (!has) return '';   // 该维度没有这家机构的指标:不显示,免得一行灰掉的空控件
        return '<div class="rk-inst">' +
          '<input type="checkbox" data-inst="' + k + '"' + (state.enabled[k] ? ' checked' : '') + (has ? '' : ' disabled') + ' aria-label="启用 ' + INSTS[k].name + '">' +
          '<a href="' + INSTS[k].url + '" target="_blank" rel="noopener" class="rk-inst-name">' + INSTS[k].name + '</a>' +
          (has
            ? '<input type="range" min="0" max="100" step="5" value="' + state.weights[k] + '" data-weight="' + k + '" class="rk-weight"' + (state.enabled[k] ? '' : ' disabled') + ' aria-label="' + INSTS[k].name + ' 权重">' +
              '<span class="rk-weight-num" data-wnum="' + k + '">' + state.weights[k] + '</span>'
            : '<span class="rk-inst-na">该维度无评分</span>') +
          '</div>';
      }).join('');
    }

    // 维度切换
    // 用追加而不是 innerHTML:容器里已经垫了玻璃透镜(initGlass),整段替换会把它抹掉
    dimsEl.insertAdjacentHTML('beforeend', Object.keys(DIMS).map(function (d) {
      return '<button type="button" class="rk-dim' + (d === state.dim ? ' is-active' : '') + '" data-dim="' + d + '">' + DIMS[d].label + '</button>';
    }).join(''));
    dimsEl.addEventListener('click', function (e) {
      var btn = e.target.closest('.rk-dim');
      if (!btn || btn.dataset.dim === state.dim) return;
      state.dim = btn.dataset.dim;
      dimsEl.querySelectorAll('.rk-dim').forEach(function (b) {
        b.classList.toggle('is-active', b === btn);
      });
      if (state.sortBy !== 'composite' && !DIMS[state.dim].metrics[state.sortBy]) {
        state.sortBy = 'composite';
      }
      renderInsts();
      render(true);
    });

    // 机构启用/停用
    instsEl.addEventListener('change', function (e) {
      var cb = e.target.closest('input[type="checkbox"]');
      if (!cb) return;
      state.enabled[cb.dataset.inst] = cb.checked;
      if (state.sortBy === cb.dataset.inst && !cb.checked) state.sortBy = 'composite';
      renderInsts();
      render(true);
    });

    // 权重滑杆
    instsEl.addEventListener('input', function (e) {
      var sl = e.target.closest('input[type="range"]');
      if (!sl) return;
      state.weights[sl.dataset.weight] = +sl.value;
      var num = instsEl.querySelector('[data-wnum="' + sl.dataset.weight + '"]');
      if (num) num.textContent = sl.value;
      render(true);
    });

    // 列头排序
    headEl.addEventListener('click', function (e) {
      var th = e.target.closest('.rk-sortable');
      if (!th || th.dataset.sort === state.sortBy) return;
      state.sortBy = th.dataset.sort;
      render(true);
    });

    // 搜索
    searchEl.addEventListener('input', function () {
      state.query = searchEl.value;
      render(true);
    });

    renderInsts();
    render(false);

    /* --- 板块切换(能力天梯 / 订阅性价比) --- */
    var boardTabs = document.querySelectorAll('.rk-board-tab');
    var boards = document.querySelectorAll('.rk-board');
    boardTabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        if (tab.classList.contains('is-active')) return;
        boardTabs.forEach(function (t) { t.classList.toggle('is-active', t === tab); });
        boards.forEach(function (b) {
          b.classList.toggle('is-active', b.dataset.board === tab.dataset.board);
        });
        // 首次进入含可调表格的板块时,让分隔线脉冲几下,提示列宽可调
        if (tab.dataset.board === 'pricing') pulseResizers('.rk-price-table');
        if (tab.dataset.board === 'platform') pulseResizers('.rk-plat-table');
      });
    });

    function pulseResizers(sel) {
      var t = document.querySelector(sel);
      if (!t) return;
      var seen;
      try { seen = localStorage.getItem('bv-resize-hint'); } catch (e) {}
      if (seen) return;
      t.classList.add('hint-pulse');
      setTimeout(function () { t.classList.remove('hint-pulse'); }, 3000);
      try { localStorage.setItem('bv-resize-hint', '1'); } catch (e) {}
    }

    /* --- 平台悬停解析卡(共享浮层,fixed 定位避免被滚动容器裁剪) --- */
    var tipCard = document.getElementById('rkTipCard');
    if (!tipCard) {
      tipCard = document.createElement('div');
      tipCard.id = 'rkTipCard';
      tipCard.className = 'rk-tipcard';
      tipCard.hidden = true;
      document.body.appendChild(tipCard);
    }

    function showTip(plat) {
      var html = plat.querySelector('.rk-tip-html');
      if (!html) return;
      tipCard.innerHTML = html.innerHTML;
      tipCard.hidden = false;
      var r = plat.getBoundingClientRect();
      var cw = Math.min(340, window.innerWidth - 24);
      tipCard.style.width = cw + 'px';
      tipCard.style.left = Math.min(Math.max(12, r.left), window.innerWidth - cw - 12) + 'px';
      var top = r.top - tipCard.offsetHeight - 10;
      if (top < 64) top = r.bottom + 10; // 顶部放不下就放到下方
      tipCard.style.top = top + 'px';
      tipCard.getBoundingClientRect(); // 强制回流,确保过渡从初始态开始
      tipCard.classList.add('is-visible');
    }

    function hideTip() {
      tipCard.classList.remove('is-visible');
      tipCard.hidden = true;
    }

    // 触屏设备没有 hover,必须支持点击切换,否则手机用户完全看不到解析
    var canHover = window.matchMedia('(hover: hover)').matches;
    var openPlat = null;

    // 次要板块是按需注入的,所以绑定必须可重复调用:已绑过的用 dataset 标记跳过
    function bindPlatTips(root) {
      (root || document).querySelectorAll('.rk-plat').forEach(function (plat) {
      if (plat.dataset.tipBound) return;
      plat.dataset.tipBound = '1';
      if (canHover) {
        plat.addEventListener('mouseenter', function () { showTip(plat); });
        plat.addEventListener('mouseleave', hideTip);
      }
      plat.addEventListener('focus', function () { showTip(plat); });
      plat.addEventListener('blur', function () { if (openPlat !== plat) hideTip(); });

      // 点击切换(触屏主路径;桌面点击也能钉住)
      plat.addEventListener('click', function (e) {
        // 点平台链接本身时放行跳转
        if (e.target.closest('a')) return;
        e.preventDefault();
        e.stopPropagation();
        if (openPlat === plat) {
          openPlat = null;
          hideTip();
        } else {
          openPlat = plat;
          showTip(plat);
        }
      });
      });
    }
    bindPlatTips(document);

    // 点击其他地方关闭已钉住的解析卡
    document.addEventListener('click', function () {
      if (openPlat) { openPlat = null; hideTip(); }
    });

    /* --- Excel 式列宽拖拽(性价比表 + 平台对比表) --- */
    function makeResizable(table) {
      if (!table) return;
      var cols = table.querySelectorAll('colgroup col');

      function colW(col) {
        return parseInt(col.style.width || col.getAttribute('width'), 10) || 150;
      }

      function syncWidth() {
        var sum = 0;
        cols.forEach(function (c) { sum += colW(c); });
        table.style.width = sum + 'px';
      }

      table.querySelectorAll('thead th').forEach(function (th, i) {
        var col = cols[i];
        if (!col) return;
        var grip = document.createElement('span');
        grip.className = 'rk-resizer';
        th.appendChild(grip);
        grip.addEventListener('pointerdown', function (e) {
          e.preventDefault();
          var startX = e.clientX;
          var startW = colW(col);
          grip.classList.add('is-dragging');
          try { grip.setPointerCapture(e.pointerId); } catch (err) {}
          var move = function (ev) {
            col.style.width = Math.max(90, startW + (ev.clientX - startX)) + 'px';
            syncWidth();
          };
          var up = function () {
            grip.classList.remove('is-dragging');
            grip.removeEventListener('pointermove', move);
            grip.removeEventListener('pointerup', up);
            grip.removeEventListener('pointercancel', up);
          };
          grip.addEventListener('pointermove', move);
          grip.addEventListener('pointerup', up);
          grip.addEventListener('pointercancel', up);
        });
      });

      syncWidth();
    }

    makeResizable(document.querySelector('.rk-price-table'));
    makeResizable(document.querySelector('.rk-plat-table'));

    /* 两张宽表:按住鼠标左右拖动,并在表格上方放一条与底部同步的滚动条(吸顶,长表滚到中间也看得到)。
       触屏本来就能手指滑,只接管鼠标;链接、按钮、列宽拖把、悬停卡上的点击不拦 */
    function dragScroll(table) {
      var wrap = table && table.closest('.rk-table-wrap');
      if (!wrap || wrap._drag) return;
      wrap._drag = true;
      wrap.classList.add('is-draggable');

      var bar = document.createElement('div');
      bar.className = 'rk-hbar';
      bar.setAttribute('aria-hidden', 'true');
      bar.innerHTML = '<div></div>';
      wrap.parentNode.insertBefore(bar, wrap);
      var syncing = false;
      function size() {
        bar.firstChild.style.width = wrap.scrollWidth + 'px';
        bar.hidden = wrap.scrollWidth <= wrap.clientWidth + 1;
      }
      bar.addEventListener('scroll', function () {
        if (syncing) { syncing = false; return; }
        syncing = true; wrap.scrollLeft = bar.scrollLeft;
      });
      wrap.addEventListener('scroll', function () {
        if (syncing) { syncing = false; return; }
        syncing = true; bar.scrollLeft = wrap.scrollLeft;
      });
      if ('ResizeObserver' in window) {
        var r = new ResizeObserver(size);
        r.observe(wrap); r.observe(table);
      }
      size();

      var down = null, moved = false;
      wrap.addEventListener('pointerdown', function (e) {
        if (e.pointerType !== 'mouse' || e.button !== 0) return;
        if (e.target.closest('a, button, input, select, textarea, summary, .rk-resizer, .rk-tipcard')) return;
        down = { x: e.clientX, left: wrap.scrollLeft, id: e.pointerId };
        moved = false;
      });
      wrap.addEventListener('pointermove', function (e) {
        if (!down || e.pointerId !== down.id) return;
        var dx = e.clientX - down.x;
        if (!moved && Math.abs(dx) < 5) return;   // 小于 5px 当作点击/选字,不当拖动
        if (!moved) { moved = true; wrap.classList.add('is-grabbing'); wrap.setPointerCapture(down.id); }
        wrap.scrollLeft = down.left - dx;
        e.preventDefault();
      });
      function up() {
        if (!down) return;
        if (moved) {
          wrap.classList.remove('is-grabbing');
          // 拖完松手时浏览器会补一个 click,别让它误触发单元格里的东西(只拦松手后 50ms 内的那一次)
          wrap._noClickUntil = Date.now() + 50;
        }
        down = null;
      }
      wrap.addEventListener('click', function (ev) {
        if (Date.now() < (wrap._noClickUntil || 0)) { ev.stopPropagation(); ev.preventDefault(); }
      }, true);
      wrap.addEventListener('pointerup', up);
      wrap.addEventListener('pointercancel', up);
    }
    dragScroll(document.querySelector('.rk-price-table'));
    dragScroll(document.querySelector('.rk-plat-table'));

    /* --- 两张平台表:品牌水印 ---
       与天梯同一套「背后灵」:平台名在左上,品牌 logo 放大调淡压在单元格右下;
       有水印的行把名字前那枚小徽章藏掉(.has-ghost),两者不同时出现。
       必须赶在币种开关之前注入:币种切换会把单元格 innerHTML 重写回首次缓存的版本,
       晚于缓存插进去的节点,第一次切换就会消失 */
    document.querySelectorAll('.rk-price-table td.rk-pt-plat, .rk-plat-table td.rk-pt-plat').forEach(function (td) {
      var ico = td.querySelector('.rk-ico');
      if (!ico || td.querySelector('.rk-ghost')) return;
      var m = ico.className.match(/\bb-([a-z0-9]+)/);
      var html = ghostSpan(m && m[1], ico.textContent.trim());
      if (!html) return;
      td.insertAdjacentHTML('afterbegin', html);
      td.classList.add('has-ghost');
    });

    /* --- 性价比表:逐行展开说明 ---
       平台只会越来越多,每行又带着几条补充说明,全摊开表格会长得没法看。
       精简模式下这些说明(.rk-pt-note)与次要条目(.rk-minor、档位括注)默认收起,读者按需逐行展开;
       「详细」模式仍然全部展开。按钮由 JS 注入,以后新增平台自动就有,不用记得补。 */
    function syncMore(tr) {
      var btn = tr && tr.querySelector('.rk-pt-more');
      if (!btn) return;
      var open = tr.classList.contains('is-open');
      var n = tr.querySelectorAll('.rk-pt-note').length;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      btn.textContent = open ? '收起' : (n ? '展开 ' + n + ' 条说明' : '展开详情');
    }

    (function setupRowExpand() {
      var table = document.querySelector('.rk-price-table');
      if (!table) return;
      table.querySelectorAll('tbody tr').forEach(function (tr) {
        var cell = tr.querySelector('.rk-pt-plat');
        if (!cell || !tr.querySelector('.rk-pt-note, .rk-minor, .rk-plan em')) return;
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rk-pt-more';
        cell.appendChild(btn);
        syncMore(tr);
      });
      // 用委托,不把监听挂在按钮上:币种切换会重写单元格 innerHTML,按钮随之换成没有监听的新节点
      // (踩过:凡是平台悬停卡里写了 $ 的行,切一次币种按钮就失灵,线上 6 行点了没反应)
      table.addEventListener('click', function (e) {
        var btn = e.target.closest('.rk-pt-more');
        if (!btn) return;
        var tr = btn.closest('tr');
        tr.classList.toggle('is-open');
        syncMore(tr);
      });
    })();

    /* --- 显示密度开关:精简(默认)/ 详细 --- */
    var densityBox = document.getElementById('rkDensity');
    if (densityBox) {
      var section = document.querySelector('.rankings-section');
      var btns = densityBox.querySelectorAll('.rk-density-btn');

      function applyDensity(mode) {
        section.classList.toggle('rk-lite', mode === 'lite');
        btns.forEach(function (b) {
          b.classList.toggle('is-active', b.dataset.density === mode);
        });
        try { localStorage.setItem('bv-density', mode); } catch (e) {}
      }

      var saved = 'lite';
      try { saved = localStorage.getItem('bv-density') || 'lite'; } catch (e) {}
      applyDensity(saved);

      btns.forEach(function (b) {
        b.addEventListener('click', function () { applyDensity(b.dataset.density); });
      });
    }

    /* --- 币种开关:人民币(默认)/ 美元 ---
       站点面向中文读者,默认显示人民币。
       口径:国产平台的 ¥ 是官方原始牌价(见表内标注);海外平台的 ¥ 由美元按快照汇率折算,
       因此折算值统一带 ≈ 前缀,避免读者把derived值当成官方定价。 */
    var curBox = document.getElementById('rkCurrency');
    if (curBox) {
      var curBtns = curBox.querySelectorAll('.rk-cur-btn');
      // 只在确定含价格的容器里替换,避免误伤正文里的其它 $ 字样
      var PRICE_SEL = '.rk-pt-plans, .rk-price-table td, .rkc-cost, .rkc-eff, .rkc-task, .rk-deal, .rk-plat-table td, .rk-expiry-detail';

      // 只返回数字部分,前缀由调用方拼——区间价 "$25–30" 要拼成 "≈¥169–202" 而不是两个 ≈
      function cnyNum(usd) {
        var v = usd * FX.rate;
        if (v >= 1000) return Math.round(v).toLocaleString('en-US');
        if (v >= 10)   return v.toFixed(0);
        if (v >= 1)    return v.toFixed(1);
        return v.toFixed(2);
      }
      function cny(usd) {
        if (usd === 0) return '¥0';          // 免费档不写 ≈¥0.00
        return '≈¥' + cnyNum(usd);
      }
      var num = function (s) { return parseFloat(String(s).replace(/,/g, '')); };

      // 首次运行时把原文缓存到 dataset,之后来回切换都基于原文重算
      function walk(root, toCNY) {
        var nodes = root.querySelectorAll(PRICE_SEL);
        Array.prototype.forEach.call(nodes, function (el) {
          if (el.dataset.usdOrig === undefined) {
            if (el.innerHTML.indexOf('$') < 0) { el.dataset.usdOrig = ''; return; }
            el.dataset.usdOrig = el.innerHTML;
          }
          if (!el.dataset.usdOrig) return;
          if (!toCNY) { el.innerHTML = el.dataset.usdOrig; return; }
          // 先处理区间价 "$25–30 / 席":两端都要换算,否则会变成 "≈¥169–30" 这种错值
          // 原文自带的 "≈ $3" 一并吞掉:折算值本身就带 ≈,不吞会渲染成 "≈ ≈¥20"
          var html = el.dataset.usdOrig.replace(
            /(?:≈\s*)?\$(\d+(?:,\d{3})*(?:\.\d+)?)\s*([–—~-])\s*(\d+(?:,\d{3})*(?:\.\d+)?)/g,
            function (m, a, dash, b) {
              var x = num(a), y = num(b);
              if (isNaN(x) || isNaN(y)) return m;
              return '≈¥' + cnyNum(x) + dash + cnyNum(y);
            });
          // 再处理单值。$ 后必须紧跟数字——"$/分""$/M" 这类单位写法不会被命中
          // 千分位只认 ",ddd":"$330,每分" 里的逗号是标点,不能被吞进数字(10-08 踩过)
          html = html.replace(/(?:≈\s*)?\$(\d+(?:,\d{3})*(?:\.\d+)?)/g, function (m, n) {
            var v = num(n);
            return isNaN(v) ? m : cny(v);
          });
          el.innerHTML = html;
          if (el.querySelector('.rk-pt-more')) syncMore(el.closest('tr'));
        });
      }

      // 汇率来源要如实写出来:实时值标日期与来源,兜底值明确写"内置估算"
      function renderFxLabel() {
        var rateEl = document.getElementById('rkFxRate');
        var srcEl = document.getElementById('rkFxSrc');
        if (rateEl) rateEl.textContent = '1 USD = ' + FX.rate + ' CNY';
        if (srcEl) {
          srcEl.textContent = FX.live
            ? '(' + FX.asof + ' 实时汇率,来源 ' + FX.source + ')'
            : '(内置估算值,' + FX.asof + ';未能获取实时汇率)';
          srcEl.classList.toggle('is-fallback', !FX.live);
        }
      }

      var curMode = 'cny';
      function applyCurrency(mode) {
        curMode = mode;
        var sec = document.querySelector('.rankings-section');
        if (sec) walk(sec, mode === 'cny');
        curBtns.forEach(function (b) {
          b.classList.toggle('is-active', b.dataset.cur === mode);
        });
        document.querySelectorAll('.rk-cur-note').forEach(function (n) {
          n.hidden = mode !== 'cny';
        });
        renderFxLabel();
        try { localStorage.setItem('bv-currency', mode); } catch (e) {}
      }

      var savedCur = 'cny';
      try { savedCur = localStorage.getItem('bv-currency') || 'cny'; } catch (e) {}
      applyCurrency(savedCur);

      // 实时汇率通常在首屏后一秒内到达,到了就按新汇率重算一遍
      onFxUpdate(function () { applyCurrency(curMode); });

      curBtns.forEach(function (b) {
        b.addEventListener('click', function () { applyCurrency(b.dataset.cur); });
      });
    }
  }

  /* ==========================================
     7. PJAX 无刷新导航:站内链接 fetch 换正文,
     AudioContext / 雨幕 Canvas 全程存活,雨声不断
     ========================================== */
  var pjaxContainer = document.querySelector('.main-content');

  // 加载反馈:顶部黄色扫动条 + 正文降透明度,消除"点了没反应"的错觉
  var pjaxBar = document.createElement('div');
  pjaxBar.className = 'pjax-bar';
  document.body.appendChild(pjaxBar);

  function setPjaxLoading(on) {
    document.body.classList.toggle('pjax-loading', on);
  }

  // 当前 PJAX 所在的"页面"(不含 hash)。用来在 popstate 时区分
  // "换页" 和 "同页锚点跳转" —— 后者不能重载正文,否则会把页面拉回顶部。
  var pjaxCurrent = location.pathname + location.search;

  function pjaxNavigate(url, push) {
    pjaxCurrent = url;
    setPjaxLoading(true);
    fetch(url)
      .then(function (r) {
        if (!r.ok) throw new Error('bad status');
        return r.text();
      })
      .then(function (html) {
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var newMain = doc.querySelector('.main-content');
        if (!newMain) throw new Error('no main');
        document.title = doc.title;
        pjaxContainer.innerHTML = newMain.innerHTML;
        // 同步导航当前页高亮(服务端渲染的 is-active)
        var newNav = doc.getElementById('siteNav');
        var curNav = document.getElementById('siteNav');
        if (newNav && curNav) {
          var activeHref = (newNav.querySelector('.nav-link.is-active') || {}).getAttribute
            ? newNav.querySelector('.nav-link.is-active').getAttribute('href') : null;
          curNav.querySelectorAll('.nav-link').forEach(function (a) {
            a.classList.toggle('is-active', a.getAttribute('href') === activeHref);
          });
        }
        var newMobile = doc.getElementById('mobileNav');
        if (newMobile && mobileNav) mobileNav.innerHTML = newMobile.innerHTML;
        if (push) history.pushState({ pjax: true }, '', url);
        window.scrollTo(0, 0);
        closeMobileNav();
        closeSearch();
        initPage();
        setPjaxLoading(false);
      })
      .catch(function () {
        // 任意失败都回退为整页跳转,保证可达性
        setPjaxLoading(false);
        location.href = url;
      });
  }

  if (pjaxContainer && window.history && history.pushState) {
    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var a = e.target.closest ? e.target.closest('a') : null;
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      var href = a.getAttribute('href');
      if (!href || href.charAt(0) === '#') return;
      var url;
      try { url = new URL(a.href, location.href); } catch (err) { return; }
      if (url.origin !== location.origin) return;
      // 跳过非页面资源(atom.xml、search.json 等)
      if (/\.\w+$/.test(url.pathname) && !/\.html?$/.test(url.pathname)) return;
      // 同页锚点交给浏览器默认行为(目录跳转)
      if (url.pathname === location.pathname && url.hash) return;
      e.preventDefault();
      if (url.pathname === location.pathname && url.search === location.search) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      pjaxNavigate(url.pathname + url.search, true);
    });

    window.addEventListener('popstate', function () {
      var target = location.pathname + location.search;
      // 点击目录锚点会改 hash,浏览器随之触发 popstate。此时 pathname 与 search
      // 都没变,不是换页 —— 必须交给浏览器做原生锚点滚动。若照旧走 PJAX,
      // 会重新拉取整页、替换正文并 scrollTo(0,0),表现为"点目录一律跳回顶部"。
      if (target === pjaxCurrent) return;
      pjaxNavigate(target, false);
    });
  }

  /* ==========================================
     8. 首次初始化 + 雨天模式恢复
     ========================================== */
  initPage();

  if (getCurrentTheme() === 'rain') {
    Rain.setEnabled(true);
  }

});

/* ==============================================================
   Rain Engine — Canvas 雨景 + Web Audio 雨声
   视觉密度与音量共用同一条强度曲线(intensity 0~1 缓慢漂移)
   ============================================================== */
var Rain = (function () {
  var canvas = null, ctx = null;
  var running = false, rafId = null;
  var W = 0, H = 0;
  var drops = [], ripples = [], splashes = [], puddles = [];
  var spawnCarry = 0, lastTime = 0, elapsed = 0;
  /* 雨声素材来源(在雨夜模式下后台循环播放):
     "Heavy Rain" — 作者 NachtmahrTV,CC0(公有领域)
     https://freesound.org/people/NachtmahrTV/sounds/618108/
     约 5 分钟密集大雨,制作型环境音(与助眠雨视频同风格)。
     解码失败时回退到合成雨幕。 */
  var RAIN_SRC = '/audio/rain.mp3?v=3'; // 换音源时递增 v,绕过浏览器缓存(head.ejs 的预载链接需同步)
  var usingRecording = false;
  var rainEl = null;        // 流式播放的 <audio> 元素(仅用于"先出声")
  var rainLoopSrc = null;   // 解码后的无缝循环源,就绪后接管
  var loopUpgrading = false;
  var audioCtx = null, masterGain = null, bedGain = null, bedLowpass = null, bedModDepth = null, noiseBuffer = null, mediaGain = null;
  var plinkCarry = 0, activePlinks = 0, lastDingAt = 0, nextThunderAt = 0, flashAlpha = 0;
  var thunderSrc = null; // 进行中的雷声,关闭/隐藏时要掐掉,否则恢复后会接着放完尾巴
  var gestureBound = false;
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var MAX_DROPS = 240;

  /* ---------- 场景 ---------- */

  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    makePuddles();
  }

  function makePuddles() {
    puddles = [];
    var n = Math.max(3, Math.round(W / 300));
    for (var i = 0; i < n; i++) {
      var rx = 55 + Math.random() * 130;
      puddles.push({
        cx: (i + 0.5) * (W / n) + (Math.random() - 0.5) * 90,
        cy: H * (0.9 + Math.random() * 0.07),
        rx: rx,
        ry: rx * 0.15
      });
    }
  }

  /* 强度曲线:多条低频正弦叠加,缓慢起伏(阵雨感) */
  function intensityAt(t) {
    var v = 0.55 +
      0.28 * Math.sin(t * 0.05) +
      0.12 * Math.sin(t * 0.17 + 2) +
      0.05 * Math.sin(t * 0.43 + 5);
    return Math.min(1, Math.max(0.15, v));
  }

  function spawnDrop() {
    if (drops.length >= MAX_DROPS) return;
    var z = 0.25 + Math.random() * 0.75; // 景深:越大越近
    drops.push({
      x: Math.random() * (W + 120) - 60,
      y: -30 - Math.random() * 60,
      z: z,
      gy: H * (0.72 + z * 0.24) + Math.random() * 14 // 近处的雨落得更低,形成纵深
    });
  }

  function land(d) {
    // 水坑内 → 涟漪;水坑外 → 小水花
    var inPuddle = false;
    for (var i = 0; i < puddles.length; i++) {
      var p = puddles[i];
      var dx = (d.x - p.cx) / p.rx, dy = (d.gy - p.cy) / p.ry;
      if (dx * dx + dy * dy < 1) { inPuddle = true; break; }
    }
    ripples.push({
      x: d.x, y: d.gy, r: 1,
      max: (inPuddle ? 16 : 7) + 22 * d.z,
      z: d.z
    });
    // 音画同步:落进水坑的雨滴按概率触发一声带谐振的"plip",克制点缀
    if (inPuddle && Math.random() < 0.1 && elapsed - lastDingAt > 0.15) {
      lastDingAt = elapsed;
      playPlink(
        1100 + Math.random() * 1400,
        0.012 + Math.random() * 0.01,
        0.09 + Math.random() * 0.07,
        Math.max(-0.7, Math.min(0.7, (d.x / W) * 1.4 - 0.7)),
        9
      );
    }
    var n = inPuddle ? 2 : 3;
    for (var j = 0; j < n; j++) {
      splashes.push({
        x: d.x, y: d.gy,
        vx: (Math.random() - 0.5) * 90 * d.z,
        vy: -(50 + Math.random() * 110) * d.z,
        life: 0.32
      });
    }
  }

  function draw(dt, intensity) {
    ctx.clearRect(0, 0, W, H);

    // 地面湿润带
    var g = ctx.createLinearGradient(0, H * 0.7, 0, H);
    g.addColorStop(0, 'rgba(150, 170, 200, 0)');
    g.addColorStop(1, 'rgba(150, 170, 200, 0.055)');
    ctx.fillStyle = g;
    ctx.fillRect(0, H * 0.7, W, H * 0.3);

    // 水坑(路灯般的微弱黄色倒影给第一个水坑)
    for (var i = 0; i < puddles.length; i++) {
      var p = puddles[i];
      ctx.beginPath();
      ctx.ellipse(p.cx, p.cy, p.rx, p.ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(130, 155, 190, 0.05)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(200, 220, 245, 0.05)';
      ctx.stroke();
      if (i === 0) {
        ctx.beginPath();
        ctx.ellipse(p.cx, p.cy, p.rx * 0.45, p.ry * 0.5, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 216, 2, 0.03)';
        ctx.fill();
      }
    }

    // 雨滴(带风向斜落,远近不同粗细/透明度)
    var windX = 26;
    ctx.lineCap = 'round';
    for (var di = drops.length - 1; di >= 0; di--) {
      var d = drops[di];
      var speed = 680 + 720 * d.z;
      d.y += speed * dt;
      d.x += windX * d.z * dt;
      if (d.y >= d.gy) {
        land(d);
        drops.splice(di, 1);
        continue;
      }
      var len = 10 + 20 * d.z;
      ctx.strokeStyle = 'rgba(178, 200, 224, ' + (0.09 + 0.22 * d.z * intensity).toFixed(3) + ')';
      ctx.lineWidth = 0.7 + d.z;
      ctx.beginPath();
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x - windX * d.z * (len / speed), d.y - len);
      ctx.stroke();
    }

    // 涟漪(扁椭圆扩散)
    for (var ri = ripples.length - 1; ri >= 0; ri--) {
      var r = ripples[ri];
      r.r += (r.max / 0.55) * dt;
      if (r.r >= r.max) { ripples.splice(ri, 1); continue; }
      var alpha = (1 - r.r / r.max) * 0.32 * r.z;
      ctx.beginPath();
      ctx.ellipse(r.x, r.y, r.r, r.r * 0.3, 0, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(190, 212, 238, ' + alpha.toFixed(3) + ')';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 溅起的水花
    for (var si = splashes.length - 1; si >= 0; si--) {
      var s = splashes[si];
      s.life -= dt;
      if (s.life <= 0) { splashes.splice(si, 1); continue; }
      s.vy += 620 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      ctx.fillStyle = 'rgba(190, 210, 235, ' + (s.life * 1.1).toFixed(3) + ')';
      ctx.fillRect(s.x, s.y, 1.4, 1.4);
    }

    // 雷声伴随的极淡闪光,数帧内衰减
    if (flashAlpha > 0.002) {
      ctx.fillStyle = 'rgba(215, 225, 255, ' + flashAlpha.toFixed(3) + ')';
      ctx.fillRect(0, 0, W, H);
      flashAlpha *= 0.8;
    } else if (flashAlpha !== 0) {
      flashAlpha = 0;
    }
  }

  function loop(now) {
    if (!running) return;
    var dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;
    elapsed += dt;
    var intensity = intensityAt(elapsed);

    // 同一条强度曲线同时驱动视觉密度与音量/音色
    spawnCarry += intensity * dt * (W / 8.5);
    while (spawnCarry >= 1) { spawnDrop(); spawnCarry -= 1; }

    // 合成雨点"嗒"声:仅在录音降级模式下补充质感(录音本身自带雨点声)
    if (!usingRecording) {
      plinkCarry += (10 + 30 * intensity) * dt;
      while (plinkCarry >= 1) {
        plinkCarry -= 1;
        playPlink(
          2800 + Math.random() * 3700,
          0.004 + Math.random() * 0.009,
          0.02 + Math.random() * 0.05,
          (Math.random() * 2 - 1) * 0.8,
          1.2
        );
      }
    }

    // 随机合成远雷(录音已自带真实雷声,这里放得很稀疏,主要提供闪光同步)
    if (nextThunderAt === 0) nextThunderAt = elapsed + 30 + Math.random() * 60;
    if (elapsed >= nextThunderAt) {
      if (Math.random() < 0.3 + 0.6 * intensity) playThunder(intensity);
      nextThunderAt = elapsed + 60 + Math.random() * 120;
    }

    draw(dt, intensity);
    updateAudio(intensity);

    rafId = requestAnimationFrame(loop);
  }

  /* ---------- 音频 ---------- */

  function initAudio() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = new AC();

    // 粉红噪声(Paul Kellet 滤波法):供雷声与降级雨幕使用
    var len = audioCtx.sampleRate * 2;
    noiseBuffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    var data = noiseBuffer.getChannelData(0);
    var b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (var i = 0; i < len; i++) {
      var white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }

    masterGain = audioCtx.createGain();
    masterGain.gain.value = 1;
    masterGain.connect(audioCtx.destination);

    // 响度链:压缩器抬升整体响度(对齐"助眠雨"视频的听感),防削波
    bedGain = audioCtx.createGain();
    bedGain.gain.value = 0;
    var comp = audioCtx.createDynamicsCompressor();
    comp.threshold.value = -24;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.02;
    comp.release.value = 0.3;
    var makeup = audioCtx.createGain();
    makeup.gain.value = 1.5;
    bedGain.connect(comp);
    comp.connect(makeup);
    makeup.connect(masterGain);

    // 首选:流式播放真实雨声录音(素材来源见模块顶部注释)。
    // 用 <audio> 元素而非 fetch+decode:数百 KB 缓冲即可出声,
    // 不必等 7MB 全量下载;经 MediaElementSource 仍接入增益/压缩链。
    try {
      rainEl = new Audio(RAIN_SRC);
      rainEl.loop = true;
      rainEl.preload = 'auto';
      rainEl.addEventListener('error', function () {
        if (usingRecording) {
          usingRecording = false;
          rainEl = null;
          synthBed();
        }
      });
      mediaGain = audioCtx.createGain();
      mediaGain.gain.value = 1;
      var mediaSrc = audioCtx.createMediaElementSource(rainEl);
      mediaSrc.connect(mediaGain);
      mediaGain.connect(bedGain);
      usingRecording = true;
      rainEl.play().catch(function () {}); // 无手势时静默失败,交给 resumeAudio
      // 网络卡顿时 <audio> 会 stall,补一层自愈(切到无缝源后即不再需要)
      ['stalled', 'waiting', 'suspend'].forEach(function (ev) {
        rainEl.addEventListener(ev, function () {
          if (running && rainEl && rainEl.paused) rainEl.play().catch(function () {});
        });
      });
      // 延后再取:让 <audio> 先把整个文件灌进 HTTP 缓存,
      // 这样后面的 fetch 基本命中缓存,不会真的再下载一遍 7MB。
      setTimeout(upgradeToGaplessLoop, 8000);
    } catch (e) {
      synthBed();
    }
  }

  /* 无缝循环:<audio loop> 播 MP3 每圈都会因编码器补白留下可闻空隙,
     而流式播放还会被网络卡顿打断——这两点就是"雨声有时会断"的来源。
     对策:后台把整段解码成 PCM,换成 AudioBufferSourceNode 循环(采样级精确、
     不依赖网络),再交叉淡入替换掉 <audio>。 */
  function upgradeToGaplessLoop() {
    if (loopUpgrading || !audioCtx) return;
    // 代价:解码后的 PCM 常驻内存约 125MB(326 秒 × 48kHz × 双声道 × 4 字节)。
    // 低内存设备上不划算,宁可继续用 <audio>(有循环缝,但内存占用极小)。
    var dm = navigator.deviceMemory;
    if (dm && dm < 4) return;
    loopUpgrading = true;
    fetch(RAIN_SRC)
      .then(function (r) { return r.ok ? r.arrayBuffer() : Promise.reject(); })
      .then(function (buf) {
        return new Promise(function (res, rej) { audioCtx.decodeAudioData(buf, res, rej); });
      })
      .then(function (audioBuf) {
        if (!audioCtx || rainLoopSrc) return;
        var g = audioCtx.createGain();
        g.gain.value = 0;
        var src = audioCtx.createBufferSource();
        src.buffer = audioBuf;
        src.loop = true;
        // 掐掉首尾各 50ms:MP3 解码后两端常残留编码器补白的静音,
        // 对连续雨声而言这点裁剪听不出来,却能保证循环点完全无缝。
        var trim = Math.min(0.05, audioBuf.duration / 20);
        src.loopStart = trim;
        src.loopEnd = Math.max(trim + 0.5, audioBuf.duration - trim);
        src.connect(g);
        g.connect(bedGain);
        src.start(0, trim);
        rainLoopSrc = src;

        // 2 秒等功率交叉淡化,避免切换瞬间的音量塌陷或爆音
        var t = audioCtx.currentTime, XF = 2;
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(1, t + XF);
        if (mediaGain) {
          mediaGain.gain.setValueAtTime(1, t);
          mediaGain.gain.linearRampToValueAtTime(0, t + XF);
        }
        setTimeout(function () {
          if (rainEl) { try { rainEl.pause(); rainEl.src = ''; } catch (e) {} rainEl = null; }
        }, (XF + 0.5) * 1000);
      })
      .catch(function () { loopUpgrading = false; }); // 失败就继续用 <audio>,不影响听感
  }

  /* 降级方案:浏览器无法解码录音时,用粉红噪声合成雨幕 */
  function synthBed() {
    var bedSrc = audioCtx.createBufferSource();
    bedSrc.buffer = noiseBuffer;
    bedSrc.loop = true;
    var bedHP = audioCtx.createBiquadFilter();
    bedHP.type = 'highpass';
    bedHP.frequency.value = 220; // 低频段留给雷声
    bedLowpass = audioCtx.createBiquadFilter();
    bedLowpass.type = 'lowpass';
    bedLowpass.frequency.value = 4200;
    bedLowpass.Q.value = 0.4;
    bedSrc.connect(bedHP);
    bedHP.connect(bedLowpass);
    bedLowpass.connect(bedGain);
    bedSrc.start();

    // 淅沥质感:低频随机信号轻微抖动雨幕音量
    var modSrc = audioCtx.createBufferSource();
    modSrc.buffer = noiseBuffer;
    modSrc.loop = true;
    var modLP = audioCtx.createBiquadFilter();
    modLP.type = 'lowpass';
    modLP.frequency.value = 14;
    bedModDepth = audioCtx.createGain();
    bedModDepth.gain.value = 0;
    modSrc.connect(modLP);
    modLP.connect(bedModDepth);
    bedModDepth.connect(bedGain.gain);
    modSrc.start(0, 0.73); // 错开相位,避免与主源同步
  }

  function updateAudio(intensity) {
    if (!audioCtx || audioCtx.state !== 'running' || !bedGain) return;
    var t = audioCtx.currentTime;
    // 雨越大音量越大;录音与合成雨幕的响度基准不同
    var base = running
      ? (usingRecording ? 0.26 + 0.13 * intensity : 0.035 + 0.075 * intensity)
      : 0;
    bedGain.gain.setTargetAtTime(base, t, 0.45);
    if (bedLowpass) bedLowpass.frequency.setTargetAtTime(3000 + 2200 * intensity, t, 0.45);
    if (bedModDepth) bedModDepth.gain.setTargetAtTime(base * 0.6, t, 0.45);
  }

  /* 单个雨滴:带通滤波的噪声短突发——听感是雨点打在物面上的"嗒",
     而不是音乐性的"叮咚"。q 越高谐振越明显(水坑滴落用高 q 的"plip")。 */
  function playPlink(freq, peak, decaySec, pan, q) {
    if (!audioCtx || audioCtx.state !== 'running' || !noiseBuffer || activePlinks > 24) return;
    activePlinks++;
    var t = audioCtx.currentTime;
    var src = audioCtx.createBufferSource();
    src.buffer = noiseBuffer;
    var bp = audioCtx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = q || 1.2;
    var g = audioCtx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decaySec);
    var out = g;
    if (audioCtx.createStereoPanner) {
      var p = audioCtx.createStereoPanner();
      p.pan.value = pan;
      g.connect(p);
      out = p;
    }
    out.connect(masterGain);
    src.connect(bp);
    bp.connect(g);
    src.start(t, Math.random() * 1.5, decaySec + 0.05);
    src.onended = function () { activePlinks--; };
  }

  /* 远雷:低通噪声,慢起音 + 长衰减,滤波频率缓慢下扫出"滚雷"感 */
  function playThunder(intensity) {
    if (!audioCtx || audioCtx.state !== 'running' || !noiseBuffer) return;
    stopThunder(); // 同一时刻只允许一声,避免尾音叠加成持续轰鸣

    var t = audioCtx.currentTime;
    // 原先 3–6 秒 + 纯指数衰减,听感上"拖很久":指数曲线大部分时间耗在
    // 低电平区,配合扫到 55Hz 的低通就是一段又闷又长的隆隆声。改短并分两段衰减。
    var dur = 1.8 + Math.random() * 1.4;   // 1.8–3.2 秒
    var attack = 0.18 + Math.random() * 0.22;

    var src = audioCtx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    var lp = audioCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(170 + Math.random() * 60, t);
    lp.frequency.exponentialRampToValueAtTime(70, t + dur); // 不再扫到 55Hz,少一点闷
    lp.Q.value = 0.5;

    var g = audioCtx.createGain();
    var peak = 0.014 + 0.014 * intensity; // 雨声整体调低后,雷声同比例压低
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    // 前 35% 就掉到峰值的 12%,剩下的尾巴快速收干净
    g.gain.exponentialRampToValueAtTime(peak * 0.12, t + attack + dur * 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.gain.linearRampToValueAtTime(0, t + dur + 0.08); // 硬收尾,不留 0.0001 的余音

    src.connect(lp);
    lp.connect(g);
    g.connect(masterGain);
    src.start(t);
    src.stop(t + dur + 0.12);
    thunderSrc = src;
    src.onended = function () { if (thunderSrc === src) thunderSrc = null; };

    // 极淡的一帧画面闪光,与雷声呼应
    flashAlpha = 0.04;
  }

  /* 立即掐掉进行中的雷声。
     必须有:audioCtx.suspend() 会冻结音频时钟,若此时正打雷,
     下次恢复播放时它会接着把剩下的尾巴放完——表现为"雷声拖得非常长"。 */
  function stopThunder() {
    if (!thunderSrc) return;
    try { thunderSrc.onended = null; thunderSrc.stop(); } catch (e) {}
    thunderSrc = null;
  }

  function resumeAudio() {
    if (!running) return;
    if (!audioCtx) initAudio();
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(function () {});
    }
    if (rainEl && rainEl.paused) {
      rainEl.play().catch(function () {});
    }
  }

  /* 自动播放被拦截时,等首个用户手势再启动雨声 */
  function bindGestureResume() {
    if (gestureBound) return;
    gestureBound = true;
    var handler = function () {
      resumeAudio();
      if (!audioCtx || audioCtx.state === 'running') {
        document.removeEventListener('pointerdown', handler);
        document.removeEventListener('keydown', handler);
        gestureBound = false;
      }
    };
    document.addEventListener('pointerdown', handler);
    document.addEventListener('keydown', handler);
  }

  /* ---------- 开关 ---------- */

  function setEnabled(on) {
    if (on === running) return;
    running = on;

    if (on) {
      if (!canvas) {
        canvas = document.getElementById('rainCanvas');
        if (!canvas) { running = false; return; }
        ctx = canvas.getContext('2d');
        window.addEventListener('resize', resize);
      }
      resize();
      resumeAudio();
      bindGestureResume();
      if (audioCtx && masterGain) {
        masterGain.gain.setTargetAtTime(1, audioCtx.currentTime, 0.2);
      }
      if (!reduceMotion) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(loop);
      } else if (audioCtx) {
        // 减弱动效:只保留雨声,固定中等强度
        updateAudio(0.5);
      }
    } else {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
      drops = []; ripples = []; splashes = [];
      plinkCarry = 0; nextThunderAt = 0; flashAlpha = 0;
      stopThunder();
      if (ctx) ctx.clearRect(0, 0, W, H);
      if (audioCtx && masterGain) {
        masterGain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.2);
        setTimeout(function () {
          if (!running) {
            if (rainEl) rainEl.pause();
            if (audioCtx && audioCtx.state === 'running') audioCtx.suspend();
          }
        }, 900);
      }
    }
  }

  /* 页签隐藏时暂停,可见时恢复 */
  document.addEventListener('visibilitychange', function () {
    if (!running) return;
    if (document.hidden) {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
      stopThunder(); // 不掐掉的话,切回页签时会先补完上次没放完的雷
      if (rainEl) rainEl.pause();
      if (audioCtx && audioCtx.state === 'running') audioCtx.suspend();
    } else {
      resumeAudio();
      if (!reduceMotion && !rafId) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(loop);
      }
    }
  });

  return { setEnabled: setEnabled, resumeAudio: resumeAudio };
})();
