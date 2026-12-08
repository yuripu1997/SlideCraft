export type Locale = 'en' | 'zh';

export interface Messages {
  app: {
    tagline: string;
    windowTitle: string;
  };
  header: {
    entrySummary: (entry: string, fileCount: number) => string;
    loadedAssetsTitle: string;
    switchEntryLabel: string;
    autoMergeAll: (count: number) => string;
    importAnother: string;
    htmlSpec: string;
    about: string;
    aboutUpdateTooltip: string;
    aboutTooltip: string;
    switchLangTooltip: string;
    fileRole: {
      html: string;
      css: string;
      js: string;
      image: string;
      font: string;
      other: string;
    };
  };
  importView: {
    heading: string;
    subheading: string;
    tabUpload: string;
    tabPaste: string;
    dropTitle: string;
    dropDesc: string;
    pickFileBtn: string;
    pickFolderBtn: string;
    pastePlaceholder: string;
    pasteSubmitBtn: string;
    sampleSectionTitle: string;
    sampleLoadAction: string;
    browserMissingNotice: string;
    pickBrowserBtn: string;
    busyReadingLocal: (name: string) => string;
    busyLoadingBundle: (name: string) => string;
    busyParsingHtml: string;
    busyLoadingSample: (name: string) => string;
    errEmptyPaste: string;
    errLocalRead: string;
    errParseFile: string;
    errParsePaste: string;
    errLoadSample: string;
    errSetBrowser: string;
    samples: Record<string, { description: string; metaLabel: string }>;
  };
  filmstrip: {
    headerTitle: (checked: number, total: number) => string;
    selectAll: string;
    deselectAll: string;
    selectSlideAria: (num: number) => string;
    moveUp: string;
    moveDown: string;
    slideFallbackTitle: (num: number) => string;
  };
  canvas: {
    modePreview: string;
    modeInspect: string;
    modeLive: string;
    pageMeta: (pos: string, total: string, w: number, h: number) => string;
    overrideAuto: string;
    overrideRaster: string;
    overrideExclude: string;
    pillRaster: string;
    pillExcluded: string;
    uncheckedNotice: string;
    probingNotice: string;
    closePopoverAria: string;
    selectedElementFallback: string;
    footerPreview: string;
    footerInspect: string;
    footerLive: string;
    liveIframeTitle: string;
    previewImgAlt: string;
    kind: {
      text: string;
      hybridShell: string;
      chart: string;
      math: string;
      table: string;
      svg: string;
      default: string;
    };
  };
  sidebar: {
    exportSettingsTitle: string;
    canvasSize: string;
    exportSlides: string;
    exportSlidesVal: (checked: number, total: number) => string;
    webChrome: string;
    webChromeStripped: (count: number) => string;
    webChromeKept: string;
    actionRestore: string;
    actionStrip: string;
    elementOverrides: string;
    elementOverridesVal: (count: number) => string;
    keepAnimTitle: string;
    keepAnimDesc: string;
    groupCardTitle: string;
    groupCardDesc: string;
    nativeChartMathTitle: string;
    nativeChartMathDesc: string;
    exportBtn: string;
    exportingBtn: string;
    saveAgainLink: string;
    redownloadLink: string;
    diagTitle: string;
    diagEmpty: string;
    diagEditableRate: string;
    diagStructure: string;
    diagStructureOk: string;
    diagStructureWarn: string;
    diagTextBoxes: string;
    diagGroups: string;
    diagChartsMath: string;
    diagSvgs: string;
    unitItems: (n: number) => string;
    unitGroups: (n: number) => string;
  };
  stream: {
    starting: string;
    completed: string;
    failed: string;
    disconnected: string;
    createFailed: string;
  };
  specDialog: {
    title: string;
    subtitle: string;
    loading: string;
    loadError: string;
    copyBtn: string;
    copiedBtn: string;
    closeAria: string;
  };
  aboutDialog: {
    ariaLabel: string;
    closeAria: string;
    currentVersion: string;
    author: string;
    githubRepo: string;
    license: string;
    checkingUpdate: string;
    updateAvailable: (ver: string) => string;
    upToDate: string;
    checkFailed: string;
    updateTitle: string;
    checkNowBtn: string;
    updateDescNew: (latest: string, current: string) => string;
    downloadNewBtn: string;
    updateDescOk: (current: string) => string;
    updateDescErrFallback: string;
    footerNote: string;
    errStatus: (code: number) => string;
    errNetwork: string;
  };
  dialogs: {
    pickBrowserTitle: string;
    pickFileTitle: string;
    pickFileFilterName: string;
    pickFolderTitle: string;
    savePptxTitle: string;
    savePptxFilterName: string;
    desktopOnlyError: string;
  };
}

