import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VerifyConfigError, parseVerifyConfig } from '../src/verify/config.ts';
import { configSha256, sourceTreeSha } from '../src/verify/fingerprint.ts';
import { runFeature } from '../src/verify/runner.ts';

const pfkRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function makeRepo(t, config) {
  const root = mkdtempSync(join(tmpdir(), 'pfk-r2-'));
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

function writeConfig(root, config) {
  writeFileSync(join(root, 'verify.config.json'), JSON.stringify(config, null, 2) + '\n');
}

function commitAll(root, message) {
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', message);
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

function nodeEval(code) {
  const encoded = Buffer.from(code, 'utf8').toString('base64');
  return "node -e \"eval(Buffer.from('" + encoded + "','base64').toString('utf8'))\"";
}

function countCommand(file = '.task/count') {
  return nodeEval("const fs=require('node:fs');fs.mkdirSync('.task',{recursive:true});fs.appendFileSync(" + JSON.stringify(file) + ",'x')");
}

function proofCountCommand() {
  return nodeEval("const fs=require('node:fs');fs.mkdirSync('.task',{recursive:true});fs.appendFileSync('.task/count','x');fs.writeFileSync('.task/proof.txt','ok')");
}

function readCount(root, file = '.task/count') {
  const full = join(root, file);
  return existsSync(full) ? readFileSync(full, 'utf8').length : 0;
}

test('schema v2 accepts feature inputs and rejects unsafe or v1 inputs', () => {
  const config = parseVerifyConfig(JSON.stringify({
    schemaVersion: 2,
    features: {
      demo: {
        finishCondition: 'inputs accepted',
        checks: [{ name: 'a', run: 'echo a' }],
        inputs: ['src/**', 'package-lock.json'],
      },
    },
  }));
  assert.deepEqual(config.features.demo.inputs, ['src/**', 'package-lock.json']);
  assert.deepEqual(config.features.demo.paths, []);
  assert.throws(
    () => parseVerifyConfig(JSON.stringify({
      schemaVersion: 1,
      features: { demo: { finishCondition: 'x', checks: [{ name: 'a', run: 'echo a' }], inputs: ['src/**'] } },
    })),
    (error) => error instanceof VerifyConfigError && error.issues.some((line) => /inputs|Unrecognized/.test(line)),
  );
  assert.throws(
    () => parseVerifyConfig(JSON.stringify({
      schemaVersion: 2,
      features: { demo: { finishCondition: 'x', checks: [{ name: 'a', run: 'echo a' }], inputs: ['../outside'] } },
    })),
    (error) => error instanceof VerifyConfigError && error.issues.some((line) => line.includes('相对 glob')),
  );
});

test('manifests record commit, source tree and config fingerprints while docs and evidence are excluded', async (t) => {
  const config = {
    schemaVersion: 2,
    doctor: { lint: false },
    features: {
      demo: {
        finishCondition: 'demo passes',
        checks: [{ name: 'ok', run: 'echo ok' }],
      },
    },
  };
  const root = makeRepo(t, config);
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, 'docs'), { recursive: true });
  mkdirSync(join(root, 'state-machine-evidence', 'acceptance', 'x'), { recursive: true });
  writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 1;\n');
  writeFileSync(join(root, 'docs', 'guide.md'), '# guide\n');
  writeFileSync(join(root, 'state-machine-evidence', 'acceptance', 'x', 'acceptance.yaml'), 'schema_version: 1\n');
  commitAll(root, 'add sources and docs');
  const parsed = parseVerifyConfig(JSON.stringify(config));
  const firstSource = sourceTreeSha(root, parsed);
  const firstConfig = configSha256(root);
  const outcome = await runFeature({ root, feature: 'demo' });
  assert.equal(outcome.exitCode, 0, JSON.stringify(outcome.manifest, null, 2));
  const manifest = outcome.manifest;
  assert.equal(manifest.schema_version, 2);
  assert.equal(manifest.git_sha, git(root, 'rev-parse', 'HEAD'));
  assert.equal(manifest.source_tree_sha, firstSource);
  assert.equal(manifest.config_sha256, firstConfig);
  assert.equal(manifest.cached, false);
  assert.equal(manifest.cache, undefined);
  assert.equal(typeof manifest.doctor_check_count, 'number');
  assert.ok(manifest.doctor_check_count > 0);
  assert.equal(manifest.checks.slice(0, manifest.doctor_check_count).every((check) => check.cached === undefined), true);
  assert.match(manifest.source_tree_sha, /^[0-9a-f]{64}$/);
  assert.match(manifest.config_sha256, /^[0-9a-f]{64}$/);
  assert.equal(typeof manifest.checks.find((check) => check.name === 'ok').cached, 'undefined');

  writeFileSync(join(root, 'docs', 'guide.md'), '# updated guide\n');
  writeFileSync(join(root, 'state-machine-evidence', 'acceptance', 'x', 'acceptance.yaml'), 'schema_version: 1\nacceptance: {}\n');
  writeFileSync(join(root, 'README.md'), '# updated readme\n');
  commitAll(root, 'docs and evidence only');
  assert.equal(sourceTreeSha(root, parsed), firstSource);
  assert.equal(configSha256(root), firstConfig);
  writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 2;\n');
  commitAll(root, 'change source');
  const nextSource = sourceTreeSha(root, parsed);
  assert.notEqual(nextSource, firstSource);
  writeConfig(root, { ...config, features: { ...config.features, demo: { ...config.features.demo, description: 'changed' } } });
  commitAll(root, 'change config');
  assert.notEqual(configSha256(root), firstConfig);
  assert.notEqual(sourceTreeSha(root, parseVerifyConfig(readFileSync(join(root, 'verify.config.json'), 'utf8'))), nextSource);
});

