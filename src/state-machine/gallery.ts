import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { EvidenceRecord, MachineRecord } from './record.js';
import { KIND_LABELS } from './schema.js';
import { escapeXml } from './render.js';

export const KIND_ORDER: EvidenceRecord['acceptance']['kind'][] = ['issue', 'feature', 'pr'];

const CSS = [
  ':root{color-scheme:light;--bg:#f6f8fa;--ink:#1f2328;--muted:#57606a;--line:#d0d7de;--soft:#f0f3f6}',
  '*{box-sizing:border-box}',
  'html{background:var(--bg)}',
  'body{margin:0;color:var(--ink);background:linear-gradient(180deg,#eef3fb 0,#f6f8fa 360px);font-family:"Segoe UI","Microsoft YaHei","Noto Sans SC",sans-serif;line-height:1.55}',
  'a{color:#0969da;text-decoration:none}a:hover{text-decoration:underline}',
  '.page{max-width:1180px;margin:0 auto;padding:44px 28px 72px}',
  '.topline{display:flex;justify-content:space-between;align-items:center;gap:16px;color:var(--muted);font-size:12px;letter-spacing:.08em;text-transform:uppercase}',
  '.brandmark{font-weight:750;color:#424a53}',
  'h1{font-size:34px;line-height:1.2;margin:20px 0 12px;letter-spacing:-.02em}',
  '.lede{font-size:16px;color:var(--muted);max-width:760px;margin:0 0 30px}',
  '.badge{display:inline-flex;align-items:center;border:1px solid transparent;border-radius:999px;padding:3px 10px;font-size:12px;font-weight:700;white-space:nowrap}',
  '.kind-issue{background:#ddf4ff;border-color:#54aeff;color:#0969da}',
  '.kind-feature{background:#fbefff;border-color:#c297ff;color:#8250df}',
  '.kind-pr{background:#dafbe1;border-color:#4ac26b;color:#1a7f37}',
  '.mono,code{font-family:"Cascadia Mono","Consolas","SFMono-Regular",monospace}',
  '.group{margin:34px 0 0}.group-head{display:flex;align-items:baseline;gap:12px;border-bottom:1px solid var(--line);padding-bottom:8px}.group-head h2{font-size:19px;margin:0}.group-head span{font-size:12px;color:var(--muted)}',
  '.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:18px;margin-top:16px}',
  '.record-card{display:flex;flex-direction:column;border:1px solid var(--line);border-radius:16px;overflow:hidden;background:#fff;color:inherit;box-shadow:0 2px 10px rgba(31,35,40,.05);transition:transform .15s ease,box-shadow .15s ease}',
  '.record-card:hover{text-decoration:none;transform:translateY(-2px);box-shadow:0 8px 24px rgba(31,35,40,.11)}',
  '.thumb{display:flex;align-items:center;justify-content:center;background:#eaeef2;border-bottom:1px solid var(--line);height:190px;overflow:hidden}',
  '.thumb img{width:100%;height:100%;object-fit:contain}',
  '.record-body{padding:16px 18px 18px}.record-meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap;color:var(--muted);font-size:12px}.record-body h3{font-size:17px;line-height:1.35;margin:10px 0 6px}.record-body p{color:var(--muted);font-size:13px;margin:0}.record-foot{margin-top:12px;font-size:12px;color:var(--muted)}',
  '.empty{border:1px dashed #afb8c1;background:#fff;border-radius:16px;padding:28px;color:var(--muted)}',
  '.empty code{color:var(--ink)}',
  '.hero{border:1px solid var(--line);background:#fff;border-radius:20px;padding:28px 30px;box-shadow:0 2px 12px rgba(31,35,40,.05)}',
  '.hero .eyebrow{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
  '.hero h1{margin:12px 0 8px}.hero .sub{color:var(--muted);margin:0;font-size:15px}',
  '.facts{display:flex;flex-wrap:wrap;gap:8px 22px;margin-top:18px;font-size:12.5px;color:var(--muted)}.facts strong{color:var(--ink);font-weight:600}',
  '.back{display:inline-block;margin-bottom:18px;font-size:13px;font-weight:600}',
  '.machine{margin-top:24px;border:1px solid var(--line);border-radius:18px;overflow:hidden;background:#fff;box-shadow:0 2px 12px rgba(31,35,40,.05)}',
  '.machine-head{display:flex;justify-content:space-between;gap:18px;align-items:flex-start;padding:22px 26px 16px}.machine-head h2{margin:4px 0 6px;font-size:21px}.machine-head p{margin:0;color:var(--muted);font-size:13px}',
  '.kicker{margin:0!important;font-size:11px!important;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:#8250df!important}',
  '.stats{flex:0 0 auto;text-align:right;font-size:12px;color:var(--muted);background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:8px 12px;white-space:nowrap}',
  '.diagram{margin:0;border-top:1px solid var(--line);border-bottom:1px solid var(--line);background:#f6f8fa;padding:14px;overflow:auto}',
  '.diagram img{display:block;width:100%;height:auto;border-radius:10px}',
  '.links{display:flex;flex-wrap:wrap;gap:8px 18px;padding:13px 26px;font-size:12.5px;font-weight:600}',
  '.provenance{margin-top:24px;border:1px solid var(--line);background:#fff;border-radius:16px;padding:22px 26px}.provenance h2{margin:0 0 12px;font-size:17px}',
  '.kv{display:grid;grid-template-columns:110px 1fr;gap:7px 16px;margin:0;font-size:12.5px}.kv dt{color:var(--muted)}.kv dd{margin:0;overflow-wrap:anywhere}',
  '.hash{font-size:11px;color:var(--muted);overflow-wrap:anywhere}',
  '.foot{margin-top:26px;color:var(--muted);font-size:12px}',
  '@media(max-width:700px){.page{padding:28px 16px 48px}h1{font-size:28px}.machine-head{display:block}.stats{display:inline-block;margin-top:12px;text-align:left}.kv{grid-template-columns:1fr}.hero{padding:22px}}',
].join('\n');

