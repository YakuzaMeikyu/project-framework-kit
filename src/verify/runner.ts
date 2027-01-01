import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { sha256 } from '../hash.js';
import { formatFindings, lintRepository } from '../lint/no-comments.js';
import { excerpt, pad2, safeSlug, stamp } from '../output.js';
import { loadVerifyConfig, resolveFeature, type VerifyConfig, type VerifyFeature } from './config.js';

export type CheckStatus = 'pass' | 'fail';
export type Verdict = 'pass' | 'fail' | 'inconclusive';
export type InterruptSignal = 'SIGINT' | 'SIGTERM';

export interface Check {
  name: string;
  status: CheckStatus;
  detail: string;
  log?: string;
  truncated?: boolean;
  omittedBytes?: number;
}

export interface Artifact {
  path: string;
  sha256: string;
  bytes: number;
}

export interface Manifest {
  schema_version: number;
  run_id: string;
  git_sha: string;
  feature: string;
  command: string;
  finish_condition: string;
  started_at: string;
  ended_at: string;
  exit_code: number;
  verdict: Verdict;
  checks: Check[];
  artifacts: Artifact[];
  error?: string;
}

export interface DoctorOutcome {
  root: string;
  checks: Check[];
  config: VerifyConfig | null;
  configError: string | null;
  gitSha: string;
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

function workspaceStatusText(status: ExecResult): { ok: boolean; detail: string } {
  const dirty = status.code === 0 ? status.stdout.trim() : '';
  if (status.code === 0 && dirty === '') return { ok: true, detail: 'clean' };
  return { ok: false, detail: status.code === 0 ? '未忽略的改动:\n' + excerpt(dirty, 600) : excerpt(status.stderr || status.stdout || 'git status 失败', 600) };
}

export async function runDoctor(root: string): Promise<DoctorOutcome> {
  const resolvedRoot = resolve(root);
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, passDetail: string, failDetail: string): void => {
    checks.push({ name, status: ok ? 'pass' : 'fail', detail: ok ? passDetail : failDetail });
  };

  add('node >= 20.12', nodeSupportsRuntime(), process.version, '需要 Node.js >= 20.12，当前 ' + process.version);

  const gitVersion = await execResult('git', ['--version']);
  add('git 可用', gitVersion.code === 0, gitVersion.stdout.trim(), excerpt(gitVersion.stderr || gitVersion.stdout || 'git 无法执行'));

  const topLevel = await execResult('git', ['rev-parse', '--show-toplevel'], { cwd: resolvedRoot });
  const topText = topLevel.code === 0 ? topLevel.stdout.trim() : '';
  const topOk = topLevel.code === 0 && topText !== '' && samePath(topText, resolvedRoot);
  add(
    'git 工作树根目录',
    topOk,
    posix(topText),
    topLevel.code === 0 ? 'verify 需要在 git 仓库顶层运行；当前根目录: ' + resolvedRoot + '，git 顶层: ' + topText : excerpt(topLevel.stderr || topLevel.stdout || '无法读取 git 顶层'),
  );

  let gitSha = 'unknown';
  if (topOk) {
    const rev = await execResult('git', ['rev-parse', 'HEAD'], { cwd: resolvedRoot });
    if (rev.code === 0) gitSha = rev.stdout.trim();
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

  const lint = lintRepository(resolvedRoot);
  add('no-comment lint', lint.findings.length === 0, lint.scanned + ' 个文件无注释', lint.findings.length + ' 处注释:\n' + formatFindings(lint.findings.slice(0, 20)));

  if (topOk) {
    const status = await execResult('git', ['status', '--porcelain'], { cwd: resolvedRoot });
    const workspace = workspaceStatusText(status);
    add('工作区干净（manifest 的 git_sha 绑定代码）', workspace.ok, 'clean', workspace.detail);
  } else {
    add('工作区干净（manifest 的 git_sha 绑定代码）', false, '', '不是 git 工作树顶层，无法确认工作区状态');
  }

  return { root: resolvedRoot, checks, config, configError, gitSha };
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
  timedOut: boolean;
  interrupted: InterruptSignal | null;
  durationMs: number;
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
        timedOut,
        interrupted,
        durationMs: elapsed,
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
      finish(exitCode);
    });
  });
}

function artifactFor(root: string, fullPath: string): Artifact {
  const data = readFileSync(fullPath);
  return { path: posix(relative(root, fullPath)), sha256: sha256(data), bytes: data.length };
}

function walkArtifactFiles(dir: string, out: string[]): void {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkArtifactFiles(full, out);
    else if (entry.isFile()) out.push(full);
  }
}

function collectDeclaredArtifacts(root: string, declared: string[], recorded: Artifact[]): { missing: string[]; added: number } {
  const seen = new Set(recorded.map((artifact) => artifact.path));
  const missing: string[] = [];
  let added = 0;
  for (const declaredPath of declared) {
    const full = resolve(root, declaredPath);
    const rel = relative(root, full);
    if (rel === '' || rel.startsWith('..' + sep) || isAbsolute(rel) || !existsSync(full)) {
      missing.push(declaredPath);
      continue;
    }
    const stat = statSync(full);
    const files: string[] = [];
    if (stat.isDirectory()) walkArtifactFiles(full, files);
    else if (stat.isFile()) files.push(full);
    for (const file of files) {
      const path = posix(relative(root, file));
      if (seen.has(path)) continue;
      seen.add(path);
      recorded.push(artifactFor(root, file));
      added++;
    }
  }
  return { missing, added };
}

