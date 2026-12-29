import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { CropRect } from './image.js';
import { cropRgb, parseCrop, resizeRgb, rgbToRgba } from './image.js';
import { encodeAnimatedGif } from './gif.js';
import { analyzeFramesDir, type MetricsResult } from './metrics.js';
import { decodePng, encodePngRgb, sha256Hex } from './png.js';
import { findResidualProcesses, isProcessAlive, reapTargets, sleep, type ProcessInfo } from './process.js';
import { parseSteps, type Step } from './steps.js';
import { isExecutableFile, pickDisplayNumber, resolveTool, resolveTools, toolMissingMessage, type ToolOverrides, type ToolResolution } from './tools.js';
import { captureWindow, connectDisplay, waitForChromeWindow } from './x11.js';

export interface SessionWindow {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EvidenceSession {
  version: 1;
  dir: string;
  display: string;
  displayNumber: number;
  xvfbPid: number;
  chromePid: number;
  chromeBin: string;
  xvfbBin: string;
  xdotoolBin: string | null;
  profileDir: string;
  windowId: number;
  window: SessionWindow;
  screen: { width: number; height: number };
  url: string;
  lang: string;
  createdAt: string;
  stoppedAt?: string;
}

export interface StartSessionOptions extends ToolOverrides {
  url: string;
  dir: string;
  size?: string;
  position?: string;
  lang?: string;
  settleMs?: number;
  timeoutMs?: number;
  displayNumber?: number;
}

export interface ShotResult {
  path: string;
  width: number;
  height: number;
  bytes: number;
  sha256: string;
}

export interface ActionRecord {
  op: string;
  at: number;
  executedAt: number | null;
}

export interface RecordResult {
  framesDir: string;
  width: number;
  height: number;
  fps: number;
  duration_s: number;
  frameCount: number;
  triggerAt: number | null;
  actions: ActionRecord[];
  metricsPath: string;
  metrics: MetricsResult;
}

export interface GifResult {
  path: string;
  width: number;
  height: number;
  frames: number;
  duration_ms: number;
  bytes: number;
  sha256: string;
  trigger_at_s: number | null;
  start_s: number;
  end_s: number;
}

export function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function parseSize(value: string): { width: number; height: number } {
  const match = /^(\d+)x(\d+)$/.exec(value.trim());
  if (!match) throw new Error('size 必须是 WIDTHxHEIGHT: ' + value);
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (width < 100 || height < 100) throw new Error('窗口尺寸至少 100x100: ' + value);
  return { width, height };
}

export function parsePosition(value: string): { x: number; y: number } {
  const match = /^(-?\d+),(-?\d+)$/.exec(value.trim());
  if (!match) throw new Error('position 必须是 X,Y: ' + value);
  const x = Number(match[1]);
  const y = Number(match[2]);
  if (x < 0 || y < 0) throw new Error('窗口位置不能为负: ' + value);
  return { x, y };
}

export function sessionFilePath(dir: string): string {
  return join(resolve(dir), 'session.json');
}

export function readSession(file: string): EvidenceSession {
  const target = resolve(file);
  if (!existsSync(target)) throw new Error('会话文件不存在: ' + target);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(target, 'utf8'));
  } catch {
    throw new Error('会话文件不是合法 JSON: ' + target);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('会话文件格式非法: ' + target);
  const session = parsed as EvidenceSession;
  if (session.version !== 1 || typeof session.display !== 'string' || typeof session.windowId !== 'number' || !session.window) {
    throw new Error('会话文件缺少必要字段: ' + target);
  }
  if (!session.dir) session.dir = dirname(target);
  return session;
}

export function writeSession(file: string, session: EvidenceSession): void {
  const target = resolve(file);
  mkdirSync(dirname(target), { recursive: true });
  const temp = target + '.tmp';
  writeFileSync(temp, JSON.stringify(session, null, 2) + '\n', 'utf8');
  renameSync(temp, target);
}

function chromePreferences(): string {
  return JSON.stringify({
    translate: { enabled: false },
    translate_site_blacklist: ['127.0.0.1'],
    intl: { accept_languages: 'zh-CN,zh' },
    profile: { default_content_setting_values: { notifications: 2 } },
  });
}

function spawnDetached(bin: string, args: string[], logFile: string, env: NodeJS.ProcessEnv): number {
  mkdirSync(dirname(logFile), { recursive: true });
  const logFd = openSync(logFile, 'w');
  try {
    const child = spawn(bin, args, { detached: true, stdio: ['ignore', logFd, logFd], env });
    child.unref();
    if (!child.pid) throw new Error('无法启动进程: ' + bin);
    return child.pid;
  } finally {
    closeSync(logFd);
  }
}

