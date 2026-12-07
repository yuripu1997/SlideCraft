# SlideCraft (HTML2PPT) 软件工程架构说明文档

本项目严格遵循前后端分离、关注点分离（Separation of Concerns）与领域分层架构（Clean Layered Architecture）规范构建。

---

## 一、系统分层拓扑

```text
17 html2ppt/
├── docs/                           # 工程文档层 (PRD 需求规范 + 架构设计)
├── spec/                           # HTML 幻灯片高保真编写规范与提示词协议
├── src/                            # 后端与核心编译器工程 (Node.js + Strict TypeScript)
│   ├── ir/                         # [领域模型层 Domain IR]
│   │   ├── types.ts                # DeckIR / SlideIR / ElementIR 强类型中间表示
│   │   ├── classifier.ts           # CSS 视觉能力分级器 (原生形状 vs 混合底壳)
│   │   └── typography.ts           # 锚点对称扩宽防跑版引擎与 0.5 pt/px 比例换算
│   ├── probe/                      # [基础设施采集层 Browser Probe]
│   │   ├── init-hooks.ts           # ECharts/Chart.js 拦截与 CSS 动画稳态帧快进
│   │   ├── deck-loader.ts          # 静态容器分页识别
│   │   ├── dom-extractor.ts        # 层叠上下文与 Range 字形边界测量
│   │   └── shell-rasterizer.ts     # 局部透明底壳剥离快照器
│   ├── compiler/                   # [编译输出层 OOXML Compiler]
│   │   ├── pptx-compiler.ts        # 基础矢量图形/富文本/表格/原生图表组装
│   │   ├── mathml-to-omml.ts       # KaTeX/MathJax MathML -> Office OMML 原生公式编译
│   │   └── ooxml/                  # ZIP/XML 后置增强 (打组/渐变字/矢量SVG/动画/Morph)
│   ├── bundle/                     # [应用编排层 Multi-File Bundle Engine]
│   │   ├── bundle-manager.ts       # ZIP/文件夹防穿越沙箱解压与内存级虚拟 HTTP 路由
│   │   ├── smart-discovery.ts      # 多 HTML 外壳剥离、JS 状态机方向键翻页嗅探与翻页条清理
│   │   └── bundle-compiler.ts      # 多模态分页编译与单元素策略覆盖重编译
│   ├── benchmark/                  # [质量保障层 QA & Audit]
│   │   └── evaluator.ts            # OOXML Schema 完整性、ID 唯一性与原生可编辑率审计
│   └── server/                     # [接口表现层 Presentation HTTP & SSE Layer]
│       ├── dto/api.types.ts        # 前后端强类型请求/响应与流式事件 DTO 契约
│       ├── services/
│       │   ├── workspace.service.ts    # 会话生命周期、智能嗅探与重编译服务
│       │   └── compile-job.service.ts  # 异步编译任务调度与 SSE 实时进度流广播
│       ├── routes/                 # 模块化路由控制器 (bundle.routes / compile.routes)
│       ├── utils/http-helpers.ts   # 统一异常处理、请求体大小保护与 SPA 静态托管
│       └── app.ts                  # HTTP 服务入口装配
└── web/                            # 前端单页应用 (React 18 + TypeScript + Vite + CSS Modules)
    └── src/
        ├── styles/
        │   ├── tokens.css          # 与 Figma `SlideCraft Tokens` 1:1 映射的设计令牌
        │   └── base.css            # 全局排版基线与盒模型重置
        ├── types/domain.ts         # 前端领域模型与 SSE 事件类型定义
        ├── api/                    # HTTP/SSE 通信层 (httpClient.ts / workspaceApi.ts)
        ├── hooks/                  # 业务逻辑与视图解耦的自定义 Hooks
        │   ├── useFileDropReceiver.ts    # 文件/ZIP/WebKitDirectory 递归目录读取
        │   ├── useCompileJobStream.ts    # EventSource (SSE) 实时转换进度订阅
        │   └── useWorkspaceController.ts # 两段式工作台核心状态控制器
        └── components/
            ├── ui/                 # 零业务耦合原子组件库 (Button / Switch / SegmentedControl / Popover / Collapsible)
            └── features/           # 两段式业务视图 (AppHeader / ImportView / StudioView / SpecDialog)
```

---

## 二、核心软件工程规范落实点

1. **Design Tokens 单一数据源同步**：Figma 中的 `SlideCraft Tokens`（暖调画纸 `#FAF9F7`、深炭墨字 `#141413`、PPT 暖朱砂强调色 `#D94E28`、阴影与圆角令牌）与 `web/src/styles/tokens.css` 保持 `1:1` 映射。
2. **严格 CSS Modules 样式隔离**：每个前端组件均配套独立的 `*.module.css`，除运行时计算的百分比元素框坐标、缩放比例与进度条宽度外，**零静态 JSX 内联样式**。
3. **两段式直达交互与非阻塞 SSE 流式反馈**：彻底取消繁琐多步向导与全屏阻塞弹窗；导入后直达三栏一体化工作台（左侧胶片流、中央三态画布与元素就近悬浮菜单、右侧导出面板与内联 `text/event-stream` 实时进度条）。
4. **安全边界防护**：ZIP 与目录上传实施路径规范化校验（防御 Zip-Slip 目录穿越）、请求体体积上限保护（`120 MB`），无头浏览器通过 CDP 内存级虚拟源站 `http://h2p.local` 隔离加载。
