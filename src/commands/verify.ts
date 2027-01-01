import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { takeFlag, takeOption } from '../args.js';
import { loadVerifyConfig, type VerifyConfig } from '../verify/config.js';
import { planChangedRun, type ChangedPlan } from '../verify/paths.js';
import { buildPlan } from '../verify/plan.js';
import { runDoctor, runFeature, type Manifest, type RunOptions, type VerifyEvent } from '../verify/runner.js';

function usage(): void {
  console.log([
    'pfk verify —— 按 verify.config.json 运行项目验证并写证据 manifest',
    '',
    '用法:',
    '  pfk verify doctor [--json] [--no-lint] [--root <dir>]              检查环境、配置、no-comment lint 与工作区是否干净',
    '  pfk verify run --feature <name> [--note <text>] [--cache|--reuse] [--allow-cached] [--verbose] [--json] [--ndjson] [--no-lint] [--no-log-artifacts] [--root <dir>]',
    '  pfk verify run --all [--note <text>] [--cache|--reuse] [--allow-cached] [--verbose] [--json] [--ndjson] [--no-lint] [--no-log-artifacts] [--root <dir>]',
    '  pfk verify run --changed [--base <ref>] [--head <ref>] [--dry-run] [--cache|--reuse] [--allow-cached] [--json] [--verbose] [--no-lint] [--no-log-artifacts] [--root <dir>]',
    '                                                                 doctor → 运行 feature checks（支持 needs/group/maxParallel）→ 写 manifest、summary.md 与证据',
    '                                                                 --verbose 实时透传检查输出；完整日志始终写入 checks/*.log；--ndjson 输出事件流',
    '                                                                 --cache 使用 .task/cache 内容寻址缓存；--reuse 复用源树与配置未变的既有 pass；cached pass 需 --allow-cached',
    '                                                                 --no-log-artifacts 不把日志登记为 artifact（仍写日志文件与 checks[].log）',
    '  pfk verify plan [--changed] [--base <ref>] [--head <ref>] [--check] [--json] [--root <dir>]',
    '                                                                 输出 feature 选择计划、配置/源码指纹与漂移检查（--check 有漂移或映射缺口时 exit 1）',
    '  pfk verify list [--json] [--root <dir>]                           列出 feature 与 finish condition',
    '  pfk verify latest [--full] [--json] [--root <dir>]                查看最近一次运行摘要（默认 brief，--full 输出全量）',
    '  pfk verify prune [--keep N] [--dry-run] [--json] [--root <dir>]   删除旧证据目录，保留最近 N 次、当前 latest 与最近 pass（默认 N=10）',
    '',
    '配置入口是仓库根目录的 verify.config.json；每次 run 写出：',
    '  .task/evidence/<run-id>/manifest.json   退出码 0=pass，1=fail，2=inconclusive',
    '  .task/evidence/<run-id>/summary.md      人读验证报告',
    '  .task/verify/latest.json                最近一次运行摘要',
    '  .task/decisions.tsv                     每次运行追加一行决策日志',
    '  .task/cache/v1/<key>.json               仅 --cache 的 pass 内容寻址缓存（.task/ 默认忽略）',
    '',
    'verify.config.json 支持 schemaVersion 1 与 2（v2 增加 paths、inputs、check 级 needs/group、feature 级 execution、doctor.lint、budgets、logArtifacts）。',
  ].join('\n'));
}

function featureDescriptions(config: VerifyConfig): string[] {
  return Object.keys(config.features);
}

function parseRunOptions(options: string[], root: string): { run: RunOptions; feature?: string; all: boolean; changed: boolean; base?: string; head?: string; dryRun: boolean; json: boolean; ndjson: boolean; verbose: boolean; noLint: boolean; cache: boolean; reuse: boolean; allowCached: boolean } {
  const json = takeFlag(options, '--json');
  const ndjson = takeFlag(options, '--ndjson');
  const verbose = takeFlag(options, '--verbose');
  const noLint = takeFlag(options, '--no-lint');
  const noLogArtifacts = takeFlag(options, '--no-log-artifacts');
  const all = takeFlag(options, '--all');
  const changed = takeFlag(options, '--changed');
  const dryRun = takeFlag(options, '--dry-run');
  const cache = takeFlag(options, '--cache');
  const reuse = takeFlag(options, '--reuse');
  const allowCached = takeFlag(options, '--allow-cached');
  const feature = takeOption(options, '--feature');
  const note = takeOption(options, '--note');
  const base = takeOption(options, '--base');
  const head = takeOption(options, '--head');
  return {
    run: { root, feature, note, json, verbose, ndjson, noLint, noLogArtifacts, cache, reuse, allowCached },
    feature,
    all,
    changed,
    base,
    head,
    dryRun,
    json,
    ndjson,
    verbose,
    noLint,
    cache,
    reuse,
    allowCached,
  };
}

