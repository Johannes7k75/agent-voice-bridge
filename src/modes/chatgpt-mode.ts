import type { BridgeConfig } from '../config/bridge-config.ts';
import {
  CHATGPT_MICROPHONE_SINK,
  CHATGPT_OUTPUT_SINK,
  explainMissingChatGptCall,
  findChatGptCall,
  isChatGptRouteIntact,
  planChatGptRoute,
} from '../pipewire/chatgpt-route.ts';
import { VirtualSinks } from '../pipewire/virtual-sinks.ts';
import type { CallMode } from './call-mode.ts';

export const chatGptMode: CallMode = {
  assistant: 'chatgpt',
  appName: 'ChatGPT',
  findCall: findChatGptCall,
  explainMissingCall: explainMissingChatGptCall,
  planRoute: planChatGptRoute,
  isRouteIntact: isChatGptRouteIntact,
  // `scripts/linux-audio.sh setup` may have created them already.
  devices: new VirtualSinks(
    [
      { name: CHATGPT_OUTPUT_SINK, label: 'Dot_Output' },
      { name: CHATGPT_MICROPHONE_SINK, label: 'Dot_Microphone' },
    ],
    { reuseExisting: true },
  ),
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
