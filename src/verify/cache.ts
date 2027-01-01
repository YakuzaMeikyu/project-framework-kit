import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { sha256 } from '../hash.js';
import { pad2, safeSlug } from '../output.js';
import { VERSION } from '../version.js';
import type { VerifyFeature } from './config.js';
import { configSha256, indexEntries, stableStringify } from './fingerprint.js';
import { normalizePath, patternToRegExp } from './paths.js';
import type { Artifact, Check, Manifest, ManifestCheck } from './runner.js';

export const ARTIFACT_CHECK_NAME = 'artifacts: 声明的证据文件存在';
export const CLEAN_CHECK_NAME = '工作区干净（运行后）';
export const CACHE_SCHEMA_VERSION = 1;

const LOCKFILE_PATTERN = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|deno\.lock|Cargo\.lock|poetry\.lock|uv\.lock|go\.sum|Gemfile\.lock|composer\.lock)$/;
const DOCTOR_CHECK_NAMES = new Set([
  'node >= 20.12',
  'git 可用',
  'git 工作树根目录',
  'verify.config.json 合法',
  'no-comment lint',
  '工作区干净（manifest 的 git_sha 绑定代码）',
]);

export interface CacheComponents {
  feature: string;
  commands: Array<{ name: string; digest: string }>;
  commands_digest: string;
  env_keys: string[];
  env_digest: string;
  platform: string;
  arch: string;
  node: string;
  pfk: string;
  config_sha256: string;
  inputs_globs: string[];
  inputs_digest: string;
  lockfiles: Array<{ path: string; sha256: string }>;
  lockfiles_digest: string;
}

export interface CacheInfo {
  mode: 'cache' | 'reuse';
  hit: boolean;
  reason?: string;
  key?: string;
  source_manifest?: string;
  source_run_id?: string;
  source_git_sha?: string;
  components?: CacheComponents;
}

export interface CacheEntry {
  schema_version: number;
  key: string;
  feature: string;
  created_at: string;
  source_manifest: string;
  source_run_id: string;
  source_git_sha: string;
  config_sha256: string;
  source_tree_sha: string;
  components: CacheComponents;
}

export interface CacheBuildResult {
  components?: CacheComponents;
  key?: string;
  error?: string;
}

function posix(value: string): string {
  return value.split(sep).join('/');
}

export function buildCacheKey(root: string, feature: string, spec: VerifyFeature): CacheBuildResult {
  const entries = indexEntries(root);
  if (entries === null) return { error: '无法读取 git 跟踪文件列表' };
  const globs = [...spec.inputs];
  const regexes = globs.map((pattern) => patternToRegExp(pattern));
  let matched: typeof entries;
  if (regexes.length > 0) {
    matched = entries.filter((entry) => regexes.some((regex) => regex.test(normalizePath(entry.path))));
    if (matched.length === 0) return { error: 'feature.inputs 未匹配任何受跟踪文件' };
  } else {
    matched = entries.filter((entry) => !normalizePath(entry.path).startsWith('.task/'));
  }
  const inputsDigest = sha256(matched.map((entry) => normalizePath(entry.path) + '\0' + entry.sha).join('\n'));
  const lockfiles = entries
    .filter((entry) => LOCKFILE_PATTERN.test(normalizePath(entry.path)))
    .map((entry) => ({ path: normalizePath(entry.path), sha256: entry.sha }));
  const lockfilesDigest = sha256(lockfiles.map((entry) => entry.path + '\0' + entry.sha256).join('\n'));
  const env = spec.env ?? {};
  const envKeys = Object.keys(env).sort();
  const envDigest = sha256(stableStringify(env));
  const commands = spec.checks.map((check) => ({
    name: check.name,
    digest: sha256(stableStringify({
      run: check.run,
      timeoutSeconds: check.timeoutSeconds ?? 300,
      needs: check.needs,
      group: check.group ?? null,
    })),
  }));
  const commandsDigest = sha256(stableStringify(commands));
  const components: CacheComponents = {
    feature,
    commands,
    commands_digest: commandsDigest,
    env_keys: envKeys,
    env_digest: envDigest,
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    pfk: VERSION,
    config_sha256: configSha256(root),
    inputs_globs: globs,
    inputs_digest: inputsDigest,
    lockfiles,
    lockfiles_digest: lockfilesDigest,
  };
  const key = sha256(stableStringify(components));
  return { components, key };
}

export function cacheEntryPath(root: string, key: string): string {
  return join(root, '.task', 'cache', 'v1', key + '.json');
}

export function loadCacheEntry(root: string, key: string): CacheEntry | null {
  const path = cacheEntryPath(root, key);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<CacheEntry>;
    if (parsed.schema_version !== CACHE_SCHEMA_VERSION || parsed.key !== key) return null;
    if (typeof parsed.feature !== 'string' || typeof parsed.source_manifest !== 'string' || typeof parsed.source_run_id !== 'string') return null;
    if (!parsed.components || typeof parsed.components !== 'object') return null;
    return parsed as CacheEntry;
  } catch {
    return null;
  }
}

export function writeCacheEntry(root: string, entry: CacheEntry): string {
  const path = cacheEntryPath(root, entry.key);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, JSON.stringify(entry, null, 2) + '\n', 'utf8');
  return posix(relative(root, path));
}

export interface SourceManifestResult {
  manifest?: Manifest;
  manifestRelative?: string;
  reason?: string;
}

function parseManifestFile(root: string, manifestRelative: string): Manifest | null {
  const full = resolve(root, manifestRelative);
  if (!existsSync(full)) return null;
  try {
    const parsed = JSON.parse(readFileSync(full, 'utf8')) as Partial<Manifest>;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.checks)) return null;
    return parsed as Manifest;
  } catch {
    return null;
  }
}

