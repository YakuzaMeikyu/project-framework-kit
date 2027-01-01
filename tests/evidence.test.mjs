import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runEvidence } from '../src/commands/evidence.ts';
import { encodeAnimatedGif } from '../src/evidence/gif.ts';
import { cropRgb, grayThumb, parseCrop, resizeRgb, rgbToRgba } from '../src/evidence/image.ts';
import { analyzeFramesDir, computeMetrics } from '../src/evidence/metrics.ts';
import { decodePng, encodePngRgb, sha256Hex } from '../src/evidence/png.ts';
import { isProcessAlive, reapTargets } from '../src/evidence/process.ts';
import { buildGif, parsePosition, parseSize, readSession, roundTo } from '../src/evidence/session.ts';
import { parseSteps } from '../src/evidence/steps.ts';
import { allocatePort, doctorEvidence, isExecutableFile, pickDisplayNumber, resolveTool, toolMissingMessage } from '../src/evidence/tools.ts';

function solidRgb(width, height, r, g, b) {
  const out = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    out[i * 3] = r;
    out[i * 3 + 1] = g;
    out[i * 3 + 2] = b;
  }
  return out;
}

function fakeTool(dir, name, version) {
  const file = join(dir, name);
  writeFileSync(file, '#!/bin/sh\necho "' + version + '"\n');
  chmodSync(file, 0o755);
  return file;
}

