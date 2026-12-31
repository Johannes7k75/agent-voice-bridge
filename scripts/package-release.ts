import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PROJECT_ROOT, projectFile } from '../src/shared/project-files.ts';
import metadata from '../package.json';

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
  'app/Cargo.toml',
  'app/Cargo.lock',
  'package.json',
  'bun.lock',
  'bunfig.toml',
  'tsconfig.json',
  'requirements.txt',
  '.gitignore',
  '.github',
  '.env.example',
  '.env.claude.example',
  'README.md',
  'README.de.md',
  'CONTRIBUTING.md',
  'CHANGELOG.md',
];
if (existsSync(projectFile('LICENSE'))) files.push('LICENSE');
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
        !/(?:^|[/\\])(?:__pycache__|\.env(?:\.claude)?|\.dm-state\.json.*|node_modules|target)(?:[/\\]|$)|\.(?:pyc|log)$/.test(
          source,
        ),
    });
  }
  mkdirSync(output, { recursive: true });
  execFileSync('tar', ['-czf', archive, '-C', temporary, name], { cwd: PROJECT_ROOT });
  const checksum = createHash('sha256').update(readFileSync(archive)).digest('hex');
  writeFileSync(`${archive}.sha256`, `${checksum}  ${name}.tar.gz\n`);
  console.log(archive);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
