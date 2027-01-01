import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { MAX_RELEASE_BYTES, binaryFileName, binaryTargets } from './binary-targets.mjs';

const dir = resolve(process.argv[2] ?? 'dist/release');
const expected = binaryTargets.map((entry) => binaryFileName(entry.target)).sort();
const actual = existsSync(dir) ? readdirSync(dir).filter((name) => name.startsWith('pfk-')).sort() : [];
const missing = expected.filter((name) => !actual.includes(name));
const unexpected = actual.filter((name) => !expected.includes(name));
if (missing.length > 0 || unexpected.length > 0) {
  if (missing.length > 0) console.error('缺少发布资产: ' + missing.join(', '));
  if (unexpected.length > 0) console.error('意外的发布资产: ' + unexpected.join(', '));
  process.exit(1);
}
const oversized = expected.filter((name) => statSync(join(dir, name)).size > MAX_RELEASE_BYTES);
if (oversized.length > 0) {
  console.error('发布资产超过体积上限(' + MAX_RELEASE_BYTES + ' bytes): ' + oversized.join(', '));
  process.exit(1);
}
console.log('发布资产完整: ' + expected.map((name) => join(dir, name)).join(', '));
