import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KIND_LABELS, ValidationError, graphIssues, parseAcceptanceDocument, terminalStates } from '../src/state-machine/schema.ts';
import { renderAcceptanceFile } from '../src/state-machine/evidence.ts';
import { renderMachineSvg } from '../src/state-machine/render.ts';
import { buildGallery } from '../src/state-machine/gallery.ts';
import { startGalleryServer } from '../src/state-machine/view.ts';
import { runStateMachine } from '../src/commands/state-machine.ts';

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

function validDoc() {
  return {
    schema_version: 1,
    acceptance: { kind: 'feature', id: 'demo', title: '示例验收' },
    machines: [{
      id: 'demo-machine',
      title: '示例状态机',
      initial: 'draft',
      states: [{ id: 'draft', label: '草稿' }, { id: 'done', label: '完成', tone: 'success' }],
      transitions: [{ from: 'draft', to: 'done', event: '提交' }],
    }],
  };
}

function makeDoc(kind) {
  return {
    schema_version: 1,
    acceptance: { kind, id: kind + '-demo', title: '示例验收 <script>alert(1)</script> & "引号"', ref: 'REF-' + kind.toUpperCase() },
    machines: [
      {
        id: 'review-flow',
        title: '带分支与自环的评审流程',
        audience: 'AI 提交者',
        summary: '验证中文、分支、自环、HTML 转义与哈希记录。',
        initial: 'draft',
        states: [
          { id: 'draft', label: '草稿 & <待提交>', note: '含 < & 的文本必须转义', tone: 'neutral' },
          { id: 'review', label: '评审中', note: '等待反馈', tone: 'info' },
          { id: 'blocked', label: '阻断', note: '需要修复', tone: 'warning' },
          { id: 'done', label: '已接受', note: '可以合并', tone: 'success' },
          { id: 'rejected', label: '拒绝', note: '结束', tone: 'danger' },
        ],
        transitions: [
          { from: 'draft', to: 'review', event: '提交评审', guard: '条件满足', action: '通知评审者' },
          { from: 'review', to: 'blocked', event: '发现问题', action: '标记阻断' },
          { from: 'blocked', to: 'review', event: '修复后复审' },
          { from: 'review', to: 'done', event: '通过', guard: '所有检查通过' },
          { from: 'review', to: 'rejected', event: '不通过' },
          { from: 'review', to: 'review', event: '补充材料', action: '继续评审' },
        ],
        notes: ['由测试生成。', '验证图片、HTML 与 JSON 哈希。'],
      },
      {
        id: 'vertical-flow',
        title: '纵向布局',
        direction: 'TB',
        initial: 'start',
        states: [{ id: 'start', label: '起点' }, { id: 'end', label: '终点' }],
        transitions: [{ from: 'start', to: 'end', event: '完成' }],
      },
    ],
  };
}

function writeDoc(root, dirName, doc) {
  const dir = join(root, dirName);
  mkdirSync(dir, { recursive: true });
  const input = join(dir, 'acceptance.yaml');
  writeFileSync(input, JSON.stringify(doc, null, 2), 'utf8');
  return { dir, input };
}

