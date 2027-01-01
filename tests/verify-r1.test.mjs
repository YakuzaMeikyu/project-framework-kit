import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VerifyConfigError, parseVerifyConfig } from '../src/verify/config.ts';
import { selectFeaturesForPaths } from '../src/verify/paths.ts';
import { runDoctor, runFeature } from '../src/verify/runner.ts';

const pfkRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function makeRepo(t, config) {
  const root = mkdtempSync(join(tmpdir(), 'pfk-r1-'));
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

function spawnPfk(args, options = {}) {
  const child = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), join(pfkRoot, 'src', 'cli.ts'), ...args], {
    cwd: options.cwd ?? pfkRoot,
    env: { ...process.env, ...(options.env ?? {}) },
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
  return new Promise((resolveExit) => {
    child.on('close', (code, signal) => resolveExit({ code, signal, stdout, stderr }));
  });
}

function peakConcurrency(checks) {
  const events = [];
  for (const check of checks) {
    if (!check.startedAt || typeof check.durationMs !== 'number') continue;
    const start = Date.parse(check.startedAt);
    events.push([start, 1]);
    events.push([start + check.durationMs, -1]);
  }
  events.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  let current = 0;
  let peak = 0;
  for (const [, delta] of events) {
    current += delta;
    peak = Math.max(peak, current);
  }
  return peak;
}


function nodeEval(code) {
  const encoded = Buffer.from(code, 'utf8').toString('base64');
  return "node -e \"eval(Buffer.from('" + encoded + "','base64').toString('utf8'))\"";
}

function writeReportCommand(rel, value) {
  return nodeEval("require('node:fs').writeFileSync(" + JSON.stringify(rel) + ", " + JSON.stringify(JSON.stringify(value)) + ")");
}

test('schema v1 accepts consumer stageReports and v2 adds paths, needs, group, execution and doctor.lint', () => {
  const consumerLike = {
    schemaVersion: 1,
    features: {
      flow: {
        finishCondition: 'flow passes',
        checks: [{ name: 'a', run: 'echo a' }],
        stageReports: ['.task/flow/report.json'],
      },
    },
  };
  const v1 = parseVerifyConfig(JSON.stringify(consumerLike));
  assert.equal(v1.schemaVersion, 1);
  assert.deepEqual(v1.features.flow.stageReports, ['.task/flow/report.json']);
  assert.deepEqual(v1.features.flow.execution, { maxParallel: 1, failFast: true });
  assert.equal(v1.doctor.lint, true);
  assert.equal(v1.features.flow.checks[0].needs.length, 0);

  const v2 = parseVerifyConfig(JSON.stringify({
    schemaVersion: 2,
    doctor: { lint: false },
    budgets: { agents: 4096, skills: 20000, readme: 14000 },
    paths: {
      ignore: ['docs/**'],
      rules: [{ pattern: 'src/**', features: ['flow'] }],
      baseRefs: ['origin/main'],
    },
    features: {
      flow: {
        finishCondition: 'flow passes',
        checks: [
          { name: 'a', run: 'echo a', group: 'shared' },
          { name: 'b', run: 'echo b', needs: ['a'] },
        ],
        stageReports: ['.task/flow/report.json'],
        paths: ['scripts/**'],
        execution: { maxParallel: 3, failFast: false },
        logArtifacts: false,
      },
    },
  }));
  assert.equal(v2.schemaVersion, 2);
  assert.equal(v2.doctor.lint, false);
  assert.deepEqual(v2.budgets, { agents: 4096, skills: 20000, readme: 14000 });
  assert.deepEqual(v2.paths.ignore, ['docs/**']);
  assert.deepEqual(v2.paths.baseRefs, ['origin/main']);
  assert.deepEqual(v2.features.flow.checks[0], { name: 'a', run: 'echo a', needs: [], group: 'shared' });
  assert.deepEqual(v2.features.flow.checks[1].needs, ['a']);
  assert.deepEqual(v2.features.flow.execution, { maxParallel: 3, failFast: false });
  assert.deepEqual(v2.features.flow.paths, ['scripts/**']);
  assert.equal(v2.features.flow.logArtifacts, false);
  assert.equal(v1.features.flow.logArtifacts, true);
  assert.deepEqual(v1.budgets, {});

  const v2Defaults = parseVerifyConfig(JSON.stringify({
    schemaVersion: 2,
    features: { f: { finishCondition: 'x', checks: [{ name: 'a', run: 'true' }] } },
  }));
  assert.equal(v2Defaults.doctor.lint, true);
  assert.deepEqual(v2Defaults.features.f.execution, { maxParallel: 1, failFast: true });
  assert.deepEqual(v2Defaults.features.f.logArtifacts, true);
  assert.deepEqual(v2Defaults.budgets, {});
  assert.deepEqual(v2Defaults.paths.baseRefs, ['wechat/main', 'origin/main', 'main']);
});

