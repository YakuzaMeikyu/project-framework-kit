import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bin = join(root, 'dist', 'bin', process.platform === 'win32' ? 'pfk.exe' : 'pfk');
const e2eDir = join(root, '.task', 'e2e');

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

const EVIDENCE_IGNORE_PATTERNS = [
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
  assert.equal(init.skills.written.length, 4);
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
  assert.equal(again.skills.unchanged.length, 4);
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
    const dirtyJson = JSON.parse(expectCode(pfk(['lint', fixture, '--json']), 1, 'lint dirty fixture').stdout);
    assert.equal(dirtyJson.ok, false);
    assert.deepEqual(dirtyJson.findings.map((finding) => finding.file).sort(), ['dirty.ts', 'notes.yaml']);
    assert.deepEqual(dirtyJson.findings.map((finding) => finding.kind).sort(), ['code', 'yaml']);
    writeFileSync(join(fixture, 'dirty.ts'), 'export const bad = 1;\n');
    writeFileSync(join(fixture, 'notes.yaml'), 'key: value\n');
    const cleanJson = JSON.parse(expectOk(pfk(['lint', fixture, '--json']), 'lint clean fixture').stdout);
    assert.equal(cleanJson.ok, true);
    assert.equal(cleanJson.scanned, 4);
    assert.equal(cleanJson.findings.length, 0);
    const repoLint = expectOk(pfk(['lint', root]), 'lint repository');
    assert.match(repoLint.stdout, /^no-comment lint passed: \d+ files scanned/);
    writeFileSync(join(e2eDir, 'lint-summary.json'), JSON.stringify({ dirty: dirtyJson, clean: cleanJson, repository: repoLint.stdout.trim() }, null, 2) + '\n');
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
  console.log('✔ e2e lint passed: 二进制拒绝 TS/YAML 注释，允许 shebang 与字符串内 #，仓库扫描通过');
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
  console.log('✔ e2e state-machine passed: 二进制校验/渲染 PNG+SVG+evidence 可复现，坏定义与越界输入被拒绝，只读预览仅 GET/HEAD');
}

function e2eVerify() {
  const fixture = join(e2eDir, 'verify-repo');
  rmSync(fixture, { recursive: true, force: true });
  mkdirSync(fixture, { recursive: true });
  const init = run('git', ['init', '-q', '-b', 'main'], { cwd: fixture });
  if (init.code !== 0) throw new Error('git init 失败: ' + init.stderr);
  writeFileSync(join(fixture, '.gitignore'), '.task/\n');
  writeFileSync(join(fixture, 'README.md'), '# e2e verify fixture\n');
  const config = {
    schemaVersion: 1,
    features: {
      demo: {
        finishCondition: 'check 写出 .task/proof.txt 且内容为 ok',
        checks: [{ name: '写出证据', run: 'node -e "const fs=require(\'node:fs\');fs.mkdirSync(\'.task\',{recursive:true});fs.writeFileSync(\'.task/proof.txt\',\'ok\')"' }],
        artifacts: ['.task/proof.txt'],
      },
      broken: {
        finishCondition: '失败的检查必须使 verdict=fail',
        checks: [{ name: '故意失败', run: 'node -e "process.exit(3)"' }],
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
  assert.equal(passManifest.finish_condition, config.features.demo.finishCondition);
  assert.ok(passManifest.artifacts.some((artifact) => artifact.path === '.task/proof.txt' && artifact.bytes === 2));
  const latest = readJson(join(fixture, '.task', 'verify', 'latest.json'));
  assert.equal(latest.run_id, passManifest.run_id);
  assert.equal(latest.verdict, 'pass');
  assert.ok(readFileSync(join(fixture, '.task', 'decisions.tsv'), 'utf8').startsWith('run_id\tfeature\tgit_sha\tverdict\tmanifest\tnote\n'));
  const failManifest = JSON.parse(expectCode(pfk(['verify', 'run', '--feature', 'broken', '--json'], { cwd: fixture }), 1, 'fixture fail run').stdout);
  assert.equal(failManifest.verdict, 'fail');
  assert.match(failManifest.error, /故意失败/);
  assert.equal(failManifest.checks.some((check) => check.name === '故意失败' && check.status === 'fail'), true);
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
  };
  writeFileSync(join(e2eDir, 'verify-summary.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log('✔ e2e verify passed: 二进制在独立 git 仓库得到 pass/fail/inconclusive 与 manifest/latest/decisions');
}

const command = process.argv[2];
try {
  if (command === 'skills') e2eSkills();
  else if (command === 'lint') e2eLint();
  else if (command === 'state-machine') await e2eStateMachine();
  else if (command === 'verify') e2eVerify();
  else {
    console.error('未知 e2e 子命令: ' + command);
    process.exit(2);
  }
} catch (error) {
  console.error('✘ e2e ' + command + ' 失败: ' + (error instanceof Error ? error.stack ?? error.message : String(error)));
  process.exit(1);
}
