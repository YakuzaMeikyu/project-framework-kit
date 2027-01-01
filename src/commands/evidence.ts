import { rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { takeFlag, takeOption } from '../args.js';
import { loadTemplate } from '../assets.js';
import { parseCrop } from '../evidence/image.js';
import { analyzeFramesDir } from '../evidence/metrics.js';
import { buildGif, captureShot, readSession, recordSession, runStepsFile, sessionFilePath, startSession, stopSession, type GifResult, type RecordResult, type ShotResult, type StepsRunResult } from '../evidence/session.js';
import { allocatePort, doctorEvidence, type ToolOverrides } from '../evidence/tools.js';

type StopResult = Awaited<ReturnType<typeof stopSession>>;

const TEMPLATE_FILES: Record<string, string> = {
  readme: 'EVIDENCE_README.md',
  steps: 'EVIDENCE_STEPS.json',
  seed: 'EVIDENCE_SEED.mjs',
  'EVIDENCE_README.md': 'EVIDENCE_README.md',
  'EVIDENCE_STEPS.json': 'EVIDENCE_STEPS.json',
  'EVIDENCE_SEED.mjs': 'EVIDENCE_SEED.mjs',
};

function usage(): void {
  console.log([
    'pfk evidence —— 真实窗口 UI 证据采集（Linux X11，内置在 pfk 二进制中）',
    '',
    '用法:',
    '  pfk evidence doctor [--json] [--chrome <path>] [--xvfb <path>] [--xdotool <path>]',
    '  pfk evidence port [--host 127.0.0.1] [--json]                         分配空闲 TCP 端口',
    '  pfk evidence start --url <url> --dir <dir> [--size 1400x1100] [--position 60,40] [--lang zh-CN] [--settle 1500] [--timeout 30000] [--display <n>] [--chrome <path>] [--xvfb <path>] [--xdotool <path>] [--json]',
    '  pfk evidence capture --url <url> --dir <dir> [--size 1400x1100] [--position 60,40] [--lang zh-CN] [--settle 1500] [--timeout 30000] [--display <n>] [--steps <steps.json>] [--shot <out.png>] [--crop x,y,w,h] [--record <s>] [--record-dir <dir>] [--record-steps <steps.json>] [--fps 25] [--gif <out.gif>] [--gif-fps 15] [--gif-width 700] [--gif-colors 128] [--clean-profile] [--chrome <path>] [--xvfb <path>] [--xdotool <path>] [--json]',
    '  pfk evidence shot <session.json> <out.png> [--crop x,y,w,h] [--json]',
    '  pfk evidence act <session.json> <steps.json> [--json]                 用 xdotool 执行真实输入与截图步骤',
    '  pfk evidence record <session.json> --out <dir> --duration <s> [--fps 25] [--steps <steps.json>] [--json]',
    '  pfk evidence gif <frames-dir> <out.gif> [--fps 15] [--width 700] [--colors 128] [--start <s>] [--end <s>] [--trigger <s>] [--crop x,y,w,h] [--json]',
    '  pfk evidence metrics <frames-dir> [--trigger <s>] [--threshold 0.35] [--long-frame-ms 50] [--out <json>] [--json]',
    '  pfk evidence stop <session.json> [--json] [--clean-profile]             回收本会话启动的 Chrome 与 Xvfb，可选删除本次 profile',
    '  pfk evidence template <readme|steps|seed> [--json]                    输出证据 README / 步骤 / 种子数据模板',
    '  pfk evidence help | --help | -h',
    '',
    '环境变量: PFK_CHROME、PFK_XVFB、PFK_XDOTOOL 可指定工具路径；步骤坐标相对窗口左上角。',
    '约束: 只用真实 Chrome/Chromium 非 headless 窗口与 xdotool 真实输入，不使用 Playwright/Puppeteer/CDP/headless。',
  ].join('\n'));
}

function parseNumber(value: string, label: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(label + ' 必须是数字: ' + value);
  return parsed;
}

function parseInteger(value: string, label: string, min = 0): number {
  const parsed = parseNumber(value, label);
  if (!Number.isInteger(parsed) || parsed < min) throw new Error(label + ' 必须是不小于 ' + min + ' 的整数: ' + value);
  return parsed;
}

function takeOverrides(args: string[]): ToolOverrides {
  const overrides: ToolOverrides = {};
  const chrome = takeOption(args, '--chrome');
  if (chrome !== undefined) overrides.chrome = chrome;
  const xvfb = takeOption(args, '--xvfb');
  if (xvfb !== undefined) overrides.xvfb = xvfb;
  const xdotool = takeOption(args, '--xdotool');
  if (xdotool !== undefined) overrides.xdotool = xdotool;
  return overrides;
}

function usageError(message: string): number {
  console.error('✘ ' + message);
  return 2;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function remainingText(remaining: StopResult['remaining']): string {
  if (!remaining.length) return 'remaining=0';
  return 'remaining=' + remaining.length + ' pids=' + remaining.map((item) => item.pid).join(',');
}

function hasHelp(args: string[]): boolean {
  return args[0] === 'help' || args.includes('--help') || args.includes('-h');
}

async function runDoctor(args: string[]): Promise<number> {
  if (hasHelp(args)) {
    console.log('pfk evidence doctor [--json] [--chrome <path>] [--xvfb <path>] [--xdotool <path>]');
    return 0;
  }
  const json = takeFlag(args, '--json');
  const overrides = takeOverrides(args);
  if (args.length) return usageError('doctor 不接受额外参数: ' + args.join(' '));
  const result = doctorEvidence(overrides);
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log((result.ok ? '✔ 证据采集环境可用' : '✘ 证据采集环境不完整') + '（' + result.platform + '）');
    for (const tool of result.tools) {
      console.log('  ' + tool.name + ': ' + (tool.bin ?? '未找到') + (tool.version ? '（' + tool.version + '）' : ''));
    }
    console.log('  X11 socket 目录: ' + result.displayDir + (result.displayDirWritable ? '（可写）' : '（不可写或不存在）'));
    for (const issue of result.issues) console.error('  ! ' + issue);
  }
  return result.ok ? 0 : 1;
}

async function runPort(args: string[]): Promise<number> {
  if (hasHelp(args)) {
    console.log('pfk evidence port [--host 127.0.0.1] [--json]');
    return 0;
  }
  const json = takeFlag(args, '--json');
  const host = takeOption(args, '--host') ?? '127.0.0.1';
  if (args.length) return usageError('port 不接受额外参数: ' + args.join(' '));
  const port = await allocatePort(host);
  if (json) console.log(JSON.stringify({ host, port }, null, 2));
  else console.log(String(port));
  return 0;
}

async function runStart(args: string[]): Promise<number> {
  if (hasHelp(args)) {
    console.log('pfk evidence start --url <url> --dir <dir> [--size WxH] [--position X,Y] [--lang zh-CN] [--settle 1500] [--timeout 30000] [--display <n>] [--chrome <path>] [--xvfb <path>] [--xdotool <path>] [--json]');
    return 0;
  }
  const json = takeFlag(args, '--json');
  const overrides = takeOverrides(args);
  const url = takeOption(args, '--url');
  const dir = takeOption(args, '--dir');
  const size = takeOption(args, '--size');
  const position = takeOption(args, '--position');
  const lang = takeOption(args, '--lang');
  const settle = takeOption(args, '--settle');
  const timeout = takeOption(args, '--timeout');
  const display = takeOption(args, '--display');
  if (args.length) return usageError('start 不接受额外参数: ' + args.join(' '));
  if (!url) return usageError('start 需要 --url <url>');
  if (!dir) return usageError('start 需要 --dir <dir>');
  const session = await startSession({
    ...overrides,
    url,
    dir,
    size: size ?? '1400x1100',
    position: position ?? '60,40',
    lang: lang ?? 'zh-CN',
    settleMs: settle !== undefined ? parseInteger(settle, 'settle', 0) : 1500,
    timeoutMs: timeout !== undefined ? parseInteger(timeout, 'timeout', 1000) : 30000,
    displayNumber: display !== undefined ? parseInteger(display, 'display', 1) : undefined,
  });
  if (json) {
    console.log(JSON.stringify(session, null, 2));
  } else {
    console.log('started ' + session.display + ' window=0x' + session.windowId.toString(16) + ' ' + session.window.width + 'x' + session.window.height + '+' + session.window.x + '+' + session.window.y + ' session=' + sessionFilePath(session.dir));
  }
  return 0;
}

async function runCapture(args: string[]): Promise<number> {
  if (hasHelp(args)) {
    console.log('pfk evidence capture --url <url> --dir <dir> [--size WxH] [--position X,Y] [--lang zh-CN] [--settle 1500] [--timeout 30000] [--display <n>] [--steps <steps.json>] [--shot <out.png>] [--crop x,y,w,h] [--record <s>] [--record-dir <dir>] [--record-steps <steps.json>] [--fps 25] [--gif <out.gif>] [--gif-fps 15] [--gif-width 700] [--gif-colors 128] [--clean-profile] [--chrome <path>] [--xvfb <path>] [--xdotool <path>] [--json]');
    return 0;
  }
  const json = takeFlag(args, '--json');
  const cleanProfile = takeFlag(args, '--clean-profile');
  const overrides = takeOverrides(args);
  const url = takeOption(args, '--url');
  const dir = takeOption(args, '--dir');
  const size = takeOption(args, '--size');
  const position = takeOption(args, '--position');
  const lang = takeOption(args, '--lang');
  const settle = takeOption(args, '--settle');
  const timeout = takeOption(args, '--timeout');
  const display = takeOption(args, '--display');
  const stepsFile = takeOption(args, '--steps');
  const shot = takeOption(args, '--shot');
  const crop = takeOption(args, '--crop');
  const record = takeOption(args, '--record');
  const recordDir = takeOption(args, '--record-dir');
  const recordSteps = takeOption(args, '--record-steps');
  const fps = takeOption(args, '--fps');
  const gif = takeOption(args, '--gif');
  const gifFps = takeOption(args, '--gif-fps');
  const gifWidth = takeOption(args, '--gif-width');
  const gifColors = takeOption(args, '--gif-colors');
  if (args.length) return usageError('capture 不接受额外参数: ' + args.join(' '));
  if (!url) return usageError('capture 需要 --url <url>');
  if (!dir) return usageError('capture 需要 --dir <dir>');
  if (gif !== undefined && record === undefined) return usageError('capture 的 --gif 需要同时提供 --record <seconds>');
  if (record === undefined && (recordDir !== undefined || recordSteps !== undefined || fps !== undefined)) {
    return usageError('capture 的 --record-dir、--record-steps 与 --fps 需要同时提供 --record <seconds>');
  }
  if (gif === undefined && (gifFps !== undefined || gifWidth !== undefined || gifColors !== undefined)) {
    return usageError('capture 的 --gif-fps、--gif-width 与 --gif-colors 需要同时提供 --gif <out.gif>');
  }
  if (crop !== undefined && shot === undefined) return usageError('capture 的 --crop 需要同时提供 --shot <out.png>');
  const cropRect = crop !== undefined ? parseCrop(crop) : undefined;
  const recordSeconds = record !== undefined ? parseNumber(record, 'record') : undefined;
  const recordFps = fps !== undefined ? parseNumber(fps, 'fps') : 25;
  if (recordSeconds !== undefined) {
    if (recordSeconds <= 0) throw new Error('record 必须是正数（秒）: ' + record);
    if (recordFps <= 0 || recordFps > 120) throw new Error('fps 必须在 0 到 120 之间');
  }
  const gifFpsValue = gifFps !== undefined ? parseNumber(gifFps, 'gif-fps') : undefined;
  if (gifFpsValue !== undefined && gifFpsValue <= 0) throw new Error('gif fps 必须是正数');
  const gifWidthValue = gifWidth !== undefined ? parseInteger(gifWidth, 'gif-width', 2) : undefined;
  const gifColorsValue = gifColors !== undefined ? parseInteger(gifColors, 'gif-colors', 2) : undefined;
  const session = await startSession({
    ...overrides,
    url,
    dir,
    size: size ?? '1400x1100',
    position: position ?? '60,40',
    lang: lang ?? 'zh-CN',
    settleMs: settle !== undefined ? parseInteger(settle, 'settle', 0) : 1500,
    timeoutMs: timeout !== undefined ? parseInteger(timeout, 'timeout', 1000) : 30000,
    displayNumber: display !== undefined ? parseInteger(display, 'display', 1) : undefined,
  });
  let stepsResult: StepsRunResult | null = null;
  let shotResult: ShotResult | null = null;
  let recordResult: RecordResult | null = null;
  let gifResult: GifResult | null = null;
  let workError: unknown = null;
  let stopResult: StopResult | null = null;
  let stopError: unknown = null;
  let profileError: unknown = null;
  let profileRemoved = false;
  try {
    if (stepsFile !== undefined) stepsResult = await runStepsFile(session, stepsFile);
    if (shot !== undefined) shotResult = await captureShot(session, resolve(shot), cropRect);
    if (recordSeconds !== undefined) {
      recordResult = await recordSession(session, {
        out: recordDir !== undefined ? recordDir : join(dir, 'frames'),
        duration: recordSeconds,
        fps: recordFps,
        stepsFile: recordSteps,
      });
    }
    if (gif !== undefined) {
      if (!recordResult) throw new Error('无法生成 GIF：缺少录制结果');
      gifResult = buildGif(recordResult.framesDir, resolve(gif), {
        fps: gifFpsValue,
        width: gifWidthValue,
        colors: gifColorsValue,
      });
    }
  } catch (error) {
    workError = error;
  } finally {
    try {
      stopResult = await stopSession(session);
    } catch (error) {
      stopError = error;
    }
    if (cleanProfile && stopResult?.ok === true && session.profileDir) {
      try {
        rmSync(session.profileDir, { recursive: true, force: true });
        profileRemoved = true;
      } catch (error) {
        profileError = error;
      }
    }
  }
  const errors: string[] = [];
  if (workError !== null) errors.push(errorMessage(workError));
  if (stopError !== null) errors.push('停止会话失败: ' + errorMessage(stopError));
  else if (stopResult && !stopResult.ok) errors.push('停止会话后仍有残留进程: ' + remainingText(stopResult.remaining));
  if (profileError !== null) errors.push('删除 profile 失败: ' + errorMessage(profileError));
  if (errors.length) {
    for (const message of errors) console.error('✘ ' + message);
    return 1;
  }
  if (!stopResult) {
    console.error('✘ 停止会话未返回结果');
    return 1;
  }
  const sessionFile = sessionFilePath(session.dir);
  if (json) {
    console.log(JSON.stringify({
      ok: true,
      dir: resolve(dir),
      session: sessionFile,
      start: session,
      steps: stepsResult ? stepsResult.steps : [],
      shot: shotResult,
      record: recordResult,
      gif: gifResult,
      stop: { ...stopResult, session: sessionFile },
      profile_removed: profileRemoved,
    }, null, 2));
  } else {
    const parts = [
      'captured',
      'dir=' + resolve(dir),
      'steps=' + (stepsResult ? stepsResult.steps.length : 0),
      'shot=' + (shotResult ? shotResult.path : 'none'),
      'frames=' + (recordResult ? recordResult.frameCount : 0),
      'gif=' + (gifResult ? gifResult.path : 'none'),
      'metrics=' + (recordResult ? recordResult.metricsPath : 'none'),
      'stopped=ok',
    ];
    if (cleanProfile) parts.push('profile_removed=' + profileRemoved);
    console.log(parts.join(' '));
  }
  return 0;
}

async function runShot(args: string[]): Promise<number> {
  if (hasHelp(args)) {
    console.log('pfk evidence shot <session.json> <out.png> [--crop x,y,w,h] [--json]');
    return 0;
  }
  const json = takeFlag(args, '--json');
  const cropValue = takeOption(args, '--crop');
  if (args.length !== 2) return usageError('shot 需要 <session.json> 与 <out.png>');
  const session = readSession(args[0]);
  const result = await captureShot(session, resolve(args[1]), cropValue !== undefined ? parseCrop(cropValue) : undefined);
  if (json) console.log(JSON.stringify(result, null, 2));
  else console.log('shot ' + result.path + ' ' + result.width + 'x' + result.height + ' ' + result.bytes + ' bytes sha256=' + result.sha256);
  return 0;
}

async function runAct(args: string[]): Promise<number> {
  if (hasHelp(args)) {
    console.log('pfk evidence act <session.json> <steps.json> [--json]');
    return 0;
  }
  const json = takeFlag(args, '--json');
  if (args.length !== 2) return usageError('act 需要 <session.json> 与 <steps.json>');
  const session = readSession(args[0]);
  const result = await runStepsFile(session, args[1]);
  const shots = result.steps.filter((step) => step.op === 'shot').map((step) => String(step.path));
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log('acted ' + result.steps.length + ' step(s)' + (shots.length ? '; shots: ' + shots.join(', ') : ''));
  }
  return 0;
}

