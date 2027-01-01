import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

export const VERIFY_CONFIG_FILE = 'verify.config.json';
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
export const DEFAULT_BASE_REFS = ['wechat/main', 'origin/main', 'main'];

const checkBaseFields = {
  name: z.string().trim().min(1).max(120),
  run: z.string().trim().min(1).max(4000),
  timeoutSeconds: z.number().int().min(1).max(3600).optional(),
};

const CheckV1Schema = z.object(checkBaseFields).strict();

const CheckV2Schema = z.object({
  ...checkBaseFields,
  needs: z.array(z.string().trim().min(1).max(120)).max(100).optional(),
  group: z.string().trim().min(1).max(60).optional(),
}).strict();

const pathListSchema = z.array(z.string().trim().min(1).max(500)).max(200);

const featureBaseFields = {
  description: z.string().trim().min(1).max(500).optional(),
  finishCondition: z.string().trim().min(1).max(4000),
  artifacts: pathListSchema.max(100).optional(),
  env: z.record(z.string().min(1).max(200), z.string().max(8000)).optional(),
  redact: z.array(z.string().min(1)).max(50).optional(),
  cleanup: z.string().trim().min(1).max(4000).optional(),
  stageReports: pathListSchema.max(100).optional(),
};

const FeatureV1Schema = z.object({
  ...featureBaseFields,
  checks: z.array(CheckV1Schema).min(1).max(100),
}).strict();

const ExecutionSchema = z.object({
  maxParallel: z.number().int().min(1).max(32).optional(),
  failFast: z.boolean().optional(),
}).strict();

const FeatureV2Schema = z.object({
  ...featureBaseFields,
  checks: z.array(CheckV2Schema).min(1).max(100),
  paths: z.array(z.string().trim().min(1).max(300)).max(200).optional(),
  inputs: z.array(z.string().trim().min(1).max(300)).max(200).optional(),
  execution: ExecutionSchema.optional(),
  logArtifacts: z.boolean().optional(),
}).strict();

const PathRuleSchema = z.object({
  pattern: z.string().trim().min(1).max(300),
  features: z.array(z.string().trim().min(1).max(120)).min(1).max(100),
}).strict();

const PathsSchema = z.object({
  ignore: z.array(z.string().trim().min(1).max(300)).max(300).optional(),
  rules: z.array(PathRuleSchema).max(300).optional(),
  baseRefs: z.array(z.string().trim().min(1).max(200)).min(1).max(20).optional(),
}).strict();

const DoctorSchema = z.object({
  lint: z.boolean().optional(),
}).strict();

const BudgetsSchema = z.object({
  agents: z.number().int().min(1).max(10_000_000).optional(),
  skills: z.number().int().min(1).max(10_000_000).optional(),
  readme: z.number().int().min(1).max(10_000_000).optional(),
}).strict();

const VerifyConfigV1Schema = z.object({
  schemaVersion: z.literal(1),
  features: z.record(z.string(), FeatureV1Schema),
}).strict();

const VerifyConfigV2Schema = z.object({
  schemaVersion: z.literal(2),
  doctor: DoctorSchema.optional(),
  paths: PathsSchema.optional(),
  budgets: BudgetsSchema.optional(),
  features: z.record(z.string(), FeatureV2Schema),
}).strict();

export interface VerifyCheckSpec {
  name: string;
  run: string;
  timeoutSeconds?: number;
  needs: string[];
  group?: string;
}

export interface VerifyExecution {
  maxParallel: number;
  failFast: boolean;
}

export interface VerifyFeature {
  description?: string;
  finishCondition: string;
  checks: VerifyCheckSpec[];
  artifacts: string[];
  env?: Record<string, string>;
  redact?: string[];
  cleanup?: string;
  stageReports: string[];
  paths: string[];
  inputs: string[];
  execution: VerifyExecution;
  logArtifacts: boolean;
}

export interface VerifyBudgets {
  agents?: number;
  skills?: number;
  readme?: number;
}

export interface VerifyPathRule {
  pattern: string;
  features: string[];
}

export interface VerifyPaths {
  ignore: string[];
  rules: VerifyPathRule[];
  baseRefs: string[];
}

export interface VerifyConfig {
  schemaVersion: 1 | 2;
  doctor: { lint: boolean };
  paths: VerifyPaths;
  budgets: VerifyBudgets;
  features: Record<string, VerifyFeature>;
}

export type VerifyCheckSpecInput = z.infer<typeof CheckV1Schema> | z.infer<typeof CheckV2Schema>;
export type VerifyFeatureInput = z.infer<typeof FeatureV1Schema> | z.infer<typeof FeatureV2Schema>;

