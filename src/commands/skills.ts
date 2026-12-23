import { resolve } from 'node:path';
import { takeFlag, takeOption, takeRepeated } from '../args.js';
import { loadBuiltinSkills } from '../assets.js';
import { builtinSkill, installBuiltinSkills } from '../skills/builtin.js';

function usage(): void {
  console.log([
    'pfk skills —— 查看与生成内置 skills',
    '',
    '用法:',
    '  pfk skills list [--json]                     列出内置 skills',
    '  pfk skills print <name>                      输出某个内置 skill 的 SKILL.md',
    '  pfk skills install [path] [--skill <name>]... [--force] [--json]',
    '                                               把内置 skills 生成到目标项目的 .agents/skills/',
    '',
    '内置 skills 保存在本框架仓库的 .agents/skills/，也是 `pfk init` 生成到项目的唯一来源。',
  ].join('\n'));
}

export async function runSkills(rawArgs: string[]): Promise<number> {
  const args = [...rawArgs];
  const [command, ...rest] = args;
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    usage();
    return 0;
  }
  const options = [...rest];
  try {
    if (command === 'list') {
      const json = takeFlag(options, '--json');
      if (options.length) {
        console.error('✘ skills list 不接受额外参数: ' + options.join(' '));
        return 2;
      }
      const skills = loadBuiltinSkills();
      if (json) {
        console.log(JSON.stringify(skills.map((skill) => ({ name: skill.name, description: skill.description, files: skill.files.map((file) => file.path) })), null, 2));
        return 0;
      }
      for (const skill of skills) console.log(skill.name + '\t' + skill.description);
      return 0;
    }

    if (command === 'print') {
      if (options.length !== 1) {
        console.error('✘ skills print 需要且只接受一个 skill 名称');
        return 2;
      }
      const skill = builtinSkill(options[0]);
      if (!skill) {
        console.error('✘ 未知内置 skill: ' + options[0] + '（可用: ' + loadBuiltinSkills().map((item) => item.name).join(', ') + '）');
        return 1;
      }
      const head = skill.files.find((file) => file.path === 'SKILL.md');
      if (!head) {
        console.error('✘ 内置 skill 缺少 SKILL.md: ' + skill.name);
        return 1;
      }
      process.stdout.write(head.content);
      return 0;
    }

    if (command === 'install') {
      const json = takeFlag(options, '--json');
      const force = takeFlag(options, '--force');
      const names = takeRepeated(options, '--skill');
      if (options.length > 1) {
        console.error('✘ skills install 只接受一个目标路径: ' + options.join(' '));
        return 2;
      }
      const target = resolve(options[0] ?? '.');
      const outcome = installBuiltinSkills(target, { names, force });
      if (json) {
        console.log(JSON.stringify(outcome, null, 2));
      } else {
        console.log('✔ 内置 skills 生成到 ' + outcome.target);
        if (outcome.written.length) console.log('  写入: ' + outcome.written.length + ' 个文件');
        if (outcome.unchanged.length) console.log('  未变化: ' + outcome.unchanged.length + ' 个文件');
        if (outcome.conflicts.length) {
          console.error('  ! 已存在且内容不同（加 --force 覆盖）:');
          for (const file of outcome.conflicts) console.error('    - ' + file);
        }
        if (outcome.unknown.length) console.error('  ! 未知内置 skill: ' + outcome.unknown.join(', '));
      }
      return outcome.conflicts.length || outcome.unknown.length ? 1 : 0;
    }
  } catch (error) {
    console.error('✘ ' + (error instanceof Error ? error.message : String(error)));
    return 1;
  }

  console.error('未知子命令: skills ' + command);
  usage();
  return 2;
}
