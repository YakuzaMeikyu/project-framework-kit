import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { sha256, sha256FileStream } from '../hash.js';
import { formatFindings, lintRepository } from '../lint/no-comments.js';
import { excerpt, pad2, safeSlug, stamp } from '../output.js';
import { loadVerifyConfig, resolveFeature, type VerifyCheckSpec, type VerifyConfig, type VerifyFeature } from './config.js';
import {
  ARTIFACT_CHECK_NAME,
  CLEAN_CHECK_NAME,
  buildCacheKey,
  declaredArtifactsExist,
  findReuseSource,
  loadCacheEntry,
  loadSourceManifest,
  materializeCachedChecks,
  sourceManifestMatches,
  writeCacheEntry,
  type CacheInfo,
} from './cache.js';
import { configSha256, sourceTreeSha } from './fingerprint.js';
import { readReportStages, stageSummaryLine, stageTableLines, type Stage } from './stages.js';

export type CheckStatus = 'pass' | 'fail' | 'skip';
export type Verdict = 'pass' | 'fail' | 'inconclusive';
export type InterruptSignal = 'SIGINT' | 'SIGTERM';

export interface Check {
  name: string;
  status: CheckStatus;
  detail: string;
  startedAt?: string;
  durationMs?: number;
  exitCode?: number;
  signal?: string | null;
  log?: string;
  stages?: Stage[];
  truncated?: boolean;
  omittedBytes?: number;
  cached?: boolean;
}

export interface ManifestCheck {
  name: string;
  status: CheckStatus;
  durationMs?: number;
  excerpt?: string;
  exitCode?: number;
  log?: string;
  stages?: Stage[];
  cached?: boolean;
}

export interface Artifact {
  path: string;
  sha256?: string;
  bytes?: number;
  size?: number;
  evidence?: string;
  missing?: boolean;
  streamed?: boolean;
  truncated?: boolean;
  directory?: boolean;
}

export interface ArtifactPolicy {
  max_files_per_directory: number;
  max_bytes_per_directory: number;
  stream_hash_threshold_bytes: number;
  log_artifacts: boolean;
}

export interface Manifest {
  schema_version: number;
  run_id: string;
  git_sha: string;
  source_tree_sha: string;
  config_sha256: string;
  cached: boolean;
  cache?: CacheInfo;
  doctor_check_count: number;
  branch: string;
  worktreeClean: boolean;
  feature: string;
  command: string;
  finish_condition_sha256: string;
  finish_condition_ref: string;
  note: string | null;
  started_at: string;
  ended_at: string;
  durationMs: number;
  exit_code: number;
  verdict: Verdict;
  checks: ManifestCheck[];
  artifacts: Artifact[];
  artifact_policy?: ArtifactPolicy;
  summary?: string;
  error?: string;
}

export interface DoctorOptions {
  lint?: boolean;
}

export interface DoctorOutcome {
  root: string;
  checks: Check[];
  config: VerifyConfig | null;
  configError: string | null;
  gitSha: string;
  branch: string;
  worktreeClean: boolean;
}

interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

const SIGNAL_NUMBERS: Record<string, number> = { SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGKILL: 9, SIGTERM: 15 };
const ERROR_KEYWORDS = /error|fail|fatal|exception|panic|traceback|not found|enoent|eacces|unhandled|timeout|timed out|错误|失败|异常|超时|无法|不能/iu;
const DEFAULT_HEAD_BYTES = 2 * 1024 * 1024;
const DEFAULT_TAIL_BYTES = 2 * 1024 * 1024;
const DEFAULT_KILL_GRACE_MS = 10000;
const DETAIL_MAX_CHARS = 800;
const HUMAN_OUTPUT_BUDGET = 4096;
const DEFAULT_ARTIFACT_MAX_FILES = 50;
const DEFAULT_ARTIFACT_MAX_BYTES = 50 * 1024 * 1024;
const DEFAULT_ARTIFACT_STREAM_HASH_BYTES = 1024 * 1024;

interface ArtifactLimits {
  maxFiles: number;
  maxBytes: number;
  streamThreshold: number;
}

function artifactLimits(): ArtifactLimits {
  return {
    maxFiles: intFromEnv('PFK_ARTIFACT_MAX_FILES', DEFAULT_ARTIFACT_MAX_FILES, 1, 100000),
    maxBytes: intFromEnv('PFK_ARTIFACT_MAX_BYTES', DEFAULT_ARTIFACT_MAX_BYTES, 1, 1024 ** 4),
    streamThreshold: intFromEnv('PFK_ARTIFACT_STREAM_HASH_BYTES', DEFAULT_ARTIFACT_STREAM_HASH_BYTES, 1, 1024 ** 4),
  };
}

export type VerifyEvent = Record<string, unknown> & { type: string };

function posix(value: string): string {
  return value.split(sep).join('/');
}

function samePath(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return resolve(a) === resolve(b);
  }
}

function intFromEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function killGraceMs(): number {
  return intFromEnv('PFK_VERIFY_KILL_GRACE_MS', DEFAULT_KILL_GRACE_MS, 0, 600000);
}

function signalExitCode(signal: InterruptSignal): number {
  return 128 + (SIGNAL_NUMBERS[signal] ?? 0);
}

const ANSI_PATTERN = /\u001b\[[0-9;?]*[A-Za-z]/g;
const ERROR_LINE_PATTERNS: RegExp[] = [
  /\berrors?\b/i,
  /\b[A-Za-z_$][\w$]*Error\b/,
  /\bfail(?:s|ed|ure|ures)?\b/i,
  /\bassert\w*/i,
  /\bexception\b/i,
  /\btraceback\b/i,
  /\bpanic(?:ked)?\b/i,
  /\bnot ok\b/i,
  /错误|失败|未通过|超时|异常/,
  /[✘✗✖]/,
];
const WRAPPER_LINE_PATTERNS: RegExp[] = [
  /^npm (?:error\b|ERR!)/i,
  /^error Command failed with exit code \d+/i,
  /^error: Process completed with exit code \d+/i,
  /^Command failed\b/i,
  /^ELIFECYCLE\b/,
  /^\s*✖\s+\d+\s+problems?/,
  /^Found \d+ errors? in /,
  /^Tests:\s+.*\bfailed\b/,
];
const NOISE_WRAPPER_PATTERNS: RegExp[] = [
  /^npm (?:error|ERR!)\s+(?:A complete log of this run can be found in:|code |syscall |errno |path |location |command |node -v|npm -v)/i,
];
const STACK_LINE_PATTERN = /^at\s+/;
const PYTHON_FILE_PATTERN = /(?:^|\s)File\s+".+",\s+line\s+\d+/;
const PANIC_LINE_PATTERN = /\bpanicked?\s+at\b/i;
const ESLINT_POSITION_PATTERN = /^(\d+):(\d+)\s+(?:error|warning)\b/;
const STANDALONE_PATH_PATTERN = /^(?:[A-Za-z]:)?[\\/]?[\w.@+-]+(?:[\\/][\w.@+-]+)*\.[A-Za-z0-9]+$/;
const LOCATION_PATTERN = /(?:[A-Za-z]:[\\/][^\s:()]*|[^\s:()]*[\\/][^\s:()]*|[^\s:()]+\.[A-Za-z0-9]+)(?::\d+(?::\d+)?|\(\d+(?:,\s*\d+)?\))/g;
const URL_PATTERN = /\b(?!file:)[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s]+/gi;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, '');
}

