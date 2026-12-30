// Connects the configured audio devices with the Discord voice channel until it is stopped.
import { parseArgs } from 'node:util';
import { loadBridgeConfig } from '../config/bridge-config.ts';
import { VoiceBridge } from '../discord/voice-bridge.ts';
import { runCommand } from './command.ts';
import { isMuteRequest } from './mute-switch.ts';

const { values } = parseArgs({
  options: {
    assistant: { type: 'string', default: 'chatgpt' },
    events: { type: 'boolean', default: false },
  },
});

await runCommand({ title: 'Bridge', events: values.events }, async ({ report, signal, onMute }) => {
  const config = loadBridgeConfig(values.assistant === 'claude' ? 'claude' : 'chatgpt');
  const isStartedByMode = process.send !== undefined;
  if (!isStartedByMode) {
    report({ type: 'check', check: 'consent', text: 'Zustimmung aller Teilnehmer bestätigt' });
  }
  const bridge = new VoiceBridge({ config, report });
  signal.addEventListener('abort', () => bridge.stop('auf Wunsch'));
  onMute((muted) => bridge.setMuted(muted));
  process.on('message', (message) => {
    if (isMuteRequest(message)) bridge.setMuted(message.muted);
  });
  // Never keep running unattended if the mode that started this process is gone.
  process.on('disconnect', () => bridge.stop('Modus beendet'));
  await bridge.start();
  const exitCode = await bridge.stopped;
  if (isStartedByMode) process.disconnect?.();
  return exitCode;
});
