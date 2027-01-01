import { spawnSync } from 'node:child_process';
import type { VerifyConfig, VerifyPathRule } from './config.js';

export function normalizePath(value: string): string {
  return String(value).replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

export function patternToRegExp(pattern: string): RegExp {
  let source = '^';
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === '*') {
      if (pattern[index + 1] === '*') {
        if (pattern[index + 2] === '/') {
          source += '(?:.*/)?';
          index += 2;
        } else {
          source += '.*';
          index += 1;
        }
      } else {
        source += '[^/]*';
      }
    } else if (char === '?') {
      source += '[^/]';
    } else if ('.+^${}()|[]\\'.includes(char)) {
      source += '\\' + char;
    } else {
      source += char;
    }
  }
  return new RegExp(source + '$');
}

export interface PathSelection {
  features: string[];
  fallbackAll: boolean;
  ignored: string[];
  unmatched: string[];
}

export function expandedPathRules(config: VerifyConfig): VerifyPathRule[] {
  const rules: VerifyPathRule[] = config.paths.rules.map((rule) => ({ pattern: rule.pattern, features: [...rule.features] }));
  for (const [featureName, feature] of Object.entries(config.features)) {
    for (const pattern of feature.paths) rules.push({ pattern, features: [featureName] });
  }
  return rules;
}

export function unmappedFeatures(config: VerifyConfig): string[] {
  const mapped = new Set<string>();
  for (const rule of expandedPathRules(config)) {
    for (const feature of rule.features) mapped.add(feature);
  }
  return Object.keys(config.features).filter((feature) => !mapped.has(feature));
}

export function selectFeaturesForPaths(config: VerifyConfig, changed: string[]): PathSelection {
  const featureNames = Object.keys(config.features);
  const ignoreRegexes = config.paths.ignore.map((pattern) => patternToRegExp(pattern));
  const rules = expandedPathRules(config).map((rule) => ({
    regex: patternToRegExp(rule.pattern),
    features: rule.features.filter((feature) => Object.hasOwn(config.features, feature)),
  }));
  const needed = new Set<string>();
  const ignored: string[] = [];
  const unmatched: string[] = [];
  for (const raw of changed) {
    const path = normalizePath(raw);
    if (!path) continue;
    if (ignoreRegexes.some((regex) => regex.test(path))) {
      ignored.push(path);
      continue;
    }
    if (rules.length === 0) {
      unmatched.push(path);
      return { features: featureNames, fallbackAll: true, ignored, unmatched };
    }
    let matched = false;
    for (const rule of rules) {
      if (!rule.regex.test(path)) continue;
      matched = true;
      for (const feature of rule.features) needed.add(feature);
    }
    if (!matched) {
      unmatched.push(path);
      return { features: featureNames, fallbackAll: true, ignored, unmatched };
    }
  }
  return {
    features: featureNames.filter((feature) => needed.has(feature)),
    fallbackAll: false,
    ignored,
    unmatched,
  };
}

function git(root: string, args: string[], trim = true): string | null {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0) return null;
  const text = result.stdout;
  return trim ? text.trim() : text;
}

export function gitChangedPaths(root: string, base: string, head: string): string[] | null {
  if (!base || !head || /^0+$/.test(base)) return null;
  const mergeBase = git(root, ['merge-base', base, head]);
  if (!mergeBase) return null;
  const output = git(root, ['diff', '--name-only', '-z', mergeBase, head], false);
  if (output === null) return null;
  return output.split('\0').filter(Boolean);
}

export interface ChangedResolution {
  error?: string;
  base: string | null;
  head: string;
  paths: string[] | null;
  fallbackAll: boolean;
}

export function resolveChangedPaths(config: VerifyConfig, root: string, options: { base?: string; head?: string } = {}): ChangedResolution {
  const head = options.head || 'HEAD';
  if (options.base) {
    const paths = gitChangedPaths(root, options.base, head);
    if (paths === null) {
      return { error: '无法解析改动范围：base=' + options.base + ' head=' + head, base: options.base, head, paths: null, fallbackAll: false };
    }
    return { base: options.base, head, paths, fallbackAll: false };
  }
  for (const candidate of config.paths.baseRefs) {
    const paths = gitChangedPaths(root, candidate, head);
    if (paths !== null) return { base: candidate, head, paths, fallbackAll: false };
  }
  return { base: null, head, paths: null, fallbackAll: true };
}

export interface ChangedPlan {
  error?: string;
  base: string | null;
  head: string;
  paths: string[] | null;
  features: string[];
  fallbackAll: boolean;
  ignored: string[];
  unmatched: string[];
}

export function planChangedRun(config: VerifyConfig, root: string, options: { base?: string; head?: string } = {}): ChangedPlan {
  const resolved = resolveChangedPaths(config, root, options);
  if (resolved.error) {
    return { error: resolved.error, base: resolved.base, head: resolved.head, paths: null, features: [], fallbackAll: false, ignored: [], unmatched: [] };
  }
  if (resolved.paths === null) {
    return { base: resolved.base, head: resolved.head, paths: null, features: Object.keys(config.features), fallbackAll: true, ignored: [], unmatched: [] };
  }
  const selected = selectFeaturesForPaths(config, resolved.paths);
  return {
    base: resolved.base,
    head: resolved.head,
    paths: resolved.paths,
    features: selected.features,
    fallbackAll: selected.fallbackAll,
    ignored: selected.ignored,
    unmatched: selected.unmatched,
  };
}