async function captureConsole(fn) {
  const logs = [];
  const errors = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (...parts) => logs.push(parts.join(' '));
  console.error = (...parts) => errors.push(parts.join(' '));
  try {
    const code = await fn();
    return { code, stdout: logs.join('\n'), stderr: errors.join('\n') };
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

test('schema fills defaults and accepts JSON/YAML text', () => {
  const doc = parseAcceptanceDocument(JSON.stringify(validDoc()), 'demo');
  assert.equal(doc.machines[0].direction, 'LR');
  assert.equal(doc.machines[0].states[0].tone, 'neutral');
  assert.deepEqual(doc.machines[0].notes, []);
  assert.deepEqual(terminalStates(doc.machines[0]), ['done']);
  assert.deepEqual(Object.keys(KIND_LABELS), ['issue', 'feature', 'pr']);
});

test('schema rejects unknown fields, invalid kind, and bad tone', () => {
  const unknown = validDoc();
  unknown.extra = true;
  assert.throws(() => parseAcceptanceDocument(JSON.stringify(unknown)), (error) => error instanceof ValidationError && error.issues.some((line) => line.includes('Unrecognized key') || line.includes('unrecognized')));
  const badKind = validDoc();
  badKind.acceptance.kind = 'pull';
  assert.throws(() => parseAcceptanceDocument(JSON.stringify(badKind)), ValidationError);
  const badTone = validDoc();
  badTone.machines[0].states[0].tone = 'rainbow';
  assert.throws(() => parseAcceptanceDocument(JSON.stringify(badTone)), ValidationError);
});

test('graph validation rejects missing initial, duplicate state, missing endpoint and unreachable state', () => {
  const missingInitial = validDoc();
  missingInitial.machines[0].initial = 'missing';
  assert.throws(() => parseAcceptanceDocument(JSON.stringify(missingInitial)), (error) => error instanceof ValidationError && error.issues.some((line) => line.includes('initial')));

  const duplicate = validDoc();
  duplicate.machines[0].states.push({ id: 'draft', label: '另一个草稿' });
  assert.throws(() => parseAcceptanceDocument(JSON.stringify(duplicate)), (error) => error instanceof ValidationError && error.issues.some((line) => line.includes('重复')));

  const missingEnd = validDoc();
  missingEnd.machines[0].transitions[0].to = 'ghost';
  assert.throws(() => parseAcceptanceDocument(JSON.stringify(missingEnd)), (error) => error instanceof ValidationError && error.issues.some((line) => line.includes('to 指向不存在')));

  const unreachable = validDoc();
  unreachable.machines[0].states.push({ id: 'lost', label: '孤岛' });
  assert.throws(() => parseAcceptanceDocument(JSON.stringify(unreachable)), (error) => error instanceof ValidationError && error.issues.some((line) => line.includes('不可达')));
  assert.ok(graphIssues(parseAcceptanceDocument(JSON.stringify(validDoc()))).length === 0);
});

test('graph validation allows cycles and self loops and rejects duplicate transitions', () => {
  const cyclic = validDoc();
  cyclic.machines[0].transitions.push({ from: 'done', to: 'draft', event: '重新打开' });
  cyclic.machines[0].transitions.push({ from: 'draft', to: 'draft', event: '继续编辑' });
  assert.doesNotThrow(() => parseAcceptanceDocument(JSON.stringify(cyclic)));
  const duplicated = validDoc();
  duplicated.machines[0].transitions.push({ from: 'draft', to: 'done', event: '提交' });
  assert.throws(() => parseAcceptanceDocument(JSON.stringify(duplicated)), (error) => error instanceof ValidationError && error.issues.some((line) => line.includes('重复的迁移')));
});

test('multiple machines require unique ids', () => {
  const doc = validDoc();
  doc.machines.push(structuredClone(doc.machines[0]));
  assert.throws(() => parseAcceptanceDocument(JSON.stringify(doc)), (error) => error instanceof ValidationError && error.issues.some((line) => line.includes('状态机 id 重复')));
});

test('render simplifies diagram text to state labels and single-line event and guard', () => {
  const longEvent = '一个非常非常长的超时之后自动重新发起请求事件';
  const longGuard = '超时之后等待一段时间自动重新检查全部条件';
  const doc = parseAcceptanceDocument(JSON.stringify({
    schema_version: 1,
    acceptance: { kind: 'feature', id: 'concise', title: '简化渲染验收' },
    machines: [{
      id: 'concise-flow',
      title: '简化渲染',
      initial: 'draft',
      states: [
        { id: 'draft', label: '草稿', note: '节点说明不应画在图内' },
        { id: 'done', label: '完成', note: '完成说明' },
      ],
      transitions: [
        { from: 'draft', to: 'done', event: '提交', guard: '全部检查通过', action: '写入归档文件' },
        { from: 'draft', to: 'draft', event: longEvent, guard: longGuard, action: '累计重试次数' },
      ],
    }],
  }));
  const machine = doc.machines[0];
  const { svg, width } = renderMachineSvg(doc, machine);
  const visible = [...svg.matchAll(/<text[^>]*>(.*?)<\/text>/g)].map((match) => match[1]);
  assert.ok(width >= 1180);
  assert.ok(visible.includes('草稿'));
  assert.ok(visible.includes('完成'));
  assert.ok(visible.includes('提交'));
  assert.ok(visible.includes('[全部检查通过]'));
  assert.ok(visible.some((line) => line.endsWith('…')));
  assert.ok(!visible.some((line) => line.includes('节点说明不应画在图内')));
  assert.ok(!visible.some((line) => line.includes('写入归档文件')));
  assert.ok(!visible.some((line) => line.includes('累计重试次数')));
  assert.ok(!visible.some((line) => line === longEvent || line === '[' + longGuard + ']'));
  const titles = [...svg.matchAll(/<title>(.*?)<\/title>/g)].map((match) => match[1]);
  assert.ok(titles.includes('草稿：节点说明不应画在图内'));
  assert.ok(titles.includes('提交 [全部检查通过] / 写入归档文件'));
  assert.ok(titles.includes(longEvent + ' [' + longGuard + '] / 累计重试次数'));
});

test('render writes SVG, PNG, evidence.json, record page, and gallery with consistent hashes', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pfk-render-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { dir, input } = writeDoc(root, 'feature-demo', makeDoc('feature'));
  const outcome = await renderAcceptanceFile(input, { acceptanceRoot: root, rebuildGallery: true });
  assert.equal(outcome.record.acceptance.kind, 'feature');
  assert.equal(outcome.record.machines.length, 2);
  assert.equal(outcome.galleryErrors.length, 0);
  for (const machine of outcome.record.machines) {
    const svg = readFileSync(join(dir, machine.svg.file));
    const png = readFileSync(join(dir, machine.png.file));
    assert.equal(sha256(svg), machine.svg.sha256);
    assert.equal(svg.length, machine.svg.bytes);
    assert.equal(sha256(png), machine.png.sha256);
    assert.equal(png.length, machine.png.bytes);
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.ok(machine.png.width >= machine.svg.width);
    const svgText = svg.toString('utf8');
    assert.ok(svgText.startsWith('<svg '));
    assert.ok(!svgText.includes('<script>alert(1)</script>'));
    assert.ok(svgText.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!svgText.includes('onload='));
  }
  const evidence = JSON.parse(readFileSync(join(dir, 'evidence.json'), 'utf8'));
  assert.equal(evidence.source.sha256, sha256(readFileSync(input)));
  assert.equal(evidence.generator.png_scale, 2);
  const recordHtml = readFileSync(join(dir, 'index.html'), 'utf8');
  assert.ok(recordHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!recordHtml.includes('<script>alert(1)</script>'));
  assert.ok(recordHtml.includes('href="evidence.json"'));
  assert.ok(recordHtml.includes('src="review-flow.png"'));
  assert.ok(recordHtml.includes('打开 SVG 原图'));
  const gallery = readFileSync(join(root, 'index.html'), 'utf8');
  assert.ok(gallery.includes('新功能验收'));
  assert.ok(gallery.includes('feature-demo/index.html'));
  assert.ok(!gallery.includes('<script>alert(1)</script>'));
  assert.ok(!gallery.includes('src="http'));
  const pngBefore = sha256(readFileSync(join(dir, 'review-flow.png')));
  const evidenceBefore = readFileSync(join(dir, 'evidence.json'), 'utf8');
  await renderAcceptanceFile(input, { acceptanceRoot: root, rebuildGallery: true });
  assert.equal(sha256(readFileSync(join(dir, 'review-flow.png'))), pngBefore);
  assert.equal(readFileSync(join(dir, 'evidence.json'), 'utf8'), evidenceBefore);
});

test('rerender removes stale machine artifacts and all three acceptance kinds appear in gallery', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pfk-kinds-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const kind of ['issue', 'feature', 'pr']) {
    const { input } = writeDoc(root, kind + '-demo', makeDoc(kind));
    await renderAcceptanceFile(input, { acceptanceRoot: root, rebuildGallery: true });
  }
  const galleryHtml = readFileSync(join(root, 'index.html'), 'utf8');
  assert.ok(galleryHtml.includes('Issue 验收'));
  assert.ok(galleryHtml.includes('新功能验收'));
  assert.ok(galleryHtml.includes('PR 合并前验收'));
  const gallery = buildGallery(root);
  assert.equal(gallery.recordCount, 3);
  const featureInput = join(root, 'feature-demo', 'acceptance.yaml');
  const shortened = makeDoc('feature');
  shortened.machines = [shortened.machines[0]];
  writeFileSync(featureInput, JSON.stringify(shortened, null, 2), 'utf8');
  const outcome = await renderAcceptanceFile(featureInput, { acceptanceRoot: root, rebuildGallery: true });
  assert.equal(outcome.record.machines.length, 1);
  assert.ok(!existsSync(join(root, 'feature-demo', 'vertical-flow.svg')));
  assert.ok(!existsSync(join(root, 'feature-demo', 'vertical-flow.png')));
  assert.ok(existsSync(join(root, 'feature-demo', 'review-flow.png')));
});

