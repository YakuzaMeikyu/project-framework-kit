import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { grayThumb } from './image.js';
import { decodePng } from './png.js';

export interface MetricsFrameInput {
  t: number;
  rgb: Uint8Array;
  width: number;
  height: number;
}

export interface MetricsOptions {
  triggerAt?: number | null;
  threshold?: number;
  longFrameMs?: number;
  thumbWidth?: number;
  thumbHeight?: number;
}

export interface DiffEntry {
  i: number;
  t: number;
  diff: number;
}

export interface MetricsResult {
  frames: number;
  capture_span_s: number;
  capture_fps: number | null;
  avg_interval_ms: number | null;
  max_interval_ms: number | null;
  long_frame_threshold_ms: number;
  long_frames: number;
  trigger_at_s: number | null;
  trigger_to_first_change_ms: number | null;
  first_change_frame: number | null;
  last_change_frame: number | null;
  visual_change_duration_ms: number | null;
  changed_frames: number;
  settle_after_last_change_ms: number | null;
  trigger_to_settled_ms: number | null;
  top_diffs: DiffEntry[];
  threshold: number;
  thumb: string;
}

export interface FramesMetadata {
  width: number;
  height: number;
  fps: number;
  duration_s: number;
  started_at: string;
  triggerAt: number | null;
  actions: Array<{ op: string; at: number; executedAt: number }>;
  frames: Array<{ i: number; t: number; file: string }>;
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function computeMetrics(frames: MetricsFrameInput[], options: MetricsOptions = {}): MetricsResult {
  const threshold = options.threshold ?? 0.35;
  const longFrameMs = options.longFrameMs ?? 50;
  const thumbWidth = options.thumbWidth ?? 160;
  const thumbHeight = options.thumbHeight ?? 126;
  const triggerAt = typeof options.triggerAt === 'number' && Number.isFinite(options.triggerAt) ? options.triggerAt : null;
  const times = frames.map((frame) => frame.t);
  const intervals: number[] = [];
  for (let i = 1; i < times.length; i++) intervals.push(Math.max(0, times[i] - times[i - 1]));
  const span = times.length > 1 ? times[times.length - 1] - times[0] : 0;
  const longFrames = intervals.filter((interval) => interval * 1000 > longFrameMs).length;
  const thumbs = frames.map((frame) => grayThumb(frame.rgb, frame.width, frame.height, thumbWidth, thumbHeight));
  const diffs: DiffEntry[] = [];
  for (let i = 1; i < frames.length; i++) {
    let sum = 0;
    const a = thumbs[i - 1];
    const b = thumbs[i];
    for (let p = 0; p < a.length; p++) sum += Math.abs(a[p] - b[p]);
    diffs.push({ i, t: round(times[i], 3), diff: round(sum / Math.max(1, a.length), 3) });
  }
  let changed: DiffEntry[] = [];
  let first: DiffEntry | null = null;
  let last: DiffEntry | null = null;
  let stableAfter: DiffEntry | null = null;
  if (triggerAt !== null) {
    changed = diffs.filter((entry) => entry.diff > threshold && entry.t >= triggerAt);
    first = changed.length ? changed[0] : null;
    last = changed.length ? changed[changed.length - 1] : null;
    if (last) stableAfter = diffs.find((entry) => entry.t > last!.t) ?? null;
  }
  return {
    frames: frames.length,
    capture_span_s: round(span, 3),
    capture_fps: span > 0 ? round((frames.length - 1) / span, 2) : null,
    avg_interval_ms: intervals.length ? round((intervals.reduce((a, b) => a + b, 0) / intervals.length) * 1000, 2) : null,
    max_interval_ms: intervals.length ? round(Math.max(...intervals) * 1000, 2) : null,
    long_frame_threshold_ms: longFrameMs,
    long_frames: longFrames,
    trigger_at_s: triggerAt === null ? null : round(triggerAt, 3),
    trigger_to_first_change_ms: first && triggerAt !== null ? round((first.t - triggerAt) * 1000, 1) : null,
    first_change_frame: first ? first.i : null,
    last_change_frame: last ? last.i : null,
    visual_change_duration_ms: first && last ? round((last.t - first.t) * 1000, 1) : null,
    changed_frames: changed.length,
    settle_after_last_change_ms: last && stableAfter ? round((stableAfter.t - last.t) * 1000, 1) : null,
    trigger_to_settled_ms: last && stableAfter && triggerAt !== null ? round((stableAfter.t - triggerAt) * 1000, 1) : null,
    top_diffs: [...diffs].sort((a, b) => b.diff - a.diff).slice(0, 5),
    threshold,
    thumb: thumbWidth + 'x' + thumbHeight,
  };
}

export function readFramesMetadata(dir: string): FramesMetadata {
  const file = join(dir, 'frames.json');
  if (!existsSync(file)) throw new Error('缺少帧元数据: ' + file);
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as FramesMetadata;
  if (!parsed || !Array.isArray(parsed.frames)) throw new Error('帧元数据格式非法: ' + file);
  return parsed;
}

export function loadFrames(dir: string): { meta: FramesMetadata; frames: MetricsFrameInput[] } {
  const base = resolve(dir);
  const meta = readFramesMetadata(base);
  const frames: MetricsFrameInput[] = [];
  for (const entry of meta.frames) {
    const file = join(base, entry.file);
    if (!existsSync(file)) throw new Error('缺少帧文件: ' + file);
    const png = decodePng(readFileSync(file));
    frames.push({ t: entry.t, rgb: png.rgb, width: png.width, height: png.height });
  }
  return { meta, frames };
}

export function analyzeFramesDir(dir: string, options: MetricsOptions = {}): { metrics: MetricsResult; meta: FramesMetadata } {
  const base = resolve(dir);
  const { meta, frames } = loadFrames(base);
  const triggerAt = options.triggerAt !== undefined ? options.triggerAt : meta.triggerAt;
  const metrics = computeMetrics(frames, { ...options, triggerAt });
  writeFileSync(join(base, 'metrics.json'), JSON.stringify(metrics, null, 2) + '\n', 'utf8');
  return { metrics, meta };
}
