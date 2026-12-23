export function takeOption(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index >= 0) {
    const value = args[index + 1];
    args.splice(index, 2);
    if (value === undefined) throw new Error('缺少参数值: ' + name);
    return value;
  }
  const prefixed = args.find((arg) => arg.startsWith(name + '='));
  if (prefixed) {
    args.splice(args.indexOf(prefixed), 1);
    return prefixed.slice(name.length + 1);
  }
  return undefined;
}

export function takeRepeated(args: string[], name: string): string[] {
  const values: string[] = [];
  for (;;) {
    const value = takeOption(args, name);
    if (value === undefined) break;
    values.push(value);
  }
  return values;
}

export function takeFlag(args: string[], name: string): boolean {
  const index = args.indexOf(name);
  if (index < 0) return false;
  args.splice(index, 1);
  return true;
}
