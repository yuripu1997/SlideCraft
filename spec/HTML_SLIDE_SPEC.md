# AI 高保真 HTML 幻灯片规范（HTML-to-PPTX High-Fidelity Spec v1.0）

本规范服务于 **`html2ppt` 双轨架构**：即使输入是外部未受控的任意 HTML，引擎也能通过真实浏览器测量与局部空壳光栅化完成高保真转换；而当大模型（Claude / Gemini / GPT）遵循本规范生成 HTML 幻灯片时，转换后的 `.pptx` 可达到 **99.5%+ 视觉无损 + 100% 语义级原生可编辑 + 丝滑原生动画与 Morph 过渡**。

---

## 1. 画布与分页约定（Slide Container）

- **标准分辨率**：每页幻灯片使用固定 `1920px × 1080px`（`16:9`），对应 PowerPoint 标准宽屏 `13.333" × 7.5"`（恰好 `144 px/in`、`2 px = 1 pt`，字号与边距换算零舍入误差）。
- **多页包裹结构**：每页幻灯片使用 `<section class="slide" data-slide-title="本页标题">...</section>` 顺序排列，严禁设置整页缩放 `transform: scale(...)`（由预览壳控制缩放即可，幻灯片自身保持 `1920×1080` 原始像素）。

```html
<section class="slide" data-slide-title="核心结论" data-transition="morph">
  <!-- Slide Content -->
</section>
```

---

## 2. 视觉特效与卡片分层规则（Bento & Glassmorphism）

1. **毛玻璃与复杂光影放心用**：
   - 允许在卡片容器上自由使用 `backdrop-filter: blur(...)`、多层 `box-shadow`（含 `inset` 高光边）、锥形/径向渐变、`clip-path`。
   - **关键准则**：将装饰背景/边框写在**外层卡片容器**（如 `.glass-card`）上，将标题、正文、数字写在**独立的语义子标签**（`<h2>`、`<p>`、`<span>`）中。编译器会自动将外层卡片剥离为超清透明壳层，并将内部文字与图标编译为原生元素后用 `<p:grpSp>` 自动打组。
2. **背景模糊光晕球（Decorative Blur Orbs）**：
   - 装饰性发光背景球请保持为**无文字纯空 `<div>`** 并添加 `filter: blur(40px~80px)`，探针会自动将其归入幻灯片底板层，绝不遮挡前景文字。
3. **渐变艺术大标题**：
   - 使用标准线性渐变裁切文字：`background: linear-gradient(95deg, #38bdf8, #818cf8); -webkit-background-clip: text; background-clip: text; color: transparent;`。编译器会直接转为 OOXML `<a:rPr><a:gradFill>` 原生渐变可编辑文字。

---

## 3. 图表、表格、公式与代码块最佳实践

| 组件类型 | 推荐 HTML 写法 | 编译后的 PowerPoint 原生对象 |
| :--- | :--- | :--- |
| **数据图表** | 使用 **ECharts**（`echarts.init(dom).setOption(...)`）或 **内联 `<svg>`**（坐标轴/柱体用 `<rect>/<path>`，文字用 `<text>`） | 原生可编辑数据图表 `<c:chart>`，或文字独立可改的双层矢量 `<asvg:svgBlip>` |
| **对比矩阵/表格** | 使用标准语义化 `<table><thead><tr><th>...` 与 `<tbody><tr><td>...`，避免用零散 `<div>` 拼伪表格 | PowerPoint 原生表格 `<a:tbl>`（支持整列调宽、增删行、单元格底色与对齐） |
| **数学公式** | 使用 **KaTeX** 渲染（保留默认 `.katex-mathml` 输出）并在容器附上 `data-latex="..."` | PowerPoint 原生公式 `<m:oMath>`（支持 PPT 公式编辑器直接改分式/上下标/矩阵） |
| **代码演示块** | 使用 `<pre><code>` 配合 `<span class="tok-...">` 着色 | 原生深色窗口打组 + 单文本框多色语法高亮 Run（保留缩进与等宽字体） |

---

## 4. 动画时间轴与跨页 Morph 协议（Animation & Morph）

1. **入场动画**：
   - 可直接使用标准 CSS `@keyframes`（包含 `opacity`、`translateX`、`translateY`、`scale` 及 `animation-delay` 且带 `forwards`），或显式声明属性：
     - `data-anim="fade | fly-up | fly-down | fly-left | fly-right | zoom | wipe"`
     - `data-anim-delay="350"`（毫秒）
     - `data-anim-duration="600"`（毫秒）
2. **跨页平滑切换（PowerPoint Morph）**：
   - 在目标页 `<section class="slide" data-transition="morph">` 开启平滑切换。
   - 在前后两页代表同一逻辑实体的卡片、徽章或标题上添加相同的 `data-morph-id="hero-card"`。编译器会自动生成 `!!hero-card` 对象名与 `<p159:morph option="byObject"/>` 协议，实现 Keynote 级丝滑变形动画。
