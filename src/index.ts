import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { compileBundleSessionToPptx } from './bundle/bundle-compiler.js';
import { BundleSandboxManager, UploadedRawFileEntry } from './bundle/bundle-manager.js';
import { discoverBundleSlides } from './bundle/smart-discovery.js';
import { postProcessOoxmlArchive, PostProcessOptions } from './compiler/ooxml/post-processor.js';
import { compileBasePptx } from './compiler/pptx-compiler.js';
import { DeckIR } from './ir/types.js';
import { probeHtmlDeck, ProbeOptions } from './probe/dom-extractor.js';

export * from './ir/types.js';
export * from './bundle/bundle-manager.js';
export * from './bundle/smart-discovery.js';
export * from './bundle/bundle-compiler.js';
export { probeHtmlDeck } from './probe/dom-extractor.js';
export { compileBasePptx } from './compiler/pptx-compiler.js';
export { postProcessOoxmlArchive } from './compiler/ooxml/post-processor.js';

export interface ConvertHtmlToPptxOptions extends ProbeOptions, PostProcessOptions {
  outputPath?: string;
}

export interface ConversionResult {
  deckIR: DeckIR;
  pptxBuffer: Buffer;
  outputPath?: string;
  elapsedMs: number;
}

/**
 * Universal Converter Entrypoint:
 * Automatically handles `.zip` bundles, multi-file project directories, OR single `.html` / URLs!
 */
export async function convertHtmlToPptx(
  inputPathOrUrl: string,
  options: ConvertHtmlToPptxOptions = {}
): Promise<ConversionResult> {
  const startTime = Date.now();

  // Check if input is a local `.zip` file or directory -> route through Smart Bundle Sandbox!
  if (
    !inputPathOrUrl.startsWith('http://') &&
    !inputPathOrUrl.startsWith('https://') &&
    !inputPathOrUrl.startsWith('file://')
  ) {
    const resolved = path.resolve(inputPathOrUrl);
    const stat = await fs.stat(resolved);
    if (stat.isDirectory() || resolved.toLowerCase().endsWith('.zip')) {
      return convertBundlePathToPptx(resolved, stat.isDirectory(), options);
    }
  }

  const deckIR = await probeHtmlDeck(inputPathOrUrl, options);
  const baseOutput = await compileBasePptx(deckIR);
  const pptxBuffer = await postProcessOoxmlArchive(deckIR, baseOutput, options);

  if (options.outputPath) {
    const resolvedOut = path.resolve(options.outputPath);
    await fs.mkdir(path.dirname(resolvedOut), { recursive: true });
    await fs.writeFile(resolvedOut, pptxBuffer);
  }

  return {
    deckIR,
    pptxBuffer,
    outputPath: options.outputPath ? path.resolve(options.outputPath) : undefined,
    elapsedMs: Date.now() - startTime,
  };
}

async function collectDirectoryEntries(
  dirPath: string,
  baseDir: string
): Promise<UploadedRawFileEntry[]> {
  const entries: UploadedRawFileEntry[] = [];
  const list = await fs.readdir(dirPath, { withFileTypes: true });
  for (const item of list) {
    if (item.name === 'node_modules' || item.name === '.git' || item.name === '.DS_Store') {
      continue;
    }
    const full = path.join(dirPath, item.name);
    if (item.isDirectory()) {
      entries.push(...(await collectDirectoryEntries(full, baseDir)));
    } else if (item.isFile()) {
      entries.push({
        relativePath: path.relative(baseDir, full).replace(/\\/g, '/'),
        content: await fs.readFile(full),
      });
    }
  }
  return entries;
}

async function convertBundlePathToPptx(
  resolvedInput: string,
  isDirectory: boolean,
  options: ConvertHtmlToPptxOptions
): Promise<ConversionResult> {
  const startTime = Date.now();
  const manager = new BundleSandboxManager();

  try {
    const bundleName = path.basename(resolvedInput);
    const session = isDirectory
      ? await manager.createSessionFromEntries(
          await collectDirectoryEntries(resolvedInput, resolvedInput),
          bundleName
        )
      : await manager.createSessionFromZip(await fs.readFile(resolvedInput), bundleName);

    const sandboxUrl = `http://h2p.local/sandbox/${session.sessionId}/`;
    const discovery = await discoverBundleSlides(session, sandboxUrl);
    const compiled = await compileBundleSessionToPptx(session, discovery.slides, sandboxUrl, {
      enableAnimations: options.enableAnimations,
      enableMorph: options.enableMorph,
      enableGroups: options.enableGroups,
      viewportWidth: options.viewportWidth,
      viewportHeight: options.viewportHeight,
    });

    if (options.outputPath) {
      const resolvedOut = path.resolve(options.outputPath);
      await fs.mkdir(path.dirname(resolvedOut), { recursive: true });
      await fs.writeFile(resolvedOut, compiled.pptxBuffer);
    }

    return {
      deckIR: compiled.deckIR,
      pptxBuffer: compiled.pptxBuffer,
      outputPath: options.outputPath ? path.resolve(options.outputPath) : undefined,
      elapsedMs: Date.now() - startTime,
    };
  } finally {
    await manager.cleanupAll();
  }
}
