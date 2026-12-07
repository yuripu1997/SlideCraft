#!/usr/bin/env node
import { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import { auditCompiledPptx, DeckAuditReport } from './benchmark/evaluator.js';
import { convertHtmlToPptx } from './index.js';
import { startPlatformServer } from './server/app.js';

const program = new Command();

program
  .name('html2ppt')
  .description('High-fidelity HTML slide deck to editable OOXML PowerPoint (.pptx) compiler')
  .version('0.1.0');

program
  .command('convert')
  .description('Convert an HTML file or URL into a high-fidelity editable .pptx presentation')
  .argument('<input>', 'Input HTML path or URL')
  .option('-o, --output <file>', 'Output .pptx file path')
  .option('--width <px>', 'Viewport slide width in px', '1920')
  .option('--height <px>', 'Viewport slide height in px', '1080')
  .option('--no-animations', 'Disable OOXML <p:timing> entrance animation compilation')
  .option('--no-morph', 'Disable OOXML <p159:morph> slide transition compilation')
  .option('--no-groups', 'Disable OOXML <p:grpSp> card grouping')
  .option('--report', 'Print detailed OOXML structural & editability audit report')
  .action(async (input: string, opts: Record<string, any>) => {
    const defaultOut = input.replace(/\.html?$/i, '') + '.pptx';
    const outputPath = path.resolve(opts.output || defaultOut);

    console.log(`[html2ppt] Probing & compiling: ${input}`);
    const result = await convertHtmlToPptx(input, {
      outputPath,
      viewportWidth: parseInt(opts.width, 10) || 1920,
      viewportHeight: parseInt(opts.height, 10) || 1080,
      enableAnimations: opts.animations !== false,
      enableMorph: opts.morph !== false,
      enableGroups: opts.groups !== false,
      captureReferenceScreenshot: false,
    });

    console.log(
      `[html2ppt] Generated ${result.deckIR.slides.length} slide(s) -> ${outputPath} (${Math.round(
        result.pptxBuffer.byteLength / 1024
      )} KB in ${result.elapsedMs} ms)`
    );

    if (opts.report) {
      const audit = await auditCompiledPptx(result.deckIR, result.pptxBuffer);
      printAuditSummary(audit);
    }
  });

program
  .command('bench')
  .description('Run batch conversion and OOXML fidelity benchmark across all HTML fixtures')
  .argument('[fixturesDir]', 'Directory of HTML fixtures', 'fixtures')
  .option('-o, --out-dir <dir>', 'Output directory for compiled .pptx and report', 'output')
  .action(async (fixturesDir: string, opts: { outDir: string }) => {
    const resolvedFixtures = path.resolve(fixturesDir);
    const resolvedOutDir = path.resolve(opts.outDir);
    await fs.mkdir(resolvedOutDir, { recursive: true });

    const files = (await fs.readdir(resolvedFixtures))
      .filter((f) => f.endsWith('.html'))
      .sort();

    if (files.length === 0) {
      console.error(`No .html files found in ${resolvedFixtures}`);
      process.exit(1);
    }

    const reports: DeckAuditReport[] = [];
    for (const file of files) {
      const inputPath = path.join(resolvedFixtures, file);
      const outPptx = path.join(resolvedOutDir, file.replace(/\.html$/i, '.pptx'));
      const res = await convertHtmlToPptx(inputPath, {
        outputPath: outPptx,
        captureReferenceScreenshot: false,
      });
      const report = await auditCompiledPptx(res.deckIR, res.pptxBuffer);
      reports.push(report);
      printAuditSummary(report);
    }

    const summaryPath = path.join(resolvedOutDir, 'benchmark-report.json');
    await fs.writeFile(summaryPath, JSON.stringify(reports, null, 2), 'utf-8');
    console.log(`\n[html2ppt] Saved full benchmark audit report -> ${summaryPath}`);

    const hasInvalid = reports.some((r) => !r.validOoxmlStructure);
    if (hasInvalid) {
      process.exit(1);
    }
  });

program
  .command('studio')
  .description('Launch the interactive Web Studio for visual layer inspection and one-click PPTX export')
  .option('-p, --port <port>', 'Local HTTP port', '4321')
  .action(async (opts: { port: string }) => {
    const port = parseInt(opts.port, 10) || 4321;
    await startPlatformServer({ port });
    console.log(`[PrismDeck] Commercial Studio running at http://localhost:${port}`);
  });

function printAuditSummary(audit: DeckAuditReport): void {
  console.log(`\n=== Audit: ${path.basename(audit.sourcePath)} ===`);
  console.log(
    `  OOXML Schema Check : ${audit.validOoxmlStructure ? 'PASS' : 'FAIL'} (${
      audit.issues.length
    } issues)`
  );
  console.log(
    `  Editable Text Rate : ${audit.nativeEditableCharRatePct}% (${audit.totalEditablePptxChars}/${audit.totalSourceChars} chars)`
  );
  for (const s of audit.slides) {
    console.log(
      `  [Slide ${s.slideNumber}: ${s.title}] bg=${s.backgroundMode} | textBoxes=${s.nativeTextBoxes} | gradText=${s.gradientTextRuns} | shapes=${s.nativeShapes} | hybridShells=${s.hybridShells} | groups=${s.compositeGroups} | svgs=${s.vectorSvgs} | mathOMML=${s.nativeMathEquations} | tables=${s.nativeTables} | charts=${s.nativeCharts} | anims=${s.entranceAnimations} | morph=${s.hasMorphTransition} (anchors=${s.morphAnchors})`
    );
  }
  if (audit.issues.length > 0) {
    for (const issue of audit.issues) {
      console.warn(`  ! Issue: ${issue}`);
    }
  }
}

program.parseAsync(process.argv).catch((err) => {
  console.error('[html2ppt] Fatal error:', err);
  process.exit(1);
});
