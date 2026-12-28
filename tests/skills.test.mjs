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
  }
  assert.ok(builtinSkill('verify'));
  assert.equal(builtinSkill('missing-skill'), undefined);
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
});

test('repository PR template stays byte-identical to the builtin template', () => {
  const repoFile = readFileSync(new URL('../.github/PULL_REQUEST_TEMPLATE.md', import.meta.url), 'utf8');
  assert.equal(repoFile, loadTemplate('PULL_REQUEST_TEMPLATE.md'));
});

test('install writes builtin skills, stays idempotent, and protects conflicts', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pfk-skills-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const first = installBuiltinSkills(root);
  assert.equal(first.written.length, 4);
  assert.equal(first.conflicts.length, 0);
  assert.equal(first.unchanged.length, 0);
  for (const skill of loadBuiltinSkills()) {
    const destination = join(root, '.agents', 'skills', skill.name, 'SKILL.md');
    assert.ok(existsSync(destination));
    assert.equal(readFileSync(destination, 'utf8'), skill.files.find((file) => file.path === 'SKILL.md').content);
  }
  const second = installBuiltinSkills(root);
  assert.equal(second.written.length, 0);
  assert.equal(second.unchanged.length, 4);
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