function planForOutput(plan: ChangedPlan): Record<string, unknown> {
  return {
    base: plan.base,
    head: plan.head,
    paths: plan.paths,
    features: plan.features,
    fallbackAll: plan.fallbackAll,
    ignored: plan.ignored,
    unmatched: plan.unmatched,
  };
}

interface StoredCheck {
  name: string;
  status: string;
  durationMs?: number;
  detail?: string;
  excerpt?: string;
  exitCode?: number;
  log?: string;
  stages?: unknown[];
}

interface StoredManifest {
  schema_version?: number;
  run_id?: string;
  feature?: string;
  git_sha?: string;
  worktreeClean?: boolean;
  worktree_clean?: boolean;
  started_at?: string;
  finish_condition?: string;
  finish_condition_sha256?: string;
  finish_condition_ref?: string;
  cached?: boolean;
  source_tree_sha?: string;
  config_sha256?: string;
  cache?: { mode?: string; hit?: boolean; reason?: string; key?: string; source_manifest?: string };
  checks?: StoredCheck[];
  verdict?: string;
  exit_code?: number;
  error?: string;
}

function checkText(check: StoredCheck): string {
  return String(check.excerpt ?? check.detail ?? '').replace(/\s+/g, ' ').slice(0, 300);
}

function resolveFinishCondition(root: string, manifest: StoredManifest | null): string {
  if (!manifest) return '';
  if (typeof manifest.finish_condition === 'string') return manifest.finish_condition;
  if (!manifest.feature) return '';
  try {
    const config = loadVerifyConfig(root).config;
    return config.features[manifest.feature]?.finishCondition ?? '';
  } catch {
    return '';
  }
}

function directoryBytes(dir: string): number {
  let total = 0;
  const walk = (current: string): void => {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        try {
          total += statSync(full).size;
        } catch {
          void 0;
        }
      }
    }
  };
  walk(dir);
  return total;
}

function runPrune(options: string[]): number {
  const json = takeFlag(options, '--json');
  const dryRun = takeFlag(options, '--dry-run');
  const keepText = takeOption(options, '--keep');
  const rootText = takeOption(options, '--root');
  if (options.length) {
    console.error('✘ verify prune 不接受额外参数: ' + options.join(' '));
    return 2;
  }
  let keep = 10;
  if (keepText !== undefined) {
    const parsed = Number(keepText);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 100000) {
      console.error('✘ --keep 必须是不小于 0 的整数: ' + keepText);
      return 2;
    }
    keep = parsed;
  }
  const root = rootText ? resolve(rootText) : process.cwd();
  const evidenceRoot = join(root, '.task', 'evidence');
  const runs: Array<{ name: string; dir: string; startedAt: string; verdict: string }> = [];
  if (existsSync(evidenceRoot)) {
    for (const entry of readdirSync(evidenceRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = join(evidenceRoot, entry.name);
      let manifest: StoredManifest | null = null;
      const manifestPath = join(dir, 'manifest.json');
      if (existsSync(manifestPath)) {
        try {
          manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as StoredManifest;
        } catch {
          manifest = null;
        }
      }
      let startedAt = typeof manifest?.started_at === 'string' ? manifest.started_at : '';
      if (!startedAt) {
        try {
          startedAt = statSync(dir).mtime.toISOString();
        } catch {
          startedAt = '';
        }
      }
      runs.push({ name: entry.name, dir, startedAt, verdict: typeof manifest?.verdict === 'string' ? manifest.verdict : '' });
    }
  }
  runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.name.localeCompare(a.name));
  let latestRun = '';
  const latestFile = join(root, '.task', 'verify', 'latest.json');
  if (existsSync(latestFile)) {
    try {
      const latest = JSON.parse(readFileSync(latestFile, 'utf8')) as { run_id?: string; manifest?: string };
      if (latest.run_id) latestRun = latest.run_id;
      if (!latestRun && latest.manifest) latestRun = latest.manifest.split('/').filter(Boolean).slice(-2, -1)[0] ?? '';
    } catch {
      latestRun = '';
    }
  }
  const passRun = runs.find((run) => run.verdict === 'pass')?.name ?? '';
  const protectedNames = new Set<string>();
  for (const run of runs.slice(0, keep)) protectedNames.add(run.name);
  if (latestRun) protectedNames.add(latestRun);
  if (passRun) protectedNames.add(passRun);
  const kept = runs.filter((run) => protectedNames.has(run.name));
  const deleted = runs.filter((run) => !protectedNames.has(run.name));
  let reclaimed = 0;
  for (const run of deleted) {
    reclaimed += directoryBytes(run.dir);
    if (!dryRun) rmSync(run.dir, { recursive: true, force: true });
  }
  const result = {
    root,
    keep,
    dry_run: dryRun,
    protected: { latest: latestRun || null, pass: passRun || null },
    kept: kept.map((run) => run.name),
    deleted: deleted.map((run) => run.name),
    reclaimed_bytes: reclaimed,
  };
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log((dryRun ? 'would prune ' : 'pruned ') + deleted.length + ' run(s), kept ' + kept.length + ', reclaimed ' + reclaimed + ' bytes');
  }
  return 0;
}