test('run --reuse reuses a pass for docs-only commits, requires --allow-cached and misses on source changes', async (t) => {
  const config = {
    schemaVersion: 2,
    doctor: { lint: false },
    features: {
      demo: {
        finishCondition: 'demo passes and counts executions',
        checks: [{ name: 'demo-check', run: countCommand() }],
      },
    },
  };
  const root = makeRepo(t, config);
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(join(root, 'docs', 'a.md'), '# a\n');
  commitAll(root, 'docs dir');
  const initial = await spawnPfk(['verify', 'run', '--feature', 'demo', '--json'], { cwd: root });
  assert.equal(initial.code, 0, initial.stderr);
  const first = JSON.parse(initial.stdout);
  assert.equal(first.cached, false);
  assert.equal(readCount(root), 1);

  writeFileSync(join(root, 'docs', 'a.md'), '# a changed\n');
  mkdirSync(join(root, 'state-machine-evidence', 'acceptance', 'demo'), { recursive: true });
  writeFileSync(join(root, 'state-machine-evidence', 'acceptance', 'demo', 'acceptance.yaml'), 'schema_version: 1\n');
  writeFileSync(join(root, 'README.md'), '# docs commit\n');
  commitAll(root, 'docs and evidence commit');
  const reused = await spawnPfk(['verify', 'run', '--feature', 'demo', '--reuse', '--allow-cached', '--json'], { cwd: root });
  assert.equal(reused.code, 0, reused.stderr);
  const second = JSON.parse(reused.stdout);
  assert.equal(second.verdict, 'pass');
  assert.equal(second.cached, true);
  assert.equal(second.cache.mode, 'reuse');
  assert.equal(second.cache.hit, true);
  assert.equal(second.cache.source_manifest, '.task/evidence/' + first.run_id + '/manifest.json');
  assert.equal(second.cache.source_run_id, first.run_id);
  assert.equal(second.cache.source_git_sha, first.git_sha);
  assert.equal(second.git_sha, git(root, 'rev-parse', 'HEAD'));
  assert.notEqual(second.git_sha, first.git_sha);
  assert.equal(second.source_tree_sha, first.source_tree_sha);
  assert.equal(second.config_sha256, first.config_sha256);
  const cachedCheck = second.checks.find((check) => check.name === 'demo-check');
  assert.equal(cachedCheck.status, 'pass');
  assert.equal(cachedCheck.cached, true);
  assert.ok(second.artifacts.some((artifact) => artifact.path.endsWith('-demo-check.log')));
  assert.equal(second.checks.find((check) => check.name === 'node >= 20.12').cached, undefined);
  assert.equal(readCount(root), 1);

  writeFileSync(join(root, 'README.md'), '# docs commit without allow\n');
  commitAll(root, 'another docs commit');
  const refused = await spawnPfk(['verify', 'run', '--feature', 'demo', '--reuse', '--json'], { cwd: root });
  assert.equal(refused.code, 2, refused.stderr);
  const third = JSON.parse(refused.stdout);
  assert.equal(third.verdict, 'inconclusive');
  assert.equal(third.cached, true);
  assert.equal(third.cache.hit, true);
  assert.match(third.error, /allow-cached/);
  assert.equal(readCount(root), 1);

  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'change.ts'), 'export const x = 1;\n');
  commitAll(root, 'source change');
  const missed = await spawnPfk(['verify', 'run', '--feature', 'demo', '--reuse', '--allow-cached', '--json'], { cwd: root });
  assert.equal(missed.code, 0, missed.stderr);
  const fourth = JSON.parse(missed.stdout);
  assert.equal(fourth.verdict, 'pass');
  assert.equal(fourth.cached, false);
  assert.equal(fourth.cache.mode, 'reuse');
  assert.equal(fourth.cache.hit, false);
  assert.match(fourth.cache.reason, /源树与配置匹配/);
  assert.equal(fourth.source_tree_sha === first.source_tree_sha, false);
  assert.equal(readCount(root), 2);

  const usage = await spawnPfk(['verify', 'run', '--feature', 'demo', '--allow-cached'], { cwd: root });
  assert.equal(usage.code, 2);
  assert.match(usage.stderr, /--allow-cached/);
  const both = await spawnPfk(['verify', 'run', '--feature', 'demo', '--cache', '--reuse'], { cwd: root });
  assert.equal(both.code, 2);
});