test('gallery preview only serves GET/HEAD inside its root', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pfk-view-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { input } = writeDoc(root, 'feature-demo', makeDoc('feature'));
  await renderAcceptanceFile(input, { acceptanceRoot: root, rebuildGallery: true });
  const server = await startGalleryServer(root, { port: 0 });
  t.after(async () => server.close());
  const home = await fetch(server.url);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type') ?? '', /text\/html/);
  assert.ok((await home.text()).includes('验收证据静态画廊'));
  const png = await fetch(server.url + 'feature-demo/review-flow.png');
  assert.equal(png.status, 200);
  assert.equal(png.headers.get('content-type'), 'image/png');
  const denied = await fetch(server.url, { method: 'POST' });
  assert.equal(denied.status, 405);
  const escaped = await fetch(server.url + '..%2F..%2Fpackage.json');
  assert.equal(escaped.status, 403);
});

const FRAGMENT_YAML = `schema_version: 1
acceptance:
  kind: feature
  id: fragment-demo
  title: 片段复用验收
fragments:
  shared:
    states:
      - id: draft
        label: 草稿
        note: 共享起始状态
      - id: review
        label: 评审中
        tone: info
    transitions:
      - from: draft
        to: review
        event: 提交评审
    notes:
      - 共享片段说明
machines:
  - id: flow-a
    title: 流程 A
    initial: draft
    fragments: &uses-shared [shared]
    states:
      - id: done-a
        label: 完成 A
        tone: success
    transitions:
      - from: review
        to: done-a
        event: 通过
  - id: flow-b
    title: 流程 B
    initial: draft
    fragments: *uses-shared
    states:
      - id: done-b
        label: 完成 B
        tone: success
    transitions:
      - from: review
        to: done-b
        event: 归档
    notes:
      - 流程 B 自己的说明
`;