function page(title: string, body: string): string {
  return ['<!doctype html>', '<html lang="zh-CN">', '<head>', '<meta charset="utf-8">', '<meta name="viewport" content="width=device-width, initial-scale=1">', '<title>' + escapeXml(title) + '</title>', '<style>', CSS, '</style>', '</head>', '<body>', '<main class="page">', body, '</main>', '</body>', '</html>', ''].join('\n');
}

function kindBadge(record: EvidenceRecord): string {
  const kind = record.acceptance.kind;
  return '<span class="badge kind-' + kind + '">' + escapeXml(KIND_LABELS[kind]) + '</span>';
}

function filesFromMachine(machine: MachineRecord): string {
  return machine.svg.file + ' · ' + machine.png.file;
}

export function renderRecordHtml(record: EvidenceRecord, homeHref = '../index.html'): string {
  const acceptance = record.acceptance;
  const machineSections = record.machines.map((machine) => {
    const audience = machine.audience ? ' · 使用方 ' + machine.audience : '';
    const subtitle = machine.summary ? '<p>' + escapeXml(machine.summary) + '</p>' : '';
    const alt = escapeXml(machine.title + ' 状态机图');
    return [
      '<section class="machine" id="' + escapeXml(machine.id) + '">',
      '<div class="machine-head"><div><p class="kicker">' + escapeXml(machine.id + audience) + '</p><h2>' + escapeXml(machine.title) + '</h2>' + subtitle + '</div><div class="stats">' + machine.state_count + ' 个状态 · ' + machine.transition_count + ' 条迁移</div></div>',
      '<figure class="diagram"><img src="' + escapeXml(machine.png.file) + '" alt="' + alt + '" width="' + machine.png.width + '" height="' + machine.png.height + '" loading="lazy"></figure>',
      '<div class="links"><a href="' + escapeXml(machine.svg.file) + '">打开 SVG 原图</a><a href="' + escapeXml(machine.png.file) + '">打开 PNG 原图</a><span class="hash">PNG sha256 ' + escapeXml(machine.png.sha256) + '</span></div>',
      '</section>',
    ].join('\n');
  }).join('\n');
  const ref = acceptance.ref ? '<dt>引用</dt><dd>' + escapeXml(acceptance.ref) + '</dd>' : '';
  const body = [
    '<a class="back" href="' + escapeXml(homeHref) + '">← 全部验收证据</a>',
    '<header class="hero">',
    '<div class="eyebrow">' + kindBadge(record) + '<span class="mono">' + escapeXml(acceptance.id) + '</span></div>',
    '<h1>' + escapeXml(acceptance.title) + '</h1>',
    '<p class="sub">验收状态机证据 · 由状态机渲染工具根据 acceptance.yaml 自动生成</p>',
    '<div class="facts"><span><strong>' + record.machines.length + '</strong> 张状态机图</span><span>渲染器 <strong>' + escapeXml(record.generator.name + ' v' + record.generator.version) + '</strong></span><span>PNG 倍率 <strong>' + record.generator.png_scale + '×</strong></span></div>',
    '</header>',
    machineSections,
    '<section class="provenance"><h2>证据来源</h2><dl class="kv">',
    '<dt>验收类型</dt><dd>' + escapeXml(KIND_LABELS[acceptance.kind]) + '</dd>',
    ref,
    '<dt>定义文件</dt><dd><a href="' + escapeXml(record.source.file) + '">' + escapeXml(record.source.file) + '</a></dd>',
    '<dt>定义 SHA-256</dt><dd class="hash">' + escapeXml(record.source.sha256) + '</dd>',
    '<dt>机器可读记录</dt><dd><a href="evidence.json">evidence.json</a></dd>',
    '</dl></section>',
    '<p class="foot">这是渲染时的静态证据快照。它证明定义与图片的字节一致，不等于评审通过；验收结论由对应 Issue、新功能或 PR 的评审者给出。</p>',
  ].join('\n');
  return page(acceptance.title + ' · 验收状态机证据', body);
}

function safeKey(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._-]+$/.test(value);
}

