import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAsset, isSea } from 'node:sea';
import { parse as parseYaml } from 'yaml';

export interface BuiltinSkillFile {
  path: string;
  content: string;
}

export interface BuiltinSkill {
  name: string;
  description: string;
  files: BuiltinSkillFile[];
}

function sourceRoot(): string {
  return fileURLToPath(new URL('..', import.meta.url));
}

function walkFiles(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.DS_Store') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, base));
    else if (entry.isFile()) out.push(relative(base, full).split(sep).join('/'));
  }
  return out.sort();
}

function frontmatter(text: string): { name?: unknown; description?: unknown } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match) return {};
  try {
    return (parseYaml(match[1]) ?? {}) as { name?: unknown; description?: unknown };
  } catch {
    return {};
  }
}

function skillFromFiles(name: string, files: Record<string, string>): BuiltinSkill {
  const list = Object.keys(files).sort().map((path) => ({ path, content: files[path] }));
  const meta = frontmatter(files['SKILL.md'] ?? '');
  const description = typeof meta.description === 'string' ? meta.description.trim() : '';
  return { name, description, files: list };
}

function diskSkills(): Record<string, Record<string, string>> {
  const root = join(sourceRoot(), '.agents', 'skills');
  const result: Record<string, Record<string, string>> = {};
  if (!existsSync(root)) return result;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(root, entry.name);
    const files: Record<string, string> = {};
    for (const rel of walkFiles(dir)) files[rel] = readFileSync(join(dir, rel), 'utf8');
    result[entry.name] = files;
  }
  return result;
}

export function loadBuiltinSkills(): BuiltinSkill[] {
  let raw: Record<string, Record<string, string>>;
  if (isSea()) {
    raw = JSON.parse(Buffer.from(getAsset('skills.json')).toString('utf8')) as Record<string, Record<string, string>>;
  } else {
    raw = diskSkills();
  }
  return Object.keys(raw).sort().map((name) => skillFromFiles(name, raw[name]));
}

export function loadTemplate(name: string): string {
  if (isSea()) {
    const templates = JSON.parse(Buffer.from(getAsset('templates.json')).toString('utf8')) as Record<string, string>;
    const value = templates[name];
    if (value === undefined) throw new Error('缺少内置模板: ' + name);
    return value;
  }
  return readFileSync(join(sourceRoot(), 'templates', name), 'utf8');
}

export interface FontAsset {
  key: string;
  file: string;
}

export const FONT_ASSETS: FontAsset[] = [
  { key: 'font-latin.ttf', file: 'DejaVuSans.ttf' },
  { key: 'font-latin-bold.ttf', file: 'DejaVuSans-Bold.ttf' },
  { key: 'font-mono.ttf', file: 'DejaVuSansMono.ttf' },
  { key: 'font-cjk.ttf', file: 'DroidSansFallbackFull.ttf' },
];

export function loadFontBuffers(): Uint8Array[] {
  if (isSea()) return FONT_ASSETS.map((asset) => new Uint8Array(getAsset(asset.key)));
  return FONT_ASSETS.map((asset) => readFileSync(join(sourceRoot(), 'assets', 'fonts', asset.file)));
}

export function loadResvgWasm(): Uint8Array {
  if (isSea()) return new Uint8Array(getAsset('resvg.wasm'));
  return readFileSync(join(sourceRoot(), 'node_modules', '@resvg', 'resvg-wasm', 'index_bg.wasm'));
}