test('fragments merge states, transitions and notes into each machine before validation', () => {
  const doc = parseAcceptanceDocument(FRAGMENT_YAML, 'fragment-demo');
  assert.equal(doc.machines.length, 2);
  assert.deepEqual(doc.machines[0].states.map((state) => state.id), ['draft', 'review', 'done-a']);
  assert.deepEqual(doc.machines[1].states.map((state) => state.id), ['draft', 'review', 'done-b']);
  assert.equal(doc.machines[0].states[0].tone, 'neutral');
  assert.equal(doc.machines[0].states[0].note, '共享起始状态');
  assert.equal(doc.machines[0].states[1].tone, 'info');
  assert.deepEqual(doc.machines[0].transitions.map((transition) => transition.from + '>' + transition.to), ['draft>review', 'review>done-a']);
  assert.deepEqual(doc.machines[1].transitions.map((transition) => transition.from + '>' + transition.to), ['draft>review', 'review>done-b']);
  assert.deepEqual(doc.machines[0].notes, ['共享片段说明']);
  assert.deepEqual(doc.machines[1].notes, ['共享片段说明', '流程 B 自己的说明']);
  assert.deepEqual(terminalStates(doc.machines[0]), ['done-a']);
  assert.deepEqual(terminalStates(doc.machines[1]), ['done-b']);
  assert.ok(!('fragments' in doc.machines[0]));
  assert.ok(!('fragments' in doc.machines[1]));
  assert.equal(doc.machines[0].states[1].id, doc.machines[1].states[1].id);
});

