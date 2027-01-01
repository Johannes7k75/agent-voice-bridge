import { afterEach, beforeEach, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { FRAME_BYTES } from '../../../src/audio/pcm.ts';
import { WINDOWS_HELPER } from '../../../src/platform/windows/audio/windows-devices.ts';
import { projectFile } from '../../../src/shared/project-files.ts';

// On Windows, `python3` is often only a link to the Microsoft Store.
const python = ['python', 'python3', 'py'].find(
  (program) => Bun.which(program) && spawnSync(program, ['-c', '']).status === 0,
);
const testWithPython = test.skipIf(!python);

let directory = '';
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'windows-helper-test-'));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

function run(
  args: string[],
  { language = 'en', module = 'fake-sounddevice', input = Buffer.alloc(0) } = {},
) {
  const playedFile = join(directory, 'played');
  const { PYTHONUTF8: _, PYTHONIOENCODING: __, ...environment } = process.env;
  const result = spawnSync(python!, [WINDOWS_HELPER, ...args], {
    input,
    env: {
      ...environment,
      AGENT_VOICE_BRIDGE_LANGUAGE: language,
      PYTHONPATH: projectFile(`test/support/${module}`),
      PYTHONDONTWRITEBYTECODE: '1',
      PLAYED_FILE: playedFile,
    },
  });
  return {
    code: result.status,
    output: result.stdout,
    errors: result.stderr.toString().trim().split(/\r?\n/),
    played: () => readFileSync(playedFile),
  };
}

testWithPython('names and messages are UTF-8, whatever the code page of Windows is', () => {
  expect(run(['list']).output.toString()).toContain('Gerät 日本');
  const { code, errors } = run(['capture', '2'], { language: 'de' });
  expect(code).toBe(1);
  expect(errors).toEqual(['Audiofehler: Das ausgewählte Gerät bietet keine zwei Kanäle.']);
});

testWithPython('only devices that work are listed, with their own numbers', () => {
  const lines = run(['list']).output.toString().trimEnd().split(/\r?\n/);
  const numbers = lines.map((line) => Number.parseInt(line, 10));
  expect(numbers).toEqual([0, 1]);
});

testWithPython('DirectSound is refused, as it would flood the bridge with silence', () => {
  for (const mode of ['capture', 'playback']) {
    const { code, output, errors } = run([mode, '3']);
    expect(code).toBe(1);
    expect(output).toHaveLength(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Only WASAPI and MME');
  }
});

testWithPython('capture passes on unchanged PCM and ends with a readable problem', () => {
  const { code, output, errors } = run(['capture', '1']);
  const frames = [1, 2, 3].map((value) => Buffer.alloc(FRAME_BYTES, value));
  expect(output.equals(Buffer.concat(frames))).toBeTrue();
  expect(code).toBe(1);
  expect(errors.at(-1)).toBe('Audio error: unplugged');
});

testWithPython('playback plays whole frames and ends with its input', () => {
  const frames = Buffer.concat([Buffer.alloc(FRAME_BYTES, 1), Buffer.alloc(FRAME_BYTES, 2)]);
  const input = Buffer.concat([frames, Buffer.alloc(10, 3)]);
  const { code, played } = run(['playback', '1'], { input });
  expect(code).toBe(0);
  expect(played().equals(frames)).toBeTrue();
});

testWithPython('only WASAPI is asked to convert the rate of the device', () => {
  const optionsOf = (device: string): unknown =>
    JSON.parse(run(['playback', device]).errors[0] ?? '');
  const common = { samplerate: 48_000, channels: 2, dtype: 'int16', blocksize: 960 };
  expect(optionsOf('1')).toEqual({ ...common, device: 1, converts: true });
  expect(optionsOf('0')).toEqual({ ...common, device: 0, converts: false });
});

testWithPython('a missing audio library is explained instead of a traceback', () => {
  const { code, errors } = run(['list'], { module: 'broken-sounddevice' });
  expect(code).toBe(1);
  expect(errors).toHaveLength(1);
  expect(errors[0]).toContain('could not be loaded');
  expect(errors[0]).toContain('PortAudio library not found');
});

testWithPython.each([[], ['abc'], ['-1']])('refuses %p as a device', (...device) => {
  const { code, errors } = run(['capture', '--', ...device]);
  expect(code).toBe(1);
  expect(errors[0]).toContain('numeric audio-device ID');
});

testWithPython('a closed Voicemeeter is reported, but nothing about other devices', () => {
  const check = (tasks: string, ...devices: string[]) => {
    const script = `
import subprocess, sys, types
subprocess.run = lambda *_, **__: types.SimpleNamespace(stdout=${tasks})
import audio_windows
sys.argv = ['audio_windows.py', 'check', *${JSON.stringify(devices)}]
audio_windows.main()`;
    const { stdout, stderr } = spawnSync(python!, ['-c', script], {
      env: {
        ...process.env,
        AGENT_VOICE_BRIDGE_LANGUAGE: 'en',
        PYTHONPATH: [projectFile('scripts'), projectFile('test/support/fake-sounddevice')].join(
          delimiter,
        ),
        PYTHONDONTWRITEBYTECODE: '1',
      },
    });
    return (stdout.toString() + stderr.toString()).trim();
  };
  const closed = `b'"explorer.exe","1"'`;
  expect(check(closed, '0', '1')).toContain('Voicemeeter is not running');
  expect(check(closed)).toContain('Voicemeeter is not running');
  expect(check(closed, '0')).toBe('');
  expect(check(`b'"explorer.exe","1"\\r\\n"voicemeeterpro_x64.exe","2"'`, '1')).toBe('');
});
