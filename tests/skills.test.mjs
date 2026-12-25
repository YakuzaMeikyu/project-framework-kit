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

test('ui-evidence skill and AGENTS template require GIF evidence only for motion changes', () => {
  const skill = builtinSkill('ui-evidence');
  assert.ok(skill);
  assert.match(skill.description, /Before\/After 截图/);
  assert.match(skill.description, /动效/);
  assert.match(skill.description, /GIF/);
  const head = skill.files.find((file) => file.path === 'SKILL.md');
  assert.ok(head);
  assert.match(head.content, /PR 必须附真实应用的 Before 与 After 截图/);
  assert.match(head.content, /仅当改动涉及动效或动画反馈.*GIF/);
  assert.match(head.content, /纯静态前端改动.*不需要 GIF/);
  assert.match(head.content, /Before 与 After GIF/);
  assert.match(head.content, /本地采集、本地拼装/);
  assert.match(head.content, /逐帧截图/);
  assert.match(head.content, /Chrome\/Xvfb/);
  const agents = loadTemplate('AGENTS.md');
  assert.match(agents, /`ui-evidence`/);
  assert.match(agents, /Before 与 After 截图/);
  assert.match(agents, /仅当改动涉及动效或动画反馈/);
  assert.match(agents, /Before 与 After GIF/);
  assert.match(agents, /纯静态 UI 改动不需要 GIF/);
  assert.match(agents, /不得把逐帧截图送入模型上下文/);
});

test('templates provide AGENTS.md and an empty verify config', () => {
  const agents = loadTemplate('AGENTS.md');
  assert.match(agents, /pfk verify run --feature/);
  assert.match(agents, /pfk lint/);
  const config = JSON.parse(loadTemplate('verify.config.json'));
  assert.deepEqual(config, { schemaVersion: 1, features: {} });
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
