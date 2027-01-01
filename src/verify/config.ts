import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

export const VERIFY_CONFIG_FILE = 'verify.config.json';
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

export const CheckSchema = z.object({
  name: z.string().trim().min(1).max(120),
  run: z.string().trim().min(1).max(4000),
  timeoutSeconds: z.number().int().min(1).max(3600).optional(),
}).strict();

export const FeatureSchema = z.object({
  description: z.string().trim().min(1).max(500).optional(),
  finishCondition: z.string().trim().min(1).max(4000),
  checks: z.array(CheckSchema).min(1).max(100),
  artifacts: z.array(z.string().trim().min(1).max(500)).max(100).default([]),
  env: z.record(z.string().min(1).max(200), z.string().max(8000)).optional(),
  redact: z.array(z.string().min(1)).max(50).optional(),
  cleanup: z.string().trim().min(1).max(4000).optional(),
}).strict().superRefine((feature, ctx) => {
  const names = new Set<string>();
  feature.checks.forEach((check, index) => {
    if (names.has(check.name)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['checks', index, 'name'], message: '检查名称重复: ' + check.name });
    }
    names.add(check.name);
  });
  feature.artifacts.forEach((artifact, index) => {
    const normalized = artifact.replace(/\\/g, '/');
    if (normalized.startsWith('/') || /^[A-Za-z]:\//.test(normalized) || normalized.split('/').includes('..')) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['artifacts', index], message: 'artifact 必须是仓库内的相对路径: ' + artifact });
    }
  });
});

export const VerifyConfigSchema = z.object({
  schemaVersion: z.literal(1),
  features: z.record(z.string(), FeatureSchema),
}).strict().superRefine((config, ctx) => {
  for (const key of Object.keys(config.features)) {
    if (!SLUG_PATTERN.test(key)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['features', key], message: 'feature 名称只能使用小写字母、数字和连字符，且以字母或数字开头' });
    }
  }
});

export type VerifyCheckSpec = z.infer<typeof CheckSchema>;
export type VerifyFeature = z.infer<typeof FeatureSchema>;
export type VerifyConfig = z.infer<typeof VerifyConfigSchema>;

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

export function parseVerifyConfig(text: string, source = VERIFY_CONFIG_FILE): VerifyConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new VerifyConfigError([source + ': JSON 解析失败: ' + (error instanceof Error ? error.message : String(error))]);
  }
  const parsed = VerifyConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new VerifyConfigError(parsed.error.issues.map((issue) => source + ': ' + (issue.path.length ? issue.path.join('.') : '(根)') + ' ' + issue.message));
  }
  return parsed.data;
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
