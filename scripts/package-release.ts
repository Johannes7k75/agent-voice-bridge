import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import metadata from '../package.json';
import { projectFile } from '../src/shared/project-files.ts';

const name = `${metadata.name}-${metadata.version}-source`;
const files = [
  'src',
  'locales',
  'skills',
  'scripts',
  'test',
  'docs',
  'app/src',
  'app/examples',
  'app/assets',
  'app/build.rs',
  'app/Cargo.toml',
  'app/Cargo.lock',
  'package.json',
  'bun.lock',
  'bunfig.toml',
  'tsconfig.json',
  'requirements.txt',
  '.gitattributes',
  '.gitignore',
  '.oxfmtrc.json',
  '.oxlintrc.json',
  '.github',
  'config.example.toml',
  'README.md',
  'README.de.md',
  'CONTRIBUTING.md',
  'CHANGELOG.md',
  'LICENSE',
];
const temporary = mkdtempSync(join(tmpdir(), 'dot-voice-release-'));
const staging = join(temporary, name);
const output = projectFile('dist');
const archive = join(output, `${name}.tar.gz`);
try {
  for (const file of files) {
    const destination = join(staging, file);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(projectFile(file), destination, {
      recursive: true,
      dereference: false,
      filter: (source) =>
        !/(?:^|[/\\])(?:__pycache__|\.env[^/\\]*|\.dm-state\.json.*|node_modules|target)(?:[/\\]|$)|\.(?:pyc|log)$/.test(
          source,
        ),
    });
  }
  mkdirSync(output, { recursive: true });
  // GNU tar, as in Git Bash, takes `C:` in the name of an archive for another computer.
  execFileSync('tar', ['-czf', basename(archive), '-C', temporary, name], { cwd: output });
  const checksum = createHash('sha256').update(readFileSync(archive)).digest('hex');
  writeFileSync(`${archive}.sha256`, `${checksum}  ${name}.tar.gz\n`);
  console.log(archive);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