export interface RunOptions {
  root: string;
  feature?: string;
  note?: string;
  json?: boolean;
  verbose?: boolean;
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
  try {
    const loaded = loadVerifyConfig(root);
    const resolved = resolveFeature(loaded.config, options.feature);
    featureName = resolved.feature;
    spec = resolved.spec;
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
    return { exitCode: 2, manifest: null, errors };
  }
  const started = new Date();
  const tasksDir = join(root, '.task');
  const evidenceRoot = join(tasksDir, 'evidence');
  let runId = stamp(started) + '-' + featureName;
  let suffix = 2;
  while (existsSync(join(evidenceRoot, runId))) runId = stamp(started) + '-' + featureName + '-' + suffix++;
  const evidenceDir = join(evidenceRoot, runId);
  mkdirSync(evidenceDir, { recursive: true });

  const checks: Check[] = [];
  const artifacts: Artifact[] = [];
  const secrets = spec.redact ?? [];
  const verbose = Boolean(options.verbose) && !options.json;
  const graceMs = killGraceMs();
  let exitCode = 1;
  let errorMessage = '';
  let gitSha = 'unknown';
  let manifest: Manifest | null = null;
  let doctorPassed = false;
  let cleanupDone = false;
  let interruptedSignal: InterruptSignal | null = null;
  let activeChild: ChildProcess | null = null;
  const abortController = new AbortController();

  const say = (line: string): void => {
    if (!options.json) console.log(line);
  };

