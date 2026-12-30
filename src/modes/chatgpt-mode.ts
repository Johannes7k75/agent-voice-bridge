import type { BridgeConfig } from '../config/bridge-config.ts';
import {
  findChatGptCall,
  isChatGptRouteIntact,
  planChatGptRoute,
} from '../pipewire/chatgpt-route.ts';
import type { CallMode } from './call-mode.ts';

export const chatGptMode: CallMode = {
  assistant: 'chatgpt',
  appName: 'ChatGPT',
  findCall: findChatGptCall,
  planRoute: planChatGptRoute,
  isRouteIntact: isChatGptRouteIntact,
  checkIntervalMs: 500,
  toleratedMisses: 1,
  routeLostHint: 'Öffne OpenXLR und stelle nur ChatGPT auf Not Managed.',
};

export function assertChatGptModePossible(config: BridgeConfig): void {
  if (process.platform !== 'linux' || config.audio.backend !== 'pipewire') {
    throw new Error(
      'Dieser automatische Modus geht nur mit der ChatGPT-App unter Linux und AUDIO_BACKEND=pipewire.',
    );
  }
}
