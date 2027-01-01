import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { sha256 } from '../hash.js';
import { verifyConfigPath, type VerifyConfig } from './config.js';
import { normalizePath, patternToRegExp } from './paths.js';

export const REUSE_IGNORE_PATTERNS = ['.task/**', 'docs/**', 'state-machine-evidence/**', 'README.md'];

export function configSha256(root: string): string {
  try {
    return sha256(readFileSync(verifyConfigPath(root)));
  } catch {
    return 'unknown';
  }
}

export function reuseIgnorePatterns(config: VerifyConfig): string[] {
  return [...REUSE_IGNORE_PATTERNS, ...config.paths.ignore];
}

export function isReuseIgnored(config: VerifyConfig, path: string): boolean {
  const normalized = normalizePath(path);
  return reuseIgnorePatterns(config).some((pattern) => patternToRegExp(pattern).test(normalized));
}

function git(root: string, args: string[]): string | null {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) return null;
  return result.stdout;
}

export interface TreeEntry {
  mode: string;
  sha: string;
  path: string;
}

export function headTree(root: string): TreeEntry[] | null {
  const output = git(root, ['ls-tree', '-r', '-z', 'HEAD']);
  if (output === null) return null;
  const entries: TreeEntry[] = [];
  for (const record of output.split('\0')) {
    if (!record) continue;
    const tab = record.indexOf('\t');
    if (tab < 0) continue;
    const meta = record.slice(0, tab).split(' ');
    const path = record.slice(tab + 1);
    if (meta.length < 3) continue;
    entries.push({ mode: meta[0], sha: meta[2], path });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return entries;
}

export function sourceTreeSha(root: string, config: VerifyConfig): string {
  const entries = headTree(root);
  if (entries === null) return 'unknown';
  const lines = entries
    .filter((entry) => !isReuseIgnored(config, entry.path))
    .map((entry) => entry.mode + ' ' + entry.sha + ' ' + entry.path);
  return sha256(lines.join('\n'));
}

export interface IndexEntry {
  mode: string;
  sha: string;
  path: string;
}

export function indexEntries(root: string): IndexEntry[] | null {
  const output = git(root, ['ls-files', '-s', '-z']);
  if (output === null) return null;
  const entries: IndexEntry[] = [];
  for (const record of output.split('\0')) {
    if (!record) continue;
    const tab = record.indexOf('\t');
    if (tab < 0) continue;
    const meta = record.slice(0, tab).split(' ');
    const path = record.slice(tab + 1);
    if (meta.length < 3 || meta[2] !== '0') continue;
    entries.push({ mode: meta[0], sha: meta[1], path });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return entries;
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((item) => stableStringify(item)).join(',') + ']';
  const record = value as Record<string, unknown>;
  return '{' + Object.keys(record).sort().map((key) => JSON.stringify(key) + ':' + stableStringify(record[key])).join(',') + '}';
}
