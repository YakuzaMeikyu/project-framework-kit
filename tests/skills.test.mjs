import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadBuiltinSkills, loadTemplate } from '../src/assets.ts';
import { builtinSkill, installBuiltinSkills } from '../src/skills/builtin.ts';

test('builtin skills are valid bundles with matching frontmatter names', () => {
  const skills = loadBuiltinSkills();
  assert.deepEqual(skills.map((skill) => skill.name), ['no-comment-lint', 'state-machine-evidence', 'ui-evidence', 'verify']);
  for (const skill of skills) {
    const head = skill.files.find((file) => file.path === 'SKILL.md');
    assert.ok(head, skill.name + ' has SKILL.md');
    assert.match(head.content, new RegExp('^---\\nname: ' + skill.name + '\\ndescription: '));
    assert.ok(skill.description.length > 10);
    const references = skill.files.filter((file) => file.path.startsWith('references/'));
    assert.ok(references.length > 0, skill.name + ' has references');
    for (const reference of references) {
      assert.match(reference.path, /^references\/[a-z0-9-]+\.md$/);
      assert.match(reference.content, /^# /);
    }
  }
  assert.ok(builtinSkill('verify'));
  assert.equal(builtinSkill('missing-skill'), undefined);
});

test('builtin SKILL.md files stay lean and README links split docs', () => {
  const headBaseline = 34456;
  const skillHeadLimit = Math.floor(headBaseline * 0.58);
  const readmeLimit = 14 * 1024;
  let total = 0;
  for (const skill of loadBuiltinSkills()) {
    const head = skill.files.find((file) => file.path === 'SKILL.md');
    const references = skill.files.filter((file) => file.path.startsWith('references/'));
    assert.ok(head && references.length > 0);
    const headBytes = Buffer.byteLength(head.content);
    total += headBytes;
    assert.ok(headBytes < Buffer.byteLength(references[0].content), skill.name + ' SKILL.md 应小于 references');
    assert.match(head.content, /references\/[a-z0-9-]+\.md/);
  }
  assert.ok(total <= skillHeadLimit, '4 个 SKILL.md 合计 ' + total + ' bytes，应 <= ' + skillHeadLimit);
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.ok(Buffer.byteLength(readme) <= readmeLimit, 'README.md 应 <= ' + readmeLimit + ' bytes');
  assert.match(readme, /npm install -g @yakuzaryo\/project-framework-kit/);
  for (const name of ['verify', 'evidence', 'state-machine', 'acceptance-evidence', 'development']) {
    assert.ok(existsSync(new URL('../docs/' + name + '.md', import.meta.url)), '缺少 docs/' + name + '.md');
    assert.match(readme, new RegExp('docs/' + name + '\\.md'));
  }
});

test('ui-evidence, state-machine skills and AGENTS template encode evidence and PR content rules', () => {
  const skill = builtinSkill('ui-evidence');
  assert.ok(skill);
  assert.match(skill.description, /Before\/After 截图/);
  assert.match(skill.description, /动效/);
  assert.match(skill.description, /GIF/);
  assert.match(skill.description, /动画性能指标/);
  assert.match(skill.description, /不需要状态机证据/);
  assert.match(skill.description, /保留原有改动内容/);
  assert.match(skill.description, /改动效果/);
  assert.match(skill.description, /不入 git/);
  assert.match(skill.description, /贴 PR 附件/);
  assert.match(skill.description, /README/);
  assert.match(skill.description, /pfk evidence/);
  const head = skill.files.find((file) => file.path === 'SKILL.md');
  assert.ok(head);
  assert.match(head.content, /PR 必须附真实应用的 Before 与 After 截图/);
  assert.match(head.content, /PR 保留原有改动内容/);
  assert.match(head.content, /改动效果不需要文字描述/);
  assert.match(head.content, /仅当改动涉及动效或动画反馈.*GIF/);
  assert.match(head.content, /纯静态前端改动.*不需要 GIF/);
  assert.match(head.content, /Before 与 After GIF/);
  assert.match(head.content, /Before\/After 动画性能指标/);
  assert.match(head.content, /GUI 样式与动画效果更新不需要状态机证据/);
  assert.match(head.content, /本地采集、本地拼装/);
  assert.match(head.content, /逐帧截图/);
  assert.match(head.content, /Chrome\/Xvfb/);
  assert.match(head.content, /证据图片与 GIF 不入 git/);
  assert.match(head.content, /PR 描述\/评论附件/);
  assert.match(head.content, /--attach/);
  assert.match(head.content, /docs\/evidence\/<evidence-id>\/README\.md/);
  assert.match(head.content, /\.gitignore/);
  assert.match(head.content, /SHA-256/);
  assert.match(head.content, /PR 附件链接/);
  assert.match(head.content, /pfk evidence doctor/);
  assert.match(head.content, /pfk evidence start/);
  assert.match(head.content, /pfk evidence act/);
  assert.match(head.content, /pfk evidence record/);
  assert.match(head.content, /pfk evidence gif/);
  assert.match(head.content, /pfk evidence metrics/);
  assert.match(head.content, /pfk evidence stop/);
  assert.match(head.content, /pfk evidence template readme\|steps\|seed/);
  assert.match(head.content, /未使用 Playwright \/ Puppeteer \/ CDP 或 headless 替代/);
  assert.match(head.content, /PFK_CHROME/);
  const stateMachine = builtinSkill('state-machine-evidence');
  assert.ok(stateMachine);
  assert.match(stateMachine.description, /GUI 样式与动画效果更新除外/);
  assert.match(stateMachine.description, /不入 git/);
  const stateMachineHead = stateMachine.files.find((file) => file.path === 'SKILL.md');
  assert.ok(stateMachineHead);
  assert.match(stateMachineHead.content, /功能更新或修复（GUI 样式与动画效果更新除外）/);
  assert.match(stateMachineHead.content, /GUI 样式与动画效果更新不需要状态机证据/);
  assert.match(stateMachineHead.content, /Before\/After GIF 与动画性能指标/);
  assert.match(stateMachineHead.content, /证据图片不入 git/);
  assert.match(stateMachineHead.content, /PR 描述\/评论/);
  assert.match(stateMachineHead.content, /--attach/);
  assert.match(stateMachineHead.content, /acceptance\.yaml/);
  assert.match(stateMachineHead.content, /evidence\.json/);
  assert.match(stateMachineHead.content, /README\.md/);
  assert.match(stateMachineHead.content, /\.gitignore/);
  assert.match(stateMachineHead.content, /SHA-256/);
  const agents = loadTemplate('AGENTS.md');
  assert.match(agents, /`ui-evidence`/);
  assert.match(agents, /Before 与 After 截图/);
  assert.match(agents, /仅当改动涉及动效或动画反馈/);
  assert.match(agents, /Before 与 After GIF/);
  assert.match(agents, /Before\/After 动画性能指标/);
  assert.match(agents, /纯静态 UI 改动不需要 GIF/);
  assert.match(agents, /GUI 样式与动画效果更新不需要状态机证据/);
  assert.match(agents, /保留原有改动内容/);
  assert.match(agents, /改动效果不需要文字描述/);
  assert.match(agents, /PULL_REQUEST_TEMPLATE\.md/);
  assert.match(agents, /不得把逐帧截图送入模型上下文/);
  assert.match(agents, /PNG\/SVG\/HTML 不提交进 git/);
  assert.match(agents, /PR 描述\/评论附件/);
  assert.match(agents, /README\.md/);
  assert.match(agents, /截图与 GIF 不提交进 git/);
  assert.match(agents, /pfk evidence doctor/);
  assert.match(agents, /pfk evidence stop/);
  assert.match(agents, /pfk evidence template readme\|steps\|seed/);
});

test('verify skill and README document plan, cache, reuse, fingerprints and CI cache rules', () => {
  const verify = builtinSkill('verify');
  assert.ok(verify);
  const head = verify.files.find((file) => file.path === 'SKILL.md');
  assert.ok(head);
  assert.match(head.content, /verify plan/);
  assert.match(head.content, /--check/);
  assert.match(head.content, /config_sha256/);
  assert.match(head.content, /source_tree_sha/);
  assert.match(head.content, /--cache/);
  assert.match(head.content, /--reuse/);
  assert.match(head.content, /--allow-cached/);
  assert.match(head.content, /inputs/);
  assert.match(head.content, /\.task\/cache\//);
  assert.match(head.content, /actions\/cache/);
  assert.match(head.content, /cached: true/);
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /pfk verify plan/);
  assert.match(readme, /--allow-cached/);
  assert.match(readme, /\.task\/cache\//);
  assert.match(readme, /actions\/cache@v4/);
  assert.match(readme, /source_tree_sha/);
  assert.match(readme, /config_sha256/);
  assert.match(readme, /"inputs"/);
});

test('templates provide AGENTS.md, an empty verify config, and a PR template', () => {
  const agents = loadTemplate('AGENTS.md');
  assert.match(agents, /pfk verify run --feature/);
  assert.match(agents, /pfk lint/);
  const config = JSON.parse(loadTemplate('verify.config.json'));
  assert.deepEqual(config, { schemaVersion: 1, features: {} });
  const prTemplate = loadTemplate('PULL_REQUEST_TEMPLATE.md');
  assert.match(prTemplate, /## 改动内容/);
  assert.match(prTemplate, /保留原有改动内容/);
  assert.match(prTemplate, /不要写改动效果的文字描述/);
  assert.match(prTemplate, /## Before \/ After 与性能指标/);
  assert.match(prTemplate, /动画性能指标/);
  assert.match(prTemplate, /## 验证/);
  assert.match(prTemplate, /## 证据/);
  assert.match(prTemplate, /## 剩余限制/);
  assert.match(prTemplate, /PR 附件/);
  assert.match(prTemplate, /不提交进 git/);
  assert.match(prTemplate, /README\.md/);
  assert.match(prTemplate, /SHA-256/);
  const evidenceReadme = loadTemplate('EVIDENCE_README.md');
  assert.match(evidenceReadme, /pfk evidence doctor/);
  assert.match(evidenceReadme, /pfk evidence start/);
  assert.match(evidenceReadme, /pfk evidence act/);
  assert.match(evidenceReadme, /pfk evidence record/);
  assert.match(evidenceReadme, /pfk evidence gif/);
  assert.match(evidenceReadme, /pfk evidence metrics/);
  assert.match(evidenceReadme, /pfk evidence stop/);
  const evidenceSteps = JSON.parse(loadTemplate('EVIDENCE_STEPS.json'));
  assert.ok(Array.isArray(evidenceSteps.steps) && evidenceSteps.steps.length > 0);
  assert.ok(evidenceSteps.steps.some((step) => step.op === 'shot'));
  const evidenceSeed = loadTemplate('EVIDENCE_SEED.mjs');
  assert.match(evidenceSeed, /APP_BASE/);
  assert.match(evidenceSeed, /fetch\(/);
});

test('repository PR template stays byte-identical to the builtin template', () => {
  const repoFile = readFileSync(new URL('../.github/PULL_REQUEST_TEMPLATE.md', import.meta.url), 'utf8');
  assert.equal(repoFile, loadTemplate('PULL_REQUEST_TEMPLATE.md'));
});

test('install writes builtin skills, stays idempotent, and protects conflicts', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pfk-skills-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const installedFiles = loadBuiltinSkills().reduce((sum, skill) => sum + skill.files.length, 0);
  assert.equal(installedFiles, 8);
  const first = installBuiltinSkills(root);
  assert.equal(first.written.length, installedFiles);
  assert.equal(first.conflicts.length, 0);
  assert.equal(first.unchanged.length, 0);
  for (const skill of loadBuiltinSkills()) {
    const destination = join(root, '.agents', 'skills', skill.name, 'SKILL.md');
    assert.ok(existsSync(destination));
    assert.equal(readFileSync(destination, 'utf8'), skill.files.find((file) => file.path === 'SKILL.md').content);
    assert.ok(existsSync(join(root, '.agents', 'skills', skill.name, 'references')));
    for (const file of skill.files.filter((item) => item.path.startsWith('references/'))) {
      const referencePath = join(root, '.agents', 'skills', skill.name, ...file.path.split('/'));
      assert.ok(existsSync(referencePath));
      assert.equal(readFileSync(referencePath, 'utf8'), file.content);
    }
  }
  const second = installBuiltinSkills(root);
  assert.equal(second.written.length, 0);
  assert.equal(second.unchanged.length, installedFiles);
  assert.equal(second.conflicts.length, 0);
  const target = join(root, '.agents', 'skills', 'verify', 'SKILL.md');
  writeFileSync(target, 'local edit\n');
  const conflict = installBuiltinSkills(root);
  assert.equal(conflict.written.length, 0);
  assert.equal(conflict.conflicts.length, 1);
  assert.equal(readFileSync(target, 'utf8'), 'local edit\n');
  const forced = installBuiltinSkills(root, { force: true });
  assert.equal(forced.written.length, 1);
  assert.match(readFileSync(target, 'utf8'), /^---\nname: verify\n/);
  const subset = installBuiltinSkills(root, { names: ['verify', 'nope'], force: true });
  assert.deepEqual(subset.unknown, ['nope']);
});
