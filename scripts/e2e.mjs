import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bin = join(root, 'dist', 'bin', process.platform === 'win32' ? 'pfk.cmd' : 'pfk');
const e2eDir = join(root, '.task', 'e2e');

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? root,
    encoding: 'utf8',
    env: { ...process.env, ...(options.env ?? {}) },
    timeout: options.timeout ?? 120000,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
    shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(command),
  });
  if (result.error) throw result.error;
  return { code: result.status ?? 1, stdout: String(result.stdout ?? ''), stderr: String(result.stderr ?? '') };
}

function pfk(args, options = {}) {
  return run(bin, args, options);
}

function expectOk(result, label) {
  if (result.code !== 0) {
    throw new Error(label + ' 失败（exit ' + result.code + '）\nstdout: ' + result.stdout + '\nstderr: ' + result.stderr);
  }
  return result;
}

function expectCode(result, code, label) {
  if (result.code !== code) {
    throw new Error(label + ' 期望 exit ' + code + '，实际 ' + result.code + '\nstdout: ' + result.stdout + '\nstderr: ' + result.stderr);
  }
  return result;
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

function git(cwd, args) {
  const result = run('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd });
  if (result.code !== 0) throw new Error('git ' + args.join(' ') + ' 失败: ' + result.stderr + result.stdout);
  return result.stdout.trim();
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

async function waitForPidFile(file, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(file)) {
      const pid = Number(readFileSync(file, 'utf8').trim());
      if (Number.isInteger(pid) && pid > 0) return pid;
    }
    await sleep(25);
  }
  throw new Error('等待 pid 文件超时: ' + file);
}

function spawnPfkAsync(args, options = {}) {
  const child = spawn(bin, args, {
    cwd: options.cwd ?? root,
    env: { ...process.env, ...(options.env ?? {}) },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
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

const EVIDENCE_IGNORE_PATTERNS = [
  '.task/',
  '.task/cache/',
  'state-machine-evidence/acceptance/**/*.png',
  'state-machine-evidence/acceptance/**/*.svg',
  'state-machine-evidence/acceptance/**/index.html',
  'state-machine-evidence/acceptance/index.html',
  'docs/evidence/**/*.png',
  'docs/evidence/**/*.jpg',
  'docs/evidence/**/*.jpeg',
  'docs/evidence/**/*.webp',
  'docs/evidence/**/*.gif',
];

function e2eSkills() {
  const project = join(e2eDir, 'skills-proj');
  rmSync(project, { recursive: true, force: true });
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'e2e-project', scripts: { test: 'echo existing' } }, null, 2) + '\n');
  writeFileSync(join(project, '.gitignore'), 'node_modules/\n');
  const init = JSON.parse(expectOk(pfk(['init', project, '--json']), 'init').stdout);
  assert.equal(init.skills.written.length, 8);
  assert.equal(init.skills.conflicts.length, 0);
  assert.equal(init.agents, 'written');
  assert.equal(init.verifyConfig, 'written');
  assert.equal(init.prTemplate, 'written');
  assert.equal(init.evidenceIgnore.status, 'updated');
  assert.deepEqual(init.evidenceIgnore.added, EVIDENCE_IGNORE_PATTERNS);
  assert.equal(init.npmScripts.status, 'updated');
  assert.deepEqual(init.npmScripts.added.sort(), ['lint', 'state-machine', 'verify']);
  const pkg = readJson(join(project, 'package.json'));
  assert.equal(pkg.scripts.test, 'echo existing');
  assert.equal(pkg.scripts.verify, 'pfk verify');
  assert.equal(pkg.scripts.lint, 'pfk lint');
  assert.equal(pkg.scripts['state-machine'], 'pfk state-machine');
  const gitignore = readFileSync(join(project, '.gitignore'), 'utf8');
  assert.equal(gitignore, 'node_modules/\n' + EVIDENCE_IGNORE_PATTERNS.join('\n') + '\n');
  for (const name of ['verify', 'no-comment-lint', 'state-machine-evidence', 'ui-evidence']) {
    const generated = readFileSync(join(project, '.agents', 'skills', name, 'SKILL.md'), 'utf8');
    assert.equal(generated, readFileSync(join(root, '.agents', 'skills', name, 'SKILL.md'), 'utf8'));
    const references = readdirSync(join(root, '.agents', 'skills', name, 'references'));
    assert.ok(references.length >= 1);
    for (const reference of references) {
      assert.equal(
        readFileSync(join(project, '.agents', 'skills', name, 'references', reference), 'utf8'),
        readFileSync(join(root, '.agents', 'skills', name, 'references', reference), 'utf8'),
      );
    }
  }
  const generatedUiSkill = readFileSync(join(project, '.agents', 'skills', 'ui-evidence', 'SKILL.md'), 'utf8');
  assert.match(generatedUiSkill, /仅当改动涉及动效或动画反馈.*GIF/);
  assert.match(generatedUiSkill, /纯静态前端改动.*不需要 GIF/);
  assert.match(generatedUiSkill, /GUI 样式与动画效果更新不需要状态机证据/);
  assert.match(generatedUiSkill, /PR 保留原有改动内容/);
  assert.match(generatedUiSkill, /改动效果不需要文字描述/);
  assert.match(generatedUiSkill, /Before\/After 动画性能指标/);
  assert.match(generatedUiSkill, /证据图片与 GIF 不入 git/);
  assert.match(generatedUiSkill, /PR 描述\/评论附件/);
  assert.match(generatedUiSkill, /--attach/);
  assert.match(generatedUiSkill, /\.gitignore/);
  assert.match(generatedUiSkill, /PR 附件链接/);
  assert.match(generatedUiSkill, /pfk evidence doctor/);
  assert.match(generatedUiSkill, /pfk evidence start/);
  assert.match(generatedUiSkill, /pfk evidence act/);
  assert.match(generatedUiSkill, /pfk evidence record/);
  assert.match(generatedUiSkill, /pfk evidence gif/);
  assert.match(generatedUiSkill, /pfk evidence metrics/);
  assert.match(generatedUiSkill, /pfk evidence stop/);
  assert.match(generatedUiSkill, /pfk evidence template readme\|steps\|seed/);
  assert.match(generatedUiSkill, /PFK_CHROME/);
  const generatedStateMachineSkill = readFileSync(join(project, '.agents', 'skills', 'state-machine-evidence', 'SKILL.md'), 'utf8');
  assert.match(generatedStateMachineSkill, /功能更新或修复（GUI 样式与动画效果更新除外）/);
  assert.match(generatedStateMachineSkill, /GUI 样式与动画效果更新不需要状态机证据/);
  assert.match(generatedStateMachineSkill, /证据图片不入 git/);
  assert.match(generatedStateMachineSkill, /--attach/);
  assert.match(generatedStateMachineSkill, /README\.md/);
  assert.equal(readFileSync(join(project, 'AGENTS.md'), 'utf8'), readFileSync(join(root, 'templates', 'AGENTS.md'), 'utf8'));
  const generatedAgents = readFileSync(join(project, 'AGENTS.md'), 'utf8');
  assert.match(generatedAgents, /仅当改动涉及动效或动画反馈/);
  assert.match(generatedAgents, /纯静态 UI 改动不需要 GIF/);
  assert.match(generatedAgents, /GUI 样式与动画效果更新不需要状态机证据/);
  assert.match(generatedAgents, /保留原有改动内容/);
  assert.match(generatedAgents, /改动效果不需要文字描述/);
  assert.match(generatedAgents, /PULL_REQUEST_TEMPLATE\.md/);
  assert.match(generatedAgents, /PNG\/SVG\/HTML 不提交进 git/);
  assert.match(generatedAgents, /截图与 GIF 不提交进 git/);
  assert.match(generatedAgents, /README\.md/);
  assert.match(generatedAgents, /pfk evidence doctor/);
  assert.match(generatedAgents, /pfk evidence stop/);
  assert.match(generatedAgents, /pfk evidence template readme\|steps\|seed/);
  const generatedPrTemplate = readFileSync(join(project, '.github', 'PULL_REQUEST_TEMPLATE.md'), 'utf8');
  assert.equal(generatedPrTemplate, readFileSync(join(root, 'templates', 'PULL_REQUEST_TEMPLATE.md'), 'utf8'));
  assert.equal(generatedPrTemplate, readFileSync(join(root, '.github', 'PULL_REQUEST_TEMPLATE.md'), 'utf8'));
  assert.match(generatedPrTemplate, /## 改动内容/);
  assert.match(generatedPrTemplate, /保留原有改动内容/);
  assert.match(generatedPrTemplate, /不要写改动效果的文字描述/);
  assert.match(generatedPrTemplate, /## Before \/ After 与性能指标/);
  assert.match(generatedPrTemplate, /动画性能指标/);
  assert.match(generatedPrTemplate, /PR 附件/);
  assert.match(generatedPrTemplate, /不提交进 git/);
  assert.match(generatedPrTemplate, /README\.md/);
  assert.deepEqual(readJson(join(project, 'verify.config.json')), { schemaVersion: 1, features: {} });
  const again = JSON.parse(expectOk(pfk(['init', project, '--json']), 're-init').stdout);
  assert.equal(again.skills.written.length, 0);
  assert.equal(again.skills.unchanged.length, 8);
  assert.equal(again.agents, 'exists');
  assert.equal(again.verifyConfig, 'exists');
  assert.equal(again.prTemplate, 'exists');
  assert.equal(again.evidenceIgnore.status, 'unchanged');
  assert.deepEqual(again.evidenceIgnore.added, []);
  assert.equal(again.npmScripts.status, 'unchanged');
  const ignoreProj = join(e2eDir, 'skills-ignore-proj');
  rmSync(ignoreProj, { recursive: true, force: true });
  mkdirSync(ignoreProj, { recursive: true });
  const freshInit = JSON.parse(expectOk(pfk(['init', ignoreProj, '--json']), 'init fresh ignore').stdout);
  assert.equal(freshInit.evidenceIgnore.status, 'written');
  assert.deepEqual(freshInit.evidenceIgnore.added, EVIDENCE_IGNORE_PATTERNS);
  assert.equal(readFileSync(join(ignoreProj, '.gitignore'), 'utf8'), EVIDENCE_IGNORE_PATTERNS.join('\n') + '\n');
  const skippedInit = JSON.parse(expectOk(pfk(['init', ignoreProj, '--no-evidence-ignore', '--json']), 'init no evidence ignore').stdout);
  assert.equal(skippedInit.evidenceIgnore.status, 'skipped');
  assert.deepEqual(skippedInit.evidenceIgnore.added, []);
  assert.equal(readFileSync(join(ignoreProj, '.gitignore'), 'utf8'), EVIDENCE_IGNORE_PATTERNS.join('\n') + '\n');
  const target = join(project, '.agents', 'skills', 'verify', 'SKILL.md');
  writeFileSync(target, 'local edit\n');
  const conflict = JSON.parse(expectCode(pfk(['skills', 'install', project, '--json']), 1, 'conflict install').stdout);
  assert.equal(conflict.conflicts.length, 1);
  assert.equal(readFileSync(target, 'utf8'), 'local edit\n');
  const forced = JSON.parse(expectOk(pfk(['skills', 'install', project, '--json', '--skill', 'verify', '--force']), 'force install').stdout);
  assert.equal(forced.written.length, 1);
  assert.match(readFileSync(target, 'utf8'), /^---\nname: verify\n/);
  const list = JSON.parse(expectOk(pfk(['skills', 'list', '--json']), 'skills list').stdout);
  assert.deepEqual(list.map((skill) => skill.name), ['no-comment-lint', 'state-machine-evidence', 'ui-evidence', 'verify']);
  const printed = expectOk(pfk(['skills', 'print', 'state-machine-evidence']), 'skills print');
  assert.match(printed.stdout, /^---\nname: state-machine-evidence\n/);
  assert.match(printed.stdout, /GUI 样式与动画效果更新除外/);
  const printedUi = expectOk(pfk(['skills', 'print', 'ui-evidence']), 'skills print ui-evidence');
  assert.match(printedUi.stdout, /^---\nname: ui-evidence\n/);
  assert.match(printedUi.stdout, /本地采集、本地拼装/);
  assert.match(printedUi.stdout, /仅当改动涉及动效或动画反馈/);
  assert.match(printedUi.stdout, /不需要状态机证据/);
  assert.match(printedUi.stdout, /动画性能指标/);
  assert.match(printedUi.stdout, /证据图片与 GIF 不入 git/);
  assert.match(printedUi.stdout, /--attach/);
  assert.match(printedUi.stdout, /pfk evidence doctor/);
  assert.match(printedUi.stdout, /pfk evidence stop/);
  const printedStateMachine = expectOk(pfk(['skills', 'print', 'state-machine-evidence']), 'skills print state-machine-evidence');
  assert.match(printedStateMachine.stdout, /证据图片不入 git/);
  assert.match(printedStateMachine.stdout, /PR 描述\/评论/);
  assert.match(printedStateMachine.stdout, /--attach/);
  console.log('✔ e2e skills passed: init 生成 4 个内置 skills / AGENTS.md / verify.config.json / PR 模板 / .gitignore 证据忽略规则，含 UI 证据、动画性能、无状态机与证据不入 git 要求，幂等与冲突保护正确');
}

function e2eLint() {
  const fixture = mkdtempSync(join(tmpdir(), 'pfk-e2e-lint-'));
  try {
    writeFileSync(join(fixture, 'clean.ts'), 'export const ok = true;\n');
    writeFileSync(join(fixture, 'dirty.ts'), '// should fail\nexport const bad = 1;\n');
    writeFileSync(join(fixture, 'notes.yaml'), '# should fail\nkey: value\n');
    writeFileSync(join(fixture, 'run.sh'), '#!/usr/bin/env bash\necho "a # b"\n');
    writeFileSync(join(fixture, 'clean.tsx'), 'export const Clean = () => <div title="http://e2e">a / b</div>;\n');
    writeFileSync(join(fixture, 'dirty.tsx'), '// tsx should fail\nexport const Bad = () => <div />;\n');
    writeFileSync(join(fixture, 'dirty.jsx'), '/* jsx should fail */\nexport const Bad = () => <div />;\n');
    writeFileSync(join(fixture, 'dirty.mts'), '// mts should fail\nexport const mts = 1;\n');
    writeFileSync(join(fixture, 'dirty.cts'), '/* cts should fail */\nexport const cts = 1;\n');
    const dirtyJson = JSON.parse(expectCode(pfk(['lint', fixture, '--json']), 1, 'lint dirty fixture').stdout);
    assert.equal(dirtyJson.ok, false);
    assert.deepEqual(dirtyJson.findings.map((finding) => finding.file).sort(), ['dirty.cts', 'dirty.jsx', 'dirty.mts', 'dirty.ts', 'dirty.tsx', 'notes.yaml']);
    assert.deepEqual(dirtyJson.findings.map((finding) => finding.kind).sort(), ['code', 'code', 'code', 'code', 'code', 'yaml']);
    writeFileSync(join(fixture, 'dirty.ts'), 'export const bad = 1;\n');
    writeFileSync(join(fixture, 'notes.yaml'), 'key: value\n');
    writeFileSync(join(fixture, 'dirty.tsx'), 'export const Bad = () => <div />;\n');
    writeFileSync(join(fixture, 'dirty.jsx'), 'export const Bad = () => <div />;\n');
    writeFileSync(join(fixture, 'dirty.mts'), 'export const mts = 1;\n');
    writeFileSync(join(fixture, 'dirty.cts'), 'export const cts = 1;\n');
    const cleanJson = JSON.parse(expectOk(pfk(['lint', fixture, '--json']), 'lint clean fixture').stdout);
    assert.equal(cleanJson.ok, true);
    assert.equal(cleanJson.scanned, 9);
    assert.equal(cleanJson.findings.length, 0);
    const repoLint = expectOk(pfk(['lint', root]), 'lint repository');
    assert.match(repoLint.stdout, /^no-comment lint passed: \d+ files scanned/);
    writeFileSync(join(e2eDir, 'lint-summary.json'), JSON.stringify({ dirty: dirtyJson, clean: cleanJson, repository: repoLint.stdout.trim() }, null, 2) + '\n');
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
  console.log('✔ e2e lint passed: 二进制拒绝 TS/TSX/JSX/MTS/CTS/YAML 注释，允许 shebang 与字符串内 #，仓库扫描通过');
}

function demoAcceptanceYaml() {
  return [
    'schema_version: 1',
    'acceptance:',
    '  kind: feature',
    '  id: demo',
    '  title: CLI 状态机渲染验收',
    '  ref: e2e',
    'machines:',
    '  - id: flow',
    '    title: 从定义到验收证据',
    '    audience: AI 提交者 / 验收者',
    '    initial: draft',
    '    states:',
    '      - id: draft',
    '        label: 草稿',
    '        tone: neutral',
    '      - id: rendered',
    '        label: 已渲染',
    '        tone: success',
    '    transitions:',
    '      - from: draft',
    '        to: rendered',
    '        event: 校验通过',
    '        action: 渲染 PNG 与 SVG',
    '    notes:',
    '      - 同一份定义重复渲染得到相同的 PNG 与 SHA-256。',
    '',
  ].join('\n');
}

async function e2eStateMachine() {
  const accRoot = join(e2eDir, 'acceptance');
  rmSync(accRoot, { recursive: true, force: true });
  const dir = join(accRoot, 'demo');
  mkdirSync(dir, { recursive: true });
  const def = join(dir, 'acceptance.yaml');
  writeFileSync(def, demoAcceptanceYaml());
  const validated = expectOk(pfk(['state-machine', 'validate', def, '--root', accRoot]), 'validate');
  assert.match(validated.stdout, /1 张状态机图/);
  const rendered = expectOk(pfk(['state-machine', 'render', def, '--root', accRoot]), 'render');
  assert.match(rendered.stdout, /flow\.png/);
  const evidence = readJson(join(dir, 'evidence.json'));
  assert.equal(evidence.acceptance.id, 'demo');
  assert.equal(evidence.machines.length, 1);
  const png = readFileSync(join(dir, 'flow.png'));
  const svg = readFileSync(join(dir, 'flow.svg'));
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(sha256(png), evidence.machines[0].png.sha256);
  assert.equal(sha256(svg), evidence.machines[0].svg.sha256);
  assert.ok(evidence.machines[0].png.width > evidence.machines[0].svg.width);
  assert.ok(svg.toString('utf8').includes('已渲染'));
  assert.ok(existsSync(join(dir, 'index.html')));
  assert.ok(existsSync(join(accRoot, 'index.html')));
  expectOk(pfk(['state-machine', 'render', def, '--root', accRoot]), 'rerender');
  assert.equal(sha256(readFileSync(join(dir, 'flow.png'))), evidence.machines[0].png.sha256);
  const renderedJson = expectOk(pfk(['state-machine', 'render', def, '--root', accRoot, '--json']), 'render json');
  const digestLines = renderedJson.stdout.trim().split('\n');
  assert.equal(digestLines.length, 1);
  const digest = JSON.parse(digestLines[0]);
  assert.equal(digest.acceptance.id, 'demo');
  assert.equal(digest.machines[0].id, 'flow');
  assert.deepEqual(digest.machines[0].terminal, ['rendered']);
  assert.equal(digest.artifacts.length, 2);
  const pngDigest = digest.artifacts.find((artifact) => artifact.format === 'png');
  const svgDigest = digest.artifacts.find((artifact) => artifact.format === 'svg');
  assert.equal(pngDigest.sha256, evidence.machines[0].png.sha256);
  assert.equal(svgDigest.sha256, evidence.machines[0].svg.sha256);
  assert.equal(digest.evidence.sha256, sha256(readFileSync(join(dir, 'evidence.json'))));
  assert.equal(digest.source.sha256, sha256(readFileSync(def, 'utf8')));
  assert.equal(digest.totalBytes, pngDigest.bytes + svgDigest.bytes);
  const templateText = expectOk(pfk(['state-machine', 'template', 'feature', '--id', 'e2e-template']), 'template').stdout;
  const templateDir = join(accRoot, 'e2e-template');
  mkdirSync(templateDir, { recursive: true });
  writeFileSync(join(templateDir, 'acceptance.yaml'), templateText);
  expectOk(pfk(['state-machine', 'validate', join(templateDir, 'acceptance.yaml'), '--root', accRoot]), 'validate template');
  const unknownTemplate = expectCode(pfk(['state-machine', 'template', 'nope']), 2, 'template unknown');
  assert.match(unknownTemplate.stderr, /未知模板/);
  const fragDef = join(accRoot, 'frag-demo', 'acceptance.yaml');
  mkdirSync(dirname(fragDef), { recursive: true });
  writeFileSync(fragDef, [
    'schema_version: 1',
    'acceptance:',
    '  kind: feature',
    '  id: frag-demo',
    '  title: 片段复用验收',
    'fragments:',
    '  shared:',
    '    states:',
    '      - id: draft',
    '        label: 草稿',
    '      - id: review',
    '        label: 评审中',
    '        tone: info',
    '    transitions:',
    '      - from: draft',
    '        to: review',
    '        event: 提交评审',
    'machines:',
    '  - id: flow-a',
    '    title: 流程 A',
    '    initial: draft',
    '    fragments: [shared]',
    '    states:',
    '      - id: done-a',
    '        label: 完成 A',
    '        tone: success',
    '    transitions:',
    '      - from: review',
    '        to: done-a',
    '        event: 通过',
    '  - id: flow-b',
    '    title: 流程 B',
    '    initial: draft',
    '    fragments: [shared]',
    '    states:',
    '      - id: done-b',
    '        label: 完成 B',
    '        tone: success',
    '    transitions:',
    '      - from: review',
    '        to: done-b',
    '        event: 通过',
    '',
  ].join('\n'));
  const fragValidated = expectOk(pfk(['state-machine', 'validate', fragDef, '--root', accRoot]), 'validate fragments');
  assert.match(fragValidated.stdout, /2 张状态机图/);
  const fragRendered = expectOk(pfk(['state-machine', 'render', fragDef, '--root', accRoot, '--json']), 'render fragments');
  const fragDigest = JSON.parse(fragRendered.stdout.trim());
  assert.deepEqual(fragDigest.machines.map((machine) => machine.states), [3, 3]);
  const badFragDef = join(accRoot, 'frag-bad', 'acceptance.yaml');
  mkdirSync(dirname(badFragDef), { recursive: true });
  writeFileSync(badFragDef, 'schema_version: 1\nacceptance:\n  kind: feature\n  id: frag-bad\n  title: 坏片段\nmachines:\n  - id: flow\n    title: 流程\n    initial: a\n    fragments: [missing]\n    states:\n      - id: a\n        label: A\n      - id: b\n        label: B\n    transitions:\n      - from: a\n        to: b\n        event: 走\n');
  const badFrag = expectCode(pfk(['state-machine', 'validate', badFragDef, '--root', accRoot]), 1, 'validate bad fragment');
  assert.match(badFrag.stderr, /片段/);
  const bad = join(dir, 'bad.yaml');
  writeFileSync(bad, 'schema_version: 1\nacceptance:\n  kind: feature\n  id: bad\n  title: 坏定义\nmachines:\n  - id: broken\n    title: 坏状态机\n    initial: missing\n    states:\n      - id: a\n        label: A\n      - id: b\n        label: B\n    transitions:\n      - from: a\n        to: b\n        event: 走\n');
  const invalid = expectCode(pfk(['state-machine', 'validate', bad]), 1, 'validate bad');
  assert.match(invalid.stderr, /initial/);
  const outsideDef = join(e2eDir, 'outside.yaml');
  writeFileSync(outsideDef, demoAcceptanceYaml());
  const outside = expectCode(pfk(['state-machine', 'render', outsideDef, '--root', accRoot]), 1, 'render outside root');
  assert.match(outside.stderr, /输入必须位于/);
  const view = await new Promise((resolveView, rejectView) => {
    const child = spawn(bin, ['state-machine', 'view', '--port', '0', '--root', accRoot], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let buffer = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      rejectView(new Error('view 启动超时: ' + buffer + stderr));
    }, 15000);
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const match = /(http:\/\/127\.0\.0\.1:\d+\/)/.exec(buffer);
      if (match) {
        clearTimeout(timer);
        resolveView({ child, url: match[1] });
      }
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      rejectView(error);
    });
    child.on('exit', (code) => {
      if (!/http:\/\/127\.0\.0\.1/.test(buffer)) {
        clearTimeout(timer);
        rejectView(new Error('view 提前退出: ' + code + ' ' + stderr));
      }
    });
  });
  try {
    const home = await fetch(view.url);
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type') ?? '', /text\/html/);
    assert.ok((await home.text()).includes('验收证据静态画廊'));
    const image = await fetch(new URL('demo/flow.png', view.url));
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/png');
    const denied = await fetch(view.url, { method: 'POST' });
    assert.equal(denied.status, 405);
  } finally {
    view.child.kill('SIGTERM');
    await new Promise((resolveExit) => {
      const timer = setTimeout(() => {
        try {
          view.child.kill('SIGKILL');
        } catch {
          void 0;
        }
        resolveExit();
      }, 3000);
      view.child.once('exit', () => {
        clearTimeout(timer);
        resolveExit();
      });
    });
  }
  console.log('✔ e2e state-machine passed: 二进制校验/渲染 PNG+SVG+evidence 可复现，fragments/template/render --json digest 可用，坏定义与越界输入被拒绝，只读预览仅 GET/HEAD');
}

async function e2eVerify() {
  const nodeEval = (code) => "node -e \"eval(Buffer.from('" + Buffer.from(code, 'utf8').toString('base64') + "','base64').toString('utf8'))\"";
  const sleepCmd = (ms) => "node -e \"setTimeout(() => {}, " + ms + ")\"";
  const writeReport = (rel, value) => nodeEval("const fs=require('node:fs');const path=require('node:path');fs.mkdirSync(path.dirname(" + JSON.stringify(rel) + "),{recursive:true});fs.writeFileSync(" + JSON.stringify(rel) + ", " + JSON.stringify(JSON.stringify(value)) + ")");
  const groupScript = (tag) => nodeEval("const fs=require('node:fs');fs.appendFileSync('.task/group.log','start " + tag + " '+Date.now()+String.fromCharCode(10));setTimeout(()=>fs.appendFileSync('.task/group.log','end " + tag + " '+Date.now()+String.fromCharCode(10)),250)");
  const legacyPayload = Buffer.from(JSON.stringify({ steps: [{ name: '旧阶段', status: 'fail', durationMs: 2 }] }), 'utf8').toString('base64');
  const fixture = join(e2eDir, 'verify-repo');
  rmSync(fixture, { recursive: true, force: true });
  mkdirSync(fixture, { recursive: true });
  const init = run('git', ['init', '-q', '-b', 'main'], { cwd: fixture });
  if (init.code !== 0) throw new Error('git init 失败: ' + init.stderr);
  writeFileSync(join(fixture, 'README.md'), '# e2e verify fixture\n');
  const initOut = JSON.parse(expectOk(pfk(['init', fixture, '--json']), 'fixture init').stdout);
  assert.equal(initOut.evidenceIgnore.status, 'written');
  assert.ok(initOut.evidenceIgnore.added.includes('.task/'));
  assert.ok(initOut.evidenceIgnore.added.includes('.task/cache/'));
  assert.ok(readFileSync(join(fixture, '.gitignore'), 'utf8').split('\n').includes('.task/'));
  assert.ok(readFileSync(join(fixture, '.gitignore'), 'utf8').split('\n').includes('.task/cache/'));
  const config = {
    schemaVersion: 1,
    features: {
      demo: {
        finishCondition: 'check 写出 .task/proof.txt 且内容为 ok',
        checks: [{ name: '写出证据', run: 'node -e "const fs=require(\'node:fs\');fs.mkdirSync(\'.task\',{recursive:true});fs.writeFileSync(\'.task/proof.txt\',\'ok\')"' }],
        artifacts: ['.task/proof.txt'],
      },
      legacy: {
        finishCondition: 'v1 配置支持 stageReports 且读取阶段报告',
        checks: [{ name: '阶段报告', run: "node -e \"require('node:fs').writeFileSync('.task/legacy-report.json', Buffer.from('" + legacyPayload + "','base64'))\"" }],
        stageReports: ['.task/legacy-report.json'],
      },
      broken: {
        finishCondition: '失败的检查必须使 verdict=fail',
        checks: [{ name: '故意失败', run: 'node -e "process.exit(3)"' }],
      },
      leaky: {
        finishCondition: '检查产生未忽略文件时不得出现 pass',
        checks: [{ name: '留下未忽略文件', run: 'node -e "require(\'node:fs\').writeFileSync(\'leak.txt\',\'x\')"' }],
      },
      chatty: {
        finishCondition: '默认终端只输出摘要，--verbose 实时透传完整输出',
        checks: [{ name: '大量输出', run: 'node -e "for (let i=0;i<200;i++) console.log(\'noise-line-\'+i); console.log(\'Error: chatty tail marker\')"' }],
      },
      tailfail: {
        finishCondition: '失败 detail 显示尾部错误关键字行',
        checks: [{ name: '尾部失败', run: 'node -e "for (let i=0;i<500;i++) console.log(\'noise-line-\'+i); console.error(\'Error: e2e tail marker\'); process.exitCode = 2"' }],
      },
      slow: {
        finishCondition: '收到 SIGTERM/SIGINT 时终止进程树并以 143/130 退出',
        checks: [{ name: '慢检查', run: 'sleep 30 & echo $! > .task/child.pid; wait', timeoutSeconds: 60 }],
      },
    },
  };
  writeFileSync(join(fixture, 'verify.config.json'), JSON.stringify(config, null, 2) + '\n');
  git(fixture, ['add', '-A']);
  git(fixture, ['commit', '-q', '-m', 'init']);
  const head = git(fixture, ['rev-parse', 'HEAD']);
  const doctorJson = JSON.parse(expectOk(pfk(['verify', 'doctor', '--json'], { cwd: fixture }), 'fixture doctor').stdout);
  assert.equal(doctorJson.git_sha, head);
  assert.equal(doctorJson.checks.every((check) => check.status === 'pass'), true);
  const passManifest = JSON.parse(expectOk(pfk(['verify', 'run', '--feature', 'demo', '--json'], { cwd: fixture }), 'fixture pass run').stdout);
  assert.equal(passManifest.verdict, 'pass');
  assert.equal(passManifest.git_sha, head);
  assert.equal(passManifest.exit_code, 0);
  assert.equal(passManifest.schema_version, 2);
  assert.equal(passManifest.finish_condition, undefined);
  assert.equal(passManifest.finish_condition_sha256, sha256(config.features.demo.finishCondition));
  assert.equal(passManifest.finish_condition_ref, 'verify.config.json#features.demo.finishCondition');
  assert.ok(passManifest.artifact_policy);
  for (const check of passManifest.checks) {
    for (const key of Object.keys(check)) assert.ok(['name', 'status', 'durationMs', 'stages'].includes(key), 'pass check key ' + key);
  }
  assert.ok(passManifest.artifacts.some((artifact) => artifact.path === '.task/proof.txt' && artifact.bytes === 2));
  assert.equal(passManifest.checks.some((check) => check.name === '工作区干净（运行后）' && check.status === 'pass'), true);
  assert.equal(git(fixture, ['status', '--porcelain']), '');
  expectOk(pfk(['verify', 'doctor', '--json'], { cwd: fixture }), 'doctor after run');
  const latest = readJson(join(fixture, '.task', 'verify', 'latest.json'));
  assert.equal(latest.run_id, passManifest.run_id);
  assert.equal(latest.verdict, 'pass');
  assert.ok(readFileSync(join(fixture, '.task', 'decisions.tsv'), 'utf8').startsWith('run_id\tfeature\tgit_sha\tverdict\tmanifest\tnote\n'));
  const failManifest = JSON.parse(expectCode(pfk(['verify', 'run', '--feature', 'broken', '--json'], { cwd: fixture }), 1, 'fixture fail run').stdout);
  assert.equal(failManifest.verdict, 'fail');
  assert.match(failManifest.error, /故意失败/);
  assert.equal(failManifest.checks.some((check) => check.name === '故意失败' && check.status === 'fail'), true);
  const leakyManifest = JSON.parse(expectCode(pfk(['verify', 'run', '--feature', 'leaky', '--json'], { cwd: fixture }), 1, 'fixture leaky run').stdout);
  assert.equal(leakyManifest.verdict, 'fail');
  assert.equal(leakyManifest.checks.some((check) => check.name === '工作区干净（运行后）' && check.status === 'fail'), true);
  assert.match(leakyManifest.checks.find((check) => check.name === '工作区干净（运行后）').excerpt, /leak\.txt/);
  rmSync(join(fixture, 'leak.txt'), { force: true });
  const tailManifest = JSON.parse(expectCode(pfk(['verify', 'run', '--feature', 'tailfail', '--json'], { cwd: fixture }), 1, 'fixture tailfail run').stdout);
  const tailCheck = tailManifest.checks.find((check) => check.name === '尾部失败');
  assert.match(tailCheck.excerpt, /Error: e2e tail marker/);
  assert.ok(!tailCheck.excerpt.includes('noise-line-0'));
  const tailOut = expectCode(pfk(['verify', 'run', '--feature', 'tailfail'], { cwd: fixture }), 1, 'fixture tailfail output');
  assert.match(tailOut.stdout, /doctor: \d+\/\d+ 通过/);
  assert.match(tailOut.stdout, /FAIL 尾部失败 — exit 2: Error: e2e tail marker \[log: \.task\/evidence\/[^\]]+\]/);
  assert.match(tailOut.stdout, /checks: 0\/1 通过 · 1 失败 · 0 跳过/);
  assert.ok(!tailOut.stdout.includes('PASS 尾部失败'));
  const summaryOut = expectOk(pfk(['verify', 'run', '--feature', 'chatty'], { cwd: fixture }), 'fixture chatty summary run');
  assert.ok(!summaryOut.stdout.includes('noise-line-137'));
  assert.match(summaryOut.stdout, /doctor: \d+\/\d+ 通过/);
  assert.match(summaryOut.stdout, /checks: 2\/2 通过 · 0 失败 · 0 跳过/);
  assert.ok(!summaryOut.stdout.includes('PASS 大量输出'));
  const verboseOut = expectOk(pfk(['verify', 'run', '--feature', 'chatty', '--verbose'], { cwd: fixture }), 'fixture chatty verbose run');
  assert.ok(verboseOut.stdout.includes('noise-line-137'));
  assert.match(verboseOut.stdout, /PASS 大量输出 — \d+ms/);
  const signalResults = [];
  if (process.platform !== 'win32') {
    for (const [signal, expectedCode] of [['SIGTERM', 143], ['SIGINT', 130]]) {
      rmSync(join(fixture, '.task', 'child.pid'), { force: true });
      const { child, done } = spawnPfkAsync(['verify', 'run', '--feature', 'slow', '--json'], { cwd: fixture, env: { PFK_VERIFY_KILL_GRACE_MS: '200' } });
      const pid = await waitForPidFile(join(fixture, '.task', 'child.pid'));
      child.kill(signal);
      const result = await done;
      assert.equal(result.code, expectedCode, 'fixture ' + signal + ' run exit code（stderr: ' + result.stderr + '）');
      const interrupted = JSON.parse(result.stdout);
      assert.equal(interrupted.verdict, 'fail');
      assert.equal(interrupted.exit_code, expectedCode);
      assert.match(interrupted.error, new RegExp(signal));
      assert.equal(processAlive(pid), false, signal + ' 后子进程仍在运行');
      const logArtifact = interrupted.artifacts.find((artifact) => artifact.path.includes('/checks/') && artifact.path.endsWith('.log'));
      assert.ok(logArtifact, signal + ' 缺少检查日志 artifact');
      assert.match(readFileSync(join(fixture, logArtifact.path), 'utf8'), new RegExp('收到 ' + signal));
      signalResults.push({ signal, exit_code: result.code, verdict: interrupted.verdict, childAlive: processAlive(pid) });
    }
  }
  const legacyRun = JSON.parse(expectOk(pfk(['verify', 'run', '--feature', 'legacy', '--json'], { cwd: fixture }), 'fixture legacy run').stdout);
  assert.equal(legacyRun.verdict, 'pass');
  assert.deepEqual(legacyRun.checks.find((check) => check.name === '阶段报告').stages.map((stage) => [stage.name, stage.status]), [['旧阶段', 'fail']]);
  const legacyOut = expectOk(pfk(['verify', 'run', '--feature', 'legacy'], { cwd: fixture }), 'fixture legacy output');
  assert.match(legacyOut.stdout, /阶段：0\/1 通过；失败阶段：旧阶段/);
  const noLintDoctor = JSON.parse(expectOk(pfk(['verify', 'doctor', '--json', '--no-lint'], { cwd: fixture }), 'doctor no-lint').stdout);
  assert.equal(noLintDoctor.checks.some((check) => check.name === 'no-comment lint'), false);
  assert.equal(noLintDoctor.checks.every((check) => check.status === 'pass'), true);
  const fixtureList = expectOk(pfk(['verify', 'list'], { cwd: fixture }), 'fixture list');
  assert.ok(fixtureList.stdout.split('\n').some((line) => line.startsWith('legacy\t')));

  const r1 = join(e2eDir, 'verify-r1-repo');
  rmSync(r1, { recursive: true, force: true });
  mkdirSync(r1, { recursive: true });
  const r1Init = run('git', ['init', '-q', '-b', 'main'], { cwd: r1 });
  if (r1Init.code !== 0) throw new Error('git init r1 失败: ' + r1Init.stderr);
  writeFileSync(join(r1, '.gitignore'), '.task/\n');
  writeFileSync(join(r1, 'README.md'), '# r1 fixture\n');
  const r1Config = {
    schemaVersion: 2,
    doctor: { lint: false },
    paths: {
      ignore: ['README.md'],
      rules: [{ pattern: 'shared/**', features: ['parallel', 'dag'] }],
    },
    features: {
      parallel: {
        finishCondition: '两个无依赖 check 并行，总时长接近较长者',
        checks: [
          { name: 'p1', run: sleepCmd(700) },
          { name: 'p2', run: sleepCmd(700) },
        ],
        paths: ['src/**'],
        execution: { maxParallel: 2 },
      },
      dag: {
        finishCondition: '依赖失败下游 skip，failFast=false 跑完其他可运行 check',
        checks: [
          { name: 'root', run: 'exit 6' },
          { name: 'child', run: 'echo child > .task/child.txt', needs: ['root'] },
          { name: 'leaf', run: 'echo leaf > .task/leaf.txt', needs: ['child'] },
          { name: 'independent', run: 'echo ok > .task/independent.txt' },
        ],
        paths: ['ops/**'],
        execution: { maxParallel: 2, failFast: false },
      },
      grouped: {
        finishCondition: '同 group 不重叠且 maxParallel 生效',
        checks: [
          { name: 'g1', run: groupScript('g1'), group: 'shared' },
          { name: 'g2', run: groupScript('g2'), group: 'shared' },
          { name: 'free', run: sleepCmd(150) },
        ],
        execution: { maxParallel: 3 },
      },
      staged: {
        finishCondition: '阶段报告在终端与 manifest 可见',
        checks: [
          { name: '报告检查', run: writeReport('.task/staged/report.json', { steps: [{ name: '准备', status: 'pass', durationMs: 3 }, { name: '部署', status: 'fail', durationMs: 4, detail: '权限不足' }] }) },
        ],
        stageReports: ['.task/staged/report.json'],
      },
    },
  };
  writeFileSync(join(r1, 'verify.config.json'), JSON.stringify(r1Config, null, 2) + '\n');
  git(r1, ['add', '-A']);
  git(r1, ['commit', '-q', '-m', 'init']);
  const r1Doctor = JSON.parse(expectOk(pfk(['verify', 'doctor', '--json'], { cwd: r1 }), 'r1 doctor').stdout);
  assert.equal(r1Doctor.checks.some((check) => check.name === 'no-comment lint'), false);
  assert.equal(r1Doctor.checks.every((check) => check.status === 'pass'), true);
  const r1List = JSON.parse(expectOk(pfk(['verify', 'list', '--json'], { cwd: r1 }), 'r1 list').stdout);
  assert.deepEqual(r1List.features.map((feature) => feature.name), ['parallel', 'dag', 'grouped', 'staged']);
  assert.deepEqual(r1List.features[0].execution, { max_parallel: 2, fail_fast: true });

  const r1Parallel = JSON.parse(expectOk(pfk(['verify', 'run', '--feature', 'parallel', '--json'], { cwd: r1 }), 'r1 parallel').stdout);
  assert.equal(r1Parallel.verdict, 'pass');
  const pChecks = r1Parallel.checks.filter((check) => ['p1', 'p2'].includes(check.name));
  assert.equal(pChecks.length, 2);
  for (const check of pChecks) {
    assert.deepEqual(Object.keys(check).sort(), ['durationMs', 'name', 'status']);
    assert.equal(typeof check.durationMs, 'number');
  }
  assert.ok(r1Parallel.artifacts.some((artifact) => artifact.path.endsWith('-p1.log')));
  assert.ok(r1Parallel.artifacts.some((artifact) => artifact.path.endsWith('-p2.log')));
  const pSum = pChecks.reduce((total, check) => total + check.durationMs, 0);
  assert.ok(r1Parallel.durationMs < pSum - 200, '并行总时长应明显小于各 check 耗时之和');
  assert.ok(existsSync(join(r1, r1Parallel.summary)));

  const r1Dag = JSON.parse(expectCode(pfk(['verify', 'run', '--feature', 'dag', '--json'], { cwd: r1 }), 1, 'r1 dag').stdout);
  const r1DagByName = Object.fromEntries(r1Dag.checks.map((check) => [check.name, check]));
  assert.equal(r1Dag.verdict, 'fail');
  assert.equal(r1DagByName.root.status, 'fail');
  assert.equal(r1DagByName.child.status, 'skip');
  assert.equal(r1DagByName.leaf.status, 'skip');
  assert.equal(r1DagByName.independent.status, 'pass');
  assert.match(r1DagByName.child.excerpt, /root/);
  assert.equal(existsSync(join(r1, '.task', 'child.txt')), false);
  assert.equal(existsSync(join(r1, '.task', 'leaf.txt')), false);

  const r1Grouped = JSON.parse(expectOk(pfk(['verify', 'run', '--feature', 'grouped', '--json'], { cwd: r1 }), 'r1 grouped').stdout);
  assert.equal(r1Grouped.verdict, 'pass');
  const groupLines = readFileSync(join(r1, '.task', 'group.log'), 'utf8').trim().split('\n');
  const groupIntervals = new Map();
  for (const line of groupLines) {
    const [kind, tag, stamp] = line.split(' ');
    if (!groupIntervals.has(tag)) groupIntervals.set(tag, {});
    groupIntervals.get(tag)[kind] = Number(stamp);
  }
  const g1 = groupIntervals.get('g1');
  const g2 = groupIntervals.get('g2');
  assert.ok(g1.start && g1.end && g2.start && g2.end);
  assert.equal(g1.start < g2.end && g2.start < g1.end, false, '同 group 的 check 不应重叠');
  const r1GroupChecks = r1Grouped.checks.filter((check) => check.name === 'g1' || check.name === 'g2');
  assert.equal(r1GroupChecks.every((check) => check.durationMs >= 200), true);

  const r1Staged = JSON.parse(expectOk(pfk(['verify', 'run', '--feature', 'staged', '--json'], { cwd: r1 }), 'r1 staged').stdout);
  const stagedCheck = r1Staged.checks.find((check) => check.name === '报告检查');
  assert.deepEqual(stagedCheck.stages.map((stage) => [stage.name, stage.status]), [['准备', 'pass'], ['部署', 'fail']]);
  assert.equal(stagedCheck.stages[1].detail, '权限不足');
  const r1StagedOut = expectOk(pfk(['verify', 'run', '--feature', 'staged'], { cwd: r1 }), 'r1 staged output');
  assert.match(r1StagedOut.stdout, /阶段：1\/2 通过；失败阶段：部署/);
  assert.ok(Buffer.byteLength(r1StagedOut.stdout, 'utf8') <= 4096);
  const stagedSummary = readFileSync(join(r1, '.task', 'evidence', r1Staged.run_id, 'summary.md'), 'utf8');
  assert.ok(stagedSummary.includes('部署'));
  assert.ok(stagedSummary.includes('权限不足'));

  const r1All = JSON.parse(expectCode(pfk(['verify', 'run', '--all', '--json'], { cwd: r1 }), 1, 'r1 all').stdout);
  assert.deepEqual(r1All.map((manifest) => manifest.feature), ['parallel', 'dag', 'grouped', 'staged']);
  assert.deepEqual(r1All.map((manifest) => manifest.verdict), ['pass', 'fail', 'pass', 'pass']);
  const r1Brief = expectOk(pfk(['verify', 'latest', '--brief'], { cwd: r1 }), 'r1 latest brief');
  assert.match(r1Brief.stdout, /feature: staged/);
  assert.match(r1Brief.stdout, /verdict: pass \(exit 0\)/);
  assert.match(r1Brief.stdout, /checks: \d+ pass \/ 0 fail \/ 0 skip/);

  const ndOutput = expectOk(pfk(['verify', 'run', '--feature', 'parallel', '--ndjson'], { cwd: r1 }), 'r1 ndjson');
  const ndEvents = ndOutput.stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(ndEvents[0].type, 'run_start');
  assert.ok(ndEvents.some((event) => event.type === 'check_start' && event.name === 'p1'));
  const ndEnd = ndEvents[ndEvents.length - 1];
  assert.equal(ndEnd.type, 'run_end');
  assert.equal(ndEnd.verdict, 'pass');
  assert.ok(existsSync(join(r1, ndEnd.manifest)));

  mkdirSync(join(r1, 'src'), { recursive: true });
  mkdirSync(join(r1, 'ops'), { recursive: true });
  mkdirSync(join(r1, 'shared'), { recursive: true });
  writeFileSync(join(r1, 'src', 'a.txt'), 'a\n');
  writeFileSync(join(r1, 'ops', 'a.txt'), 'a\n');
  writeFileSync(join(r1, 'shared', 'a.txt'), 'a\n');
  git(r1, ['add', '-A']);
  git(r1, ['commit', '-q', '-m', 'add mapped paths']);
  const changedDry = JSON.parse(expectOk(pfk(['verify', 'run', '--changed', '--base', 'HEAD~1', '--head', 'HEAD', '--dry-run', '--json'], { cwd: r1 }), 'r1 changed dry').stdout);
  assert.deepEqual(changedDry.features, ['parallel', 'dag']);
  assert.equal(changedDry.fallbackAll, false);
  writeFileSync(join(r1, 'src', 'a.txt'), 'b\n');
  git(r1, ['add', '-A']);
  git(r1, ['commit', '-q', '-m', 'change src']);
  const changedRun = JSON.parse(expectOk(pfk(['verify', 'run', '--changed', '--base', 'HEAD~1', '--head', 'HEAD', '--json'], { cwd: r1 }), 'r1 changed run').stdout);
  assert.deepEqual(changedRun.map((manifest) => manifest.feature), ['parallel']);
  writeFileSync(join(r1, 'unmatched.txt'), 'u\n');
  git(r1, ['add', '-A']);
  git(r1, ['commit', '-q', '-m', 'unmatched path']);
  const fallbackDry = JSON.parse(expectOk(pfk(['verify', 'run', '--changed', '--base', 'HEAD~1', '--head', 'HEAD', '--dry-run', '--json'], { cwd: r1 }), 'r1 fallback dry').stdout);
  assert.equal(fallbackDry.fallbackAll, true);
  assert.deepEqual(fallbackDry.features, ['parallel', 'dag', 'grouped', 'staged']);
  writeFileSync(join(r1, 'README.md'), '# ignored\n');
  git(r1, ['add', '-A']);
  git(r1, ['commit', '-q', '-m', 'ignored path']);
  const ignoredDry = JSON.parse(expectOk(pfk(['verify', 'run', '--changed', '--base', 'HEAD~1', '--head', 'HEAD', '--dry-run', '--json'], { cwd: r1 }), 'r1 ignored dry').stdout);
  assert.deepEqual(ignoredDry.features, []);
  const ignoredRun = expectOk(pfk(['verify', 'run', '--changed', '--base', 'HEAD~1', '--head', 'HEAD'], { cwd: r1 }), 'r1 ignored run');
  assert.match(ignoredRun.stdout, /改动不触发任何 verify feature/);

  const r2 = join(e2eDir, 'verify-r2-repo');
  rmSync(r2, { recursive: true, force: true });
  mkdirSync(r2, { recursive: true });
  const r2Init = run('git', ['init', '-q', '-b', 'main'], { cwd: r2 });
  if (r2Init.code !== 0) throw new Error('git init r2 失败: ' + r2Init.stderr);
  writeFileSync(join(r2, '.gitignore'), '.task/\n');
  writeFileSync(join(r2, 'README.md'), '# r2 fixture\n');
  const r2Config = {
    schemaVersion: 2,
    doctor: { lint: false },
    paths: {
      ignore: ['docs/**'],
      rules: [
        { pattern: 'shared/**', features: ['r2cache'] },
        { pattern: 'package-lock.json', features: ['r2cache'] },
      ],
    },
    features: {
      r2cache: {
        finishCondition: 'r2 cache and reuse feature passes',
        checks: [{
          name: 'r2-check',
          run: nodeEval("const fs=require('node:fs');fs.mkdirSync('.task',{recursive:true});fs.appendFileSync('.task/r2-count','x');fs.writeFileSync('.task/proof.txt','ok')"),
        }],
        paths: ['src/**'],
        inputs: ['src/**'],
        artifacts: ['.task/proof.txt'],
        env: { R2_MODE: 'a' },
      },
    },
  };
  writeFileSync(join(r2, 'verify.config.json'), JSON.stringify(r2Config, null, 2) + '\n');
  git(r2, ['add', '-A']);
  git(r2, ['commit', '-q', '-m', 'init r2']);
  mkdirSync(join(r2, 'src'), { recursive: true });
  mkdirSync(join(r2, 'docs'), { recursive: true });
  mkdirSync(join(r2, 'shared'), { recursive: true });
  writeFileSync(join(r2, 'src', 'a.ts'), 'export const a = 1;\n');
  writeFileSync(join(r2, 'docs', 'a.md'), '# docs\n');
  writeFileSync(join(r2, 'shared', 's.ts'), 'export const s = 1;\n');
  writeFileSync(join(r2, 'package-lock.json'), JSON.stringify({ name: 'r2', lockfileVersion: 3 }) + '\n');
  git(r2, ['add', '-A']);
  git(r2, ['commit', '-q', '-m', 'r2 files']);
  const r2Plan = JSON.parse(expectOk(pfk(['verify', 'plan', '--changed', '--base', 'HEAD~1', '--head', 'HEAD', '--json'], { cwd: r2 }), 'r2 plan changed').stdout);
  assert.deepEqual(r2Plan.features, ['r2cache']);
  assert.equal(r2Plan.fallbackAll, false);
  assert.deepEqual(r2Plan.ignored, ['docs/a.md']);
  assert.match(r2Plan.config_sha256, /^[0-9a-f]{64}$/);
  assert.match(r2Plan.source_tree_sha, /^[0-9a-f]{64}$/);
  const r2Count = () => (existsSync(join(r2, '.task', 'r2-count')) ? readFileSync(join(r2, '.task', 'r2-count'), 'utf8').length : 0);
  const r2First = JSON.parse(expectOk(pfk(['verify', 'run', '--feature', 'r2cache', '--cache', '--json'], { cwd: r2 }), 'r2 cache first').stdout);
  assert.equal(r2First.cached, false);
  assert.equal(r2First.cache.hit, false);
  assert.match(r2First.cache.key, /^[0-9a-f]{64}$/);
  assert.ok(existsSync(join(r2, '.task', 'cache', 'v1', r2First.cache.key + '.json')));
  assert.equal(r2Count(), 1);
  const r2Refused = expectCode(pfk(['verify', 'run', '--feature', 'r2cache', '--cache', '--json'], { cwd: r2 }), 2, 'r2 cache refused');
  const r2RefusedManifest = JSON.parse(r2Refused.stdout);
  assert.equal(r2RefusedManifest.verdict, 'inconclusive');
  assert.equal(r2RefusedManifest.cached, true);
  assert.match(r2RefusedManifest.error, /allow-cached/);
  assert.equal(r2Count(), 1);
  const r2Hit = JSON.parse(expectOk(pfk(['verify', 'run', '--feature', 'r2cache', '--cache', '--allow-cached', '--json'], { cwd: r2 }), 'r2 cache hit').stdout);
  assert.equal(r2Hit.verdict, 'pass');
  assert.equal(r2Hit.cached, true);
  assert.equal(r2Hit.cache.source_manifest, '.task/evidence/' + r2First.run_id + '/manifest.json');
  assert.equal(r2Hit.checks.find((check) => check.name === 'r2-check').cached, true);
  assert.equal(r2Count(), 1);
  writeFileSync(join(r2, 'docs', 'a.md'), '# docs changed\n');
  git(r2, ['add', '-A']);
  git(r2, ['commit', '-q', '-m', 'r2 docs']);
  const r2DocsHit = JSON.parse(expectOk(pfk(['verify', 'run', '--feature', 'r2cache', '--cache', '--allow-cached', '--json'], { cwd: r2 }), 'r2 docs cache hit').stdout);
  assert.equal(r2DocsHit.cached, true);
  assert.equal(r2Count(), 1);
  const r2Reuse = JSON.parse(expectOk(pfk(['verify', 'run', '--feature', 'r2cache', '--reuse', '--allow-cached', '--json'], { cwd: r2 }), 'r2 reuse hit').stdout);
  assert.equal(r2Reuse.cached, true);
  assert.equal(r2Reuse.cache.mode, 'reuse');
  assert.equal(r2Reuse.cache.source_manifest, '.task/evidence/' + r2First.run_id + '/manifest.json');
  assert.equal(r2Reuse.git_sha, git(r2, ['rev-parse', 'HEAD']));
  assert.equal(r2Reuse.source_tree_sha, r2First.source_tree_sha);
  assert.equal(r2Count(), 1);
  writeFileSync(join(r2, 'src', 'a.ts'), 'export const a = 2;\n');
  git(r2, ['add', '-A']);
  git(r2, ['commit', '-q', '-m', 'r2 source']);
  const r2Miss = JSON.parse(expectOk(pfk(['verify', 'run', '--feature', 'r2cache', '--cache', '--allow-cached', '--json'], { cwd: r2 }), 'r2 cache miss').stdout);
  assert.equal(r2Miss.cached, false);
  assert.equal(r2Miss.cache.hit, false);
  assert.notEqual(r2Miss.cache.key, r2First.cache.key);
  assert.equal(r2Count(), 2);
  assert.ok(readFileSync(join(r2, '.gitignore'), 'utf8').split('\n').includes('.task/'));

  const r3 = join(e2eDir, 'verify-r3-repo');
  rmSync(r3, { recursive: true, force: true });
  mkdirSync(r3, { recursive: true });
  const r3Init = run('git', ['init', '-q', '-b', 'main'], { cwd: r3 });
  if (r3Init.code !== 0) throw new Error('git init r3 失败: ' + r3Init.stderr);
  writeFileSync(join(r3, '.gitignore'), '.task/\n');
  writeFileSync(join(r3, 'README.md'), '# r3 fixture\n');
  writeFileSync(join(r3, 'AGENTS.md'), '# agents rule\n');
  const r3Config = {
    schemaVersion: 2,
    doctor: { lint: false },
    budgets: { agents: 1000, readme: 1000, skills: 50000 },
    features: {
      artifacts: {
        finishCondition: 'artifact 阈值、流式哈希与截断记录正确',
        checks: [{ name: 'write', run: "node -e \"const fs=require('node:fs');fs.mkdirSync('.task/dir',{recursive:true});fs.writeFileSync('.task/big.bin','0123456789');fs.writeFileSync('.task/dir/a.txt','a');fs.writeFileSync('.task/dir/b.txt','b');fs.writeFileSync('.task/dir/c.txt','c')\"" }],
        artifacts: ['.task/big.bin', '.task/dir'],
      },
      nolog: {
        finishCondition: '日志 artifact 可关闭',
        checks: [{ name: 'noop', run: 'echo ok' }],
        logArtifacts: false,
      },
      ok: { finishCondition: 'ok passes', checks: [{ name: 'ok', run: 'echo ok' }] },
      bad: { finishCondition: 'bad fails', checks: [{ name: 'bad', run: 'exit 1' }] },
    },
  };
  writeFileSync(join(r3, 'verify.config.json'), JSON.stringify(r3Config, null, 2) + '\n');
  git(r3, ['add', '-A']);
  git(r3, ['commit', '-q', '-m', 'init']);
  const r3Doctor = JSON.parse(expectOk(pfk(['verify', 'doctor', '--json'], { cwd: r3 }), 'r3 doctor').stdout);
  assert.equal(r3Doctor.checks.every((check) => check.status === 'pass'), true);
  assert.equal(r3Doctor.checks.some((check) => check.name === '文档字节预算' && check.status === 'pass'), true);
  const r3Artifacts = JSON.parse(expectOk(pfk(['verify', 'run', '--feature', 'artifacts', '--json'], { cwd: r3, env: { PFK_ARTIFACT_MAX_FILES: '2', PFK_ARTIFACT_STREAM_HASH_BYTES: '4' } }), 'r3 artifacts').stdout);
  assert.equal(r3Artifacts.schema_version, 2);
  assert.equal(r3Artifacts.artifact_policy.max_files_per_directory, 2);
  assert.equal(r3Artifacts.artifact_policy.stream_hash_threshold_bytes, 4);
  const r3Big = r3Artifacts.artifacts.find((artifact) => artifact.path === '.task/big.bin');
  assert.equal(r3Big.streamed, true);
  assert.equal(r3Big.sha256, sha256('0123456789'));
  const r3Dir = r3Artifacts.artifacts.filter((artifact) => artifact.path.startsWith('.task/dir/') && !artifact.truncated);
  assert.deepEqual(r3Dir.map((artifact) => artifact.path), ['.task/dir/a.txt', '.task/dir/b.txt']);
  assert.ok(r3Artifacts.artifacts.some((artifact) => artifact.path === '.task/dir' && artifact.truncated));
  const r3NoLog = JSON.parse(expectOk(pfk(['verify', 'run', '--feature', 'artifacts', '--no-log-artifacts', '--json'], { cwd: r3 }), 'r3 no-log').stdout);
  assert.equal(r3NoLog.artifact_policy.log_artifacts, false);
  assert.equal(r3NoLog.artifacts.some((artifact) => artifact.path.includes('/checks/') || artifact.path.endsWith('doctor.json')), false);
  const r3ConfigNoLog = JSON.parse(expectOk(pfk(['verify', 'run', '--feature', 'nolog', '--json'], { cwd: r3 }), 'r3 nolog').stdout);
  assert.equal(r3ConfigNoLog.artifact_policy.log_artifacts, false);
  assert.equal(r3ConfigNoLog.artifacts.length, 0);
  for (const [feature, expected] of [['ok', 0], ['ok', 0], ['bad', 1], ['ok', 0], ['bad', 1]]) {
    const result = await spawnPfkAsync(['verify', 'run', '--feature', feature, '--json'], { cwd: r3 });
    const done = await result.done;
    assert.equal(done.code, expected, feature + ' exit: ' + done.stderr);
  }
  const r3Prune = JSON.parse(expectOk(pfk(['verify', 'prune', '--keep', '0', '--json'], { cwd: r3 }), 'r3 prune').stdout);
  assert.equal(r3Prune.dry_run, false);
  assert.ok(r3Prune.deleted.length >= 2);
  assert.ok(r3Prune.protected.latest);
  assert.ok(r3Prune.protected.pass);
  assert.ok(Array.isArray(r3Prune.kept) && r3Prune.kept.includes(r3Prune.protected.latest));
  const r3LatestBrief = JSON.parse(expectCode(pfk(['verify', 'latest', '--json'], { cwd: r3 }), 1, 'r3 latest brief').stdout);
  assert.equal(r3LatestBrief.feature, 'bad');
  assert.equal(typeof r3LatestBrief.checks.fail, 'number');
  assert.equal(r3LatestBrief.failed[0].name, 'bad');
  const r3LatestFull = JSON.parse(expectCode(pfk(['verify', 'latest', '--full', '--json'], { cwd: r3 }), 1, 'r3 latest full').stdout);
  assert.equal(r3LatestFull.finish_condition, 'bad fails');
  assert.ok(Array.isArray(r3LatestFull.manifest.checks));
  const r3Context = JSON.parse(expectOk(pfk(['context', '--type', 'ui', '--json'], { cwd: r3 }), 'r3 context').stdout);
  assert.deepEqual(r3Context.skills.map((skill) => skill.name), ['verify', 'no-comment-lint', 'ui-evidence']);
  assert.equal(r3Context.manifest.found, true);
  assert.equal(r3Context.manifest.verdict, 'fail');
  const r3ContextText = expectOk(pfk(['context', '--type', 'docs'], { cwd: r3 }), 'r3 context text');
  assert.match(r3ContextText.stdout, /## 最新 manifest digest/);
  assert.match(r3ContextText.stdout, /context_bytes: \d+/);

  const r1Summary = {
    doctor_checks: r1Doctor.checks.map((check) => check.name),
    list: r1List.features.map((feature) => feature.name),
    parallel: { run_id: r1Parallel.run_id, durationMs: r1Parallel.durationMs, sumDurationMs: pSum },
    dag: { run_id: r1Dag.run_id, verdict: r1Dag.verdict, child: r1DagByName.child.status, leaf: r1DagByName.leaf.status },
    grouped: { run_id: r1Grouped.run_id, verdict: r1Grouped.verdict },
    staged: { run_id: r1Staged.run_id, stages: stagedCheck.stages },
    all: r1All.map((manifest) => [manifest.feature, manifest.verdict]),
    changed: changedDry.features,
    fallback: fallbackDry.features,
    ignored: ignoredDry.features,
    r2: {
      plan: { features: r2Plan.features, ignored: r2Plan.ignored, config_sha256: r2Plan.config_sha256 },
      cache: { key: r2First.cache.key, refusedCode: r2Refused.code, hitCached: r2Hit.cached, missCached: r2Miss.cached },
      reuse: { cached: r2Reuse.cached, source_manifest: r2Reuse.cache.source_manifest, git_sha: r2Reuse.git_sha },
    },
  };

  rmSync(join(fixture, '.task', 'proof.txt'), { force: true });
  writeFileSync(join(fixture, 'README.md'), '# dirty\n');
  const dirtyManifest = JSON.parse(expectCode(pfk(['verify', 'run', '--feature', 'demo', '--json'], { cwd: fixture }), 2, 'fixture dirty run').stdout);
  assert.equal(dirtyManifest.verdict, 'inconclusive');
  assert.equal(dirtyManifest.checks.some((check) => check.name.includes('工作区干净') && check.status === 'fail'), true);
  assert.equal(existsSync(join(fixture, '.task', 'proof.txt')), false);
  const summary = {
    git_sha: head,
    doctor_checks: doctorJson.checks.map((check) => check.name),
    pass: { run_id: passManifest.run_id, verdict: passManifest.verdict, artifacts: passManifest.artifacts.map((artifact) => artifact.path) },
    fail: { run_id: failManifest.run_id, verdict: failManifest.verdict, error: failManifest.error },
    dirty: { run_id: dirtyManifest.run_id, verdict: dirtyManifest.verdict, error: dirtyManifest.error },
    leaky: { run_id: leakyManifest.run_id, verdict: leakyManifest.verdict, error: leakyManifest.error },
    tailfail: { run_id: tailManifest.run_id, verdict: tailManifest.verdict, detail: tailCheck.excerpt, output: tailOut.stdout.split('\n').filter((line) => line.startsWith('checks:') || line.startsWith('FAIL ')) },
    digest: { chatty: summaryOut.stdout.split('\n').filter((line) => line.startsWith('doctor:') || line.startsWith('checks:')), verbose: verboseOut.stdout.split('\n').filter((line) => line.startsWith('PASS ')).slice(0, 1) },
    signals: signalResults,
    r1: r1Summary,
    r3: {
      doctor_budget: r3Doctor.checks.find((check) => check.name === '文档字节预算').status,
      artifact_policy: r3Artifacts.artifact_policy,
      streamed_sha256: r3Big.sha256,
      truncated_dir: r3Artifacts.artifacts.find((artifact) => artifact.path === '.task/dir' && artifact.truncated) !== undefined,
      no_log_artifacts: r3NoLog.artifact_policy.log_artifacts === false && r3NoLog.artifacts.every((artifact) => !artifact.path.includes('/checks/')),
      prune: { deleted: r3Prune.deleted.length, kept: r3Prune.kept.length, protected: r3Prune.protected, reclaimed_bytes: r3Prune.reclaimed_bytes },
      latest_full_checks: r3LatestFull.manifest.checks.length,
      context_skills: r3Context.skills.map((skill) => skill.name),
    },
  };
  writeFileSync(join(e2eDir, 'verify-summary.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log('✔ e2e verify passed: 启动器在独立 git 仓库得到 pass/fail/inconclusive，R1 schema v2/并发/依赖/分组/阶段报告/--changed/--all/NDJSON、R2 plan/源码与配置指纹/内容寻址缓存/--reuse/--allow-cached、R3 manifest 精简/latest --full/artifact 阈值与流式哈希/logArtifacts/prune/文档预算/context、x/y 摘要与失败项单行错误/位置/日志定位、工作区收尾与信号清理正确');
}

function evidencePage() {
  return [
    '<!doctype html><html><head><meta charset="utf-8"><title>pfk-evidence-e2e</title><style>',
    'html,body{margin:0;padding:0;background:#0f172a;color:#e2e8f0;font-family:sans-serif}',
    '#name{position:absolute;left:40px;top:40px;width:200px;height:40px;font-size:18px;background:#fff;color:#000}',
    '#go{position:absolute;left:40px;top:120px;width:160px;height:50px;font-size:18px}',
    '#box{position:absolute;left:40px;top:220px;width:120px;height:80px;background:#ef4444;border-radius:12px;transition:transform 400ms ease}',
    '#box.go{transform:translateX(300px)}',
    '#result{position:absolute;left:40px;top:340px;font-size:28px}',
    '</style></head><body>',
    '<input id="name" /><button id="go">Submit</button><div id="box"></div><div id="result">idle</div>',
    '<script>',
    'let clicks = 0;',
    "document.getElementById('go').addEventListener('click', () => {",
    '  clicks += 1;',
    "  document.getElementById('result').textContent = 'result:' + document.getElementById('name').value + ':' + clicks;",
    "  document.getElementById('box').classList.toggle('go');",
    '});',
    '</script></body></html>',
  ].join('\n');
}

function evidenceServerScript() {
  return [
    "import { readFileSync } from 'node:fs';",
    "import { createServer } from 'node:http';",
    "const html = readFileSync(new URL('./page.html', import.meta.url), 'utf8');",
    'const server = createServer((request, response) => {',
    "  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });",
    '  response.end(html);',
    '});',
    "server.listen(0, '127.0.0.1', () => console.log('PORT=' + server.address().port));",
    '',
  ].join('\n');
}

function startEvidenceServer(baseDir) {
  writeFileSync(join(baseDir, 'page.html'), evidencePage());
  writeFileSync(join(baseDir, 'server.mjs'), evidenceServerScript());
  return new Promise((resolveServer, rejectServer) => {
    const child = spawn(process.execPath, [join(baseDir, 'server.mjs')], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      rejectServer(new Error('evidence 测试服务启动超时: ' + stderr));
    }, 10000);
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      const match = /PORT=(\d+)/.exec(stdout);
      if (match) {
        clearTimeout(timer);
        resolveServer({ child, port: Number(match[1]) });
      }
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      rejectServer(error);
    });
    child.once('exit', (code) => {
      if (!/PORT=/.test(stdout)) {
        clearTimeout(timer);
        rejectServer(new Error('evidence 测试服务提前退出: ' + code + ' ' + stderr));
      }
    });
  });
}

