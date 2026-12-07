import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';

import type { BrowserContext } from 'playwright';

export interface BundleFileInfo {
  relativePath: string;
  sizeBytes: number;
  category: 'html' | 'css' | 'js' | 'image' | 'font' | 'other';
  roleTag: string;
}

export type EntryDetectionStrategy = 'single-html' | 'multi-html-ordered' | 'multi-html-shell';

export interface BundleSession {
  sessionId: string;
  bundleName: string;
  rootDir: string;
  createdAt: number;
  files: BundleFileInfo[];
  htmlCandidates: string[];
  primaryEntryHtml: string;
  orderedSlideHtmls: string[];
  entryStrategy: EntryDetectionStrategy;
  missingLocalRefs: string[];
}

export interface UploadedRawFileEntry {
  relativePath: string;
  content: Buffer;
}

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

const IGNORED_PATH_SEGMENTS = new Set(['__MACOSX', '.git', 'node_modules', '.DS_Store', 'Thumbs.db']);

function shouldIgnoreEntry(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized) return true;
  const parts = normalized.split('/');
  for (const p of parts) {
    if (IGNORED_PATH_SEGMENTS.has(p) || p.startsWith('._')) return true;
  }
  return false;
}

function classifyFileCategory(ext: string): BundleFileInfo['category'] {
  if (ext === '.html' || ext === '.htm') return 'html';
  if (ext === '.css') return 'css';
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') return 'js';
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.ico'].includes(ext)) return 'image';
  if (['.woff2', '.woff', '.ttf', '.otf'].includes(ext)) return 'font';
  return 'other';
}

/**
 * Strips a single redundant outer wrapper folder when all uploaded files share one root directory
 * (e.g. `my-deck/index.html`, `my-deck/css/app.css` -> `index.html`, `css/app.css`).
 */
function stripSharedSingleRootFolder(entries: UploadedRawFileEntry[]): UploadedRawFileEntry[] {
  const cleaned = entries
    .map((e) => ({
      relativePath: e.relativePath.replace(/\\/g, '/').replace(/^\/+/, ''),
      content: e.content,
    }))
    .filter((e) => !shouldIgnoreEntry(e.relativePath));

  if (cleaned.length === 0) return [];

  const firstSegments = new Set(
    cleaned.map((e) => {
      const idx = e.relativePath.indexOf('/');
      return idx > 0 ? e.relativePath.slice(0, idx) : '';
    })
  );

  if (firstSegments.size === 1 && !firstSegments.has('')) {
    const prefix = `${Array.from(firstSegments)[0]}/`;
    return cleaned.map((e) => ({
      relativePath: e.relativePath.slice(prefix.length),
      content: e.content,
    }));
  }

  return cleaned;
}

export const PLAYWRIGHT_SANDBOX_ORIGIN = 'http://h2p.local';

/**
 * Registers an in-process CDP HTTP origin router (`http://h2p.local/sandbox/<sessionId>/*`)
 * on a Playwright BrowserContext so ES Modules (`type="module"`), relative CSS `url(...)`,
 * WebFonts, and `fetch()` execute under a true HTTP origin without requiring TCP sockets!
 */
export async function attachSandboxRouteToContext(
  context: BrowserContext,
  session: BundleSession,
  workspaceRootFallback?: string
): Promise<string> {
  const basePrefix = `/sandbox/${session.sessionId}/`;

  await context.route(`${PLAYWRIGHT_SANDBOX_ORIGIN}/**`, async (route) => {
    const reqUrl = new URL(route.request().url());
    const pathname = decodeURIComponent(reqUrl.pathname);

    // Check node_modules fallback first
    if (workspaceRootFallback && pathname.includes('node_modules/')) {
      const nmIdx = pathname.indexOf('node_modules/');
      const nmRel = pathname.slice(nmIdx);
      const fallbackPath = path.resolve(workspaceRootFallback, nmRel);
      const allowedNmRoot = path.resolve(workspaceRootFallback, 'node_modules');
      if (fallbackPath.startsWith(allowedNmRoot + path.sep)) {
        try {
          const body = await fs.readFile(fallbackPath);
          const ext = path.extname(fallbackPath).toLowerCase();
          await route.fulfill({
            status: 200,
            contentType: MIME_MAP[ext] || 'application/octet-stream',
            headers: { 'Access-Control-Allow-Origin': '*' },
            body,
          });
          return;
        } catch {
          // continue
        }
      }
    }

    const relSub = pathname.startsWith(basePrefix)
      ? pathname.slice(basePrefix.length)
      : pathname.replace(/^\/+/, '');
    const cleanRel = relSub || session.primaryEntryHtml;
    const candidatePath = path.resolve(session.rootDir, cleanRel);

    if (
      candidatePath.startsWith(session.rootDir + path.sep) ||
      candidatePath === session.rootDir
    ) {
      try {
        const body = await fs.readFile(candidatePath);
        const ext = path.extname(candidatePath).toLowerCase();
        await route.fulfill({
          status: 200,
          contentType: MIME_MAP[ext] || 'application/octet-stream',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body,
        });
        return;
      } catch {
        // not found
      }
    }

    await route.fulfill({ status: 404, body: 'Not Found' });
  });

  return `${PLAYWRIGHT_SANDBOX_ORIGIN}${basePrefix}`;
}