  const recordLog = (relativeName: string, content: string): void => {
    const file = join(evidenceDir, relativeName);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, content, 'utf8');
    artifacts.push(artifactFor(root, file));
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
    artifacts.push(artifactFor(root, logPath));
    if (execution.code !== 0) {
      const warning = 'cleanup 退出码 ' + execution.code + (execution.timedOut ? '（超时）' : '') + '，日志见 cleanup.log';
      say('! ' + redactText(warning, secrets));
      if (!options.json) console.error('! ' + redactText(warning, secrets));
    }
  };

  const onProcessSignal = (signal: InterruptSignal): void => {
    if (interruptedSignal) {
      killProcessTree(activeChild, 'SIGKILL');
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

  try {
    const doctor = await runDoctor(root);
    gitSha = doctor.gitSha;
    checks.push(...doctor.checks);
    for (const check of doctor.checks) say((check.status === 'pass' ? 'PASS ' : 'FAIL ') + check.name + ' — ' + check.detail);
    recordLog('doctor.json', JSON.stringify(doctor.checks, null, 2) + '\n');
    if (doctor.checks.some((check) => check.status === 'fail')) {
      errorMessage = 'doctor 未通过，未执行 feature 检查';
      exitCode = 2;
      throw new Error(errorMessage);
    }
    doctorPassed = true;
    if (abortController.signal.aborted) throw new Error(errorMessage);

    for (let index = 0; index < spec.checks.length; index++) {
      if (abortController.signal.aborted) {
        errorMessage = '被 ' + (interruptedSignal ?? 'SIGTERM') + ' 中断';
        exitCode = signalExitCode(interruptedSignal ?? 'SIGTERM');
        throw new Error(errorMessage);
      }
      const checkSpec = spec.checks[index];
      const timeoutSeconds = checkSpec.timeoutSeconds ?? 300;
      const logRelative = '.task/evidence/' + runId + '/checks/' + pad2(index + 1) + '-' + safeSlug(checkSpec.name) + '.log';
      const logPath = join(root, logRelative);
      mkdirSync(join(logPath, '..'), { recursive: true });
      const execution = await executeCheck({
        root,
        command: checkSpec.run,
        timeoutSeconds,
        env: checkEnv(),
        logPath,
        secrets,
        verbose,
        graceMs,
        signal: abortController.signal,
        onActiveChild: (child) => {
          activeChild = child;
        },
        echo,
      });
      artifacts.push(artifactFor(root, logPath));
      if (execution.interrupted || abortController.signal.aborted) {
        const signal = execution.interrupted ?? interruptedSignal ?? 'SIGTERM';
        const detail = execution.interrupted ? buildFailureDetail('被 ' + signal + ' 中断: ', execution, logRelative) : '被 ' + signal + ' 中断';
        checks.push({ name: checkSpec.name, status: 'fail', detail: redactText(detail, secrets), log: logRelative, ...(execution.truncated ? { truncated: true, omittedBytes: execution.omittedBytes } : {}) });
        say('FAIL ' + checkSpec.name + ' — ' + redactText(detail, secrets));
        errorMessage = '被 ' + signal + ' 中断';
        exitCode = signalExitCode(signal);
        throw new Error(errorMessage);
      }
      const ok = execution.code === 0 && !execution.timedOut;
      let detail: string;
      if (ok) {
        detail = execution.durationMs + 'ms';
      } else if (execution.timedOut) {
        const steps = execution.termination.map((line) => line.replace(/^\[pfk] /, '').replace(/^[^；]*；/, ''));
        const termNote = steps.length ? '；终止过程: ' + steps.join(' → ') : '';
        const prefix = '超时 ' + timeoutSeconds + 's: ';
        detail = buildFailureDetail(prefix, execution, logRelative) + termNote;
      } else {
        detail = buildFailureDetail('exit ' + execution.code + ': ', execution, logRelative);
      }
      detail = redactText(detail, secrets);
      const check: Check = {
        name: checkSpec.name,
        status: ok ? 'pass' : 'fail',
        detail,
        log: logRelative,
        ...(execution.truncated ? { truncated: true, omittedBytes: execution.omittedBytes } : {}),
      };
      checks.push(check);
      say((ok ? 'PASS ' : 'FAIL ') + checkSpec.name + ' — ' + check.detail);
      if (execution.truncated) say('  输出超过保留上限：省略中间 ' + execution.omittedBytes + ' 字节，完整日志见 ' + logRelative);
      if (!ok) {
        say('  log: ' + logRelative);
        errorMessage = '检查失败: ' + checkSpec.name;
        exitCode = 1;
        throw new Error(errorMessage);
      }
    }

    const collected = collectDeclaredArtifacts(root, spec.artifacts, artifacts);
    if (spec.artifacts.length) {
      const ok = collected.missing.length === 0;
      checks.push({
        name: 'artifacts: 声明的证据文件存在',
        status: ok ? 'pass' : 'fail',
        detail: ok ? spec.artifacts.length + ' 项声明，' + collected.added + ' 个文件' : '缺少: ' + collected.missing.join(', '),
      });
      say((ok ? 'PASS ' : 'FAIL ') + 'artifacts: 声明的证据文件存在 — ' + checks[checks.length - 1].detail);
      if (!ok) {
        errorMessage = '缺少声明的 artifact: ' + collected.missing.join(', ');
        exitCode = 1;
        throw new Error(errorMessage);
      }
    }

    if (spec.cleanup) await runCleanup();

    const afterStatus = await execResult('git', ['status', '--porcelain'], { cwd: root });
    const clean = workspaceStatusText(afterStatus);
    const cleanCheck: Check = { name: '工作区干净（运行后）', status: clean.ok ? 'pass' : 'fail', detail: clean.detail };
    checks.push(cleanCheck);
    say((clean.ok ? 'PASS ' : 'FAIL ') + cleanCheck.name + ' — ' + cleanCheck.detail);
    if (!clean.ok) {
      errorMessage = '运行后工作区不干净: ' + clean.detail;
      exitCode = 1;
      throw new Error(errorMessage);
    }
    exitCode = 0;
  } catch (error) {
    if (!errorMessage) errorMessage = error instanceof Error ? error.message : String(error);
    if (exitCode !== 2 && exitCode < 128) exitCode = 1;
    say('✘ ' + redactText(errorMessage, secrets));
  } finally {
    if (doctorPassed && spec.cleanup && !cleanupDone) {
      try {
        await runCleanup();
      } catch (error) {
        const warning = 'cleanup 执行失败: ' + (error instanceof Error ? error.message : String(error));
        say('! ' + redactText(warning, secrets));
        if (!options.json) console.error('! ' + redactText(warning, secrets));
      }
    }
    process.removeListener('SIGINT', onSigint);
    process.removeListener('SIGTERM', onSigterm);
    const ended = new Date();
    const verdict: Verdict = exitCode === 0 ? 'pass' : exitCode === 2 ? 'inconclusive' : 'fail';
    const manifestPath = join(evidenceDir, 'manifest.json');
    const manifestRelative = posix(relative(root, manifestPath));
    manifest = {
      schema_version: 1,
      run_id: runId,
      git_sha: gitSha,
      feature: featureName,
      command: 'pfk verify run --feature ' + featureName,
      finish_condition: spec.finishCondition,
      started_at: started.toISOString(),
      ended_at: ended.toISOString(),
      exit_code: exitCode,
      verdict,
      checks,
      artifacts,
    };
    if (errorMessage) manifest.error = redactText(excerpt(errorMessage, 2000), secrets);
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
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
      writeFileSync(join(tasksDir, 'verify', 'latest.json'), JSON.stringify({ run_id: runId, feature: featureName, git_sha: gitSha, manifest: manifestRelative, verdict, exit_code: exitCode }, null, 2) + '\n', 'utf8');
    } catch (error) {
      console.error('latest.json 写入失败：' + (error instanceof Error ? error.message : String(error)));
    }
    say('');
    say('manifest: ' + manifestRelative);
    say('verdict: ' + verdict + ' (exit ' + exitCode + ')');
    say('checks: ' + checks.filter((check) => check.status === 'pass').length + ' pass / ' + checks.filter((check) => check.status === 'fail').length + ' fail; artifacts: ' + artifacts.length);
  }

  if (manifest && options.json) console.log(JSON.stringify(manifest, null, 2));
  return { exitCode, manifest, errors };
}
