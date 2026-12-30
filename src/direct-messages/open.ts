import { projectFile } from '../shared/project-files.ts';
import type { DirectMessageConfig } from './config.ts';
import { DirectMessages } from './direct-messages.ts';
import { createDiscordCall } from './discord-api.ts';
import { ReadStateFile } from './read-state.ts';
import { transcribe } from './transcription.ts';

/** The real direct messages. All sessions share one read state, so nothing arrives twice. */
export function openDirectMessages(config: DirectMessageConfig): DirectMessages {
  return new DirectMessages({
    config,
    call: createDiscordCall(config.token),
    state: new ReadStateFile(projectFile('.dm-state.json')),
    transcribe,
  });
}