async function runRecord(args: string[]): Promise<number> {
  if (hasHelp(args)) {
    console.log('pfk evidence record <session.json> --out <dir> --duration <s> [--fps 25] [--steps <file>] [--json]');
    return 0;
  }
  const json = takeFlag(args, '--json');
  const out = takeOption(args, '--out');
  const duration = takeOption(args, '--duration');
  const fps = takeOption(args, '--fps');
  const stepsFile = takeOption(args, '--steps');
  if (args.length !== 1) return usageError('record 需要 <session.json>');
  if (!out) return usageError('record 需要 --out <dir>');
  if (duration === undefined) return usageError('record 需要 --duration <s>');
  const session = readSession(args[0]);
  const result = await recordSession(session, {
    out,
    duration: parseNumber(duration, 'duration'),
    fps: fps !== undefined ? parseNumber(fps, 'fps') : 25,
    stepsFile,
  });
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log('recorded ' + result.frameCount + ' frames ' + result.width + 'x' + result.height + ' fps=' + result.fps + ' trigger=' + (result.triggerAt ?? 'none') + ' dir=' + result.framesDir + ' metrics=' + result.metricsPath);
  }
  return 0;
}

async function runGif(args: string[]): Promise<number> {
  if (hasHelp(args)) {
    console.log('pfk evidence gif <frames-dir> <out.gif> [--fps 15] [--width 700] [--colors 128] [--start <s>] [--end <s>] [--trigger <s>] [--crop x,y,w,h] [--json]');
    return 0;
  }
  const json = takeFlag(args, '--json');
  const fps = takeOption(args, '--fps');
  const width = takeOption(args, '--width');
  const colors = takeOption(args, '--colors');
  const start = takeOption(args, '--start');
  const end = takeOption(args, '--end');
  const trigger = takeOption(args, '--trigger');
  const crop = takeOption(args, '--crop');
  if (args.length !== 2) return usageError('gif 需要 <frames-dir> 与 <out.gif>');
  const result = buildGif(args[0], resolve(args[1]), {
    fps: fps !== undefined ? parseNumber(fps, 'fps') : undefined,
    width: width !== undefined ? parseInteger(width, 'width', 2) : undefined,
    colors: colors !== undefined ? parseInteger(colors, 'colors', 2) : undefined,
    start: start !== undefined ? parseNumber(start, 'start') : undefined,
    end: end !== undefined ? parseNumber(end, 'end') : undefined,
    trigger: trigger !== undefined ? parseNumber(trigger, 'trigger') : undefined,
    crop,
  });
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log('gif ' + result.path + ' ' + result.width + 'x' + result.height + ' frames=' + result.frames + ' duration_ms=' + result.duration_ms + ' bytes=' + result.bytes + ' sha256=' + result.sha256);
  }
  return 0;
}

