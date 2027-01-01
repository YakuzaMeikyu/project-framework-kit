import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';
import { parseAllDocuments, visit } from 'yaml';

export type FindingKind = 'code' | 'css' | 'shell' | 'yaml' | 'hash';

export interface LintFinding {
  file: string;
  line: number;
  column: number;
  kind: FindingKind;
  sample: string;
}

export interface LintResult {
  root: string;
  scanned: number;
  findings: LintFinding[];
}

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', '.task', 'build', 'coverage', 'out', '.next', '.cache', 'target']);
const HASH_FILES = new Set(['Dockerfile', '.gitignore', '.dockerignore']);

function posix(value: string): string {
  return value.split(sep).join('/');
}

function walk(dir: string, base: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(full, base, out);
    } else if (entry.isFile()) {
      out.push(posix(relative(base, full)));
    }
  }
}

export function listRepositoryFiles(root: string): string[] {
  let listed: string[] | null = null;
  try {
    const output = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    listed = output.split('\0').filter(Boolean).map(posix);
  } catch {
    listed = null;
  }
  if (listed) return [...new Set(listed)].sort();
  if (!existsSync(root) || !statSync(root).isDirectory()) return [];
  const out: string[] = [];
  walk(root, root, out);
  return out.sort();
}

function position(text: string, at: number): { line: number; column: number } {
  const before = text.slice(0, at);
  const lines = before.split('\n');
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

function sample(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, 140);
}

export function formatFinding(finding: LintFinding): string {
  return finding.file + ':' + finding.line + ':' + finding.column + ' [' + finding.kind + '] ' + JSON.stringify(finding.sample);
}

export function formatFindings(findings: LintFinding[]): string {
  return findings.map(formatFinding).join('\n');
}

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.(?:ts|mts|cts)$/.test(file)) return ts.ScriptKind.TS;
  return ts.ScriptKind.JS;
}

function scanTypeScript(file: string, text: string, findings: LintFinding[]): void {
  const kind = scriptKind(file);
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const seen = new Set<number>();
  const addRanges = (ranges: readonly ts.CommentRange[] | undefined): void => {
    if (!ranges) return;
    for (const range of ranges) {
      if (seen.has(range.pos)) continue;
      seen.add(range.pos);
      const at = position(text, range.pos);
      findings.push({ file, line: at.line, column: at.column, kind: 'code', sample: sample(text.slice(range.pos, range.end)) });
    }
  };
  const visitNode = (node: ts.Node): void => {
    addRanges(ts.getLeadingCommentRanges(text, node.pos));
    addRanges(ts.getTrailingCommentRanges(text, node.end));
    for (const child of node.getChildren(sourceFile)) visitNode(child);
  };
  visitNode(sourceFile);
}

function scanCss(file: string, text: string, findings: LintFinding[]): void {
  let at = text.indexOf('/*');
  while (at !== -1) {
    const end = text.indexOf('*/', at + 2);
    const stop = end === -1 ? text.length : end + 2;
    const pos = position(text, at);
    findings.push({ file, line: pos.line, column: pos.column, kind: 'css', sample: sample(text.slice(at, stop)) });
    at = text.indexOf('/*', stop);
  }
}

function scanShell(file: string, text: string, findings: LintFinding[]): void {
  const lines = text.split(/\r?\n/);
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineStart = offset;
    offset += line.length + 1;
    if (i === 0 && line.startsWith('#!')) continue;
    let quote = '';
    for (let j = 0; j < line.length; j++) {
      const ch = line[j];
      if (quote) {
        if (ch === '\\' && quote === '"') {
          j++;
          continue;
        }
        if (ch === quote) quote = '';
        continue;
      }
      if (ch === "'" || ch === '"') {
        quote = ch;
        continue;
      }
      if (ch === '#' && (j === 0 || /\s/.test(line[j - 1]))) {
        const pos = position(text, lineStart + j);
        findings.push({ file, line: pos.line, column: pos.column, kind: 'shell', sample: sample(line.slice(j)) });
        break;
      }
    }
  }
}

function scanYaml(file: string, text: string, findings: LintFinding[]): void {
  let docs: ReturnType<typeof parseAllDocuments>;
  try {
    docs = parseAllDocuments(text, { strict: false });
  } catch {
    return;
  }
  for (const doc of docs) {
    const seen = new Set<number>();
    const add = (at: number, value: string): void => {
      if (seen.has(at)) return;
      seen.add(at);
      const pos = position(text, at);
      findings.push({ file, line: pos.line, column: pos.column, kind: 'yaml', sample: sample(value) });
    };
    const docRecord = doc as unknown as Record<string, unknown>;
    for (const field of ['comment', 'commentBefore', 'commentAfter'] as const) {
      const value = docRecord[field];
      if (typeof value === 'string' && value) add(doc.range?.[0] ?? 0, value);
    }
    visit(doc, (_key, node) => {
      if (!node || typeof node !== 'object') return;
      const record = node as unknown as Record<string, unknown>;
      for (const field of ['comment', 'commentBefore', 'commentAfter'] as const) {
        const value = record[field];
        if (typeof value === 'string' && value) {
          const range = record.range;
          const at = Array.isArray(range) && typeof range[0] === 'number' ? range[0] : 0;
          add(at, value);
        }
      }
    });
  }
}

function scanHashLines(file: string, text: string, findings: LintFinding[]): void {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const match = /^\s*#[^\n]*/.exec(lines[i]);
    if (match) findings.push({ file, line: i + 1, column: lines[i].indexOf('#') + 1, kind: 'hash', sample: sample(match[0]) });
  }
}

function scanFile(root: string, file: string, findings: LintFinding[]): void {
  let text: string;
  try {
    text = readFileSync(join(root, file), 'utf8');
  } catch {
    return;
  }
  if (/\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/.test(file)) scanTypeScript(file, text, findings);
  else if (/\.css$/.test(file)) scanCss(file, text, findings);
  else if (/\.sh$/.test(file)) scanShell(file, text, findings);
  else if (/\.(?:yaml|yml)$/.test(file)) scanYaml(file, text, findings);
  else if (HASH_FILES.has(file)) scanHashLines(file, text, findings);
}

export function lintRepository(root: string): LintResult {
  const files = listRepositoryFiles(root);
  const findings: LintFinding[] = [];
  for (const file of files) scanFile(root, file, findings);
  return { root, scanned: files.length, findings };
}
