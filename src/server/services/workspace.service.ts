import fs from 'node:fs/promises';
import path from 'node:path';
import {
  BundleCompilationArtifact,
  compileBundleSessionToPptx,
  ElementOverrideMode,
  recompileDeckWithOverrides,
} from '../../bundle/bundle-compiler.js';
import {
  BundleSandboxManager,
  UploadedRawFileEntry,
} from '../../bundle/bundle-manager.js';
import {
  BundleDiscoveryResult,
  discoverBundleSlides,
} from '../../bundle/smart-discovery.js';
import {
  CompileRequestDto,
  CompileResponseDto,
  DiscoverySessionResponseDto,
  OverrideResponseDto,
  SampleAttachmentDto,
} from '../dto/api.types.js';
import { HttpError } from '../utils/http-helpers.js';

interface SessionStateRecord {
  discovery: BundleDiscoveryResult;
  selectedSlideIds?: string[];
  lastFlags?: {
    stripPlayerChrome?: boolean;
    enableAnimations?: boolean;
    enableMorph?: boolean;
    enableGroups?: boolean;
  };
  compiledArtifact?: BundleCompilationArtifact;
  outputFilename: string;
}

export class WorkspaceService {
  private readonly records = new Map<string, SessionStateRecord>();

  constructor(
    public readonly sandboxManager: BundleSandboxManager,
    private readonly fixturesDir: string,
    private readonly sandboxBaseOrigin: string
  ) {}

  listBuiltinSamples(): SampleAttachmentDto[] {
    return [
      {
        id: 'bundle-js-deck',
        fileName: 'ai-strategy-deck.zip',
        description: '含外部 CSS、ES Module 方向键动态翻页与按需渲染图表',
        metaLabel: '4 个文件',
      },
      {
        id: 'bundle-multi-html',
        fileName: 'multi-html-slides.zip',
        description: '含 index 导航外壳与 3 张独立子页面 HTML 集合',
        metaLabel: '5 个文件',
      },
      {
        id: 'fixture-01',
        fileName: 'glassmorphism-bento.html',
        description: '毛玻璃卡片、渐变标题与矢量图标单页样张',
        metaLabel: '单文件',
      },
    ];
  }

  async createFromBuiltinSample(sampleId: string): Promise<DiscoverySessionResponseDto> {
    let session;
    if (sampleId === 'bundle-js-deck') {
      const zipPath = path.join(this.fixturesDir, 'bundles', 'ai-js-paginated-bundle.zip');
      const buf = await fs.readFile(zipPath);
      session = await this.sandboxManager.createSessionFromZip(buf, 'ai-strategy-deck.zip');
    } else if (sampleId === 'bundle-multi-html') {
      const zipPath = path.join(this.fixturesDir, 'bundles', 'multi-html-iframe-bundle.zip');
      const buf = await fs.readFile(zipPath);
      session = await this.sandboxManager.createSessionFromZip(buf, 'multi-html-slides.zip');
    } else if (sampleId === 'fixture-01') {
      const htmlPath = path.join(this.fixturesDir, '01-glassmorphism-bento.html');
      const buf = await fs.readFile(htmlPath);
      session = await this.sandboxManager.createSessionFromEntries(
        [{ relativePath: 'glassmorphism-bento.html', content: buf }],
        'glassmorphism-bento.html'
      );
    } else {
      throw new HttpError(404, `未知的示例工程 ID: ${sampleId}`);
    }

    return this.discoverAndRegisterSession(session);
  }

  async createFromZipUpload(
    bundleName: string,
    zipBase64: string
  ): Promise<DiscoverySessionResponseDto> {
    if (!zipBase64) throw new HttpError(400, '缺少 ZIP 文件内容');
    const buf = Buffer.from(zipBase64, 'base64');
    const session = await this.sandboxManager.createSessionFromZip(
      buf,
      bundleName || 'uploaded-deck.zip'
    );
    return this.discoverAndRegisterSession(session);
  }

