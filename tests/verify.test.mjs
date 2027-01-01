import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VerifyConfigError, parseVerifyConfig } from '../src/verify/config.ts';
import { failureSummary, runDoctor, runFeature } from '../src/verify/runner.ts';

const pfkRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function spawnPfk(args, env = {}) {
  const child = spawn(process.execPath, ['--import', 'tsx', join(pfkRoot, 'src', 'cli.ts'), ...args], {
    cwd: pfkRoot,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk.toString('utf8');
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString('utf8');
  });
  const done = new Promise((resolveExit) => {
    child.on('close', (code, signal) => resolveExit({ code, signal, stdout, stderr }));
  });
  return { child, done };
}

async function waitForPidFile(file, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(file)) {
      const text = readFileSync(file, 'utf8').trim();
      const pid = Number(text);
      if (Number.isInteger(pid) && pid > 0) return pid;
    }
    await sleep(25);
  }
  throw new Error('等待 pid 文件超时: ' + file);
}

function processAlive(pid) {
  try {
    process.kill(pid, 0);
  } catch (error) {
    return error && error.code === 'EPERM';
  }
  if (existsSync('/proc/' + pid + '/stat')) {
    try {
      const stat = readFileSync('/proc/' + pid + '/stat', 'utf8');
      const close = stat.lastIndexOf(')');
      if (close >= 0 && stat.slice(close + 2).startsWith('Z')) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

function makeRepo(t, config) {
  const root = mkdtempSync(join(tmpdir(), 'pfk-verify-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'test');
  git(root, 'config', 'user.email', 'test@example.invalid');
  git(root, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(root, '.gitignore'), '.task/\n');
  writeFileSync(join(root, 'README.md'), '# fixture\n');
  if (config !== undefined) writeFileSync(join(root, 'verify.config.json'), JSON.stringify(config, null, 2) + '\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'init');
  return root;
}

const passConfig = {
  schemaVersion: 1,
  features: {
    demo: {
      description: 'demo feature',
      finishCondition: 'echo one runs and .task/out.txt contains two',
      checks: [
        { name: 'one', run: 'echo one' },
        { name: 'two', run: 'printf two > .task/out.txt' },
      ],
      artifacts: ['.task/out.txt'],
    },
  },
};

test('doctor passes on a clean configured repository', async (t) => {
  const root = makeRepo(t, passConfig);
  const outcome = await runDoctor(root);
  assert.equal(outcome.checks.filter((check) => check.status === 'fail').length, 0);
  assert.equal(outcome.gitSha, git(root, 'rev-parse', 'HEAD'));
  assert.ok(outcome.config);
  assert.deepEqual(outcome.checks.map((check) => check.name), [
    'node >= 20.12',
    'git 可用',
    'git 工作树根目录',
    'verify.config.json 合法',
    'no-comment lint',
    '工作区干净（manifest 的 git_sha 绑定代码）',
  ]);
});

test('run writes a pass manifest, logs, artifacts, latest and decisions row', async (t) => {
  const root = makeRepo(t, passConfig);
  const head = git(root, 'rev-parse', 'HEAD');
  const outcome = await runFeature({ root, note: 'unit pass' });
  assert.equal(outcome.exitCode, 0);
  assert.equal(outcome.errors.length, 0);
  const manifest = outcome.manifest;
  assert.equal(manifest.verdict, 'pass');
  assert.equal(manifest.exit_code, 0);
  assert.equal(manifest.git_sha, head);
  assert.equal(manifest.feature, 'demo');
  assert.equal(manifest.schema_version, 2);
  assert.equal(manifest.finish_condition, undefined);
  assert.equal(manifest.finish_condition_sha256, sha256(passConfig.features.demo.finishCondition));
  assert.equal(manifest.finish_condition_ref, 'verify.config.json#features.demo.finishCondition');
  assert.equal(manifest.command, 'pfk verify run --feature demo');
  const passCheck = manifest.checks.find((check) => check.name === 'one');
  assert.deepEqual(Object.keys(passCheck).sort(), ['durationMs', 'name', 'status']);
  assert.ok(manifest.artifact_policy);
  assert.equal(manifest.checks.some((check) => check.status === 'fail'), false);
  const outArtifact = manifest.artifacts.find((artifact) => artifact.path === '.task/out.txt');
  assert.ok(outArtifact);
  assert.equal(outArtifact.sha256, sha256('two'));
  assert.equal(outArtifact.bytes, 3);
  assert.ok(manifest.artifacts.some((artifact) => artifact.path.startsWith('.task/evidence/') && artifact.path.endsWith('-one.log')));
  assert.ok(existsSync(join(root, '.task', 'evidence', manifest.run_id, 'manifest.json')));
  const latest = JSON.parse(readFileSync(join(root, '.task', 'verify', 'latest.json'), 'utf8'));
  assert.equal(latest.run_id, manifest.run_id);
  assert.equal(latest.verdict, 'pass');
  assert.equal(latest.manifest, '.task/evidence/' + manifest.run_id + '/manifest.json');
  const decisions = readFileSync(join(root, '.task', 'decisions.tsv'), 'utf8').trim().split('\n');
  assert.equal(decisions[0], 'run_id\tfeature\tgit_sha\tverdict\tmanifest\tnote');
  assert.equal(decisions.length, 2);
  const row = decisions[1].split('\t');
  assert.equal(row[0], manifest.run_id);
  assert.equal(row[1], 'demo');
  assert.equal(row[2], head);
  assert.equal(row[3], 'pass');
  assert.equal(row[5], 'unit pass');
  assert.equal(git(root, 'status', '--porcelain'), '');
  const second = await runFeature({ root });
  assert.equal(second.exitCode, 0);
  assert.notEqual(second.manifest.run_id, manifest.run_id);
  assert.equal(readFileSync(join(root, '.task', 'decisions.tsv'), 'utf8').trim().split('\n').length, 3);
});

test('run stops at the first failing check and writes a fail manifest', async (t) => {
  const root = makeRepo(t, {
    schemaVersion: 1,
    features: {
      broken: {
        finishCondition: 'first check must fail',
        checks: [
          { name: 'boom', run: 'echo bad >&2; exit 3' },
          { name: 'later', run: 'echo later > .task/later.txt' },
        ],
      },
    },
  });
  const outcome = await runFeature({ root, feature: 'broken' });
  assert.equal(outcome.exitCode, 1);
  const manifest = outcome.manifest;
  assert.equal(manifest.verdict, 'fail');
  assert.equal(manifest.exit_code, 1);
  assert.ok(manifest.error.includes('boom'));
  const boom = manifest.checks.find((check) => check.name === 'boom');
  assert.equal(boom.status, 'fail');
  assert.equal(boom.exitCode, 3);
  assert.match(boom.excerpt, /exit 3: bad/);
  assert.ok(boom.log);
  assert.ok(existsSync(join(root, boom.log)));
  assert.equal(manifest.checks.some((check) => check.name === 'later'), false);
  assert.equal(existsSync(join(root, '.task', 'later.txt')), false);
  assert.ok(manifest.artifacts.some((artifact) => artifact.path.endsWith('-boom.log')));
  const row = readFileSync(join(root, '.task', 'decisions.tsv'), 'utf8').trim().split('\n')[1].split('\t');
  assert.equal(row[3], 'fail');
});

test('dirty worktree makes doctor fail and run inconclusive without running checks', async (t) => {
  const root = makeRepo(t, {
    schemaVersion: 1,
    features: {
      demo: {
        finishCondition: 'check should not run while dirty',
        checks: [{ name: 'should-not-run', run: 'echo ran > .task/ran.txt' }],
      },
    },
  });
  writeFileSync(join(root, 'README.md'), '# changed\n');
  const outcome = await runFeature({ root, feature: 'demo' });
  assert.equal(outcome.exitCode, 2);
  assert.equal(outcome.manifest.verdict, 'inconclusive');
  assert.ok(outcome.manifest.error.includes('doctor'));
  assert.equal(outcome.manifest.checks.some((check) => check.name === 'should-not-run'), false);
  const clean = outcome.manifest.checks.find((check) => check.name.includes('工作区干净'));
  assert.equal(clean.status, 'fail');
  assert.equal(existsSync(join(root, '.task', 'ran.txt')), false);
  assert.ok(existsSync(join(root, '.task', 'evidence', outcome.manifest.run_id, 'manifest.json')));
});

test('missing declared artifacts fail the run', async (t) => {
  const root = makeRepo(t, {
    schemaVersion: 1,
    features: {
      missing: {
        finishCondition: 'declared artifact must exist',
        checks: [{ name: 'noop', run: 'echo ok' }],
        artifacts: ['.task/missing.txt'],
      },
    },
  });
  const outcome = await runFeature({ root, feature: 'missing' });
  assert.equal(outcome.exitCode, 1);
  assert.equal(outcome.manifest.verdict, 'fail');
  const artifactCheck = outcome.manifest.checks.find((check) => check.name.startsWith('artifacts:'));
  assert.equal(artifactCheck.status, 'fail');
  assert.match(artifactCheck.excerpt, /\.task\/missing\.txt/);
  assert.ok(outcome.manifest.error.includes('.task/missing.txt'));
});

test('unknown feature, invalid config and multiple features without --feature exit with inconclusive', async (t) => {
  const root = makeRepo(t, passConfig);
  const unknown = await runFeature({ root, feature: 'nope' });
  assert.equal(unknown.exitCode, 2);
  assert.equal(unknown.manifest, null);
  assert.match(unknown.errors[0], /未知 feature: nope/);
  assert.match(unknown.errors[0], /demo/);

  assert.throws(
    () => parseVerifyConfig(JSON.stringify({ schemaVersion: 1, features: { demo: { finishCondition: 'x', checks: [{ name: 'a', run: 'echo' }, { name: 'a', run: 'echo' }] } } }), 'verify.config.json'),
    (error) => error instanceof VerifyConfigError && error.issues.some((line) => line.includes('检查名称重复')),
  );
  assert.throws(
    () => parseVerifyConfig(JSON.stringify({ schemaVersion: 1, features: { demo: { checks: [{ name: 'a', run: 'echo' }] } } })),
    (error) => error instanceof VerifyConfigError && error.issues.some((line) => line.includes('finishCondition')),
  );
  assert.throws(
    () => parseVerifyConfig(JSON.stringify({ schemaVersion: 1, features: { demo: { finishCondition: 'x', checks: [{ name: 'a', run: 'echo' }], artifacts: ['../escape.txt'] } } })),
    (error) => error instanceof VerifyConfigError && error.issues.some((line) => line.includes('相对路径')),
  );
  assert.throws(
    () => parseVerifyConfig(JSON.stringify({ schemaVersion: 1, features: { Bad_Name: { finishCondition: 'x', checks: [{ name: 'a', run: 'echo' }] } } })),
    (error) => error instanceof VerifyConfigError && error.issues.some((line) => line.includes('feature 名称')),
  );

  const multiple = makeRepo(t, {
    schemaVersion: 1,
    features: {
      one: { finishCondition: 'a', checks: [{ name: 'a', run: 'true' }] },
      two: { finishCondition: 'b', checks: [{ name: 'b', run: 'true' }] },
    },
  });
  const result = await runFeature({ root: multiple });
  assert.equal(result.exitCode, 2);
  assert.match(result.errors[0], /需要 --feature/);
});

test('redact masks secrets in details, errors and check logs', async (t) => {
  const root = makeRepo(t, {
    schemaVersion: 1,
    features: {
      secret: {
        finishCondition: 'secret must never leak',
        checks: [{ name: 'leak', run: 'echo supersecret-value; echo supersecret-value >&2; exit 1' }],
        redact: ['supersecret-value'],
      },
    },
  });
  const outcome = await runFeature({ root, feature: 'secret' });
  assert.equal(outcome.exitCode, 1);
  const manifestText = JSON.stringify(outcome.manifest);
  assert.ok(!manifestText.includes('supersecret-value'));
  assert.ok(manifestText.includes('***'));
  const logArtifact = outcome.manifest.artifacts.find((artifact) => artifact.path.endsWith('-leak.log'));
  const log = readFileSync(join(root, logArtifact.path), 'utf8');
  assert.ok(!log.includes('supersecret-value'));
  assert.ok(log.includes('***'));
});

test('check timeout fails with an explicit timeout detail', async (t) => {
  const root = makeRepo(t, {
    schemaVersion: 1,
    features: {
      slow: {
        finishCondition: 'timeout must fail',
        checks: [{ name: 'sleepy', run: 'sleep 5', timeoutSeconds: 1 }],
      },
    },
  });
  const started = Date.now();
  const outcome = await runFeature({ root, feature: 'slow' });
  assert.equal(outcome.exitCode, 1);
  const check = outcome.manifest.checks.find((item) => item.name === 'sleepy');
  assert.equal(check.status, 'fail');
  assert.match(check.excerpt, /超时 1s/);
  assert.ok(Date.now() - started < 4000);
});

test('run rechecks the worktree and refuses pass when a check leaves unignored files', async (t) => {
  const root = makeRepo(t, {
    schemaVersion: 1,
    features: {
      leaky: {
        finishCondition: 'checks must not leave unignored changes',
        checks: [{ name: 'leak', run: 'printf leak > leak.txt' }],
      },
    },
  });
  const outcome = await runFeature({ root, feature: 'leaky' });
  assert.equal(outcome.exitCode, 1);
  assert.equal(outcome.manifest.verdict, 'fail');
  const clean = outcome.manifest.checks.find((check) => check.name === '工作区干净（运行后）');
  assert.ok(clean);
  assert.equal(clean.status, 'fail');
  assert.match(clean.excerpt, /leak\.txt/);
  assert.match(outcome.manifest.error, /工作区不干净/);
  rmSync(join(root, 'leak.txt'), { force: true });
});

test('failure detail uses tail and error keyword lines, truncates previews and keeps the full log', async (t) => {
  const root = makeRepo(t, {
    schemaVersion: 1,
    features: {
      noisy: {
        finishCondition: 'error keywords in the tail must be visible',
        checks: [
          {
            name: 'noisy-fail',
            run: "node -e \"for (let i = 0; i < 400; i++) console.log('noise ' + i + ' HEADMARK'); console.log('Error: tail failure marker'); console.log('last line context'); process.exitCode = 2\"",
          },
        ],
      },
    },
  });
  const outcome = await runFeature({ root, feature: 'noisy' });
  assert.equal(outcome.exitCode, 1);
  const check = outcome.manifest.checks.find((item) => item.name === 'noisy-fail');
  assert.equal(check.status, 'fail');
  assert.match(check.excerpt, /^exit 2: /);
  assert.match(check.excerpt, /Error: tail failure marker/);
  assert.match(check.excerpt, /last line context/);
  assert.ok(!check.excerpt.includes('noise 0'));
  assert.ok(check.log);
  const log = readFileSync(join(root, check.log), 'utf8');
  assert.ok(log.includes('noise 0 HEADMARK'));
  assert.ok(log.includes('Error: tail failure marker'));
  assert.match(log, /exit: 2 in \d+ms/);
});

test('oversized output keeps head and tail previews with truncation marker while the log stays complete', async (t) => {
  const root = makeRepo(t, {
    schemaVersion: 1,
    features: {
      huge: {
        finishCondition: 'head and tail retention with truncation marker',
        checks: [
          {
            name: 'huge',
            run: "node -e \"process.stdout.write('HEADMARK:'); process.stdout.write('x'.repeat(5000)); process.stdout.write(':TAILMARK-ERROR'); process.exitCode = 3\"",
            timeoutSeconds: 30,
          },
        ],
      },
    },
  });
  const previousHead = process.env.PFK_VERIFY_HEAD_BYTES;
  const previousTail = process.env.PFK_VERIFY_TAIL_BYTES;
  process.env.PFK_VERIFY_HEAD_BYTES = '128';
  process.env.PFK_VERIFY_TAIL_BYTES = '64';
  try {
    const outcome = await runFeature({ root, feature: 'huge' });
    assert.equal(outcome.exitCode, 1);
    const check = outcome.manifest.checks.find((item) => item.name === 'huge');
    assert.equal(check.status, 'fail');
    assert.equal(check.truncated, undefined);
    assert.ok(check.log);
    assert.match(check.excerpt, /TAILMARK-ERROR/);
    assert.match(check.excerpt, /输出已截断/);
    assert.ok(!check.excerpt.includes('HEADMARK'));
    const log = readFileSync(join(root, check.log), 'utf8');
    assert.ok(log.includes('HEADMARK:'));
    assert.ok(log.includes('x'.repeat(5000)));
    assert.ok(log.includes(':TAILMARK-ERROR'));
  } finally {
    if (previousHead === undefined) delete process.env.PFK_VERIFY_HEAD_BYTES;
    else process.env.PFK_VERIFY_HEAD_BYTES = previousHead;
    if (previousTail === undefined) delete process.env.PFK_VERIFY_TAIL_BYTES;
    else process.env.PFK_VERIFY_TAIL_BYTES = previousTail;
  }
});

test('timeout escalates from SIGTERM to SIGKILL after the grace period and records the termination log', { skip: process.platform === 'win32' }, async (t) => {
  const root = makeRepo(t, {
    schemaVersion: 1,
    features: {
      stubborn: {
        finishCondition: 'timeout must kill the whole process tree',
        checks: [{ name: 'stubborn', run: "trap '' TERM; sleep 30 & echo $! > .task/child.pid; wait", timeoutSeconds: 1 }],
      },
    },
  });
  const previousGrace = process.env.PFK_VERIFY_KILL_GRACE_MS;
  process.env.PFK_VERIFY_KILL_GRACE_MS = '300';
  try {
    const started = Date.now();
    const outcome = await runFeature({ root, feature: 'stubborn' });
    const elapsed = Date.now() - started;
    assert.equal(outcome.exitCode, 1);
    const check = outcome.manifest.checks.find((item) => item.name === 'stubborn');
    assert.equal(check.status, 'fail');
    assert.match(check.excerpt, /超时 1s/);
    assert.match(check.excerpt, /SIGTERM/);
    assert.match(check.excerpt, /SIGKILL/);
    assert.ok(elapsed >= 1100 && elapsed < 6000);
    const log = readFileSync(join(root, check.log), 'utf8');
    assert.match(log, /宽限期 300ms 内未退出/);
    assert.match(log, /SIGKILL/);
    const pid = Number(readFileSync(join(root, '.task', 'child.pid'), 'utf8').trim());
    assert.equal(processAlive(pid), false);
  } finally {
    if (previousGrace === undefined) delete process.env.PFK_VERIFY_KILL_GRACE_MS;
    else process.env.PFK_VERIFY_KILL_GRACE_MS = previousGrace;
  }
});

test('cleanup hook runs after failures and its log is recorded', async (t) => {
  const root = makeRepo(t, {
    schemaVersion: 1,
    features: {
      hooked: {
        finishCondition: 'cleanup runs even when a check fails',
        checks: [{ name: 'boom', run: 'exit 4' }],
        cleanup: 'printf cleaned > .task/cleanup-ran.txt',
      },
    },
  });
  const outcome = await runFeature({ root, feature: 'hooked' });
  assert.equal(outcome.exitCode, 1);
  assert.equal(readFileSync(join(root, '.task', 'cleanup-ran.txt'), 'utf8'), 'cleaned');
  const cleanupLog = outcome.manifest.artifacts.find((artifact) => artifact.path.endsWith('/cleanup.log'));
  assert.ok(cleanupLog);
  assert.ok(readFileSync(join(root, cleanupLog.path), 'utf8').includes('exit: 0'));
});

test('SIGTERM and SIGINT interrupts stop the active check tree and exit with 143 / 130', { skip: process.platform === 'win32' }, async (t) => {
  const root = makeRepo(t, {
    schemaVersion: 1,
    features: {
      slow: {
        finishCondition: 'interrupt kills the process tree and fails the run',
        checks: [{ name: 'slow', run: 'sleep 30 & echo $! > .task/child.pid; wait', timeoutSeconds: 60 }],
      },
    },
  });
  for (const [signal, expectedCode] of [['SIGTERM', 143], ['SIGINT', 130]]) {
    rmSync(join(root, '.task', 'child.pid'), { force: true });
    const { child, done } = spawnPfk(['verify', 'run', '--feature', 'slow', '--root', root, '--json'], { PFK_VERIFY_KILL_GRACE_MS: '200' });
    const pid = await waitForPidFile(join(root, '.task', 'child.pid'));
    child.kill(signal);
    const result = await done;
    assert.equal(result.code, expectedCode, signal + ' exit code: ' + result.stderr);
    const manifest = JSON.parse(result.stdout);
    assert.equal(manifest.verdict, 'fail');
    assert.equal(manifest.exit_code, expectedCode);
    assert.match(manifest.error, new RegExp(signal));
    assert.equal(manifest.checks.some((check) => check.name === 'slow' && check.status === 'fail'), true);
    const logArtifact = manifest.artifacts.find((artifact) => artifact.path.endsWith('-slow.log'));
    assert.ok(logArtifact);
    const log = readFileSync(join(root, logArtifact.path), 'utf8');
    assert.match(log, /收到 SIG(?:TERM|INT)，终止当前检查/);
    assert.equal(processAlive(pid), false, signal + ' 后子进程仍在运行');
  }
});

test('failure summary prefers the error line and keeps a one-line location', () => {
  assert.equal(
    failureSummary('all good\nError: expected 1 to equal 2\n    at TestContext (file:///tmp/a.test.mjs:10:5)\n'),
    'Error: expected 1 to equal 2 @ TestContext (file:///tmp/a.test.mjs:10:5)',
  );
  assert.equal(failureSummary('FAIL test-a\nall done\n'), 'FAIL test-a');
  assert.equal(
    failureSummary('TypeError: x\n    at f (/tmp/a.js:1:1)\n'),
    'TypeError: x @ f (/tmp/a.js:1:1)',
  );
  assert.equal(
    failureSummary("src/foo.ts(1,1): error TS2304: Cannot find name 'x'.\nnpm error Lifecycle script `build` failed\n"),
    "src/foo.ts(1,1): error TS2304: Cannot find name 'x'.",
  );
  assert.equal(
    failureSummary('Error: first\n    at a (/x.js:1:1)\nError: second\n    at b (/y.js:2:2)\n'),
    'Error: second @ b (/y.js:2:2)',
  );
  assert.equal(failureSummary('sh: 1: nope: command not found\n'), 'sh: 1: nope: command not found');
  assert.equal(failureSummary(''), '(无输出)');
  assert.equal(failureSummary('see /tmp/project/file.mjs:12:3 for details\n'), 'see /tmp/project/file.mjs:12:3 for details');
  assert.equal(
    failureSummary('[2026-01-01 12:34:56] error: first problem\nError: final failure\n'),
    'Error: final failure',
  );
  assert.equal(
    failureSummary('request https://host.com:443 failed\nError: final failure\n'),
    'Error: final failure',
  );
  assert.equal(
    failureSummary('request https://host.com:443 failed\n'),
    'request https://host.com:443 failed',
  );
  assert.equal(
    failureSummary("thread 'main' panicked at src/main.rs:2:5:\nassertion `left == right` failed\n"),
    'assertion `left == right` failed @ src/main.rs:2:5',
  );
  assert.equal(
    failureSummary('Traceback (most recent call last):\n  File "/tmp/error-check.py", line 7, in <module>\n    print(1/0)\nZeroDivisionError: division by zero\n'),
    'ZeroDivisionError: division by zero @ "/tmp/error-check.py", line 7, in <module>',
  );
  const longLocation = failureSummary('Error: ' + 'x'.repeat(300) + '\n    at f (/tmp/a.js:1:1)', 120);
  assert.ok(longLocation.length <= 120);
  assert.ok(longLocation.endsWith(' @ f (/tmp/a.js:1:1)'));
  assert.equal(
    failureSummary("src/a.ts(1,1): error TS2304: nope\nError: build failed\n"),
    "src/a.ts(1,1): error TS2304: nope",
  );
  assert.equal(
    failureSummary("src/a.ts(1,1): error TS2304: nope\nnpm ERR! Lifecycle script `build` failed with error:\n"),
    "src/a.ts(1,1): error TS2304: nope",
  );
  assert.equal(
    failureSummary("src/a.ts(1,1): error TS2304: nope\nerror Command failed with exit code 2.\n"),
    "src/a.ts(1,1): error TS2304: nope",
  );
  assert.equal(
    failureSummary('Error: boom\nsee https://host.com:443 for docs\n'),
    'Error: boom',
  );
  const goFailure = failureSummary('--- FAIL: TestX (0.00s)\n    foo_test.go:12: expected ' + 'x'.repeat(300) + ' got bbb');
  assert.ok(goFailure.length <= 240);
  assert.ok(goFailure.startsWith('--- FAIL: TestX (0.00s) @ foo_test.go:12'));
  assert.equal(
    failureSummary('request https://host.com:443 failed\n    at f (/tmp/a.js:1:1)\n'),
    'request https://host.com:443 failed @ f (/tmp/a.js:1:1)',
  );
  const deepLocation = failureSummary('Error: boom\n    at Object.<anonymous> (' + '/tmp/' + 'a'.repeat(230) + '.js:10:5)');
  assert.ok(deepLocation.length <= 240);
  assert.ok(deepLocation.endsWith('.js:10:5)'));
  assert.equal(
    failureSummary('[2026-01-01 12:34:56] File "/tmp/check.py", line 7, in <module>\n[2026-01-01 12:34:56] ZeroDivisionError: division by zero\n'),
    '[2026-01-01 12:34:56] ZeroDivisionError: division by zero @ "/tmp/check.py", line 7, in <module>',
  );
  assert.equal(
    failureSummary('/tmp/a.js\n  1:1  error  Unexpected var  no-var\n\n✖ 1 problem (1 error, 0 warnings)\n'),
    '1:1 error Unexpected var no-var @ /tmp/a.js:1:1',
  );
  assert.equal(
    failureSummary("src/a.ts:10:5 - error TS2304: Cannot find name 'x'.\n\nFound 1 error in src/a.ts:10:5\n"),
    "src/a.ts:10:5 - error TS2304: Cannot find name 'x'.",
  );
  const inlineLong = failureSummary('Error: ' + 'x'.repeat(300) + ' (/tmp/a.js:1:1)');
  assert.ok(inlineLong.length <= 240);
  assert.ok(inlineLong.endsWith(' @ /tmp/a.js:1:1'));
  assert.equal(
    failureSummary('npm error Missing script: "nonexistent"\nnpm error\nnpm error To see a list of scripts, run:\nnpm error A complete log of this run can be found in: /home/x/_logs/debug.log\n'),
    'npm error Missing script: "nonexistent"',
  );
  assert.equal(
    failureSummary('npm error code ENOENT\nnpm error syscall open\nnpm error path /tmp/package.json\nnpm error enoent Could not read package.json\nnpm error A complete log of this run can be found in: /home/x/_logs/debug.log\n'),
    'npm error enoent Could not read package.json',
  );
});