function logTail(file: string, max = 900): string {
  try {
    const text = readFileSync(file, 'utf8').trim();
    return text.length > max ? text.slice(-max) : text;
  } catch {
    return '';
  }
}

async function waitForXvfb(displayNumber: number, pid: number, timeoutMs: number): Promise<void> {
  const socket = '/tmp/.X11-unix/X' + displayNumber;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) throw new Error('Xvfb 提前退出（display :' + displayNumber + '）');
    if (existsSync(socket)) {
      try {
        await connectAndClose(':' + displayNumber);
        return;
      } catch {
        void 0;
      }
    }
    await sleep(100);
  }
  throw new Error('等待 Xvfb 就绪超时（display :' + displayNumber + '）');
}

function connectAndClose(displayName: string): Promise<void> {
  return connectDisplay(displayName, 1500).then((connection) => connection.close());
}

function hasActiveSession(dir: string): boolean {
  const file = sessionFilePath(dir);
  if (!existsSync(file)) return false;
  let existing: EvidenceSession;
  try {
    existing = readSession(file);
  } catch {
    return false;
  }
  if (isProcessAlive(existing.chromePid) || isProcessAlive(existing.xvfbPid)) return true;
  return findResidualProcesses({ chromePid: existing.chromePid, xvfbPid: existing.xvfbPid, profileDir: existing.profileDir, displayNumber: existing.displayNumber }).length > 0;
}

async function cleanupStaleSession(dir: string): Promise<void> {
  const file = sessionFilePath(dir);
  if (!existsSync(file)) return;
  try {
    const existing = readSession(file);
    await reapTargets({ chromePid: existing.chromePid, xvfbPid: existing.xvfbPid, profileDir: existing.profileDir, displayNumber: existing.displayNumber }, { termTimeoutMs: 1500, killTimeoutMs: 800 });
    unlinkSync(file);
  } catch {
    return;
  }
}

