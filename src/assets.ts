import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { parse as parseYaml } from 'yaml';
import { VERSION } from './version.js';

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
  const raw = diskSkills();
  return Object.keys(raw).sort().map((name) => skillFromFiles(name, raw[name]));
}

export function loadTemplate(name: string): string {
  return readFileSync(join(sourceRoot(), 'templates', name), 'utf8');
}

export interface FontAsset {
  file: string;
  sha256: string;
  bytes: number;
}

export const FONT_ASSETS: FontAsset[] = [
  { file: 'NotoSansCJKsc-Regular.otf', sha256: 'af49cbcd979da812028a5e636ec7d925e89084455c7cc75314d4d3adde1af0e3', bytes: 6084720 },
  { file: 'NotoSansCJKsc-Bold.otf', sha256: '6110b24cdbb71e351fe0b6331af5842309e3166cdd95c6a566d26d5860047393', bytes: 6221396 },
  { file: 'DejaVuSansMono.ttf', sha256: 'a54dca07c76d6289e717e75e0a58c0128f6d7269ef3faf76417c9d7d3bba37ab', bytes: 343140 },
];

const defaultFontBaseUrl = 'https://raw.githubusercontent.com/YakuzaMeikyu/project-framework-kit/v' + VERSION + '/assets/fonts/';

function cacheRoot(): string {
  if (process.env.PFK_CACHE_DIR) return process.env.PFK_CACHE_DIR;
  if (process.env.XDG_CACHE_HOME) return join(process.env.XDG_CACHE_HOME, 'pfk');
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) return join(process.env.LOCALAPPDATA, 'pfk');
  return join(homedir(), '.cache', 'pfk');
}

function fontCacheDir(): string {
  return join(cacheRoot(), 'fonts', VERSION);
}

function hashBuffer(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function matches(data: Uint8Array, asset: FontAsset): boolean {
  return data.byteLength === asset.bytes && hashBuffer(data) === asset.sha256;
}

function readVerified(path: string, asset: FontAsset): Uint8Array | null {
  if (!existsSync(path)) return null;
  try {
    const data = readFileSync(path);
    return matches(data, asset) ? data : null;
  } catch {
    return null;
  }
}

function readFontDir(dir: string, verify: boolean): Uint8Array[] {
  return FONT_ASSETS.map((asset) => {
    const path = join(dir, asset.file);
    if (!existsSync(path)) throw new Error('缺少状态机渲染字体: ' + path + '（PFK_FONT_DIR 需包含 ' + FONT_ASSETS.map((item) => item.file).join(', ') + '）');
    const data = readFileSync(path);
    if (verify && !matches(data, asset)) throw new Error('状态机渲染字体校验失败: ' + path);
    return data;
  });
}

function writeAtomic(path: string, data: Uint8Array): void {
  const temp = path + '.' + process.pid + '.' + Math.random().toString(36).slice(2) + '.tmp';
  writeFileSync(temp, data);
  try {
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    if (!existsSync(path)) throw error;
  }
}

async function fetchFont(baseUrl: string, asset: FontAsset): Promise<Uint8Array> {
  const url = new URL(asset.file, baseUrl.endsWith('/') ? baseUrl : baseUrl + '/');
  const response = await fetch(url);
  if (!response.ok) throw new Error('HTTP ' + response.status + ' ' + url.href);
  const data = new Uint8Array(await response.arrayBuffer());
  if (!matches(data, asset)) throw new Error('SHA-256 校验失败: ' + url.href);
  return data;
}

export async function downloadFontBuffers(baseUrl: string, cacheDir: string): Promise<Uint8Array[]> {
  mkdirSync(cacheDir, { recursive: true });
  return Promise.all(FONT_ASSETS.map(async (asset) => {
    const target = join(cacheDir, asset.file);
    const cached = readVerified(target, asset);
    if (cached) return cached;
    let data: Uint8Array;
    try {
      data = await fetchFont(baseUrl, asset);
    } catch (error) {
      throw new Error('无法获取状态机渲染字体 ' + asset.file + '（' + (error instanceof Error ? error.message : String(error)) + '）；请设置 PFK_FONT_DIR 或 PFK_FONT_BASE_URL，缓存目录: ' + cacheDir);
    }
    writeAtomic(target, data);
    return data;
  }));
}

export async function loadFontBuffers(): Promise<Uint8Array[]> {
  const override = process.env.PFK_FONT_DIR;
  if (override) return readFontDir(override, false);
  const local = join(sourceRoot(), 'assets', 'fonts');
  if (FONT_ASSETS.every((asset) => existsSync(join(local, asset.file)))) return readFontDir(local, false);
  const baseUrl = process.env.PFK_FONT_BASE_URL || defaultFontBaseUrl;
  return downloadFontBuffers(baseUrl, fontCacheDir());
}

export function loadResvgWasm(): Uint8Array {
  return readFileSync(createRequire(import.meta.url).resolve('@resvg/resvg-wasm/index_bg.wasm'));
}
