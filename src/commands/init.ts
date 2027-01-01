import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { takeFlag, takeRepeated } from '../args.js';
import { loadTemplate } from '../assets.js';
import { installBuiltinSkills } from '../skills/builtin.js';
import type { InstallSkillsOutcome } from '../skills/builtin.js';

type FileAction = 'written' | 'exists' | 'skipped';

interface NpmScriptsOutcome {
  file: string | null;
  status: 'updated' | 'unchanged' | 'skipped' | 'invalid';
  added: string[];
}

interface EvidenceIgnoreOutcome {
  file: string;
  status: 'written' | 'updated' | 'unchanged' | 'skipped';
  added: string[];
}

interface InitOutcome {
  target: string;
  skills: InstallSkillsOutcome;
  agents: FileAction;
  verifyConfig: FileAction;
  prTemplate: FileAction;
  evidenceIgnore: EvidenceIgnoreOutcome;
  npmScripts: NpmScriptsOutcome;
}

const NPM_SCRIPTS: Record<string, string> = {
  verify: 'pfk verify',
  lint: 'pfk lint',
  'state-machine': 'pfk state-machine',
};

const EVIDENCE_IGNORE_PATTERNS = [
  '.task/',
  '.task/cache/',
  'state-machine-evidence/acceptance/**/*.png',
  'state-machine-evidence/acceptance/**/*.svg',
  'state-machine-evidence/acceptance/**/index.html',
  'state-machine-evidence/acceptance/index.html',
  'docs/evidence/**/*.png',
  'docs/evidence/**/*.jpg',
  'docs/evidence/**/*.jpeg',
  'docs/evidence/**/*.webp',
  'docs/evidence/**/*.gif',
];

function ensureEvidenceIgnore(target: string, enabled: boolean): EvidenceIgnoreOutcome {
  const file = join(target, '.gitignore');
  if (!enabled) return { file: '.gitignore', status: 'skipped', added: [] };
  const existing = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const present = new Set((existing ?? '').split(/\r?\n/).map((line) => line.trim()));
  const added = EVIDENCE_IGNORE_PATTERNS.filter((pattern) => !present.has(pattern));
  if (existing !== null && added.length === 0) return { file: '.gitignore', status: 'unchanged', added: [] };
  const base = existing === null || existing === '' || existing.endsWith('\n') ? existing ?? '' : existing + '\n';
  writeFileSync(file, base + added.join('\n') + '\n', 'utf8');
  return { file: '.gitignore', status: existing === null ? 'written' : 'updated', added };
}

function ensureNpmScripts(target: string): NpmScriptsOutcome {
  const file = join(target, 'package.json');
  if (!existsSync(file)) return { file: null, status: 'skipped', added: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { file: 'package.json', status: 'invalid', added: [] };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { file: 'package.json', status: 'invalid', added: [] };
  const pkg = parsed as Record<string, unknown>;
  const existing = pkg.scripts && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts) ? { ...(pkg.scripts as Record<string, unknown>) } : {};
  const added: string[] = [];
  for (const [name, command] of Object.entries(NPM_SCRIPTS)) {
    if (typeof existing[name] !== 'string') {
      existing[name] = command;
      added.push(name);
    }
  }
  if (!added.length) return { file: 'package.json', status: 'unchanged', added: [] };
  pkg.scripts = existing;
  writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  return { file: 'package.json', status: 'updated', added };
}

function usage(): void {
  console.log([
    'pfk init —— 在目标项目中生成内置 skills、AGENTS.md 与 verify.config.json',
    '',
    '用法:',
    '  pfk init [path] [--skill <name>]... [--force] [--no-agents] [--no-verify-config] [--no-pr-template] [--no-evidence-ignore] [--json]',
    '',
    '行为:',
    '  1. 把内置 skills 生成到 <path>/.agents/skills/（已存在且内容相同则跳过；内容不同需 --force）',
    '  2. 缺少 AGENTS.md 时写入框架指引模板；已存在则保留不改',
    '  3. 缺少 verify.config.json 时写入空配置骨架；已存在则保留不改',
    '  4. 缺少 .github/PULL_REQUEST_TEMPLATE.md 时写入 PR 模板；已存在则保留不改',
    '  5. 把 .task/ 与状态机/UI 证据图片/HTML 的忽略规则补进 .gitignore（--no-evidence-ignore 跳过）；已有内容保留，已存在的规则不重复',
    '  6. 目标已有 package.json 时缺省补上 npm scripts（verify、lint、state-machine），已有同名脚本不改',
    '',
    '内置 skills 是框架仓库 .agents/skills/ 中的那一组（verify、no-comment-lint、state-machine-evidence、ui-evidence）。',
  ].join('\n'));
}