export async function startSession(options: StartSessionOptions): Promise<EvidenceSession> {
  const url = options.url;
  if (!url || !/^(https?|file):\/\//.test(url)) throw new Error('url 必须是 http://、https:// 或 file:// 地址: ' + String(url));
  const dir = resolve(options.dir);
  const size = parseSize(options.size ?? '1400x1100');
  const position = parsePosition(options.position ?? '60,40');
  const lang = options.lang ?? 'zh-CN';
  const settleMs = options.settleMs ?? 1500;
  const timeoutMs = options.timeoutMs ?? 30000;
  if (!Number.isFinite(settleMs) || settleMs < 0) throw new Error('settle 必须是非负毫秒数');
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1000) throw new Error('timeout 必须是不小于 1000 的毫秒数');
  if (hasActiveSession(dir)) throw new Error('目录已有活动的采集会话，先运行 pfk evidence stop ' + sessionFilePath(dir));
  await cleanupStaleSession(dir);
  mkdirSync(dir, { recursive: true });
  const tools = resolveTools(options);
  for (const name of ['chrome', 'xvfb'] as const) {
    const tool = tools[name];
    if (!tool.bin) throw new Error((name === 'chrome' ? '无法启动 Chrome：' : '无法启动 Xvfb：') + toolMissingMessage(name, tool) + '（先运行 pfk evidence doctor 检查）');
  }
  const chromeBin = tools.chrome.bin as string;
  const xvfbBin = tools.xvfb.bin as string;
  const xdotoolBin = tools.xdotool.bin;
  const profileDir = join(dir, 'profile');
  const screens = { width: size.width + position.x + 16, height: size.height + position.y + 16 };
  const attempts = options.displayNumber !== undefined ? 1 : 5;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    let displayNumber = 0;
    try {
      displayNumber = pickDisplayNumber({ pinned: options.displayNumber ?? null });
    } catch (error) {
      lastError = error;
      break;
    }
    const display = ':' + displayNumber;
    let xvfbPid: number | null = null;
    let chromePid: number | null = null;
    const xvfbLog = join(dir, 'xvfb.log');
    const chromeLog = join(dir, 'chrome.log');
    try {
      xvfbPid = spawnDetached(xvfbBin, [display, '-screen', '0', screens.width + 'x' + screens.height + 'x24', '-ac', '-nolisten', 'tcp', '-noreset'], xvfbLog, { ...process.env });
      await waitForXvfb(displayNumber, xvfbPid, 10000);
      rmSync(profileDir, { recursive: true, force: true });
      mkdirSync(join(profileDir, 'Default'), { recursive: true });
      writeFileSync(join(profileDir, 'Default', 'Preferences'), chromePreferences(), 'utf8');
      const env: NodeJS.ProcessEnv = { ...process.env, DISPLAY: display };
      delete env.WAYLAND_DISPLAY;
      const chromeArgs = [
        '--ozone-platform=x11',
        '--test-type',
        '--disable-infobars',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--no-first-run',
        '--no-default-browser-check',
        '--password-store=basic',
        '--disable-features=Translate,TranslateUI',
        '--disable-translate',
        '--lang=' + lang,
        '--accept-lang=' + lang + ',zh',
        '--user-data-dir=' + profileDir,
        '--window-size=' + size.width + ',' + size.height,
        '--window-position=' + position.x + ',' + position.y,
        '--app=' + url,
      ];
      chromePid = spawnDetached(chromeBin, chromeArgs, chromeLog, env);
      const candidate = await waitForChromeWindow(display, size.width, size.height, {
        timeoutMs,
        isChromeAlive: () => isProcessAlive(chromePid),
      });
      await sleep(settleMs);
      if (!isProcessAlive(chromePid)) throw new Error('Chrome 在会话就绪前退出: ' + logTail(chromeLog));
      if (!isProcessAlive(xvfbPid)) throw new Error('Xvfb 在会话就绪前退出: ' + logTail(xvfbLog));
      const now = new Date().toISOString();
      const session: EvidenceSession = {
        version: 1,
        dir,
        display,
        displayNumber,
        xvfbPid,
        chromePid,
        chromeBin,
        xvfbBin,
        xdotoolBin,
        profileDir,
        windowId: candidate.windowId,
        window: { x: candidate.x, y: candidate.y, width: candidate.width, height: candidate.height },
        screen: screens,
        url,
        lang,
        createdAt: now,
      };
      writeSession(sessionFilePath(dir), session);
      return session;
    } catch (error) {
      lastError = error;
      await reapTargets({ chromePid, xvfbPid, profileDir, displayNumber }, { termTimeoutMs: 1500, killTimeoutMs: 800 });
      if (options.displayNumber !== undefined) break;
      if (chromePid !== null) break;
    }
  }
  throw new Error('启动证据采集会话失败: ' + (lastError instanceof Error ? lastError.message : String(lastError)));
}

export async function stopSession(session: EvidenceSession): Promise<{ ok: boolean; remaining: ProcessInfo[]; stoppedAt: string }> {
  const { remaining } = await reapTargets({
    chromePid: session.chromePid,
    xvfbPid: session.xvfbPid,
    profileDir: session.profileDir,
    displayNumber: session.displayNumber,
  });
  const stoppedAt = new Date().toISOString();
  const file = sessionFilePath(session.dir);
  if (existsSync(file)) {
    try {
      const current = readSession(file);
      current.stoppedAt = stoppedAt;
      writeSession(file, current);
    } catch {
      void 0;
    }
  }
  return { ok: remaining.length === 0, remaining, stoppedAt };
}

export async function captureShot(session: EvidenceSession, outPath: string, crop?: CropRect): Promise<ShotResult> {
  const connection = await connectDisplay(session.display);
  try {
    const captured = await captureWindow(connection, session.windowId, crop);
    const png = encodePngRgb(captured.rgb, captured.width, captured.height);
    const target = resolve(outPath);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, png);
    return { path: target, width: captured.width, height: captured.height, bytes: png.length, sha256: sha256Hex(png) };
  } finally {
    connection.close();
  }
}

function resolveXdotool(session: EvidenceSession): string {
  if (session.xdotoolBin && isExecutableFile(session.xdotoolBin)) return session.xdotoolBin;
  const resolution: ToolResolution = resolveTool('xdotool');
  if (!resolution.bin) throw new Error(toolMissingMessage('xdotool', resolution));
  return resolution.bin;
}

