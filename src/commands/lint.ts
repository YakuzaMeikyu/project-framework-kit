import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { takeFlag } from '../args.js';
import { formatFindings, lintRepository } from '../lint/no-comments.js';

function usage(): void {
  console.log([
    'pfk lint —— 扫描禁止注释规则（代码、配置、脚本，shebang 除外）',
    '',
    '用法:',
    '  pfk lint [path] [--json]',
    '',
    '默认扫描当前目录的 git 跟踪与未忽略文件（回退为遍历目录）；',
    '检查 TypeScript/JavaScript 注释、YAML 注释、Shell 注释、CSS 注释与 Dockerfile/.gitignore 的 # 行。',
  ].join('\n'));
}

export async function runLint(rawArgs: string[]): Promise<number> {
  const args = [...rawArgs];
  if (args[0] === 'help' || args[0] === '--help' || args[0] === '-h') {
    usage();
    return 0;
  }
  const json = takeFlag(args, '--json');
  if (args.length > 1) {
    console.error('✘ lint 只接受一个路径: ' + args.join(' '));
    return 2;
  }
  const root = resolve(args[0] ?? '.');
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    console.error('✘ 目录不存在: ' + root);
    return 1;
  }
  const result = lintRepository(root);
  if (json) {
    console.log(JSON.stringify({ ok: result.findings.length === 0, root: result.root, scanned: result.scanned, findings: result.findings }, null, 2));
  } else if (result.findings.length === 0) {
    console.log('no-comment lint passed: ' + result.scanned + ' files scanned');
  } else {
    console.error('no-comment lint failed: ' + result.findings.length + ' comment finding(s)');
    console.error(formatFindings(result.findings));
  }
  return result.findings.length === 0 ? 0 : 1;
}
