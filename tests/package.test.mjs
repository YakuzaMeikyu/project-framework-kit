import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { VERSION } from '../src/version.ts';
import { FONT_ASSETS, downloadFontBuffers } from '../src/assets.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const bundledCli = join(root, 'dist', 'cli.js');
const packageName = '@yakuzaryo/project-framework-kit';
const NPM_PACKED_BASELINE = 11072161;
const NPM_PACKED_LIMIT = Math.floor(NPM_PACKED_BASELINE / 100);

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? root,
    encoding: 'utf8',
    env: { ...process.env, ...(options.env ?? {}) },
    timeout: options.timeout ?? 120000,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  return { code: result.status ?? 1, stdout: String(result.stdout ?? ''), stderr: String(result.stderr ?? '') };
}

function runAsync(command, args, options = {}) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? root,
      env: { ...process.env, ...(options.env ?? {}) },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      rejectRun(new Error('命令超时: ' + command));
    }, options.timeout ?? 120000);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) => {
      clearTimeout(timeout);
      rejectRun(error);
    });
    child.on('close', (code) => {
      clearTimeout(timeout);
      resolveRun({ code: code ?? 1, stdout, stderr });
    });
  });
}

function expectOk(result, label) {
  if (result.code !== 0) {
    throw new Error(label + ' 失败（exit ' + result.code + '）\nstdout: ' + result.stdout + '\nstderr: ' + result.stderr);
  }
  return result;
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

function buildBundle() {
  expectOk(run(process.execPath, [join(root, 'scripts', 'build.mjs')]), '构建 npm bundle');
  assert.ok(existsSync(bundledCli));
}

function closeServer(server) {
  return new Promise((resolveClose) => {
    server.close(() => resolveClose());
  });
}

async function startFontServer(t, transform = (name, data) => data) {
  const requests = [];
  const server = createServer((request, response) => {
    const name = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname.replace(/^\//, ''));
    const asset = FONT_ASSETS.find((entry) => entry.file === name);
    const file = join(root, 'assets', 'fonts', name);
    if (!asset || !existsSync(file)) {
      response.statusCode = 404;
      response.end('missing');
      return;
    }
    requests.push(name);
    response.setHeader('content-type', 'application/octet-stream');
    response.end(transform(name, readFileSync(file)));
  });
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  t.after(() => closeServer(server));
  const address = server.address();
  return { server, requests, baseUrl: 'http://127.0.0.1:' + address.port + '/' };
}

test('package manifest is publishable as a scoped npm package and stays in sync', () => {
  const pkg = readJson(join(root, 'package.json'));
  assert.equal(pkg.name, packageName);
  assert.equal(pkg.version, VERSION);
  assert.equal(Object.hasOwn(pkg, 'private'), false);
  assert.deepEqual(pkg.bin, { pfk: 'dist/cli.js' });
  assert.deepEqual(pkg.files, ['dist/cli.js', '.agents/skills', 'templates']);
  assert.equal(pkg.scripts.prepack, 'npm run build');
  assert.equal(pkg.publishConfig.access, 'public');
  assert.equal(pkg.publishConfig.registry, 'https://registry.npmjs.org');
  assert.equal(pkg.repository.url, 'git+https://github.com/YakuzaMeikyu/project-framework-kit.git');
  assert.equal(pkg.homepage, 'https://github.com/YakuzaMeikyu/project-framework-kit#readme');
  assert.equal(pkg.bugs.url, 'https://github.com/YakuzaMeikyu/project-framework-kit/issues');
  assert.equal(pkg.license, 'SEE LICENSE IN LICENSE');
  assert.match(pkg.engines.node, />=20\.12\.0/);
  const lock = readJson(join(root, 'package-lock.json'));
  assert.equal(lock.name, packageName);
  assert.equal(lock.version, VERSION);
  assert.equal(lock.packages[''].name, packageName);
  assert.equal(lock.packages[''].version, VERSION);
  const workflow = YAML.parse(readFileSync(join(root, '.github', 'workflows', 'publish.yml'), 'utf8'));
  assert.deepEqual(workflow.on.push.branches, ['main']);
  assert.deepEqual(workflow.on.push.tags, ['v*']);
  assert.equal(Object.hasOwn(workflow.on, 'workflow_dispatch'), true);
  assert.equal(workflow.permissions.contents, 'read');
  assert.equal(workflow.permissions['id-token'], 'write');
  const steps = workflow.jobs.npm.steps;
  const tagCheckIndex = steps.findIndex((step) => step.name === 'check tag matches package version');
  const publishIndex = steps.findIndex((step) => step.name === 'publish to npm');
  assert.ok(tagCheckIndex >= 0, '缺少版本校验步骤');
  assert.ok(publishIndex > tagCheckIndex, '需要先校验版本再发布');
  const tagCheck = steps[tagCheckIndex].run;
  assert.match(tagCheck, /GITHUB_REF_TYPE/);
  assert.match(tagCheck, /test "v\$version" = "\$GITHUB_REF_NAME"/);
  assert.match(tagCheck, /GITHUB_REF" != "refs\/heads\/main"/);
  const npmSteps = steps.slice(0, publishIndex).map((step) => step.run ?? '').join('\n');
  for (const command of ['npm ci', 'npm run lint', 'npm run typecheck', 'npm test']) {
    assert.ok(npmSteps.includes(command), '发布前缺少构建门: ' + command);
  }
  const publish = steps[publishIndex];
  assert.equal(publish.env.NPM_TOKEN, '${{ secrets.NPM_TOKEN }}');
  assert.equal(Object.hasOwn(publish.env, 'NODE_AUTH_TOKEN'), false);
  assert.match(publish.run, /NODE_AUTH_TOKEN/);
  assert.match(publish.run, /if \[ -n "\$NPM_TOKEN" \]/);
  assert.match(publish.run, /npm view "\$spec" version/);
  assert.match(publish.run, /npm publish --access public --provenance/);
  const verifyIndex = steps.findIndex((step) => step.name === 'verify published version');
  assert.ok(verifyIndex > publishIndex, '需要在发布后校验 npm 注册表版本与 pfk --version');
  const verifyStep = steps[verifyIndex].run;
  assert.match(verifyStep, /npm view "\$spec" version/);
  assert.match(verifyStep, /"\$published" != "\$version"/);
  assert.match(verifyStep, /npx --yes --registry=https:\/\/registry\.npmjs\.org "\$spec" --version/);
  assert.match(verifyStep, /"pfk \$version"/);
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  assert.match(readme, /npm install -g @yakuzaryo\/project-framework-kit/);
  assert.match(readme, /npx @yakuzaryo\/project-framework-kit/);
});

test('npm pack ships only the CLI bundle, builtin skills and templates and is 100x smaller', () => {
  buildBundle();
  const packed = JSON.parse(expectOk(run(npm, ['pack', '--dry-run', '--json', '--ignore-scripts']), 'npm pack --dry-run').stdout)[0];
  assert.equal(packed.name, packageName);
  assert.equal(packed.version, VERSION);
  const files = new Set(packed.files.map((file) => file.path));
  for (const required of [
    'dist/cli.js',
    'package.json',
    'README.md',
    'LICENSE',
    '.agents/skills/verify/SKILL.md',
    '.agents/skills/verify/references/verify-detail.md',
    '.agents/skills/no-comment-lint/SKILL.md',
    '.agents/skills/no-comment-lint/references/scan-rules.md',
    '.agents/skills/state-machine-evidence/SKILL.md',
    '.agents/skills/state-machine-evidence/references/contract.md',
    '.agents/skills/ui-evidence/SKILL.md',
    '.agents/skills/ui-evidence/references/evidence-cli.md',
    'templates/AGENTS.md',
    'templates/verify.config.json',
    'templates/PULL_REQUEST_TEMPLATE.md',
  ]) {
    assert.ok(files.has(required), '缺少打包文件: ' + required);
  }
  for (const prefix of ['assets/', 'state-machine-evidence/', 'tests/', 'src/', 'scripts/', '.github/']) {
    assert.equal([...files].some((file) => file.startsWith(prefix)), false, '不应打包仓库开发目录: ' + prefix);
  }
  assert.ok(packed.size * 100 <= NPM_PACKED_BASELINE, 'npm 包体积 ' + packed.size + ' 应不超过 0.3.0（' + NPM_PACKED_BASELINE + ' bytes）的 1/100，即 ' + NPM_PACKED_LIMIT + ' bytes');
});

test('built dist/cli.js runs from source checkout and renders with repo fonts and wasm', (t) => {
  buildBundle();
  const version = expectOk(run(process.execPath, [bundledCli, '--version']), 'bundle --version');
  assert.equal(version.stdout.trim(), 'pfk ' + VERSION);
  const versionJson = JSON.parse(expectOk(run(process.execPath, [bundledCli, 'version', '--json']), 'bundle version --json').stdout);
  assert.deepEqual(versionJson, { name: 'pfk', product: 'project-framework-kit', version: VERSION });
  const skills = JSON.parse(expectOk(run(process.execPath, [bundledCli, 'skills', 'list', '--json']), 'bundle skills list').stdout);
  assert.deepEqual(skills.map((skill) => skill.name), ['no-comment-lint', 'state-machine-evidence', 'ui-evidence', 'verify']);
  const temp = mkdtempSync(join(tmpdir(), 'pfk-bundle-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const project = join(temp, 'proj');
  const init = JSON.parse(expectOk(run(process.execPath, [bundledCli, 'init', project, '--json']), 'bundle init').stdout);
  assert.equal(init.skills.written.length, 8);
  assert.equal(init.agents, 'written');
  assert.equal(init.verifyConfig, 'written');
  assert.equal(init.prTemplate, 'written');
  assert.equal(readFileSync(join(project, 'AGENTS.md'), 'utf8'), readFileSync(join(root, 'templates', 'AGENTS.md'), 'utf8'));
  assert.match(readFileSync(join(project, '.agents', 'skills', 'verify', 'SKILL.md'), 'utf8'), /^---\nname: verify\n/);
  const acceptanceRoot = join(temp, 'acceptance');
  const demoDir = join(acceptanceRoot, 'demo');
  mkdirSync(demoDir, { recursive: true });
  const definition = join(demoDir, 'acceptance.yaml');
  writeFileSync(definition, [
    'schema_version: 1',
    'acceptance:',
    '  kind: feature',
    '  id: demo',
    '  title: npm bundle',
    'machines:',
    '  - id: flow',
    '    title: flow',
    '    initial: a',
    '    states:',
    '      - id: a',
    '        label: A',
    '      - id: b',
    '        label: B',
    '    transitions:',
    '      - from: a',
    '        to: b',
    '        event: go',
    '',
  ].join('\n'));
  expectOk(run(process.execPath, [bundledCli, 'state-machine', 'render', definition, '--root', acceptanceRoot]), 'bundle state-machine render');
  const evidence = readJson(join(demoDir, 'evidence.json'));
  assert.equal(evidence.acceptance.id, 'demo');
  assert.equal(sha256(readFileSync(join(demoDir, 'flow.png'))), evidence.machines[0].png.sha256);
  assert.equal(sha256(readFileSync(join(demoDir, 'flow.svg'))), evidence.machines[0].svg.sha256);
});

test('font buffers download on demand, verify SHA-256 and reuse the cache', async (t) => {
  const { requests, baseUrl } = await startFontServer(t);
  const cache = mkdtempSync(join(tmpdir(), 'pfk-font-cache-'));
  t.after(() => rmSync(cache, { recursive: true, force: true }));
  const first = await downloadFontBuffers(baseUrl, cache);
  assert.equal(first.length, FONT_ASSETS.length);
  for (const asset of FONT_ASSETS) assert.ok(existsSync(join(cache, asset.file)), '缺少字体缓存: ' + asset.file);
  assert.equal(requests.length, FONT_ASSETS.length);
  const second = await downloadFontBuffers(baseUrl, cache);
  assert.equal(second.length, FONT_ASSETS.length);
  assert.equal(requests.length, FONT_ASSETS.length);
});

test('font download rejects hash mismatches and does not cache corrupt files', async (t) => {
  const { baseUrl } = await startFontServer(t, (name, data) => (name === 'DejaVuSansMono.ttf' ? Buffer.from('corrupt-font') : data));
  const cache = mkdtempSync(join(tmpdir(), 'pfk-font-bad-'));
  t.after(() => rmSync(cache, { recursive: true, force: true }));
  await assert.rejects(() => downloadFontBuffers(baseUrl, cache), /SHA-256 校验失败/);
  assert.equal(existsSync(join(cache, 'DejaVuSansMono.ttf')), false);
});

test('bundled CLI downloads fonts when package fonts are absent and reuses them offline', async (t) => {
  buildBundle();
  const temp = mkdtempSync(join(tmpdir(), 'pfk-installed-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  mkdirSync(join(temp, 'dist'), { recursive: true });
  copyFileSync(bundledCli, join(temp, 'dist', 'cli.js'));
  copyFileSync(join(root, 'package.json'), join(temp, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(temp, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const acceptanceRoot = join(temp, 'acceptance');
  const demoDir = join(acceptanceRoot, 'demo');
  mkdirSync(demoDir, { recursive: true });
  const definition = join(demoDir, 'acceptance.yaml');
  writeFileSync(definition, [
    'schema_version: 1',
    'acceptance:',
    '  kind: feature',
    '  id: demo',
    '  title: 字体按需下载',
    'machines:',
    '  - id: flow',
    '    title: 字体缓存',
    '    initial: a',
    '    states:',
    '      - id: a',
    '        label: 草稿',
    '      - id: b',
    '        label: 完成',
    '    transitions:',
    '      - from: a',
    '        to: b',
    '        event: 渲染',
    '',
  ].join('\n'));
  const { server, requests, baseUrl } = await startFontServer(t);
  const cache = join(temp, 'cache');
  const render = () => runAsync(process.execPath, [join(temp, 'dist', 'cli.js'), 'state-machine', 'render', definition, '--root', acceptanceRoot], {
    env: { PFK_FONT_BASE_URL: baseUrl, PFK_CACHE_DIR: cache, PFK_FONT_DIR: '' },
  });
  expectOk(await render(), 'installed package render');
  for (const asset of FONT_ASSETS) assert.ok(existsSync(join(cache, 'fonts', VERSION, asset.file)), '缺少下载字体: ' + asset.file);
  assert.ok(requests.length >= FONT_ASSETS.length);
  await closeServer(server);
  expectOk(await render(), 'installed package offline render');
  const evidence = readJson(join(demoDir, 'evidence.json'));
  assert.equal(evidence.acceptance.id, 'demo');
  const png = readFileSync(join(demoDir, 'flow.png'));
  assert.equal(sha256(png), evidence.machines[0].png.sha256);
});
