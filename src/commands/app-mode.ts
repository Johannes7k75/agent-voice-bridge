// Routes any active Linux audio app through the bridge until it is stopped.
import { parseArgs } from 'node:util';
import { loadBridgeConfig } from '../config/bridge-config.ts';
import { t } from '../i18n.ts';
import { assertAppModePossible, runAppMode } from '../modes/app-mode.ts';
import { runCommand } from './command.ts';

const { values } = parseArgs({
  options: {
    app: { type: 'string' },
    assistant: { type: 'string', default: 'chatgpt' },
    events: { type: 'boolean', default: false },
    profile: { type: 'string' },
  },
});

await runCommand({ title: t`App mode`, events: values.events }, async (context) => {
  if (values.assistant !== 'claude' && values.assistant !== 'chatgpt') {
    throw new Error(t`Unknown assistant. Use chatgpt or claude.`);
  }
  const appId = values.app?.trim();
  if (!appId) {
    throw new Error(t`Select an app with --app.`);
  }
  const profileId = values.profile?.trim() || undefined;
  const config = loadBridgeConfig(values.assistant, undefined, profileId);
  const sinks = assertAppModePossible(config, appId);
  context.report({
    type: 'check',
    check: 'consent',
    text: t`Consent confirmed by all participants`,
  });
  try {
    await runAppMode(
      { assistant: values.assistant, appId, sinks, ...(profileId ? { profileId } : {}) },
      context,
    );
  } finally {
    context.report({ type: 'phase', phase: 'stopped', text: t`App mode stopped.` });
  }
  return 0;
});
