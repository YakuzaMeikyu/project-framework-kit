import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isSea } from 'node:sea';
import { sha256 } from '../hash.js';
import { formatFindings, lintRepository } from '../lint/no-comments.js';
import { excerpt, pad2, safeSlug, stamp } from '../output.js';
import { loadVerifyConfig, resolveFeature, type VerifyConfig, type VerifyFeature } from './config.js';

export type CheckStatus = 'pass' | 'fail';
export type Verdict = 'pass' | 'fail' | 'inconclusive';

export interface Check {
  name: string;
  status: CheckStatus;
  detail: string;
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

export async function runDoctor(root: string): Promise<DoctorOutcome> {
  const resolvedRoot = resolve(root);
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, passDetail: string, failDetail: string): void => {
    checks.push({ name, status: ok ? 'pass' : 'fail', detail: ok ? passDetail : failDetail });
  };

  add('node >= 20.12', nodeSupportsRuntime(), process.version + (isSea() ? ' (standalone binary)' : ''), '需要 Node.js >= 20.12，当前 ' + process.version);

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
    const dirty = status.code === 0 ? status.stdout.trim() : '';
    add('工作区干净（manifest 的 git_sha 绑定代码）', status.code === 0 && dirty === '', 'clean', status.code === 0 ? excerpt(dirty) : excerpt(status.stderr || status.stdout));
  } else {
    add('工作区干净（manifest 的 git_sha 绑定代码）', false, '', '不是 git 工作树顶层，无法确认工作区状态');
  }

  return { root: resolvedRoot, checks, config, configError, gitSha };
}

interface CheckExecution {
  code: number;
  timedOut: boolean;
  output: string;
  durationMs: number;
}

function executeCheck(root: string, command: string, timeoutSeconds: number, env: NodeJS.ProcessEnv): Promise<CheckExecution> {
  return new Promise((resolvePromise) => {
    const started = Date.now();
    const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
    const shellArgs = process.platform === 'win32' ? ['/d', '/s', '/c', command] : ['-c', command];
    const child = spawn(shell, shellArgs, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });
    const limit = 4 * 1024 * 1024;
    let output = '';
    let bytes = 0;
    let timedOut = false;
    let settled = false;
    const finish = (result: CheckExecution): void => {
      if (settled) return;
      settled = true;
      resolvePromise(result);
    };
    const append = (chunk: Buffer): void => {
      if (bytes >= limit) return;
      const text = chunk.toString('utf8');
      const remaining = limit - bytes;
      const clipped = Buffer.byteLength(text, 'utf8') > remaining ? text.slice(0, Math.max(0, remaining)) : text;
      output += clipped;
      bytes += Buffer.byteLength(clipped, 'utf8');
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (process.platform !== 'win32' && typeof child.pid === 'number') process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          void 0;
        }
      }
    }, timeoutSeconds * 1000);
    child.on('error', (error) => {
      clearTimeout(timer);
      finish({ code: 127, timedOut: false, output: output + '\n' + error.message, durationMs: Date.now() - started });
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const exitCode = typeof code === 'number' ? code : (signal ? 128 : 1);
      finish({ code: timedOut ? 124 : exitCode, timedOut, output, durationMs: Date.now() - started });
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
  let exitCode = 1;
  let errorMessage = '';
  let gitSha = 'unknown';
  let manifest: Manifest | null = null;

  const say = (line: string): void => {
    if (!options.json) console.log(line);
  };

  const recordLog = (relativeName: string, content: string): void => {
    const file = join(evidenceDir, relativeName);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, content, 'utf8');
    artifacts.push(artifactFor(root, file));
  };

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

    for (let index = 0; index < spec.checks.length; index++) {
      const checkSpec = spec.checks[index];
      const timeoutSeconds = checkSpec.timeoutSeconds ?? 300;
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        ...(spec.env ?? {}),
        PFK_VERIFY_RUN_ID: runId,
        PFK_VERIFY_FEATURE: featureName,
        PFK_VERIFY_ROOT: root,
        PFK_VERIFY_EVIDENCE_DIR: evidenceDir,
      };
      const execution = await executeCheck(root, checkSpec.run, timeoutSeconds, env);
      const rawOutput = redactText(execution.output, secrets);
      const logName = 'checks/' + pad2(index + 1) + '-' + safeSlug(checkSpec.name) + '.log';
      recordLog(logName, '$ ' + redactText(checkSpec.run, secrets) + '\n\n' + rawOutput + '\n\nexit: ' + execution.code + ' in ' + execution.durationMs + 'ms\n');
      const ok = execution.code === 0 && !execution.timedOut;
      const detail = ok
        ? execution.durationMs + 'ms'
        : redactText(execution.timedOut ? '超时 ' + timeoutSeconds + 's: ' + excerpt(rawOutput, 800) : 'exit ' + execution.code + ': ' + excerpt(rawOutput || '(无输出)', 800), secrets);
      const check: Check = { name: checkSpec.name, status: ok ? 'pass' : 'fail', detail };
      checks.push(check);
      say((ok ? 'PASS ' : 'FAIL ') + check.name + ' — ' + check.detail);
      if (!ok) {
        errorMessage = '检查失败: ' + check.name;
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
    exitCode = 0;
  } catch (error) {
    if (!errorMessage) errorMessage = error instanceof Error ? error.message : String(error);
    if (exitCode !== 2) exitCode = 1;
    say('✘ ' + redactText(errorMessage, secrets));
  } finally {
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
