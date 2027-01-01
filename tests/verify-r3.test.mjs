import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pfkRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

function makeRepo(t, config) {
  const root = mkdtempSync(join(tmpdir(), 'pfk-r3-'));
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

test('manifest slims pass checks, stores finish condition hash/ref, keeps failure excerpt and reads legacy manifests', async (t) => {
  const finish = 'pass check writes evidence and fail check fails with excerpt';
  const config = {
    schemaVersion: 2,
    doctor: { lint: false },
    features: {
      ok: {
        finishCondition: finish,
        checks: [{ name: 'ok', run: 'echo ok > .task/ok.txt' }],
        artifacts: ['.task/ok.txt'],
      },
      bad: {
        finishCondition: 'bad must expose failure excerpt and log',
        checks: [{ name: 'boom', run: 'echo boom-error >&2; exit 3' }],
      },
    },
  };
  const root = makeRepo(t, config);
  const pass = await spawnPfk(['verify', 'run', '--feature', 'ok', '--json'], { cwd: root });
  assert.equal(pass.code, 0, pass.stderr);
  const manifest = JSON.parse(pass.stdout);
  assert.equal(manifest.schema_version, 2);
  assert.equal(manifest.finish_condition, undefined);
  assert.equal(manifest.finish_condition_sha256, sha256(finish));
  assert.equal(manifest.finish_condition_ref, 'verify.config.json#features.ok.finishCondition');
  assert.equal(manifest.artifact_policy.max_files_per_directory, 50);
  assert.equal(manifest.artifact_policy.max_bytes_per_directory, 50 * 1024 * 1024);
  assert.equal(manifest.artifact_policy.stream_hash_threshold_bytes, 1024 * 1024);
  assert.equal(manifest.artifact_policy.log_artifacts, true);
  for (const check of manifest.checks) {
    for (const key of Object.keys(check)) {
      assert.ok(['name', 'status', 'durationMs', 'stages'].includes(key), 'unexpected pass check key ' + key);
    }
  }
  const summary = readFileSync(join(root, manifest.summary), 'utf8');
  assert.ok(summary.includes(finish));

  const failed = await spawnPfk(['verify', 'run', '--feature', 'bad', '--json'], { cwd: root });
  assert.equal(failed.code, 1);
  const failManifest = JSON.parse(failed.stdout);
  const failCheck = failManifest.checks.find((check) => check.name === 'boom');
  assert.equal(failCheck.status, 'fail');
  assert.equal(failCheck.exitCode, 3);
  assert.match(failCheck.excerpt, /boom-error/);
  assert.ok(failCheck.log);
  assert.ok(existsSync(join(root, failCheck.log)));

  const brief = await spawnPfk(['verify', 'latest', '--json'], { cwd: root });
  assert.equal(brief.code, 1);
  const briefJson = JSON.parse(brief.stdout);
  assert.equal(briefJson.feature, 'bad');
  assert.equal(briefJson.checks.fail, 1);
  assert.equal(briefJson.checks.skip, 0);
  assert.ok(briefJson.checks.pass >= 1);
  assert.equal(briefJson.checks.total, briefJson.checks.pass + 1);
  assert.equal(briefJson.failed[0].name, 'boom');
  assert.equal(briefJson.failed[0].exitCode, 3);
  const full = await spawnPfk(['verify', 'latest', '--full', '--json'], { cwd: root });
  const fullJson = JSON.parse(full.stdout);
  assert.ok(Array.isArray(fullJson.manifest.checks));
  assert.equal(fullJson.finish_condition, 'bad must expose failure excerpt and log');
  const legacyBrief = await spawnPfk(['verify', 'latest', '--brief'], { cwd: root });
  assert.equal(legacyBrief.code, 1);
  assert.match(legacyBrief.stdout, /FAIL boom — exit 3: boom-error/);

  const legacyDir = join(root, '.task', 'evidence', '20000101-000000-legacy');
  mkdirSync(legacyDir, { recursive: true });
  writeFileSync(join(legacyDir, 'manifest.json'), JSON.stringify({
    schema_version: 1,
    run_id: '20000101-000000-legacy',
    feature: 'ok',
    git_sha: 'abc',
    verdict: 'pass',
    exit_code: 0,
    finish_condition: 'legacy finish condition text',
    checks: [{ name: 'legacy', status: 'pass', detail: 'legacy detail', durationMs: 1, log: '.task/evidence/20000101-000000-legacy/checks/01-legacy.log' }],
  }, null, 2) + '\n');
  writeFileSync(join(root, '.task', 'verify', 'latest.json'), JSON.stringify({
    run_id: '20000101-000000-legacy',
    feature: 'ok',
    git_sha: 'abc',
    manifest: '.task/evidence/20000101-000000-legacy/manifest.json',
    verdict: 'pass',
    exit_code: 0,
    at: new Date().toISOString(),
  }, null, 2) + '\n');
  const legacyJson = JSON.parse((await spawnPfk(['verify', 'latest', '--json'], { cwd: root })).stdout);
  assert.equal(legacyJson.finish_condition, 'legacy finish condition text');
  assert.equal(legacyJson.checks.pass, 1);
  const legacyFull = await spawnPfk(['verify', 'latest', '--full'], { cwd: root });
  assert.equal(legacyFull.code, 0);
  assert.match(legacyFull.stdout, /finish_condition: legacy finish condition text/);
  assert.match(legacyFull.stdout, /PASS legacy/);
});

test('artifact policy limits directories, streams big file hashes and can omit log artifacts', async (t) => {
  const config = {
    schemaVersion: 2,
    doctor: { lint: false },
    features: {
      artifacts: {
        finishCondition: 'artifact thresholds are enforced and recorded',
        checks: [{
          name: 'write',
          run: "node -e \"const fs=require('node:fs');fs.mkdirSync('.task/dir',{recursive:true});fs.writeFileSync('.task/big.bin','0123456789');fs.writeFileSync('.task/dir/a.txt','a');fs.writeFileSync('.task/dir/b.txt','b');fs.writeFileSync('.task/dir/c.txt','c')\"",
        }],
        artifacts: ['.task/big.bin', '.task/dir'],
      },
      nolog: {
        finishCondition: 'log artifacts can be disabled by config',
        checks: [{ name: 'noop', run: 'echo done' }],
        logArtifacts: false,
      },
    },
  };
  const root = makeRepo(t, config);
  const run = await spawnPfk(['verify', 'run', '--feature', 'artifacts', '--json'], {
    cwd: root,
    env: { PFK_ARTIFACT_MAX_FILES: '2', PFK_ARTIFACT_STREAM_HASH_BYTES: '4' },
  });
  assert.equal(run.code, 0, run.stderr);
  const manifest = JSON.parse(run.stdout);
  assert.equal(manifest.artifact_policy.max_files_per_directory, 2);
  assert.equal(manifest.artifact_policy.stream_hash_threshold_bytes, 4);
  const big = manifest.artifacts.find((artifact) => artifact.path === '.task/big.bin');
  assert.equal(big.streamed, true);
  assert.equal(big.sha256, sha256('0123456789'));
  assert.equal(big.bytes, 10);
  assert.ok(existsSync(join(root, big.evidence)));
  const dirFiles = manifest.artifacts.filter((artifact) => artifact.path.startsWith('.task/dir/') && !artifact.truncated);
  assert.deepEqual(dirFiles.map((artifact) => artifact.path), ['.task/dir/a.txt', '.task/dir/b.txt']);
  for (const artifact of dirFiles) assert.equal(artifact.sha256, sha256(artifact.path.endsWith('a.txt') ? 'a' : 'b'));
  const truncated = manifest.artifacts.find((artifact) => artifact.path === '.task/dir' && artifact.truncated);
  assert.ok(truncated);
  assert.equal(truncated.directory, true);
  assert.ok(manifest.artifacts.some((artifact) => artifact.path.includes('/checks/')));

  const noLog = await spawnPfk(['verify', 'run', '--feature', 'artifacts', '--no-log-artifacts', '--json'], { cwd: root });
  assert.equal(noLog.code, 0, noLog.stderr);
  const noLogManifest = JSON.parse(noLog.stdout);
  assert.equal(noLogManifest.artifact_policy.log_artifacts, false);
  assert.ok(!noLogManifest.artifacts.some((artifact) => artifact.path.includes('/checks/') || artifact.path.endsWith('doctor.json')));
  const logDir = join(root, '.task', 'evidence', noLogManifest.run_id, 'checks');
  assert.ok(existsSync(logDir));
  assert.ok(readdirSync(logDir).some((name) => name.endsWith('.log')));

  const configNoLog = await spawnPfk(['verify', 'run', '--feature', 'nolog', '--json'], { cwd: root });
  assert.equal(configNoLog.code, 0, configNoLog.stderr);
  const configNoLogManifest = JSON.parse(configNoLog.stdout);
  assert.equal(configNoLogManifest.artifact_policy.log_artifacts, false);
  assert.equal(configNoLogManifest.artifacts.length, 0);
});

test('verify prune keeps newest N, current latest and most recent pass without deleting them', async (t) => {
  const config = {
    schemaVersion: 2,
    doctor: { lint: false },
    features: {
      ok: { finishCondition: 'ok passes', checks: [{ name: 'ok', run: 'echo ok' }] },
      bad: { finishCondition: 'bad fails', checks: [{ name: 'bad', run: 'exit 1' }] },
    },
  };
  const root = makeRepo(t, config);
  for (const [feature, expected] of [['ok', 0], ['ok', 0], ['bad', 1], ['ok', 0], ['bad', 1]]) {
    const run = await spawnPfk(['verify', 'run', '--feature', feature, '--json'], { cwd: root });
    assert.equal(run.code, expected, run.stderr);
  }
  const evidenceBefore = readdirSync(join(root, '.task', 'evidence')).sort();
  assert.equal(evidenceBefore.length, 5);
  const dry = await spawnPfk(['verify', 'prune', '--keep', '0', '--dry-run', '--json'], { cwd: root });
  assert.equal(dry.code, 0, dry.stderr);
  const dryJson = JSON.parse(dry.stdout);
  assert.equal(dryJson.dry_run, true);
  assert.equal(dryJson.deleted.length, 3);
  assert.equal(dryJson.kept.length, 2);
  assert.ok(dryJson.protected.latest);
  assert.ok(dryJson.protected.pass);
  assert.equal(readdirSync(join(root, '.task', 'evidence')).length, 5);

  const pruned = await spawnPfk(['verify', 'prune', '--keep', '0', '--json'], { cwd: root });
  assert.equal(pruned.code, 0, pruned.stderr);
  const prunedJson = JSON.parse(pruned.stdout);
  assert.equal(prunedJson.deleted.length, 3);
  assert.ok(prunedJson.reclaimed_bytes > 0);
  assert.deepEqual(readdirSync(join(root, '.task', 'evidence')).sort(), prunedJson.kept.sort());
  const latest = JSON.parse(readFileSync(join(root, '.task', 'verify', 'latest.json'), 'utf8'));
  assert.ok(prunedJson.kept.includes(latest.run_id));
  const keptManifests = prunedJson.kept.map((runId) => JSON.parse(readFileSync(join(root, '.task', 'evidence', runId, 'manifest.json'), 'utf8')));
  assert.ok(keptManifests.some((manifest) => manifest.verdict === 'pass'));
  assert.ok(keptManifests.some((manifest) => manifest.verdict === 'fail'));
  const badKeep = await spawnPfk(['verify', 'prune', '--keep', 'abc'], { cwd: root });
  assert.equal(badKeep.code, 2);
});

test('doctor enforces configured documentation byte budgets', async (t) => {
  const config = {
    schemaVersion: 2,
    doctor: { lint: false },
    budgets: { agents: 8, readme: 4, skills: 10 },
    features: { ok: { finishCondition: 'ok', checks: [{ name: 'ok', run: 'echo ok' }] } },
  };
  const root = makeRepo(t, config);
  writeFileSync(join(root, 'AGENTS.md'), 'agents rule\n');
  mkdirSync(join(root, '.agents', 'skills', 'verify'), { recursive: true });
  writeFileSync(join(root, '.agents', 'skills', 'verify', 'SKILL.md'), 'verify skill\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'docs');
  const failed = await spawnPfk(['verify', 'doctor', '--json'], { cwd: root });
  assert.equal(failed.code, 2);
  const failedJson = JSON.parse(failed.stdout);
  const failedCheck = failedJson.checks.find((check) => check.name === '文档字节预算');
  assert.ok(failedCheck);
  assert.equal(failedCheck.status, 'fail');
  assert.match(failedCheck.detail, /AGENTS\.md/);
  assert.match(failedCheck.detail, /README\.md/);
  assert.match(failedCheck.detail, /skills\/SKILL\.md/);

  const nextConfig = { ...config, budgets: { agents: 1000, readme: 1000, skills: 1000 } };
  writeFileSync(join(root, 'verify.config.json'), JSON.stringify(nextConfig, null, 2) + '\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'raise budgets');
  const passed = await spawnPfk(['verify', 'doctor', '--json'], { cwd: root });
  assert.equal(passed.code, 0, passed.stderr);
  const passedJson = JSON.parse(passed.stdout);
  const passedCheck = passedJson.checks.find((check) => check.name === '文档字节预算');
  assert.equal(passedCheck.status, 'pass');
  assert.match(passedCheck.detail, /AGENTS\.md 12\/1000 B/);
});

test('context selects skills by ticket type and emits config summary and manifest digest', async (t) => {
  const config = {
    schemaVersion: 2,
    doctor: { lint: false },
    budgets: { readme: 1000 },
    features: { ok: { finishCondition: 'ok passes', checks: [{ name: 'ok', run: 'echo ok' }] } },
  };
  const root = makeRepo(t, config);
  writeFileSync(join(root, 'AGENTS.md'), '# agents rule\n');
  for (const [name, text] of [['verify', 'verify skill\n'], ['no-comment-lint', 'lint skill\n'], ['state-machine-evidence', 'state skill\n'], ['ui-evidence', 'ui skill\n']]) {
    mkdirSync(join(root, '.agents', 'skills', name), { recursive: true });
    writeFileSync(join(root, '.agents', 'skills', name, 'SKILL.md'), text);
  }
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'skills');
  const run = await spawnPfk(['verify', 'run', '--feature', 'ok', '--json'], { cwd: root });
  assert.equal(run.code, 0, run.stderr);

  const ui = await spawnPfk(['context', '--type', 'ui', '--json'], { cwd: root });
  assert.equal(ui.code, 0, ui.stderr);
  const uiJson = JSON.parse(ui.stdout);
  assert.equal(uiJson.type, 'ui');
  assert.equal(uiJson.agents.content, '# agents rule\n');
  assert.deepEqual(uiJson.skills.map((skill) => skill.name), ['verify', 'no-comment-lint', 'ui-evidence']);
  assert.equal(uiJson.config.features.ok.checks[0], 'ok');
  assert.equal(uiJson.manifest.found, true);
  assert.equal(uiJson.manifest.verdict, 'pass');
  assert.ok(uiJson.manifest.checks.pass >= 1);
  assert.equal(uiJson.manifest.checks.fail, 0);
  assert.ok(uiJson.manifest.finish_condition_sha256);

  const code = JSON.parse((await spawnPfk(['context', '--type', 'code', '--json'], { cwd: root })).stdout);
  assert.deepEqual(code.skills.map((skill) => skill.name), ['verify', 'no-comment-lint', 'state-machine-evidence']);
  const docs = JSON.parse((await spawnPfk(['context', '--type', 'docs', '--json'], { cwd: root })).stdout);
  assert.deepEqual(docs.skills.map((skill) => skill.name), ['verify', 'no-comment-lint']);
  const all = JSON.parse((await spawnPfk(['context', '--type', 'all', '--json'], { cwd: root })).stdout);
  assert.deepEqual(all.skills.map((skill) => skill.name), ['verify', 'no-comment-lint', 'state-machine-evidence', 'ui-evidence']);
  const text = await spawnPfk(['context', '--type', 'docs'], { cwd: root });
  assert.equal(text.code, 0);
  assert.match(text.stdout, /## AGENTS\.md/);
  assert.match(text.stdout, /## Skill: verify/);
  assert.match(text.stdout, /## verify\.config\.json 摘要/);
  assert.match(text.stdout, /## 最新 manifest digest/);
  assert.match(text.stdout, /checks: \d+ pass \/ 0 fail \/ 0 skip/);
  assert.match(text.stdout, /context_bytes: \d+/);
  assert.equal(text.stdout.includes('## Skill: ui-evidence'), false);
  const bad = await spawnPfk(['context', '--type', 'nope'], { cwd: root });
  assert.equal(bad.code, 2);
});