function pythonLocation(line: string): string {
  const index = line.search(/File\s+"/);
  return index >= 0 ? line.slice(index).replace(/^File\s+/, '') : '';
}

function isErrorLine(line: string): boolean {
  return !STACK_LINE_PATTERN.test(line) && !PYTHON_FILE_PATTERN.test(line) && ERROR_LINE_PATTERNS.some((pattern) => pattern.test(line));
}

function findLocation(line: string): string {
  const sanitized = line.replace(URL_PATTERN, ' ');
  const pattern = new RegExp(LOCATION_PATTERN.source, 'g');
  for (const match of sanitized.matchAll(pattern)) return match[0];
  return '';
}

function locationNear(lines: string[], index: number): string {
  const line = lines[index];
  if (findLocation(line)) return '';
  const eslint = ESLINT_POSITION_PATTERN.exec(line);
  if (eslint) {
    for (let offset = 1; offset <= 6 && index - offset >= 0; offset++) {
      const previous = lines[index - offset];
      if (STANDALONE_PATH_PATTERN.test(previous) && !isErrorLine(previous)) return previous + ':' + eslint[1] + ':' + eslint[2];
    }
  }
  for (let offset = 1; offset <= 6 && index + offset < lines.length; offset++) {
    const next = lines[index + offset];
    if (isErrorLine(next)) break;
    if (STACK_LINE_PATTERN.test(next)) return next.replace(STACK_LINE_PATTERN, '');
    if (PYTHON_FILE_PATTERN.test(next)) return pythonLocation(next);
    const nextLocation = findLocation(next);
    if (nextLocation) return nextLocation;
  }
  for (let offset = 1; offset <= 3 && index - offset >= 0; offset++) {
    const previous = lines[index - offset];
    if (PANIC_LINE_PATTERN.test(previous)) {
      const panicLocation = findLocation(previous);
      if (panicLocation) return panicLocation;
    }
    if (isErrorLine(previous)) break;
    if (PYTHON_FILE_PATTERN.test(previous)) return pythonLocation(previous);
  }
  return '';
}

function hasLocation(lines: string[], index: number): boolean {
  return Boolean(findLocation(lines[index]) || locationNear(lines, index));
}

export function failureSummary(output: string, max = 240): string {
  const lines = stripAnsi(output).replace(/\r/g, '').split('\n').map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return '(无输出)';
  const candidates = lines.map((line, index) => ({ line, index })).filter((item) => isErrorLine(item.line));
  const primary = candidates.filter((item) => !WRAPPER_LINE_PATTERNS.some((pattern) => pattern.test(item.line)));
  const basePool = primary.length ? primary : candidates;
  const meaningful = basePool.filter((item) => !NOISE_WRAPPER_PATTERNS.some((pattern) => pattern.test(item.line)));
  const pool = meaningful.length ? meaningful : basePool;
  let error: { line: string; index: number } | null = null;
  for (let index = pool.length - 1; index >= 0; index--) {
    if (hasLocation(lines, pool[index].index)) {
      error = pool[index];
      break;
    }
  }
  if (!error && pool.length) error = primary.length ? pool[pool.length - 1] : pool[0];
  const chosen = error ? error.line : lines[lines.length - 1];
  const message = chosen.replace(/\s+/g, ' ').trim();
  let location = error ? locationNear(lines, error.index).replace(/\s+/g, ' ').trim() : '';
  if (!location && error && message.length > max) {
    const inline = findLocation(error.line);
    if (inline) location = inline;
  }
  if (location) {
    const locationLimit = Math.max(20, Math.floor(max * 0.6));
    const clippedLocation = location.length > locationLimit ? '…' + location.slice(location.length - (locationLimit - 1)) : location;
    const suffix = ' @ ' + clippedLocation;
    const budget = max - suffix.length;
    if (budget >= 0) {
      const clipped = message.length > budget ? (budget > 1 ? message.slice(0, budget - 1) + '…' : message.slice(0, budget)) : message;
      return (clipped + suffix).trim();
    }
  }
  return message.length > max ? message.slice(0, Math.max(1, max - 1)) + '…' : message;
}

function execResult(file: string, args: string[], options: { cwd?: string; timeout?: number } = {}): Promise<ExecResult> {
  return new Promise((resolvePromise) => {
    execFile(file, args, {
      cwd: options.cwd,
      timeout: options.timeout ?? 60000,
      maxBuffer: 16 * 1024 * 1024,
      encoding: 'utf8',
      windowsHide: true,
    }, (error, stdout, stderr) => {
      let code = 0;
      if (error) {
        const anyError = error as { code?: unknown; killed?: unknown };
        code = typeof anyError.code === 'number' ? anyError.code : (anyError.killed ? 124 : 1);
      }
      resolvePromise({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
    });
  });
}

function nodeSupportsRuntime(): boolean {
  const parts = process.versions.node.split('.').map((part) => Number(part));
  const major = parts[0] ?? 0;
  const minor = parts[1] ?? 0;
  return major > 20 || (major === 20 && minor >= 12);
}

function redactText(text: string, secrets: string[]): string {
  let next = text;
  for (const secret of secrets) {
    if (secret) next = next.split(secret).join('***');
  }
  return next;
}

class SecretFilter {
  private readonly secrets: string[];
  private pending = '';

  constructor(secrets: string[]) {
    this.secrets = secrets.filter((secret) => secret.length > 0);
  }

  push(text: string): string {
    if (!text) return '';
    if (this.secrets.length === 0) return text;
    const combined = this.pending + text;
    let cut = combined.length;
    for (const secret of this.secrets) {
      const max = Math.min(secret.length - 1, combined.length);
      for (let length = max; length > 0; length--) {
        if (combined.endsWith(secret.slice(0, length))) {
          cut = Math.min(cut, combined.length - length);
          break;
        }
      }
    }
    this.pending = combined.slice(cut);
    return redactText(combined.slice(0, cut), this.secrets);
  }

  flush(): string {
    const rest = redactText(this.pending, this.secrets);
    this.pending = '';
    return rest;
  }
}

class HeadTailBuffer {
  private readonly headLimit: number;
  private readonly tailLimit: number;
  private readonly headChunks: Buffer[] = [];
  private headBytes = 0;
  private readonly ring: Buffer;
  private ringStart = 0;
  private ringUsed = 0;
  private total = 0;

  constructor(headLimit: number, tailLimit: number) {
    this.headLimit = headLimit;
    this.tailLimit = tailLimit;
    this.ring = Buffer.alloc(Math.max(0, tailLimit));
  }

  append(chunk: Buffer): void {
    if (chunk.length === 0) return;
    this.total += chunk.length;
    let offset = 0;
    if (this.headBytes < this.headLimit) {
      const take = Math.min(this.headLimit - this.headBytes, chunk.length);
      this.headChunks.push(Buffer.from(chunk.subarray(0, take)));
      this.headBytes += take;
      offset = take;
    }
    if (offset < chunk.length) this.appendTail(chunk.subarray(offset));
  }

  private appendTail(bytes: Buffer): void {
    if (this.tailLimit <= 0 || bytes.length === 0) return;
    if (bytes.length >= this.tailLimit) {
      bytes.copy(this.ring, 0, bytes.length - this.tailLimit);
      this.ringStart = 0;
      this.ringUsed = this.tailLimit;
      return;
    }
    for (let index = 0; index < bytes.length; index++) {
      if (this.ringUsed < this.tailLimit) {
        this.ring[(this.ringStart + this.ringUsed) % this.tailLimit] = bytes[index];
        this.ringUsed++;
      } else {
        this.ring[this.ringStart] = bytes[index];
        this.ringStart = (this.ringStart + 1) % this.tailLimit;
      }
    }
  }

  headText(): string {
    return Buffer.concat(this.headChunks).toString('utf8');
  }

  tailText(): string {
    if (this.total <= this.headBytes) return this.headText();
    if (this.ringUsed === 0) return '';
    if (this.ringUsed < this.tailLimit) return this.ring.subarray(0, this.ringUsed).toString('utf8');
    const ordered = Buffer.concat([this.ring.subarray(this.ringStart), this.ring.subarray(0, this.ringStart)]);
    return ordered.toString('utf8');
  }

  omittedBytes(): number {
    const afterHead = this.total - this.headBytes;
    return Math.max(0, afterHead - this.ringUsed);
  }
}

function clipToBytes(text: string, limit: number): string {
  if (limit <= 0) return '';
  let bytes = 0;
  let out = '';
  for (const char of text) {
    const size = Buffer.byteLength(char, 'utf8');
    if (bytes + size > limit) break;
    out += char;
    bytes += size;
  }
  return out;
}

function clipChars(text: string, max: number): string {
  return text.length > max ? text.slice(0, Math.max(1, max - 1)) + '…' : text;
}

function oneLineDetail(text: string, max = 300): string {
  return clipChars(text.replace(/\s+/g, ' ').trim(), max);
}

class DigestOutput {
  private readonly lines: string[] = [];
  private readonly limit: number;

  constructor(limit = HUMAN_OUTPUT_BUDGET) {
    this.limit = limit;
  }

  add(text: string): void {
    this.lines.push(text);
  }

  flush(): void {
    if (!this.lines.length) return;
    const closing = (line: string): boolean => /^(?:manifest: |verdict: |checks: |✘ )/.test(line);
    const diagnostic = (line: string): boolean => /^(?:FAIL |SKIP |! |阶段：|  )/.test(line);
    const note = '（输出超过 4KB，已省略部分进度行；完整日志见对应 check 日志）';
    const noteLine = note + '\n';
    const totalBytes = this.lines.reduce((sum, line) => sum + Buffer.byteLength(line + '\n', 'utf8'), 0);
    const omitNote = totalBytes > this.limit;
    let effectiveLimit = this.limit;
    if (omitNote) {
      process.stdout.write(noteLine);
      effectiveLimit = Math.max(0, this.limit - Buffer.byteLength(noteLine, 'utf8'));
    }
    const indices = this.lines.map((_, index) => index);
    const selected = new Set<number>();
    let used = 0;
    const consider = (index: number): void => {
      if (selected.has(index) || used >= effectiveLimit) return;
      const remaining = effectiveLimit - used;
      const raw = this.lines[index] + '\n';
      const clipped = clipToBytes(raw, remaining);
      if (!clipped) return;
      selected.add(index);
      used += Buffer.byteLength(clipped, 'utf8');
    };
    const closingIndices = indices.filter((index) => closing(this.lines[index]));
    const closingBytes = closingIndices.reduce((sum, index) => sum + Buffer.byteLength(this.lines[index] + '\n', 'utf8'), 0);
    if (closingBytes <= effectiveLimit) {
      for (const index of closingIndices) consider(index);
    } else {
      let remaining = effectiveLimit;
      for (let cursor = closingIndices.length - 1; cursor >= 0; cursor--) {
        const index = closingIndices[cursor];
        const line = this.lines[index] + '\n';
        const size = Buffer.byteLength(line, 'utf8');
        if (size <= remaining) {
          selected.add(index);
          remaining -= size;
        } else if (remaining > 1) {
          selected.add(index);
          remaining = 0;
        }
      }
      used = effectiveLimit;
    }
    for (const index of indices) {
      if (!closing(this.lines[index]) && diagnostic(this.lines[index])) consider(index);
    }
    for (const index of indices) {
      if (!closing(this.lines[index]) && !diagnostic(this.lines[index])) consider(index);
    }
    let remaining = this.limit - (omitNote ? Buffer.byteLength(noteLine, 'utf8') : 0);
    for (const index of indices) {
      if (!selected.has(index) || remaining <= 0) continue;
      const clipped = clipToBytes(this.lines[index] + '\n', remaining);
      if (!clipped) continue;
      process.stdout.write(clipped);
      remaining -= Buffer.byteLength(clipped, 'utf8');
    }
  }
}

function workspaceStatusText(status: ExecResult): { ok: boolean; detail: string } {
  const dirty = status.code === 0 ? status.stdout.trim() : '';
  if (status.code === 0 && dirty === '') return { ok: true, detail: 'clean' };
  return { ok: false, detail: status.code === 0 ? '未忽略的改动:\n' + excerpt(dirty, 600) : excerpt(status.stderr || status.stdout || 'git status 失败', 600) };
}

function fileSize(file: string): number {
  return existsSync(file) ? statSync(file).size : 0;
}

function skillDocumentBytes(root: string): number {
  const dir = join(root, '.agents', 'skills');
  if (!existsSync(dir)) return 0;
  let total = 0;
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name === 'SKILL.md') total += statSync(full).size;
    }
  };
  walk(dir);
  return total;
}

