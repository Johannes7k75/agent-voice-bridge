// Linux only: on other systems, it only explains that this is not possible.
import type { CommandContext } from '../../../commands/command.ts';
import { loadBridgeConfig } from '../../../config/bridge-config.ts';
import { t } from '../../../i18n.ts';
import type { FollowAppOptions } from '../../types.ts';
import { assertAppModePossible, runAppMode } from './app-mode.ts';

export type FollowOptions = FollowAppOptions;

/** Connects an app with Discord using the configured profile and app settings. */
export async function followApp(options: FollowOptions, context: CommandContext): Promise<void> {
  const config = loadBridgeConfig(undefined, options.profileId);
  const sinks = assertAppModePossible(config, options.appId);
  const { report } = context;
  report({ type: 'check', check: 'consent', text: t('bridge.consentConfirmed') });
  try {
    await runAppMode({ ...options, sinks }, context);
  } finally {
    report({ type: 'phase', phase: 'stopped', text: t('mode.app.stopped') });
  }
}