test('content-addressed cache only stores passes and misses on input, env, lockfile, artifact or source-manifest changes', async (t) => {
  const baseConfig = {
    schemaVersion: 2,
    doctor: { lint: false },
    features: {
      cached: {
        finishCondition: 'cached feature writes proof',
        checks: [{ name: 'cached-check', run: proofCountCommand() }],
        inputs: ['src/**'],
        env: { APP_MODE: 'a' },
        artifacts: ['.task/proof.txt'],
      },
      failing: {
        finishCondition: 'failing feature is never cached',
        checks: [{ name: 'fail-check', run: 'echo boom >&2; exit 1' }],
        inputs: ['src/**'],
      },
    },
  };
  const root = makeRepo(t, baseConfig);
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 1;\n');
  writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ name: 'fixture', lockfileVersion: 3 }) + '\n');
  commitAll(root, 'source and lockfile');

  const firstRun = await spawnPfk(['verify', 'run', '--feature', 'cached', '--cache', '--json'], { cwd: root });
  assert.equal(firstRun.code, 0, firstRun.stderr);
  const first = JSON.parse(firstRun.stdout);
  assert.equal(first.verdict, 'pass');
  assert.equal(first.cached, false);
  assert.equal(first.cache.mode, 'cache');
  assert.equal(first.cache.hit, false);
  assert.match(first.cache.key, /^[0-9a-f]{64}$/);
  const components = first.cache.components;
  assert.equal(components.feature, 'cached');
  assert.equal(components.env_keys.length, 1);
  assert.equal(components.env_keys[0], 'APP_MODE');
  assert.match(components.env_digest, /^[0-9a-f]{64}$/);
  assert.equal(components.platform, process.platform);
  assert.equal(components.arch, process.arch);
  assert.equal(components.node, process.version);
  assert.match(components.pfk, /^\d+\.\d+\.\d+$/);
  assert.equal(components.config_sha256, first.config_sha256);
  assert.deepEqual(components.inputs_globs, ['src/**']);
  assert.match(components.inputs_digest, /^[0-9a-f]{64}$/);
  assert.deepEqual(components.lockfiles.map((entry) => entry.path), ['package-lock.json']);
  assert.match(components.lockfiles_digest, /^[0-9a-f]{64}$/);
  assert.equal(components.commands.length, 1);
  assert.equal(components.commands[0].name, 'cached-check');
  assert.match(components.commands_digest, /^[0-9a-f]{64}$/);
  const entryFile = join(root, '.task', 'cache', 'v1', first.cache.key + '.json');
  assert.ok(existsSync(entryFile));
  const entry = JSON.parse(readFileSync(entryFile, 'utf8'));
  assert.equal(entry.source_manifest, '.task/evidence/' + first.run_id + '/manifest.json');
  assert.equal(entry.source_run_id, first.run_id);
  assert.equal(entry.feature, 'cached');
  assert.equal(readCount(root), 1);

  const refused = await spawnPfk(['verify', 'run', '--feature', 'cached', '--cache', '--json'], { cwd: root });
  assert.equal(refused.code, 2, refused.stderr);
  const second = JSON.parse(refused.stdout);
  assert.equal(second.verdict, 'inconclusive');
  assert.equal(second.cached, true);
  assert.equal(second.cache.hit, true);
  assert.equal(second.cache.key, first.cache.key);
  assert.equal(second.cache.source_manifest, '.task/evidence/' + first.run_id + '/manifest.json');
  assert.deepEqual(second.cache.components, components);
  assert.equal(second.checks.find((check) => check.name === 'cached-check').cached, true);
  assert.match(second.error, /allow-cached/);
  assert.equal(readCount(root), 1);

  const allowed = await spawnPfk(['verify', 'run', '--feature', 'cached', '--cache', '--allow-cached', '--json'], { cwd: root });
  assert.equal(allowed.code, 0, allowed.stderr);
  const third = JSON.parse(allowed.stdout);
  assert.equal(third.verdict, 'pass');
  assert.equal(third.cached, true);
  assert.equal(third.cache.source_manifest, '.task/evidence/' + first.run_id + '/manifest.json');
  assert.equal(readCount(root), 1);

  writeFileSync(join(root, 'docs.md'), '# docs\n');
  commitAll(root, 'docs only stays cached');
  const docsHit = await spawnPfk(['verify', 'run', '--feature', 'cached', '--cache', '--allow-cached', '--json'], { cwd: root });
  assert.equal(docsHit.code, 0, docsHit.stderr);
  assert.equal(JSON.parse(docsHit.stdout).cached, true);
  assert.equal(readCount(root), 1);

  writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 2;\n');
  commitAll(root, 'change input');
  const inputMiss = await spawnPfk(['verify', 'run', '--feature', 'cached', '--cache', '--allow-cached', '--json'], { cwd: root });
  assert.equal(inputMiss.code, 0, inputMiss.stderr);
  const fourth = JSON.parse(inputMiss.stdout);
  assert.equal(fourth.cached, false);
  assert.equal(fourth.cache.hit, false);
  assert.notEqual(fourth.cache.key, first.cache.key);
  assert.equal(readCount(root), 2);

  writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ name: 'fixture', lockfileVersion: 3, changed: true }) + '\n');
  commitAll(root, 'change lockfile');
  const lockMiss = await spawnPfk(['verify', 'run', '--feature', 'cached', '--cache', '--allow-cached', '--json'], { cwd: root });
  assert.equal(lockMiss.code, 0, lockMiss.stderr);
  const fifth = JSON.parse(lockMiss.stdout);
  assert.equal(fifth.cached, false);
  assert.notEqual(fifth.cache.key, fourth.cache.key);
  assert.equal(readCount(root), 3);

  writeConfig(root, {
    ...baseConfig,
    features: {
      ...baseConfig.features,
      cached: { ...baseConfig.features.cached, env: { APP_MODE: 'b' } },
    },
  });
  commitAll(root, 'change env');
  const envMiss = await spawnPfk(['verify', 'run', '--feature', 'cached', '--cache', '--allow-cached', '--json'], { cwd: root });
  assert.equal(envMiss.code, 0, envMiss.stderr);
  const sixth = JSON.parse(envMiss.stdout);
  assert.equal(sixth.cached, false);
  assert.notEqual(sixth.cache.key, fifth.cache.key);
  assert.notEqual(sixth.cache.components.env_digest, components.env_digest);
  assert.equal(readCount(root), 4);

  rmSync(join(root, '.task', 'proof.txt'), { force: true });
  const artifactMiss = await spawnPfk(['verify', 'run', '--feature', 'cached', '--cache', '--allow-cached', '--json'], { cwd: root });
  assert.equal(artifactMiss.code, 0, artifactMiss.stderr);
  const seventh = JSON.parse(artifactMiss.stdout);
  assert.equal(seventh.cached, false);
  assert.equal(seventh.cache.hit, false);
  assert.match(seventh.cache.reason, /artifact/);
  assert.equal(existsSync(join(root, '.task', 'proof.txt')), true);
  assert.equal(readCount(root), 5);

  const hitAgain = await spawnPfk(['verify', 'run', '--feature', 'cached', '--cache', '--allow-cached', '--json'], { cwd: root });
  assert.equal(hitAgain.code, 0, hitAgain.stderr);
  const eighth = JSON.parse(hitAgain.stdout);
  assert.equal(eighth.cached, true);
  assert.equal(eighth.cache.source_manifest, '.task/evidence/' + seventh.run_id + '/manifest.json');
  assert.equal(readCount(root), 5);

  rmSync(join(root, seventh.summary.replace(/summary\.md$/, 'manifest.json')), { force: true });
  const missingSource = await spawnPfk(['verify', 'run', '--feature', 'cached', '--cache', '--allow-cached', '--json'], { cwd: root });
  assert.equal(missingSource.code, 0, missingSource.stderr);
  const ninth = JSON.parse(missingSource.stdout);
  assert.equal(ninth.cached, false);
  assert.equal(ninth.cache.hit, false);
  assert.match(ninth.cache.reason, /manifest/);
  assert.equal(readCount(root), 6);

  const failing = await spawnPfk(['verify', 'run', '--feature', 'failing', '--cache', '--json'], { cwd: root });
  assert.equal(failing.code, 1, failing.stderr);
  const failed = JSON.parse(failing.stdout);
  assert.equal(failed.verdict, 'fail');
  assert.equal(failed.cached, false);
  assert.equal(failed.cache.hit, false);
  const cacheDir = join(root, '.task', 'cache', 'v1');
  const entries = existsSync(cacheDir) ? readdirSync(cacheDir) : [];
  for (const name of entries) {
    const parsed = JSON.parse(readFileSync(join(cacheDir, name), 'utf8'));
    assert.notEqual(parsed.feature, 'failing');
  }

  const plain = await spawnPfk(['verify', 'run', '--feature', 'cached', '--json'], { cwd: root });
  assert.equal(plain.code, 0, plain.stderr);
  const fresh = JSON.parse(plain.stdout);
  assert.equal(fresh.cached, false);
  assert.equal(fresh.cache, undefined);
  assert.equal(readCount(root), 7);
});