export class VerifyConfigError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(issues.join('\n'));
    this.name = 'VerifyConfigError';
    this.issues = issues;
  }
}

export interface LoadedVerifyConfig {
  path: string;
  config: VerifyConfig;
}

export function verifyConfigPath(root: string): string {
  return join(root, VERIFY_CONFIG_FILE);
}

interface RawCheckShape {
  name: string;
  needs?: string[];
}

interface RawFeatureShape {
  checks: RawCheckShape[];
  artifacts?: string[];
  stageReports?: string[];
}

function isSafeRelative(value: string): boolean {
  const normalized = value.replace(/\\/g, '/');
  return !(normalized.startsWith('/') || /^[A-Za-z]:\//.test(normalized) || normalized.split('/').includes('..'));
}

function findDependencyCycle(checks: RawCheckShape[]): string[] | null {
  const dependencies = new Map<string, string[]>();
  for (const check of checks) dependencies.set(check.name, check.needs ?? []);
  const state = new Map<string, 'visiting' | 'done'>();
  const stack: string[] = [];
  const visit = (name: string): string[] | null => {
    const current = state.get(name);
    if (current === 'done') return null;
    if (current === 'visiting') {
      const start = stack.indexOf(name);
      return [...stack.slice(start), name];
    }
    state.set(name, 'visiting');
    stack.push(name);
    for (const dependency of dependencies.get(name) ?? []) {
      if (!dependencies.has(dependency)) continue;
      const cycle = visit(dependency);
      if (cycle) return cycle;
    }
    stack.pop();
    state.set(name, 'done');
    return null;
  };
  for (const name of dependencies.keys()) {
    const cycle = visit(name);
    if (cycle) return cycle;
  }
  return null;
}

function validateFeatures(
  features: Record<string, RawFeatureShape>,
  addIssue: (path: Array<string | number>, message: string) => void,
): void {
  for (const [featureName, feature] of Object.entries(features)) {
    if (!SLUG_PATTERN.test(featureName)) {
      addIssue(['features', featureName], 'feature 名称只能使用小写字母、数字和连字符，且以字母或数字开头');
    }
    const seen = new Set<string>();
    feature.checks.forEach((check, index) => {
      if (seen.has(check.name)) {
        addIssue(['features', featureName, 'checks', index, 'name'], '检查名称重复: ' + check.name);
      }
      seen.add(check.name);
    });
    feature.checks.forEach((check, index) => {
      const local = new Set<string>();
      (check.needs ?? []).forEach((need, needIndex) => {
        if (need === check.name) {
          addIssue(['features', featureName, 'checks', index, 'needs', needIndex], '检查不能依赖自身: ' + need);
        } else if (!seen.has(need)) {
          addIssue(['features', featureName, 'checks', index, 'needs', needIndex], 'needs 引用了不存在的检查: ' + need);
        }
        if (local.has(need)) {
          addIssue(['features', featureName, 'checks', index, 'needs', needIndex], 'needs 重复: ' + need);
        }
        local.add(need);
      });
    });
    const cycle = findDependencyCycle(feature.checks);
    if (cycle) addIssue(['features', featureName, 'checks'], '检查依赖存在环: ' + cycle.join(' -> '));
    (feature.artifacts ?? []).forEach((artifact, index) => {
      if (!isSafeRelative(artifact)) {
        addIssue(['features', featureName, 'artifacts', index], 'artifact 必须是仓库内的相对路径: ' + artifact);
      }
    });
    (feature.stageReports ?? []).forEach((report, index) => {
      if (!isSafeRelative(report)) {
        addIssue(['features', featureName, 'stageReports', index], 'stageReport 必须是仓库内的相对路径: ' + report);
      }
    });
    const extended = feature as RawFeatureShape & { inputs?: string[] };
    (extended.inputs ?? []).forEach((pattern, index) => {
      if (!isSafeRelative(pattern)) {
        addIssue(['features', featureName, 'inputs', index], 'inputs 必须是仓库内的相对 glob: ' + pattern);
      }
    });
  }
}

export function parseVerifyConfig(text: string, source = VERIFY_CONFIG_FILE): VerifyConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new VerifyConfigError([source + ': JSON 解析失败: ' + (error instanceof Error ? error.message : String(error))]);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new VerifyConfigError([source + ': (根) 必须是对象']);
  }
  const version = (raw as { schemaVersion?: unknown }).schemaVersion;
  if (version !== 1 && version !== 2) {
    throw new VerifyConfigError([source + ': schemaVersion 必须是 1 或 2（当前 ' + JSON.stringify(version) + '）']);
  }
  const prefix = source + ': ';
  if (version === 1) {
    const schema = VerifyConfigV1Schema.superRefine((config, ctx) => {
      validateFeatures(config.features, (path, message) => ctx.addIssue({ code: z.ZodIssueCode.custom, path, message }));
    });
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      throw new VerifyConfigError(parsed.error.issues.map((issue) => prefix + (issue.path.length ? issue.path.join('.') : '(根)') + ' ' + issue.message));
    }
    const features: Record<string, VerifyFeature> = {};
    for (const [name, feature] of Object.entries(parsed.data.features)) {
      features[name] = normalizeFeature(feature, 1);
    }
    return {
      schemaVersion: 1,
      doctor: { lint: true },
      paths: { ignore: [], rules: [], baseRefs: [...DEFAULT_BASE_REFS] },
      budgets: {},
      features,
    };
  }
  const schema = VerifyConfigV2Schema.superRefine((config, ctx) => {
    validateFeatures(config.features, (path, message) => ctx.addIssue({ code: z.ZodIssueCode.custom, path, message }));
    for (const [ruleIndex, rule] of (config.paths?.rules ?? []).entries()) {
      rule.features.forEach((featureName, featureIndex) => {
        if (!Object.hasOwn(config.features, featureName)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['paths', 'rules', ruleIndex, 'features', featureIndex],
            message: 'paths.rules 引用了未声明的 feature: ' + featureName,
          });
        }
      });
    }
  });
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new VerifyConfigError(parsed.error.issues.map((issue) => prefix + (issue.path.length ? issue.path.join('.') : '(根)') + ' ' + issue.message));
  }
  const features: Record<string, VerifyFeature> = {};
  for (const [name, feature] of Object.entries(parsed.data.features)) {
    features[name] = normalizeFeature(feature, 2);
  }
  return {
    schemaVersion: 2,
    doctor: { lint: parsed.data.doctor?.lint ?? true },
    paths: {
      ignore: parsed.data.paths?.ignore ?? [],
      rules: parsed.data.paths?.rules ?? [],
      baseRefs: parsed.data.paths?.baseRefs ?? [...DEFAULT_BASE_REFS],
    },
    budgets: { ...(parsed.data.budgets ?? {}) },
    features,
  };
}

