export const binaryTargets = [
  { os: 'ubuntu-latest', target: 'linux-x64' },
  { os: 'ubuntu-24.04-arm', target: 'linux-arm64' },
  { os: 'macos-15-intel', target: 'darwin-x64' },
  { os: 'macos-15', target: 'darwin-arm64' },
  { os: 'windows-latest', target: 'win-x64' },
  { os: 'windows-11-arm', target: 'win-arm64' },
];

export const RELEASE_BASELINE_BYTES = {
  'linux-x64': 172558048,
  'win-x64': 120248136,
};

export const MAX_RELEASE_BYTES = Math.floor(Math.min(...Object.values(RELEASE_BASELINE_BYTES)) / 100);

export function binaryFileName(target) {
  return 'pfk-' + target + (target.startsWith('win-') ? '.cmd' : '');
}