async function runEvidenceCaptured(args) {
  const logs = [];
  const errors = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (...parts) => logs.push(parts.join(' '));
  console.error = (...parts) => errors.push(parts.join(' '));
  try {
    const code = await runEvidence([...args]);
    return { code, stdout: logs.join('\n'), stderr: errors.join('\n') };
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

test('evidence parses size, position, crop and steps', () => {
  assert.deepEqual(parseSize('900x600'), { width: 900, height: 600 });
  assert.throws(() => parseSize('90x600'), /至少 100x100/);
  assert.deepEqual(parsePosition('20,30'), { x: 20, y: 30 });
  assert.throws(() => parsePosition('-1,0'), /不能为负/);
  assert.deepEqual(parseCrop('10,20,30,40'), { x: 10, y: 20, width: 30, height: 40 });
  assert.throws(() => parseCrop('1,2,3'), /四个整数/);
  assert.throws(() => parseCrop('0,0,0,10'), /w>0/);
  const steps = parseSteps({
    steps: [
      { op: 'click', x: 1, y: 2 },
      { op: 'type', text: 'hi' },
      { op: 'key', keys: ['ctrl', 'a'] },
      { op: 'scroll', direction: 'down', amount: 2, x: 5, y: 6 },
      { op: 'wait', ms: 5 },
      { op: 'shot', out: 'a.png', crop: [0, 0, 10, 10] },
    ],
  });
  assert.equal(steps.length, 6);
  assert.equal(steps[0].button, 1);
  assert.equal(steps[0].repeat, 1);
  assert.equal(steps[1].delay, 12);
  assert.deepEqual(steps[2].keys, ['ctrl', 'a']);
  assert.deepEqual(steps[5].crop, [0, 0, 10, 10]);
  assert.equal(parseSteps([{ op: 'move', x: 3, y: 4, at: 0.5 }])[0].at, 0.5);
  assert.throws(() => parseSteps([{ op: 'bogus' }]), /未知 op/);
  assert.throws(() => parseSteps([{ op: 'click', x: 1 }]), /必须同时提供/);
  assert.throws(() => parseSteps([{ op: 'scroll', direction: 'sideways' }]), /direction 必须是/);
  assert.throws(() => parseSteps([{ op: 'shot', out: 'a.png', crop: [0, 0, 1] }]), /crop 必须是/);
  assert.throws(() => parseSteps([{ op: 'click', x: 1, y: 2 }], { requireAt: true }), /需要 at/);
  assert.throws(() => parseSteps({ nope: [] }), /数组或 \{ "steps"/);
  assert.equal(roundTo(1.2345, 2), 1.23);
});

test('evidence PNG roundtrip and image transforms', () => {
  const width = 4;
  const height = 2;
  const rgb = Buffer.alloc(width * height * 3);
  for (let i = 0; i < rgb.length; i++) rgb[i] = (i * 11) % 256;
  const png = encodePngRgb(rgb, width, height);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(sha256Hex(png).length, 64);
  const decoded = decodePng(png);
  assert.equal(decoded.width, width);
  assert.equal(decoded.height, height);
  assert.deepEqual(decoded.rgb, rgb);
  assert.throws(() => decodePng(Buffer.from('not a png')), /不是有效的 PNG/);
  assert.throws(() => encodePngRgb(Buffer.alloc(3), 0, 1), /必须为正整数/);
  const cropped = cropRgb(rgb, width, height, { x: 1, y: 0, width: 2, height: 2 });
  assert.equal(cropped.length, 2 * 2 * 3);
  assert.deepEqual([...cropped.subarray(0, 6)], [...rgb.subarray(3, 9)]);
  assert.throws(() => cropRgb(rgb, width, height, { x: 3, y: 0, width: 2, height: 1 }), /超出窗口范围/);
  const resized = resizeRgb(solidRgb(4, 4, 10, 20, 30), 4, 4, 2, 2);
  assert.equal(resized.length, 12);
  assert.deepEqual([...resized.subarray(0, 3)], [10, 20, 30]);
  const identity = resizeRgb(rgb, width, height, width, height);
  assert.deepEqual(identity, rgb);
  const rgba = rgbToRgba(solidRgb(2, 2, 7, 8, 9), 4);
  assert.equal(rgba.length, 16);
  assert.deepEqual([...rgba.subarray(0, 4)], [7, 8, 9, 255]);
  const thumb = grayThumb(solidRgb(10, 10, 255, 255, 255), 10, 10, 4, 3);
  assert.deepEqual([...thumb], new Array(12).fill(255));
});

test('evidence metrics locate visual changes and long frames', () => {
  const frames = [
    { t: 0, rgb: solidRgb(16, 12, 0, 0, 0), width: 16, height: 12 },
    { t: 0.04, rgb: solidRgb(16, 12, 0, 0, 0), width: 16, height: 12 },
    { t: 0.08, rgb: solidRgb(16, 12, 255, 255, 255), width: 16, height: 12 },
    { t: 0.12, rgb: solidRgb(16, 12, 255, 255, 255), width: 16, height: 12 },
    { t: 0.16, rgb: solidRgb(16, 12, 255, 255, 255), width: 16, height: 12 },
  ];
  const metrics = computeMetrics(frames, { triggerAt: 0.05, longFrameMs: 50 });
  assert.equal(metrics.frames, 5);
  assert.equal(metrics.capture_span_s, 0.16);
  assert.equal(metrics.capture_fps, 25);
  assert.equal(metrics.avg_interval_ms, 40);
  assert.equal(metrics.max_interval_ms, 40);
  assert.equal(metrics.long_frames, 0);
  assert.equal(metrics.trigger_at_s, 0.05);
  assert.equal(metrics.trigger_to_first_change_ms, 30);
  assert.equal(metrics.first_change_frame, 2);
  assert.equal(metrics.last_change_frame, 2);
  assert.equal(metrics.visual_change_duration_ms, 0);
  assert.equal(metrics.changed_frames, 1);
  assert.equal(metrics.settle_after_last_change_ms, 40);
  assert.equal(metrics.trigger_to_settled_ms, 70);
  assert.equal(metrics.top_diffs[0].diff, 255);
  const slow = computeMetrics(
    [
      { t: 0, rgb: solidRgb(4, 4, 0, 0, 0), width: 4, height: 4 },
      { t: 0.2, rgb: solidRgb(4, 4, 0, 0, 0), width: 4, height: 4 },
    ],
    { longFrameMs: 50 },
  );
  assert.equal(slow.long_frames, 1);
  assert.equal(slow.max_interval_ms, 200);
  assert.equal(slow.trigger_at_s, null);
  assert.equal(slow.trigger_to_first_change_ms, null);
  const none = computeMetrics([], {});
  assert.equal(none.frames, 0);
  assert.equal(none.capture_fps, null);
  const dir = mkdtempSync(join(tmpdir(), 'pfk-evidence-metrics-'));
  try {
    const meta = {
      width: 16,
      height: 12,
      fps: 25,
      duration_s: 0.16,
      started_at: '2026-01-01T00:00:00.000Z',
      triggerAt: 0.05,
      actions: [],
      frames: [
        { i: 0, t: 0, file: 'f000.png' },
        { i: 1, t: 0.04, file: 'f001.png' },
        { i: 2, t: 0.08, file: 'f002.png' },
      ],
    };
    writeFileSync(join(dir, 'f000.png'), encodePngRgb(solidRgb(16, 12, 0, 0, 0), 16, 12));
    writeFileSync(join(dir, 'f001.png'), encodePngRgb(solidRgb(16, 12, 0, 0, 0), 16, 12));
    writeFileSync(join(dir, 'f002.png'), encodePngRgb(solidRgb(16, 12, 255, 255, 255), 16, 12));
    writeFileSync(join(dir, 'frames.json'), JSON.stringify(meta, null, 2) + '\n');
    const analyzed = analyzeFramesDir(dir);
    assert.equal(analyzed.metrics.frames, 3);
    assert.equal(analyzed.metrics.trigger_to_first_change_ms, 30);
    assert.equal(analyzed.metrics.changed_frames, 1);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'metrics.json'), 'utf8')), analyzed.metrics);
    assert.throws(() => analyzeFramesDir(join(dir, 'missing')), /缺少帧元数据/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('evidence GIF encoding and frame selection', () => {
  const red = rgbToRgba(solidRgb(8, 6, 255, 0, 0), 48);
  const blue = rgbToRgba(solidRgb(8, 6, 0, 0, 255), 48);
  const gif = encodeAnimatedGif(
    [
      { rgba: red, width: 8, height: 6, delayMs: 100 },
      { rgba: blue, width: 8, height: 6, delayMs: 120 },
    ],
    { colors: 16 },
  );
  assert.equal(Buffer.from(gif.subarray(0, 6)).toString('ascii'), 'GIF89a');
  assert.equal(gif[6] | (gif[7] << 8), 8);
  assert.equal(gif[8] | (gif[9] << 8), 6);
  assert.ok(gif.length > 30);
  assert.equal(sha256Hex(gif), sha256Hex(Buffer.from(gif)));
  assert.throws(() => encodeAnimatedGif([]), /没有可编码的 GIF 帧/);
  const dir = mkdtempSync(join(tmpdir(), 'pfk-evidence-gif-'));
  try {
    const frames = [
      { i: 0, t: 0, file: 'f000.png' },
      { i: 1, t: 0.04, file: 'f001.png' },
      { i: 2, t: 0.08, file: 'f002.png' },
      { i: 3, t: 0.12, file: 'f003.png' },
      { i: 4, t: 0.16, file: 'f004.png' },
    ];
    writeFileSync(join(dir, 'f000.png'), encodePngRgb(solidRgb(8, 6, 255, 0, 0), 8, 6));
    writeFileSync(join(dir, 'f001.png'), encodePngRgb(solidRgb(8, 6, 255, 0, 0), 8, 6));
    writeFileSync(join(dir, 'f002.png'), encodePngRgb(solidRgb(8, 6, 0, 255, 0), 8, 6));
    writeFileSync(join(dir, 'f003.png'), encodePngRgb(solidRgb(8, 6, 0, 0, 255), 8, 6));
    writeFileSync(join(dir, 'f004.png'), encodePngRgb(solidRgb(8, 6, 0, 0, 255), 8, 6));
    writeFileSync(
      join(dir, 'frames.json'),
      JSON.stringify({ width: 8, height: 6, fps: 25, duration_s: 0.2, started_at: '2026-01-01T00:00:00.000Z', triggerAt: 0.08, actions: [], frames }, null, 2) + '\n',
    );
    const out = join(dir, 'out.gif');
    const result = buildGif(dir, out, { fps: 25, width: 4, colors: 8, trigger: 0.08, start: -0.04, end: 0.04 });
    assert.equal(result.frames, 3);
    assert.equal(result.width, 4);
    assert.equal(result.height, 3);
    assert.equal(result.trigger_at_s, 0.08);
    assert.equal(result.start_s, 0.04);
    assert.equal(result.end_s, 0.12);
    assert.equal(result.bytes, readFileSync(out).length);
    assert.equal(result.sha256, sha256Hex(readFileSync(out)));
    assert.equal(Buffer.from(readFileSync(out).subarray(0, 3)).toString('ascii'), 'GIF');
    const cropped = buildGif(dir, join(dir, 'crop.gif'), { fps: 25, width: 2, trigger: 0.08, start: -0.04, end: 0.04, crop: '1,1,4,4' });
    assert.equal(cropped.width, 2);
    assert.equal(cropped.height, 2);
    assert.throws(() => buildGif(dir, join(dir, 'bad.gif'), { fps: 25, start: 9, end: 10, trigger: null }), /时间范围/);
    assert.throws(() => buildGif(join(dir, 'missing'), out, {}), /缺少帧元数据/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('evidence resolves tools, displays, ports and sessions', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pfk-evidence-tools-'));
  try {
    const binDir = join(root, 'bin');
    const home = join(root, 'home');
    mkdirSync(binDir, { recursive: true });
    mkdirSync(join(home, '.cache', 'chrome-cft', 'chrome-linux64'), { recursive: true });
    const cachedChrome = fakeTool(join(home, '.cache', 'chrome-cft', 'chrome-linux64'), 'chrome', 'fake-chrome 1.0');
    const pathChrome = fakeTool(binDir, 'google-chrome', 'path-chrome 2.0');
    const xvfb = fakeTool(binDir, 'Xvfb', 'xvfb');
    const xdotool = fakeTool(binDir, 'xdotool', 'xdotool 3.0');
    assert.equal(isExecutableFile(cachedChrome), true);
    assert.equal(isExecutableFile(join(root, 'missing')), false);
    const base = { env: {}, pathDirs: [], home, candidatePaths: { chrome: [cachedChrome], xvfb: [], xdotool: [] } };
    const candidate = resolveTool('chrome', {}, base);
    assert.equal(candidate.bin, cachedChrome);
    assert.equal(candidate.source, 'candidate');
    assert.match(candidate.version, /fake-chrome 1.0/);
    const fromPath = resolveTool('chrome', {}, { env: {}, pathDirs: [binDir], home, candidatePaths: { chrome: [] } });
    assert.equal(fromPath.bin, pathChrome);
    assert.equal(fromPath.source, 'path');
    assert.match(fromPath.version, /path-chrome 2.0/);
    const fromEnv = resolveTool('xvfb', {}, { env: { PFK_XVFB: xvfb }, pathDirs: [], home, candidatePaths: { xvfb: [] } });
    assert.equal(fromEnv.bin, xvfb);
    assert.equal(fromEnv.source, 'env');
    const fromOption = resolveTool('xdotool', { xdotool }, { env: { PFK_XDOTOOL: '/nonexistent' }, pathDirs: [], home, candidatePaths: { xdotool: [] } });
    assert.equal(fromOption.bin, xdotool);
    assert.equal(fromOption.source, 'option');
    const invalidEnv = resolveTool('xvfb', {}, { env: { PFK_XVFB: '/nonexistent' }, pathDirs: [], home, candidatePaths: { xvfb: [] } });
    assert.equal(invalidEnv.bin, null);
    assert.equal(invalidEnv.source, 'invalid-env');
    assert.match(toolMissingMessage('xvfb', invalidEnv), /PFK_XVFB/);
    const invalidOption = resolveTool('xdotool', { xdotool: '/nonexistent' }, { env: {}, pathDirs: [], home, candidatePaths: { xdotool: [] } });
    assert.equal(invalidOption.source, 'invalid-option');
    assert.match(toolMissingMessage('xdotool', invalidOption), /不可执行/);
    const missing = resolveTool('xvfb', {}, base);
    assert.equal(missing.bin, null);
    assert.equal(missing.source, 'missing');
    assert.match(toolMissingMessage('chrome', missing), /缺少 chrome\/chromium/);
    const noCandidates = { chrome: [], xvfb: [], xdotool: [] };
    const tools = { env: {}, pathDirs: [binDir], home, platform: 'linux' };
    const okDoctor = doctorEvidence({ chrome: pathChrome, xvfb, xdotool }, tools);
    assert.equal(okDoctor.ok, true);
    assert.deepEqual(okDoctor.issues, []);
    const badDoctor = doctorEvidence({}, { env: {}, pathDirs: [], home: join(root, 'empty-home'), platform: 'linux', candidatePaths: noCandidates });
    assert.equal(badDoctor.ok, false);
    assert.equal(badDoctor.issues.length, 3);
    const winDoctor = doctorEvidence({ chrome: pathChrome, xvfb, xdotool }, { ...tools, platform: 'win32' });
    assert.equal(winDoctor.ok, false);
    assert.match(winDoctor.issues.join('\n'), /仅支持 Linux X11/);
    const displayDir = join(root, 'x11');
    const lockDir = join(root, 'locks');
    mkdirSync(displayDir, { recursive: true });
    mkdirSync(lockDir, { recursive: true });
    writeFileSync(join(displayDir, 'X90'), '');
    writeFileSync(join(lockDir, '.X91-lock'), '');
    assert.equal(pickDisplayNumber({ displayDir, lockDir, start: 90, end: 92 }), 92);
    writeFileSync(join(displayDir, 'X92'), '');
    assert.throws(() => pickDisplayNumber({ displayDir, lockDir, start: 90, end: 92 }), /没有可用的 X display/);
    assert.equal(pickDisplayNumber({ displayDir, lockDir, pinned: 123 }), 123);
    assert.throws(() => pickDisplayNumber({ pinned: 0 }), /正整数/);
    const port = await allocatePort('127.0.0.1');
    assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
    const sessionFile = join(root, 'session.json');
    assert.throws(() => readSession(sessionFile), /会话文件不存在/);
    writeFileSync(sessionFile, '{bad');
    assert.throws(() => readSession(sessionFile), /不是合法 JSON/);
    writeFileSync(sessionFile, JSON.stringify({ version: 1, display: ':90' }));
    assert.throws(() => readSession(sessionFile), /缺少必要字段/);
    writeFileSync(sessionFile, JSON.stringify({ version: 1, display: ':90', windowId: 1, window: { x: 0, y: 0, width: 10, height: 10 } }));
    assert.equal(readSession(sessionFile).dir, root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('evidence reaps detached session processes', { skip: process.platform !== 'linux' }, async (t) => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
  assert.ok(child.pid);
  const pid = child.pid;
  const exited = new Promise((resolve) => child.once('exit', () => resolve()));
  t.after(() => {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      void 0;
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(isProcessAlive(pid), true);
  const result = await reapTargets({ chromePid: pid }, { termTimeoutMs: 2500, killTimeoutMs: 1000 });
  assert.deepEqual(result.remaining, []);
  await Promise.race([exited, new Promise((_, reject) => setTimeout(() => reject(new Error('child 未被回收')), 2000))]);
  assert.equal(isProcessAlive(pid), false);
});

test('evidence capture validates flags and documents its options', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pfk-evidence-capture-'));
  try {
    const dir = join(root, 'session');
    const base = ['capture', '--url', 'http://127.0.0.1:1/', '--dir', dir];
    let result = await runEvidenceCaptured(['capture']);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /capture 需要 --url/);
    result = await runEvidenceCaptured(['capture', '--url', 'http://127.0.0.1:1/']);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /capture 需要 --dir/);
    result = await runEvidenceCaptured(['capture', '--url', 'http://127.0.0.1:1/', '--dir', dir, '--gif', join(root, 'out.gif')]);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /--gif 需要同时提供 --record/);
    result = await runEvidenceCaptured([...base, '--fps', '25']);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /--record/);
    result = await runEvidenceCaptured([...base, '--record-steps', join(root, 'steps.json')]);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /--record/);
    result = await runEvidenceCaptured([...base, '--record', '1', '--gif-fps', '10']);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /--gif/);
    result = await runEvidenceCaptured([...base, '--record', '1', '--gif-width', '700']);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /--gif/);
    result = await runEvidenceCaptured([...base, '--record', '1', '--gif-colors', '128']);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /--gif/);
    result = await runEvidenceCaptured([...base, '--crop', '0,0,10,10']);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /--crop 需要同时提供 --shot/);
    result = await runEvidenceCaptured([...base, '--bogus']);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /不接受额外参数/);
    assert.equal(existsSync(join(dir, 'session.json')), false);
    assert.equal(existsSync(join(dir, 'profile')), false);
    const help = await runEvidenceCaptured(['capture', '--help']);
    assert.equal(help.code, 0);
    assert.match(help.stdout, /--record-steps/);
    assert.match(help.stdout, /--gif-colors/);
    assert.match(help.stdout, /--clean-profile/);
    const usage = await runEvidenceCaptured(['help']);
    assert.equal(usage.code, 0);
    assert.match(usage.stdout, /pfk evidence capture --url <url> --dir <dir>/);
    assert.match(usage.stdout, /pfk evidence stop <session\.json> \[--json\] \[--clean-profile\]/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('evidence stop cleans the session profile only when requested', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pfk-evidence-stop-'));
  try {
    const profileDir = join(root, 'profile');
    mkdirSync(join(profileDir, 'Default'), { recursive: true });
    writeFileSync(join(profileDir, 'Default', 'Preferences'), '{}\n');
    writeFileSync(join(profileDir, 'SingletonLock'), 'lock');
    const sessionFile = join(root, 'session.json');
    const session = {
      version: 1,
      dir: root,
      display: ':65000',
      displayNumber: 65000,
      xvfbPid: 4194305,
      chromePid: 4194305,
      chromeBin: '/bin/false',
      xvfbBin: '/bin/false',
      xdotoolBin: null,
      profileDir,
      windowId: 1,
      window: { x: 0, y: 0, width: 800, height: 600 },
      screen: { width: 816, height: 616 },
      url: 'http://127.0.0.1:1/',
      lang: 'zh-CN',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    writeFileSync(sessionFile, JSON.stringify(session, null, 2) + '\n');
    const human = await runEvidenceCaptured(['stop', sessionFile]);
    assert.equal(human.code, 0);
    assert.match(human.stdout, /clean=true remaining=0 profile_removed=false/);
    assert.equal(existsSync(profileDir), true);
    const kept = await runEvidenceCaptured(['stop', sessionFile, '--json']);
    assert.equal(kept.code, 0);
    const keptResult = JSON.parse(kept.stdout);
    assert.equal(keptResult.ok, true);
    assert.deepEqual(keptResult.remaining, []);
    assert.equal(keptResult.profile_removed, false);
    assert.equal(existsSync(profileDir), true);
    const removed = await runEvidenceCaptured(['stop', sessionFile, '--json', '--clean-profile']);
    assert.equal(removed.code, 0);
    const removedResult = JSON.parse(removed.stdout);
    assert.equal(removedResult.ok, true);
    assert.deepEqual(removedResult.remaining, []);
    assert.equal(removedResult.profile_removed, true);
    assert.equal(existsSync(profileDir), false);
    const stored = JSON.parse(readFileSync(sessionFile, 'utf8'));
    assert.equal(typeof stored.stoppedAt, 'string');
    const afterClean = await runEvidenceCaptured(['stop', sessionFile, '--clean-profile']);
    assert.equal(afterClean.code, 0);
    assert.match(afterClean.stdout, /profile_removed=true/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
