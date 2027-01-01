import dagre from '@dagrejs/dagre';
import { Resvg, initWasm } from '@resvg/resvg-wasm';
import { loadFontBuffers, loadResvgWasm } from '../assets.js';
import { terminalStates, KIND_LABELS, type AcceptanceDocument, type MachineSpec, type StateSpec, type Tone, type TransitionSpec } from './schema.js';
import { VERSION } from '../version.js';

export const NODE_WIDTH = 212;
const TITLE_FONT = 28;
const SUMMARY_FONT = 13.5;
const EDGE_FONT = 11.5;
const NODE_LABEL_UNITS = 23;
const NODE_LABEL_LINES = 2;
const EDGE_EVENT_UNITS = 26;
const EDGE_GUARD_UNITS = 24;
const FONT_STACK = "'Noto Sans CJK SC','Noto Sans SC','Microsoft YaHei','WenQuanYi Micro Hei','Segoe UI',sans-serif";
const MONO_STACK = "'DejaVu Sans Mono','Cascadia Mono','Consolas','SFMono-Regular','Menlo','Noto Sans CJK SC',monospace";

export interface ToneStyle { fill: string; stroke: string; text: string; accent: string; }
export const TONE_STYLES: Record<Tone, ToneStyle> = {
  neutral: { fill: '#ffffff', stroke: '#c6cbd1', text: '#1f2328', accent: '#57606a' },
  info: { fill: '#ddf4ff', stroke: '#54aeff', text: '#0969da', accent: '#0969da' },
  success: { fill: '#dafbe1', stroke: '#4ac26b', text: '#1a7f37', accent: '#1a7f37' },
  warning: { fill: '#fff8c5', stroke: '#d4a72c', text: '#9a6700', accent: '#9a6700' },
  danger: { fill: '#ffebe9', stroke: '#ff8182', text: '#cf222e', accent: '#cf222e' },
};
export const TONE_LABELS: Array<[Tone, string]> = [
  ['neutral', '普通'],
  ['info', '信息'],
  ['success', '成功'],
  ['warning', '注意'],
  ['danger', '风险'],
];
export const KIND_COLORS: Record<AcceptanceDocument['acceptance']['kind'], string> = {
  issue: '#0969da',
  feature: '#8250df',
  pr: '#1a7f37',
};

export function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

export function displayUnits(value: string): number {
  let units = 0;
  for (const ch of value) {
    const cp = ch.codePointAt(0) ?? 0;
    const wide = (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe6f) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x20000 && cp <= 0x3fffd);
    units += wide ? 2 : 1;
  }
  return units;
}

export function truncateUnits(value: string, maxUnits: number): string {
  if (maxUnits <= 0) return '';
  if (displayUnits(value) <= maxUnits) return value;
  let result = '';
  let units = 0;
  for (const ch of value) {
    const w = displayUnits(ch);
    if (units + w > maxUnits - 1) break;
    result += ch;
    units += w;
  }
  return result + '…';
}

export function wrapText(value: string, maxUnits: number): string[] {
  const result: string[] = [];
  const tokenize = (paragraph: string): string[] => {
    const tokens: string[] = [];
    let buffer = '';
    for (const ch of paragraph) {
      if (ch === ' ' || ch === '\t' || displayUnits(ch) >= 2) {
        if (buffer) { tokens.push(buffer); buffer = ''; }
        tokens.push(ch);
      } else {
        buffer += ch;
      }
    }
    if (buffer) tokens.push(buffer);
    return tokens;
  };
  for (const paragraph of value.replace(/\r/g, '').split('\n')) {
    if (!paragraph.trim()) { result.push(''); continue; }
    let line = '';
    let units = 0;
    for (const token of tokenize(paragraph)) {
      const tokenUnits = displayUnits(token);
      if (units + tokenUnits <= maxUnits) {
        line += token;
        units += tokenUnits;
        continue;
      }
      if (line.trim().length) { result.push(line.trimEnd()); line = ''; units = 0; }
      if (tokenUnits <= maxUnits) {
        if (token.trim().length) { line = token; units = tokenUnits; }
        continue;
      }
      for (const ch of token) {
        const w = displayUnits(ch);
        if (units + w > maxUnits && line.length) { result.push(line.trimEnd()); line = ''; units = 0; }
        line += ch;
        units += w;
      }
    }
    if (line.trim().length) result.push(line.trimEnd());
  }
  return result.length ? result : [''];
}

