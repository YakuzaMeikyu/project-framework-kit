import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { VerifyConfig, VerifyPathRule } from './config.js';
import { configSha256, sourceTreeSha } from './fingerprint.js';
import { expandedPathRules, planChangedRun, unmappedFeatures } from './paths.js';

export interface PlanDrift {
  latest_manifest: string;
  latest_run_id: string | null;
  latest_git_sha: string | null;
  latest_config_sha256: string | null;
  latest_source_tree_sha: string | null;
  config_changed: boolean;
  source_changed: boolean;
}

export interface VerifyPlan {
  changed: boolean;
  error?: string;
  base: string | null;
  head: string | null;
  paths: string[] | null;
  features: string[];
  fallbackAll: boolean;
  ignored: string[];
  unmatched: string[];
  config_sha256: string;
  source_tree_sha: string;
  unmappedFeatures: string[];
  rules: VerifyPathRule[];
  drift: PlanDrift | null;
  problems: string[];
}

function readLatestManifest(root: string): { manifestRelative: string; data: Record<string, unknown> } | null {
  const latestFile = join(root, '.task', 'verify', 'latest.json');
  if (!existsSync(latestFile)) return null;
  try {
    const latest = JSON.parse(readFileSync(latestFile, 'utf8')) as { manifest?: unknown };
    if (typeof latest.manifest !== 'string') return null;
    const manifestFile = join(root, latest.manifest);
    if (!existsSync(manifestFile)) return null;
    const data = JSON.parse(readFileSync(manifestFile, 'utf8')) as Record<string, unknown>;
    return { manifestRelative: latest.manifest, data };
  } catch {
    return null;
  }
}

export function buildPlan(config: VerifyConfig, root: string, options: { changed?: boolean; base?: string; head?: string } = {}): VerifyPlan {
  const configSha = configSha256(root);
  const sourceSha = sourceTreeSha(root, config);
  const unmapped = unmappedFeatures(config);
  const rules = expandedPathRules(config);
  let base: string | null = null;
  let head: string | null = null;
  let paths: string[] | null = null;
  let features: string[] = Object.keys(config.features);
  let fallbackAll = false;
  let ignored: string[] = [];
  let unmatched: string[] = [];
  if (options.changed) {
    const changed = planChangedRun(config, root, { base: options.base, head: options.head });
    if (changed.error) {
      return {
        changed: true,
        error: changed.error,
        base: changed.base,
        head: changed.head,
        paths: null,
        features: [],
        fallbackAll: false,
        ignored: [],
        unmatched: [],
        config_sha256: configSha,
        source_tree_sha: sourceSha,
        unmappedFeatures: unmapped,
        rules,
        drift: null,
        problems: [],
      };
    }
    base = changed.base;
    head = changed.head;
    paths = changed.paths;
    features = changed.features;
    fallbackAll = changed.fallbackAll;
    ignored = changed.ignored;
    unmatched = changed.unmatched;
  } else {
    head = options.head ?? null;
  }
  let drift: PlanDrift | null = null;
  const latest = readLatestManifest(root);
  if (latest) {
    const latestConfig = typeof latest.data.config_sha256 === 'string' ? latest.data.config_sha256 : null;
    const latestSource = typeof latest.data.source_tree_sha === 'string' ? latest.data.source_tree_sha : null;
    drift = {
      latest_manifest: latest.manifestRelative,
      latest_run_id: typeof latest.data.run_id === 'string' ? latest.data.run_id : null,
      latest_git_sha: typeof latest.data.git_sha === 'string' ? latest.data.git_sha : null,
      latest_config_sha256: latestConfig,
      latest_source_tree_sha: latestSource,
      config_changed: latestConfig !== configSha,
      source_changed: latestSource !== sourceSha,
    };
  }
  const problems: string[] = [];
  if (drift) {
    if (drift.config_changed) problems.push('配置漂移：当前 config_sha256 与最近一次 manifest 不同');
  } else {
    problems.push('没有可比较的既有 manifest，无法确认配置与源码是否漂移');
  }
  if (unmapped.length > 0) problems.push('未映射到任何路径规则的 feature: ' + unmapped.join(', '));
  if (options.changed && fallbackAll) problems.push('存在未匹配路径，按保守策略回退为全部 feature');
  if (options.changed && unmatched.length > 0) problems.push('未匹配路径规则的改动: ' + unmatched.join(', '));
  return {
    changed: Boolean(options.changed),
    base,
    head,
    paths,
    features,
    fallbackAll,
    ignored,
    unmatched,
    config_sha256: configSha,
    source_tree_sha: sourceSha,
    unmappedFeatures: unmapped,
    rules,
    drift,
    problems,
  };
}