export function loadSourceManifest(root: string, manifestRelative: string): Manifest | null {
  return parseManifestFile(root, manifestRelative);
}

export function extractFeatureChecks(manifest: Manifest): ManifestCheck[] {
  let doctorCount = typeof manifest.doctor_check_count === 'number' ? manifest.doctor_check_count : 0;
  if (typeof manifest.doctor_check_count !== 'number') {
    doctorCount = 0;
    for (const check of manifest.checks) {
      if (!DOCTOR_CHECK_NAMES.has(check.name) && !check.name.startsWith('node >= ')) break;
      doctorCount++;
    }
  }
  return manifest.checks
    .slice(doctorCount)
    .filter((check) => check.name !== CLEAN_CHECK_NAME && check.name !== ARTIFACT_CHECK_NAME);
}

export function findReuseSource(root: string, feature: string, sourceTreeSha: string, configSha: string): SourceManifestResult {
  const evidenceRoot = join(root, '.task', 'evidence');
  if (!existsSync(evidenceRoot)) return { reason: '没有既有验证证据' };
  const candidates: Array<{ manifest: Manifest; manifestRelative: string }> = [];
  let entries: string[] = [];
  try {
    entries = readdirSync(evidenceRoot).sort();
  } catch {
    return { reason: '无法读取既有验证证据' };
  }
  for (const name of entries) {
    const manifestRelative = '.task/evidence/' + name + '/manifest.json';
    const manifest = parseManifestFile(root, manifestRelative);
    if (!manifest) continue;
    if (manifest.feature !== feature) continue;
    if (manifest.verdict !== 'pass') continue;
    if (manifest.cached === true) continue;
    if (manifest.worktreeClean === false) continue;
    if (manifest.source_tree_sha !== sourceTreeSha) continue;
    if (manifest.config_sha256 !== configSha) continue;
    candidates.push({ manifest, manifestRelative });
  }
  if (candidates.length === 0) return { reason: '没有源树与配置匹配的未缓存 pass manifest' };
  candidates.sort((a, b) => {
    const left = Date.parse(a.manifest.ended_at ?? '') || 0;
    const right = Date.parse(b.manifest.ended_at ?? '') || 0;
    return right - left || b.manifest.run_id.localeCompare(a.manifest.run_id);
  });
  return { manifest: candidates[0].manifest, manifestRelative: candidates[0].manifestRelative };
}

export function sourceManifestMatches(manifest: Manifest, expectations: { feature: string; configSha: string; sourceTreeSha?: string }): string | null {
  if (manifest.feature !== expectations.feature) return '来源 manifest 的 feature 不匹配';
  if (manifest.verdict !== 'pass') return '来源 manifest 不是 pass';
  if (manifest.cached === true) return '来源 manifest 本身是 cached 结果';
  if (manifest.config_sha256 !== expectations.configSha) return '来源 manifest 的配置指纹不匹配';
  if (expectations.sourceTreeSha && manifest.source_tree_sha !== expectations.sourceTreeSha) return '来源 manifest 的源树指纹不匹配';
  return null;
}

export function declaredArtifactsExist(root: string, declared: string[]): string | null {
  for (const path of declared) {
    const full = resolve(root, path);
    const rel = relative(root, full);
    if (rel === '' || rel.startsWith('..' + sep) || !existsSync(full)) return '声明的 artifact 缺失: ' + path;
    try {
      statSync(full);
    } catch {
      return '声明的 artifact 不可读: ' + path;
    }
  }
  return null;
}

export interface MaterializedChecks {
  checks?: Check[];
  artifacts?: Artifact[];
  error?: string;
}

export function materializeCachedChecks(root: string, runId: string, manifest: Manifest): MaterializedChecks {
  const featureChecks = extractFeatureChecks(manifest);
  if (featureChecks.length === 0) return { error: '来源 manifest 没有可复用的 feature check' };
  const checks: Check[] = [];
  const artifacts: Artifact[] = [];
  for (let index = 0; index < featureChecks.length; index++) {
    const check = featureChecks[index];
    if (check.status !== 'pass') return { error: '来源 check 不是 pass: ' + check.name };
    const sourceLogRelative = typeof check.log === 'string' && check.log
      ? check.log
      : '.task/evidence/' + manifest.run_id + '/checks/' + pad2(index + 1) + '-' + safeSlug(check.name) + '.log';
    const sourceLog = resolve(root, sourceLogRelative);
    if (!existsSync(sourceLog)) return { error: '来源日志缺失: ' + sourceLogRelative };
    const logRelative = '.task/evidence/' + runId + '/checks/' + pad2(index + 1) + '-' + safeSlug(check.name) + '.log';
    const logFull = join(root, logRelative);
    mkdirSync(join(logFull, '..'), { recursive: true });
    cpSync(sourceLog, logFull);
    const data = readFileSync(logFull);
    artifacts.push({ path: logRelative, sha256: sha256(data), bytes: data.length, size: data.length });
    checks.push({
      name: check.name,
      status: check.status,
      detail: typeof check.excerpt === 'string' && check.excerpt ? check.excerpt : (check.durationMs ?? 0) + 'ms',
      durationMs: check.durationMs ?? 0,
      ...(check.exitCode !== undefined ? { exitCode: check.exitCode } : {}),
      ...(Array.isArray(check.stages) && check.stages.length > 0 ? { stages: check.stages } : {}),
      log: logRelative,
      cached: true,
    });
  }
  return { checks, artifacts };
}