test('old YAML without fragments stays compatible and real acceptance definitions still parse', () => {
  const legacy = `schema_version: 1
acceptance:
  kind: pr
  id: legacy
  title: 旧定义
machines:
  - id: legacy-flow
    title: 旧流程
    initial: start
    states:
      - id: start
        label: 开始
      - id: end
        label: 结束
    transitions:
      - from: start
        to: end
        event: 完成
`;
  const doc = parseAcceptanceDocument(legacy, 'legacy');
  assert.equal(doc.machines[0].direction, 'LR');
  assert.equal(doc.machines[0].states[0].tone, 'neutral');
  assert.deepEqual(doc.machines[0].notes, []);
  assert.deepEqual(terminalStates(doc.machines[0]), ['end']);
  assert.ok(!('fragments' in doc));
  const framework = readFileSync(new URL('../state-machine-evidence/acceptance/framework/acceptance.yaml', import.meta.url), 'utf8');
  assert.doesNotThrow(() => parseAcceptanceDocument(framework, 'framework'));
});

test('fragments reject unknown names, unknown fields, duplicates and limits', () => {
  const unknown = validDoc();
  unknown.machines[0].fragments = ['ghost'];
  assert.throws(() => parseAcceptanceDocument(JSON.stringify(unknown)), (error) => error instanceof ValidationError && error.issues.some((line) => line.includes('未定义的片段') && line.includes('ghost')));

  const unknownField = validDoc();
  unknownField.fragments = { shared: { states: [{ id: 'draft', label: '草稿' }], extra: true } };
  unknownField.machines[0].fragments = ['shared'];
  assert.throws(() => parseAcceptanceDocument(JSON.stringify(unknownField)), (error) => error instanceof ValidationError && error.issues.some((line) => line.includes('Unrecognized key')));

  const duplicated = validDoc();
  duplicated.fragments = { shared: { states: [{ id: 'draft', label: '草稿' }], transitions: [{ from: 'draft', to: 'done', event: '提交' }] } };
  duplicated.machines[0].fragments = ['shared'];
  assert.throws(() => parseAcceptanceDocument(JSON.stringify(duplicated)), (error) => error instanceof ValidationError && error.issues.some((line) => line.includes('状态 id 重复')) && error.issues.some((line) => line.includes('重复的迁移')));

  const tooManyStates = validDoc();
  tooManyStates.fragments = { shared: { states: Array.from({ length: 15 }, (_, index) => ({ id: 'f' + index, label: '片段 ' + index })) } };
  tooManyStates.machines[0].initial = 'f0';
  tooManyStates.machines[0].fragments = ['shared'];
  tooManyStates.machines[0].transitions = [{ from: 'f0', to: 'draft', event: '进入草稿' }, { from: 'draft', to: 'done', event: '提交' }];
  assert.throws(() => parseAcceptanceDocument(JSON.stringify(tooManyStates)), (error) => error instanceof ValidationError && error.issues.some((line) => line.includes('状态数超过上限 16')));

  const tooManyTransitions = validDoc();
  tooManyTransitions.fragments = { shared: { transitions: Array.from({ length: 40 }, (_, index) => ({ from: 'draft', to: 'done', event: 'e' + index })) } };
  tooManyTransitions.machines[0].fragments = ['shared'];
  assert.throws(() => parseAcceptanceDocument(JSON.stringify(tooManyTransitions)), (error) => error instanceof ValidationError && error.issues.some((line) => line.includes('迁移数超过上限 40')));

  const tooManyNotes = validDoc();
  tooManyNotes.fragments = { shared: { notes: Array.from({ length: 6 }, (_, index) => '片段说明 ' + index) } };
  tooManyNotes.machines[0].fragments = ['shared'];
  tooManyNotes.machines[0].notes = ['机器说明'];
  assert.throws(() => parseAcceptanceDocument(JSON.stringify(tooManyNotes)), (error) => error instanceof ValidationError && error.issues.some((line) => line.includes('notes 超过上限 6')));

  const tooManyFragments = validDoc();
  tooManyFragments.machines[0].fragments = Array.from({ length: 9 }, (_, index) => 'f' + index);
  assert.throws(() => parseAcceptanceDocument(JSON.stringify(tooManyFragments)), (error) => error instanceof ValidationError && error.issues.some((line) => line.includes('fragments 最多 8 个')));
});

