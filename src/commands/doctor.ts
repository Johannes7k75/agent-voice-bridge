import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { generateDependencyReport } from '@discordjs/voice';
import { loadBridgeConfig, pythonProgram, type BridgeConfig } from '../config/bridge-config.ts';
import { readSettings, type Assistant } from '../config/settings-file.ts';
import { deviceWarnings, WINDOWS_HELPER } from '../devices/windows-devices.ts';
import { t } from '../i18n.ts';
import { describeClaudeAudio } from '../modes/claude-mode.ts';
import { readAudioGraph } from '../pipewire/audio-graph.ts';
import { errorMessage } from '../shared/errors.ts';

const { values } = parseArgs({
  options: {
    assistant: { type: 'string', default: 'chatgpt' },
    profile: { type: 'string' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (values.help) {
  console.log(t('doctor.usage'));
} else if (values.assistant !== 'chatgpt' && values.assistant !== 'claude') {
  console.error(t('command.unknownAssistant'));
  process.exitCode = 1;
} else {
  await diagnose(values.assistant, values.profile?.trim() || undefined);
}

async function diagnose(assistant: Assistant, profileId?: string): Promise<void> {
  printHeading(t('common.settings'));
  let config: BridgeConfig | undefined;
  try {
    config = loadBridgeConfig(assistant, undefined, profileId);
    printResult(true, t('doctor.settingsComplete'));
  } catch (error) {
    printResult(false, errorMessage(error));
  }

  const backend = config?.audio.backend ?? (process.platform === 'win32' ? 'windows' : 'pulse');
  printHeading(t('doctor.programs'));
  if (backend !== 'windows') {
    const required =
      backend === 'pipewire'
        ? ['pw-cat', 'pw-dump', 'pw-link', 'pactl']
        : ['parec', 'pacat', 'pactl'];
    for (const program of required) {
      printResult(Bun.which(program) !== null, program);
    }
  }
  for (const program of ['espeak-ng', 'ffmpeg', 'handy']) {
    const required = config?.announceSpeakers === true && program !== 'handy';
    printResult(
      Bun.which(program) !== null,
      required ? program : `${program} (${t('doctor.optional')})`,
      required,
    );
  }

  printHeading(t('doctor.voiceLibraries'));
  console.log(generateDependencyReport());
  printHeading(t('doctor.audioDevices'));
  if (backend === 'windows') {
    let python = config?.audio.python;
    try {
      python ??= pythonProgram(readSettings(assistant, undefined, profileId));
    } catch {
      python ??= pythonProgram({});
    }
    if (!runVisibly(python, [WINDOWS_HELPER, 'list'])) {
      process.exitCode = 1;
    }
    const chosen = config && [config.audio.captureDevice, config.audio.playbackDevice];
    for (const text of await deviceWarnings(python, chosen)) {
      printResult(false, text, chosen !== undefined);
    }
    console.log(t('doctor.checkRoutesManually'));
  } else {
    for (const kind of ['sources', 'sinks']) {
      console.log(`\n${kind === 'sources' ? t('doctor.capture') : t('doctor.playback')}:`);
      if (!runVisibly('pactl', ['list', 'short', kind])) {
        process.exitCode = 1;
      }
    }
  }
  if (assistant === 'claude' && process.platform === 'linux') {
    await describeClaudeCall();
  }
}

/**
 * Shows what Claude Desktop is playing and recording, without touching or reading any audio.
 * Linux only.
 */
async function describeClaudeCall(): Promise<void> {
  printHeading(t('doctor.claudeCall'));
  try {
    console.log(describeClaudeAudio(await readAudioGraph()).join('\n'));
  } catch (error) {
    printResult(false, errorMessage(error));
  }
}

function runVisibly(program: string, args: string[]): boolean {
  const { error, status } = spawnSync(program, args, { stdio: 'inherit', timeout: 5000 });
  if (error) {
    console.error(`${program}: ${error.message}`);
  }
  return !error && status === 0;
}

function printHeading(text: string): void {
  console.log(`\n${text}\n${'─'.repeat(text.length)}`);
}

function printResult(ok: boolean, text: string, required = true): void {
  const failure = required ? '✗' : '·';
  console.log(`  ${ok ? '✓' : failure} ${text}`);
  if (!ok && required) {
    process.exitCode = 1;
  }
}
