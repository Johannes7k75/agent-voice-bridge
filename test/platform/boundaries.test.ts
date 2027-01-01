import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { PROJECT_ROOT, projectFile } from '../../src/shared/project-files.ts';

function scan(pattern: string): string[] {
  return [...new Bun.Glob(pattern).scanSync({ cwd: PROJECT_ROOT })].map((path) =>
    path.replaceAll('\\', '/'),
  );
}

function importsOf(source: string): string[] {
  return [
    ...source.matchAll(
      /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    ),
  ].map((match) => match[1] ?? '');
}

test('only src/platform/index.ts inspects process.platform', () => {
  const offenders = scan('src/**/*.ts').filter((path) => {
    if (path === 'src/platform/index.ts') {
      return false;
    }
    const content = readFileSync(projectFile(path), 'utf8');
    return /\bprocess\.platform\b/.test(content);
  });
  expect(offenders).toEqual([]);
});

test('generic TypeScript code never imports platform/linux or platform/windows directly', () => {
  const offenders: string[] = [];
  for (const path of scan('src/**/*.ts')) {
    if (
      path === 'src/platform/index.ts' ||
      path.startsWith('src/platform/linux/') ||
      path.startsWith('src/platform/windows/')
    ) {
      continue;
    }
    const absDir = dirname(projectFile(path));
    for (const spec of importsOf(readFileSync(projectFile(path), 'utf8'))) {
      if (!spec.startsWith('.')) {
        continue;
      }
      const target = relative(PROJECT_ROOT, resolve(absDir, spec)).replaceAll('\\', '/');
      if (target.startsWith('src/platform/linux/') || target.startsWith('src/platform/windows/')) {
        offenders.push(`${path} -> ${target}`);
      }
    }
  }
  expect(offenders).toEqual([]);
});

test('Linux and Windows TypeScript platform modules never cross-import', () => {
  const offenders: string[] = [];
  for (const path of scan('src/platform/**/*.ts')) {
    const isLinux = path.startsWith('src/platform/linux/');
    const isWindows = path.startsWith('src/platform/windows/');
    if (!isLinux && !isWindows) {
      continue;
    }
    const forbidden = isLinux ? 'src/platform/windows/' : 'src/platform/linux/';
    const absDir = dirname(projectFile(path));
    for (const spec of importsOf(readFileSync(projectFile(path), 'utf8'))) {
      if (!spec.startsWith('.')) {
        continue;
      }
      const target = relative(PROJECT_ROOT, resolve(absDir, spec)).replaceAll('\\', '/');
      if (target.startsWith(forbidden)) {
        offenders.push(`${path} -> ${target}`);
      }
    }
  }
  expect(offenders).toEqual([]);
});

test('generic Rust production code has no OS cfg checks outside app/src/platform', () => {
  const offenders: string[] = [];
  for (const path of scan('app/src/**/*.rs')) {
    if (path.startsWith('app/src/platform/') || path === 'app/src/window/tests.rs') {
      continue;
    }
    const content = readFileSync(projectFile(path), 'utf8');
    const [production = ''] = content.split(/#\[cfg\(test\)\]/);
    const lines = production.split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('#![cfg_attr(')) {
        continue;
      }
      if (
        /\bcfg!\(\s*(?:target_os|windows|unix)\b/.test(trimmed) ||
        /#\[cfg\([^)]*\b(?:target_os|windows|unix)\b/.test(trimmed)
      ) {
        offenders.push(`${path}:${index + 1}: ${trimmed}`);
      }
    }
  }
  expect(offenders).toEqual([]);
});