export class BundleSandboxManager {
  private sessions = new Map<string, BundleSession>();

  getSession(sessionId: string): BundleSession | undefined {
    return this.sessions.get(sessionId);
  }

  /**
   * Unpacks a `.zip` buffer into an isolated sandbox workspace and analyzes its HTML entry structure.
   */
  async createSessionFromZip(zipBuffer: Buffer, bundleName = 'uploaded-bundle.zip'): Promise<BundleSession> {
    const zip = await JSZip.loadAsync(zipBuffer);
    const rawEntries: UploadedRawFileEntry[] = [];

    for (const [relPath, zipObj] of Object.entries(zip.files)) {
      if (zipObj.dir || shouldIgnoreEntry(relPath)) continue;
      const content = await zipObj.async('nodebuffer');
      rawEntries.push({ relativePath: relPath, content });
    }

    return this.createSessionFromEntries(rawEntries, bundleName);
  }

  /**
   * Creates an isolated sandbox session from an array of files (folder upload, single `.html`, or pasted HTML).
   */
  async createSessionFromEntries(
    rawEntries: UploadedRawFileEntry[],
    bundleName = 'uploaded-project'
  ): Promise<BundleSession> {
    const normalizedEntries = stripSharedSingleRootFolder(rawEntries);
    if (normalizedEntries.length === 0) {
      throw new Error('上传的文件包中未找到有效文件');
    }

    const sessionId = crypto.randomBytes(8).toString('hex');
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), `h2p-bundle-${sessionId}-`));

    const fileInfos: BundleFileInfo[] = [];
    const htmlContents = new Map<string, string>();
    const existingRelPaths = new Set<string>();

    for (const entry of normalizedEntries) {
      // Strict Zip-Slip / path-traversal guard
      const safeRel = path.posix
        .normalize(entry.relativePath)
        .replace(/^(\.\.(\/|\\|$))+/, '')
        .replace(/^\/+/, '');
      const destPath = path.resolve(rootDir, safeRel);
      if (!destPath.startsWith(rootDir + path.sep) && destPath !== rootDir) {
        continue;
      }

      await fs.mkdir(path.dirname(destPath), { recursive: true });
      await fs.writeFile(destPath, entry.content);
      existingRelPaths.add(safeRel);

      const ext = path.extname(safeRel).toLowerCase();
      const category = classifyFileCategory(ext);
      if (category === 'html') {
        htmlContents.set(safeRel, entry.content.toString('utf-8'));
      }

      fileInfos.push({
        relativePath: safeRel,
        sizeBytes: entry.content.byteLength,
        category,
        roleTag:
          category === 'css'
            ? '样式表'
            : category === 'js'
            ? '脚本模块'
            : category === 'font'
            ? '字体资源'
            : category === 'image'
            ? '图像/SVG'
            : category === 'html'
            ? 'HTML 页面'
            : '静态资源',
      });
    }

    const htmlCandidates = Array.from(htmlContents.keys()).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
    );
    if (htmlCandidates.length === 0) {
      throw new Error('上传的文件包中未检测到任何 .html 网页文件');
    }

    const entryAnalysis = analyzeHtmlEntryPoints(htmlCandidates, htmlContents, existingRelPaths);

    // Annotate fileInfos with detected entry / slide roles
    for (const fi of fileInfos) {
      if (fi.relativePath === entryAnalysis.primaryEntryHtml) {
        fi.roleTag =
          entryAnalysis.entryStrategy === 'multi-html-shell' ? '导航外壳' : '主入口';
      } else if (entryAnalysis.orderedSlideHtmls.includes(fi.relativePath)) {
        const idx = entryAnalysis.orderedSlideHtmls.indexOf(fi.relativePath) + 1;
        fi.roleTag = `第 ${String(idx).padStart(2, '0')} 页`;
      }
    }

    // Sort files so HTML entry appears at top, followed by CSS, JS, Fonts, Images
    const catOrder: Record<BundleFileInfo['category'], number> = {
      html: 0,
      css: 1,
      js: 2,
      font: 3,
      image: 4,
      other: 5,
    };
    fileInfos.sort((a, b) => {
      if (a.relativePath === entryAnalysis.primaryEntryHtml) return -1;
      if (b.relativePath === entryAnalysis.primaryEntryHtml) return 1;
      const cDiff = catOrder[a.category] - catOrder[b.category];
      if (cDiff !== 0) return cDiff;
      return a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true });
    });

    const session: BundleSession = {
      sessionId,
      bundleName,
      rootDir,
      createdAt: Date.now(),
      files: fileInfos,
      htmlCandidates,
      ...entryAnalysis,
    };

    this.sessions.set(sessionId, session);
    return session;
  }

  /**
   * Serves static files from `/sandbox/:sessionId/<subPath>` over HTTP so ES Modules,
   * relative CSS `url(...)`, WebFonts, and fetch() calls execute without `file://` CORS blocks!
   */
  async serveSandboxRequest(
    sessionId: string,
    subPath: string,
    res: http.ServerResponse,
    workspaceRootFallback?: string
  ): Promise<boolean> {
    const fullCheck = `${sessionId}/${subPath}`;
    if (workspaceRootFallback && fullCheck.includes('node_modules/')) {
      const nmIdx = fullCheck.indexOf('node_modules/');
      const nmRel = fullCheck.slice(nmIdx).split('?')[0];
      const fallbackPath = path.resolve(workspaceRootFallback, nmRel);
      const allowedNmRoot = path.resolve(workspaceRootFallback, 'node_modules');
      if (fallbackPath.startsWith(allowedNmRoot + path.sep)) {
        try {
          const buf = await fs.readFile(fallbackPath);
          const ext = path.extname(fallbackPath).toLowerCase();
          res.writeHead(200, {
            'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
            'Access-Control-Allow-Origin': '*',
          });
          res.end(buf);
          return true;
        } catch {
          // ignore and continue
        }
      }
    }

    const session = this.sessions.get(sessionId);
    if (!session) return false;

    const cleanSub = decodeURIComponent(subPath.split('?')[0]).replace(/^\/+/, '') || session.primaryEntryHtml;
    const candidatePath = path.resolve(session.rootDir, cleanSub);

    // Prevent directory traversal outside sandbox root
    if (candidatePath.startsWith(session.rootDir + path.sep) || candidatePath === session.rootDir) {
      try {
        const stat = await fs.stat(candidatePath);
        if (stat.isFile()) {
          const ext = path.extname(candidatePath).toLowerCase();
          const mime = MIME_MAP[ext] || 'application/octet-stream';
          const buf = await fs.readFile(candidatePath);
          res.writeHead(200, {
            'Content-Type': mime,
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store',
          });
          res.end(buf);
          return true;
        }
      } catch {
        // Fall through to node_modules vendor fallback if local fixture referenced ../node_modules
      }
    }

    // Fallback for local vendor libraries (e.g. node_modules/echarts or node_modules/katex)
    if (workspaceRootFallback && cleanSub.includes('node_modules/')) {
      const nmIdx = cleanSub.indexOf('node_modules/');
      const nmRel = cleanSub.slice(nmIdx);
      const fallbackPath = path.resolve(workspaceRootFallback, nmRel);
      const allowedNmRoot = path.resolve(workspaceRootFallback, 'node_modules');
      if (fallbackPath.startsWith(allowedNmRoot + path.sep)) {
        try {
          const buf = await fs.readFile(fallbackPath);
          const ext = path.extname(fallbackPath).toLowerCase();
          res.writeHead(200, {
            'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
            'Access-Control-Allow-Origin': '*',
          });
          res.end(buf);
          return true;
        } catch {
          return false;
        }
      }
    }

    return false;
  }

  async cleanupAll(): Promise<void> {
    for (const session of this.sessions.values()) {
      await fs.rm(session.rootDir, { recursive: true, force: true }).catch(() => {});
    }
    this.sessions.clear();
  }
}

