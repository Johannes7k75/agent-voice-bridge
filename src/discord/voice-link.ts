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
  waitUntilReady(connection: VoiceConnection): Promise<void>;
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
  waitUntilReady: async (connection) => {
    await entersState(connection, VoiceConnectionStatus.Ready, READY_TIMEOUT_MS);
  },
};