function budgetOutcome(root: string, config: VerifyConfig): { ok: boolean; detail: string } | null {
  const budgets = config.budgets ?? {};
  const entries: Array<{ label: string; bytes: number; limit: number }> = [];
  if (budgets.agents !== undefined) entries.push({ label: 'AGENTS.md', bytes: fileSize(join(root, 'AGENTS.md')), limit: budgets.agents });
  if (budgets.readme !== undefined) entries.push({ label: 'README.md', bytes: fileSize(join(root, 'README.md')), limit: budgets.readme });
  if (budgets.skills !== undefined) entries.push({ label: 'skills/SKILL.md', bytes: skillDocumentBytes(root), limit: budgets.skills });
  if (entries.length === 0) return null;
  const exceeded = entries.filter((entry) => entry.bytes > entry.limit);
  return {
    ok: exceeded.length === 0,
    detail: exceeded.length
      ? '超出预算: ' + exceeded.map((entry) => entry.label + ' ' + entry.bytes + ' > ' + entry.limit + ' B').join('，')
      : entries.map((entry) => entry.label + ' ' + entry.bytes + '/' + entry.limit + ' B').join('，'),
  };
}

export async function runDoctor(root: string, options: DoctorOptions = {}): Promise<DoctorOutcome> {
  const resolvedRoot = resolve(root);
  const checks: Check[] = [];
  let stepStart = Date.now();
  const add = (name: string, ok: boolean, passDetail: string, failDetail: string): void => {
    const now = Date.now();
    checks.push({
      name,
      status: ok ? 'pass' : 'fail',
      detail: ok ? passDetail : failDetail,
      startedAt: new Date(stepStart).toISOString(),
      durationMs: now - stepStart,
    });
    stepStart = Date.now();
  };

  add('node >= 20.12', nodeSupportsRuntime(), process.version, '需要 Node.js >= 20.12，当前 ' + process.version);
  stepStart = Date.now();

  const gitVersion = await execResult('git', ['--version']);
  add('git 可用', gitVersion.code === 0, gitVersion.stdout.trim(), excerpt(gitVersion.stderr || gitVersion.stdout || 'git 无法执行'));
  stepStart = Date.now();

  const topLevel = await execResult('git', ['rev-parse', '--show-toplevel'], { cwd: resolvedRoot });
  const topText = topLevel.code === 0 ? topLevel.stdout.trim() : '';
  const topOk = topLevel.code === 0 && topText !== '' && samePath(topText, resolvedRoot);
  add(
    'git 工作树根目录',
    topOk,
    posix(topText),
    topLevel.code === 0 ? 'verify 需要在 git 仓库顶层运行；当前根目录: ' + resolvedRoot + '，git 顶层: ' + topText : excerpt(topLevel.stderr || topLevel.stdout || '无法读取 git 顶层'),
  );
  stepStart = Date.now();

  let gitSha = 'unknown';
  let branch = '';
  if (topOk) {
    const rev = await execResult('git', ['rev-parse', 'HEAD'], { cwd: resolvedRoot });
    if (rev.code === 0) gitSha = rev.stdout.trim();
    const branchResult = await execResult('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: resolvedRoot });
    if (branchResult.code === 0) branch = branchResult.stdout.trim();
  }

  let config: VerifyConfig | null = null;
  let configError: string | null = null;
  try {
    const loaded = loadVerifyConfig(resolvedRoot);
    config = loaded.config;
    const names = Object.keys(config.features);
    add('verify.config.json 合法', true, names.length ? names.length + ' 个 feature: ' + names.join(', ') : '0 个 feature（尚未配置验证项）', '');
  } catch (error) {
    configError = error instanceof Error ? error.message : String(error);
    add('verify.config.json 合法', false, '', excerpt(configError, 3000));
  }
  stepStart = Date.now();

  const lintEnabled = options.lint === false ? false : (config ? config.doctor.lint : true);
  if (lintEnabled) {
    const lint = lintRepository(resolvedRoot);
    add('no-comment lint', lint.findings.length === 0, lint.scanned + ' 个文件无注释', lint.findings.length + ' 处注释:\n' + formatFindings(lint.findings.slice(0, 20)));
    stepStart = Date.now();
  }

  if (config) {
    const budget = budgetOutcome(resolvedRoot, config);
    if (budget) {
      add('文档字节预算', budget.ok, budget.detail, budget.detail);
      stepStart = Date.now();
    }
  }

  let worktreeClean = false;
  if (topOk) {
    const status = await execResult('git', ['status', '--porcelain'], { cwd: resolvedRoot });
    const workspace = workspaceStatusText(status);
    worktreeClean = workspace.ok;
    add('工作区干净（manifest 的 git_sha 绑定代码）', workspace.ok, 'clean', workspace.detail);
  } else {
    add('工作区干净（manifest 的 git_sha 绑定代码）', false, '', '不是 git 工作树顶层，无法确认工作区状态');
  }

  return { root: resolvedRoot, checks, config, configError, gitSha, branch, worktreeClean };
}

function killProcessTree(child: ChildProcess | null, signal: 'SIGTERM' | 'SIGKILL'): void {
  if (!child || !child.pid) return;
  if (process.platform === 'win32') {
    const args = ['/pid', String(child.pid), '/T'];
    if (signal === 'SIGKILL') args.push('/F');
    try {
      spawnSync('taskkill', args, { stdio: 'ignore', windowsHide: true });
    } catch {
      try {
        child.kill(signal);
      } catch {
        void 0;
      }
    }
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      void 0;
    }
  }
}