function normalizeFeature(feature: VerifyFeatureInput, version: 1 | 2): VerifyFeature {
  const extended = feature as z.infer<typeof FeatureV2Schema>;
  const v1Extended = feature as z.infer<typeof FeatureV1Schema>;
  return {
    description: v1Extended.description,
    finishCondition: v1Extended.finishCondition,
    checks: extended.checks.map((check) => ({
      name: check.name,
      run: check.run,
      ...(check.timeoutSeconds !== undefined ? { timeoutSeconds: check.timeoutSeconds } : {}),
      needs: version === 2 ? [...(check.needs ?? [])] : [],
      ...(version === 2 && check.group ? { group: check.group } : {}),
    })),
    artifacts: [...(v1Extended.artifacts ?? [])],
    env: v1Extended.env,
    redact: v1Extended.redact,
    cleanup: v1Extended.cleanup,
    stageReports: [...(v1Extended.stageReports ?? [])],
    paths: version === 2 ? [...(extended.paths ?? [])] : [],
    inputs: version === 2 ? [...(extended.inputs ?? [])] : [],
    execution: version === 2
      ? { maxParallel: extended.execution?.maxParallel ?? 1, failFast: extended.execution?.failFast ?? true }
      : { maxParallel: 1, failFast: true },
    logArtifacts: version === 2 ? (extended.logArtifacts ?? true) : true,
  };
}

export function loadVerifyConfig(root: string): LoadedVerifyConfig {
  const path = verifyConfigPath(root);
  if (!existsSync(path)) throw new VerifyConfigError([path + ' 不存在；先运行 pfk init 或新建 verify.config.json']);
  return { path, config: parseVerifyConfig(readFileSync(path, 'utf8'), VERIFY_CONFIG_FILE) };
}

export function resolveFeature(config: VerifyConfig, name?: string): { feature: string; spec: VerifyFeature } {
  if (name) {
    const spec = config.features[name];
    if (!spec) {
      const available = Object.keys(config.features);
      throw new VerifyConfigError(['未知 feature: ' + name + (available.length ? '（可用: ' + available.join(', ') + '）' : '（verify.config.json 中还没有 feature）')]);
    }
    return { feature: name, spec };
  }
  const names = Object.keys(config.features);
  if (names.length === 1) return { feature: names[0], spec: config.features[names[0]] };
  throw new VerifyConfigError([names.length ? '需要 --feature <name>（可用: ' + names.join(', ') + '）' : 'verify.config.json 中还没有 feature，无法运行验证']);
}