function runXdotool(bin: string, display: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolveRun, rejectRun) => {
    execFile(bin, args, { encoding: 'utf8', timeout: 20000, windowsHide: true, env: { ...process.env, DISPLAY: display } }, (error, stdout, stderr) => {
      if (error) {
        rejectRun(new Error('xdotool ' + args.join(' ') + ' 失败: ' + (String(stderr).trim() || error.message)));
        return;
      }
      resolveRun({ stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

function windowPoint(session: EvidenceSession, step: Step): { x: number; y: number } {
  const x = (step.x ?? 0) + session.window.x;
  const y = (step.y ?? 0) + session.window.y;
  return { x, y };
}

function scrollButton(direction: string): number {
  if (direction === 'up') return 4;
  if (direction === 'down') return 5;
  if (direction === 'left') return 6;
  return 7;
}

export async function executeStep(session: EvidenceSession, xdotoolBin: string, step: Step): Promise<Record<string, unknown>> {
  if (step.op === 'wait') {
    await sleep(step.ms ?? 0);
    return { op: 'wait', ms: step.ms ?? 0 };
  }
  if (step.op === 'shot') {
    const out = step.out as string;
    const target = isAbsolute(out) ? out : resolve(session.dir, out);
    const crop = step.crop ? { x: step.crop[0], y: step.crop[1], width: step.crop[2], height: step.crop[3] } : undefined;
    const result = await captureShot(session, target, crop);
    return { op: 'shot', ...result };
  }
  if (step.op === 'move') {
    const point = windowPoint(session, step);
    await runXdotool(xdotoolBin, session.display, ['mousemove', String(point.x), String(point.y)]);
    return { op: 'move', x: point.x, y: point.y };
  }
  if (step.op === 'click') {
    if (step.x !== undefined && step.y !== undefined) {
      const point = windowPoint(session, step);
      await runXdotool(xdotoolBin, session.display, ['mousemove', String(point.x), String(point.y)]);
    }
    await runXdotool(xdotoolBin, session.display, ['click', '--repeat', String(step.repeat ?? 1), '--delay', '80', String(step.button ?? 1)]);
    return { op: 'click', x: step.x ?? null, y: step.y ?? null, button: step.button ?? 1, repeat: step.repeat ?? 1 };
  }
  if (step.op === 'scroll') {
    if (step.x !== undefined && step.y !== undefined) {
      const point = windowPoint(session, step);
      await runXdotool(xdotoolBin, session.display, ['mousemove', String(point.x), String(point.y)]);
    }
    await runXdotool(xdotoolBin, session.display, ['click', '--repeat', String(step.amount ?? 1), '--delay', '40', String(scrollButton(step.direction ?? 'down'))]);
    return { op: 'scroll', direction: step.direction ?? 'down', amount: step.amount ?? 1 };
  }
  if (step.op === 'key') {
    await runXdotool(xdotoolBin, session.display, ['windowfocus', String(session.windowId)]);
    const keys = Array.isArray(step.keys) ? step.keys : [step.keys as string];
    await runXdotool(xdotoolBin, session.display, ['key', ...keys]);
    return { op: 'key', keys: step.keys ?? '' };
  }
  await runXdotool(xdotoolBin, session.display, ['windowfocus', String(session.windowId)]);
  await runXdotool(xdotoolBin, session.display, ['type', '--delay', String(step.delay ?? 12), '--', step.text ?? '']);
  return { op: 'type', text: step.text ?? '' };
}

export interface StepsRunResult {
  steps: Array<Record<string, unknown>>;
}

export async function runStepsFile(session: EvidenceSession, stepsFile: string): Promise<StepsRunResult> {
  const file = resolve(stepsFile);
  if (!existsSync(file)) throw new Error('步骤文件不存在: ' + file);
  let input: unknown;
  try {
    input = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Error('步骤文件不是合法 JSON: ' + file);
  }
  const steps = parseSteps(input);
  const xdotoolBin = resolveXdotool(session);
  const results: Array<Record<string, unknown>> = [];
  for (let index = 0; index < steps.length; index++) {
    const result = await executeStep(session, xdotoolBin, steps[index]);
    results.push({ index, ...result });
  }
  return { steps: results };
}

function parseRecordSteps(file: string): Step[] {
  const target = resolve(file);
  if (!existsSync(target)) throw new Error('步骤文件不存在: ' + target);
  let input: unknown;
  try {
    input = JSON.parse(readFileSync(target, 'utf8'));
  } catch {
    throw new Error('步骤文件不是合法 JSON: ' + target);
  }
  const steps = parseSteps(input, { requireAt: true });
  for (let index = 0; index < steps.length; index++) {
    if (steps[index].op === 'wait') throw new Error('步骤 ' + (index + 1) + ': record 模式用 at 调度，不支持 wait 步骤');
  }
  return steps;
}

export interface RecordOptions {
  out: string;
  duration: number;
  fps?: number;
  stepsFile?: string;
}

export async function recordSession(session: EvidenceSession, options: RecordOptions): Promise<RecordResult> {
  if (!Number.isFinite(options.duration) || options.duration <= 0) throw new Error('duration 必须是正数（秒）');
  const fps = options.fps ?? 25;
  if (!Number.isFinite(fps) || fps <= 0 || fps > 120) throw new Error('fps 必须在 0 到 120 之间');
  const steps = options.stepsFile ? parseRecordSteps(options.stepsFile) : [];
  const needsXdotool = steps.some((step) => step.op !== 'shot');
  const xdotoolBin = needsXdotool ? resolveXdotool(session) : null;
  const framesDir = resolve(options.out);
  mkdirSync(framesDir, { recursive: true });
  for (const entry of readdirSync(framesDir)) {
    if (/^f\d+\.png$/.test(entry)) unlinkSync(join(framesDir, entry));
  }
  for (const name of ['frames.json', 'metrics.json']) {
    const stale = join(framesDir, name);
    if (existsSync(stale)) unlinkSync(stale);
  }
  const connection = await connectDisplay(session.display);
  const t0 = Date.now();
  const durationMs = options.duration * 1000;
  const intervalMs = 1000 / fps;
  const actions: ActionRecord[] = steps.map((step) => ({ op: step.op, at: step.at ?? 0, executedAt: null }));
  const frames: Array<{ i: number; t: number; file: string }> = [];
  const timers: NodeJS.Timeout[] = [];
  const pending: Array<Promise<void>> = [];
  let triggerAt: number | null = null;
  let actionError: Error | null = null;
  let width = 0;
  let height = 0;
  for (let index = 0; index < steps.length; index++) {
    const step = steps[index];
    const record = actions[index];
    const timer = setTimeout(() => {
      record.executedAt = roundTo((Date.now() - t0) / 1000, 3);
      if (triggerAt === null && step.op !== 'shot') triggerAt = record.executedAt;
      if (xdotoolBin) {
        pending.push(
          executeStep(session, xdotoolBin, step)
            .then(() => undefined)
            .catch((error: unknown) => {
              if (!actionError) actionError = error instanceof Error ? error : new Error(String(error));
            }),
        );
      } else if (step.op === 'shot') {
        pending.push(
          executeStep(session, '', step)
            .then(() => undefined)
            .catch((error: unknown) => {
              if (!actionError) actionError = error instanceof Error ? error : new Error(String(error));
            }),
        );
      }
    }, Math.max(0, Math.round((step.at ?? 0) * 1000)));
    timers.push(timer);
  }
  try {
    let nextAt = t0;
    let index = 0;
    while (Date.now() - t0 < durationMs) {
      const wait = nextAt - Date.now();
      if (wait > 0) await sleep(Math.min(wait, 25));
      if (Date.now() < nextAt) continue;
      const captured = await captureWindow(connection, session.windowId);
      const grabAt = roundTo((Date.now() - t0) / 1000, 3);
      const png = encodePngRgb(captured.rgb, captured.width, captured.height);
      const fileName = 'f' + String(index).padStart(3, '0') + '.png';
      writeFileSync(join(framesDir, fileName), png);
      frames.push({ i: index, t: grabAt, file: fileName });
      width = captured.width;
      height = captured.height;
      index++;
      nextAt = t0 + index * intervalMs;
      if (Date.now() - t0 >= durationMs) break;
    }
  } finally {
    for (const timer of timers) clearTimeout(timer);
    connection.close();
  }
  await Promise.all(pending);
  if (actionError) throw actionError;
  if (!frames.length) throw new Error('没有采集到任何帧');
  const executedActions = actions.filter((action) => action.executedAt !== null);
  const metadata = {
    width,
    height,
    fps,
    duration_s: options.duration,
    started_at: new Date(t0).toISOString(),
    triggerAt: triggerAt === null ? null : roundTo(triggerAt, 3),
    actions: executedActions,
    frames,
  };
  writeFileSync(join(framesDir, 'frames.json'), JSON.stringify(metadata, null, 2) + '\n', 'utf8');
  const analyzed = analyzeFramesDir(framesDir, { triggerAt: metadata.triggerAt });
  return {
    framesDir,
    width,
    height,
    fps,
    duration_s: options.duration,
    frameCount: frames.length,
    triggerAt: metadata.triggerAt,
    actions: executedActions,
    metricsPath: join(framesDir, 'metrics.json'),
    metrics: analyzed.metrics,
  };
}

export interface GifCommandOptions {
  fps?: number;
  width?: number;
  colors?: number;
  start?: number;
  end?: number;
  trigger?: number;
  crop?: string;
}

export function buildGif(framesDirArg: string, outArg: string, options: GifCommandOptions = {}): GifResult {
  const framesDir = resolve(framesDirArg);
  const framesFile = join(framesDir, 'frames.json');
  if (!existsSync(framesFile)) throw new Error('缺少帧元数据: ' + framesFile);
  const meta = JSON.parse(readFileSync(framesFile, 'utf8')) as {
    width: number;
    height: number;
    triggerAt?: number | null;
    frames: Array<{ i: number; t: number; file: string }>;
  };
  if (!meta || !Array.isArray(meta.frames) || meta.frames.length === 0) throw new Error('帧元数据为空: ' + framesFile);
  const fps = options.fps ?? 15;
  if (!Number.isFinite(fps) || fps <= 0) throw new Error('gif fps 必须是正数');
  const targetWidth = options.width ?? 700;
  if (!Number.isInteger(targetWidth) || targetWidth < 2) throw new Error('gif width 必须是不小于 2 的整数');
  const colors = options.colors ?? 128;
  const crop = options.crop ? parseCrop(options.crop) : undefined;
  const trigger = options.trigger !== undefined ? options.trigger : typeof meta.triggerAt === 'number' ? meta.triggerAt : null;
  const startRel = options.start ?? (trigger !== null ? -0.4 : 0);
  const endRel = options.end ?? (trigger !== null ? 1.2 : Number.POSITIVE_INFINITY);
  const minT = trigger !== null ? trigger + startRel : startRel;
  const maxT = trigger !== null ? trigger + endRel : endRel;
  const selected = meta.frames.filter((frame) => frame.t >= minT && frame.t <= maxT);
  if (!selected.length) throw new Error('时间范围 [' + roundTo(minT, 3) + ', ' + roundTo(maxT, 3) + '] 内没有帧');
  const minGap = 0.85 / fps;
  const picked: Array<{ i: number; t: number; file: string }> = [];
  let lastT = Number.NEGATIVE_INFINITY;
  for (const frame of selected) {
    if (lastT === Number.NEGATIVE_INFINITY || frame.t - lastT >= minGap) {
      picked.push(frame);
      lastT = frame.t;
    }
  }
  if (!picked.length) picked.push(selected[0]);
  const gifFrames: Array<{ rgba: Uint8Array; width: number; height: number; delayMs: number }> = [];
  let outWidth = 0;
  let outHeight = 0;
  for (let index = 0; index < picked.length; index++) {
    const frame = picked[index];
    const png = decodePng(readFileSync(join(framesDir, frame.file)));
    const cropped = crop ? cropRgb(png.rgb, png.width, png.height, crop) : png.rgb;
    const srcWidth = crop ? crop.width : png.width;
    const srcHeight = crop ? crop.height : png.height;
    outWidth = targetWidth;
    outHeight = Math.max(2, Math.round((srcHeight * targetWidth) / srcWidth));
    const resized = resizeRgb(cropped, srcWidth, srcHeight, outWidth, outHeight);
    const nextT = index + 1 < picked.length ? picked[index + 1].t : frame.t + 1 / fps;
    const delayMs = Math.max(40, Math.round((nextT - frame.t) * 1000));
    gifFrames.push({ rgba: rgbToRgba(resized, outWidth * outHeight), width: outWidth, height: outHeight, delayMs });
  }
  const bytes = encodeAnimatedGif(gifFrames, { colors });
  const outPath = resolve(outArg);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, bytes);
  const durationMs = gifFrames.reduce((sum, frame) => sum + Math.max(20, Math.round(frame.delayMs)), 0);
  return {
    path: outPath,
    width: outWidth,
    height: outHeight,
    frames: gifFrames.length,
    duration_ms: durationMs,
    bytes: bytes.length,
    sha256: sha256Hex(bytes),
    trigger_at_s: trigger === null ? null : roundTo(trigger, 3),
    start_s: roundTo(minT, 3),
    end_s: Number.isFinite(maxT) ? roundTo(maxT, 3) : roundTo(meta.frames[meta.frames.length - 1].t, 3),
  };
}
