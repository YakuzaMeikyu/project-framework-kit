import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { binaryFileName, binaryTargets } from './binary-targets.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const index = args.indexOf('--target');
const target = index >= 0 ? args[index + 1] : undefined;
if (!binaryTargets.some((entry) => entry.target === target)) {
  console.error('不支持的目标: ' + target + '（可用: ' + binaryTargets.map((entry) => entry.target).join(', ') + '）');
  process.exit(2);
}
const bin = join(root, 'dist', 'bin', binaryFileName(target));
const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin);
for (const commandArgs of [['--version'], ['skills', 'list']]) {
  const result = spawnSync(bin, commandArgs, { stdio: 'inherit', shell });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log('smoke test passed: ' + binaryFileName(target));
