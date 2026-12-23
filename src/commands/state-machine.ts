import { existsSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { takeFlag, takeOption } from '../args.js';
import { renderAcceptanceFile } from '../state-machine/evidence.js';
import { buildGallery } from '../state-machine/gallery.js';
import { KIND_LABELS, ValidationError, loadAcceptanceDocument } from '../state-machine/schema.js';
import { startGalleryServer } from '../state-machine/view.js';

export const DEFAULT_ACCEPTANCE_RELATIVE = join('state-machine-evidence', 'acceptance');

function usage(): void {
  console.log([
    'pfk state-machine —— 让 AI 提交状态机，自动渲染成验收证据图片',
    '',
    '用法:',
    '  pfk state-machine validate <acceptance.yaml> [--root <dir>]        校验状态机定义',
    '  pfk state-machine render <acceptance.yaml> [--root <dir>]          校验并生成 SVG、PNG、evidence.json、验收页与画廊',
    '  pfk state-machine gallery [--root <dir>]                           重建 acceptance/index.html 静态画廊',
    '  pfk state-machine view [--port 4389] [--host 127.0.0.1] [--root <dir>]  本地只读预览画廊',
    '',
    '输入定义放在 <root>/<验收id>/acceptance.yaml，--root 默认 state-machine-evidence/acceptance，',
    '也可用环境变量 PFK_ACCEPTANCE_ROOT 指定。支持 issue / feature / pr 三类验收。',
  ].join('\n'));
}

function posix(value: string): string {
  return value.split(sep).join('/');
}

function displayPath(file: string): string {
  const rel = relative(process.cwd(), file);
  return posix(rel.startsWith('..' + sep) || rel === '..' ? file : rel);
}

function fail(message: string): number {
  console.error('✘ ' + message);
  return 1;
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel !== '' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

export function defaultAcceptanceRoot(): string {
  return process.env.PFK_ACCEPTANCE_ROOT
    ? resolve(process.env.PFK_ACCEPTANCE_ROOT)
    : resolve(process.cwd(), DEFAULT_ACCEPTANCE_RELATIVE);
}

export async function runStateMachine(rawArgs: string[]): Promise<number> {
  const args = [...rawArgs];
  const [command, ...rest] = args;
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    usage();
    return 0;
  }
  const options = [...rest];
  const rootText = takeOption(options, '--root');
  const acceptanceRoot = rootText ? resolve(rootText) : defaultAcceptanceRoot();

  try {
    if (command === 'validate') {
      if (options.length !== 1) return fail('validate 需要且只接受一个 acceptance.yaml 路径');
      const resolved = resolve(options[0]);
      if (!existsSync(resolved)) return fail('文件不存在: ' + resolved);
      const { document } = loadAcceptanceDocument(resolved);
      const machines = document.machines.map((machine) => machine.id + '（' + machine.states.length + ' 状态 / ' + machine.transitions.length + ' 迁移）').join('、');
      console.log('✔ ' + KIND_LABELS[document.acceptance.kind] + ' · ' + document.acceptance.id + ' · ' + document.machines.length + ' 张状态机图: ' + machines);
      return 0;
    }

    if (command === 'render') {
      if (options.length !== 1) return fail('render 需要且只接受一个 acceptance.yaml 路径');
      const resolved = resolve(options[0]);
      if (!existsSync(resolved)) return fail('文件不存在: ' + resolved);
      if (!isInside(acceptanceRoot, resolved)) return fail('输入必须位于 ' + acceptanceRoot + ' 内，才能作为验收证据归档');
      if (!statSync(resolved).isFile()) return fail('不是文件: ' + resolved);
      const outcome = await renderAcceptanceFile(resolved, { acceptanceRoot });
      console.log('✔ ' + KIND_LABELS[outcome.record.acceptance.kind] + ' · ' + outcome.record.acceptance.id + '（' + outcome.record.machines.length + ' 张状态机图）');
      for (const machine of outcome.record.machines) {
        console.log('  ' + machine.svg.file + '  ' + machine.svg.bytes + ' bytes  sha256 ' + machine.svg.sha256.slice(0, 12) + '…');
        console.log('  ' + machine.png.file + '  ' + machine.png.bytes + ' bytes  ' + machine.png.width + '×' + machine.png.height + '  sha256 ' + machine.png.sha256.slice(0, 12) + '…');
      }
      console.log('  验收页: ' + displayPath(outcome.reportFile));
      console.log('  证据记录: ' + displayPath(outcome.evidenceFile));
      if (outcome.galleryFile) console.log('  画廊: ' + displayPath(outcome.galleryFile));
      for (const warning of outcome.galleryErrors) console.error('  ! 画廊跳过: ' + warning);
      return 0;
    }

    if (command === 'gallery') {
      if (options.length) return fail('gallery 不接受额外参数: ' + options.join(' '));
      const build = buildGallery(acceptanceRoot);
      for (const warning of build.errors) console.error('! ' + warning);
      console.log('✔ 验收证据画廊已生成: ' + displayPath(build.file) + '（' + build.recordCount + ' 份验收记录）');
      return build.errors.length ? 1 : 0;
    }

    if (command === 'view') {
      let port = 4389;
      let host = '127.0.0.1';
      const portText = takeOption(options, '--port');
      const hostText = takeOption(options, '--host');
      takeFlag(options, '--json');
      if (portText !== undefined) {
        port = Number(portText);
        if (!Number.isInteger(port) || port < 0 || port > 65535) return fail('无效端口: ' + portText);
      }
      if (hostText !== undefined) host = hostText;
      if (options.length) return fail('view 不接受额外参数: ' + options.join(' '));
      const build = buildGallery(acceptanceRoot);
      for (const warning of build.errors) console.error('! ' + warning);
      const server = await startGalleryServer(acceptanceRoot, { port, host });
      console.log('▶ 验收证据画廊: ' + server.url + '（只读，Ctrl+C 停止）');
      await new Promise<void>((resolveShutdown) => {
        process.once('SIGINT', () => { void server.close().finally(resolveShutdown); });
        process.once('SIGTERM', () => { void server.close().finally(resolveShutdown); });
      });
      return 0;
    }
  } catch (error) {
    if (error instanceof ValidationError) {
      console.error('✘ 状态机定义校验失败（' + error.issues.length + ' 项）');
      for (const issue of error.issues) console.error('  - ' + issue);
    } else {
      console.error('✘ ' + (error instanceof Error ? error.message : String(error)));
    }
    return 1;
  }

  console.error('未知子命令: state-machine ' + command);
  usage();
  return 2;
}