test('template prints valid starter YAML, default and overridden ids, and exits 2 on unknown template', async () => {
  const ids = { issue: 'issue-demo', feature: 'feature-demo', pr: 'pr-demo' };
  for (const kind of ['issue', 'feature', 'pr']) {
    const result = await captureConsole(() => runStateMachine(['template', kind]));
    assert.equal(result.code, 0);
    const doc = parseAcceptanceDocument(result.stdout, 'template-' + kind);
    assert.equal(doc.acceptance.kind, kind);
    assert.equal(doc.acceptance.id, ids[kind]);
    assert.ok(doc.machines.length >= 1);
    assert.ok(!result.stdout.includes('✔'));
    assert.ok(!result.stdout.includes('#'));

    const custom = await captureConsole(() => runStateMachine(['template', kind, '--id', kind + '-custom']));
    assert.equal(custom.code, 0);
    assert.equal(parseAcceptanceDocument(custom.stdout, 'template-custom').acceptance.id, kind + '-custom');
  }
  const unknown = await captureConsole(() => runStateMachine(['template', 'unknown']));
  assert.equal(unknown.code, 2);
  assert.equal(unknown.stdout, '');
  assert.ok(unknown.stderr.includes('未知模板'));
  const prefixed = await captureConsole(() => runStateMachine(['template', 'feature', '--id', 'feature-already']));
  assert.equal(prefixed.code, 0);
  assert.equal(parseAcceptanceDocument(prefixed.stdout, 'template-prefixed').acceptance.id, 'feature-already');
});

test('render --json prints only a compact digest whose hashes match evidence.json', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pfk-digest-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { dir, input } = writeDoc(root, 'feature-digest', makeDoc('feature'));
  const result = await captureConsole(() => runStateMachine(['render', input, '--root', root, '--json']));
  assert.equal(result.code, 0);
  assert.equal(result.stderr, '');
  assert.ok(!result.stdout.includes('\n'));
  assert.ok(!result.stdout.includes('✔'));
  assert.ok(!result.stdout.includes('<svg'));
  assert.ok(!result.stdout.includes('data:image'));
  const digest = JSON.parse(result.stdout);
  const evidence = JSON.parse(readFileSync(join(dir, 'evidence.json'), 'utf8'));
  assert.deepEqual(Object.keys(digest), ['acceptance', 'machines', 'artifacts', 'evidence', 'source', 'totalBytes']);
  assert.deepEqual(digest.acceptance, { kind: evidence.acceptance.kind, id: evidence.acceptance.id, title: evidence.acceptance.title });
  assert.deepEqual(digest.machines, evidence.machines.map((machine) => ({ id: machine.id, title: machine.title, states: machine.state_count, transitions: machine.transition_count, initial: machine.initial, terminal: machine.terminal_states })));
  const expectedArtifacts = evidence.machines.flatMap((machine) => [machine.svg, machine.png]);
  assert.equal(digest.artifacts.length, expectedArtifacts.length);
  for (const [index, artifact] of digest.artifacts.entries()) {
    const expected = expectedArtifacts[index];
    assert.ok(artifact.path.endsWith(expected.file));
    assert.equal(artifact.bytes, expected.bytes);
    assert.equal(artifact.sha256, expected.sha256);
    assert.equal(artifact.width, expected.width);
    assert.equal(artifact.height, expected.height);
    const bytes = readFileSync(artifact.path);
    assert.equal(bytes.length, artifact.bytes);
    assert.equal(sha256(bytes), artifact.sha256);
    assert.ok(!('content' in artifact));
  }
  assert.equal(digest.evidence.sha256, sha256(readFileSync(join(dir, 'evidence.json'))));
  assert.deepEqual(digest.source, { sha256: evidence.source.sha256 });
  assert.equal(digest.totalBytes, expectedArtifacts.reduce((sum, artifact) => sum + artifact.bytes, 0));
  assert.ok(existsSync(join(dir, 'index.html')));
  assert.ok(existsSync(join(root, 'index.html')));
  assert.ok(result.stdout.length < readFileSync(join(dir, 'review-flow.png')).length + readFileSync(join(dir, 'vertical-flow.png')).length);
});

test('render without --json keeps the human summary output', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pfk-render-log-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { input } = writeDoc(root, 'feature-log', makeDoc('feature'));
  const result = await captureConsole(() => runStateMachine(['render', input, '--root', root]));
  assert.equal(result.code, 0);
  assert.ok(result.stdout.includes('✔'));
  assert.ok(result.stdout.includes('review-flow.svg'));
  assert.ok(result.stdout.includes('证据记录'));
  assert.ok(result.stdout.includes('画廊'));
});