type EchoStream = 'stdout' | 'stderr';
type Echo = (text: string, stream: EchoStream) => void;

interface ExecuteOptions {
  root: string;
  command: string;
  timeoutSeconds: number;
  env: NodeJS.ProcessEnv;
  logPath: string;
  secrets: string[];
  verbose: boolean;
  graceMs: number;
  signal: AbortSignal;
  onActiveChild: (child: ChildProcess | null) => void;
  echo: Echo;
}

interface CheckExecution {
  code: number;
  signal: string | null;
  timedOut: boolean;
  interrupted: InterruptSignal | null;
  durationMs: number;
  startedAt: string;
  tailText: string;
  truncated: boolean;
  omittedBytes: number;
  termination: string[];
  logPath: string;
}

function buildFailureDetail(prefix: string, execution: CheckExecution, logRelative: string): string {
  const tail = execution.tailText.replace(/\r/g, '');
  const lines = tail.split('\n').map((line) => line.trimEnd()).filter((line) => line.trim() !== '');
  const matches = lines.filter((line) => ERROR_KEYWORDS.test(line));
  const chosen = matches.length > 0 ? matches.slice(-3) : lines.slice(-5);
  if (matches.length > 0 && lines.length > 0) {
    const last = lines[lines.length - 1];
    if (!chosen.includes(last)) chosen.push(last);
  }
  let text = chosen.join('\n');
  if (!text) text = '(无输出)';
  const note = execution.truncated
    ? '\n（输出已截断：省略较早 ' + execution.omittedBytes + ' 字节；完整日志见 ' + logRelative + '）'
    : '';
  const budget = Math.max(120, DETAIL_MAX_CHARS - note.length);
  if (text.length > budget) text = '…' + text.slice(text.length - budget + 1);
  return prefix + text + note;
}

function executeCheck(options: ExecuteOptions): Promise<CheckExecution> {
  return new Promise((resolvePromise) => {
    const started = Date.now();
    const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
    const shellArgs = process.platform === 'win32' ? ['/d', '/s', '/c', options.command] : ['-c', options.command];
    const headLimit = intFromEnv('PFK_VERIFY_HEAD_BYTES', DEFAULT_HEAD_BYTES, 1, 64 * 1024 * 1024);
    const tailLimit = intFromEnv('PFK_VERIFY_TAIL_BYTES', DEFAULT_TAIL_BYTES, 1, 64 * 1024 * 1024);
    const child = spawn(shell, shellArgs, {
      cwd: options.root,
      env: options.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
    options.onActiveChild(child);
    const decoder = new StringDecoder('utf8');
    const filter = new SecretFilter(options.secrets);
    const buffer = new HeadTailBuffer(headLimit, tailLimit);
    const fd = openSync(options.logPath, 'w');
    writeSync(fd, '$ ' + redactText(options.command, options.secrets) + '\n\n');
    let timedOut = false;
    let interrupted: InterruptSignal | null = null;
    let settled = false;
    let killing = false;
    let exitCodeForSignal = 1;
    let closeSignal: string | null = null;
    let killTimer: NodeJS.Timeout | null = null;
    let hardStopTimer: NodeJS.Timeout | null = null;
    const termination: string[] = [];
    const logMarker = (line: string): void => {
      termination.push(line);
      writeSync(fd, line + '\n');
    };

    const emit = (text: string, stream: EchoStream): void => {
      if (!text) return;
      writeSync(fd, text);
      buffer.append(Buffer.from(text, 'utf8'));
      if (options.verbose) options.echo(text, stream);
    };

    const onData = (stream: EchoStream) => (chunk: Buffer): void => {
      const text = filter.push(decoder.write(chunk));
      emit(text, stream);
    };
    child.stdout?.on('data', onData('stdout'));
    child.stderr?.on('data', onData('stderr'));

    const terminate = (reason: string): void => {
      if (killing) return;
      killing = true;
      const grace = options.graceMs;
      logMarker('[pfk] ' + reason + '；向进程树发送 SIGTERM' + (process.platform === 'win32' ? '（taskkill /T）' : ''));
      killProcessTree(child, 'SIGTERM');
      killTimer = setTimeout(() => {
        logMarker('[pfk] 宽限期 ' + grace + 'ms 内未退出，向进程树发送 SIGKILL' + (process.platform === 'win32' ? '（taskkill /T /F）' : ''));
        killProcessTree(child, 'SIGKILL');
        hardStopTimer = setTimeout(() => {
          logMarker('[pfk] 进程未在 SIGKILL 后退出，关闭输出流并结束检查');
          try {
            child.stdout?.destroy();
            child.stderr?.destroy();
          } catch {
            void 0;
          }
          finish(exitCodeForSignal);
        }, 5000);
      }, grace);
    };

    const timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      terminate('超时 ' + options.timeoutSeconds + 's');
    }, options.timeoutSeconds * 1000);

    const onAbort = (): void => {
      if (settled || interrupted) return;
      interrupted = options.signal.reason === 'SIGINT' ? 'SIGINT' : 'SIGTERM';
      exitCodeForSignal = signalExitCode(interrupted);
      terminate('收到 ' + interrupted + '，终止当前检查');
    };
    if (options.signal.aborted) onAbort();
    else options.signal.addEventListener('abort', onAbort, { once: true });

    const finish = (rawCode: number): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      if (hardStopTimer) clearTimeout(hardStopTimer);
      options.signal.removeEventListener('abort', onAbort);
      const flushed = filter.push(decoder.end()) + filter.flush();
      if (flushed) {
        writeSync(fd, flushed);
        buffer.append(Buffer.from(flushed, 'utf8'));
        if (options.verbose) options.echo(flushed, 'stdout');
      }
      const elapsed = Date.now() - started;
      let code = rawCode;
      if (interrupted) code = signalExitCode(interrupted);
      else if (timedOut) code = 124;
      if (termination.length > 0) writeSync(fd, '\n' + termination.join('\n') + '\n');
      const footer = interrupted
        ? 'signal: ' + interrupted + ' (exit ' + code + ') in ' + elapsed + 'ms\n'
        : timedOut
          ? 'timeout: ' + options.timeoutSeconds + 's (exit 124) in ' + elapsed + 'ms\n'
          : 'exit: ' + code + ' in ' + elapsed + 'ms\n';
      writeSync(fd, '\n' + footer);
      closeSync(fd);
      options.onActiveChild(null);
      resolvePromise({
        code,
        signal: closeSignal ?? (interrupted ?? null),
        timedOut,
        interrupted,
        durationMs: elapsed,
        startedAt: new Date(started).toISOString(),
        tailText: buffer.tailText(),
        truncated: buffer.omittedBytes() > 0,
        omittedBytes: buffer.omittedBytes(),
        termination,
        logPath: options.logPath,
      });
    };

    child.on('error', (error) => {
      const text = filter.push('\n' + error.message);
      if (text) emit(text, 'stderr');
      finish(127);
    });
    child.on('close', (code, signal) => {
      let exitCode = 1;
      if (typeof code === 'number') exitCode = code;
      else if (signal) exitCode = 128 + (SIGNAL_NUMBERS[signal] ?? 0);
      exitCodeForSignal = exitCode;
      closeSignal = signal ?? null;
      finish(exitCode);
    });
  });
}

