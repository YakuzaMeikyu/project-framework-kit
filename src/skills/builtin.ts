import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { loadBuiltinSkills, type BuiltinSkill } from '../assets.js';

export interface InstallSkillsOptions {
  names?: string[];
  force?: boolean;
}

export interface InstallSkillsOutcome {
  target: string;
  written: string[];
  unchanged: string[];
  conflicts: string[];
  unknown: string[];
}

function posix(value: string): string {
  return value.split(sep).join('/');
}

export function builtinSkill(name: string): BuiltinSkill | undefined {
  return loadBuiltinSkills().find((skill) => skill.name === name);
}

export function installBuiltinSkills(root: string, options: InstallSkillsOptions = {}): InstallSkillsOutcome {
  const skills = loadBuiltinSkills();
  const byName = new Map(skills.map((skill) => [skill.name, skill]));
  const names = options.names && options.names.length ? options.names : skills.map((skill) => skill.name);
  const target = join(root, '.agents', 'skills');
  const outcome: InstallSkillsOutcome = { target, written: [], unchanged: [], conflicts: [], unknown: [] };
  for (const name of names) {
    const skill = byName.get(name);
    if (!skill) {
      outcome.unknown.push(name);
      continue;
    }
    for (const file of skill.files) {
      const destination = join(target, name, file.path);
      const display = posix(relative(root, destination));
      if (existsSync(destination)) {
        if (readFileSync(destination, 'utf8') === file.content) {
          outcome.unchanged.push(display);
          continue;
        }
        if (!options.force) {
          outcome.conflicts.push(display);
          continue;
        }
      }
      mkdirSync(join(destination, '..'), { recursive: true });
      writeFileSync(destination, file.content, 'utf8');
      outcome.written.push(display);
    }
  }
  return outcome;
}