export function compactLines(value: string, maxUnits: number, maxLines: number): string[] {
  const lines = wrapText(value, maxUnits);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = truncateUnits(kept[maxLines - 1] + '…', maxUnits);
  return kept;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function n(value: number): string {
  return String(round(value));
}

function textNode(x: number, y: number, value: string, size: number, fill: string, weight = 400, anchor = 'start', mono = false): string {
  return '<text x="' + n(x) + '" y="' + n(y) + '" font-size="' + size + '" fill="' + fill + '" font-weight="' + weight + '" text-anchor="' + anchor + '"' + (mono ? ' font-family="' + MONO_STACK + '"' : '') + '>' + escapeXml(value) + '</text>';
}

interface NodeMetrics {
  state: StateSpec;
  width: number;
  height: number;
  labelLines: string[];
  topPad: number;
}

interface EdgeLine { text: string; kind: 'event' | 'guard'; }

function singleLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function edgeLines(transition: TransitionSpec): EdgeLine[] {
  const lines: EdgeLine[] = [];
  lines.push({ text: truncateUnits(singleLine(transition.event), EDGE_EVENT_UNITS), kind: 'event' });
  if (transition.guard) {
    const guard = truncateUnits(singleLine(transition.guard), EDGE_GUARD_UNITS - 2);
    lines.push({ text: '[' + guard + ']', kind: 'guard' });
  }
  return lines;
}

function edgeTitle(transition: TransitionSpec): string {
  const parts = [transition.event];
  if (transition.guard) parts.push('[' + transition.guard + ']');
  if (transition.action) parts.push('/ ' + transition.action);
  return parts.join(' ');
}

function edgeWidth(lines: EdgeLine[]): number {
  const maxUnits = Math.max(1, ...lines.map((line) => displayUnits(line.text)));
  return Math.ceil(maxUnits * EDGE_FONT / 2 + 18);
}

function edgeHeight(lines: EdgeLine[]): number {
  return lines.length * 15 + 10;
}

function measureNode(state: StateSpec, initial: string, terminals: Set<string>): NodeMetrics {
  const labelLines = compactLines(state.label, NODE_LABEL_UNITS, NODE_LABEL_LINES);
  const hasBadge = state.id === initial || terminals.has(state.id);
  const topPad = hasBadge ? 31 : 14;
  const height = topPad + labelLines.length * 22 + 14;
  return { state, width: NODE_WIDTH, height, labelLines, topPad };
}

export interface SvgResult { svg: string; width: number; height: number; }

export function renderMachineSvg(document: AcceptanceDocument, machine: MachineSpec): SvgResult {
  const terminals = new Set(terminalStates(machine));
  const metrics = new Map<string, NodeMetrics>();
  for (const state of machine.states) metrics.set(state.id, measureNode(state, machine.initial, terminals));

  const g = new dagre.graphlib.Graph({ multigraph: true, directed: true });
  const isLR = machine.direction === 'LR';
  g.setGraph({ rankdir: machine.direction, nodesep: isLR ? 48 : 36, ranksep: isLR ? 110 : 90, edgesep: 28, marginx: 72, marginy: 68, acyclicer: 'greedy' });
  g.setDefaultEdgeLabel(() => ({}));
  for (const metric of metrics.values()) g.setNode(metric.state.id, { width: metric.width, height: metric.height });
  const transitionLines: EdgeLine[][] = [];
  for (let i = 0; i < machine.transitions.length; i++) {
    const transition = machine.transitions[i];
    const lines = edgeLines(transition);
    transitionLines.push(lines);
    g.setEdge(transition.from, transition.to, { width: edgeWidth(lines), height: edgeHeight(lines), labelpos: 'c' }, 'e' + i);
  }
  dagre.layout(g);
  const graphLabel = g.graph();
  const graphWidth = Math.ceil(graphLabel.width ?? 0);
  const graphHeight = Math.ceil(graphLabel.height ?? 0);

  const width = Math.max(1180, graphWidth + 138);
  const LEFT = 48;
  const RIGHT = 48;
  const acceptance = document.acceptance;
  const kindLabel = KIND_LABELS[acceptance.kind];
  const kindColor = KIND_COLORS[acceptance.kind];
  const kindPillWidth = Math.ceil(displayUnits(kindLabel) * 6.6 + 26);
  const audienceText = machine.audience ? '使用方 · ' + machine.audience : '';
  const audienceWidth = audienceText ? Math.ceil(displayUnits(audienceText) * 6.2 + 24) : 0;
  const acceptanceLine = acceptance.title + (acceptance.ref ? ' · ' + acceptance.ref : '');
  const availableForAcceptance = width - LEFT - (LEFT + kindPillWidth + 14) - RIGHT - audienceWidth - 14;
  const acceptanceShort = truncateUnits(acceptanceLine, Math.max(8, Math.floor(availableForAcceptance / 6.5)));
  const titleLines = wrapText(machine.title, Math.max(24, Math.floor((width - LEFT * 2) / (TITLE_FONT / 2))));
  const summaryLines = machine.summary ? wrapText(machine.summary, Math.max(30, Math.floor((width - LEFT * 2) / (SUMMARY_FONT / 2)))) : [];
  const titleTop = 30 + 28 + 16;
  const titleLineHeight = 36;
  const summaryTop = titleTop + titleLines.length * titleLineHeight + (summaryLines.length ? 5 : 0);
  const summaryLineHeight = 20;
  const headerBottom = (summaryLines.length ? summaryTop + summaryLines.length * summaryLineHeight : titleTop + titleLines.length * titleLineHeight) + 24;
  const panelTop = headerBottom;
  const panelX = 36;
  const panelW = width - panelX * 2;
  const panelH = graphHeight + 36;
  const graphX = panelX + (panelW - graphWidth) / 2;
  const graphY = panelTop + 18;
  const panelBottom = panelTop + panelH;
  const legendCenterY = panelBottom + 30;
  const notesTop = legendCenterY + 22;
  const noteMaxUnits = Math.max(40, Math.floor((width - LEFT * 2 - 24) / 6.1));
  const noteLines: Array<{ text: string; first: boolean }> = [];
  for (const note of machine.notes) {
    const parts = wrapText(note, noteMaxUnits);
    parts.forEach((part, index) => noteLines.push({ text: part, first: index === 0 }));
  }
  const noteFirstBaseline = notesTop + 34;
  const noteLastBaseline = noteLines.length ? noteFirstBaseline + (noteLines.length - 1) * 18 : notesTop + 12;
  const contentBottom = noteLines.length ? noteLastBaseline + 8 : legendCenterY + 18;
  const brandBaseline = contentBottom + 32;
  const height = Math.ceil(brandBaseline + 22);
  const arrowId = 'arrow-' + machine.id;

  const out: string[] = [];
  out.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' + escapeXml(machine.title) + '" font-family="' + FONT_STACK + '">');
  out.push('<title>' + escapeXml(machine.title) + '</title>');
  out.push('<desc>' + escapeXml(KIND_LABELS[acceptance.kind] + ' · ' + machine.title + ' · ' + machine.id) + '</desc>');
  out.push('<metadata id="state-machine-evidence">' + escapeXml(JSON.stringify({ schema_version: 1, generator: 'state-machine-evidence@' + VERSION, acceptance: { kind: acceptance.kind, id: acceptance.id, title: acceptance.title, ref: acceptance.ref ?? null }, machine: { id: machine.id, title: machine.title, audience: machine.audience ?? null, initial: machine.initial, direction: machine.direction } })) + '</metadata>');
  out.push('<defs><marker id="' + arrowId + '" viewBox="0 0 10 10" refX="9.2" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M 0 0 L 10 5 L 0 10 Z" fill="#6e7781"/></marker></defs>');
  out.push('<rect x="0" y="0" width="' + width + '" height="' + height + '" fill="#f6f8fa"/>');
  out.push('<rect x="0" y="0" width="' + width + '" height="6" fill="' + kindColor + '"/>');
  out.push('<rect x="' + panelX + '" y="' + (panelTop + 3) + '" width="' + panelW + '" height="' + panelH + '" rx="18" fill="#d8dee4" opacity="0.45"/>');
  out.push('<rect x="' + panelX + '" y="' + panelTop + '" width="' + panelW + '" height="' + panelH + '" rx="18" fill="#ffffff" stroke="#d8dee4" stroke-width="1.2"/>');

  out.push('<rect x="' + LEFT + '" y="30" width="' + kindPillWidth + '" height="28" rx="14" fill="' + kindColor + '"/>');
  out.push(textNode(LEFT + kindPillWidth / 2, 30 + 18.5, kindLabel, 12.5, '#ffffff', 700, 'middle'));
  out.push(textNode(LEFT + kindPillWidth + 12, 30 + 19, acceptanceShort, 13, '#57606a', 500));
  if (audienceText) {
    const ax = width - RIGHT - audienceWidth;
    out.push('<rect x="' + n(ax) + '" y="30" width="' + audienceWidth + '" height="28" rx="14" fill="#eef1f4" stroke="#d0d7de" stroke-width="1"/>');
    out.push(textNode(ax + audienceWidth / 2, 30 + 18.5, audienceText, 12, '#424a53', 600, 'middle'));
  }
  titleLines.forEach((line, i) => out.push(textNode(LEFT, titleTop + 27 + i * titleLineHeight, line, TITLE_FONT, '#1f2328', 700)));
  summaryLines.forEach((line, i) => out.push(textNode(LEFT, summaryTop + 15 + i * summaryLineHeight, line, SUMMARY_FONT, '#57606a', 400)));

  out.push('<g transform="translate(' + n(graphX) + ',' + n(graphY) + ')">');
  const edgeInfo: Array<{ transition: TransitionSpec; lines: EdgeLine[]; points: Array<{ x: number; y: number }>; labelX: number; labelY: number }> = [];
  for (let i = 0; i < machine.transitions.length; i++) {
    const transition = machine.transitions[i];
    const edge = g.edge(transition.from, transition.to, 'e' + i);
    const points = edge.points.map((p) => ({ x: p.x, y: p.y }));
    const fallback = points[Math.floor(points.length / 2)] ?? { x: 0, y: 0 };
    const labelX = typeof edge.x === 'number' ? edge.x : fallback.x;
    const labelY = typeof edge.y === 'number' ? edge.y : fallback.y;
    edgeInfo.push({ transition, lines: transitionLines[i], points, labelX, labelY });
    if (points.length) {
      const d = 'M ' + points.map((p) => n(p.x) + ' ' + n(p.y)).join(' L ');
      out.push('<g data-transition="' + escapeXml(transition.from + '->' + transition.to) + '">');
      out.push('<title>' + escapeXml(edgeTitle(transition)) + '</title>');
      out.push('<path d="' + d + '" fill="none" stroke="#6e7781" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" marker-end="url(#' + arrowId + ')"/>');
      out.push('</g>');
    }
  }

  for (const metric of metrics.values()) {
    const node = g.node(metric.state.id);
    const x = node.x;
    const y = node.y;
    const top = y - metric.height / 2;
    const left = x - metric.width / 2;
    const palette = TONE_STYLES[metric.state.tone];
    const isInitial = metric.state.id === machine.initial;
    const isTerminal = terminals.has(metric.state.id);
    out.push('<g data-state="' + escapeXml(metric.state.id) + '">');
    out.push('<title>' + escapeXml(metric.state.note ? metric.state.label + '：' + metric.state.note : metric.state.label) + '</title>');
    out.push('<rect x="' + n(left) + '" y="' + n(top) + '" width="' + metric.width + '" height="' + n(metric.height) + '" rx="15" fill="' + palette.fill + '" stroke="' + (isInitial ? palette.accent : palette.stroke) + '" stroke-width="' + (isInitial ? 2.4 : 1.3) + '"/>');
    if (isTerminal) out.push('<rect x="' + n(left + 4) + '" y="' + n(top + 4) + '" width="' + n(metric.width - 8) + '" height="' + n(metric.height - 8) + '" rx="11" fill="none" stroke="' + palette.stroke + '" stroke-width="1" opacity="0.8"/>');
    const badges: Array<{ text: string; fill: string }> = [];
    if (isInitial) badges.push({ text: '初始', fill: '#1f2328' });
    if (isTerminal) badges.push({ text: '终态', fill: '#1a7f37' });
    let bx = left + 14;
    for (const badge of badges) {
      const bw = Math.ceil(displayUnits(badge.text) * 5.4 + 14);
      out.push('<rect x="' + n(bx) + '" y="' + n(top + 10) + '" width="' + bw + '" height="17" rx="8.5" fill="' + badge.fill + '"/>');
      out.push(textNode(bx + bw / 2, top + 22.5, badge.text, 10.2, '#ffffff', 700, 'middle'));
      bx += bw + 5;
    }
    let baseline = top + metric.topPad + 16.5;
    for (const line of metric.labelLines) {
      out.push(textNode(x, baseline, line, 16, '#1f2328', 700, 'middle'));
      baseline += 22;
    }
    out.push('</g>');
  }

  for (const info of edgeInfo) {
    const lines = info.lines;
    const w = edgeWidth(lines);
    const h = edgeHeight(lines);
    const left = info.labelX - w / 2;
    const top = info.labelY - h / 2;
    out.push('<rect x="' + n(left) + '" y="' + n(top) + '" width="' + w + '" height="' + h + '" rx="7" fill="#ffffff" stroke="#d0d7de" stroke-width="0.9"/>');
    for (let i = 0; i < lines.length; i++) {
      const color = lines[i].kind === 'guard' ? '#8250df' : '#1f2328';
      out.push(textNode(info.labelX, top + 16 + i * 15, lines[i].text, EDGE_FONT, color, lines[i].kind === 'event' ? 650 : 500, 'middle'));
    }
  }
  out.push('</g>');

  let lx = LEFT;
  for (const [tone, label] of TONE_LABELS) {
    const style = TONE_STYLES[tone];
    out.push('<circle cx="' + n(lx + 6) + '" cy="' + n(legendCenterY) + '" r="6" fill="' + style.fill + '" stroke="' + style.stroke + '" stroke-width="1.3"/>');
    out.push(textNode(lx + 18, legendCenterY + 4.5, label, 12, '#57606a', 500));
    lx += 18 + displayUnits(label) * 6.1 + 22;
  }
  if (noteLines.length) {
    out.push(textNode(LEFT, notesTop + 12, '说明', 12, '#57606a', 700));
    for (let i = 0; i < noteLines.length; i++) {
      const line = noteLines[i];
      if (line.first) out.push(textNode(LEFT, noteFirstBaseline + i * 18, '•', 11, '#6e7781', 700));
      out.push(textNode(LEFT + 16, noteFirstBaseline + i * 18, line.text, 12, '#424a53', 400));
    }
  }
  out.push(textNode(LEFT, brandBaseline, KIND_LABELS[acceptance.kind] + ' · ' + acceptance.id + ' · ' + machine.id, 11.5, '#6e7781', 500));
  out.push(textNode(width - RIGHT, brandBaseline, 'state-machine-evidence v' + VERSION, 11.5, '#6e7781', 500, 'end', true));
  out.push('</svg>');
  return { svg: out.join('\n') + '\n', width, height };
}

export interface RenderedMachine { svg: string; png: Buffer; width: number; height: number; pngWidth: number; pngHeight: number; }

let rendererReady: Promise<void> | null = null;
let fontBuffers: Uint8Array[] = [];

export async function initRenderer(): Promise<void> {
  if (!rendererReady) {
    rendererReady = initWasm(loadResvgWasm()).then(async () => {
      fontBuffers = await loadFontBuffers();
    });
  }
  await rendererReady;
}

export async function renderMachine(document: AcceptanceDocument, machine: MachineSpec, pngScale = 2): Promise<RenderedMachine> {
  await initRenderer();
  const art = renderMachineSvg(document, machine);
  const resvg = new Resvg(art.svg, {
    font: {
      fontBuffers,
      defaultFontFamily: 'Noto Sans CJK SC',
      serifFamily: 'Noto Sans CJK SC',
      sansSerifFamily: 'Noto Sans CJK SC',
      monospaceFamily: 'DejaVu Sans Mono',
    },
    fitTo: { mode: 'zoom', value: pngScale },
    background: '#f6f8fa',
  });
  const rendered = resvg.render();
  const png = Buffer.from(rendered.asPng());
  const pngWidth = rendered.width;
  const pngHeight = rendered.height;
  rendered.free();
  return { svg: art.svg, png, width: art.width, height: art.height, pngWidth, pngHeight };
}
