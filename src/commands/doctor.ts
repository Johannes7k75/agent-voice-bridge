import { parseArgs } from 'node:util';
import { generateDependencyReport } from '@discordjs/voice';
import { loadBridgeConfig, pythonProgram, type BridgeConfig } from '../config/bridge-config.ts';
import { readSettings } from '../config/settings-file.ts';
import { t } from '../i18n.ts';
import { createPlatform } from '../platform/index.ts';
import { errorMessage } from '../shared/errors.ts';

const platform = createPlatform();

const { values } = parseArgs({
  options: {
    app: { type: 'string' },
    profile: { type: 'string' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (values.help) {
  console.log(t('doctor.usage'));
} else {
  await diagnose(values.profile?.trim() || undefined, values.app?.trim() || undefined);
}

async function diagnose(profileId?: string, appId?: string): Promise<void> {
  printHeading(t('common.settings'));
  let config: BridgeConfig | undefined;
  try {
    config = loadBridgeConfig(undefined, profileId, platform);
    printResult(true, t('doctor.settingsComplete'));
  } catch (error) {
    printResult(false, errorMessage(error));
  }

  const backend = config?.audio.backend ?? platform.audio.defaultFallbackBackend;
  printHeading(t('doctor.programs'));
  for (const program of platform.diagnostics.requiredPrograms(backend)) {
    printResult(Bun.which(program) !== null, program);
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
  const devicesOk = await platform.diagnostics.diagnoseAudioDevices({
    ...(config ? { config } : {}),
    ...(profileId ? { profileId } : {}),
    readFallbackPython: () => {
      try {
        return pythonProgram(readSettings(undefined, profileId, platform), platform);
      } catch {
        return pythonProgram({}, platform);
      }
    },
    printResult,
  });
  if (!devicesOk) {
    process.exitCode = 1;
  }
  if (platform.appRouting.supported && appId) {
    await describeApp(appId);
  }
}

/** Shows what the selected app is playing and recording. */
async function describeApp(appId: string): Promise<void> {
  printHeading(appId);
  try {
    console.log((await platform.appRouting.describeAppAudio(appId)).join('\n'));
  } catch (error) {
    printResult(false, errorMessage(error));
  }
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
