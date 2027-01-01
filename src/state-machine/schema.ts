import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";

export const TONES = ["neutral", "info", "success", "warning", "danger"] as const;
export const DIRECTIONS = ["LR", "TB"] as const;
export const ACCEPTANCE_KINDS = ["issue", "feature", "pr"] as const;
export const MAX_MACHINES = 8;
export const MAX_FRAGMENTS_PER_MACHINE = 8;
export const MIN_STATES = 2;
export const MAX_STATES = 16;
export const MIN_TRANSITIONS = 1;
export const MAX_TRANSITIONS = 40;
export const MAX_NOTES = 6;
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

export type Tone = (typeof TONES)[number];
export type Direction = (typeof DIRECTIONS)[number];
export type AcceptanceKind = (typeof ACCEPTANCE_KINDS)[number];

export const KIND_LABELS: Record<AcceptanceKind, string> = {
  issue: "Issue 验收",
  feature: "新功能验收",
  pr: "PR 合并前验收",
};

const slug = z.string().regex(SLUG_PATTERN, "只能使用小写字母、数字和连字符，且以字母或数字开头");
const text = (min: number, max: number) => z.string().trim().min(min).max(max);

export const StateSchema = z.object({
  id: slug,
  label: text(1, 80),
  note: text(1, 220).optional(),
  tone: z.enum(TONES).default("neutral"),
}).strict();

export const TransitionSchema = z.object({
  from: slug,
  to: slug,
  event: text(1, 120),
  guard: text(1, 120).optional(),
  action: text(1, 120).optional(),
}).strict();

export const FragmentSchema = z.object({
  states: z.array(StateSchema).optional(),
  transitions: z.array(TransitionSchema).optional(),
  notes: z.array(text(1, 220)).optional(),
}).strict();

const machineFields = {
  id: slug,
  title: text(1, 100),
  audience: text(1, 50).optional(),
  summary: text(1, 360).optional(),
  direction: z.enum(DIRECTIONS).default("LR"),
  initial: slug,
};

export const MachineSchema = z.object({
  ...machineFields,
  states: z.array(StateSchema).min(MIN_STATES).max(MAX_STATES),
  transitions: z.array(TransitionSchema).min(MIN_TRANSITIONS).max(MAX_TRANSITIONS),
  notes: z.array(text(1, 220)).max(MAX_NOTES).default([]),
}).strict();

const MachineInputSchema = z.object({
  ...machineFields,
  fragments: z.array(slug).max(MAX_FRAGMENTS_PER_MACHINE, "fragments 最多 " + MAX_FRAGMENTS_PER_MACHINE + " 个").optional(),
  states: z.array(StateSchema),
  transitions: z.array(TransitionSchema),
  notes: z.array(text(1, 220)).optional(),
}).strict();

export const AcceptanceSchema = z.object({
  kind: z.enum(ACCEPTANCE_KINDS),
  id: slug,
  title: text(1, 120),
  ref: text(1, 80).optional(),
}).strict();

export const AcceptanceDocumentSchema = z.object({
  schema_version: z.literal(1),
  acceptance: AcceptanceSchema,
  machines: z.array(MachineSchema).min(1).max(MAX_MACHINES),
}).strict();

const AcceptanceInputSchema = z.object({
  schema_version: z.literal(1),
  acceptance: AcceptanceSchema,
  fragments: z.record(slug, FragmentSchema).optional(),
  machines: z.array(MachineInputSchema).min(1).max(MAX_MACHINES),
}).strict();

export type StateSpec = z.infer<typeof StateSchema>;
export type TransitionSpec = z.infer<typeof TransitionSchema>;
export type FragmentSpec = z.infer<typeof FragmentSchema>;
export type MachineSpec = z.infer<typeof MachineSchema>;
export type AcceptanceSpec = z.infer<typeof AcceptanceSchema>;
export type AcceptanceDocument = z.infer<typeof AcceptanceDocumentSchema>;
type MachineInput = z.infer<typeof MachineInputSchema>;
type AcceptanceInput = z.infer<typeof AcceptanceInputSchema>;

export class ValidationError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(issues.join("\n"));
    this.name = "ValidationError";
    this.issues = issues;
  }
}

function zodIssues(error: z.ZodError, source: string): string[] {
  return error.issues.map((issue) => {
    const where = issue.path.length ? issue.path.join(".") : "(根)";
    return source + ": " + where + " " + issue.message;
  });
}