/**
 * Analyzes all `.html` files inside an uploaded bundle to automatically distinguish:
 * 1. Single HTML entry (`index.html` or sole `.html`)
 * 2. Wrapper Shell + Multi-HTML sub-slides (`index.html` referencing `slides/01.html`, `02.html` via iframe/links/JS array)
 * 3. Ordered Multi-HTML slide deck (`slide-01.html`, `slide-02.html`...)
 * Also checks local CSS/JS `<link>` and `<script>` references for missing files.
 */
function analyzeHtmlEntryPoints(
  htmlCandidates: string[],
  htmlContents: Map<string, string>,
  existingRelPaths: Set<string>
): {
  primaryEntryHtml: string;
  orderedSlideHtmls: string[];
  entryStrategy: EntryDetectionStrategy;
  missingLocalRefs: string[];
} {
  const missingLocalRefs = new Set<string>();

  function collectMissingAssets(htmlRelPath: string, htmlSrc: string) {
    const dir = path.posix.dirname(htmlRelPath);
    const refRegex = /\b(?:src|href)\s*=\s*["']([^"'#?]+)["']/gi;
    let m: RegExpExecArray | null;
    while ((m = refRegex.exec(htmlSrc)) !== null) {
      const ref = m[1].trim();
      if (
        !ref ||
        ref.startsWith('http://') ||
        ref.startsWith('https://') ||
        ref.startsWith('//') ||
        ref.startsWith('data:') ||
        ref.startsWith('mailto:') ||
        ref.startsWith('javascript:')
      ) {
        continue;
      }
      const resolved = ref.startsWith('/')
        ? path.posix.normalize(ref.slice(1))
        : path.posix.normalize(path.posix.join(dir === '.' ? '' : dir, ref));
      if (!existingRelPaths.has(resolved) && !resolved.includes('node_modules/')) {
        missingLocalRefs.add(resolved);
      }
    }
  }

  for (const [rel, src] of htmlContents.entries()) {
    collectMissingAssets(rel, src);
  }

  if (htmlCandidates.length === 1) {
    const sole = htmlCandidates[0];
    return {
      primaryEntryHtml: sole,
      orderedSlideHtmls: [sole],
      entryStrategy: 'single-html',
      missingLocalRefs: Array.from(missingLocalRefs),
    };
  }

  // Score root-level index/main/presentation HTML files
  const indexCandidate =
    htmlCandidates.find((p) => p.toLowerCase() === 'index.html') ||
    htmlCandidates.find((p) => path.posix.basename(p).toLowerCase() === 'index.html') ||
    htmlCandidates[0];

  const nonIndexHtmls = htmlCandidates.filter(
    (p) =>
      p !== indexCandidate &&
      !/readme|license|template|blank/i.test(path.posix.basename(p))
  );

  // Check if indexCandidate acts as a navigation/iframe shell referencing sibling HTML slides!
  const indexSrc = htmlContents.get(indexCandidate) || '';
  const referencedSiblingHtmls: string[] = [];
  for (const cand of nonIndexHtmls) {
    const base = path.posix.basename(cand);
    if (indexSrc.includes(cand) || indexSrc.includes(base)) {
      referencedSiblingHtmls.push(cand);
    }
  }

  const hasIframeOrShellPattern =
    /<iframe\b/i.test(indexSrc) || referencedSiblingHtmls.length >= 2;

  if (hasIframeOrShellPattern && referencedSiblingHtmls.length >= 1) {
    // Extract exact occurrence order inside indexSrc if possible, else natural numeric sort
    const ordered = [...(referencedSiblingHtmls.length >= 2 ? referencedSiblingHtmls : nonIndexHtmls)].sort(
      (a, b) => {
        const posA = indexSrc.indexOf(path.posix.basename(a));
        const posB = indexSrc.indexOf(path.posix.basename(b));
        if (posA >= 0 && posB >= 0 && posA !== posB) return posA - posB;
        return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
      }
    );

    return {
      primaryEntryHtml: indexCandidate,
      orderedSlideHtmls: ordered,
      entryStrategy: 'multi-html-shell',
      missingLocalRefs: Array.from(missingLocalRefs),
    };
  }

  // Check if multiple numbered slide files exist (`01.html, 02.html` or `slide1.html, slide2.html`)
  const numberedSlides = htmlCandidates.filter((p) =>
    /(?:^|\/)(?:slide|page|p|s)?[-_]?\d+[-_a-z0-9]*\.html?$/i.test(p)
  );
  if (numberedSlides.length >= 2) {
    return {
      primaryEntryHtml: numberedSlides[0],
      orderedSlideHtmls: numberedSlides,
      entryStrategy: 'multi-html-ordered',
      missingLocalRefs: Array.from(missingLocalRefs),
    };
  }

  return {
    primaryEntryHtml: indexCandidate,
    orderedSlideHtmls: [indexCandidate],
    entryStrategy: 'single-html',
    missingLocalRefs: Array.from(missingLocalRefs),
  };
}
