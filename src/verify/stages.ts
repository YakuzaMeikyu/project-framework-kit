import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const DETAIL_LIMIT = 500;

export interface Stage {
  name: string;
  status: 'pass' | 'fail';
  durationMs: number;
  detail: string;
}

export function truncateDetail(text: unknown, limit = DETAIL_LIMIT): string {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > limit ? value.slice(0, limit - 1) + '…' : value;
}

export function extractStages(report: unknown): Stage[] {
  if (!report || typeof report !== 'object') return [];
  const record = report as { steps?: unknown; checks?: unknown };
  if (Array.isArray(record.steps)) {
    return record.steps.map((step) => {
      const item = (step && typeof step === 'object' ? step : {}) as { name?: unknown; status?: unknown; durationMs?: unknown; detail?: unknown };
      return {
        name: String(item.name ?? ''),
        status: item.status === 'pass' ? 'pass' : 'fail',
        durationMs: Number(item.durationMs ?? 0),
        detail: truncateDetail(item.detail),
      };
    });
  }
  if (Array.isArray(record.checks)) {
    return record.checks.map((check) => {
      const item = (check && typeof check === 'object' ? check : {}) as { name?: unknown; ok?: unknown; durationMs?: unknown; detail?: unknown };
      return {
        name: String(item.name ?? ''),
        status: item.ok ? 'pass' : 'fail',
        durationMs: Number(item.durationMs ?? 0),
        detail: truncateDetail(item.detail),
      };
    });
  }
  return [];
}

export function readReportStages(
  reportPaths: string[],
  options: { root: string; sinceMs: number; claimed?: Set<string> },
): { stages: Stage[]; claimed: string[] } {
  const stages: Stage[] = [];
  const claimed: string[] = [];
  for (const rel of reportPaths) {
    if (options.claimed?.has(rel)) continue;
    const full = resolve(options.root, rel);
    try {
      const stat = statSync(full);
      if (stat.mtimeMs < options.sinceMs) continue;
      const report: unknown = JSON.parse(readFileSync(full, 'utf8'));
      stages.push(...extractStages(report));
      claimed.push(rel);
    } catch {
      continue;
    }
  }
  return { stages, claimed };
}

export function summarizeStages(stages: Stage[]): { total: number; passed: number; failed: Array<{ name: string; detail: string }> } {
  const failed = stages.filter((stage) => stage.status !== 'pass');
  return {
    total: stages.length,
    passed: stages.length - failed.length,
    failed: failed.map((stage) => ({ name: stage.name, detail: stage.detail })),
  };
}

export function stageSummaryLine(stages: Stage[]): string {
  const summary = summarizeStages(stages);
  const failedText = summary.failed.length > 0 ? '；失败阶段：' + summary.failed.map((stage) => stage.name).join('、') : '';
  return '阶段：' + summary.passed + '/' + summary.total + ' 通过' + failedText;
}

export function stageTableLines(checkName: string, stages: Stage[]): string[] {
  const lines: string[] = [];
  lines.push('### ' + checkName, '');
  lines.push('| 阶段 | 状态 | 耗时(ms) | 说明 |');
  lines.push('|---|---|---|---|');
  for (const stage of stages) {
    lines.push('| ' + stage.name.replaceAll('|', '\\|') + ' | ' + stage.status + ' | ' + stage.durationMs + ' | ' + String(stage.detail ?? '').replaceAll('|', '\\|') + ' |');
  }
  lines.push('');
  return lines;
}
