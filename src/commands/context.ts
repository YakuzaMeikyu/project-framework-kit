import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { takeFlag, takeOption } from '../args.js';
import { loadBuiltinSkills } from '../assets.js';
import { sha256 } from '../hash.js';
import { loadVerifyConfig } from '../verify/config.js';

const SKILL_TYPES: Record<string, string[]> = {
  code: ['verify', 'no-comment-lint', 'state-machine-evidence'],
  ui: ['verify', 'no-comment-lint', 'ui-evidence'],
  docs: ['verify', 'no-comment-lint'],
  all: ['verify', 'no-comment-lint', 'state-machine-evidence', 'ui-evidence'],
};

interface StoredCheck {
  name: string;
  status: string;
  excerpt?: string;
  detail?: string;
  log?: string;
  exitCode?: number;
}

interface StoredManifest {
  schema_version?: number;
  run_id?: string;
  feature?: string;
  verdict?: string;
  exit_code?: number;
  git_sha?: string;
  worktreeClean?: boolean;
  worktree_clean?: boolean;
  finish_condition?: string;
  finish_condition_sha256?: string;
  finish_condition_ref?: string;
  checks?: StoredCheck[];
}

interface Digest {
  found: boolean;
  manifest_path: string | null;
  run_id?: string;
  feature?: string;
  verdict?: string;
  exit_code?: number;
  git_sha?: string;
  worktree_clean?: boolean | null;
  schema_version?: number | null;
  finish_condition_sha256?: string | null;
  finish_condition_ref?: string | null;
  legacy_finish_condition?: string;
  checks?: { pass: number; fail: number; skip: number; total: number };
  failed?: Array<{ name: string; status: string; excerpt: string; log?: string; exitCode?: number }>;
}

function usage(): void {
  console.log([
    'pfk context —— 按工单类型组装最小必读上下文',
    '',
    '用法:',
    '  pfk context [--type code|ui|docs|all] [--json] [--root <dir>]',
    '',
    '输出 AGENTS.md、相关内置 skill 的 SKILL.md、verify.config.json 摘要与最新 manifest digest（默认 code 类型）。',
  ].join('\n'));
}

function skillContent(root: string, name: string): string {
  const installed = join(root, '.agents', 'skills', name, 'SKILL.md');
  if (existsSync(installed)) return readFileSync(installed, 'utf8');
  const builtin = loadBuiltinSkills().find((skill) => skill.name === name);
  const head = builtin?.files.find((file) => file.path === 'SKILL.md');
  return head?.content ?? '';
}

function latestDigest(root: string): Digest {
  const latestFile = join(root, '.task', 'verify', 'latest.json');
  if (!existsSync(latestFile)) return { found: false, manifest_path: null };
  let latest: { manifest?: string };
  try {
    latest = JSON.parse(readFileSync(latestFile, 'utf8')) as { manifest?: string };
  } catch {
    return { found: false, manifest_path: null };
  }
  const manifestPath = latest.manifest ? join(root, latest.manifest) : null;
  if (!manifestPath || !existsSync(manifestPath)) return { found: false, manifest_path: null };
  let manifest: StoredManifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as StoredManifest;
  } catch {
    return { found: false, manifest_path: null };
  }
  const checks = manifest.checks ?? [];
  const counts = { pass: 0, fail: 0, skip: 0, total: checks.length };
  for (const check of checks) {
    if (check.status === 'pass') counts.pass++;
    else if (check.status === 'fail') counts.fail++;
    else if (check.status === 'skip') counts.skip++;
  }
  const digest: Digest = {
    found: true,
    manifest_path: latest.manifest ?? null,
    run_id: manifest.run_id,
    feature: manifest.feature,
    verdict: manifest.verdict,
    exit_code: manifest.exit_code,
    git_sha: manifest.git_sha,
    worktree_clean: manifest.worktreeClean ?? manifest.worktree_clean ?? null,
    schema_version: manifest.schema_version ?? null,
    finish_condition_sha256: manifest.finish_condition_sha256 ?? null,
    finish_condition_ref: manifest.finish_condition_ref ?? null,
    checks: counts,
    failed: checks.filter((check) => check.status !== 'pass').map((check) => ({
      name: check.name,
      status: check.status,
      excerpt: String(check.excerpt ?? check.detail ?? '').replace(/\s+/g, ' ').slice(0, 300),
      ...(check.log ? { log: check.log } : {}),
      ...(check.exitCode !== undefined ? { exitCode: check.exitCode } : {}),
    })),
  };
  if (typeof manifest.finish_condition === 'string') digest.legacy_finish_condition = manifest.finish_condition;
  return digest;
}

