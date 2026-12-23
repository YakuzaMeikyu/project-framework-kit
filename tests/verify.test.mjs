import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VerifyConfigError, parseVerifyConfig } from '../src/verify/config.ts';
import { runDoctor, runFeature } from '../src/verify/runner.ts';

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
  assert.equal(manifest.finish_condition, passConfig.features.demo.finishCondition);
  assert.equal(manifest.command, 'pfk verify run --feature demo');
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
  assert.match(boom.detail, /exit 3: bad/);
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
  assert.match(artifactCheck.detail, /\.task\/missing\.txt/);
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
  assert.match(check.detail, /超时 1s/);
  assert.ok(Date.now() - started < 4000);
});
