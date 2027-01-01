import { COMMAND, PRODUCT, VERSION } from './version.js';
import { runContext } from './commands/context.js';
import { runEvidence } from './commands/evidence.js';
import { runInit } from './commands/init.js';
import { runLint } from './commands/lint.js';
import { runSkills } from './commands/skills.js';
import { runStateMachine } from './commands/state-machine.js';
import { runVerify } from './commands/verify.js';

function usage(): void {
  console.log([
    COMMAND + ' —— ' + PRODUCT + ' 开发框架 CLI',
    '',
    '用法:',
    '  ' + COMMAND + ' init [path] [--force] [--skill <name>]...          生成内置 skills、AGENTS.md 与 verify.config.json',
    '  ' + COMMAND + ' skills <list|print|install> ...              查看或生成内置 skills',
    '  ' + COMMAND + ' verify <doctor|run|latest> ...               运行验证并写证据 manifest',
    '  ' + COMMAND + ' lint [path] [--json]                         检查禁止注释规则',
    '  ' + COMMAND + ' state-machine <validate|render|gallery|view> 状态机图示渲染与验收证据',
    '  ' + COMMAND + ' evidence <doctor|start|shot|act|record|gif|metrics|capture|stop|template|port> 真实窗口 UI 证据采集',
    '  ' + COMMAND + ' context [--type code|ui|docs|all] [--json] 按工单类型输出最小必读上下文',
    '  ' + COMMAND + ' version [--json]                             输出版本',
    '  ' + COMMAND + ' help | --help | -h                           显示帮助',
    '',
    '单个命令的帮助: ' + COMMAND + ' <command> --help（如 ' + COMMAND + ' verify --help）',
  ].join('\n'));
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const [command, ...rest] = args;
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    usage();
    return 0;
  }
  if (command === '--version' || command === '-V' || command === 'version') {
    if (command === 'version' && takeJson(rest)) {
      console.log(JSON.stringify({ name: COMMAND, product: PRODUCT, version: VERSION }, null, 2));
      return 0;
    }
    console.log(COMMAND + ' ' + VERSION);
    return 0;
  }
  if (command === 'init') return runInit(rest);
  if (command === 'skills') return runSkills(rest);
  if (command === 'verify') return runVerify(rest);
  if (command === 'lint') return runLint(rest);
  if (command === 'state-machine') return runStateMachine(rest);
  if (command === 'evidence') return runEvidence(rest);
  if (command === 'context') return runContext(rest);
  console.error('未知命令: ' + command);
  usage();
  return 2;
}

function takeJson(args: string[]): boolean {
  const index = args.indexOf('--json');
  if (index < 0 || args.length !== 1) return false;
  args.splice(index, 1);
  return true;
}

main().then((code) => {
  process.exitCode = code;
}).catch((error: unknown) => {
  console.error('✘ ' + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
