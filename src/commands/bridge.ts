// Connects an app or the configured audio devices with the Discord voice channel until it is stopped.
import { parseArgs } from 'node:util';
import { type BridgeConfig, loadBridgeConfig } from '../config/bridge-config.ts';
import type { Assistant } from '../config/settings-file.ts';
import type { BotProfile } from '../discord/profile-config.ts';
import { VoiceBridge } from '../discord/voice-bridge.ts';
import { t } from '../i18n.ts';
import { followApp, modeTitle } from '../modes/follow-app.ts';
import { listActiveApps } from '../pipewire/app-route.ts';
import { readAudioGraph } from '../pipewire/audio-graph.ts';
import { devicesWithoutApp } from '../pipewire/bridge-sinks.ts';
import { isMuteRequest } from '../shared/mute-request.ts';
import { textOf, withoutUndefined } from '../shared/values.ts';
import { type CommandContext, runCommand } from './command.ts';

const { values } = parseArgs({
  options: {
    app: { type: 'string' },
    list: { type: 'boolean', default: false },
    json: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
    assistant: { type: 'string', default: 'chatgpt' },
    events: { type: 'boolean', default: false },
    profile: { type: 'string' },
    // Set by a mode that has made its own devices.
    'profile-name': { type: 'string' },
    'profile-icon': { type: 'string' },
    'profile-default': { type: 'boolean', default: false },
    'capture-device': { type: 'string' },
    'playback-device': { type: 'string' },
  },
});

if (values.help) {
  console.log(t('bridge.usage'));
} else if (values.list) {
  await listApps();
} else {
  const appId = values.app?.trim();
  const title = appId === undefined ? 'Bridge' : modeTitle(appId);
  await runCommand({ title, events: values.events }, (context) => connect(appId, context));
}

async function connect(appId: string | undefined, context: CommandContext): Promise<number> {
  const { assistant } = values;
  if (assistant !== 'claude' && assistant !== 'chatgpt') {
    throw new Error(t('command.unknownAssistant'));
  }
  const profileId = textOf(values.profile);
  if (appId === undefined) {
    return connectDevices(assistant, profileId, context);
  }
  if (!appId) {
    throw new Error(t('mode.app.appMissing'));
  }
  await followApp({ appId, assistant, ...(profileId ? { profileId } : {}) }, context);
  return 0;
}

async function connectDevices(
  assistant: Assistant,
  profileId: string | undefined,
  { report, signal, onMute }: CommandContext,
): Promise<number> {
  const settings = loadBridgeConfig(assistant, undefined, profileId);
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
}

/** The look that the starting mode has worked out for its app, if there is one. */
function chosenProfile(): BotProfile | undefined {
  if (values['profile-default']) {
    return { useDefault: true };
  }
  const name = textOf(values['profile-name']);
  return name ? withoutUndefined({ name, icon: textOf(values['profile-icon']) }) : undefined;
}

/** Shows the running apps whose sound can be connected. Linux only: none on other systems. */
async function listApps(): Promise<void> {
  const apps = process.platform === 'linux' ? listActiveApps(await readAudioGraph(2000)) : [];
  if (values.json) {
    return console.log(JSON.stringify(apps));
  }
  for (const { name, id, hasOutput, hasInput, running } of apps) {
    const directions = [hasOutput ? 'out' : '', hasInput ? 'in' : ''].filter(Boolean).join('+');
    console.log([name, id, directions || '-', running ? 'running' : 'idle'].join('\t'));
  }
}