function resolveMachine(machine: MachineInput, fragments: Record<string, FragmentSpec>): { machine: MachineSpec; issues: string[] } {
  const prefix = "machines[" + machine.id + "]";
  const issues: string[] = [];
  const picked: FragmentSpec[] = [];
  for (const name of machine.fragments ?? []) {
    const fragment = fragments[name];
    if (!fragment) {
      issues.push(prefix + ": 引用了未定义的片段 " + name);
      continue;
    }
    picked.push(fragment);
  }
  const states = [...picked.flatMap((fragment) => fragment.states ?? []), ...machine.states];
  const transitions = [...picked.flatMap((fragment) => fragment.transitions ?? []), ...machine.transitions];
  const notes = [...picked.flatMap((fragment) => fragment.notes ?? []), ...(machine.notes ?? [])];
  if (states.length < MIN_STATES) issues.push(prefix + ": 状态数至少 " + MIN_STATES + " 个（当前 " + states.length + " 个）");
  if (states.length > MAX_STATES) issues.push(prefix + ": 状态数超过上限 " + MAX_STATES + "（当前 " + states.length + " 个）");
  if (transitions.length < MIN_TRANSITIONS) issues.push(prefix + ": 迁移数至少 " + MIN_TRANSITIONS + " 条（当前 " + transitions.length + " 条）");
  if (transitions.length > MAX_TRANSITIONS) issues.push(prefix + ": 迁移数超过上限 " + MAX_TRANSITIONS + "（当前 " + transitions.length + " 条）");
  if (notes.length > MAX_NOTES) issues.push(prefix + ": notes 超过上限 " + MAX_NOTES + " 条（当前 " + notes.length + " 条）");
  const resolved: MachineSpec = { id: machine.id, title: machine.title, direction: machine.direction, initial: machine.initial, states, transitions, notes };
  if (machine.audience) resolved.audience = machine.audience;
  if (machine.summary) resolved.summary = machine.summary;
  return { machine: resolved, issues };
}

function resolveDocument(input: AcceptanceInput): { document: AcceptanceDocument; issues: string[] } {
  const fragments = input.fragments ?? {};
  const issues: string[] = [];
  const machines: MachineSpec[] = [];
  for (const machine of input.machines) {
    const resolved = resolveMachine(machine, fragments);
    machines.push(resolved.machine);
    issues.push(...resolved.issues);
  }
  return { document: { schema_version: 1, acceptance: input.acceptance, machines }, issues };
}

export function terminalStates(machine: MachineSpec): string[] {
  const outgoing = new Set(machine.transitions.map((t) => t.from));
  return machine.states.map((s) => s.id).filter((id) => !outgoing.has(id));
}

export function graphIssues(doc: AcceptanceDocument): string[] {
  const issues: string[] = [];
  const machineIds = new Set<string>();
  for (const machine of doc.machines) {
    const prefix = "machines[" + machine.id + "]";
    if (machineIds.has(machine.id)) issues.push(prefix + ": 状态机 id 重复");
    machineIds.add(machine.id);
    const states = new Map(machine.states.map((s) => [s.id, s]));
    if (states.size !== machine.states.length) {
      const ids = machine.states.map((s) => s.id);
      const duplicates = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
      issues.push(prefix + ": 状态 id 重复: " + duplicates.join(", "));
    }
    if (!states.has(machine.initial)) issues.push(prefix + ": initial 指向不存在的状态 " + machine.initial);
    const seenEdges = new Set<string>();
    for (const [index, transition] of machine.transitions.entries()) {
      const where = prefix + ".transitions[" + index + "]";
      if (!states.has(transition.from)) issues.push(where + ": from 指向不存在的状态 " + transition.from);
      if (!states.has(transition.to)) issues.push(where + ": to 指向不存在的状态 " + transition.to);
      const signature = JSON.stringify([transition.from, transition.to, transition.event, transition.guard ?? "", transition.action ?? ""]);
      if (seenEdges.has(signature)) issues.push(where + ": 重复的迁移");
      seenEdges.add(signature);
    }
    if (!issues.some((x) => x.startsWith(prefix))) {
      const reachable = new Set<string>([machine.initial]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const transition of machine.transitions) {
          if (reachable.has(transition.from) && !reachable.has(transition.to)) {
            reachable.add(transition.to);
            changed = true;
          }
        }
      }
      const unreachable = machine.states.map((s) => s.id).filter((id) => !reachable.has(id));
      if (unreachable.length) issues.push(prefix + ": 从 initial 不可达的状态: " + unreachable.join(", "));
    }
  }
  return issues;
}

export function parseAcceptanceDocument(rawText: string, source = "acceptance"): AcceptanceDocument {
  let raw: unknown;
  try {
    raw = parse(rawText) ?? {};
  } catch (error) {
    throw new ValidationError([source + ": YAML/JSON 解析失败: " + (error instanceof Error ? error.message : String(error))]);
  }
  const parsed = AcceptanceInputSchema.safeParse(raw);
  if (!parsed.success) throw new ValidationError(zodIssues(parsed.error, source));
  const resolved = resolveDocument(parsed.data);
  const issues = [...resolved.issues, ...graphIssues(resolved.document)];
  if (issues.length) throw new ValidationError(issues);
  return resolved.document;
}

export function loadAcceptanceDocument(filePath: string): { document: AcceptanceDocument; text: string } {
  const text = readFileSync(filePath, "utf8");
  return { document: parseAcceptanceDocument(text, filePath), text };
}