test('verify plan --changed reports selection, fingerprints, unmapped features and config drift', async (t) => {
  const config = {
    schemaVersion: 2,
    doctor: { lint: false },
    paths: {
      ignore: ['docs/**'],
      rules: [{ pattern: 'shared/**', features: ['alpha', 'beta'] }],
    },
    features: {
      alpha: { finishCondition: 'alpha passes', checks: [{ name: 'a', run: 'echo a' }], paths: ['src/**'] },
      beta: { finishCondition: 'beta passes', checks: [{ name: 'b', run: 'echo b' }], paths: ['src/**'] },
      gamma: { finishCondition: 'gamma passes', checks: [{ name: 'g', run: 'echo g' }] },
    },
  };
  const root = makeRepo(t, config);
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, 'docs'), { recursive: true });
  mkdirSync(join(root, 'shared'), { recursive: true });
  writeFileSync(join(root, 'src', 'a.ts'), 'a\n');
  writeFileSync(join(root, 'docs', 'a.md'), 'doc\n');
  writeFileSync(join(root, 'shared', 's.ts'), 'shared\n');
  commitAll(root, 'add mapped files');

  const initial = await spawnPfk(['verify', 'plan', '--json'], { cwd: root });
  assert.equal(initial.code, 0, initial.stderr);
  const initialPlan = JSON.parse(initial.stdout);
  assert.equal(initialPlan.changed, false);
  assert.deepEqual(initialPlan.features, ['alpha', 'beta', 'gamma']);
  assert.deepEqual(initialPlan.unmappedFeatures, ['gamma']);
  assert.equal(initialPlan.drift, null);
  assert.match(initialPlan.config_sha256, /^[0-9a-f]{64}$/);
  assert.match(initialPlan.source_tree_sha, /^[0-9a-f]{64}$/);

  const changed = await spawnPfk(['verify', 'plan', '--changed', '--base', 'HEAD~1', '--head', 'HEAD', '--json'], { cwd: root });
  assert.equal(changed.code, 0, changed.stderr);
  const changedPlan = JSON.parse(changed.stdout);
  assert.equal(changedPlan.changed, true);
  assert.deepEqual(changedPlan.features, ['alpha', 'beta']);
  assert.equal(changedPlan.fallbackAll, false);
  assert.deepEqual(changedPlan.ignored, ['docs/a.md']);
  assert.deepEqual(changedPlan.unmatched, []);
  assert.equal(changedPlan.paths.length, 3);
  assert.deepEqual(changedPlan.unmappedFeatures, ['gamma']);
  assert.equal(changedPlan.rules.length, 3);

  const checkUnmapped = await spawnPfk(['verify', 'plan', '--changed', '--base', 'HEAD~1', '--head', 'HEAD', '--check'], { cwd: root });
  assert.equal(checkUnmapped.code, 1);
  assert.match(checkUnmapped.stderr, /未映射到任何路径规则/);

  writeFileSync(join(root, 'other.txt'), 'x\n');
  commitAll(root, 'unmatched path');
  const fallback = await spawnPfk(['verify', 'plan', '--changed', '--base', 'HEAD~1', '--head', 'HEAD', '--json'], { cwd: root });
  assert.equal(fallback.code, 0, fallback.stderr);
  const fallbackPlan = JSON.parse(fallback.stdout);
  assert.equal(fallbackPlan.fallbackAll, true);
  assert.deepEqual(fallbackPlan.features, ['alpha', 'beta', 'gamma']);
  assert.deepEqual(fallbackPlan.unmatched, ['other.txt']);
  const fallbackCheck = await spawnPfk(['verify', 'plan', '--changed', '--base', 'HEAD~1', '--head', 'HEAD', '--check', '--json'], { cwd: root });
  assert.equal(fallbackCheck.code, 1);
  assert.ok(JSON.parse(fallbackCheck.stdout).problems.some((line) => line.includes('回退为全部')));

  const run = await spawnPfk(['verify', 'run', '--feature', 'alpha', '--json'], { cwd: root });
  assert.equal(run.code, 0, run.stderr);
  const runManifest = JSON.parse(run.stdout);
  const aligned = await spawnPfk(['verify', 'plan', '--json'], { cwd: root });
  const alignedPlan = JSON.parse(aligned.stdout);
  assert.equal(alignedPlan.drift.latest_manifest, '.task/evidence/' + runManifest.run_id + '/manifest.json');
  assert.equal(alignedPlan.drift.config_changed, false);
  assert.equal(alignedPlan.drift.latest_config_sha256, runManifest.config_sha256);
  assert.equal(alignedPlan.source_tree_sha, runManifest.source_tree_sha);
  const mappedConfig = {
    ...config,
    features: {
      alpha: config.features.alpha,
      beta: config.features.beta,
      gamma: { ...config.features.gamma, paths: ['gamma/**'] },
    },
  };
  writeConfig(root, mappedConfig);
  commitAll(root, 'map gamma');
  const mapped = await spawnPfk(['verify', 'plan', '--json'], { cwd: root });
  const mappedPlan = JSON.parse(mapped.stdout);
  assert.deepEqual(mappedPlan.unmappedFeatures, []);
  assert.equal(mappedPlan.drift.config_changed, true);
  assert.ok(mappedPlan.problems.some((line) => line.includes('配置漂移')));
  const driftCheck = await spawnPfk(['verify', 'plan', '--check'], { cwd: root });
  assert.equal(driftCheck.code, 1);
  assert.match(driftCheck.stderr, /配置漂移/);
  const run2 = await spawnPfk(['verify', 'run', '--feature', 'alpha', '--json'], { cwd: root });
  assert.equal(run2.code, 0, run2.stderr);
  const freshCheck = await spawnPfk(['verify', 'plan', '--check'], { cwd: root });
  assert.equal(freshCheck.code, 0, freshCheck.stderr);
  assert.equal(JSON.parse(run2.stdout).config_sha256, mappedPlan.config_sha256);

  const onlyDocs = await spawnPfk(['verify', 'plan', '--changed', '--base', 'HEAD~1', '--head', 'HEAD', '--json'], { cwd: root });
  assert.equal(onlyDocs.code, 0, onlyDocs.stderr);
  assert.ok(Array.isArray(JSON.parse(onlyDocs.stdout).features));

  const badBase = await spawnPfk(['verify', 'plan', '--changed', '--base', 'no-such-ref', '--json'], { cwd: root });
  assert.equal(badBase.code, 2);
  const badUsage = await spawnPfk(['verify', 'plan', '--base', 'HEAD~1'], { cwd: root });
  assert.equal(badUsage.code, 2);
  const extra = await spawnPfk(['verify', 'plan', '--dry-run'], { cwd: root });
  assert.equal(extra.code, 2);
});

