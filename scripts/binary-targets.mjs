export const binaryTargets = [
  { os: 'ubuntu-latest', target: 'linux-x64' },
  { os: 'ubuntu-24.04-arm', target: 'linux-arm64' },
  { os: 'macos-15-intel', target: 'darwin-x64' },
  { os: 'macos-15', target: 'darwin-arm64' },
  { os: 'windows-latest', target: 'win-x64' },
  { os: 'windows-11-arm', target: 'win-arm64' },
];

export function binaryFileName(target) {
  return 'pfk-' + target + (target.startsWith('win-') ? '.exe' : '');
}
