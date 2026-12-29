import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';

export type ToolName = 'chrome' | 'xvfb' | 'xdotool';

export interface ToolOverrides {
  chrome?: string;
  xvfb?: string;
  xdotool?: string;
}

export interface ToolResolution {
  name: ToolName;
  bin: string | null;
  version: string | null;
  source: 'option' | 'env' | 'path' | 'candidate' | 'missing' | 'invalid-option' | 'invalid-env';
  expected: string | null;
}

export interface ToolSearch {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  home?: string;
  pathDirs?: string[];
  candidatePaths?: Partial<Record<ToolName, string[]>>;
}

export interface DoctorResult {
  ok: boolean;
  platform: string;
  tools: ToolResolution[];
  displayDir: string;
  displayDirWritable: boolean;
  issues: string[];
}

export const TOOL_ENV: Record<ToolName, string> = {
  chrome: 'PFK_CHROME',
  xvfb: 'PFK_XVFB',
  xdotool: 'PFK_XDOTOOL',
};

export const TOOL_NAMES: ToolName[] = ['chrome', 'xvfb', 'xdotool'];

export function isExecutableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function pathDirsFrom(search: ToolSearch): string[] {
  if (search.pathDirs) return search.pathDirs;
  const env = search.env ?? process.env;
  return (env.PATH ?? '').split(delimiter).filter((item) => item.length > 0);
}

function candidatePaths(name: ToolName, home: string): string[] {
  if (name === 'chrome') {
    return [
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/opt/google/chrome/google-chrome',
      '/snap/bin/chromium',
      join(home, '.cache', 'chrome-cft', 'chrome-linux64', 'chrome'),
      join(home, '.cache', 'chrome-for-testing', 'chrome-linux64', 'chrome'),
    ];
  }
  if (name === 'xvfb') return ['/usr/bin/Xvfb', '/usr/local/bin/Xvfb'];
  return ['/usr/bin/xdotool', '/usr/local/bin/xdotool'];
}

function candidateNames(name: ToolName): string[] {
  if (name === 'chrome') return ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome'];
  if (name === 'xvfb') return ['Xvfb'];
  return ['xdotool'];
}

function toolVersion(name: ToolName, bin: string): string | null {
  if (name === 'xvfb') return null;
  const args = name === 'chrome' ? ['--version'] : ['--version'];
  const result = spawnSync(bin, args, { encoding: 'utf8', timeout: 5000, windowsHide: true });
  const text = String(result.stdout ?? '').trim() || String(result.stderr ?? '').trim();
  if (!text) return null;
  return text.split(/\r?\n/)[0].slice(0, 160);
}

export function resolveTool(name: ToolName, overrides: ToolOverrides = {}, search: ToolSearch = {}): ToolResolution {
  const env = search.env ?? process.env;
  const platform = search.platform ?? process.platform;
  const home = search.home ?? homedir();
  const explicitOption = overrides[name];
  const explicitEnv = env[TOOL_ENV[name]];
  const base = { name, version: null, expected: null as string | null };
  if (explicitOption !== undefined) {
    const resolved = isAbsolute(explicitOption) ? explicitOption : resolve(explicitOption);
    if (isExecutableFile(resolved)) return { ...base, bin: resolved, source: 'option', version: toolVersion(name, resolved) };
    return { ...base, bin: null, source: 'invalid-option', expected: explicitOption };
  }
  if (explicitEnv !== undefined && explicitEnv.length > 0) {
    const resolved = isAbsolute(explicitEnv) ? explicitEnv : resolve(explicitEnv);
    if (isExecutableFile(resolved)) return { ...base, bin: resolved, source: 'env', version: toolVersion(name, resolved) };
    return { ...base, bin: null, source: 'invalid-env', expected: explicitEnv };
  }
  if (platform !== 'win32') {
    for (const dir of pathDirsFrom(search)) {
      for (const candidateName of candidateNames(name)) {
        const full = join(dir, candidateName);
        if (isExecutableFile(full)) return { ...base, bin: full, source: 'path', version: toolVersion(name, full) };
      }
    }
  }
  for (const candidate of search.candidatePaths?.[name] ?? candidatePaths(name, home)) {
    if (isExecutableFile(candidate)) return { ...base, bin: candidate, source: 'candidate', version: toolVersion(name, candidate) };
  }
  return { ...base, bin: null, source: 'missing' };
}