test('config strictness rejects unknown keys, v2-only fields in v1, bad needs graphs and unsafe reports', () => {
  const base = { finishCondition: 'x', checks: [{ name: 'a', run: 'echo a' }] };
  const rejected = [
    [{ schemaVersion: 3, features: {} }, /schemaVersion/],
    [{ schemaVersion: 1, doctor: { lint: false }, features: { f: base } }, /doctor|Unrecognized/],
    [{ schemaVersion: 1, paths: { ignore: [] }, features: { f: base } }, /paths|Unrecognized/],
    [{ schemaVersion: 1, features: { f: { ...base, execution: { maxParallel: 2 } } } }, /execution|Unrecognized/],
    [{ schemaVersion: 2, extra: true, features: { f: base } }, /Unrecognized/],
    [{ schemaVersion: 2, features: { f: { ...base, unknown: 1 } } }, /Unrecognized/],
    [{ schemaVersion: 2, features: { f: { ...base, checks: [{ name: 'a', run: 'x', needs: ['missing'] }] } } }, /不存在的检查/],
    [{ schemaVersion: 2, features: { f: { ...base, checks: [{ name: 'a', run: 'x', needs: ['a'] }] } } }, /依赖自身/],
    [{ schemaVersion: 2, features: { f: { ...base, checks: [{ name: 'a', run: 'x', needs: ['b'] }, { name: 'b', run: 'x', needs: ['a'] }] } } }, /环/],
    [{ schemaVersion: 2, features: { f: { ...base, checks: [{ name: 'a', run: 'x', needs: ['b', 'b'] }, { name: 'b', run: 'x' }] } } }, /needs 重复/],
    [{ schemaVersion: 2, features: { f: { ...base, stageReports: ['../escape.json'] } } }, /相对路径/],
    [{ schemaVersion: 2, paths: { rules: [{ pattern: 'x', features: ['ghost'] }] }, features: { f: base } }, /未声明的 feature/],
    [{ schemaVersion: 2, features: { f: { ...base, execution: { maxParallel: 0 } } } }, /maxParallel|greater than/],
    [{ schemaVersion: 1, features: { f: { ...base, checks: [{ name: 'a', run: 'x', group: 'g' }] } } }, /group|Unrecognized/],
    [{ schemaVersion: 1, budgets: { readme: 100 }, features: { f: base } }, /budgets|Unrecognized/],
    [{ schemaVersion: 1, features: { f: { ...base, logArtifacts: false } } }, /logArtifacts|Unrecognized/],
    [{ schemaVersion: 2, budgets: { unknown: 100 }, features: { f: base } }, /Unrecognized/],
    [{ schemaVersion: 2, budgets: { readme: 0 }, features: { f: base } }, /readme|greater than/],
    [{ schemaVersion: 2, features: { f: { ...base, logArtifacts: 'no' } } }, /logArtifacts|boolean/],
  ];
  for (const [config, pattern] of rejected) {
    assert.throws(
      () => parseVerifyConfig(JSON.stringify(config)),
      (error) => error instanceof VerifyConfigError && error.issues.some((line) => pattern.test(line)),
      JSON.stringify(config),
    );
  }
  assert.throws(
    () => parseVerifyConfig(JSON.stringify({ schemaVersion: 1, features: { f: { ...base, artifacts: ['/abs.txt'] } } })),
    (error) => error instanceof VerifyConfigError && error.issues.some((line) => line.includes('相对路径')),
  );
});

test('changed path selection matches consumer filter semantics', () => {
  const config = parseVerifyConfig(JSON.stringify({
    schemaVersion: 2,
    paths: {
      ignore: ['docs/**', 'README.md'],
      rules: [
        { pattern: 'gateway/**', features: ['gw', 'agent'] },
        { pattern: 'git-sync/**', features: ['sync'] },
      ],
    },
    features: {
      gw: { finishCondition: 'gw', checks: [{ name: 'a', run: 'true' }], paths: ['usage-worker/**'] },
      agent: { finishCondition: 'agent', checks: [{ name: 'a', run: 'true' }], paths: ['agent/**'] },
      sync: { finishCondition: 'sync', checks: [{ name: 'a', run: 'true' }] },
    },
  }));
  assert.deepEqual(selectFeaturesForPaths(config, ['gateway/x.ts', 'usage-worker/y.ts']), {
    features: ['gw', 'agent'],
    fallbackAll: false,
    ignored: [],
    unmatched: [],
  });
  assert.deepEqual(selectFeaturesForPaths(config, ['agent/a.ts']).features, ['agent']);
  assert.deepEqual(selectFeaturesForPaths(config, ['git-sync/x.ts']).features, ['sync']);
  const fallback = selectFeaturesForPaths(config, ['server/x.ts']);
  assert.equal(fallback.fallbackAll, true);
  assert.deepEqual(fallback.features, ['gw', 'agent', 'sync']);
  assert.deepEqual(fallback.unmatched, ['server/x.ts']);
  const ignored = selectFeaturesForPaths(config, ['docs/a.md', 'README.md', 'gateway/x.ts']);
  assert.equal(ignored.fallbackAll, false);
  assert.deepEqual(ignored.features, ['gw', 'agent']);
  assert.deepEqual(ignored.ignored, ['docs/a.md', 'README.md']);
  const allIgnored = selectFeaturesForPaths(config, ['docs/a.md', 'README.md']);
  assert.equal(allIgnored.fallbackAll, false);
  assert.deepEqual(allIgnored.features, []);
  const unmapped = parseVerifyConfig(JSON.stringify({
    schemaVersion: 2,
    paths: { ignore: ['docs/**'] },
    features: { a: { finishCondition: 'a', checks: [{ name: 'c', run: 'true' }] } },
  }));
  assert.equal(selectFeaturesForPaths(unmapped, ['src/a.ts']).fallbackAll, true);
  assert.deepEqual(selectFeaturesForPaths(unmapped, ['docs/a.md']).features, []);
  const v1 = parseVerifyConfig(JSON.stringify({
    schemaVersion: 1,
    features: { a: { finishCondition: 'a', checks: [{ name: 'c', run: 'true' }] } },
  }));
  assert.equal(selectFeaturesForPaths(v1, ['src/a.ts']).fallbackAll, true);
});

