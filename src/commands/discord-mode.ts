// Accompanies one voice call of the ChatGPT desktop app and connects it with Discord.
import { parseArgs } from 'node:util';
import { loadBridgeConfig } from '../config/bridge-config.ts';
import { t } from '../i18n.ts';
import { runCallMode } from '../modes/call-mode.ts';
import { assertChatGptModePossible, createChatGptMode } from '../modes/chatgpt-mode.ts';
import { runCommand } from './command.ts';

const { values } = parseArgs({
  options: {
    events: { type: 'boolean', default: false },
    profile: { type: 'string' },
  },
});

await runCommand({ title: t('mode.chatgpt.name'), events: values.events }, async (context) => {
  const profileId = values.profile?.trim() || undefined;
  const sinks = assertChatGptModePossible(loadBridgeConfig('chatgpt', undefined, profileId));
  const { report } = context;
  report({ type: 'check', check: 'consent', text: t('bridge.consentConfirmed') });
  try {
    await runCallMode(createChatGptMode(sinks, profileId), context);
  } finally {
    report({ type: 'phase', phase: 'stopped', text: t('mode.chatgpt.stopped') });
  }
  return 0;
});