export const MESSAGES: Record<Locale, Messages> = {
  en: {
    app: {
      tagline: 'Convert HTML slide decks 1:1 into natively editable PowerPoint (.pptx)',
      windowTitle: 'SlideCraft',
    },
    header: {
      entrySummary: (entry, fileCount) =>
        `Entry: ${entry} · ${fileCount} ${fileCount === 1 ? 'file' : 'files'}`,
      loadedAssetsTitle: 'Loaded Project Assets',
      switchEntryLabel: 'Switch entry page:',
      autoMergeAll: (count) => `Auto-merge all slides (${count} slides)`,
      importAnother: 'Import another',
      htmlSpec: 'HTML Guide',
      about: 'About',
      aboutUpdateTooltip: 'New version available',
      aboutTooltip: 'About SlideCraft',
      switchLangTooltip: 'Switch to Chinese (简体中文)',
      fileRole: {
        html: 'HTML Page',
        css: 'Stylesheet',
        js: 'Script',
        image: 'Image',
        font: 'Font',
        other: 'Asset',
      },
    },
    importView: {
      heading: 'Convert Web Slides to Editable PowerPoint',
      subheading:
        'Import an HTML file, ZIP project bundle, or local folder. Styles, scripts, and pagination are resolved automatically.',
      tabUpload: 'Upload Files or Folder',
      tabPaste: 'Paste HTML Source',
      dropTitle: 'Drop files or a project folder here',
      dropDesc:
        'Supports standalone .html, .zip bundles with JS / CSS / images, or local directories',
      pickFileBtn: 'Select File (.html / .zip)',
      pickFolderBtn: 'Select Folder',
      pastePlaceholder: 'Paste complete HTML presentation source code here...',
      pasteSubmitBtn: 'Parse HTML & Open Studio',
      sampleSectionTitle: 'Sample Projects',
      sampleLoadAction: 'Open →',
      browserMissingNotice:
        'No system Chrome / Edge / Chromium binary was detected automatically. Please install Chrome or Edge, or select an executable manually.',
      pickBrowserBtn: 'Select browser path',
      busyReadingLocal: (name) => `Reading ${name} and detecting slides...`,
      busyLoadingBundle: (name) => `Loading ${name} and detecting slides...`,
      busyParsingHtml: 'Rendering HTML source and detecting slides...',
      busyLoadingSample: (name) => `Loading ${name}...`,
      errEmptyPaste: 'Please enter or paste HTML source code first.',
      errLocalRead: 'Failed to load local path.',
      errParseFile: 'Failed to parse file.',
      errParsePaste: 'Failed to parse HTML source.',
      errLoadSample: 'Failed to load sample project.',
      errSetBrowser: 'Failed to set custom browser path.',
      samples: {
        'bundle-js-deck': {
          description: 'External CSS, ES Module keyboard pagination & lazy ECharts',
          metaLabel: '4 files',
        },
        'bundle-multi-html': {
          description: 'Index navigation shell with 3 standalone slide HTML pages',
          metaLabel: '5 files',
        },
        'fixture-01': {
          description: 'Glassmorphism cards, gradient headings & vector SVGs',
          metaLabel: 'Single file',
        },
      },
    },
    filmstrip: {
      headerTitle: (checked, total) => `Slides (${checked} / ${total} selected)`,
      selectAll: 'Select all',
      deselectAll: 'Deselect all',
      selectSlideAria: (num) => `Select slide ${num}`,
      moveUp: 'Move up',
      moveDown: 'Move down',
      slideFallbackTitle: (num) => `Slide ${num}`,
    },
    canvas: {
      modePreview: 'Preview',
      modeInspect: 'Inspect',
      modeLive: 'Live Web',
      pageMeta: (pos, total, w, h) => `Slide ${pos} / ${total} · ${w} × ${h} (16:9)`,
      overrideAuto: 'Convert to editable element (Default)',
      overrideRaster: 'Lock as crisp HD image',
      overrideExclude: 'Exclude from exported PPTX',
      pillRaster: 'HD Image',
      pillExcluded: 'Excluded',
      uncheckedNotice:
        'This slide is currently excluded from export. Check it on the left to inspect elements.',
      probingNotice: 'Analyzing slide layout and elements...',
      closePopoverAria: 'Close element menu',
      selectedElementFallback: 'Selected element',
      footerPreview: 'Use ↑ / ↓ arrow keys to switch slides',
      footerInspect:
        'Click any element on the canvas to lock it as an HD image or exclude it from export',
      footerLive:
        'Running original HTML in an isolated sandbox — clicking thumbnails syncs slides automatically',
      liveIframeTitle: 'Live HTML sandbox preview',
      previewImgAlt: 'Slide preview',
      kind: {
        text: 'Editable Text',
        hybridShell: 'Card Backdrop Layer',
        chart: 'Native Chart',
        math: 'Math Equation',
        table: 'Native Table',
        svg: 'Vector SVG',
        default: 'Graphic Element',
      },
    },
    sidebar: {
      exportSettingsTitle: 'Export Settings',
      canvasSize: 'Canvas Size',
      exportSlides: 'Slides to Export',
      exportSlidesVal: (checked, total) => `${checked} of ${total} slides`,
      webChrome: 'Web Player Controls',
      webChromeStripped: (count) => `Auto-stripped (${count})`,
      webChromeKept: 'Keep original controls',
      actionRestore: 'Restore',
      actionStrip: 'Strip',
      elementOverrides: 'Element Overrides',
      elementOverridesVal: (count) => `${count} customized`,
      keepAnimTitle: 'Keep Animations & Morph',
      keepAnimDesc: 'Preserve entrance effects and cross-slide Morph transitions',
      groupCardTitle: 'Group Card Layers',
      groupCardDesc: 'Combine card backgrounds with text so cards move together',
      nativeChartMathTitle: 'Editable Charts & Equations',
      nativeChartMathDesc: 'Double-click charts and formulas to edit natively in PowerPoint',
      exportBtn: 'Export PowerPoint (.pptx)',
      exportingBtn: 'Compiling PowerPoint...',
      saveAgainLink: 'Save .pptx again',
      redownloadLink: 'Download .pptx again',
      diagTitle: 'Conversion Diagnostics',
      diagEmpty:
        'Export or open Inspect mode to view editable fidelity metrics and element counts.',
      diagEditableRate: 'Editable Text Fidelity',
      diagStructure: 'OOXML Schema Audit',
      diagStructureOk: 'Passed',
      diagStructureWarn: 'Warnings',
      diagTextBoxes: 'Editable Text Boxes',
      diagGroups: 'Grouped Cards',
      diagChartsMath: 'Native Charts & Math',
      diagSvgs: 'Vector SVGs',
      unitItems: (n) => `${n}`,
      unitGroups: (n) => `${n}`,
    },
    stream: {
      starting: 'Starting conversion job...',
      completed: 'PowerPoint file ready',
      failed: 'Conversion failed',
      disconnected: 'Disconnected from local compiler service',
      createFailed: 'Unable to start conversion task',
    },
    specDialog: {
      title: 'HTML Slide Authoring Guide',
      subtitle:
        'Include this prompt guide when generating HTML slides for the cleanest editable PPTX output',
      loading: 'Loading guide...',
      loadError: 'Unable to load guide content. Please try again.',
      copyBtn: 'Copy Guide',
      copiedBtn: 'Copied',
      closeAria: 'Close dialog',
    },
    aboutDialog: {
      ariaLabel: 'About SlideCraft',
      closeAria: 'Close dialog',
      currentVersion: 'Version',
      author: 'Author',
      githubRepo: 'GitHub Repository',
      license: 'License',
      checkingUpdate: 'Checking GitHub for updates...',
      updateAvailable: (ver) => `New version v${ver} available`,
      upToDate: 'You are up to date',
      checkFailed: 'Update check failed',
      updateTitle: 'Updates',
      checkNowBtn: 'Check Updates',
      updateDescNew: (latest, current) =>
        `v${latest} is now available on GitHub (current: v${current}). Open Releases to download the latest installer.`,
      downloadNewBtn: 'Download on GitHub',
      updateDescOk: (current) =>
        `Checked against GitHub Releases — v${current} is the latest release.`,
      updateDescErrFallback: 'Unable to reach GitHub right now. Please try again later.',
      footerNote: 'Powered by pure Rust OOXML/OMML compiler & system Chrome/Edge CDP',
      errStatus: (code) => `GitHub API returned status ${code}. Please try again later.`,
      errNetwork: 'Could not connect to GitHub. Please check your network connection.',
    },
    dialogs: {
      pickBrowserTitle: 'Select Chrome / Edge / Chromium Executable',
      pickFileTitle: 'Select HTML or ZIP Presentation',
      pickFileFilterName: 'HTML / ZIP Presentations',
      pickFolderTitle: 'Select Local Presentation Folder',
      savePptxTitle: 'Save Native PowerPoint File',
      savePptxFilterName: 'PowerPoint Presentation',
      desktopOnlyError: 'Direct local path import is only available in the desktop app.',
    },
  },
  zh: {
    app: {
      tagline: '将 HTML 演示文稿 1:1 转换为原生可编辑 PowerPoint',
      windowTitle: 'SlideCraft',
    },
    header: {
      entrySummary: (entry, fileCount) => `入口: ${entry} · ${fileCount} 个文件`,
      loadedAssetsTitle: '已加载的工程资源列表',
      switchEntryLabel: '切换入口页面：',
      autoMergeAll: (count) => `自动合并全部分页 (${count} 页)`,
      importAnother: '导入其他文件',
      htmlSpec: 'HTML 编写规范',
      about: '关于',
      aboutUpdateTooltip: '发现新版本可更新',
      aboutTooltip: '关于 SlideCraft',
      switchLangTooltip: 'Switch to English',
      fileRole: {
        html: 'HTML 页面',
        css: '样式表',
        js: '脚本模块',
        image: '图片资源',
        font: '字体资源',
        other: '附属文件',
      },
    },
    importView: {
      heading: '将网页演示转换为可编辑 PowerPoint',
      subheading:
        '导入 HTML 文件、ZIP 工程压缩包或本地目录，自动加载样式脚本并识别分页。',
      tabUpload: '上传文件或文件夹',
      tabPaste: '粘贴 HTML 代码',
      dropTitle: '将文件或项目文件夹拖入此处',
      dropDesc: '支持 .html 单文件、含 JS / CSS / 图片资源的 .zip 压缩包或本地目录',
      pickFileBtn: '选择文件 (.html / .zip)',
      pickFolderBtn: '选择文件夹',
      pastePlaceholder: '在此粘贴完整的 HTML 幻灯片源码...',
      pasteSubmitBtn: '解析代码并进入工作台',
      sampleSectionTitle: '示例工程测试',
      sampleLoadAction: '载入 →',
      browserMissingNotice:
        '未自动检测到本机 Chrome / Edge 浏览器内核，请安装 Chrome / Edge 或手动指定可执行文件。',
      pickBrowserBtn: '手动指定浏览器路径',
      busyReadingLocal: (name) => `正在读取本地路径 ${name} 并识别幻灯片分页...`,
      busyLoadingBundle: (name) => `正在加载 ${name} 并识别幻灯片分页...`,
      busyParsingHtml: '正在渲染 HTML 源码并识别分页...',
      busyLoadingSample: (name) => `正在载入 ${name} ...`,
      errEmptyPaste: '请先输入或粘贴 HTML 代码',
      errLocalRead: '本地路径解析失败',
      errParseFile: '文件解析失败',
      errParsePaste: '源码解析失败',
      errLoadSample: '加载示例失败',
      errSetBrowser: '设置浏览器路径失败',
      samples: {
        'bundle-js-deck': {
          description: '含外部 CSS、ES Module 方向键动态翻页与按需渲染图表',
          metaLabel: '4 个文件',
        },
        'bundle-multi-html': {
          description: '含 index 导航外壳与 3 张独立子页面 HTML 集合',
          metaLabel: '5 个文件',
        },
        'fixture-01': {
          description: '毛玻璃卡片、渐变标题与矢量图标单页样张',
          metaLabel: '单文件',
        },
      },
    },
    filmstrip: {
      headerTitle: (checked, total) => `幻灯片 (${checked} / ${total} 已选)`,
      selectAll: '全选',
      deselectAll: '取消全选',
      selectSlideAria: (num) => `选择第 ${num} 页`,
      moveUp: '上移一页',
      moveDown: '下移一页',
      slideFallbackTitle: (num) => `第 ${num} 页`,
    },
    canvas: {
      modePreview: '预览画面',
      modeInspect: '元素微调',
      modeLive: '原网页运行',
      pageMeta: (pos, total, w, h) =>
        `第 ${pos} / ${total} 页 · ${w} × ${h} (16:9)`,
      overrideAuto: '智能转为可编辑元素 (默认)',
      overrideRaster: '锁定为高清图片保留外观',
      overrideExclude: '从导出的 PPT 中移除',
      pillRaster: '图片保留',
      pillExcluded: '已移除',
      uncheckedNotice: '此页当前未勾选导出，勾选左侧复选框后可微调页面元素',
      probingNotice: '正在分析页面元素布局结构...',
      closePopoverAria: '关闭元素菜单',
      selectedElementFallback: '选中的页面元素',
      footerPreview: '使用键盘 ↑ ↓ 键快速切换幻灯片',
      footerInspect:
        '点击画布上的元素，可单独锁定为高清图片或从导出的 PPT 中移除',
      footerLive: '当前在隔离沙箱中运行原始网页，点击左侧缩略图会自动同步翻页',
      liveIframeTitle: '原网页沙箱运行预览',
      previewImgAlt: '幻灯片画面预览',
      kind: {
        text: '可编辑文本',
        hybridShell: '卡片背景层',
        chart: '数据图表',
        math: '数学公式',
        table: '数据表格',
        svg: '矢量图形',
        default: '页面图形',
      },
    },
    sidebar: {
      exportSettingsTitle: '导出设置',
      canvasSize: '画布尺寸',
      exportSlides: '导出页数',
      exportSlidesVal: (checked, total) => `${checked} 页 (共 ${total} 页)`,
      webChrome: '网页翻页条',
      webChromeStripped: (count) => `已自动清理 ${count} 处`,
      webChromeKept: '保留原网页控件',
      actionRestore: '恢复',
      actionStrip: '清理',
      elementOverrides: '元素微调',
      elementOverridesVal: (count) => `已自定义 ${count} 处`,
      keepAnimTitle: '保留入场与平滑切换动画',
      keepAnimDesc: '还原网页元素进入动效与跨页平滑过渡',
      groupCardTitle: '自动组合卡片背景与文字',
      groupCardDesc: '在 PowerPoint 中可整体拖拽卡片模块',
      nativeChartMathTitle: '图表与公式转为可编辑对象',
      nativeChartMathDesc: '支持在演示文稿中直接双击修改数据与公式',
      exportBtn: '导出 PowerPoint (.pptx)',
      exportingBtn: '正在生成 PowerPoint...',
      saveAgainLink: '重新保存 .pptx',
      redownloadLink: '重新下载 .pptx',
      diagTitle: '查看解析诊断详情',
      diagEmpty:
        '执行导出或打开元素微调后，此处将展示本次转换的可编辑还原度与元素统计。',
      diagEditableRate: '可编辑文本还原率',
      diagStructure: '演示文稿结构校验',
      diagStructureOk: '通过',
      diagStructureWarn: '存在警告',
      diagTextBoxes: '可编辑文本框',
      diagGroups: '卡片组合模块',
      diagChartsMath: '原生图表与公式',
      diagSvgs: '高清矢量图形',
      unitItems: (n) => `${n} 处`,
      unitGroups: (n) => `${n} 组`,
    },
    stream: {
      starting: '正在启动转换任务...',
      completed: '已生成 PowerPoint 文件',
      failed: '转换失败',
      disconnected: '与本地编译服务的流式连接已断开',
      createFailed: '无法创建转换任务',
    },
    specDialog: {
      title: 'HTML 幻灯片编写规范',
      subtitle: '在生成网页幻灯片时附带此规范，可获得最佳的可编辑还原效果',
      loading: '正在读取编写规范...',
      loadError: '无法加载规范内容，请稍后重试。',
      copyBtn: '复制规范',
      copiedBtn: '已复制',
      closeAria: '关闭窗口',
    },
    aboutDialog: {
      ariaLabel: '关于 SlideCraft',
      closeAria: '关闭窗口',
      currentVersion: '当前版本',
      author: '作者',
      githubRepo: 'GitHub 仓库',
      license: '开源协议',
      checkingUpdate: '正在连接 GitHub 检查最新版本...',
      updateAvailable: (ver) => `发现新版本 v${ver}`,
      upToDate: '当前已是最新版本',
      checkFailed: '更新检查失败',
      updateTitle: '版本更新',
      checkNowBtn: '检查更新',
      updateDescNew: (latest, current) =>
        `GitHub 已发布 v${latest}（当前运行 v${current}）。前往 Release 页面即可下载对应平台最新安装包。`,
      downloadNewBtn: '前往 GitHub 下载新版',
      updateDescOk: (current) =>
        `已与 GitHub Releases 同步比对，当前 v${current} 为最新稳定版。`,
      updateDescErrFallback: '无法连接 GitHub，请稍后重试。',
      footerNote: '基于原生 Rust OOXML / OMML 编译器与本机浏览器 CDP 引擎构建',
      errStatus: (code) => `GitHub 接口返回状态码 ${code}，请稍后再试`,
      errNetwork: '无法连接 GitHub 检查更新，请确认当前网络状态',
    },
    dialogs: {
      pickBrowserTitle: '选择本机 Chrome / Edge / Chromium 可执行文件',
      pickFileTitle: '选择 HTML 或 ZIP 工程文件',
      pickFileFilterName: 'HTML / ZIP 演示工程',
      pickFolderTitle: '选择包含 HTML 幻灯片的本地目录',
      savePptxTitle: '保存原生 PowerPoint 文件',
      savePptxFilterName: 'PowerPoint 演示文稿',
      desktopOnlyError: '仅桌面客户端支持直接读取本地文件路径',
    },
  },
};