test('v2 parallel execution runs independent checks concurrently and respects maxParallel', { skip: process.platform === 'win32' }, async (t) => {
  const timedSleep = (label, ms) => nodeEval(
    "const fs=require('node:fs');" +
    "const log=(kind)=>fs.appendFileSync('.task/timing.log',JSON.stringify({label:" + JSON.stringify(label) + ",kind,at:Date.now()})+'\\n');" +
    "log('start');setTimeout(()=>{log('end')}," + ms + ")",
  );
  const root = makeRepo(t, {
    schemaVersion: 2,
    features: {
      parallel: {
        finishCondition: 'two independent checks overlap',
        checks: [
          { name: 'a', run: timedSleep('parallel-a', 700) },
          { name: 'b', run: timedSleep('parallel-b', 700) },
        ],
        execution: { maxParallel: 2 },
      },
      limited: {
        finishCondition: 'four checks run two at a time',
        checks: [
          { name: 'a', run: timedSleep('limited-a', 350) },
          { name: 'b', run: timedSleep('limited-b', 350) },
          { name: 'c', run: timedSleep('limited-c', 350) },
          { name: 'd', run: timedSleep('limited-d', 350) },
        ],
        execution: { maxParallel: 2 },
      },
      serial: {
        finishCondition: 'default remains serial',
        checks: [
          { name: 'a', run: timedSleep('serial-a', 250) },
          { name: 'b', run: timedSleep('serial-b', 250) },
        ],
      },
    },
  });
  const sumDurations = (manifest) => manifest.checks.filter((check) => ['a', 'b', 'c', 'd'].includes(check.name)).reduce((total, check) => total + check.durationMs, 0);
  const peakFromTiming = () => {
    const events = [];
    const entries = readFileSync(join(root, '.task', 'timing.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    for (const entry of entries) events.push([entry.at, entry.kind === 'start' ? 1 : -1]);
    events.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    let current = 0;
    let peak = 0;
    for (const [, delta] of events) {
      current += delta;
      peak = Math.max(peak, current);
    }
    return peak;
  };
  rmSync(join(root, '.task', 'timing.log'), { force: true });
  const parallel = await runFeature({ root, feature: 'parallel' });
  assert.equal(parallel.exitCode, 0);
  assert.equal(peakFromTiming(), 2);
  assert.ok(parallel.manifest.durationMs < sumDurations(parallel.manifest) - 250, 'parallel duration ' + parallel.manifest.durationMs + ' sum ' + sumDurations(parallel.manifest));

  rmSync(join(root, '.task', 'timing.log'), { force: true });
  const limited = await runFeature({ root, feature: 'limited' });
  assert.equal(limited.exitCode, 0);
  assert.equal(peakFromTiming(), 2);
  assert.ok(limited.manifest.durationMs < sumDurations(limited.manifest) - 250, 'limited duration ' + limited.manifest.durationMs + ' sum ' + sumDurations(limited.manifest));

  rmSync(join(root, '.task', 'timing.log'), { force: true });
  const serial = await runFeature({ root, feature: 'serial' });
  assert.equal(serial.exitCode, 0);
  assert.equal(peakFromTiming(), 1);
  assert.ok(serial.manifest.durationMs >= sumDurations(serial.manifest), 'serial duration ' + serial.manifest.durationMs);
});

test('needs DAG skips downstream after failure and failFast=false still runs independent checks', async (t) => {
  const root = makeRepo(t, {
    schemaVersion: 2,
    features: {
      dag: {
        finishCondition: 'dependent checks skip but independent checks run',
        checks: [
          { name: 'root-fail', run: 'echo boom >&2; exit 5' },
          { name: 'child', run: 'echo child > .task/child.txt', needs: ['root-fail'] },
          { name: 'leaf', run: 'echo leaf > .task/leaf.txt', needs: ['child'] },
          { name: 'independent', run: 'echo ok > .task/independent.txt' },
        ],
        execution: { maxParallel: 2, failFast: false },
      },
      failfast: {
        finishCondition: 'failFast stops unrelated pending checks',
        checks: [
          { name: 'a', run: 'exit 2' },
          { name: 'b', run: 'echo b > .task/b.txt' },
          { name: 'c', run: 'echo c > .task/c.txt', needs: ['a'] },
        ],
      },
    },
  });
  const dag = await runFeature({ root, feature: 'dag' });
  assert.equal(dag.exitCode, 1);
  assert.equal(dag.manifest.verdict, 'fail');
  const byName = Object.fromEntries(dag.manifest.checks.map((check) => [check.name, check]));
  assert.equal(byName['root-fail'].status, 'fail');
  assert.equal(byName.child.status, 'skip');
  assert.equal(byName.leaf.status, 'skip');
  assert.match(byName.child.excerpt, /root-fail/);
  assert.match(byName.leaf.excerpt, /child/);
  assert.equal(byName.independent.status, 'pass');
  assert.equal(existsSync(join(root, '.task', 'child.txt')), false);
  assert.equal(existsSync(join(root, '.task', 'leaf.txt')), false);
  assert.equal(existsSync(join(root, '.task', 'independent.txt')), true);
  assert.match(dag.manifest.error, /root-fail/);
  assert.deepEqual(dag.manifest.checks.filter((check) => ['root-fail', 'child', 'leaf', 'independent'].includes(check.name)).map((check) => check.name), ['root-fail', 'child', 'leaf', 'independent']);

  const failfast = await runFeature({ root, feature: 'failfast' });
  assert.equal(failfast.exitCode, 1);
  const names = failfast.manifest.checks.map((check) => check.name);
  assert.ok(names.includes('a'));
  assert.ok(names.includes('c'));
  assert.ok(!names.includes('b'));
  assert.equal(failfast.manifest.checks.find((check) => check.name === 'c').status, 'skip');
  assert.equal(existsSync(join(root, '.task', 'b.txt')), false);
  assert.equal(existsSync(join(root, '.task', 'c.txt')), false);
  rmSync(join(root, '.task', 'independent.txt'), { force: true });
});

test('checks in the same group never overlap', { skip: process.platform === 'win32' }, async (t) => {
  const script = (tag) => nodeEval("const fs=require('node:fs');fs.appendFileSync('.task/group.log','start " + tag + " '+Date.now()+'\\n');setTimeout(()=>fs.appendFileSync('.task/group.log','end " + tag + " '+Date.now()+'\\n'),250)");
  const root = makeRepo(t, {
    schemaVersion: 2,
    features: {
      grouped: {
        finishCondition: 'same-group checks are mutually exclusive',
        checks: [
          { name: 'g1', run: script('g1'), group: 'shared' },
          { name: 'g2', run: script('g2'), group: 'shared' },
          { name: 'other', run: 'node -e "setTimeout(() => {}, 150)"' },
        ],
        execution: { maxParallel: 3 },
      },
    },
  });
  const outcome = await runFeature({ root, feature: 'grouped' });
  assert.equal(outcome.exitCode, 0);
  const lines = readFileSync(join(root, '.task', 'group.log'), 'utf8').trim().split('\n');
  const intervals = new Map();
  for (const line of lines) {
    const [kind, tag, stamp] = line.split(' ');
    if (!intervals.has(tag)) intervals.set(tag, {});
    intervals.get(tag)[kind] = Number(stamp);
  }
  const first = intervals.get('g1');
  const second = intervals.get('g2');
  assert.ok(first.start && first.end && second.start && second.end);
  const overlaps = first.start < second.end && second.start < first.end;
  assert.equal(overlaps, false, 'same group checks overlapped: ' + JSON.stringify([first, second]));
});

test('stageReports attach stages to checks, print summaries and validate steps and checks formats', async (t) => {
  const stepsValue = { steps: [{ name: '编译', status: 'pass', durationMs: 10 }, { name: '部署', status: 'fail', durationMs: 20, detail: '权限不足' }] };
  const checksValue = { checks: [{ name: '检查 A', ok: true, durationMs: 5 }, { name: '检查 B', ok: false, durationMs: 6, detail: '超时' }] };
  const root = makeRepo(t, {
    schemaVersion: 1,
    features: {
      stages: {
        finishCondition: 'stage reports are attached to checks',
        checks: [
          { name: 'one', run: writeReportCommand('.task/steps.json', stepsValue) },
          { name: 'two', run: writeReportCommand('.task/checks.json', checksValue) },
        ],
        stageReports: ['.task/steps.json', '.task/checks.json'],
      },
    },
  });
  const outcome = await runFeature({ root, feature: 'stages' });
  assert.equal(outcome.exitCode, 0, JSON.stringify(outcome.manifest, null, 2));
  const one = outcome.manifest.checks.find((check) => check.name === 'one');
  const two = outcome.manifest.checks.find((check) => check.name === 'two');
  assert.deepEqual(one.stages.map((stage) => [stage.name, stage.status]), [['编译', 'pass'], ['部署', 'fail']]);
  assert.equal(one.stages[1].detail, '权限不足');
  assert.deepEqual(two.stages.map((stage) => [stage.name, stage.status]), [['检查 A', 'pass'], ['检查 B', 'fail']]);
  const manifest = JSON.parse(readFileSync(join(root, '.task', 'evidence', outcome.manifest.run_id, 'manifest.json'), 'utf8'));
  assert.equal(manifest.checks.find((check) => check.name === 'one').stages.length, 2);
  const summary = readFileSync(join(root, '.task', 'evidence', outcome.manifest.run_id, 'summary.md'), 'utf8');
  assert.ok(summary.includes('阶段结果'));
  assert.ok(summary.includes('部署'));
  assert.ok(summary.includes('权限不足'));

  const cli = await spawnPfk(['verify', 'run', '--feature', 'stages'], { cwd: root });
  assert.equal(cli.code, 0, cli.stderr);
  assert.match(cli.stdout, /阶段：1\/2 通过；失败阶段：部署/);
  assert.match(cli.stdout, /阶段：1\/2 通过；失败阶段：检查 B/);
});

test('structured manifest fields, artifact copies, summary.md and latest metadata', async (t) => {
  const root = makeRepo(t, {
    schemaVersion: 1,
    features: {
      demo: {
        finishCondition: 'writes artifacts',
        checks: [
          { name: 'make', run: 'mkdir -p .task/dir && printf hello > .task/out.txt && printf nested > .task/dir/a.txt' },
          { name: 'noop', run: 'echo done' },
        ],
        artifacts: ['.task/out.txt', '.task/dir'],
      },
    },
  });
  const outcome = await runFeature({ root, feature: 'demo', note: 'r1 unit' });
  assert.equal(outcome.exitCode, 0);
  const manifest = outcome.manifest;
  const head = git(root, 'rev-parse', 'HEAD');
  assert.equal(manifest.git_sha, head);
  assert.equal(manifest.branch, 'main');
  assert.equal(manifest.worktreeClean, true);
  assert.equal(typeof manifest.durationMs, 'number');
  assert.equal(manifest.note, 'r1 unit');
  assert.equal(manifest.summary, '.task/evidence/' + manifest.run_id + '/summary.md');
  assert.ok(existsSync(join(root, manifest.summary)));
  assert.equal(manifest.schema_version, 2);
  assert.equal(manifest.finish_condition, undefined);
  assert.equal(manifest.finish_condition_ref, 'verify.config.json#features.demo.finishCondition');
  assert.equal(manifest.finish_condition_sha256.length, 64);
  const make = manifest.checks.find((check) => check.name === 'make');
  const noop = manifest.checks.find((check) => check.name === 'noop');
  for (const check of [make, noop]) {
    assert.deepEqual(Object.keys(check).sort(), ['durationMs', 'name', 'status']);
    assert.equal(typeof check.durationMs, 'number');
    assert.equal(check.status, 'pass');
  }
  const doctorCheck = manifest.checks.find((check) => check.name.startsWith('node >='));
  assert.deepEqual(Object.keys(doctorCheck).sort(), ['durationMs', 'name', 'status']);
  assert.equal(typeof doctorCheck.durationMs, 'number');
  assert.ok(manifest.artifacts.some((artifact) => artifact.path.includes('/checks/') && artifact.path.endsWith('-make.log')));
  assert.ok(manifest.artifact_policy);
  assert.equal(manifest.artifact_policy.log_artifacts, true);
  const outArtifact = manifest.artifacts.find((artifact) => artifact.path === '.task/out.txt');
  assert.equal(outArtifact.bytes, 5);
  assert.equal(outArtifact.size, 5);
  assert.equal(outArtifact.evidence, '.task/evidence/' + manifest.run_id + '/artifacts/.task/out.txt');
  assert.equal(readFileSync(join(root, outArtifact.evidence), 'utf8'), 'hello');
  const dirArtifact = manifest.artifacts.find((artifact) => artifact.path === '.task/dir/a.txt');
  assert.ok(dirArtifact);
  assert.equal(dirArtifact.evidence, '.task/evidence/' + manifest.run_id + '/artifacts/.task/dir/a.txt');
  assert.equal(readFileSync(join(root, dirArtifact.evidence), 'utf8'), 'nested');
  const latest = JSON.parse(readFileSync(join(root, '.task', 'verify', 'latest.json'), 'utf8'));
  assert.equal(latest.summary, manifest.summary);
  assert.ok(!Number.isNaN(Date.parse(latest.at)));
  const summary = readFileSync(join(root, manifest.summary), 'utf8');
  assert.match(summary, /# 验证报告 demo/);
  assert.match(summary, /writes artifacts/);
  assert.match(summary, /\.task\/out\.txt/);
  assert.match(summary, /\| make \| pass \| 0 \|/);
});

test('missing artifacts are recorded as missing entries and fail the run', async (t) => {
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
  const missing = outcome.manifest.artifacts.find((artifact) => artifact.path === '.task/missing.txt');
  assert.equal(missing.missing, true);
  assert.ok(outcome.manifest.checks.some((check) => check.name.startsWith('artifacts:') && check.status === 'fail'));
});

test('doctor lint can be skipped via config and --no-lint, and doctor checks carry timings', async (t) => {
  const root = makeRepo(t, {
    schemaVersion: 2,
    doctor: { lint: false },
    features: {
      demo: {
        finishCondition: 'lint skipped',
        checks: [{ name: 'ok', run: 'echo ok' }],
      },
    },
  });
  const doctor = await runDoctor(root);
  assert.equal(doctor.checks.some((check) => check.name === 'no-comment lint'), false);
  for (const check of doctor.checks) {
    assert.ok(!Number.isNaN(Date.parse(check.startedAt)));
    assert.equal(typeof check.durationMs, 'number');
  }
  const run = await runFeature({ root, feature: 'demo' });
  assert.equal(run.exitCode, 0);
  assert.equal(run.manifest.checks.some((check) => check.name === 'no-comment lint'), false);

  const v1Root = makeRepo(t, {
    schemaVersion: 1,
    features: { demo: { finishCondition: 'lint skipped by flag', checks: [{ name: 'ok', run: 'echo ok' }] } },
  });
  const withLint = await runDoctor(v1Root);
  assert.equal(withLint.checks.some((check) => check.name === 'no-comment lint'), true);
  const withoutLint = await spawnPfk(['verify', 'doctor', '--json', '--no-lint'], { cwd: v1Root });
  assert.equal(withoutLint.code, 0, withoutLint.stderr);
  const parsed = JSON.parse(withoutLint.stdout);
  assert.equal(parsed.checks.some((check) => check.name === 'no-comment lint'), false);
  const runNoLint = await spawnPfk(['verify', 'run', '--feature', 'demo', '--no-lint', '--json'], { cwd: v1Root });
  assert.equal(runNoLint.code, 0, runNoLint.stderr);
  const manifest = JSON.parse(runNoLint.stdout);
  assert.equal(manifest.checks.some((check) => check.name === 'no-comment lint'), false);
});

test('CLI list, run --all, latest --brief/--json and NDJSON events', async (t) => {
  const root = makeRepo(t, {
    schemaVersion: 2,
    features: {
      alpha: {
        finishCondition: 'alpha passes',
        checks: [{ name: 'a', run: 'echo alpha' }],
        execution: { maxParallel: 1, failFast: true },
      },
      beta: {
        finishCondition: 'beta fails',
        checks: [{ name: 'b', run: 'exit 4' }],
      },
      gamma: {
        finishCondition: 'gamma passes',
        checks: [{ name: 'g', run: 'echo gamma' }],
      },
    },
  });
  const list = await spawnPfk(['verify', 'list'], { cwd: root });
  assert.equal(list.code, 0, list.stderr);
  assert.equal(list.stdout.trim().split('\n').length, 3);
  assert.ok(list.stdout.includes('alpha\talpha passes'));
  const listJson = JSON.parse((await spawnPfk(['verify', 'list', '--json'], { cwd: root })).stdout);
  assert.equal(listJson.schema_version, 2);
  assert.deepEqual(listJson.features.map((feature) => feature.name), ['alpha', 'beta', 'gamma']);
  assert.deepEqual(listJson.features[0].execution, { max_parallel: 1, fail_fast: true });

  const all = await spawnPfk(['verify', 'run', '--all', '--json'], { cwd: root });
  assert.equal(all.code, 1, all.stderr);
  const manifests = JSON.parse(all.stdout);
  assert.equal(Array.isArray(manifests), true);
  assert.equal(manifests.length, 3);
  assert.deepEqual(manifests.map((manifest) => manifest.feature), ['alpha', 'beta', 'gamma']);
  assert.deepEqual(manifests.map((manifest) => manifest.verdict), ['pass', 'fail', 'pass']);

  const brief = await spawnPfk(['verify', 'latest', '--brief'], { cwd: root });
  assert.equal(brief.code, 0);
  assert.match(brief.stdout, /feature: gamma/);
  assert.match(brief.stdout, /verdict: pass \(exit 0\)/);
  assert.match(brief.stdout, /checks: \d+ pass \/ 0 fail \/ 0 skip/);
  const latestJson = JSON.parse((await spawnPfk(['verify', 'latest', '--json'], { cwd: root })).stdout);
  assert.equal(latestJson.feature, 'gamma');
  assert.equal(typeof latestJson.checks.pass, 'number');
  assert.equal(latestJson.checks.fail, 0);
  assert.ok(latestJson.finish_condition_sha256);
  assert.equal(latestJson.finish_condition_ref, 'verify.config.json#features.gamma.finishCondition');
  const latestText = await spawnPfk(['verify', 'latest'], { cwd: root });
  assert.equal(latestText.code, 0);
  assert.ok(!latestText.stdout.includes('  PASS '));
  assert.match(latestText.stdout, /checks: \d+ pass \/ 0 fail \/ 0 skip/);
  const latestFull = await spawnPfk(['verify', 'latest', '--full', '--json'], { cwd: root });
  const fullJson = JSON.parse(latestFull.stdout);
  assert.equal(fullJson.feature, 'gamma');
  assert.ok(Array.isArray(fullJson.manifest.checks));
  assert.equal(fullJson.finish_condition, 'gamma passes');
  const latestFullText = await spawnPfk(['verify', 'latest', '--full'], { cwd: root });
  assert.match(latestFullText.stdout, /finish_condition: gamma passes/);
  assert.match(latestFullText.stdout, /  PASS g — /);

  const failRun = await spawnPfk(['verify', 'run', '--feature', 'beta'], { cwd: root });
  assert.equal(failRun.code, 1);
  const failBrief = await spawnPfk(['verify', 'latest', '--brief'], { cwd: root });
  assert.equal(failBrief.code, 1);
  assert.match(failBrief.stdout, /checks: \d+ pass \/ 1 fail \/ 0 skip/);
  assert.match(failBrief.stdout, /FAIL b —/);

  const ndjson = await spawnPfk(['verify', 'run', '--feature', 'alpha', '--ndjson'], { cwd: root });
  assert.equal(ndjson.code, 0, ndjson.stderr);
  const events = ndjson.stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(events[0].type, 'run_start');
  assert.equal(events[0].feature, 'alpha');
  assert.ok(events.some((event) => event.type === 'check_start' && event.name === 'a'));
  const endCheck = events.find((event) => event.type === 'check_end' && event.name === 'a');
  assert.equal(endCheck.status, 'pass');
  assert.equal(endCheck.exitCode, 0);
  const last = events[events.length - 1];
  assert.equal(last.type, 'run_end');
  assert.equal(last.verdict, 'pass');
  assert.equal(last.exit_code, 0);
  assert.equal(last.checks.pass >= 6, true);
  assert.ok(existsSync(join(root, last.manifest)));

  const conflict = await spawnPfk(['verify', 'run', '--feature', 'alpha', '--json', '--ndjson'], { cwd: root });
  assert.equal(conflict.code, 2);
  const both = await spawnPfk(['verify', 'run', '--all', '--changed'], { cwd: root });
  assert.equal(both.code, 2);
});

test('CLI run --changed selects by paths, supports --base/--head/--dry-run and conservative fallback', async (t) => {
  const root = makeRepo(t, {
    schemaVersion: 2,
    paths: {
      ignore: ['README.md'],
      rules: [{ pattern: 'shared/**', features: ['alpha', 'beta'] }],
    },
    features: {
      alpha: {
        finishCondition: 'alpha check writes marker',
        checks: [{ name: 'alpha-check', run: 'echo alpha > .task/alpha.txt' }],
        paths: ['src/**'],
      },
      beta: {
        finishCondition: 'beta check writes marker',
        checks: [{ name: 'beta-check', run: 'echo beta > .task/beta.txt' }],
        paths: ['docs/**'],
      },
    },
  });
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, 'docs'), { recursive: true });
  mkdirSync(join(root, 'shared'), { recursive: true });
  writeFileSync(join(root, 'src', 'a.ts'), 'one\n');
  writeFileSync(join(root, 'docs', 'b.md'), 'one\n');
  writeFileSync(join(root, 'shared', 'c.txt'), 'one\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'add files');

  const dry = await spawnPfk(['verify', 'run', '--changed', '--base', 'HEAD~1', '--head', 'HEAD', '--dry-run', '--json'], { cwd: root });
  assert.equal(dry.code, 0, dry.stderr);
  const plan = JSON.parse(dry.stdout);
  assert.deepEqual(plan.features, ['alpha', 'beta']);
  assert.equal(plan.fallbackAll, false);
  assert.equal(plan.paths.length, 3);

  writeFileSync(join(root, 'src', 'a.ts'), 'two\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'change src');
  const srcDry = JSON.parse((await spawnPfk(['verify', 'run', '--changed', '--base', 'HEAD~1', '--head', 'HEAD', '--dry-run', '--json'], { cwd: root })).stdout);
  assert.deepEqual(srcDry.features, ['alpha']);
  const srcRun = await spawnPfk(['verify', 'run', '--changed', '--base', 'HEAD~1', '--head', 'HEAD', '--json'], { cwd: root });
  assert.equal(srcRun.code, 0, srcRun.stderr);
  const srcManifests = JSON.parse(srcRun.stdout);
  assert.deepEqual(srcManifests.map((manifest) => manifest.feature), ['alpha']);

  writeFileSync(join(root, 'other.txt'), 'x\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'change unmatched');
  const fallbackDry = JSON.parse((await spawnPfk(['verify', 'run', '--changed', '--base', 'HEAD~1', '--head', 'HEAD', '--dry-run', '--json'], { cwd: root })).stdout);
  assert.equal(fallbackDry.fallbackAll, true);
  assert.deepEqual(fallbackDry.features, ['alpha', 'beta']);

  writeFileSync(join(root, 'README.md'), '# updated\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'change ignored');
  const ignoredDry = JSON.parse((await spawnPfk(['verify', 'run', '--changed', '--base', 'HEAD~1', '--head', 'HEAD', '--dry-run', '--json'], { cwd: root })).stdout);
  assert.deepEqual(ignoredDry.features, []);
  const ignoredRun = await spawnPfk(['verify', 'run', '--changed', '--base', 'HEAD~1', '--head', 'HEAD'], { cwd: root });
  assert.equal(ignoredRun.code, 0);
  assert.match(ignoredRun.stdout, /改动不触发任何 verify feature/);

  const badBase = await spawnPfk(['verify', 'run', '--changed', '--base', 'no-such-ref', '--dry-run'], { cwd: root });
  assert.equal(badBase.code, 2);
  rmSync(join(root, '.task', 'alpha.txt'), { force: true });
  rmSync(join(root, '.task', 'beta.txt'), { force: true });
});

test('default terminal output stays within 4KB while failure reasons remain visible', async (t) => {
  const noisy = "node -e \"for (let i = 0; i < 800; i++) console.log('noise-' + i + '-' + 'x'.repeat(40)); console.error('Error: budget tail marker'); process.exitCode = 2\"";
  const root = makeRepo(t, {
    schemaVersion: 1,
    features: {
      burst: {
        finishCondition: 'default output is bounded',
        checks: [
          { name: 'first', run: noisy },
        ],
      },
      many: {
        finishCondition: 'many checks stay bounded',
        checks: Array.from({ length: 30 }, (_, index) => ({
          name: 'check-' + index,
          run: 'echo detail-' + index + '-' + 'y'.repeat(100),
        })),
      },
    },
  });
  const burst = await spawnPfk(['verify', 'run', '--feature', 'burst'], { cwd: root });
  assert.equal(burst.code, 1);
  assert.ok(Buffer.byteLength(burst.stdout, 'utf8') <= 4096, 'burst stdout bytes ' + Buffer.byteLength(burst.stdout, 'utf8'));
  assert.match(burst.stdout, /Error: budget tail marker/);
  assert.match(burst.stdout, /▶ first:/);
  assert.match(burst.stdout, /doctor: \d+\/\d+ 通过/);
  assert.match(burst.stdout, /FAIL first — exit 2: Error: budget tail marker \[log: \.task\/evidence\/[^\]]+\]/);
  assert.match(burst.stdout, /checks: 0\/1 通过 · 1 失败 · 0 跳过/);
  assert.ok(!burst.stdout.includes('PASS first'));
  const many = await spawnPfk(['verify', 'run', '--feature', 'many'], { cwd: root });
  assert.equal(many.code, 0, many.stderr);
  assert.ok(Buffer.byteLength(many.stdout, 'utf8') <= 4096, 'many stdout bytes ' + Buffer.byteLength(many.stdout, 'utf8'));
  assert.match(many.stdout, /doctor: \d+\/\d+ 通过/);
  assert.match(many.stdout, /checks: \d+\/\d+ 通过 · 0 失败 · 0 跳过/);
  assert.ok(!many.stdout.includes('PASS check-0'));
});

test('long check commands cannot push failure lines or final summary past the 4KB budget', async (t) => {
  const padding = ' '.repeat(1200);
  const root = makeRepo(t, {
    schemaVersion: 1,
    features: {
      longrun: {
        finishCondition: 'failure line and x/y summary stay visible with long commands',
        checks: Array.from({ length: 5 }, (_, index) => ({
          name: 'long-' + index,
          run: 'node -e "process.exit(' + (index === 4 ? 1 : 0) + ')"' + padding,
        })),
      },
    },
  });
  const result = await spawnPfk(['verify', 'run', '--feature', 'longrun'], { cwd: root });
  assert.equal(result.code, 1, result.stderr);
  assert.ok(Buffer.byteLength(result.stdout, 'utf8') <= 4096, 'longrun stdout bytes ' + Buffer.byteLength(result.stdout, 'utf8'));
  assert.match(result.stdout, /FAIL long-4 — exit 1: \(无输出\) \[log: \.task\/evidence\/[^\]]+\]/);
  assert.match(result.stdout, /manifest: \.task\/evidence\//);
  assert.match(result.stdout, /verdict: fail \(exit 1\)/);
  assert.match(result.stdout, /checks: 4\/5 通过 · 1 失败 · 0 跳过/);
});