test('init adds the .task/cache ignore rule and stays insensitive to its presence', async (t) => {
  const project = mkdtempSync(join(tmpdir(), 'pfk-r2-init-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  writeFileSync(join(project, '.gitignore'), 'node_modules/\n.task/\n');
  const first = await spawnPfk(['init', project, '--json'], { cwd: project });
  assert.equal(first.code, 0, first.stderr);
  const outcome = JSON.parse(first.stdout);
  assert.ok(outcome.evidenceIgnore.added.includes('.task/cache/'));
  const lines = readFileSync(join(project, '.gitignore'), 'utf8').split('\n');
  assert.ok(lines.includes('.task/'));
  assert.ok(lines.includes('.task/cache/'));
  const again = await spawnPfk(['init', project, '--json'], { cwd: project });
  assert.equal(again.code, 0, again.stderr);
  assert.equal(JSON.parse(again.stdout).evidenceIgnore.status, 'unchanged');
  const newProject = mkdtempSync(join(tmpdir(), 'pfk-r2-init2-'));
  t.after(() => rmSync(newProject, { recursive: true, force: true }));
  const fresh = await spawnPfk(['init', newProject, '--json'], { cwd: newProject });
  assert.equal(fresh.code, 0, fresh.stderr);
  const freshLines = readFileSync(join(newProject, '.gitignore'), 'utf8').split('\n');
  assert.ok(freshLines.includes('.task/'));
  assert.ok(freshLines.includes('.task/cache/'));
});
