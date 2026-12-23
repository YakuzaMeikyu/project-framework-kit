import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";

export const TONES = ["neutral", "info", "success", "warning", "danger"] as const;
export const DIRECTIONS = ["LR", "TB"] as const;
export const ACCEPTANCE_KINDS = ["issue", "feature", "pr"] as const;

export type Tone = (typeof TONES)[number];
export type Direction = (typeof DIRECTIONS)[number];
export type AcceptanceKind = (typeof ACCEPTANCE_KINDS)[number];

export const KIND_LABELS: Record<AcceptanceKind, string> = {
  issue: "Issue 验收",
  feature: "新功能验收",
  pr: "PR 合并前验收",
};

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "只能使用小写字母、数字和连字符，且以字母或数字开头");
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

export const MachineSchema = z.object({
  id: slug,
  title: text(1, 100),
  audience: text(1, 50).optional(),
  summary: text(1, 360).optional(),
  direction: z.enum(DIRECTIONS).default("LR"),
  initial: slug,
  states: z.array(StateSchema).min(2).max(16),
  transitions: z.array(TransitionSchema).min(1).max(40),
  notes: z.array(text(1, 220)).max(6).default([]),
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
  machines: z.array(MachineSchema).min(1).max(8),
}).strict();

export type StateSpec = z.infer<typeof StateSchema>;
export type TransitionSpec = z.infer<typeof TransitionSchema>;
export type MachineSpec = z.infer<typeof MachineSchema>;
export type AcceptanceSpec = z.infer<typeof AcceptanceSchema>;
export type AcceptanceDocument = z.infer<typeof AcceptanceDocumentSchema>;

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
    if (states.size !== machine.states.length) issues.push(prefix + ": 状态 id 重复");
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
  const parsed = AcceptanceDocumentSchema.safeParse(raw);
  if (!parsed.success) throw new ValidationError(zodIssues(parsed.error, source));
  const issues = graphIssues(parsed.data);
  if (issues.length) throw new ValidationError(issues);
  return parsed.data;
}

export function loadAcceptanceDocument(filePath: string): { document: AcceptanceDocument; text: string } {
  const text = readFileSync(filePath, "utf8");
  return { document: parseAcceptanceDocument(text, filePath), text };
}
