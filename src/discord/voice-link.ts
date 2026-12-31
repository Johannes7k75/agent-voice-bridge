import {
  entersState,
  joinVoiceChannel,
  type VoiceConnection,
  VoiceConnectionStatus,
} from '@discordjs/voice';
import type { VoiceChannel } from 'discord.js';

const READY_TIMEOUT_MS = 30_000;

/** Access to Discord's voice connection. Tests put a stand-in here. */
export interface VoiceLink {
  join(channel: VoiceChannel): VoiceConnection;
  /** Gives up as soon as the signal is aborted. */
  waitUntilReady(connection: VoiceConnection, signal: AbortSignal): Promise<void>;
}

export const discordVoiceLink: VoiceLink = {
  join: (channel) =>
    joinVoiceChannel({
      channelId: channel.id,
      guildId: channel.guildId,
      adapterCreator: channel.guild.voiceAdapterCreator,
      selfDeaf: false,
      selfMute: false,
    }),
  waitUntilReady: async (connection, signal) => {
    const giveUp = new AbortController();
    const abort = () => giveUp.abort();
    const timer = setTimeout(abort, READY_TIMEOUT_MS);
    signal.addEventListener('abort', abort);
    if (signal.aborted) {
      abort();
    }
    try {
      await entersState(connection, VoiceConnectionStatus.Ready, giveUp.signal);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  },
};