async function runMetrics(args: string[]): Promise<number> {
  if (hasHelp(args)) {
    console.log('pfk evidence metrics <frames-dir> [--trigger <s>] [--threshold 0.35] [--long-frame-ms 50] [--out <json>] [--json]');
    return 0;
  }
  const json = takeFlag(args, '--json');
  const trigger = takeOption(args, '--trigger');
  const threshold = takeOption(args, '--threshold');
  const longFrameMs = takeOption(args, '--long-frame-ms');
  const out = takeOption(args, '--out');
  if (args.length !== 1) return usageError('metrics 需要 <frames-dir>');
  const analyzed = analyzeFramesDir(args[0], {
    triggerAt: trigger !== undefined ? parseNumber(trigger, 'trigger') : undefined,
    threshold: threshold !== undefined ? parseNumber(threshold, 'threshold') : undefined,
    longFrameMs: longFrameMs !== undefined ? parseNumber(longFrameMs, 'long-frame-ms') : undefined,
  });
  if (out) writeFileSync(resolve(out), JSON.stringify(analyzed.metrics, null, 2) + '\n', 'utf8');
  if (json) {
    console.log(JSON.stringify(analyzed.metrics, null, 2));
  } else {
    const m = analyzed.metrics;
    console.log('metrics ' + resolve(args[0]) + ' frames=' + m.frames + ' capture_fps=' + (m.capture_fps ?? 'n/a') + ' max_interval_ms=' + (m.max_interval_ms ?? 'n/a') + ' long_frames=' + m.long_frames + ' trigger_to_first_change_ms=' + (m.trigger_to_first_change_ms ?? 'n/a') + ' visual_change_duration_ms=' + (m.visual_change_duration_ms ?? 'n/a') + (out ? ' out=' + resolve(out) : ''));
  }
  return 0;
}

