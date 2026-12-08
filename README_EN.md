<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="88" height="88" alt="SlideCraft Logo" />

# SlideCraft

**Ultra-lightweight desktop compiler that converts any HTML slide deck 1:1 into natively editable PowerPoint (`.pptx`)**

[**简体中文**](README.md) · [**English**](README_EN.md)

[![Release](https://img.shields.io/github/v/release/yuripu1997/SlideCraft?color=D94E28&label=Release)](https://github.com/yuripu1997/SlideCraft/releases)
[![Rust + Tauri 2](https://img.shields.io/badge/Core-Rust%20%2B%20Tauri%202-141413)](https://tauri.app/)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-555555)](https://github.com/yuripu1997/SlideCraft/releases)
[![Bundle Size](https://img.shields.io/badge/Installer-~3%20MB-2e7d32)](https://github.com/yuripu1997/SlideCraft/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![LINUX DO](https://img.shields.io/badge/Community-LINUX%20DO-1C1C1C)](https://linux.do/)

</div>

---

## Why SlideCraft?

AI models (Claude, GPT, Gemini) excel at generating stunning interactive HTML slide decks, yet real-world presentations still require **truly editable native `.pptx` files** for PowerPoint, WPS Office, and Keynote — not flat screenshots.

Built with a **pure Rust single-pass OOXML/OMML compiler**, a **system Chrome/Edge CDP probe engine**, and **Tauri 2**, SlideCraft weighs only **~3–5 MB** (no bundled Node.js runtime, no 300 MB Chromium binary, no PptxGenJS). Drop any standalone `.html`, multi-file `.zip` bundle (with external CSS/JS/ESM/assets), or local folder and export a 1:1 visually faithful, natively editable `.pptx`.

<p align="center">
  <img src="docs/images/app-studio-view.png" alt="SlideCraft Studio UI" width="92%" />
</p>

---

## Visual Fidelity Comparison (Original HTML vs. Exported PPTX)

Below is a real-world 16-slide academic presentation featuring intricate vector architecture diagrams, **142 inline & display KaTeX math equations**, **7 dense color-coded benchmark tables**, and floating web navigation chrome — converted directly by SlideCraft:

> **16-Slide Audit Summary**: **16 / 16** slides detected · **142** native editable OMML math equations · **7** native editable tables · **99.6%** native editable text rate · **3** web player chrome overlays auto-stripped · **0** OOXML schema issues.

### 1. Title Cover — Gradients, Superscripts, Vector Wireframe & Auto Chrome Stripping

| Original HTML in Browser | Exported `.pptx` by SlideCraft |
| :---: | :---: |
| <img src="docs/images/compare-s1-html.png" alt="Cover HTML" /> | <img src="docs/images/compare-s1-pptx.png" alt="Cover PPTX" /> |
| <sub>Original web page includes a floating dark navigation bar at bottom-right</sub> | <sub>Web chrome cleanly stripped; gradient, SVG wireframe, superscripts & 4 cards preserved 1:1</sub> |

### 2. Dense Equations & Framework Slide — Native Inline & Display OMML Math

| Original HTML in Browser | Exported `.pptx` by SlideCraft |
| :---: | :---: |
| <img src="docs/images/compare-s3-html.png" alt="Math Slide HTML" /> | <img src="docs/images/compare-s3-pptx.png" alt="Math Slide PPTX" /> |
| <sub>24 KaTeX inline & block formulas alongside a 3-panel framework diagram</sub> | <sub>Compiled directly to double-click editable native OMML equations with Unicode math script symbols (`𝒯 / 𝒫 / ℳ / ℒ`)</sub> |

### 3. Dual Heatmap Benchmark Tables — Native `<a:tbl>` with Cell Fills & Inline Math

| Original HTML in Browser | Exported `.pptx` by SlideCraft |
| :---: | :---: |
| <img src="docs/images/compare-s7-html.png" alt="Table Slide HTML" /> | <img src="docs/images/compare-s7-pptx.png" alt="Table Slide PPTX" /> |
| <sub>Dual 7-column dense tables with red/orange/yellow rank shading & Greek metrics</sub> | <sub>Converted to true editable PowerPoint tables preserving column ratios, cell shading, colors & inline math</sub> |

---

## Key Features

- **Tiny Native Footprint**: Written in Rust + Tauri 2, reusing your system's installed Chrome / Edge / Brave / Arc via CDP (~2.7 MB macOS `.dmg`, ~4.7 MB `.app`).
- **Drop-In Project Support**: Handles single `.html` files (with automatic relative asset resolution), `.zip` bundles containing external CSS/JS/ESM/fonts, and entire local folders.
- **Smart 4-Mode Slide Discovery**: Automatically detects multi-HTML iframe shells, vertical section stacks, keyboard/JS state-machine decks (Reveal.js, Swiper, custom transition locks & live counter animations), and single-page decks while stripping floating web player controls.
- **Layered Native OOXML Compilation**:
  - **Typography**: Cross-platform font mapping, letter/line spacing, super/subscripts, gradient text, shadows, and anchor-preserving anti-reflow calibration.
  - **Native Math (OMML)**: Pure Rust MathML-to-`[MS-ODRAWXML]` compiler supporting both inline and display equations with Unicode Mathematical Alphanumeric Symbols for consistent rendering in PowerPoint & WPS, plus clean Keynote fallbacks.
  - **Native Tables**: Full 2D `rowspan`/`colspan` grid occupancy tracking, proportional column widths, translucent fills, borders, and inline OMML inside table cells.
  - **Editable Native Charts**: Extracts live ECharts / Chart.js data into native `<c:chartSpace>` charts with embedded `.xlsx` workbooks for double-click editing inside PowerPoint.
  - **Hybrid Visual Shells**: Clean cards compile to native vector shapes; glassmorphism (`backdrop-filter`) and complex glows isolate into crisp transparent shells while keeping every text run 100% editable.
  - **Animations & Morph**: Converts WAAPI/CSS entrance effects into native `<p:timing>` auto-play animations and links `data-morph-id` anchors into native PowerPoint Morph transitions.
- **Visual Studio & Built-in Update Checker**: Preview slides, inspect/override individual elements (`auto` / `force-raster` / `exclude`), test live interactive web sandboxes, and check GitHub Releases for new versions right inside the About dialog.

---

## Download

Grab the pre-built installer for your OS from [**GitHub Releases**](https://github.com/yuripu1997/SlideCraft/releases):

| Platform | Installer | Prerequisite |
| :--- | :--- | :--- |
| **macOS (Apple Silicon / M1–M4)** | `SlideCraft_*_aarch64.dmg` | Chrome / Edge / Arc / Brave installed |
| **macOS (Intel)** | `SlideCraft_*_x64.dmg` | Chrome / Edge / Arc / Brave installed |
| **Windows (64-bit)** | `SlideCraft_*_x64-setup.exe` / `.msi` | Built-in Microsoft Edge or Chrome |
| **Linux (x64)** | `SlideCraft_*_amd64.AppImage` / `.deb` | Chrome / Chromium / Edge installed |

> **macOS Gatekeeper Note**: Since this open-source build is not notarized with a paid Apple Developer ID, run once if macOS blocks the first launch:
> ```bash
> xattr -cr /Applications/SlideCraft.app
> ```

---

## Standalone CLI

A standalone **1.4 MB** Rust CLI binary (`slidecraft`) is included for scripted or batch conversions:

```bash
# Build release CLI
cargo build --release -p slidecraft-cli

# Detect installed Chromium-based browser
./target/release/slidecraft detect-browser

# Convert an HTML file, ZIP bundle, or folder to native PPTX
./target/release/slidecraft convert ./my-slides/index.html ./output.pptx
./target/release/slidecraft convert ./my-slides-folder ./output.pptx
```

---

## Development & Building from Source

### Prerequisites

- **Rust** `1.80+` (`cargo`)
- **Node.js** `20+` (`npm`)
- System **Chrome / Edge / Chromium**

### Commands

```bash
# Install frontend dependencies
npm install

# Run Tauri 2 desktop app in dev mode
npm run dev:desktop

# Build native release installer for the current OS
npm run build:desktop

# Run all Rust workspace tests
cargo test --workspace
```

---

## Architecture

```text
SlideCraft/
├── crates/
│   ├── ir/             # Shared IR (DeckIR / SlideIR), CSS Color Level 4 parser, visual classifier & typography calibration
│   ├── omml/           # Pure Rust MathML -> [MS-ODRAWXML] native OMML equation compiler
│   ├── ooxml/          # Single-pass native PPTX compiler (shapes/text/tables/charts+XLSX/SVG/timing/Morph) & SAX auditor
│   ├── probe/          # System Chrome/Edge CDP WebSocket client, loopback sandbox server, 4-mode discovery & DOM extraction
│   └── cli/            # Standalone lightweight CLI binary (slidecraft)
├── src-tauri/          # Tauri 2 desktop shell (IPC commands, Channel streaming progress, native save & drag-drop)
├── web/                # React + TypeScript + CSS Modules desktop studio UI
└── .github/workflows/  # GitHub Actions multi-platform release workflow (macOS / Windows / Linux)
```

---

## Author, Community & License

- **Author**: [yuripu](https://github.com/yuripu1997)
- **License**: [MIT License](LICENSE)
- **Community**: [LINUX DO](https://linux.do/)

If SlideCraft saves you hours rebuilding AI-generated slides in PowerPoint, consider giving it a **Star**!
