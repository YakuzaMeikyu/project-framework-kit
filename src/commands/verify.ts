import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { takeFlag, takeOption } from '../args.js';
import { runDoctor, runFeature } from '../verify/runner.js';

function usage(): void {
  console.log([
    'pfk verify —— 按 verify.config.json 运行项目验证并写证据 manifest',
    '',
    '用法:',
    '  pfk verify doctor [--json] [--root <dir>]                     检查环境、配置、no-comment lint 与工作区是否干净',
    '  pfk verify run --feature <name> [--note <text>] [--verbose] [--json] [--root <dir>]',
    '                                                                 doctor → 依次运行 feature checks → 写 manifest 与证据',
    '                                                                 --verbose 实时透传检查输出；完整日志始终写入 checks/*.log',
    '  pfk verify latest [--json] [--root <dir>]                      查看最近一次运行的 manifest 与 verdict',
    '',
    '配置入口是仓库根目录的 verify.config.json；每次 run 写出：',
    '  .task/evidence/<run-id>/manifest.json   退出码 0=pass，1=fail，2=inconclusive',
    '  .task/verify/latest.json                最近一次运行摘要',
    '  .task/decisions.tsv                     每次运行追加一行决策日志',
  ].join('\n'));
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
      const rootText = takeOption(options, '--root');
      if (options.length) {
        console.error('✘ verify doctor 不接受额外参数: ' + options.join(' '));
        return 2;
      }
      const root = rootText ? resolve(rootText) : process.cwd();
      const outcome = await runDoctor(root);
      if (json) {
        console.log(JSON.stringify({ root: outcome.root, git_sha: outcome.gitSha, checks: outcome.checks }, null, 2));
      } else {
        for (const check of outcome.checks) console.log((check.status === 'pass' ? 'PASS ' : 'FAIL ') + check.name + ' — ' + check.detail);
      }
      return outcome.checks.some((check) => check.status === 'fail') ? 2 : 0;
    }

    if (command === 'run') {
      const json = takeFlag(options, '--json');
      const verbose = takeFlag(options, '--verbose');
      const feature = takeOption(options, '--feature');
      const note = takeOption(options, '--note');
      const rootText = takeOption(options, '--root');
      if (options.length) {
        console.error('✘ verify run 不接受额外参数: ' + options.join(' '));
        return 2;
      }
      const root = rootText ? resolve(rootText) : process.cwd();
      const outcome = await runFeature({ root, feature, note, json, verbose });
      for (const error of outcome.errors) console.error('✘ ' + error);
      return outcome.exitCode;
    }

    if (command === 'latest') {
      const json = takeFlag(options, '--json');
      const rootText = takeOption(options, '--root');
      if (options.length) {
        console.error('✘ verify latest 不接受额外参数: ' + options.join(' '));
        return 2;
      }
      const root = rootText ? resolve(rootText) : process.cwd();
      const latestFile = join(root, '.task', 'verify', 'latest.json');
      if (!existsSync(latestFile)) {
        console.error('✘ 还没有验证记录: ' + latestFile);
        return 1;
      }
      const latest = JSON.parse(readFileSync(latestFile, 'utf8')) as { run_id?: string; feature?: string; git_sha?: string; manifest?: string; verdict?: string; exit_code?: number };
      const manifestPath = latest.manifest ? join(root, latest.manifest) : '';
      const manifest = manifestPath && existsSync(manifestPath) ? (JSON.parse(readFileSync(manifestPath, 'utf8')) as { finish_condition?: string; checks?: Array<{ name: string; status: string; detail: string }> }) : null;
      if (json) {
        console.log(JSON.stringify({ ...latest, manifest_path: latest.manifest, finish_condition: manifest?.finish_condition, checks: manifest?.checks }, null, 2));
      } else {
        console.log('run_id: ' + latest.run_id);
        console.log('feature: ' + latest.feature);
        console.log('git_sha: ' + latest.git_sha);
        console.log('verdict: ' + latest.verdict + ' (exit ' + latest.exit_code + ')');
        console.log('manifest: ' + latest.manifest);
        if (manifest?.finish_condition) console.log('finish_condition: ' + manifest.finish_condition);
        if (manifest?.checks) {
          for (const check of manifest.checks) console.log((check.status === 'pass' ? '  PASS ' : '  FAIL ') + check.name + ' — ' + check.detail);
        }
      }
      return latest.verdict === 'pass' ? 0 : 1;
    }
  } catch (error) {
    console.error('✘ ' + (error instanceof Error ? error.message : String(error)));
    return 1;
  }

  console.error('未知子命令: verify ' + command);
  usage();
  return 2;
}
