<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="88" height="88" alt="SlideCraft Logo" />

# SlideCraft

**将任意 HTML 网页演示文稿 1:1 编译为原生可编辑 PowerPoint (`.pptx`) 的超轻量桌面工具**

[**简体中文**](README.md) · [**English**](README_EN.md)

[![Release](https://img.shields.io/github/v/release/yuripu1997/SlideCraft?color=D94E28&label=Release)](https://github.com/yuripu1997/SlideCraft/releases)
[![Rust + Tauri 2](https://img.shields.io/badge/Core-Rust%20%2B%20Tauri%202-141413)](https://tauri.app/)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-555555)](https://github.com/yuripu1997/SlideCraft/releases)
[![Bundle Size](https://img.shields.io/badge/Installer-~3%20MB-2e7d32)](https://github.com/yuripu1997/SlideCraft/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![LINUX DO](https://img.shields.io/badge/Community-LINUX%20DO-1C1C1C)](https://linux.do/)

</div>

---

## 为什么做 SlideCraft？

如今用 AI（Claude / GPT / Gemini 等）生成 HTML 演示文稿非常高效，但交付汇报时往往仍需要 **真正可在 PowerPoint / WPS / Keynote 中二次编辑的 `.pptx`**——而不是把网页截成一张张死图。

**SlideCraft** 采用 **纯 Rust 原生 OOXML/OMML 编译器 + 本机 Chrome/Edge CDP 探针 + Tauri 2 桌面壳层** 架构，安装包仅约 **3–5 MB**（无需内置 Node.js 与 300 MB Chromium），将单文件 `.html`、含外部 CSS/JS/ESM/图片的 `.zip` 压缩包或本地目录，直接编译为视觉 1:1 还原、元素原生可编辑的 `.pptx`。

<p align="center">
  <img src="docs/images/app-studio-view.png" alt="SlideCraft Studio 界面预览" width="92%" />
</p>

---

## 实测转换效果对比（HTML 原稿 vs 导出 PPTX）

以下展示一份真实的 16 页学术论文汇报网页（包含复杂矢量架构图、142 处 KaTeX 行内/独立数学公式、7 张多色阶密集数据表格以及右下角网页悬浮翻页条）经 SlideCraft 一键转换后的逐页对比结果：

> **全篇 16 页实测统计**：总页数 **16 / 16** 完整识别 · 原生 OMML 数学公式 **142 个** · 原生可编辑表格 **7 张** · 文本原生可编辑率 **99.6%** · 网页悬浮翻页控件自动剔除 **3 处** · OOXML 结构自检 **0 错误**。

### 1. 封面页 — 渐变背景、上标排版、矢量底图与悬浮翻页条自动清洗

| 原始 HTML 网页渲染 | SlideCraft 导出 `.pptx` 效果 |
| :---: | :---: |
| <img src="docs/images/compare-s1-html.png" alt="封面 HTML 原稿" /> | <img src="docs/images/compare-s1-pptx.png" alt="封面导出 PPTX" /> |
| <sub>原始网页右下角带有深色悬浮控制条</sub> | <sub>导出后自动剥离悬浮控制条，渐变、矢量底图与 4 张指标卡片 1:1 还原</sub> |

### 2. 密集数学公式与方法框架页 — 行内 & 独立原生 OMML 公式

| 原始 HTML 网页渲染 | SlideCraft 导出 `.pptx` 效果 |
| :---: | :---: |
| <img src="docs/images/compare-s3-html.png" alt="公式页 HTML 原稿" /> | <img src="docs/images/compare-s3-pptx.png" alt="公式页导出 PPTX" /> |
| <sub>KaTeX 渲染的 24 处行内/块级公式与三栏方法架构图</sub> | <sub>直接编译为 PowerPoint / WPS 原生可双击编辑的 OMML 公式对象（含 Unicode 数学花体 `𝒯 / 𝒫 / ℳ / ℒ`）</sub> |

### 3. 双栏色阶基准表格页 — 原生 `<a:tbl>` 单元格、多色阶底色与公式混排

| 原始 HTML 网页渲染 | SlideCraft 导出 `.pptx` 效果 |
| :---: | :---: |
| <img src="docs/images/compare-s7-html.png" alt="表格页 HTML 原稿" /> | <img src="docs/images/compare-s7-pptx.png" alt="表格页导出 PPTX" /> |
| <sub>左右双栏 7 列密集实验对比表 + 红/橙/黄排名底色 + 希腊字母指标</sub> | <sub>完整转为原生可编辑 PPT 表格，列宽比例、单元格填充色、加粗涨跌色值与行内公式均精准保留</sub> |

---

## 核心特性

- **超轻量原生客户端**：基于 Rust + Tauri 2 构建，自动复用本机已安装的 Chrome / Edge / Brave / Arc 内核，macOS `.dmg` 仅 **~2.7 MB**、`.app` 仅 **~4.7 MB**，秒开即用。
- **任意网页工程直拖即用**：支持单文件 `.html`、含外部 CSS / ES Module / 字体的 `.zip` 压缩包，以及本地整个项目文件夹直接拖入或选择。
- **四种分页智能嗅探**：自动识别多 HTML 聚合壳（iframe）、垂直 section 堆叠、方向键 / JS 状态机翻页（Reveal.js、Swiper、自定义状态机与数字跳动动画结算）及单页海报，自动剔除网页翻页按钮等播放器控件。
- **分层原生可编辑编译**：
  - **文字**：跨平台字体映射、字距/行距/上下标/渐变字/阴影与防折行锚点校准。
  - **公式**：纯 Rust 将 KaTeX / MathJax MathML 编译为标准 `[MS-ODRAWXML]` 原生 OMML（支持行内与独立公式），兼容 PowerPoint、WPS 与 Keynote 回退显示。
  - **表格**：原生 `<a:tbl>` 支持任意 `rowspan` / `colspan`、精确列宽网格、单元格透明填充与单元格内嵌公式。
  - **图表**：自动抓取 ECharts / Chart.js 运行时数据生成原生 PowerPoint 图表，并内嵌可双击编辑数据的 `.xlsx` 工作簿。
  - **图形与混合底壳**：纯色/线性渐变/圆角/侧边色条走原生矢量形状；毛玻璃（`backdrop-filter`）、复杂发光等自动隔离为透明底壳，文字依然保持 100% 原生可编辑。
  - **动画与切换**：捕获 WAAPI / CSS 入场动效编译为 `<p:timing>` 自动入场动画，支持跨页 `data-morph-id` 平滑切换（Morph）。
- **可视化工作台与元素微调**：支持「预览画面」「元素微调（单元素锁定为高清图或移除）」「原网页运行（实时同步翻页）」三种画布模式，以及内建 GitHub 版本更新检查。

---

## 安装与下载

前往 [**GitHub Releases**](https://github.com/yuripu1997/SlideCraft/releases) 下载对应系统的预编译安装包：

| 平台 | 安装包格式 | 前置要求 |
| :--- | :--- | :--- |
| **macOS (Apple Silicon / M1–M4)** | `SlideCraft_*_aarch64.dmg` | 系统已安装 Chrome / Edge / Arc / Brave 任一浏览器 |
| **macOS (Intel)** | `SlideCraft_*_x64.dmg` | 系统已安装 Chrome / Edge / Arc / Brave 任一浏览器 |
| **Windows (64-bit)** | `SlideCraft_*_x64-setup.exe` / `.msi` | Windows 10/11 自带 Edge 或已安装 Chrome |
| **Linux (x64)** | `SlideCraft_*_amd64.AppImage` / `.deb` | 已安装 Chrome / Chromium / Edge |

> **macOS 首次打开提示**：由于开源项目未进行 Apple 付费公证，首次双击若提示“无法验证开发者”，可在终端执行一次：
> ```bash
> xattr -cr /Applications/SlideCraft.app
> ```

---

## 命令行工具（CLI）

除桌面端外，仓库还提供仅 **1.4 MB** 的纯 Rust 独立命令行工具 `slidecraft`，适合自动化脚本与批量转换：

```bash
# 编译发布版 CLI
cargo build --release -p slidecraft-cli

# 检测本机可用浏览器内核
./target/release/slidecraft detect-browser

# 将单文件 HTML、ZIP 压缩包或本地目录直接转为原生 PPTX
./target/release/slidecraft convert ./my-slides/index.html ./output.pptx
./target/release/slidecraft convert ./my-slides-folder ./output.pptx
```

---

## 本地开发与构建

### 环境要求

- **Rust** `1.80+`（含 `cargo`）
- **Node.js** `20+`（含 `npm`）
- 本机已安装 **Chrome / Edge / Chromium** 任一浏览器

### 常用命令

```bash
# 1. 安装前端依赖
npm install

# 2. 启动 Tauri 2 桌面端开发模式（带热更新）
npm run dev:desktop

# 3. 打包当前平台的原生桌面安装包
npm run build:desktop

# 4. 运行 Rust 全工作空间单元测试
cargo test --workspace
```

---

## 项目架构

```text
SlideCraft/
├── crates/
│   ├── ir/             # 统一中间表示（DeckIR / SlideIR）、CSS Color Level 4 解析、视觉分类与字号校准
│   ├── omml/           # 纯 Rust MathML -> [MS-ODRAWXML] 原生 OMML 数学公式编译器
│   ├── ooxml/          # 单 Pass 原生 PPTX 编译器（形状/文本/表格/图表+XLSX/SVG/动画/Morph）与 SAX 审计器
│   ├── probe/          # 系统 Chrome/Edge CDP WebSocket 引擎、回环沙箱服务、4 模分页嗅探与 DOM 提取
│   └── cli/            # 独立轻量命令行二进制（slidecraft）
├── src-tauri/          # Tauri 2 原生桌面壳层（IPC 命令、Channel 流式进度、原生存盘与拖放）
├── web/                # React + TypeScript + CSS Modules 商业化桌面工作台 UI
└── .github/workflows/  # GitHub Actions 多平台（macOS / Windows / Linux）自动构建与 Release 发布
```

---

## 开源协议与社区致谢

- **作者**：[yuripu](https://github.com/yuripu1997)
- **开源协议**：[MIT License](LICENSE)
- **社区友链**：感谢 [LINUX DO](https://linux.do/) 社区提供开放、友善的技术交流平台。

如果 SlideCraft 对你的汇报与工作流有帮助，欢迎点亮一颗 **Star**！
