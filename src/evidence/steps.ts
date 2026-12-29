export type StepOp = 'move' | 'click' | 'key' | 'type' | 'scroll' | 'wait' | 'shot';

export type ScrollDirection = 'up' | 'down' | 'left' | 'right';

export interface Step {
  op: StepOp;
  at?: number;
  x?: number;
  y?: number;
  button?: number;
  repeat?: number;
  keys?: string | string[];
  text?: string;
  delay?: number;
  direction?: ScrollDirection;
  amount?: number;
  ms?: number;
  out?: string;
  crop?: [number, number, number, number];
}

const STEP_OPS: StepOp[] = ['move', 'click', 'key', 'type', 'scroll', 'wait', 'shot'];
const SCROLL_DIRECTIONS: ScrollDirection[] = ['up', 'down', 'left', 'right'];

function requireNumber(value: unknown, label: string, stepIndex: number, options: { integer?: boolean; min?: number; max?: number } = {}): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('步骤 ' + (stepIndex + 1) + ': ' + label + ' 必须是数字');
  if (options.integer && !Number.isInteger(value)) throw new Error('步骤 ' + (stepIndex + 1) + ': ' + label + ' 必须是整数');
  if (options.min !== undefined && value < options.min) throw new Error('步骤 ' + (stepIndex + 1) + ': ' + label + ' 不能小于 ' + options.min);
  if (options.max !== undefined && value > options.max) throw new Error('步骤 ' + (stepIndex + 1) + ': ' + label + ' 不能大于 ' + options.max);
  return value;
}

function optionalNumber(value: unknown, label: string, stepIndex: number, options: { integer?: boolean; min?: number } = {}): number | undefined {
  if (value === undefined) return undefined;
  return requireNumber(value, label, stepIndex, options);
}

function requireString(value: unknown, label: string, stepIndex: number): string {
  if (typeof value !== 'string' || value.length === 0) throw new Error('步骤 ' + (stepIndex + 1) + ': ' + label + ' 必须是非空字符串');
  return value;
}

function parseCropTuple(value: unknown, stepIndex: number): [number, number, number, number] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length !== 4) throw new Error('步骤 ' + (stepIndex + 1) + ': crop 必须是 [x, y, w, h]');
  const x = requireNumber(value[0], 'crop[0]', stepIndex, { integer: true, min: 0 });
  const y = requireNumber(value[1], 'crop[1]', stepIndex, { integer: true, min: 0 });
  const width = requireNumber(value[2], 'crop[2]', stepIndex, { integer: true, min: 1 });
  const height = requireNumber(value[3], 'crop[3]', stepIndex, { integer: true, min: 1 });
  return [x, y, width, height];
}

function parseStep(raw: unknown, index: number, options: { requireAt?: boolean }): Step {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('步骤 ' + (index + 1) + ': 必须是对象');
  const input = raw as Record<string, unknown>;
  const op = input.op;
  if (typeof op !== 'string' || !STEP_OPS.includes(op as StepOp)) throw new Error('步骤 ' + (index + 1) + ': 未知 op ' + String(op) + '（可用: ' + STEP_OPS.join(', ') + '）');
  const step: Step = { op: op as StepOp };
  const at = optionalNumber(input.at, 'at', index, { min: 0 });
  if (options.requireAt && at === undefined) throw new Error('步骤 ' + (index + 1) + ': record 模式需要 at（秒）');
  if (at !== undefined) step.at = at;
  if (step.op === 'move') {
    if (input.x === undefined || input.y === undefined) throw new Error('步骤 ' + (index + 1) + ': move 需要 x 和 y');
    step.x = requireNumber(input.x, 'x', index, { integer: true });
    step.y = requireNumber(input.y, 'y', index, { integer: true });
  } else if (step.op === 'click') {
    if ((input.x === undefined) !== (input.y === undefined)) throw new Error('步骤 ' + (index + 1) + ': click 的 x 和 y 必须同时提供或同时省略');
    step.x = optionalNumber(input.x, 'x', index, { integer: true });
    step.y = optionalNumber(input.y, 'y', index, { integer: true });
    step.button = optionalNumber(input.button, 'button', index, { integer: true, min: 1 }) ?? 1;
    step.repeat = optionalNumber(input.repeat, 'repeat', index, { integer: true, min: 1 }) ?? 1;
  } else if (step.op === 'key') {
    if (Array.isArray(input.keys)) {
      if (input.keys.length === 0 || input.keys.some((item) => typeof item !== 'string' || item.length === 0)) throw new Error('步骤 ' + (index + 1) + ': keys 数组必须是非空字符串');
      step.keys = input.keys as string[];
    } else {
      step.keys = requireString(input.keys, 'keys', index);
    }
  } else if (step.op === 'type') {
    if (typeof input.text !== 'string') throw new Error('步骤 ' + (index + 1) + ': type 需要字符串 text');
    step.text = input.text;
    step.delay = optionalNumber(input.delay, 'delay', index, { integer: true, min: 0 }) ?? 12;
  } else if (step.op === 'scroll') {
    if (typeof input.direction !== 'string' || !SCROLL_DIRECTIONS.includes(input.direction as ScrollDirection)) {
      throw new Error('步骤 ' + (index + 1) + ': scroll direction 必须是 ' + SCROLL_DIRECTIONS.join('/'));
    }
    step.direction = input.direction as ScrollDirection;
    step.amount = optionalNumber(input.amount, 'amount', index, { integer: true, min: 1 }) ?? 1;
    if ((input.x === undefined) !== (input.y === undefined)) throw new Error('步骤 ' + (index + 1) + ': scroll 的 x 和 y 必须同时提供或同时省略');
    step.x = optionalNumber(input.x, 'x', index, { integer: true });
    step.y = optionalNumber(input.y, 'y', index, { integer: true });
  } else if (step.op === 'wait') {
    step.ms = requireNumber(input.ms, 'ms', index, { min: 0 });
  } else if (step.op === 'shot') {
    step.out = requireString(input.out, 'out', index);
    step.crop = parseCropTuple(input.crop, index);
  }
  return step;
}

export function parseSteps(input: unknown, options: { requireAt?: boolean } = {}): Step[] {
  const raw = Array.isArray(input) ? input : input && typeof input === 'object' && Array.isArray((input as Record<string, unknown>).steps) ? ((input as Record<string, unknown>).steps as unknown[]) : null;
  if (!raw) throw new Error('步骤文件必须是数组或 { "steps": [...] } 对象');
  return raw.map((item, index) => parseStep(item, index, options));
}