function configSummary(root: string): { text: string; data: Record<string, unknown> | null } {
  try {
    const config = loadVerifyConfig(root).config;
    const lines: string[] = [];
    lines.push('schema_version: ' + config.schemaVersion);
    lines.push('doctor.lint: ' + config.doctor.lint);
    const budgetKeys = Object.keys(config.budgets);
    lines.push('budgets: ' + (budgetKeys.length ? budgetKeys.map((key) => key + '=' + config.budgets[key as keyof typeof config.budgets] + 'B').join(', ') : '(未配置)'));
    for (const [name, feature] of Object.entries(config.features)) {
      const finishHash = sha256(feature.finishCondition);
      lines.push('- feature ' + name + ':');
      lines.push('  checks: ' + feature.checks.map((check) => check.name).join(', '));
      lines.push('  paths: ' + (feature.paths.length ? feature.paths.join(', ') : '(未配置)'));
      lines.push('  logArtifacts: ' + feature.logArtifacts + '; finish_condition_sha256: ' + finishHash + ' (' + feature.finishCondition.length + ' chars)');
    }
    return {
      text: lines.join('\n'),
      data: {
        schema_version: config.schemaVersion,
        doctor: config.doctor,
        budgets: config.budgets,
        features: Object.fromEntries(Object.entries(config.features).map(([name, feature]) => [name, {
          checks: feature.checks.map((check) => check.name),
          paths: feature.paths,
          log_artifacts: feature.logArtifacts,
          finish_condition_sha256: sha256(feature.finishCondition),
          finish_condition_chars: feature.finishCondition.length,
        }])),
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { text: '读取 verify.config.json 失败: ' + message, data: null };
  }
}

function digestText(digest: Digest): string {
  if (!digest.found) return '(无最新 manifest)';
  const lines: string[] = [];
  lines.push('manifest: ' + digest.manifest_path);
  lines.push('run_id: ' + digest.run_id);
  lines.push('feature: ' + digest.feature);
  lines.push('verdict: ' + digest.verdict + ' (exit ' + digest.exit_code + ')');
  lines.push('git_sha: ' + digest.git_sha);
  lines.push('worktree_clean: ' + digest.worktree_clean);
  lines.push('schema_version: ' + digest.schema_version);
  if (digest.finish_condition_sha256) lines.push('finish_condition_sha256: ' + digest.finish_condition_sha256);
  if (digest.finish_condition_ref) lines.push('finish_condition_ref: ' + digest.finish_condition_ref);
  if (digest.legacy_finish_condition) lines.push('finish_condition: ' + digest.legacy_finish_condition.slice(0, 160));
  if (digest.checks) lines.push('checks: ' + digest.checks.pass + ' pass / ' + digest.checks.fail + ' fail / ' + digest.checks.skip + ' skip');
  for (const failed of digest.failed ?? []) {
    lines.push('  ' + failed.status.toUpperCase() + ' ' + failed.name + ' — ' + failed.excerpt + (failed.log ? ' [log: ' + failed.log + ']' : ''));
  }
  return lines.join('\n');
}

export async function runContext(rawArgs: string[]): Promise<number> {
  const args = [...rawArgs];
  const first = args[0];
  if (!first || first === 'help' || first === '--help' || first === '-h') {
    usage();
    return 0;
  }
  try {
    const json = takeFlag(args, '--json');
    const type = takeOption(args, '--type') ?? 'code';
    const rootText = takeOption(args, '--root');
    if (args.length) {
      console.error('✘ context 不接受额外参数: ' + args.join(' '));
      return 2;
    }
    const skillNames = SKILL_TYPES[type];
    if (!skillNames) {
      console.error('✘ 未知工单类型: ' + type + '（可用: ' + Object.keys(SKILL_TYPES).join(', ') + '）');
      return 2;
    }
    const root = rootText ? resolve(rootText) : process.cwd();
    const agentsPath = join(root, 'AGENTS.md');
    const agents = existsSync(agentsPath) ? readFileSync(agentsPath, 'utf8') : '';
    const skills = skillNames.map((name) => ({ name, content: skillContent(root, name) }));
    const config = configSummary(root);
    const manifest = latestDigest(root);
    const sections: string[] = [];
    sections.push('# PFK context (type=' + type + ')', '');
    sections.push('## AGENTS.md', '', agents.trim(), '');
    for (const skill of skills) sections.push('## Skill: ' + skill.name, '', skill.content.trim(), '');
    sections.push('## verify.config.json 摘要', '', config.text, '');
    sections.push('## 最新 manifest digest', '', digestText(manifest), '');
    const body = sections.join('\n');
    const bytes = Buffer.byteLength(body, 'utf8');
    if (json) {
      console.log(JSON.stringify({
        type,
        root,
        bytes,
        agents: { path: agentsPath, content: agents, bytes: Buffer.byteLength(agents, 'utf8') },
        skills: skills.map((skill) => ({ name: skill.name, content: skill.content, bytes: Buffer.byteLength(skill.content, 'utf8') })),
        config: config.data,
        manifest,
      }, null, 2));
    } else {
      process.stdout.write(body);
      console.log('context_bytes: ' + bytes);
    }
    return 0;
  } catch (error) {
    console.error('✘ ' + (error instanceof Error ? error.message : String(error)));
    return 2;
  }
}