function artifactFor(root: string, fullPath: string, streamThreshold: number): Artifact {
  const size = statSync(fullPath).size;
  const hashed = sha256FileStream(fullPath);
  return {
    path: posix(relative(root, fullPath)),
    sha256: hashed.sha256,
    bytes: hashed.bytes,
    size,
    ...(size > streamThreshold ? { streamed: true } : {}),
  };
}

interface ArtifactWalkState {
  files: string[];
  bytes: number;
  truncated: boolean;
  stopped: boolean;
}

function collectArtifactFiles(dir: string, limits: ArtifactLimits, state: ArtifactWalkState): void {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (state.stopped) return;
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectArtifactFiles(full, limits, state);
      continue;
    }
    if (!entry.isFile()) continue;
    const size = statSync(full).size;
    if (state.files.length >= limits.maxFiles || state.bytes + size > limits.maxBytes) {
      state.truncated = true;
      state.stopped = true;
      return;
    }
    state.files.push(full);
    state.bytes += size;
  }
}

function collectDeclaredArtifacts(root: string, declared: string[], recorded: Artifact[], evidenceDir: string, limits: ArtifactLimits): { missing: string[]; added: number } {
  const seen = new Set(recorded.filter((artifact) => !artifact.missing).map((artifact) => artifact.path));
  const missing: string[] = [];
  let added = 0;
  for (const declaredPath of declared) {
    const full = resolve(root, declaredPath);
    const rel = relative(root, full);
    if (rel === '' || rel.startsWith('..' + sep) || isAbsolute(rel) || !existsSync(full)) {
      missing.push(declaredPath);
      recorded.push({ path: posix(declaredPath), missing: true });
      continue;
    }
    const stat = statSync(full);
    let files: string[] = [];
    let truncated = false;
    if (stat.isDirectory()) {
      const state: ArtifactWalkState = { files: [], bytes: 0, truncated: false, stopped: false };
      collectArtifactFiles(full, limits, state);
      files = state.files;
      truncated = state.truncated;
    } else if (stat.isFile()) {
      files.push(full);
    }
    for (const file of files) {
      const path = posix(relative(root, file));
      if (seen.has(path)) continue;
      seen.add(path);
      const copied = join(evidenceDir, 'artifacts', path);
      mkdirSync(join(copied, '..'), { recursive: true });
      cpSync(file, copied);
      const hashed = sha256FileStream(file);
      const size = statSync(file).size;
      recorded.push({
        path,
        sha256: hashed.sha256,
        bytes: hashed.bytes,
        size,
        evidence: posix(relative(root, copied)),
        ...(size > limits.streamThreshold ? { streamed: true } : {}),
      });
      added++;
    }
    if (truncated) {
      recorded.push({ path: posix(relative(root, full)), directory: true, truncated: true });
    }
  }
  return { missing, added };
}

function toManifestCheck(check: Check): ManifestCheck {
  const slim: ManifestCheck = { name: check.name, status: check.status, durationMs: check.durationMs };
  if (check.status !== 'pass') {
    slim.excerpt = excerpt(check.detail, DETAIL_MAX_CHARS);
    if (check.exitCode !== undefined) slim.exitCode = check.exitCode;
    if (check.log) slim.log = check.log;
  }
  if (Array.isArray(check.stages) && check.stages.length > 0) slim.stages = check.stages;
  if (check.cached === true) slim.cached = true;
  return slim;
}

function writeSummary(manifest: Manifest, richChecks: Check[], finishCondition: string, path: string): void {
  const lines: string[] = [];
  lines.push('# 验证报告 ' + manifest.feature, '');
  lines.push('- run_id: `' + manifest.run_id + '`');
  lines.push('- verdict: **' + manifest.verdict + '**');
  lines.push('- git_sha: `' + manifest.git_sha + '`');
  lines.push('- source_tree_sha: `' + manifest.source_tree_sha + '`');
  lines.push('- config_sha256: `' + manifest.config_sha256 + '`');
  lines.push('- cached: `' + manifest.cached + '`');
  lines.push('- branch: `' + manifest.branch + '`');
  lines.push('- worktreeClean: `' + manifest.worktreeClean + '`');
  lines.push('- started_at: ' + manifest.started_at);
  lines.push('- ended_at: ' + manifest.ended_at);
  lines.push('- durationMs: ' + manifest.durationMs);
  if (manifest.note) lines.push('- note: ' + manifest.note);
  if (manifest.cache) {
    lines.push('- cache: mode=`' + manifest.cache.mode + '` hit=`' + manifest.cache.hit + '`' + (manifest.cache.key ? ' key=`' + manifest.cache.key + '`' : ''));
    if (manifest.cache.source_manifest) lines.push('- cache_source_manifest: `' + manifest.cache.source_manifest + '`');
    if (manifest.cache.reason) lines.push('- cache_reason: ' + manifest.cache.reason);
  }
  lines.push('');
  lines.push('## Finish condition', '');
  lines.push(finishCondition, '');
  lines.push('## Checks', '');
  lines.push('| check | status | exit | durationMs | log |');
  lines.push('|---|---|---|---|---|');
  for (const check of richChecks) {
    lines.push('| ' + check.name.replaceAll('|', '\\|') + ' | ' + check.status + ' | ' + (check.exitCode ?? '') + ' | ' + (check.durationMs ?? '') + ' | ' + (check.log ?? '') + ' |');
  }
  lines.push('');
  const stagedChecks = richChecks.filter((check) => Array.isArray(check.stages) && check.stages.length > 0);
  if (stagedChecks.length > 0) {
    lines.push('## 阶段结果', '');
    for (const check of stagedChecks) lines.push(...stageTableLines(check.name, check.stages ?? []));
  }
  lines.push('## Artifacts', '');
  for (const artifact of manifest.artifacts) {
    if (artifact.missing) lines.push('- ' + artifact.path + ' (missing)');
    else if (artifact.truncated) lines.push('- ' + artifact.path + ' (truncated: 超过目录登记阈值)');
    else lines.push('- ' + artifact.path + ' (sha256 ' + artifact.sha256 + ', ' + artifact.size + ' bytes)');
  }
  lines.push('');
  writeFileSync(path, lines.join('\n'));
}

export interface RunOptions {
  root: string;
  feature?: string;
  note?: string;
  json?: boolean;
  verbose?: boolean;
  ndjson?: boolean;
  noLint?: boolean;
  noLogArtifacts?: boolean;
  cache?: boolean;
  reuse?: boolean;
  allowCached?: boolean;
  onEvent?: (event: VerifyEvent) => void;
}

export interface RunOutcome {
  exitCode: number;
  manifest: Manifest | null;
  errors: string[];
}

