export type ElementOverrideMode = 'auto' | 'force-raster' | 'exclude';

export interface SampleAttachment {
  id: string;
  fileName: string;
  description: string;
  metaLabel: string;
}

export interface BundleFileInfo {
  relativePath: string;
  sizeBytes: number;
  category: 'html' | 'css' | 'js' | 'image' | 'font' | 'other';
  roleTag: string;
}

export interface BundleSession {
  sessionId: string;
  bundleName: string;
  files: BundleFileInfo[];
  htmlCandidates: string[];
  primaryEntryHtml: string;
  orderedSlideHtmls: string[];
  entryStrategy: 'single-html' | 'multi-html-ordered' | 'multi-html-shell';
  missingLocalRefs: string[];
}

export interface DiscoveredSlidePreview {
  slideId: string;
  pageNumber: number;
  title: string;
  widthPx: number;
  heightPx: number;
  mode: 'multi-html' | 'section-stack' | 'js-state-stepper' | 'single-page';
  entryHtml: string;
  locatorIndex: number;
  thumbnailDataUrl: string;
  strippedChromeControls: string[];
}

export interface BundleDiscoveryResult {
  sessionId: string;
  bundleName: string;
  activeEntryHtml: string;
  paginationMode: 'multi-html' | 'section-stack' | 'js-state-stepper' | 'single-page';
  strippedChromeCount: number;
  strippedChromeSelectors: string[];
  slides: DiscoveredSlidePreview[];
}

export interface SlideAuditMetrics {
  slideNumber: number;
  title: string;
  backgroundMode: string;
  nativeShapes: number;
  nativeTextBoxes: number;
  gradientTextRuns: number;
  hybridShells: number;
  vectorSvgs: number;
  nativeMathEquations: number;
  nativeTables: number;
  nativeCharts: number;
  compositeGroups: number;
  entranceAnimations: number;
  morphAnchors: number;
  hasMorphTransition: boolean;
}

export interface DeckAuditReport {
  sourcePath: string;
  slideCount: number;
  validOoxmlStructure: boolean;
  nativeEditableCharRatePct: number;
  totalSourceChars: number;
  totalEditablePptxChars: number;
  slides: SlideAuditMetrics[];
  issues: string[];
}

export interface InspectorElement {
  id: string;
  kind: string;
  rect: { x: number; y: number; width: number; height: number };
  groupId?: string;
  morphId?: string;
  summary: string;
}

export interface InspectorSlide {
  index: number;
  title: string;
  widthPx: number;
  heightPx: number;
  liveSandboxUrl: string;
  referenceScreenshotDataUrl?: string;
  elements: InspectorElement[];
}

export interface CompileResultPayload {
  filename: string;
  elapsedMs: number;
  pptxSizeBytes: number;
  audit: DeckAuditReport;
  slides: InspectorSlide[];
}

export interface CompileStreamEvent {
  jobId: string;
  status: 'running' | 'completed' | 'failed';
  stage: string;
  detail: string;
  percent: number;
  result?: CompileResultPayload;
  error?: string;
}
