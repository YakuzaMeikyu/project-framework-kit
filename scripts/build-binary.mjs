import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const optionValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const hostTarget = (process.platform === 'win32' ? 'win' : process.platform) + '-' + process.arch;
const target = optionValue('--target') ?? hostTarget;
const supported = new Set(['linux-x64', 'linux-arm64', 'darwin-x64', 'darwin-arm64', 'win-x64', 'win-arm64']);
if (!supported.has(target)) {
  console.error('不支持的目标: ' + target + '（可用: ' + [...supported].join(', ') + '）');
  process.exit(2);
}
if (target !== hostTarget) {
  console.error('只能在目标平台本机构建: 当前 ' + hostTarget + '，请求 ' + target);
  process.exit(2);
}

const posix = (value) => value.split(sep).join('/');
const walk = (dir, base) => {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === '.DS_Store') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, base));
    else if (entry.isFile()) out.push(posix(relative(base, full)));
  }
  return out;
};

const skillsRoot = join(root, '.agents', 'skills');
const skills = {};
for (const entry of readdirSync(skillsRoot, { withFileTypes: true }).filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
  const dir = join(skillsRoot, entry.name);
  const files = {};
  for (const rel of walk(dir, dir)) files[rel] = readFileSync(join(dir, rel), 'utf8');
  skills[entry.name] = files;
}

const templates = {};
for (const name of readdirSync(join(root, 'templates')).sort()) templates[name] = readFileSync(join(root, 'templates', name), 'utf8');

const seaDir = join(root, 'dist', 'seabuild');
rmSync(seaDir, { recursive: true, force: true });
mkdirSync(seaDir, { recursive: true });
const skillsFile = join(seaDir, 'skills.json');
const templatesFile = join(seaDir, 'templates.json');
writeFileSync(skillsFile, JSON.stringify(skills));
writeFileSync(templatesFile, JSON.stringify(templates));

const bundle = join(seaDir, 'cli.cjs');
await build({
  entryPoints: [join(root, 'src', 'cli.ts')],
  outfile: bundle,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  minify: true,
  legalComments: 'none',
  logLevel: 'warning',
});

const binDir = join(root, 'dist', 'bin');
mkdirSync(binDir, { recursive: true });
const extension = target.startsWith('win') ? '.exe' : '';
const output = join(binDir, 'pfk-' + target + extension);
const configPath = join(seaDir, 'sea-config.json');
const seaConfig = {
  main: bundle,
  output,
  disableExperimentalSEAWarning: true,
  assets: {
    'skills.json': skillsFile,
    'templates.json': templatesFile,
    'font-latin.ttf': join(root, 'assets', 'fonts', 'DejaVuSans.ttf'),
    'font-latin-bold.ttf': join(root, 'assets', 'fonts', 'DejaVuSans-Bold.ttf'),
    'font-mono.ttf': join(root, 'assets', 'fonts', 'DejaVuSansMono.ttf'),
    'font-cjk.ttf': join(root, 'assets', 'fonts', 'DroidSansFallbackFull.ttf'),
    'resvg.wasm': join(root, 'node_modules', '@resvg', 'resvg-wasm', 'index_bg.wasm'),
  },
};
writeFileSync(configPath, JSON.stringify(seaConfig, null, 2) + '\n');
execFileSync(process.execPath, ['--build-sea=' + configPath], { cwd: root, stdio: 'inherit' });

const localCopy = join(binDir, 'pfk' + extension);
copyFileSync(output, localCopy);
if (process.platform !== 'win32') {
  chmodSync(output, 0o755);
  chmodSync(localCopy, 0o755);
}
console.log('built ' + posix(relative(root, output)) + ' (' + statSync(output).size + ' bytes) and ' + posix(relative(root, localCopy)));
