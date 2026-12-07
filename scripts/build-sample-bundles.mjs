import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';

const outDir = path.resolve(process.cwd(), 'fixtures', 'bundles');
await fs.mkdir(outDir, { recursive: true });

// ============================================================================
// Bundle 1: ai-js-paginated-bundle.zip
// Tests: Single-root folder flattening, external CSS, ES Module (.mjs) script,
// ArrowRight dynamic slide switching, dynamic ECharts init on slide 2, and
// automatic stripping of `position: fixed` web-player navigation controls!
// ============================================================================
const echartsMinBuf = await fs.readFile(
  path.resolve(process.cwd(), 'node_modules/echarts/dist/echarts.min.js')
);
const zip1 = new JSZip();
zip1.file('ai-strategy-deck/js/echarts.min.js', echartsMinBuf);
zip1.file(
  'ai-strategy-deck/css/theme.css',
  `
* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  background: #070b16;
  color: #f8fafc;
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
  overflow: hidden;
}
.slide {
  display: none;
  width: 1920px;
  height: 1080px;
  padding: 80px 96px;
  background: radial-gradient(circle at 80% 20%, rgba(56,189,248,0.22), transparent 45%),
              linear-gradient(145deg, #070b16 0%, #0f172a 100%);
  flex-direction: column;
  justify-content: space-between;
}
.slide.active {
  display: flex;
}
.kicker {
  display: inline-block;
  padding: 8px 20px;
  border-radius: 999px;
  background: rgba(56, 189, 248, 0.16);
  border: 1px solid rgba(56, 189, 248, 0.45);
  color: #38bdf8;
  font-size: 19px;
  font-weight: 700;
  margin-bottom: 20px;
}
.hero-h1 {
  font-size: 64px;
  font-weight: 800;
  background: linear-gradient(90deg, #38bdf8, #a78bfa, #f472b6);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  margin-bottom: 16px;
}
.sub { font-size: 25px; color: #94a3b8; }
.cards-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 32px; margin-top: 36px; flex: 1; }
.glass {
  background: rgba(255,255,255,0.06);
  backdrop-filter: blur(20px);
  border: 1px solid rgba(255,255,255,0.16);
  border-radius: 24px;
  padding: 36px;
}
.glass h3 { font-size: 30px; margin-bottom: 14px; color: #f8fafc; }
.glass p { font-size: 21px; color: #cbd5e1; line-height: 1.55; }
#dynamic-chart { width: 100%; height: 640px; background: rgba(15,23,42,0.7); border-radius: 24px; padding: 24px; border: 1px solid #334155; }
.deck-nav-bar {
  position: fixed;
  right: 36px;
  bottom: 24px;
  height: 48px;
  padding: 0 18px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.92);
  border: 1px solid #475569;
  display: flex;
  align-items: center;
  gap: 14px;
  z-index: 9999;
}
.deck-nav-bar button {
  background: #2563eb; color: #fff; border: none; border-radius: 6px; padding: 6px 14px; cursor: pointer;
}
`
);

zip1.file(
  'ai-strategy-deck/js/deck-player.mjs',
  `
const slides = Array.from(document.querySelectorAll('.slide'));
let current = 0;
let chartRendered = false;

function showSlide(idx) {
  if (idx < 0 || idx >= slides.length) return;
  current = idx;
  slides.forEach((s, i) => s.classList.toggle('active', i === current));
  const counter = document.getElementById('pageCounter');
  if (counter) counter.textContent = (current + 1) + ' / ' + slides.length;

  if (current === 1 && !chartRendered && window.echarts) {
    const dom = document.getElementById('dynamic-chart');
    const chart = window.echarts.init(dom);
    chart.setOption({
      animation: false,
      color: ['#38bdf8', '#8b5cf6'],
      legend: { top: 10, textStyle: { color: '#e2e8f0', fontSize: 16 } },
      xAxis: { type: 'category', data: ['Q1', 'Q2', 'Q3', 'Q4'], axisLabel: { color: '#cbd5e1', fontSize: 16 } },
      yAxis: { type: 'value', axisLabel: { color: '#cbd5e1', fontSize: 16 } },
      series: [
        { name: '智能网页转换数 (万页)', type: 'bar', data: [42, 78, 136, 245] },
        { name: '样式还原满意度 (%)', type: 'line', data: [91, 95, 98, 99.4] }
      ]
    });
    window.addEventListener('resize', () => chart.resize());
    chartRendered = true;
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight' || e.key === 'PageDown') showSlide(current + 1);
  if (e.key === 'ArrowLeft' || e.key === 'PageUp') showSlide(current - 1);
});
document.getElementById('prevBtn')?.addEventListener('click', () => showSlide(current - 1));
document.getElementById('nextBtn')?.addEventListener('click', () => showSlide(current + 1));

showSlide(0);
`
);

