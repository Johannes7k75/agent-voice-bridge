// Linux only: on other systems, the modes only explain that they are not possible.
import type { CommandContext } from '../commands/command.ts';
import { ASSISTANT_APPS } from '../config/app-mappings.ts';
import { loadBridgeConfig } from '../config/bridge-config.ts';
import type { Assistant } from '../config/settings-file.ts';
import { t } from '../i18n.ts';
import { assertAppModePossible, runAppMode } from './app-mode.ts';
import { runCallMode } from './call-mode.ts';
import { assertChatGptModePossible, createChatGptMode } from './chatgpt-mode.ts';
import { assertClaudeModePossible, createClaudeMode } from './claude-mode.ts';

export interface FollowOptions {
  appId: string;
  /** Whose settings count for an app that is no assistant itself. */
  assistant: Assistant;
  profileId?: string;
}

const TEXTS: Record<Assistant, { title: string; stopped: string }> = {
  claude: { title: t('mode.claude.name'), stopped: t('mode.claude.stopped') },
  chatgpt: { title: t('mode.chatgpt.name'), stopped: t('mode.chatgpt.stopped') },
};

/** The assistant behind an app, by the ID of the app or its short name such as `claude`. */
export function assistantOfApp(appId: string): Assistant | undefined {
  return (['claude', 'chatgpt'] as const).find(
    (assistant) => appId === assistant || appId === ASSISTANT_APPS[assistant].id,
  );
}

export function modeTitle(appId: string): string {
  const assistant = assistantOfApp(appId);
  return assistant ? TEXTS[assistant].title : t('mode.app.name');
}

/**
 * Connects an app with Discord. Claude and ChatGPT get the stricter rules for a voice call: only
 * one unambiguous call is connected, and the bot leaves when it ends.
 */
export async function followApp(options: FollowOptions, context: CommandContext): Promise<void> {
  const assistant = assistantOfApp(options.appId);
  if (assistant) {
    return followCall(assistant, options.profileId, context);
  }
  const config = loadBridgeConfig(options.assistant, undefined, options.profileId);
  const sinks = assertAppModePossible(config, options.appId);
  return untilStopped(context, t('mode.app.stopped'), () =>
    runAppMode({ ...options, sinks }, context),
  );
}

async function followCall(
  assistant: Assistant,
  profileId: string | undefined,
  context: CommandContext,
): Promise<void> {
  const config = loadBridgeConfig(assistant, undefined, profileId);
  const mode =
    assistant === 'claude'
      ? createClaudeMode(assertClaudeModePossible(config), profileId)
      : createChatGptMode(assertChatGptModePossible(config), profileId);
  return untilStopped(context, TEXTS[assistant].stopped, () => runCallMode(mode, context));
}

async function untilStopped(
  { report }: CommandContext,
  stoppedText: string,
  run: () => Promise<void>,
): Promise<void> {
  report({ type: 'check', check: 'consent', text: t('bridge.consentConfirmed') });
  try {
    await run();
  } finally {
    report({ type: 'phase', phase: 'stopped', text: stoppedText });
  }
}