async function runStop(args: string[]): Promise<number> {
  if (hasHelp(args)) {
    console.log('pfk evidence stop <session.json> [--json] [--clean-profile]');
    return 0;
  }
  const json = takeFlag(args, '--json');
  const cleanProfile = takeFlag(args, '--clean-profile');
  if (args.length !== 1) return usageError('stop 需要 <session.json>');
  const session = readSession(args[0]);
  const result = await stopSession(session);
  let profileRemoved = false;
  if (cleanProfile && result.ok && session.profileDir) {
    rmSync(session.profileDir, { recursive: true, force: true });
    profileRemoved = true;
  }
  if (json) {
    console.log(JSON.stringify({ ...result, session: sessionFilePath(session.dir), profile_removed: profileRemoved }, null, 2));
  } else {
    console.log('stopped session=' + sessionFilePath(session.dir) + ' clean=' + result.ok + ' ' + remainingText(result.remaining) + ' profile_removed=' + profileRemoved);
  }
  return result.ok ? 0 : 1;
}

async function runTemplate(args: string[]): Promise<number> {
  if (hasHelp(args)) {
    console.log('pfk evidence template <readme|steps|seed> [--json]');
    return 0;
  }
  const json = takeFlag(args, '--json');
  if (args.length !== 1) return usageError('template 需要 readme、steps 或 seed');
  const file = TEMPLATE_FILES[args[0]];
  if (!file) return usageError('未知模板: ' + args[0] + '（可用: readme, steps, seed）');
  const content = loadTemplate(file);
  if (json) console.log(JSON.stringify({ name: args[0], file, content }, null, 2));
  else process.stdout.write(content);
  return 0;
}

export async function runEvidence(rawArgs: string[]): Promise<number> {
  const args = [...rawArgs];
  const sub = args.shift();
  if (!sub || sub === 'help' || sub === '--help' || sub === '-h') {
    usage();
    return 0;
  }
  const handlers: Record<string, (rest: string[]) => Promise<number>> = {
    doctor: runDoctor,
    port: runPort,
    start: runStart,
    capture: runCapture,
    shot: runShot,
    act: runAct,
    record: runRecord,
    gif: runGif,
    metrics: runMetrics,
    stop: runStop,
    template: runTemplate,
  };
  const handler = handlers[sub];
  if (!handler) {
    console.error('✘ 未知 evidence 子命令: ' + sub);
    usage();
    return 2;
  }
  try {
    return await handler(args);
  } catch (error) {
    console.error('✘ ' + (error instanceof Error ? error.message : String(error)));
    return 1;
  }
}
