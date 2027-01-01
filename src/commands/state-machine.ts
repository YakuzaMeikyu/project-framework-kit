import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { takeFlag, takeOption } from '../args.js';
import { renderAcceptanceFile, type RenderOutcome } from '../state-machine/evidence.js';
import { buildGallery } from '../state-machine/gallery.js';
import { sha256 } from '../state-machine/record.js';
import { ACCEPTANCE_KINDS, KIND_LABELS, SLUG_PATTERN, ValidationError, loadAcceptanceDocument, type AcceptanceKind } from '../state-machine/schema.js';
import { startGalleryServer } from '../state-machine/view.js';

export const DEFAULT_ACCEPTANCE_RELATIVE = join('state-machine-evidence', 'acceptance');

function usage(): void {
  console.log([
    'pfk state-machine —— 让 AI 提交状态机，自动渲染成验收证据图片',
    '',
    '用法:',
    '  pfk state-machine validate <acceptance.yaml> [--root <dir>]        校验状态机定义',
    '  pfk state-machine render <acceptance.yaml> [--root <dir>] [--json]  校验并生成 SVG、PNG、evidence.json、验收页与画廊；--json 只在 stdout 输出紧凑摘要',
    '  pfk state-machine template <feature|issue|pr> [--id <id>]          打印可校验的起始 acceptance.yaml 模板',
    '  pfk state-machine gallery [--root <dir>]                           重建 acceptance/index.html 静态画廊',
    '  pfk state-machine view [--port 4389] [--host 127.0.0.1] [--root <dir>]  本地只读预览画廊',
    '',
    '输入定义放在 <root>/<验收id>/acceptance.yaml，--root 默认 state-machine-evidence/acceptance，',
    '也可用环境变量 PFK_ACCEPTANCE_ROOT 指定。支持 issue / feature / pr 三类验收。',
  ].join('\n'));
}

function buildTemplate(kind: AcceptanceKind, id: string): string {
  return [
    'schema_version: 1',
    'acceptance:',
    '  kind: ' + kind,
    '  id: ' + JSON.stringify(id),
    '  title: ' + JSON.stringify(KIND_LABELS[kind]),
    'machines:',
    '  - id: main-flow',
    '    title: "主流程"',
    '    initial: draft',
    '    states:',
    '      - id: draft',
    '        label: "草稿"',
    '        tone: neutral',
    '      - id: done',
    '        label: "完成"',
    '        tone: success',
    '    transitions:',
    '      - from: draft',
    '        to: done',
    '        event: "完成"',
    '    notes:',
    '      - "按实现替换状态、迁移与说明。"',
  ].join('\n');
}

interface DigestArtifact {
  machine: string;
  format: 'svg' | 'png';
  path: string;
  bytes: number;
  sha256: string;
  width: number;
  height: number;
}

interface RenderDigest {
  acceptance: { kind: AcceptanceKind; id: string; title: string };
  machines: Array<{ id: string; title: string; states: number; transitions: number; initial: string; terminal: string[] }>;
  artifacts: DigestArtifact[];
  evidence: { path: string; sha256: string };
  source: { sha256: string };
  totalBytes: number;
}

function buildRenderDigest(outcome: RenderOutcome): RenderDigest {
  const artifacts: DigestArtifact[] = outcome.record.machines.flatMap((machine) => [
    { machine: machine.id, format: 'svg', path: displayPath(join(outcome.outDir, machine.svg.file)), bytes: machine.svg.bytes, sha256: machine.svg.sha256, width: machine.svg.width, height: machine.svg.height },
    { machine: machine.id, format: 'png', path: displayPath(join(outcome.outDir, machine.png.file)), bytes: machine.png.bytes, sha256: machine.png.sha256, width: machine.png.width, height: machine.png.height },
  ]);
  const evidenceBytes = readFileSync(outcome.evidenceFile);
  return {
    acceptance: { kind: outcome.record.acceptance.kind, id: outcome.record.acceptance.id, title: outcome.record.acceptance.title },
    machines: outcome.record.machines.map((machine) => ({ id: machine.id, title: machine.title, states: machine.state_count, transitions: machine.transition_count, initial: machine.initial, terminal: machine.terminal_states })),
    artifacts,
    evidence: { path: displayPath(outcome.evidenceFile), sha256: sha256(evidenceBytes) },
    source: { sha256: outcome.record.source.sha256 },
    totalBytes: artifacts.reduce((sum, artifact) => sum + artifact.bytes, 0),
  };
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
    if (command === 'template') {
      const idText = takeOption(options, '--id');
      if (options.length !== 1) return fail('template 需要且只接受一个模板名: ' + ACCEPTANCE_KINDS.join(' / '));
      const template = options[0];
      if (!ACCEPTANCE_KINDS.includes(template as AcceptanceKind)) {
        console.error('✘ 未知模板: ' + template + '（可选: ' + ACCEPTANCE_KINDS.join(' / ') + '）');
        return 2;
      }
      const kind = template as AcceptanceKind;
      const id = idText ?? kind + '-demo';
      if (!SLUG_PATTERN.test(id)) {
        console.error('✘ 无效的验收 id: ' + id + '（只能使用小写字母、数字和连字符，且以字母或数字开头）');
        return 1;
      }
      console.log(buildTemplate(kind, id));
      return 0;
    }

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
      const json = takeFlag(options, '--json');
      if (options.length !== 1) return fail('render 需要且只接受一个 acceptance.yaml 路径');
      const resolved = resolve(options[0]);
      if (!existsSync(resolved)) return fail('文件不存在: ' + resolved);
      if (!isInside(acceptanceRoot, resolved)) return fail('输入必须位于 ' + acceptanceRoot + ' 内，才能作为验收证据归档');
      if (!statSync(resolved).isFile()) return fail('不是文件: ' + resolved);
      const outcome = await renderAcceptanceFile(resolved, { acceptanceRoot });
      if (json) {
        console.log(JSON.stringify(buildRenderDigest(outcome)));
        for (const warning of outcome.galleryErrors) console.error('  ! 画廊跳过: ' + warning);
        return 0;
      }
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
