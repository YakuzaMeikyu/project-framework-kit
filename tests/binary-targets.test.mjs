import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { VERSION } from '../src/version.ts';
import { MAX_RELEASE_BYTES, RELEASE_BASELINE_BYTES, binaryFileName, binaryTargets } from '../scripts/binary-targets.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workflow = YAML.parse(readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8'));
const readme = readFileSync(join(root, 'README.md'), 'utf8');

test('binary targets cover Linux, macOS and Windows on x64 and arm64', () => {
  assert.deepEqual(binaryTargets.map((entry) => entry.target), ['linux-x64', 'linux-arm64', 'darwin-x64', 'darwin-arm64', 'win-x64', 'win-arm64']);
  assert.equal(new Set(binaryTargets.map((entry) => entry.os)).size, binaryTargets.length);
  const runnerPrefix = { linux: 'ubuntu-', darwin: 'macos-', win: 'windows-' };
  for (const entry of binaryTargets) {
    assert.ok(entry.os.startsWith(runnerPrefix[entry.target.split('-')[0]]), entry.target + ' 需要对应平台运行器: ' + entry.os);
    if (entry.target.endsWith('-arm64')) {
      assert.equal(/intel|x64|amd64/.test(entry.os), false, entry.target + ' 需要 arm64 运行器: ' + entry.os);
    }
  }
  assert.equal(binaryFileName('linux-x64'), 'pfk-linux-x64');
  assert.equal(binaryFileName('linux-arm64'), 'pfk-linux-arm64');
  assert.equal(binaryFileName('darwin-x64'), 'pfk-darwin-x64');
  assert.equal(binaryFileName('darwin-arm64'), 'pfk-darwin-arm64');
  assert.equal(binaryFileName('win-x64'), 'pfk-win-x64.cmd');
  assert.equal(binaryFileName('win-arm64'), 'pfk-win-arm64.cmd');
  assert.equal(MAX_RELEASE_BYTES, Math.floor(Math.min(RELEASE_BASELINE_BYTES['linux-x64'], RELEASE_BASELINE_BYTES['win-x64']) / 100));
});

