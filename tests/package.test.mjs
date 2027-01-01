import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { VERSION } from '../src/version.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const bundledCli = join(root, 'dist', 'cli.js');
const packageName = '@yakuzaryo/project-framework-kit';

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? root,
    encoding: 'utf8',
    env: { ...process.env, ...(options.env ?? {}) },
    timeout: options.timeout ?? 120000,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return { code: result.status ?? 1, stdout: String(result.stdout ?? ''), stderr: String(result.stderr ?? '') };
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

test('package manifest is publishable as a scoped npm package and stays in sync', () => {
  const pkg = readJson(join(root, 'package.json'));
  assert.equal(pkg.name, packageName);
  assert.equal(pkg.version, VERSION);
  assert.equal(Object.hasOwn(pkg, 'private'), false);
  assert.deepEqual(pkg.bin, { pfk: 'dist/cli.js' });
  assert.deepEqual(pkg.files, ['dist/cli.js', '.agents/skills', 'templates', 'assets']);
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
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  assert.match(readme, /npm install -g @yakuzaryo\/project-framework-kit/);
  assert.match(readme, /npx @yakuzaryo\/project-framework-kit/);
});

test('npm pack ships the CLI bundle, builtin skills, templates and fonts only', () => {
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
    '.agents/skills/no-comment-lint/SKILL.md',
    '.agents/skills/state-machine-evidence/SKILL.md',
    '.agents/skills/ui-evidence/SKILL.md',
    'templates/AGENTS.md',
    'templates/verify.config.json',
    'templates/PULL_REQUEST_TEMPLATE.md',
    'assets/fonts/NotoSansCJKsc-Regular.otf',
    'assets/fonts/NotoSansCJKsc-Bold.otf',
    'assets/fonts/DejaVuSansMono.ttf',
    'assets/fonts/LICENSE-NotoSansCJK.txt',
    'assets/fonts/LICENSE-DejaVu.txt',
  ]) {
    assert.ok(files.has(required), '缺少打包文件: ' + required);
  }
  for (const prefix of ['state-machine-evidence/', 'tests/', 'src/', 'scripts/', '.github/']) {
    assert.equal([...files].some((file) => file.startsWith(prefix)), false, '不应打包仓库开发目录: ' + prefix);
  }
});

test('built dist/cli.js runs without SEA assets and renders with package fonts and wasm', (t) => {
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
  assert.equal(init.skills.written.length, 4);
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