  async createFromEntriesUpload(
    bundleName: string,
    entries: Array<{ relativePath: string; contentBase64: string }>
  ): Promise<DiscoverySessionResponseDto> {
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new HttpError(400, '上传的文件列表不能为空');
    }
    const rawEntries: UploadedRawFileEntry[] = entries.map((e) => ({
      relativePath: e.relativePath,
      content: Buffer.from(e.contentBase64, 'base64'),
    }));
    const session = await this.sandboxManager.createSessionFromEntries(
      rawEntries,
      bundleName || 'uploaded-project'
    );
    return this.discoverAndRegisterSession(session);
  }

  async reDiscoverEntry(
    sessionId: string,
    overrideEntryHtml?: string
  ): Promise<BundleDiscoveryResult> {
    const session = this.sandboxManager.getSession(sessionId);
    const rec = this.records.get(sessionId);
    if (!session || !rec) {
      throw new HttpError(404, '当前工程会话不存在或已过期，请重新导入');
    }

    const discovery = await discoverBundleSlides(
      session,
      `${this.sandboxBaseOrigin}/sandbox/${session.sessionId}/`,
      overrideEntryHtml || undefined
    );
    rec.discovery = discovery;
    return discovery;
  }

  async compileSession(
    dto: CompileRequestDto,
    onProgress?: (stage: string, detail: string, progressPct: number) => void
  ): Promise<CompileResponseDto> {
    const session = this.sandboxManager.getSession(dto.sessionId);
    const rec = this.records.get(dto.sessionId);
    if (!session || !rec) {
      throw new HttpError(404, '工程会话不存在或已过期，请重新导入');
    }

    rec.selectedSlideIds = dto.selectedSlideIds;
    rec.lastFlags = {
      stripPlayerChrome: dto.stripPlayerChrome,
      enableAnimations: dto.enableAnimations,
      enableMorph: dto.enableMorph,
      enableGroups: dto.enableGroups,
    };

    const artifact = await compileBundleSessionToPptx(
      session,
      rec.discovery.slides,
      `${this.sandboxBaseOrigin}/sandbox/${session.sessionId}/`,
      {
        selectedSlideIds: dto.selectedSlideIds,
        stripPlayerChrome: dto.stripPlayerChrome,
        enableAnimations: dto.enableAnimations,
        enableMorph: dto.enableMorph,
        enableGroups: dto.enableGroups,
        elementOverrides: dto.elementOverrides,
        onProgress,
      }
    );
    rec.compiledArtifact = artifact;

    const orderedPreviews =
      dto.selectedSlideIds && dto.selectedSlideIds.length > 0
        ? dto.selectedSlideIds
            .map((id) => rec.discovery.slides.find((s) => s.slideId === id))
            .filter(Boolean)
        : rec.discovery.slides;

    const slides = artifact.deckIR.slides.map((s, idx) => {
      const preview = orderedPreviews[idx];
      return {
        index: s.index,
        title: s.title,
        widthPx: s.widthPx,
        heightPx: s.heightPx,
        liveSandboxUrl: preview
          ? `/sandbox/${session.sessionId}/${preview.entryHtml}`
          : `/sandbox/${session.sessionId}/${session.primaryEntryHtml}`,
        referenceScreenshotDataUrl: s.referenceScreenshotDataUrl,
        elements: s.elements.map((e) => ({
          id: e.id,
          kind: e.kind,
          rect: e.rect,
          groupId: e.groupId,
          morphId: e.morphId,
          summary:
            e.kind === 'text'
              ? e.runs.map((r) => r.text).join('').slice(0, 64)
              : e.kind === 'hybrid-shell'
              ? '复杂背景卡片层'
              : e.kind === 'math'
              ? e.latex || '数学公式'
              : e.kind === 'chart'
              ? '数据图表'
              : e.kind === 'table'
              ? `数据表格 (${e.rows.length} 行)`
              : e.kind === 'svg'
              ? '矢量图形'
              : '图形元素',
        })),
      };
    });

    return {
      filename: rec.outputFilename,
      elapsedMs: artifact.elapsedMs,
      pptxSizeBytes: artifact.pptxBuffer.byteLength,
      audit: artifact.audit,
      slides,
    };
  }

  async applyOverrides(
    sessionId: string,
    elementOverrides: Record<string, ElementOverrideMode>
  ): Promise<OverrideResponseDto> {
    const session = this.sandboxManager.getSession(sessionId);
    const rec = this.records.get(sessionId);
    if (!session || !rec || !rec.compiledArtifact) {
      throw new HttpError(404, '请先执行一次解析或导出后再覆盖节点策略');
    }

    const needsRasterCapture = Object.entries(elementOverrides).some(
      ([k, mode]) =>
        mode === 'force-raster' && !rec.compiledArtifact!.fullElementSnapshots.has(k)
    );

    if (needsRasterCapture) {
      rec.compiledArtifact = await compileBundleSessionToPptx(
        session,
        rec.discovery.slides,
        `${this.sandboxBaseOrigin}/sandbox/${session.sessionId}/`,
        {
          selectedSlideIds: rec.selectedSlideIds,
          ...rec.lastFlags,
          elementOverrides,
        }
      );
    } else {
      const updated = await recompileDeckWithOverrides(
        rec.compiledArtifact.deckIR,
        elementOverrides,
        rec.compiledArtifact.fullElementSnapshots,
        rec.lastFlags
      );
      rec.compiledArtifact.pptxBuffer = updated.pptxBuffer;
      rec.compiledArtifact.audit = updated.audit;
    }

    return {
      pptxSizeBytes: rec.compiledArtifact.pptxBuffer.byteLength,
      audit: rec.compiledArtifact.audit,
    };
  }

  getDownloadablePptx(sessionId: string): { filename: string; buffer: Buffer } {
    const rec = this.records.get(sessionId);
    if (!rec || !rec.compiledArtifact) {
      throw new HttpError(404, '未找到已生成的 PPTX 文件');
    }
    return {
      filename: rec.outputFilename,
      buffer: rec.compiledArtifact.pptxBuffer,
    };
  }

  private async discoverAndRegisterSession(
    session: Awaited<ReturnType<BundleSandboxManager['createSessionFromZip']>>
  ): Promise<DiscoverySessionResponseDto> {
    const discovery = await discoverBundleSlides(
      session,
      `${this.sandboxBaseOrigin}/sandbox/${session.sessionId}/`
    );
    const cleanBase = session.bundleName.replace(/\.(zip|html?)$/i, '') || 'presentation';
    this.records.set(session.sessionId, {
      discovery,
      outputFilename: `${cleanBase}.pptx`,
    });
    return { session, discovery };
  }
}