export function resolveTools(overrides: ToolOverrides = {}, search: ToolSearch = {}): Record<ToolName, ToolResolution> {
  return {
    chrome: resolveTool('chrome', overrides, search),
    xvfb: resolveTool('xvfb', overrides, search),
    xdotool: resolveTool('xdotool', overrides, search),
  };
}

export function toolMissingMessage(name: ToolName, resolution: ToolResolution): string {
  const envName = TOOL_ENV[name];
  if (resolution.source === 'invalid-option') return name + ' 指定的路径不可执行: ' + resolution.expected;
  if (resolution.source === 'invalid-env') return name + '（' + envName + '=' + resolution.expected + '）指向的路径不可执行';
  if (name === 'chrome') return '缺少 chrome/chromium（可用 PFK_CHROME 或 --chrome 指定 Chrome/Chromium 可执行文件）';
  if (name === 'xvfb') return '缺少 Xvfb（Ubuntu/Debian 可安装: sudo apt-get install -y xvfb；或用 PFK_XVFB 指定）';
  return '缺少 xdotool（Ubuntu/Debian 可安装: sudo apt-get install -y xdotool；或用 PFK_XDOTOOL 指定）';
}

export function doctorEvidence(overrides: ToolOverrides = {}, search: ToolSearch = {}): DoctorResult {
  const platform = search.platform ?? process.platform;
  const tools = resolveTools(overrides, search);
  const issues: string[] = [];
  if (platform !== 'linux') issues.push('pfk evidence 的真实窗口采集目前仅支持 Linux X11 环境（当前平台: ' + platform + '）');
  for (const name of TOOL_NAMES) {
    if (!tools[name].bin) issues.push(toolMissingMessage(name, tools[name]));
  }
  const displayDir = '/tmp/.X11-unix';
  let displayDirWritable = false;
  try {
    accessSync(displayDir, constants.W_OK);
    displayDirWritable = true;
  } catch {
    try {
      accessSync('/tmp', constants.W_OK);
      displayDirWritable = true;
    } catch {
      displayDirWritable = false;
    }
  }
  if (platform === 'linux' && !displayDirWritable) issues.push('X11 socket 目录不可写或无法创建: ' + displayDir);
  return {
    ok: issues.length === 0,
    platform,
    tools: TOOL_NAMES.map((name) => tools[name]),
    displayDir,
    displayDirWritable,
    issues,
  };
}

export interface DisplayAllocationOptions {
  start?: number;
  end?: number;
  pinned?: number | null;
  displayDir?: string;
  lockDir?: string;
}

export function pickDisplayNumber(options: DisplayAllocationOptions = {}): number {
  const displayDir = options.displayDir ?? '/tmp/.X11-unix';
  const lockDir = options.lockDir ?? '/tmp';
  if (options.pinned !== undefined && options.pinned !== null) {
    if (!Number.isInteger(options.pinned) || options.pinned < 1) throw new Error('display 必须是正整数: ' + options.pinned);
    return options.pinned;
  }
  const start = options.start ?? 90;
  const end = options.end ?? 199;
  for (let n = start; n <= end; n++) {
    if (existsSync(join(displayDir, 'X' + n))) continue;
    if (existsSync(join(lockDir, '.X' + n + '-lock'))) continue;
    return n;
  }
  throw new Error('没有可用的 X display（范围 :' + start + '-:' + end + '）');
}

export function allocatePort(host = '127.0.0.1'): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer();
    server.once('error', rejectPort);
    server.listen(0, host, () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolvePort(port));
    });
  });
}
