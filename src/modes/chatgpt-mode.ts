import { t } from '../i18n.ts';
import type { BridgeConfig } from '../config/bridge-config.ts';
import {
  explainMissingChatGptCall,
  findChatGptCall,
  isChatGptRouteIntact,
  planChatGptRoute,
} from '../pipewire/chatgpt-route.ts';
import {
  type AppSinkPair,
  appSinks,
  areNamedAfterApp,
  sinkDefinitions,
  sinksFor,
} from '../pipewire/bridge-sinks.ts';
import { VirtualSinks } from '../pipewire/virtual-sinks.ts';
import type { CallMode } from './call-mode.ts';

export function createChatGptMode(sinks: AppSinkPair, profileId?: string): CallMode {
  return {
    assistant: 'chatgpt',
    ...(profileId ? { profileId } : {}),
    appName: 'ChatGPT',
    findCall: findChatGptCall,
    explainMissingCall: explainMissingChatGptCall,
    planRoute: (graph, call) => planChatGptRoute(graph, call, sinks),
    isRouteIntact: (graph, call, plan) => isChatGptRouteIntact(graph, call, plan, sinks),
    sinks,
    devices: new VirtualSinks(sinkDefinitions(sinks), { reuseExisting: true }),
    checkIntervalMs: 500,
    toleratedMisses: 1,
    routeLostHint: t`Open OpenXLR and set only ChatGPT to Not Managed.`,
  };
}

/** Returns the devices for the call. Fixed ones from the settings are only for other apps. */
export function assertChatGptModePossible(config: BridgeConfig): AppSinkPair {
  if (process.platform !== 'linux' || config.audio.backend !== 'pipewire') {
    throw new Error(
      t`ChatGPT mode requires the ChatGPT app on Linux and PipeWire as the sound system.`,
    );
  }
  return areNamedAfterApp(config.audio) ? sinksFor(config.audio, 'chatgpt') : appSinks('chatgpt');
}
