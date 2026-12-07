# 产品需求文档（PRD）：HTML 幻灯片智能识别与可编辑 PPTX 转换平台

> 本文档同步存档于项目仓库 `docs/PRD.md`，用于指导 Figma 原型设计与后续正式版全栈开发。

- **文档版本**：v1.0
- **核心目标**：支持用户上传**单个 HTML** 或**包含 `.js` / `.css` / 图片 / 字体的完整网页压缩包（`.zip`）与文件夹**，通过本地隔离 HTTP 沙箱完整运行外部脚本与样式，自动识别主入口网页与动态翻页结构（多文件分页、Section 平铺、JS 状态机/键盘翻页、全屏滚动），智能过滤网页自带翻页控制条，并编译为高保真原生可编辑的 `.pptx` 文件。

---

## 1. 核心业务闭环

1. **多形态上传（Upload）**：支持单 `.html`、`.zip` 工程包、文件夹拖拽上传（`webkitdirectory` / FileSystemEntry 递归读取）以及粘贴 HTML 代码。
2. **沙箱静态挂载（Sandbox Hosting）**：自动解压并挂载至隔离静态路由 `/sandbox/:sessionId/`，彻底解决 `file://` 协议下 ES Module（`type="module"`）、外部 `.js/.css` 与字体跨域加载失败问题。
3. **智能入口与分页探测（Smart Deck Discovery）**：
   - **多 HTML 工程甄别**：自动区分 `<iframe>` 播放器外壳页/目录页与有序子页面（`slide-01.html ~ slide-N.html`），支持手动切换入口文件。
   - **单 HTML 动态翻页步进**：自动识别 Reveal.js / Swiper API，或模拟 `ArrowRight` / `PageDown` / 翻页按钮逐页激活隐藏状态页，每页派发 `resize` 确保 ECharts / Canvas 按 `1920×1080` 满尺寸渲染。
   - **网页播放器 UI 过滤**：自动检测 `position: fixed` 的“上一页/下一页/页码条/全屏按钮”等网页外壳控件，默认不带入 PPTX。
4. **印前分页确认与图层微调（Pre-flight & Inspector）**：
   - 展示全部识别出的幻灯片缩略图，支持勾选导出页、拖拽调序。
   - 提供“原 HTML 实时网页 vs PPT 图层拆解”对比视图，支持对单个特殊元素手动指定“自动混合 / 强制高清局部图 / 忽略隐藏”。
5. **混合编译与交付（Compile & Export）**：输出通过 OOXML Schema 校验的 `.pptx` 文件及可编辑度诊断报告。

---

## 2. 四大核心界面原型规划（Figma Prototype Scope）

1. **Screen 01 - 首页与智能上传中心（Upload Hub）**：拖拽上传区（`.html` / `.zip` / 文件夹）、多文件依赖支持提示、历史转换记录与典型示例包。
2. **Screen 02 - 工程解析与分页确认台（Bundle Pre-flight）**：左侧文件树与主入口识别器 + 中间幻灯片缩略图网格（勾选/排序/过滤网页控件提示）+ 右侧导出配置面板。
3. **Screen 03 - 逐页双视图对比与图层精调工作台（Slide Inspector）**：左侧页码缩略图栏 + 中间原网页/图层拆解对比舞台（含单元素编译策略悬浮胶囊）+ 顶部可编辑度评分与下载 `.pptx` 按钮。
4. **Screen 04 - 编译流水线进度与完成报告弹窗（Compile Progress & Report）**：四阶段实时进度流、资源健康度摘要与一键下载。