export async function runFeature(options: RunOptions): Promise<RunOutcome> {
  const root = resolve(options.root);
  const errors: string[] = [];
  let featureName = options.feature ?? '';
  let spec: VerifyFeature;
  let loadedConfig: VerifyConfig;
  try {
    const loaded = loadVerifyConfig(root);
    loadedConfig = loaded.config;
    const resolved = resolveFeature(loaded.config, options.feature);
    featureName = resolved.feature;
    spec = resolved.spec;
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
    return { exitCode: 2, manifest: null, errors };
  }
  const started = new Date();
  const configSha = configSha256(root);
  const sourceSha = sourceTreeSha(root, loadedConfig);
  const commandFlags = (options.cache ? ' --cache' : '') + (options.reuse ? ' --reuse' : '') + (options.allowCached ? ' --allow-cached' : '');
  const commandText = 'pfk verify run --feature ' + featureName + commandFlags;
  const tasksDir = join(root, '.task');
  const evidenceRoot = join(tasksDir, 'evidence');
  let runId = stamp(started) + '-' + featureName;
  let suffix = 2;
  while (existsSync(join(evidenceRoot, runId))) runId = stamp(started) + '-' + featureName + '-' + suffix++;
  const evidenceDir = join(evidenceRoot, runId);
  mkdirSync(evidenceDir, { recursive: true });

  const checks: Check[] = [];
  const artifacts: Artifact[] = [];
  const limits = artifactLimits();
  const logArtifacts = options.noLogArtifacts ? false : spec.logArtifacts;
  const secrets = spec.redact ?? [];
  const silent = Boolean(options.json) || Boolean(options.ndjson);
  const verbose = Boolean(options.verbose) && !silent;
  const graceMs = killGraceMs();
  let exitCode = 1;
  let errorMessage = '';
  let gitSha = 'unknown';
  let branch = '';
  let worktreeClean = false;
  let manifest: Manifest | null = null;
  let doctorPassed = false;
  let doctorCheckCount = 0;
  let cacheInfo: CacheInfo | null = null;
  let cacheHit = false;
  let cacheHitChecks: Check[] | null = null;
  let cacheHitArtifacts: Artifact[] = [];
  let cleanupDone = false;
  let interruptedSignal: InterruptSignal | null = null;
  const activeChildren = new Set<ChildProcess>();
  const abortController = new AbortController();
  const digest = new DigestOutput();

  const emit = (event: VerifyEvent): void => {
    options.onEvent?.(event);
  };
  const say = (line: string): void => {
    if (silent) return;
    if (verbose) process.stdout.write(line + '\n');
    else digest.add(line);
  };
  const emitCheckEnd = (check: Check): void => {
    emit({ type: 'check_end', ...check });
  };

  const recordLog = (relativeName: string, content: string): void => {
    const file = join(evidenceDir, relativeName);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, content, 'utf8');
    if (logArtifacts) artifacts.push(artifactFor(root, file, limits.streamThreshold));
  };

  const checkEnv = (): NodeJS.ProcessEnv => ({
    ...process.env,
    ...(spec.env ?? {}),
    PFK_VERIFY_RUN_ID: runId,
    PFK_VERIFY_FEATURE: featureName,
    PFK_VERIFY_ROOT: root,
    PFK_VERIFY_EVIDENCE_DIR: evidenceDir,
  });

  const echo: Echo = (text, stream) => {
    if (stream === 'stderr') process.stderr.write(text);
    else process.stdout.write(text);
  };

  const runCleanup = async (): Promise<void> => {
    const command = spec.cleanup;
    if (!command) return;
    cleanupDone = true;
    const cleanupSeconds = intFromEnv('PFK_VERIFY_CLEANUP_TIMEOUT_SECONDS', 30, 1, 600);
    const logPath = join(evidenceDir, 'cleanup.log');
    const execution = await executeCheck({
      root,
      command,
      timeoutSeconds: cleanupSeconds,
      env: checkEnv(),
      logPath,
      secrets,
      verbose,
      graceMs,
      signal: new AbortController().signal,
      onActiveChild: () => {},
      echo,
    });
    if (logArtifacts) artifacts.push(artifactFor(root, logPath, limits.streamThreshold));
    if (execution.code !== 0) {
      const warning = 'cleanup 退出码 ' + execution.code + (execution.timedOut ? '（超时）' : '') + '，日志见 cleanup.log';
      say('! ' + redactText(warning, secrets));
      if (!options.json && !options.ndjson) console.error('! ' + redactText(warning, secrets));
    }
  };

  const onProcessSignal = (signal: InterruptSignal): void => {
    if (interruptedSignal) {
      for (const child of activeChildren) killProcessTree(child, 'SIGKILL');
      process.exit(signalExitCode(signal));
      return;
    }
    interruptedSignal = signal;
    exitCode = signalExitCode(signal);
    errorMessage = '被 ' + signal + ' 中断';
    abortController.abort(signal);
  };
  const onSigint = (): void => onProcessSignal('SIGINT');
  const onSigterm = (): void => onProcessSignal('SIGTERM');
  process.on('SIGINT', onSigint);
  process.on('SIGTERM', onSigterm);

  emit({
    type: 'run_start',
    run_id: runId,
    feature: featureName,
    command: commandText,
    started_at: started.toISOString(),
  });

  try {
    const doctor = await runDoctor(root, { lint: options.noLint ? false : loadedConfig.doctor.lint });
    gitSha = doctor.gitSha;
    branch = doctor.branch;
    worktreeClean = doctor.worktreeClean;
    checks.push(...doctor.checks);
    doctorCheckCount = doctor.checks.length;
    for (const check of doctor.checks) {
      if (verbose) say((check.status === 'pass' ? 'PASS ' : 'FAIL ') + check.name + ' — ' + check.detail);
      else if (check.status === 'fail') say('FAIL ' + check.name + ' — ' + oneLineDetail(check.detail));
      emit({ type: 'doctor_check', name: check.name, status: check.status, detail: check.detail, startedAt: check.startedAt, durationMs: check.durationMs });
    }
    if (doctor.checks.length > 0) {
      say('doctor: ' + doctor.checks.filter((check) => check.status === 'pass').length + '/' + doctor.checks.length + ' 通过');
    }
    recordLog('doctor.json', JSON.stringify(doctor.checks, null, 2) + '\n');
    if (doctor.checks.some((check) => check.status === 'fail')) {
      errorMessage = 'doctor 未通过，未执行 feature 检查';
      exitCode = 2;
      throw new Error(errorMessage);
    }
    doctorPassed = true;
    if (abortController.signal.aborted) throw new Error(errorMessage);

    if (options.cache || options.reuse) {
      const mode: 'cache' | 'reuse' = options.cache ? 'cache' : 'reuse';
      let key: string | undefined;
      let components: CacheInfo['components'];
      let source: { manifest: Manifest; manifestRelative: string } | null = null;
      let reason = '';
      if (mode === 'cache') {
        const built = buildCacheKey(root, featureName, spec);
        key = built.key;
        components = built.components;
        if (built.error || !built.key || !built.components) {
          reason = built.error ?? '无法计算 cache key';
        } else {
          const entry = loadCacheEntry(root, built.key);
          if (!entry) {
            reason = '缓存未命中';
          } else {
            const sourceManifest = loadSourceManifest(root, entry.source_manifest);
            if (!sourceManifest) {
              reason = '缓存来源 manifest 不存在: ' + entry.source_manifest;
            } else {
              const mismatch = sourceManifestMatches(sourceManifest, { feature: featureName, configSha });
              if (mismatch) {
                reason = mismatch;
              } else if (sourceManifest.run_id !== entry.source_run_id) {
                reason = '来源 manifest run_id 不匹配';
              } else {
                const missingArtifact = declaredArtifactsExist(root, spec.artifacts);
                if (missingArtifact) {
                  reason = missingArtifact;
                } else {
                  source = { manifest: sourceManifest, manifestRelative: entry.source_manifest };
                }
              }
            }
          }
        }
      } else {
        const found = findReuseSource(root, featureName, sourceSha, configSha);
        if (!found.manifest || !found.manifestRelative) {
          reason = found.reason ?? '复用未命中';
        } else {
          const missingArtifact = declaredArtifactsExist(root, spec.artifacts);
          if (missingArtifact) {
            reason = missingArtifact;
          } else {
            source = { manifest: found.manifest, manifestRelative: found.manifestRelative };
          }
        }
      }
      if (source) {
        const materialized = materializeCachedChecks(root, runId, source.manifest);
        if (materialized.checks && materialized.artifacts) {
          cacheHit = true;
          cacheHitChecks = materialized.checks;
          cacheHitArtifacts = materialized.artifacts;
          cacheInfo = {
            mode,
            hit: true,
            ...(key ? { key } : {}),
            source_manifest: source.manifestRelative,
            source_run_id: source.manifest.run_id,
            source_git_sha: source.manifest.git_sha,
            ...(components ? { components } : {}),
          };
          say('cache: ' + mode + ' 命中 ← ' + source.manifestRelative);
        } else {
          reason = materialized.error ?? '来源检查日志不可用';
        }
      }
      if (!cacheInfo) {
        cacheInfo = {
          mode,
          hit: false,
          ...(reason ? { reason } : {}),
          ...(key ? { key } : {}),
          ...(components ? { components } : {}),
        };
        say('cache: ' + mode + ' 未命中' + (reason ? '（' + reason + '）' : ''));
      }
    }

    const indexByName = new Map<string, number>();
    spec.checks.forEach((check, index) => indexByName.set(check.name, index));
    const results = new Map<string, Check>();
    const pending = [...spec.checks];
    const running = new Map<string, Promise<void>>();
    const busyGroups = new Set<string>();
    const claimedReports = new Set<string>();
    const maxParallel = Math.max(1, Math.min(spec.execution.maxParallel, spec.checks.length));
    const failFast = spec.execution.failFast;
    let failedAny = false;
    let stopLaunching = false;

    const skipCheck = (check: VerifyCheckSpec, detail: string): void => {
      const skipped: Check = {
        name: check.name,
        status: 'skip',
        detail: redactText(detail, secrets),
        startedAt: new Date().toISOString(),
        durationMs: 0,
      };
      results.set(check.name, skipped);
      say('SKIP ' + check.name + ' — ' + skipped.detail);
      emitCheckEnd(skipped);
    };

    const markBlocked = (): void => {
      let changed = true;
      while (changed) {
        changed = false;
        for (let index = 0; index < pending.length; ) {
          const check = pending[index];
          const needs = check.needs ?? [];
          const blocked = needs.filter((need) => {
            const result = results.get(need);
            return result !== undefined && (result.status === 'fail' || result.status === 'skip');
          });
          if (blocked.length === 0) {
            index++;
            continue;
          }
          pending.splice(index, 1);
          skipCheck(check, '依赖未通过: ' + blocked.join(', '));
          changed = true;
        }
      }
    };

    const runOne = async (check: VerifyCheckSpec): Promise<Check> => {
      const index = indexByName.get(check.name) ?? 0;
      const timeoutSeconds = check.timeoutSeconds ?? 300;
      const logRelative = '.task/evidence/' + runId + '/checks/' + pad2(index + 1) + '-' + safeSlug(check.name) + '.log';
      const logPath = join(root, logRelative);
      mkdirSync(join(logPath, '..'), { recursive: true });
      const checkStartedMs = Date.now();
      const runLabel = verbose ? check.run : clipChars(check.run.replace(/\s+/g, ' ').trim(), 80);
      say('▶ ' + check.name + ': ' + runLabel);
      emit({ type: 'check_start', name: check.name, run: check.run, startedAt: new Date(checkStartedMs).toISOString() });
      let localChild: ChildProcess | null = null;
      const execution = await executeCheck({
        root,
        command: check.run,
        timeoutSeconds,
        env: checkEnv(),
        logPath,
        secrets,
        verbose,
        graceMs,
        signal: abortController.signal,
        onActiveChild: (child) => {
          if (child) {
            activeChildren.add(child);
            localChild = child;
          } else if (localChild) {
            activeChildren.delete(localChild);
            localChild = null;
          }
        },
        echo,
      });
      if (logArtifacts) artifacts.push(artifactFor(root, logPath, limits.streamThreshold));
      const interruptedNow = execution.interrupted || abortController.signal.aborted;
      let status: CheckStatus = 'fail';
      let detail: string;
      let failurePrefix = '';
      if (interruptedNow) {
        const signal = execution.interrupted ?? interruptedSignal ?? 'SIGTERM';
        failurePrefix = '被 ' + signal + ' 中断: ';
        detail = execution.interrupted ? buildFailureDetail('被 ' + signal + ' 中断: ', execution, logRelative) : '被 ' + signal + ' 中断';
      } else {
        const ok = execution.code === 0 && !execution.timedOut;
        status = ok ? 'pass' : 'fail';
        if (ok) {
          detail = execution.durationMs + 'ms';
        } else if (execution.timedOut) {
          failurePrefix = '超时 ' + timeoutSeconds + 's: ';
          const steps = execution.termination.map((line) => line.replace(/^\[pfk] /, '').replace(/^[^；]*；/, ''));
          const termNote = steps.length ? '；终止过程: ' + steps.join(' → ') : '';
          detail = buildFailureDetail('超时 ' + timeoutSeconds + 's: ', execution, logRelative) + termNote;
        } else {
          failurePrefix = 'exit ' + execution.code + ': ';
          detail = buildFailureDetail('exit ' + execution.code + ': ', execution, logRelative);
        }
      }
      let stages: Stage[] = [];
      if (!interruptedNow && spec.stageReports.length > 0) {
        const read = readReportStages(spec.stageReports, { root, sinceMs: checkStartedMs, claimed: claimedReports });
        for (const claimed of read.claimed) claimedReports.add(claimed);
        stages = read.stages;
      }
      const checkResult: Check = {
        name: check.name,
        status,
        detail: redactText(detail, secrets),
        startedAt: execution.startedAt,
        durationMs: execution.durationMs,
        exitCode: execution.code,
        signal: execution.signal,
        log: logRelative,
        ...(stages.length > 0 ? { stages } : {}),
        ...(execution.truncated ? { truncated: true, omittedBytes: execution.omittedBytes } : {}),
      };
      if (verbose) {
        say((status === 'pass' ? 'PASS ' : 'FAIL ') + check.name + ' — ' + checkResult.detail);
        if (stages.length > 0) say('  ' + stageSummaryLine(stages));
        if (execution.truncated) say('  输出超过保留上限：省略中间 ' + execution.omittedBytes + ' 字节，完整日志见 ' + logRelative);
        if (status === 'fail') say('  log: ' + logRelative);
      } else {
        if (status === 'fail') {
          const summary = redactText(failureSummary(execution.tailText), secrets);
          say('FAIL ' + check.name + ' — ' + failurePrefix + summary + ' [log: ' + logRelative + ']');
        }
        if (stages.length > 0) say('  ' + stageSummaryLine(stages));
      }
      return checkResult;
    };

    let failedNames: string[] = [];
    if (cacheHitChecks && cacheHitArtifacts) {
      checks.push(...cacheHitChecks);
      artifacts.push(...cacheHitArtifacts);
      for (const check of cacheHitChecks) emitCheckEnd(check);
    } else {
      for (;;) {
        markBlocked();
        if (!abortController.signal.aborted && !stopLaunching) {
          let cursor = 0;
          while (cursor < pending.length && running.size < maxParallel) {
            const check = pending[cursor];
            const ready = (check.needs ?? []).every((need) => results.get(need)?.status === 'pass');
            if (!ready || (check.group && busyGroups.has(check.group))) {
              cursor++;
              continue;
            }
            pending.splice(cursor, 1);
            if (check.group) busyGroups.add(check.group);
            const task = runOne(check)
              .then((result) => {
                results.set(check.name, result);
                if (check.group) busyGroups.delete(check.group);
                emitCheckEnd(result);
                if (result.status !== 'pass') {
                  failedAny = true;
                  if (failFast) stopLaunching = true;
                }
              })
              .finally(() => {
                running.delete(check.name);
              });
            running.set(check.name, task);
          }
        }
        if (running.size === 0) {
          markBlocked();
          if (pending.length > 0) {
            if (abortController.signal.aborted || stopLaunching) {
              pending.length = 0;
            } else {
              for (const check of pending) skipCheck(check, '依赖未运行');
              pending.length = 0;
            }
          }
          break;
        }
        await Promise.race(running.values());
      }
      const orderedChecks = spec.checks.map((check) => results.get(check.name)).filter((check): check is Check => Boolean(check));
      checks.push(...orderedChecks);
      failedNames = orderedChecks.filter((check) => check.status === 'fail').map((check) => check.name);
    }

    if (abortController.signal.aborted) {
      errorMessage = '被 ' + (interruptedSignal ?? 'SIGTERM') + ' 中断';
      exitCode = signalExitCode(interruptedSignal ?? 'SIGTERM');
      throw new Error(errorMessage);
    }
    if (failedAny || failedNames.length > 0) {
      errorMessage = '检查失败: ' + failedNames.join(', ');
      exitCode = 1;
    } else {
      exitCode = 0;
    }

    const collected = collectDeclaredArtifacts(root, spec.artifacts, artifacts, evidenceDir, limits);
    if (spec.artifacts.length) {
      const artifactsStarted = Date.now();
      const ok = collected.missing.length === 0;
      const artifactCheck: Check = {
        name: ARTIFACT_CHECK_NAME,
        status: ok ? 'pass' : 'fail',
        detail: ok ? spec.artifacts.length + ' 项声明，' + collected.added + ' 个文件' : '缺少: ' + collected.missing.join(', '),
        startedAt: new Date(artifactsStarted).toISOString(),
        durationMs: Date.now() - artifactsStarted,
      };
      checks.push(artifactCheck);
      if (verbose) say((ok ? 'PASS ' : 'FAIL ') + artifactCheck.name + ' — ' + artifactCheck.detail);
      else if (!ok) say('FAIL ' + artifactCheck.name + ' — ' + oneLineDetail(artifactCheck.detail));
      emitCheckEnd(artifactCheck);
      if (!ok) {
        if (!errorMessage) errorMessage = '缺少声明的 artifact: ' + collected.missing.join(', ');
        exitCode = 1;
      }
    }
    if (exitCode !== 0) throw new Error(errorMessage);

    if (spec.cleanup) await runCleanup();

    const cleanStarted = Date.now();
    const afterStatus = await execResult('git', ['status', '--porcelain'], { cwd: root });
    const clean = workspaceStatusText(afterStatus);
    const cleanCheck: Check = {
      name: CLEAN_CHECK_NAME,
      status: clean.ok ? 'pass' : 'fail',
      detail: clean.detail,
      startedAt: new Date(cleanStarted).toISOString(),
      durationMs: Date.now() - cleanStarted,
    };
    checks.push(cleanCheck);
    if (verbose) say((clean.ok ? 'PASS ' : 'FAIL ') + cleanCheck.name + ' — ' + cleanCheck.detail);
    else if (!clean.ok) say('FAIL ' + cleanCheck.name + ' — ' + oneLineDetail(cleanCheck.detail));
    emitCheckEnd(cleanCheck);
    if (!clean.ok) {
      errorMessage = '运行后工作区不干净: ' + clean.detail;
      exitCode = 1;
      throw new Error(errorMessage);
    }
    if (cacheHit && !options.allowCached) {
      errorMessage = 'cached 结果默认不作为最终通过；确需接受时显式传 --allow-cached';
      exitCode = 2;
      throw new Error(errorMessage);
    }
    exitCode = 0;
  } catch (error) {
    if (!errorMessage) errorMessage = error instanceof Error ? error.message : String(error);
    if (exitCode !== 2 && exitCode < 128) exitCode = 1;
    say('✘ ' + redactText(verbose ? errorMessage : oneLineDetail(errorMessage, 400), secrets));
  } finally {
    if (doctorPassed && spec.cleanup && !cleanupDone) {
      try {
        await runCleanup();
      } catch (error) {
        const warning = 'cleanup 执行失败: ' + (error instanceof Error ? error.message : String(error));
        say('! ' + redactText(warning, secrets));
        if (!options.json && !options.ndjson) console.error('! ' + redactText(warning, secrets));
      }
    }
    process.removeListener('SIGINT', onSigint);
    process.removeListener('SIGTERM', onSigterm);
    const ended = new Date();
    const verdict: Verdict = exitCode === 0 ? 'pass' : exitCode === 2 ? 'inconclusive' : 'fail';
    const manifestPath = join(evidenceDir, 'manifest.json');
    const manifestRelative = posix(relative(root, manifestPath));
    const summaryPath = join(evidenceDir, 'summary.md');
    const summaryRelative = posix(relative(root, summaryPath));
    manifest = {
      schema_version: 2,
      run_id: runId,
      git_sha: gitSha,
      source_tree_sha: sourceSha,
      config_sha256: configSha,
      cached: cacheHit,
      ...(cacheInfo ? { cache: cacheInfo } : {}),
      doctor_check_count: doctorCheckCount,
      branch,
      worktreeClean,
      feature: featureName,
      command: commandText,
      finish_condition_sha256: sha256(spec.finishCondition),
      finish_condition_ref: 'verify.config.json#features.' + featureName + '.finishCondition',
      note: options.note ?? null,
      started_at: started.toISOString(),
      ended_at: ended.toISOString(),
      durationMs: ended.getTime() - started.getTime(),
      exit_code: exitCode,
      verdict,
      checks: checks.map(toManifestCheck),
      artifacts,
      artifact_policy: {
        max_files_per_directory: limits.maxFiles,
        max_bytes_per_directory: limits.maxBytes,
        stream_hash_threshold_bytes: limits.streamThreshold,
        log_artifacts: logArtifacts,
      },
      summary: summaryRelative,
    };
    if (errorMessage) manifest.error = redactText(excerpt(errorMessage, 2000), secrets);
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    writeSummary(manifest, checks, spec.finishCondition, summaryPath);
    if (options.cache && !cacheHit && verdict === 'pass' && cacheInfo && cacheInfo.key && cacheInfo.components) {
      try {
        writeCacheEntry(root, {
          schema_version: 1,
          key: cacheInfo.key,
          feature: featureName,
          created_at: new Date().toISOString(),
          source_manifest: manifestRelative,
          source_run_id: runId,
          source_git_sha: gitSha,
          config_sha256: configSha,
          source_tree_sha: sourceSha,
          components: cacheInfo.components,
        });
      } catch (error) {
        const warning = '缓存写入失败: ' + (error instanceof Error ? error.message : String(error));
        if (!options.json && !options.ndjson) console.error('! ' + warning);
      }
    }
    try {
      const decisionsFile = join(tasksDir, 'decisions.tsv');
      if (!existsSync(decisionsFile)) writeFileSync(decisionsFile, 'run_id\tfeature\tgit_sha\tverdict\tmanifest\tnote\n', 'utf8');
      const note = (options.note || errorMessage || (verdict === 'pass' ? 'auto run pass' : 'auto run ' + verdict)).replace(/[\t\r\n]+/g, ' ').slice(0, 300);
      writeFileSync(decisionsFile, [runId, featureName, gitSha, verdict, manifestRelative, note].join('\t') + '\n', { encoding: 'utf8', flag: 'a' });
    } catch (error) {
      console.error('决策日志写入失败：' + (error instanceof Error ? error.message : String(error)));
    }
    try {
      mkdirSync(join(tasksDir, 'verify'), { recursive: true });
      writeFileSync(join(tasksDir, 'verify', 'latest.json'), JSON.stringify({
        run_id: runId,
        feature: featureName,
        git_sha: gitSha,
        source_tree_sha: sourceSha,
        config_sha256: configSha,
        cached: cacheHit,
        manifest: manifestRelative,
        summary: summaryRelative,
        verdict,
        exit_code: exitCode,
        at: new Date().toISOString(),
      }, null, 2) + '\n', 'utf8');
    } catch (error) {
      console.error('latest.json 写入失败：' + (error instanceof Error ? error.message : String(error)));
    }
    say('');
    say('manifest: ' + manifestRelative);
    say('verdict: ' + verdict + ' (exit ' + exitCode + ')');
    const featureChecks = checks.slice(doctorCheckCount);
    if (featureChecks.length > 0) {
      const passed = featureChecks.filter((check) => check.status === 'pass').length;
      const failed = featureChecks.filter((check) => check.status === 'fail').length;
      const skipped = featureChecks.filter((check) => check.status === 'skip').length;
      say('checks: ' + passed + '/' + featureChecks.length + ' 通过 · ' + failed + ' 失败 · ' + skipped + ' 跳过; artifacts: ' + artifacts.length);
    }
    emit({
      type: 'run_end',
      run_id: runId,
      feature: featureName,
      git_sha: gitSha,
      source_tree_sha: sourceSha,
      config_sha256: configSha,
      cached: cacheHit,
      verdict,
      exit_code: exitCode,
      manifest: manifestRelative,
      checks: {
        pass: checks.filter((check) => check.status === 'pass').length,
        fail: checks.filter((check) => check.status === 'fail').length,
        skip: checks.filter((check) => check.status === 'skip').length,
      },
      artifacts: artifacts.length,
    });
  }

  if (!silent && !verbose) digest.flush();
  return { exitCode, manifest, errors };
}
