import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { binaryFileName, binaryTargets } from './binary-targets.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const optionValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const hostTarget = (process.platform === 'win32' ? 'win' : process.platform) + '-' + process.arch;
const target = optionValue('--target') ?? hostTarget;
const supported = new Set(binaryTargets.map((entry) => entry.target));
if (!supported.has(target)) {
  console.error('不支持的目标: ' + target + '（可用: ' + [...supported].join(', ') + '）');
  process.exit(2);
}
if (target !== hostTarget) {
  console.error('只能在目标平台本机构建: 当前 ' + hostTarget + '，请求 ' + target);
  process.exit(2);
}

const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version = packageJson.version;
const packageName = packageJson.name;

function posixLauncher() {
  return [
    '#!/bin/sh',
    'set -eu',
    'PFK_VERSION="' + version + '"',
    'PFK_PACKAGE="' + packageName + '"',
    'if [ -n "${PFK_DEV_CLI:-}" ]; then',
    '  exec node "$PFK_DEV_CLI" "$@"',
    'fi',
    'script_dir=$(CDPATH= cd -P "$(dirname "$0")" && pwd)',
    'cli_local="$script_dir/../cli.js"',
    'package_local="$script_dir/../../package.json"',
    'if [ -f "$cli_local" ] && [ -f "$package_local" ] && grep -q "' + packageName + '" "$package_local"; then',
    '  exec node "$cli_local" "$@"',
    'fi',
    'if ! command -v node >/dev/null 2>&1; then',
    '  echo "pfk 启动器需要 Node.js >= 20.12，请先安装 Node.js。" >&2',
    '  exit 1',
    'fi',
    'if ! command -v npm >/dev/null 2>&1; then',
    '  echo "pfk 启动器首次运行需要 npm 安装 $PFK_PACKAGE@$PFK_VERSION，请先安装 npm。" >&2',
    '  exit 1',
    'fi',
    'cache_base="${PFK_CACHE_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/pfk}"',
    'cache_dir="$cache_base/cli/$PFK_VERSION"',
    'cli="$cache_dir/node_modules/@yakuzaryo/project-framework-kit/dist/cli.js"',
    'if [ ! -f "$cli" ]; then',
    '  mkdir -p "$cache_dir"',
    '  if ! npm install --prefix "$cache_dir" --no-audit --no-fund --silent --ignore-scripts "$PFK_PACKAGE@$PFK_VERSION" >&2; then',
    '    echo "pfk 启动器安装 $PFK_PACKAGE@$PFK_VERSION 失败。" >&2',
    '    exit 1',
    '  fi',
    'fi',
    'exec node "$cli" "$@"',
  ].join('\n') + '\n';
}

function windowsLauncher() {
  return [
    '@echo off',
    'setlocal',
    'set "PFK_VERSION=' + version + '"',
    'set "PFK_PACKAGE=' + packageName + '"',
    'if defined PFK_DEV_CLI (',
    '  node "%PFK_DEV_CLI%" %*',
    '  exit /b %ERRORLEVEL%',
    ')',
    'set "PFK_DIST=%~dp0.."',
    'if exist "%PFK_DIST%\\cli.js" if exist "%PFK_DIST%\\..\\package.json" (',
    '  findstr /C:"' + packageName + '" "%PFK_DIST%\\..\\package.json" >nul 2>nul',
    '  if not errorlevel 1 (',
    '    node "%PFK_DIST%\\cli.js" %*',
    '    exit /b %ERRORLEVEL%',
    '  )',
    ')',
    'where node >nul 2>nul',
    'if errorlevel 1 (',
    '  echo pfk launcher needs Node.js 20.12 or newer. 1>&2',
    '  exit /b 1',
    ')',
    'where npm >nul 2>nul',
    'if errorlevel 1 (',
    '  echo pfk launcher needs npm to install %PFK_PACKAGE%@%PFK_VERSION% on first run. 1>&2',
    '  exit /b 1',
    ')',
    'if not defined PFK_CACHE_DIR set "PFK_CACHE_DIR=%LOCALAPPDATA%\\pfk"',
    'set "PFK_CACHE=%PFK_CACHE_DIR%\\cli\\%PFK_VERSION%"',
    'set "PFK_CLI=%PFK_CACHE%\\node_modules\\@yakuzaryo\\project-framework-kit\\dist\\cli.js"',
    'if not exist "%PFK_CLI%" (',
    '  call npm install --prefix "%PFK_CACHE%" --no-audit --no-fund --silent --ignore-scripts "%PFK_PACKAGE%@%PFK_VERSION%" 1>&2',
    '  if errorlevel 1 (',
    '    echo pfk launcher failed to install %PFK_PACKAGE%@%PFK_VERSION%. 1>&2',
    '    exit /b 1',
    '  )',
    ')',
    'node "%PFK_CLI%" %*',
    'exit /b %ERRORLEVEL%',
  ].join('\r\n') + '\r\n';
}

execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs')], { cwd: root, stdio: 'inherit' });

const binDir = join(root, 'dist', 'bin');
mkdirSync(binDir, { recursive: true });
const output = join(binDir, binaryFileName(target));
const content = target.startsWith('win-') ? windowsLauncher() : posixLauncher();
writeFileSync(output, content);
const localName = target.startsWith('win-') ? 'pfk.cmd' : 'pfk';
const localCopy = join(binDir, localName);
writeFileSync(localCopy, content);
if (!target.startsWith('win-')) {
  chmodSync(output, 0o755);
  chmodSync(localCopy, 0o755);
}
console.log('built ' + relative(root, output).split(sep).join('/') + ' (' + Buffer.byteLength(content) + ' bytes) and ' + relative(root, localCopy).split(sep).join('/'));