export async function runVerify(rawArgs: string[]): Promise<number> {
  const args = [...rawArgs];
  const [command, ...rest] = args;
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    usage();
    return 0;
  }
  const options = [...rest];
  try {
    if (command === 'doctor') {
      const json = takeFlag(options, '--json');
      const noLint = takeFlag(options, '--no-lint');
      const rootText = takeOption(options, '--root');
      if (options.length) {
        console.error('✘ verify doctor 不接受额外参数: ' + options.join(' '));
        return 2;
      }
      const root = rootText ? resolve(rootText) : process.cwd();
      const outcome = await runDoctor(root, { lint: !noLint });
      if (json) {
        console.log(JSON.stringify({ root: outcome.root, git_sha: outcome.gitSha, branch: outcome.branch, worktree_clean: outcome.worktreeClean, checks: outcome.checks }, null, 2));
      } else {
        for (const check of outcome.checks) console.log((check.status === 'pass' ? 'PASS ' : 'FAIL ') + check.name + ' — ' + check.detail);
      }
      return outcome.checks.some((check) => check.status === 'fail') ? 2 : 0;
    }

    if (command === 'run') {
      const parsed = parseRunOptions(options, '');
      const rootText = takeOption(options, '--root');
      if (options.length) {
        console.error('✘ verify run 不接受额外参数: ' + options.join(' '));
        return 2;
      }
      const root = rootText ? resolve(rootText) : process.cwd();
      parsed.run.root = root;
      if (parsed.json && parsed.ndjson) {
        console.error('✘ --json 与 --ndjson 不能同时使用');
        return 2;
      }
      if (parsed.feature && parsed.all) {
        console.error('✘ --feature 与 --all 不能同时使用');
        return 2;
      }
      if (parsed.feature && parsed.changed) {
        console.error('✘ --feature 与 --changed 不能同时使用');
        return 2;
      }
      if (parsed.all && parsed.changed) {
        console.error('✘ --all 与 --changed 不能同时使用');
        return 2;
      }
      if (!parsed.feature && !parsed.all && !parsed.changed) {
        console.error('✘ 需要 --feature <name>、--all 或 --changed');
        return 2;
      }
      if ((parsed.base || parsed.head || parsed.dryRun) && !parsed.changed) {
        console.error('✘ --base/--head/--dry-run 只能与 --changed 一起使用');
        return 2;
      }
      if (parsed.cache && parsed.reuse) {
        console.error('✘ --cache 与 --reuse 不能同时使用');
        return 2;
      }
      if (parsed.allowCached && !parsed.cache && !parsed.reuse) {
        console.error('✘ --allow-cached 只能与 --cache 或 --reuse 一起使用');
        return 2;
      }
      const eventSink = parsed.ndjson ? (event: VerifyEvent) => console.log(JSON.stringify(event)) : undefined;

      if (parsed.feature) {
        const outcome = await runFeature({ ...parsed.run, feature: parsed.feature, onEvent: eventSink });
        for (const error of outcome.errors) console.error('✘ ' + error);
        if (parsed.json && !parsed.ndjson && outcome.manifest) console.log(JSON.stringify(outcome.manifest, null, 2));
        return outcome.exitCode;
      }

      let config: VerifyConfig;
      try {
        config = loadVerifyConfig(root).config;
      } catch (error) {
        console.error('✘ ' + (error instanceof Error ? error.message : String(error)));
        return 2;
      }
      let features: string[];
      if (parsed.changed) {
        const plan = planChangedRun(config, root, { base: parsed.base, head: parsed.head });
        if (plan.error) {
          console.error('✘ ' + plan.error);
          return 2;
        }
        if (!parsed.json && !parsed.ndjson) {
          if (plan.fallbackAll) console.error('! 无法确定改动基线，按保守策略选择全部 feature');
          if (plan.paths === null) console.log('改动范围 ' + (plan.base ?? '(未知基线)') + '..' + plan.head + '：未解析到改动文件');
          else console.log('改动范围 ' + plan.base + '..' + plan.head + '：' + plan.paths.length + ' 个文件');
          console.log('按改动选择 feature：' + (plan.features.length > 0 ? plan.features.join(', ') : '无'));
        }
        if (parsed.dryRun) {
          if (parsed.json && !parsed.ndjson) console.log(JSON.stringify(planForOutput(plan), null, 2));
          return 0;
        }
        if (plan.features.length === 0) {
          if (parsed.json && !parsed.ndjson) console.log('[]');
          else if (!parsed.ndjson) console.log('改动不触发任何 verify feature，跳过');
          return 0;
        }
        features = plan.features;
      } else {
        features = featureDescriptions(config);
        if (features.length === 0) {
          console.error('✘ verify.config.json 中还没有 feature');
          return 2;
        }
      }

      const manifests: Manifest[] = [];
      let sawFail = false;
      let sawInconclusive = false;
      let signalCode = 0;
      for (const featureName of features) {
        const outcome = await runFeature({ ...parsed.run, feature: featureName, onEvent: eventSink });
        for (const error of outcome.errors) console.error('✘ ' + error);
        if (outcome.manifest) manifests.push(outcome.manifest);
        if (outcome.exitCode >= 130) {
          signalCode = outcome.exitCode;
          break;
        }
        if (outcome.exitCode === 2) {
          sawInconclusive = true;
          break;
        }
        if (outcome.exitCode !== 0) sawFail = true;
      }
      if (parsed.json && !parsed.ndjson) console.log(JSON.stringify(manifests, null, 2));
      if (signalCode) return signalCode;
      if (sawInconclusive) return 2;
      return sawFail ? 1 : 0;
    }

    if (command === 'plan') {
      const changed = takeFlag(options, '--changed');
      const json = takeFlag(options, '--json');
      const check = takeFlag(options, '--check');
      const base = takeOption(options, '--base');
      const head = takeOption(options, '--head');
      const rootText = takeOption(options, '--root');
      if (options.length) {
        console.error('✘ verify plan 不接受额外参数: ' + options.join(' '));
        return 2;
      }
      if ((base || head) && !changed) {
        console.error('✘ --base/--head 只能与 --changed 一起使用');
        return 2;
      }
      const root = rootText ? resolve(rootText) : process.cwd();
      let config: VerifyConfig;
      try {
        config = loadVerifyConfig(root).config;
      } catch (error) {
        console.error('✘ ' + (error instanceof Error ? error.message : String(error)));
        return 2;
      }
      const plan = buildPlan(config, root, { changed, base, head });
      if (plan.error) {
        console.error('✘ ' + plan.error);
        return 2;
      }
      if (json) {
        console.log(JSON.stringify({
          changed: plan.changed,
          base: plan.base,
          head: plan.head,
          paths: plan.paths,
          features: plan.features,
          fallbackAll: plan.fallbackAll,
          ignored: plan.ignored,
          unmatched: plan.unmatched,
          config_sha256: plan.config_sha256,
          source_tree_sha: plan.source_tree_sha,
          unmappedFeatures: plan.unmappedFeatures,
          rules: plan.rules,
          drift: plan.drift,
          problems: plan.problems,
        }, null, 2));
      } else {
        if (plan.changed) {
          if (plan.fallbackAll) console.log('! 无法确定改动基线或存在未匹配路径，按保守策略选择全部 feature');
          if (plan.paths === null) console.log('改动范围 ' + (plan.base ?? '(未知基线)') + '..' + (plan.head ?? 'HEAD') + '：未解析到改动文件');
          else console.log('改动范围 ' + plan.base + '..' + plan.head + '：' + plan.paths.length + ' 个文件');
          console.log('按改动选择 feature：' + (plan.features.length > 0 ? plan.features.join(', ') : '无'));
          if (plan.ignored.length > 0) console.log('忽略路径：' + plan.ignored.join(', '));
          if (plan.unmatched.length > 0) console.log('未匹配路径：' + plan.unmatched.join(', '));
        } else {
          console.log('全部 feature：' + (plan.features.length > 0 ? plan.features.join(', ') : '无'));
        }
        console.log('config_sha256: ' + plan.config_sha256);
        console.log('source_tree_sha: ' + plan.source_tree_sha);
        if (plan.unmappedFeatures.length > 0) console.log('未映射 feature：' + plan.unmappedFeatures.join(', '));
        if (plan.drift) console.log('最近 manifest：' + plan.drift.latest_manifest + (plan.drift.config_changed ? '（配置已变化）' : '（配置一致）'));
        else console.log('最近 manifest：无');
        for (const problem of check ? plan.problems : []) console.error('✘ ' + problem);
      }
      if (check && plan.problems.length > 0) return 1;
      return 0;
    }

    if (command === 'list') {
      const json = takeFlag(options, '--json');
      const rootText = takeOption(options, '--root');
      if (options.length) {
        console.error('✘ verify list 不接受额外参数: ' + options.join(' '));
        return 2;
      }
      const root = rootText ? resolve(rootText) : process.cwd();
      let config: VerifyConfig;
      try {
        config = loadVerifyConfig(root).config;
      } catch (error) {
        console.error('✘ ' + (error instanceof Error ? error.message : String(error)));
        return 2;
      }
      if (json) {
        const features = Object.entries(config.features).map(([name, feature]) => ({
          name,
          description: feature.description ?? null,
          finish_condition: feature.finishCondition,
          checks: feature.checks.map((check) => ({
            name: check.name,
            needs: check.needs,
            ...(check.group ? { group: check.group } : {}),
          })),
          execution: { max_parallel: feature.execution.maxParallel, fail_fast: feature.execution.failFast },
          paths: feature.paths,
          inputs: feature.inputs,
          stage_reports: feature.stageReports,
        }));
        console.log(JSON.stringify({ schema_version: config.schemaVersion, features }, null, 2));
      } else {
        for (const [name, feature] of Object.entries(config.features)) console.log(name + '\t' + feature.finishCondition);
      }
      return 0;
    }

    if (command === 'latest') {
      const json = takeFlag(options, '--json');
      const brief = takeFlag(options, '--brief');
      const full = takeFlag(options, '--full');
      const rootText = takeOption(options, '--root');
      if (options.length) {
        console.error('✘ verify latest 不接受额外参数: ' + options.join(' '));
        return 2;
      }
      if (brief && full) {
        console.error('✘ --brief 与 --full 不能同时使用');
        return 2;
      }
      const root = rootText ? resolve(rootText) : process.cwd();
      const latestFile = join(root, '.task', 'verify', 'latest.json');
      if (!existsSync(latestFile)) {
        console.error('✘ 还没有验证记录: ' + latestFile);
        return 1;
      }
      const latest = JSON.parse(readFileSync(latestFile, 'utf8')) as { run_id?: string; feature?: string; git_sha?: string; manifest?: string; summary?: string; verdict?: string; exit_code?: number; at?: string };
      const manifestPath = latest.manifest ? join(root, latest.manifest) : '';
      let manifest: StoredManifest | null = null;
      if (manifestPath && existsSync(manifestPath)) {
        try {
          manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as StoredManifest;
        } catch {
          manifest = null;
        }
      }
      const checks = manifest?.checks ?? [];
      const passed = checks.filter((check) => check.status === 'pass');
      const failed = checks.filter((check) => check.status === 'fail');
      const skipped = checks.filter((check) => check.status === 'skip');
      if (full) {
        if (json) {
          const resolved = resolveFinishCondition(root, manifest);
          console.log(JSON.stringify({ ...latest, manifest_path: latest.manifest, ...(resolved ? { finish_condition: resolved } : {}), manifest }, null, 2));
        } else {
          console.log('run_id: ' + latest.run_id);
          console.log('feature: ' + latest.feature);
          console.log('git_sha: ' + latest.git_sha);
          console.log('verdict: ' + latest.verdict + ' (exit ' + latest.exit_code + ')');
          console.log('manifest: ' + latest.manifest);
          if (manifest?.worktreeClean !== undefined) console.log('worktreeClean: ' + manifest.worktreeClean);
          const finish = resolveFinishCondition(root, manifest);
          if (finish) console.log('finish_condition: ' + finish);
          if (manifest?.finish_condition_sha256) console.log('finish_condition_sha256: ' + manifest.finish_condition_sha256);
          if (manifest?.finish_condition_ref) console.log('finish_condition_ref: ' + manifest.finish_condition_ref);
          if (manifest?.cached === true) console.log('cached: true' + (manifest.cache?.source_manifest ? ' (source ' + manifest.cache.source_manifest + ')' : ''));
          if (manifest?.error) console.log('error: ' + manifest.error);
          for (const check of checks) {
            const prefix = check.status === 'pass' ? '  PASS ' : check.status === 'skip' ? '  SKIP ' : '  FAIL ';
            console.log(prefix + check.name + (check.status === 'pass' ? ' — ' + (check.durationMs ?? 0) + 'ms' : ' — ' + checkText(check)));
          }
        }
        return latest.verdict === 'pass' ? 0 : 1;
      }
      if (json) {
        const detail = {
          ...latest,
          manifest_path: latest.manifest,
          schema_version: manifest?.schema_version ?? null,
          worktree_clean: manifest ? (manifest.worktreeClean ?? manifest.worktree_clean ?? null) : null,
          finish_condition_sha256: manifest?.finish_condition_sha256 ?? null,
          finish_condition_ref: manifest?.finish_condition_ref ?? null,
          cached: manifest?.cached === true,
          source_tree_sha: manifest?.source_tree_sha ?? null,
          config_sha256: manifest?.config_sha256 ?? null,
          ...(typeof manifest?.finish_condition === 'string' ? { finish_condition: manifest.finish_condition } : {}),
          ...(manifest
            ? {
                checks: { pass: passed.length, fail: failed.length, skip: skipped.length, total: checks.length },
                failed: checks.filter((check) => check.status !== 'pass').map((check) => ({
                  name: check.name,
                  status: check.status,
                  excerpt: checkText(check),
                  ...(check.log ? { log: check.log } : {}),
                  ...(check.exitCode !== undefined ? { exitCode: check.exitCode } : {}),
                })),
              }
            : {}),
        };
        console.log(JSON.stringify(detail, null, 2));
      } else {
        console.log('run_id: ' + latest.run_id);
        console.log('feature: ' + latest.feature);
        console.log('verdict: ' + latest.verdict + ' (exit ' + latest.exit_code + ')');
        console.log('git_sha: ' + latest.git_sha);
        console.log('manifest: ' + latest.manifest);
        if (manifest?.finish_condition_sha256) console.log('finish_condition_sha256: ' + manifest.finish_condition_sha256);
        if (manifest?.finish_condition_ref) console.log('finish_condition_ref: ' + manifest.finish_condition_ref);
        if (manifest?.cached === true) console.log('cached: true' + (manifest.cache?.source_manifest ? ' (source ' + manifest.cache.source_manifest + ')' : ''));
        if (manifest?.checks) {
          console.log('checks: ' + passed.length + ' pass / ' + failed.length + ' fail / ' + skipped.length + ' skip');
          for (const check of checks.filter((item) => item.status !== 'pass')) {
            console.log('  ' + check.status.toUpperCase() + ' ' + check.name + ' — ' + checkText(check));
          }
        }
      }
      return latest.verdict === 'pass' ? 0 : 1;
    }

    if (command === 'prune') return runPrune(options);
  } catch (error) {
    console.error('✘ ' + (error instanceof Error ? error.message : String(error)));
    return 1;
  }

  console.error('未知子命令: verify ' + command);
  usage();
  return 2;
}