function processAlive(pid) {
  if (typeof pid !== 'number' || pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch (error) {
    return error.code === 'EPERM';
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

function processesWithMarker(marker) {
  const found = [];
  if (!existsSync('/proc')) return found;
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const cmdline = readFileSync('/proc/' + entry + '/cmdline', 'utf8');
      if (cmdline.includes(marker)) found.push(Number(entry));
    } catch {
      void 0;
    }
  }
  return found;
}

function stopEvidenceSession(sessionFile) {
  if (!existsSync(sessionFile)) return { ok: true, remaining: [] };
  const result = pfk(['evidence', 'stop', sessionFile, '--json']);
  return result.code === 0 ? JSON.parse(result.stdout) : { ok: false, remaining: ['stop-exit-' + result.code], stderr: result.stderr };
}

async function e2eEvidence() {
  const baseDir = join(e2eDir, 'evidence');
  rmSync(baseDir, { recursive: true, force: true });
  mkdirSync(baseDir, { recursive: true });
  const { child: serverChild, port } = await startEvidenceServer(baseDir);
  const url = 'http://127.0.0.1:' + port + '/';
  const beforeDir = join(baseDir, 'session-before');
  const motionDir = join(baseDir, 'session-motion');
  const captureDir = join(baseDir, 'capture');
  const captureLineDir = join(baseDir, 'capture-line');
  const beforeSessionFile = join(beforeDir, 'session.json');
  const motionSessionFile = join(motionDir, 'session.json');
  const summary = { url, doctor: null, port: null, templates: null, before: null, crop: null, act: null, record: null, gif: null, metrics_cli: null, stopped: [] };
  try {
    const doctor = JSON.parse(expectOk(pfk(['evidence', 'doctor', '--json']), 'evidence doctor').stdout);
    if (!doctor.ok) {
      throw new Error('evidence doctor 未通过，请安装 Xvfb、xdotool 与 Chrome/Chromium 或用 PFK_CHROME/PFK_XVFB/PFK_XDOTOOL 指定：' + doctor.issues.join('；'));
    }
    assert.deepEqual(doctor.tools.map((tool) => tool.name), ['chrome', 'xvfb', 'xdotool']);
    summary.doctor = { ok: doctor.ok, platform: doctor.platform, tools: doctor.tools.map((tool) => ({ name: tool.name, bin: tool.bin, source: tool.source })) };
    const allocated = JSON.parse(expectOk(pfk(['evidence', 'port', '--json']), 'evidence port').stdout);
    assert.ok(Number.isInteger(allocated.port) && allocated.port > 0 && allocated.port < 65536);
    summary.port = allocated.port;
    const readme = expectOk(pfk(['evidence', 'template', 'readme']), 'evidence template readme').stdout;
    assert.match(readme, /pfk evidence start/);
    assert.match(readme, /pfk evidence stop/);
    const stepTemplate = JSON.parse(expectOk(pfk(['evidence', 'template', 'steps']), 'evidence template steps').stdout);
    assert.ok(Array.isArray(stepTemplate.steps) && stepTemplate.steps.some((step) => step.op === 'shot'));
    const seedTemplate = expectOk(pfk(['evidence', 'template', 'seed']), 'evidence template seed').stdout;
    assert.match(seedTemplate, /APP_BASE/);
    const templateJson = JSON.parse(expectOk(pfk(['evidence', 'template', 'steps', '--json']), 'evidence template json').stdout);
    assert.equal(templateJson.file, 'EVIDENCE_STEPS.json');
    summary.templates = { readmeChars: readme.length, steps: stepTemplate.steps.length, seedChars: seedTemplate.length };
    const started = JSON.parse(
      expectOk(pfk(['evidence', 'start', '--url', url, '--dir', beforeDir, '--size', '900x600', '--position', '20,20', '--settle', '900', '--json'], { timeout: 60000 }), 'evidence start before').stdout,
    );
    assert.equal(started.window.width, 900);
    assert.equal(started.window.height, 600);
    assert.equal(started.window.x, 20);
    assert.equal(started.window.y, 20);
    assert.match(started.display, /^:\d+$/);
    assert.ok(started.profileDir.startsWith(beforeDir));
    assert.ok(processAlive(started.chromePid));
    assert.ok(processAlive(started.xvfbPid));
    const before = JSON.parse(expectOk(pfk(['evidence', 'shot', beforeSessionFile, join(baseDir, 'before.png'), '--json']), 'evidence shot before').stdout);
    assert.equal(before.width, 900);
    assert.equal(before.height, 600);
    assert.equal(before.bytes, readFileSync(join(baseDir, 'before.png')).length);
    assert.equal(before.sha256, sha256(readFileSync(join(baseDir, 'before.png'))));
    const crop = JSON.parse(expectOk(pfk(['evidence', 'shot', beforeSessionFile, join(baseDir, 'crop.png'), '--crop', '0,0,300,200', '--json']), 'evidence shot crop').stdout);
    assert.equal(crop.width, 300);
    assert.equal(crop.height, 200);
    summary.before = { width: before.width, height: before.height, bytes: before.bytes, sha256: before.sha256 };
    summary.crop = { width: crop.width, height: crop.height, bytes: crop.bytes, sha256: crop.sha256 };
    const actStepsFile = join(baseDir, 'act-steps.json');
    writeFileSync(
      actStepsFile,
      JSON.stringify({
        steps: [
          { op: 'click', x: 120, y: 60 },
          { op: 'type', text: 'hello', delay: 10 },
          { op: 'click', x: 120, y: 145 },
          { op: 'wait', ms: 750 },
          { op: 'shot', out: 'after.png' },
        ],
      }, null, 2) + '\n',
    );
    const acted = JSON.parse(expectOk(pfk(['evidence', 'act', beforeSessionFile, actStepsFile, '--json']), 'evidence act').stdout);
    assert.equal(acted.steps.length, 5);
    const shotStep = acted.steps[4];
    assert.equal(shotStep.op, 'shot');
    assert.equal(shotStep.width, 900);
    const afterPath = join(beforeDir, 'after.png');
    assert.ok(existsSync(afterPath));
    const afterSha = sha256(readFileSync(afterPath));
    assert.notEqual(afterSha, before.sha256);
    const stopBefore = stopEvidenceSession(beforeSessionFile);
    assert.equal(stopBefore.ok, true);
    assert.deepEqual(stopBefore.remaining, []);
    assert.equal(processAlive(started.chromePid), false);
    assert.equal(processAlive(started.xvfbPid), false);
    assert.deepEqual(processesWithMarker('--user-data-dir=' + started.profileDir), []);
    summary.stopped.push({ session: 'before', ok: stopBefore.ok, remaining: stopBefore.remaining.length });
    const motionStarted = JSON.parse(
      expectOk(pfk(['evidence', 'start', '--url', url, '--dir', motionDir, '--size', '900x600', '--position', '20,20', '--settle', '900', '--json'], { timeout: 60000 }), 'evidence start motion').stdout,
    );
    const recordStepsFile = join(baseDir, 'record-steps.json');
    writeFileSync(recordStepsFile, JSON.stringify({ steps: [{ op: 'click', x: 120, y: 145, at: 0.5 }] }, null, 2) + '\n');
    const framesDir = join(baseDir, 'motion-frames');
    const recorded = JSON.parse(
      expectOk(pfk(['evidence', 'record', motionSessionFile, '--out', framesDir, '--duration', '1.8', '--fps', '25', '--steps', recordStepsFile, '--json'], { timeout: 60000 }), 'evidence record').stdout,
    );
    assert.ok(recorded.frameCount >= 20);
    assert.ok(recorded.metrics.frames >= 20);
    assert.ok(recorded.metrics.changed_frames > 0);
    assert.ok(recorded.metrics.trigger_to_first_change_ms !== null);
    assert.ok(recorded.metrics.visual_change_duration_ms >= 100);
    assert.ok(recorded.metrics.trigger_to_first_change_ms >= 0);
    assert.ok(Math.abs(recorded.triggerAt - 0.5) < 0.25);
    assert.ok(existsSync(join(framesDir, 'frames.json')));
    assert.ok(existsSync(join(framesDir, 'metrics.json')));
    const storedMetrics = readJson(join(framesDir, 'metrics.json'));
    assert.deepEqual(storedMetrics, recorded.metrics);
    const gifPath = join(baseDir, 'motion.gif');
    const gifResult = JSON.parse(expectOk(pfk(['evidence', 'gif', framesDir, gifPath, '--fps', '15', '--width', '600', '--json']), 'evidence gif').stdout);
    assert.equal(gifResult.width, 600);
    assert.equal(gifResult.height, 400);
    assert.ok(gifResult.frames >= 2);
    assert.ok(gifResult.bytes > 1000);
    assert.equal(gifResult.bytes, readFileSync(gifPath).length);
    assert.equal(gifResult.sha256, sha256(readFileSync(gifPath)));
    const gifBytes = readFileSync(gifPath);
    assert.equal(gifBytes.subarray(0, 6).toString('ascii'), 'GIF89a');
    assert.equal(gifBytes[6] | (gifBytes[7] << 8), 600);
    assert.equal(gifBytes[8] | (gifBytes[9] << 8), 400);
    assert.ok(Math.abs(gifResult.trigger_at_s - recorded.triggerAt) < 0.001);
    const metricsOut = join(baseDir, 'metrics-cli.json');
    const metricsCli = JSON.parse(
      expectOk(pfk(['evidence', 'metrics', framesDir, '--trigger', String(recorded.triggerAt), '--long-frame-ms', '60', '--out', metricsOut, '--json']), 'evidence metrics').stdout,
    );
    assert.equal(metricsCli.long_frame_threshold_ms, 60);
    assert.equal(metricsCli.trigger_to_first_change_ms, recorded.metrics.trigger_to_first_change_ms);
    assert.equal(metricsCli.visual_change_duration_ms, recorded.metrics.visual_change_duration_ms);
    assert.deepEqual(readJson(metricsOut), metricsCli);
    const stopMotion = stopEvidenceSession(motionSessionFile);
    assert.equal(stopMotion.ok, true);
    assert.deepEqual(stopMotion.remaining, []);
    assert.equal(processAlive(motionStarted.chromePid), false);
    assert.equal(processAlive(motionStarted.xvfbPid), false);
    assert.deepEqual(processesWithMarker('--user-data-dir=' + motionStarted.profileDir), []);
    summary.stopped.push({ session: 'motion', ok: stopMotion.ok, remaining: stopMotion.remaining.length });
    const captureStepsFile = join(baseDir, 'capture-steps.json');
    writeFileSync(
      captureStepsFile,
      JSON.stringify({
        steps: [
          { op: 'click', x: 120, y: 60 },
          { op: 'type', text: 'cap', delay: 10 },
          { op: 'click', x: 120, y: 145 },
          { op: 'wait', ms: 300 },
        ],
      }, null, 2) + '\n',
    );
    const captureRecordSteps = join(baseDir, 'capture-record-steps.json');
    writeFileSync(captureRecordSteps, JSON.stringify({ steps: [{ op: 'click', x: 120, y: 145, at: 0.3 }] }, null, 2) + '\n');
    const captureShot = join(baseDir, 'capture.png');
    const captureGif = join(baseDir, 'capture.gif');
    const captured = JSON.parse(
      expectOk(
        pfk(['evidence', 'capture', '--url', url, '--dir', captureDir, '--size', '900x600', '--position', '20,20', '--settle', '900', '--steps', captureStepsFile, '--shot', captureShot, '--record', '1.2', '--record-steps', captureRecordSteps, '--gif', captureGif, '--clean-profile', '--json'], { timeout: 90000 }),
        'evidence capture',
      ).stdout,
    );
    assert.equal(captured.ok, true);
    assert.equal(captured.steps.length, 4);
    assert.equal(captured.shot.width, 900);
    assert.ok(captured.record.frameCount >= 10);
    assert.equal(captured.gif.bytes, readFileSync(captureGif).length);
    assert.equal(captured.stop.ok, true);
    assert.deepEqual(captured.stop.remaining, []);
    assert.equal(captured.profile_removed, true);
    assert.equal(existsSync(join(captureDir, 'profile')), false);
    assert.equal(processAlive(captured.start.chromePid), false);
    assert.equal(processAlive(captured.start.xvfbPid), false);
    assert.deepEqual(processesWithMarker('--user-data-dir=' + captured.start.profileDir), []);
    const captureLine = expectOk(
      pfk(['evidence', 'capture', '--url', url, '--dir', captureLineDir, '--size', '900x600', '--position', '20,20', '--settle', '900', '--shot', join(baseDir, 'capture-line.png'), '--clean-profile'], { timeout: 90000 }),
      'evidence capture line',
    );
    assert.match(captureLine.stdout.trim(), /^captured dir=.* steps=0 shot=.* frames=0 gif=none metrics=none stopped=ok profile_removed=true$/);
    assert.equal(existsSync(join(captureLineDir, 'profile')), false);
    summary.capture = {
      steps: captured.steps.length,
      shot: captured.shot.width,
      frames: captured.record.frameCount,
      gifBytes: captured.gif.bytes,
      profileRemoved: captured.profile_removed,
      stopped: captured.stop.ok,
      lineSummary: captureLine.stdout.trim(),
    };
    summary.act = { steps: acted.steps.length, afterSha256: afterSha };
    summary.record = {
      frameCount: recorded.frameCount,
      triggerAt: recorded.triggerAt,
      metrics: {
        frames: recorded.metrics.frames,
        capture_fps: recorded.metrics.capture_fps,
        avg_interval_ms: recorded.metrics.avg_interval_ms,
        max_interval_ms: recorded.metrics.max_interval_ms,
        long_frames: recorded.metrics.long_frames,
        trigger_to_first_change_ms: recorded.metrics.trigger_to_first_change_ms,
        visual_change_duration_ms: recorded.metrics.visual_change_duration_ms,
        trigger_to_settled_ms: recorded.metrics.trigger_to_settled_ms,
        changed_frames: recorded.metrics.changed_frames,
      },
    };
    summary.gif = { width: gifResult.width, height: gifResult.height, frames: gifResult.frames, duration_ms: gifResult.duration_ms, bytes: gifResult.bytes, sha256: gifResult.sha256, trigger_at_s: gifResult.trigger_at_s };
    summary.metrics_cli = { long_frame_threshold_ms: metricsCli.long_frame_threshold_ms, trigger_to_first_change_ms: metricsCli.trigger_to_first_change_ms };
    writeFileSync(join(e2eDir, 'evidence-summary.json'), JSON.stringify(summary, null, 2) + '\n');
    console.log(
      '✔ e2e evidence passed: 二进制在真实 Xvfb + 非 headless Chrome + xdotool 下完成 doctor/start/shot/裁剪/act 真实输入/record(' +
        recorded.metrics.frames +
        ' 帧)/metrics/gif(' +
        gifResult.frames +
        ' 帧)/capture 一条命令（' +
        captured.record.frameCount +
        ' 帧，清理 profile）/stop 回收；状态机图与 README 模板、端口分配可用',
    );
  } finally {
    stopEvidenceSession(beforeSessionFile);
    stopEvidenceSession(motionSessionFile);
    stopEvidenceSession(join(captureDir, 'session.json'));
    stopEvidenceSession(join(captureLineDir, 'session.json'));
    for (const marker of ['--user-data-dir=' + join(beforeDir, 'profile'), '--user-data-dir=' + join(motionDir, 'profile'), '--user-data-dir=' + join(captureDir, 'profile'), '--user-data-dir=' + join(captureLineDir, 'profile')]) {
      for (const pid of processesWithMarker(marker)) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          void 0;
        }
      }
    }
    if (serverChild.exitCode === null) {
      serverChild.kill('SIGTERM');
      await new Promise((resolveClose) => {
        const timer = setTimeout(() => {
          try {
            serverChild.kill('SIGKILL');
          } catch {
            void 0;
          }
          resolveClose();
        }, 2000);
        serverChild.once('exit', () => {
          clearTimeout(timer);
          resolveClose();
        });
      });
    }
  }
}

const command = process.argv[2];
try {
  if (command === 'skills') e2eSkills();
  else if (command === 'lint') e2eLint();
  else if (command === 'state-machine') await e2eStateMachine();
  else if (command === 'verify') await e2eVerify();
  else if (command === 'evidence') await e2eEvidence();
  else {
    console.error('未知 e2e 子命令: ' + command);
    process.exit(2);
  }
} catch (error) {
  console.error('✘ e2e ' + command + ' 失败: ' + (error instanceof Error ? error.stack ?? error.message : String(error)));
  process.exit(1);
}
