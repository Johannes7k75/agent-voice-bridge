import { parseArgs } from 'node:util';
import { type BridgeConfig, loadBridgeConfig } from '../config/bridge-config.ts';
import type { BotProfile } from '../discord/profile-config.ts';
import { VoiceBridge } from '../discord/voice-bridge.ts';
import { t } from '../i18n.ts';
import { devicesWithoutApp } from '../pipewire/bridge-sinks.ts';
import { isMuteRequest } from '../shared/mute-request.ts';
// Connects the configured audio devices with the Discord voice channel until it is stopped.
import { textOf, withoutUndefined } from '../shared/values.ts';
import { runCommand } from './command.ts';

const { values } = parseArgs({
  options: {
    assistant: { type: 'string', default: 'chatgpt' },
    events: { type: 'boolean', default: false },
    'profile-name': { type: 'string' },
    'profile-icon': { type: 'string' },
    'profile-default': { type: 'boolean', default: false },
    profile: { type: 'string' },
    // Set by a mode that has made its own devices.
    'capture-device': { type: 'string' },
    'playback-device': { type: 'string' },
  },
});

await runCommand({ title: 'Bridge', events: values.events }, async ({ report, signal, onMute }) => {
  if (values.assistant !== 'claude' && values.assistant !== 'chatgpt') {
    throw new Error(t('command.unknownAssistant'));
  }
  const settings = loadBridgeConfig(values.assistant, undefined, values.profile?.trim());
  const captureDevice = values['capture-device'];
  const playbackDevice = values['playback-device'];
  const devices =
    captureDevice && playbackDevice
      ? { captureDevice, playbackDevice }
      : devicesWithoutApp(settings.audio);
  const config: BridgeConfig = { ...settings, audio: { ...settings.audio, ...devices } };
  const isStartedByMode = process.send !== undefined;
  if (!isStartedByMode) {
    report({ type: 'check', check: 'consent', text: t('bridge.consentConfirmed') });
  }
  const profile = chosenProfile();
  const bridge = new VoiceBridge({ config, report, ...(profile ? { profile } : {}) });
  signal.addEventListener('abort', () => bridge.stop(t('bridge.stopReason.onRequest')));
  if (signal.aborted) {
    bridge.stop(t('bridge.stopReason.onRequest'));
  }
  onMute((request) => bridge.mute(request));
  process.on('message', (message) => {
    if (isMuteRequest(message)) {
      bridge.mute(message);
    }
  });
  // Never keep running unattended if the mode that started this process is gone.
  process.on('disconnect', () => bridge.stop(t('bridge.stopReason.modeEnded')));
  await bridge.start();
  const exitCode = await bridge.stopped;
  if (isStartedByMode) {
    process.disconnect?.();
  }
  return exitCode;
});

/** The look that the starting mode has worked out for its app, if there is one. */
function chosenProfile(): BotProfile | undefined {
  if (values['profile-default']) {
    return { useDefault: true };
  }
  const name = textOf(values['profile-name']);
  return name ? withoutUndefined({ name, icon: textOf(values['profile-icon']) }) : undefined;
}