export async function runInit(rawArgs: string[]): Promise<number> {
  const args = [...rawArgs];
  if (args[0] === 'help' || args[0] === '--help' || args[0] === '-h') {
    usage();
    return 0;
  }
  try {
    const json = takeFlag(args, '--json');
    const force = takeFlag(args, '--force');
    const noAgents = takeFlag(args, '--no-agents');
    const noVerifyConfig = takeFlag(args, '--no-verify-config');
    const noPrTemplate = takeFlag(args, '--no-pr-template');
    const noEvidenceIgnore = takeFlag(args, '--no-evidence-ignore');
    const names = takeRepeated(args, '--skill');
    if (args.length > 1) {
      console.error('✘ init 只接受一个目标路径: ' + args.join(' '));
      return 2;
    }
    const target = resolve(args[0] ?? '.');
    mkdirSync(target, { recursive: true });

    const skills = installBuiltinSkills(target, { names, force });

    let agents: FileAction = 'skipped';
    if (!noAgents) {
      const agentsFile = join(target, 'AGENTS.md');
      if (existsSync(agentsFile)) {
        agents = 'exists';
      } else {
        writeFileSync(agentsFile, loadTemplate('AGENTS.md'), 'utf8');
        agents = 'written';
      }
    }

    let verifyConfig: FileAction = 'skipped';
    if (!noVerifyConfig) {
      const configFile = join(target, 'verify.config.json');
      if (existsSync(configFile)) {
        verifyConfig = 'exists';
      } else {
        writeFileSync(configFile, loadTemplate('verify.config.json'), 'utf8');
        verifyConfig = 'written';
      }
    }

    let prTemplate: FileAction = 'skipped';
    if (!noPrTemplate) {
      const templateDir = join(target, '.github');
      const templateFile = join(templateDir, 'PULL_REQUEST_TEMPLATE.md');
      if (existsSync(templateFile)) {
        prTemplate = 'exists';
      } else {
        mkdirSync(templateDir, { recursive: true });
        writeFileSync(templateFile, loadTemplate('PULL_REQUEST_TEMPLATE.md'), 'utf8');
        prTemplate = 'written';
      }
    }

    const evidenceIgnore = ensureEvidenceIgnore(target, !noEvidenceIgnore);
    const npmScripts = ensureNpmScripts(target);
    const outcome: InitOutcome = { target, skills, agents, verifyConfig, prTemplate, evidenceIgnore, npmScripts };
    if (json) {
      console.log(JSON.stringify(outcome, null, 2));
    } else {
      console.log('✔ 初始化 ' + target);
      console.log('  skills: 写入 ' + skills.written.length + ' 个文件，未变化 ' + skills.unchanged.length + ' 个，冲突 ' + skills.conflicts.length + ' 个');
      for (const file of skills.conflicts) console.error('    ! 冲突（加 --force 覆盖）: ' + file);
      for (const name of skills.unknown) console.error('    ! 未知内置 skill: ' + name);
      console.log('  AGENTS.md: ' + agents);
      console.log('  verify.config.json: ' + verifyConfig);
      console.log('  PR 模板: ' + prTemplate);
      console.log('  证据忽略规则: ' + evidenceIgnore.status + (evidenceIgnore.added.length ? '（新增 ' + evidenceIgnore.added.length + ' 条）' : ''));
      if (npmScripts.status === 'updated') console.log('  package.json: 补上 scripts ' + npmScripts.added.join(', '));
      else if (npmScripts.status === 'unchanged') console.log('  package.json: scripts 已齐备');
      else if (npmScripts.status === 'invalid') console.error('  ! package.json 不是合法 JSON 对象，未补 scripts');
      else console.log('  package.json: 不存在，跳过 scripts');
      console.log('');
      console.log('下一步:');
      console.log('  1. 在 verify.config.json 写入 feature 的 finishCondition、checks 与 artifacts');
      console.log('  2. 运行 pfk verify doctor（或 npm run verify -- doctor）检查环境与配置');
      console.log('  3. 运行 pfk verify run --feature <name>（或 npm run verify -- run --feature <name>），取得 verdict=pass 的 manifest');
    }
    return skills.conflicts.length || skills.unknown.length ? 1 : 0;
  } catch (error) {
    console.error('✘ ' + (error instanceof Error ? error.message : String(error)));
    return 1;
  }
}
