import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { loadAcceptanceDocument } from './schema.js';
import { renderMachine } from './render.js';
import { buildEvidenceRecord, PNG_SCALE, type EvidenceRecord, type RenderProduct } from './record.js';
import { buildGallery, renderRecordHtml } from './gallery.js';

export interface RenderOptions {
  acceptanceRoot?: string;
  rebuildGallery?: boolean;
}

export interface RenderOutcome {
  record: EvidenceRecord;
  inputFile: string;
  outDir: string;
  evidenceFile: string;
  reportFile: string;
  galleryFile: string | null;
  galleryErrors: string[];
}

function safeArtifactName(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._-]+$/.test(value) && value !== '.' && value !== '..';
}

function oldArtifacts(evidenceFile: string): string[] {
  if (!existsSync(evidenceFile)) return [];
  try {
    const parsed = JSON.parse(readFileSync(evidenceFile, 'utf8')) as { machines?: Array<{ svg?: { file?: unknown }; png?: { file?: unknown } }> };
    if (!Array.isArray(parsed.machines)) return [];
    const files: string[] = [];
    for (const machine of parsed.machines) {
      if (safeArtifactName(machine.svg?.file)) files.push(machine.svg.file);
      if (safeArtifactName(machine.png?.file)) files.push(machine.png.file);
    }
    return files;
  } catch {
    return [];
  }
}

export async function renderAcceptanceFile(inputFile: string, options: RenderOptions = {}): Promise<RenderOutcome> {
  const input = resolve(inputFile);
  const { document, text } = loadAcceptanceDocument(input);
  const outDir = dirname(input);
  const evidenceFile = join(outDir, 'evidence.json');
  const previous = oldArtifacts(evidenceFile);
  mkdirSync(outDir, { recursive: true });

  const products: RenderProduct[] = [];
  for (const machine of document.machines) {
    const rendered = await renderMachine(document, machine, PNG_SCALE);
    products.push({ machineId: machine.id, svg: rendered.svg, png: rendered.png, width: rendered.width, height: rendered.height, pngWidth: rendered.pngWidth, pngHeight: rendered.pngHeight });
  }
  const record = buildEvidenceRecord(document, text, basename(input), products);
  for (let i = 0; i < products.length; i++) {
    writeFileSync(join(outDir, document.machines[i].id + '.svg'), products[i].svg, 'utf8');
    writeFileSync(join(outDir, document.machines[i].id + '.png'), products[i].png);
  }
  writeFileSync(evidenceFile, JSON.stringify(record, null, 2) + '\n', 'utf8');

  const currentFiles = new Set(record.machines.flatMap((machine) => [machine.svg.file, machine.png.file]));
  for (const old of previous) {
    if (!currentFiles.has(old)) rmSync(join(outDir, old), { force: true });
  }

  const acceptanceRoot = resolve(options.acceptanceRoot ?? join(process.cwd(), 'state-machine-evidence', 'acceptance'));
  const home = relative(outDir, acceptanceRoot).split(sep).join('/');
  const homeHref = home ? home + '/index.html' : 'index.html';
  const reportFile = join(outDir, 'index.html');
  writeFileSync(reportFile, renderRecordHtml(record, homeHref), 'utf8');

  let galleryFile: string | null = null;
  let galleryErrors: string[] = [];
  if (options.rebuildGallery !== false) {
    const gallery = buildGallery(acceptanceRoot);
    galleryFile = gallery.file;
    galleryErrors = gallery.errors;
  }
  return { record, inputFile: input, outDir, evidenceFile, reportFile, galleryFile, galleryErrors };
}