function looksLikeRecord(value: unknown): value is EvidenceRecord {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<EvidenceRecord>;
  if (candidate.schema_version !== 1 || !candidate.acceptance || !candidate.source || !Array.isArray(candidate.machines)) return false;
  if (!candidate.acceptance.kind || !KIND_ORDER.includes(candidate.acceptance.kind)) return false;
  if (typeof candidate.acceptance.title !== 'string' || typeof candidate.acceptance.id !== 'string') return false;
  if (typeof candidate.source.file !== 'string' || typeof candidate.source.sha256 !== 'string') return false;
  if (!candidate.machines.length) return false;
  return candidate.machines.every((machine) => machine && typeof machine.id === 'string' && typeof machine.title === 'string' && machine.svg && machine.png && safeKey(machine.svg.file) && safeKey(machine.png.file) && machine.svg.file === machine.id + '.svg' && machine.png.file === machine.id + '.png');
}

export interface GalleryRecord { record: EvidenceRecord; dir: string; relDir: string; }

export function discoverRecords(root: string): { records: GalleryRecord[]; errors: string[] } {
  const records: GalleryRecord[] = [];
  const errors: string[] = [];
  if (!existsSync(root)) return { records, errors };
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.isFile() || entry.name !== 'evidence.json') continue;
      try {
        const parsed: unknown = JSON.parse(readFileSync(full, 'utf8'));
        if (!looksLikeRecord(parsed)) { errors.push(relative(root, full) + ': evidence.json 结构不符合约定'); continue; }
        records.push({ record: parsed, dir, relDir: relative(root, dir).split(sep).join('/') });
      } catch (error) {
        errors.push(relative(root, full) + ': ' + (error instanceof Error ? error.message : String(error)));
      }
    }
  };
  walk(root);
  records.sort((a, b) => {
    const byKind = KIND_ORDER.indexOf(a.record.acceptance.kind) - KIND_ORDER.indexOf(b.record.acceptance.kind);
    return byKind !== 0 ? byKind : a.record.acceptance.id.localeCompare(b.record.acceptance.id);
  });
  return { records, errors };
}

function hrefFor(relDir: string, leaf: string): string {
  return relDir.split('/').map((part) => encodeURIComponent(part)).join('/') + '/' + encodeURIComponent(leaf);
}

function galleryCard(item: GalleryRecord): string {
  const record = item.record;
  const first = record.machines[0];
  const href = hrefFor(item.relDir, 'index.html');
  const thumb = hrefFor(item.relDir, first.png.file);
  const summary = first.summary ? escapeXml(first.summary) : '查看状态机图与证据来源';
  return [
    '<a class="record-card" href="' + href + '">',
    '<div class="thumb"><img src="' + thumb + '" alt="' + escapeXml(first.title + ' 状态机图') + '" loading="lazy"></div>',
    '<div class="record-body">',
    '<div class="record-meta">' + kindBadge(record) + '<span class="mono">' + escapeXml(record.acceptance.id) + '</span></div>',
    '<h3>' + escapeXml(record.acceptance.title) + '</h3><p>' + summary + '</p>',
    '<div class="record-foot">' + record.machines.length + ' 张图 · ' + escapeXml(filesFromMachine(first)) + '</div>',
    '</div></a>',
  ].join('\n');
}

export interface GalleryBuild { file: string; recordCount: number; errors: string[]; }

export function buildGallery(acceptanceRoot: string): GalleryBuild {
  const { records, errors } = discoverRecords(acceptanceRoot);
  const groups = KIND_ORDER.map((kind) => {
    const items = records.filter((item) => item.record.acceptance.kind === kind);
    if (!items.length) return '';
    return '<section class="group"><div class="group-head"><h2>' + escapeXml(KIND_LABELS[kind]) + '</h2><span>' + items.length + ' 条</span></div><div class="grid">' + items.map(galleryCard).join('\n') + '</div></section>';
  }).filter(Boolean).join('\n');
  const body = [
    '<div class="topline"><span class="brandmark">project-framework-kit · state-machine</span><span>验收证据静态画廊</span></div>',
    '<h1>把状态机定义变成验收证据</h1>',
    '<p class="lede">AI 提交一份状态机定义，工具自动排版并渲染 SVG / PNG，同时生成可追溯的哈希记录。按 Issue 验收、新功能验收、PR 合并前验收归档。</p>',
    groups || '<div class="empty"><strong>还没有验收记录。</strong><br>在 <code>state-machine-evidence/acceptance/&lt;id&gt;/acceptance.yaml</code> 写定义后运行 <code>pfk state-machine render state-machine-evidence/acceptance/&lt;id&gt;/acceptance.yaml</code>，这里就会出现渲染好的证据卡片。</div>',
    '<p class="foot">静态快照，无外部资源、无运行时脚本。验收结论由对应评审者给出，本页只呈现证据。</p>',
  ].join('\n');
  const file = join(acceptanceRoot, 'index.html');
  writeFileSync(file, page('验收状态机证据', body), 'utf8');
  return { file, recordCount: records.length, errors };
}
