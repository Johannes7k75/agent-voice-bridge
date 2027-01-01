import { EventEmitter, once } from 'node:events';
import { PassThrough, Readable, Writable } from 'node:stream';
import type { AudioPlayer, VoiceConnection } from '@discordjs/voice';
import { ChannelType, type Client } from 'discord.js';
import prism from 'prism-media';
import type { SpeechSource } from '../../src/discord/participant-listener.ts';
import type { VoiceLink } from '../../src/discord/voice-link.ts';
import type { AudioDevices, FailureHandler } from '../../src/platform/types.ts';

/** Encodes one frame as Opus, like the packets that arrive from Discord. */
export async function toOpus(frame: Buffer): Promise<Buffer> {
  const encoder = new prism.opus.Encoder({ rate: 48_000, channels: 2, frameSize: 960 });
  const packet = once(encoder, 'data') as Promise<[Buffer]>;
  encoder.write(frame);
  return (await packet)[0];
}

/** Stand-in for Discord's voice receiver. */
export class FakeReceiver {
  readonly speaking = new EventEmitter();
  readonly streams = new Map<string, Readable>();
  subscriptions = 0;

  subscribe(userId: string): Readable {
    this.subscriptions++;
    const stream = new Readable({ objectMode: true, read() {} });
    this.streams.set(userId, stream);
    return stream;
  }

  asSource(): SpeechSource {
    return this as unknown as SpeechSource;
  }
}

export class FakeConnection extends EventEmitter {
  readonly receiver = new FakeReceiver();
  readonly state = { status: 'ready' };
  player: AudioPlayer | null = null;

  subscribe(player: AudioPlayer): void {
    this.player = player;
  }

  destroy(): void {
    this.state.status = 'destroyed';
  }
}

/** Stand-in for a bot that is in one server with one voice channel. */
export class FakeClient extends EventEmitter {
  readonly user = { id: 'bot', username: 'Testbot' };
  /** The bot as a member of the server. */
  readonly member = { nickname: null as string | null, avatar: null as string | null };
  mayEditItself = true;
  readonly members = {
    me: this.member,
    editMe: async ({ nick, avatar }: { nick?: string | null; avatar?: string | null }) => {
      if (!this.mayEditItself) {
        throw new Error('Missing Permissions');
      }
      if (nick !== undefined) {
        this.member.nickname = nick;
      }
      if (avatar !== undefined) {
        this.member.avatar = avatar;
      }
    },
  };
  readonly channel = {
    id: 'channel',
    guildId: 'guild',
    guild: { members: this.members },
    type: ChannelType.GuildVoice as ChannelType,
    members: new Map<string, unknown>(),
  };
  readonly channels = { fetch: async () => this.channel };
  isDestroyed = false;
  loginError: Error | null = null;
  loginNeverEnds = false;

  async login(): Promise<void> {
    if (this.loginError) {
      throw this.loginError;
    }
    if (this.loginNeverEnds) {
      return new Promise(() => {});
    }
    this.emit('clientReady', this);
  }

  async destroy(): Promise<void> {
    this.isDestroyed = true;
  }

  /** Somebody joins, leaves or changes the channel. */
  move(userId: string, to: string | null): void {
    const from = this.channel.members.has(userId) ? this.channel.id : null;
    if (to === this.channel.id) {
      this.channel.members.set(userId, {});
    } else {
      this.channel.members.delete(userId);
    }
    this.emit('voiceStateUpdate', { channelId: from }, { id: userId, channelId: to });
  }

  asClient(): Client {
    return this as unknown as Client;
  }
}

export class FakeVoiceLink implements VoiceLink {
  readonly connection = new FakeConnection();
  readonly ready = Promise.withResolvers<void>();
  joins = 0;
  joining: AbortSignal | null = null;

  join(): VoiceConnection {
    this.joins++;
    return this.connection as unknown as VoiceConnection;
  }

  waitUntilReady(_: VoiceConnection, signal: AbortSignal): Promise<void> {
    this.joining = signal;
    return this.ready.promise;
  }
}

/** Stand-in for the audio programs. Keeps everything that would be played. */
export class FakeDevices implements AudioDevices {
  readonly capture = new PassThrough();
  readonly played: Buffer[] = [];
  readonly playback = new Writable({
    write: (chunk: Buffer, _, done) => {
      this.played.push(chunk);
      done();
    },
  });
  readonly verified = Promise.withResolvers<void>();
  readonly ready = this.verified.promise;
  verifiesRoutes = true;
  isOpen = false;
  isClosed = false;
  fail: FailureHandler = () => {};

  open = (config: { backend?: string }, onFailure: FailureHandler): AudioDevices => {
    this.verifiesRoutes = config.backend !== 'windows';
    this.isOpen = true;
    this.fail = onFailure;
    return this;
  };

  close(): void {
    this.isClosed = true;
  }

  hasPlayedSound(): boolean {
    return this.played.some((frame) => frame.some((byte) => byte !== 0));
  }
}
