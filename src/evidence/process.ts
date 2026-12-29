import { readdirSync, readFileSync } from 'node:fs';

export interface ProcessInfo {
  pid: number;
  args: string[];
  pgid: number | null;
}

export interface ReapTarget {
  chromePid?: number | null;
  xvfbPid?: number | null;
  profileDir?: string | null;
  displayNumber?: number | null;
}

export function isProcessAlive(pid: number | null | undefined): boolean {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function killPid(pid: number | null | undefined, signal: NodeJS.Signals): void {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 1) return;
  try {
    process.kill(pid, signal);
  } catch {
    return;
  }
}

export function killGroup(pgid: number | null | undefined, signal: NodeJS.Signals): void {
  if (typeof pgid !== 'number' || !Number.isInteger(pgid) || pgid <= 1) return;
  try {
    process.kill(-pgid, signal);
  } catch {
    return;
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readArgs(pid: number): string[] | null {
  try {
    const raw = readFileSync('/proc/' + pid + '/cmdline');
    if (raw.length === 0) return [];
    return raw.toString('utf8').split('\0').filter((item) => item.length > 0);
  } catch {
    return null;
  }
}

function readPgid(pid: number): number | null {
  try {
    const stat = readFileSync('/proc/' + pid + '/stat', 'utf8');
    const close = stat.lastIndexOf(')');
    if (close < 0) return null;
    const rest = stat.slice(close + 2).split(' ');
    const pgid = Number(rest[2]);
    return Number.isInteger(pgid) && pgid > 0 ? pgid : null;
  } catch {
    return null;
  }
}

export function listProcesses(): ProcessInfo[] {
  if (process.platform !== 'linux') return [];
  let entries: string[];
  try {
    entries = readdirSync('/proc');
  } catch {
    return [];
  }
  const result: ProcessInfo[] = [];
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    if (pid === process.pid) continue;
    const args = readArgs(pid);
    if (!args || args.length === 0) continue;
    result.push({ pid, args, pgid: readPgid(pid) });
  }
  return result;
}

function isChromeMatch(proc: ProcessInfo, target: ReapTarget): boolean {
  if (typeof target.chromePid === 'number' && proc.pgid === target.chromePid) return true;
  if (target.profileDir) {
    const marker = '--user-data-dir=' + target.profileDir;
    if (proc.args.some((arg) => arg === marker)) return true;
  }
  return false;
}

function isXvfbMatch(proc: ProcessInfo, target: ReapTarget): boolean {
  if (typeof target.xvfbPid === 'number' && proc.pgid === target.xvfbPid) return true;
  if (typeof target.displayNumber === 'number') {
    const base = proc.args[0].split('/').pop() ?? '';
    if (base === 'Xvfb' && proc.args.includes(':' + target.displayNumber)) return true;
  }
  return false;
}

export function findResidualProcesses(target: ReapTarget): ProcessInfo[] {
  return listProcesses().filter((proc) => isChromeMatch(proc, target) || isXvfbMatch(proc, target));
}

export interface ReapResult {
  remaining: ProcessInfo[];
}

export async function reapTargets(target: ReapTarget, options: { termTimeoutMs?: number; killTimeoutMs?: number } = {}): Promise<ReapResult> {
  const termTimeoutMs = options.termTimeoutMs ?? 3000;
  const killTimeoutMs = options.killTimeoutMs ?? 1500;
  if (typeof target.chromePid === 'number') {
    killGroup(target.chromePid, 'SIGTERM');
    killPid(target.chromePid, 'SIGTERM');
  }
  if (typeof target.xvfbPid === 'number') {
    killGroup(target.xvfbPid, 'SIGTERM');
    killPid(target.xvfbPid, 'SIGTERM');
  }
  for (const proc of findResidualProcesses(target)) killPid(proc.pid, 'SIGTERM');
  let deadline = Date.now() + termTimeoutMs;
  while (Date.now() < deadline) {
    if (findResidualProcesses(target).length === 0) return { remaining: [] };
    await sleep(100);
  }
  if (typeof target.chromePid === 'number') killGroup(target.chromePid, 'SIGKILL');
  if (typeof target.xvfbPid === 'number') killGroup(target.xvfbPid, 'SIGKILL');
  for (const proc of findResidualProcesses(target)) killPid(proc.pid, 'SIGKILL');
  deadline = Date.now() + killTimeoutMs;
  while (Date.now() < deadline) {
    const remaining = findResidualProcesses(target);
    if (remaining.length === 0) return { remaining: [] };
    await sleep(100);
  }
  return { remaining: findResidualProcesses(target) };
}
