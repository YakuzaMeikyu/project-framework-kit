import { createHash } from 'node:crypto';
import type { AcceptanceDocument, AcceptanceKind } from './schema.js';
import { terminalStates } from './schema.js';
import { VERSION } from '../version.js';

export const GENERATOR_NAME = 'state-machine-evidence';
export const EVIDENCE_SCHEMA_VERSION = 1;
export const PNG_SCALE = 2;

export interface Artifact {
  file: string;
  bytes: number;
  sha256: string;
  width: number;
  height: number;
}

export interface MachineRecord {
  id: string;
  title: string;
  audience?: string;
  summary?: string;
  initial: string;
  direction: string;
  terminal_states: string[];
  state_count: number;
  transition_count: number;
  svg: Artifact;
  png: Artifact;
}

export interface EvidenceRecord {
  schema_version: number;
  generator: { name: string; version: string; png_scale: number };
  acceptance: { kind: AcceptanceKind; id: string; title: string; ref?: string };
  source: { file: string; bytes: number; sha256: string };
  machines: MachineRecord[];
}

export function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

export interface RenderProduct {
  machineId: string;
  svg: string;
  png: Buffer;
  width: number;
  height: number;
  pngWidth: number;
  pngHeight: number;
}

export function buildEvidenceRecord(document: AcceptanceDocument, sourceText: string, sourceFile: string, products: RenderProduct[]): EvidenceRecord {
  const byId = new Map(products.map((product) => [product.machineId, product]));
  const machines: MachineRecord[] = document.machines.map((machine) => {
    const product = byId.get(machine.id);
    if (!product) throw new Error('缺少渲染结果: ' + machine.id);
    const record: MachineRecord = {
      id: machine.id,
      title: machine.title,
      initial: machine.initial,
      direction: machine.direction,
      terminal_states: terminalStates(machine),
      state_count: machine.states.length,
      transition_count: machine.transitions.length,
      svg: { file: machine.id + '.svg', bytes: Buffer.byteLength(product.svg, 'utf8'), sha256: sha256(product.svg), width: product.width, height: product.height },
      png: { file: machine.id + '.png', bytes: product.png.length, sha256: sha256(product.png), width: product.pngWidth, height: product.pngHeight },
    };
    if (machine.audience) record.audience = machine.audience;
    if (machine.summary) record.summary = machine.summary;
    return record;
  });
  const acceptance: EvidenceRecord['acceptance'] = { kind: document.acceptance.kind, id: document.acceptance.id, title: document.acceptance.title };
  if (document.acceptance.ref) acceptance.ref = document.acceptance.ref;
  const record: EvidenceRecord = {
    schema_version: EVIDENCE_SCHEMA_VERSION,
    generator: { name: GENERATOR_NAME, version: VERSION, png_scale: PNG_SCALE },
    acceptance,
    source: { file: sourceFile, bytes: Buffer.byteLength(sourceText, 'utf8'), sha256: sha256(sourceText) },
    machines,
  };
  return record;
}