zip1.file(
  'ai-strategy-deck/index.html',
  `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>2027 AI 智能演示工程汇报</title>
  <link rel="stylesheet" href="./css/theme.css" />
  <script src="./js/echarts.min.js"></script>
</head>
<body>
  <section class="slide active" data-slide-title="01 多文件动态沙箱架构封面">
    <div>
      <span class="kicker">MULTI-FILE ES MODULE + EXTERNAL CSS</span>
      <h1 class="hero-h1">多文件网页包智能解析与转换</h1>
      <p class="sub">外部样式表、ES Module 脚本与按需渲染图表在隔离沙箱内 100% 完整执行</p>
    </div>
    <div class="cards-3">
      <div class="glass"><h3>外部 CSS/JS 完整解析</h3><p>自动挂载本地 HTTP 静态上下文，彻底解决 file:// 协议下模块跨域拦截。</p></div>
      <div class="glass"><h3>方向键动态步进嗅探</h3><p>自动模拟翻页激活隐藏幻灯片，捕获全部动态切换页面。</p></div>
      <div class="glass"><h3>浮动翻页器智能清洗</h3><p>自动识别并剔除右下角网页播放控制条，保持导出 PPT 画面纯净。</p></div>
    </div>
  </section>

  <section class="slide" data-slide-title="02 按需激活的 ECharts 经营看板">
    <div>
      <span class="kicker">LAZY-INITIALIZED ECHARTS ON SLIDE 2</span>
      <h1 class="hero-h1" style="font-size:48px;">翻至第 2 页才初始化的动态图表还原</h1>
      <p class="sub">步进激活并派发 resize，确保隐藏页内的 ECharts 实例以满尺寸转换为 PPT 原生图表</p>
    </div>
    <div id="dynamic-chart"></div>
  </section>

  <section class="slide" data-slide-title="03 商业落地路线总结">
    <div>
      <span class="kicker">EXECUTIVE SUMMARY</span>
      <h1 class="hero-h1" style="font-size:52px;">从任意网页工程到可编辑演示文稿的闭环</h1>
      <p class="sub">兼顾设计师审美自由度与业务团队在 PowerPoint 内的二次编辑效率</p>
    </div>
    <div class="cards-3">
      <div class="glass"><h3>阶段一：智能接入</h3><p>支持单 HTML、ZIP 包与整个本地文件夹一键拖入。</p></div>
      <div class="glass"><h3>阶段二：印前确认</h3><p>缩略图网格自由勾选与调序，所见即所得。</p></div>
      <div class="glass"><h3>阶段三：精调交付</h3><p>支持单元素策略覆盖与一键下载标准 OOXML 文档。</p></div>
    </div>
  </section>

  <div class="deck-nav-bar">
    <button id="prevBtn">Prev</button>
    <span id="pageCounter">1 / 3</span>
    <button id="nextBtn">Next</button>
  </div>

  <script type="module" src="./js/deck-player.mjs"></script>
</body>
</html>`
);

await fs.writeFile(
  path.join(outDir, 'ai-js-paginated-bundle.zip'),
  await zip1.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
);

// ============================================================================
// Bundle 2: multi-html-iframe-bundle.zip
// Tests: Manus / AI Agent style `index.html` navigation shell with `<iframe>`
// + `slides/01-cover.html`, `slides/02-arch.html`, `slides/03-plan.html` + `shared/common.css`!
// ============================================================================
const zip2 = new JSZip();
zip2.file(
  'shared/common.css',
  `
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; background: #f8fafc; color: #0f172a; }
.slide {
  width: 1920px; height: 1080px; padding: 84px 100px;
  background: linear-gradient(135deg, #f8fafc 0%, #e0f2fe 100%);
  display: flex; flex-direction: column; justify-content: space-between;
}
.badge { display: inline-block; padding: 8px 18px; border-radius: 8px; background: #2563eb; color: #fff; font-size: 18px; font-weight: 700; margin-bottom: 18px; }
h1 { font-size: 58px; font-weight: 800; color: #0f172a; margin-bottom: 14px; }
p.lead { font-size: 26px; color: #475569; }
.box-row { display: grid; grid-template-columns: 1fr 1fr; gap: 36px; margin-top: 48px; flex: 1; }
.card { background: #ffffff; border: 1px solid #cbd5e1; border-radius: 24px; padding: 40px; box-shadow: 0 12px 30px rgba(15,23,42,0.06); }
.card h2 { font-size: 32px; color: #1e293b; margin-bottom: 12px; }
.card p { font-size: 22px; color: #475569; line-height: 1.6; }
`
);

zip2.file(
  'index.html',
  `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><title>Deck Player Shell</title></head>
<body>
  <nav>
    <a href="slides/01-cover.html">01 Cover</a>
    <a href="slides/02-arch.html">02 Architecture</a>
    <a href="slides/03-plan.html">03 Plan</a>
  </nav>
  <iframe id="viewer" src="slides/01-cover.html" width="1920" height="1080"></iframe>
</body>
</html>`
);

const subPages = [
  ['slides/01-cover.html', '多文件工程包：自动剥离导航外壳', '自动识别 index.html 为播放器壳层，精准提取 slides/ 目录下的 3 张真实幻灯片'],
  ['slides/02-arch.html', '跨目录共享 CSS 样式表完美解析', '子页面引用的 ../shared/common.css 通过沙箱 HTTP 服务无损加载'],
  ['slides/03-plan.html', '多页独立 HTML 自动合并为单份 PPTX', '按导航顺序合并输出一份完整可编辑的 PowerPoint 演示文稿'],
];

subPages.forEach(([file, heading, desc], idx) => {
  zip2.file(
    file,
    `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${heading}</title>
  <link rel="stylesheet" href="../shared/common.css" />
</head>
<body>
  <section class="slide" data-slide-title="第 0${idx + 1} 页 · ${heading}">
    <div>
      <span class="badge">MULTI-HTML BUNDLE · PAGE 0${idx + 1}</span>
      <h1>${heading}</h1>
      <p class="lead">${desc}</p>
    </div>
    <div class="box-row">
      <div class="card"><h2>智能入口排序</h2><p>依据外壳引用顺序与页码自然排序自动串联所有分页 HTML。</p></div>
      <div class="card"><h2>100% 原生矢量形状与文本</h2><p>浅色商务卡片、阴影与文字全部转换为原生 PowerPoint 形状与文本框。</p></div>
    </div>
  </section>
</body>
</html>`
  );
});

await fs.writeFile(
  path.join(outDir, 'multi-html-iframe-bundle.zip'),
  await zip2.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
);

console.log('Generated sample bundles in', outDir);