test('binary launch scripts stay under 1/100 of the v0.3.0 release assets', () => {
  const host = (process.platform === 'win32' ? 'win' : process.platform) + '-' + process.arch;
  const build = spawnSync(process.execPath, [join(root, 'scripts', 'build-binary.mjs'), '--target', host], { cwd: root, encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  const file = join(root, 'dist', 'bin', binaryFileName(host));
  const size = statSync(file).size;
  assert.ok(size <= MAX_RELEASE_BYTES, '启动器体积 ' + size + ' 超过 1/100 上限 ' + MAX_RELEASE_BYTES);
  const text = readFileSync(file, 'utf8');
  assert.match(text, host.startsWith('win-') ? /^@echo off\r?\n/ : /^#!\/bin\/sh\n/);
  assert.match(text, /@yakuzaryo\/project-framework-kit/);
  assert.match(text, /0\.\d+\.\d+/);
});

test('release launcher runs an installed npm package cache outside the source checkout', { skip: process.platform === 'win32' }, (t) => {
  const host = (process.platform === 'win32' ? 'win' : process.platform) + '-' + process.arch;
  const build = spawnSync(process.execPath, [join(root, 'scripts', 'build-binary.mjs'), '--target', host], { cwd: root, encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  const temp = mkdtempSync(join(tmpdir(), 'pfk-launcher-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const packedDir = join(temp, 'packed');
  mkdirSync(packedDir);
  const pack = spawnSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', packedDir], { cwd: root, encoding: 'utf8' });
  assert.equal(pack.status, 0, pack.stderr);
  const filename = JSON.parse(pack.stdout)[0].filename;
  const cacheBase = join(temp, 'cache');
  const cache = join(cacheBase, 'cli', VERSION);
  const install = spawnSync('npm', ['install', '--prefix', cache, '--no-audit', '--no-fund', '--silent', '--ignore-scripts', join(packedDir, filename)], { cwd: root, encoding: 'utf8' });
  assert.equal(install.status, 0, install.stderr);
  const launcherDir = join(temp, 'bin');
  mkdirSync(launcherDir);
  const launcher = join(launcherDir, binaryFileName(host));
  copyFileSync(join(root, 'dist', 'bin', binaryFileName(host)), launcher);
  chmodSync(launcher, 0o755);
  const result = spawnSync(launcher, ['--version'], { cwd: temp, encoding: 'utf8', env: { ...process.env, PFK_CACHE_DIR: cacheBase, PFK_DEV_CLI: '' } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'pfk ' + VERSION);
});

test('CI builds, smoke tests and uploads every target binary on its own runner', () => {
  const binaries = workflow.jobs.binaries;
  assert.equal(binaries['runs-on'], '${{ matrix.os }}');
  assert.deepEqual(binaries.strategy.matrix.include, binaryTargets);
  const runs = binaries.steps.map((step) => step.run ?? '').join('\n');
  assert.match(runs, /node scripts\/build-binary\.mjs --target \$\{\{ matrix\.target \}\}/);
  assert.match(runs, /node scripts\/smoke-binary\.mjs --target \$\{\{ matrix\.target \}\}/);
  const upload = binaries.steps.find((step) => String(step.uses ?? '').startsWith('actions/upload-artifact@'));
  assert.equal(upload.with.name, 'pfk-${{ matrix.target }}');
  assert.equal(upload.with.path, 'dist/bin/pfk-${{ matrix.target }}*');
});

test('release verifies and publishes every target binary on v* tags and main pushes', () => {
  const release = workflow.jobs.release;
  assert.match(release.if, /startsWith\(github\.ref, 'refs\/tags\/v'\)/);
  assert.match(release.if, /github\.event_name == 'push'/);
  assert.match(release.if, /github\.ref == 'refs\/heads\/main'/);
  assert.equal(release.needs, 'binaries');
  const resolveIndex = release.steps.findIndex((step) => step.id === 'release');
  assert.ok(resolveIndex >= 0, 'release 需要解析 package.json 版本并检查已有 Release');
  const resolve = release.steps[resolveIndex];
  assert.match(resolve.run, /require\('\.\/package\.json'\)\.version/);
  assert.match(resolve.run, /tag="v\$version"/);
  assert.match(resolve.run, /GITHUB_REF_TYPE" == "tag"/);
  assert.match(resolve.run, /gh release view "\$tag"/);
  const downloadIndex = release.steps.findIndex((step) => String(step.uses ?? '').startsWith('actions/download-artifact@'));
  assert.ok(downloadIndex >= 0, 'release 需要下载 binaries 产出的 artifact');
  assert.equal(release.steps[downloadIndex].with.pattern, 'pfk-*');
  assert.equal(release.steps[downloadIndex].with.path, 'dist/release');
  assert.equal(release.steps[downloadIndex].with['merge-multiple'], true);
  const checkIndex = release.steps.findIndex((step) => (step.run ?? '').includes('node scripts/check-release-assets.mjs dist/release'));
  const publishIndex = release.steps.findIndex((step) => (step.run ?? '').includes('gh release create'));
  assert.ok(checkIndex >= 0, 'release 需要校验资产齐全');
  assert.ok(publishIndex > checkIndex, 'release 需要先校验再发布');
  assert.equal(release.steps[checkIndex].if, "steps.release.outputs.published == 'false'");
  assert.equal(release.steps[publishIndex].if, "steps.release.outputs.published == 'false'");
  const publish = release.steps[publishIndex];
  assert.match(publish.run, /dist\/release\/pfk-\*/);
  assert.match(publish.run, /tag="\${{ steps\.release\.outputs\.tag }}"/);
  assert.match(publish.run, /git ls-remote --exit-code --tags origin "refs\/tags\/\$tag"/);
  assert.match(publish.run, /--target "\$GITHUB_SHA"/);
  assert.match(publish.run, /release \$tag already exists/);
  const parityIndex = release.steps.findIndex((step) => step.name === 'verify npm version matches release');
  assert.ok(parityIndex > publishIndex, 'release 需要在创建 Release 后校验 npm 版本一致');
  const parity = release.steps[parityIndex].run;
  assert.match(parity, /npm view "\$spec" version/);
  assert.match(parity, /"\$published" != "\$version"/);
  assert.match(parity, /与 Release v\$version 不一致/);
  for (const entry of binaryTargets) {
    assert.ok(readme.includes('`' + binaryFileName(entry.target) + '`'), 'README 缺少平台启动器说明: ' + binaryFileName(entry.target));
  }
});

test('release asset guard requires exactly the supported target binaries', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pfk-release-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = join(root, 'scripts', 'check-release-assets.mjs');
  const run = () => spawnSync(process.execPath, [script, dir], { cwd: root, encoding: 'utf8' });
  let result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /缺少发布资产/);
  for (const entry of binaryTargets) writeFileSync(join(dir, binaryFileName(entry.target)), 'launcher');
  result = run();
  assert.equal(result.status, 0);
  assert.match(result.stdout, /发布资产完整/);
  const linux = join(dir, binaryFileName('linux-x64'));
  writeFileSync(linux, 'x'.repeat(MAX_RELEASE_BYTES + 1));
  result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /超过体积上限/);
  writeFileSync(linux, 'launcher');
  writeFileSync(join(dir, 'pfk-freebsd-x64'), 'launcher');
  result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /意外的发布资产/);
});

test('smoke test script rejects targets outside the supported matrix', () => {
  const result = spawnSync(process.execPath, [join(root, 'scripts', 'smoke-binary.mjs'), '--target', 'freebsd-x64'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /不支持的目标/);
});
