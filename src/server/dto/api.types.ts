import type { DeckAuditReport } from '../../benchmark/evaluator.js';
import type { ElementOverrideMode } from '../../bundle/bundle-compiler.js';
import type { BundleSession } from '../../bundle/bundle-manager.js';
import type { BundleDiscoveryResult } from '../../bundle/smart-discovery.js';
import type { BoundingBox } from '../../ir/types.js';

export interface SampleAttachmentDto {
  id: string;
  fileName: string;
  description: string;
  metaLabel: string;
}

export interface UploadZipRequestDto {
  bundleName: string;
  zipBase64: string;
}

export interface UploadEntriesRequestDto {
  bundleName: string;
  entries: Array<{
    relativePath: string;
    contentBase64: string;
  }>;
}

export interface DiscoverRequestDto {
  sessionId: string;
  overrideEntryHtml?: string;
}

export interface DiscoverySessionResponseDto {
  session: BundleSession;
  discovery: BundleDiscoveryResult;
}

export interface CompileRequestDto {
  sessionId: string;
  selectedSlideIds?: string[];
  stripPlayerChrome?: boolean;
  enableAnimations?: boolean;
  enableMorph?: boolean;
  enableGroups?: boolean;
  convertChartsAndMath?: boolean;
  elementOverrides?: Record<string, ElementOverrideMode>;
}

export interface InspectorElementDto {
  id: string;
  kind: string;
  rect: BoundingBox;
  groupId?: string;
  morphId?: string;
  summary: string;
}

export interface InspectorSlideDto {
  index: number;
  title: string;
  widthPx: number;
  heightPx: number;
  liveSandboxUrl: string;
  referenceScreenshotDataUrl?: string;
  elements: InspectorElementDto[];
}

export interface CompileResponseDto {
  filename: string;
  elapsedMs: number;
  pptxSizeBytes: number;
  audit: DeckAuditReport;
  slides: InspectorSlideDto[];
}

export interface CompileJobProgressEventDto {
  jobId: string;
  status: 'running' | 'completed' | 'failed';
  stage: string;
  detail: string;
  percent: number;
  result?: CompileResponseDto;
  error?: string;
}

export interface OverrideRequestDto {
  sessionId: string;
  elementOverrides: Record<string, ElementOverrideMode>;
}

export interface OverrideResponseDto {
  pptxSizeBytes: number;
  audit: DeckAuditReport;
}
