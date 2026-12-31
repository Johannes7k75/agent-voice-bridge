import { type VoiceConnection, VoiceConnectionStatus } from '@discordjs/voice';
import { ChannelType, Client, Events, GatewayIntentBits, type VoiceChannel } from 'discord.js';
import { AnnouncingMixer } from '../audio/announcing-mixer.ts';
import { FrameClock } from '../audio/frame-clock.ts';
import { FrameQueue } from '../audio/frame-queue.ts';
import { LevelMeter } from '../audio/level-meter.ts';
import { type ParticipantMixer, PlainMixer } from '../audio/participant-mixer.ts';
import { SILENCE } from '../audio/pcm.ts';
import { PlaybackWriter } from '../audio/playback-writer.ts';
import { createAnnouncements } from '../audio/speaker-announcements.ts';
import { SpeechFloor } from '../audio/speech-floor.ts';
import type { BridgeConfig } from '../config/bridge-config.ts';
import { speakerName } from '../config/speaker-names.ts';
import {
  type AudioDevices,
  type OpenAudioDevices,
  openAudioDevices,
} from '../devices/audio-devices.ts';
import { t } from '../i18n.ts';
import type { Report } from '../reporting/events.ts';
import { errorMessage } from '../shared/errors.ts';
import type { MuteRequest } from '../shared/mute-request.ts';
import { AssistantVoice } from './assistant-voice.ts';
import { ParticipantGuard } from './participant-guard.ts';
import { ParticipantListener } from './participant-listener.ts';
import type { BotProfile } from './profile-config.ts';
import { showAssistant } from './server-profile.ts';
import { discordVoiceLink, type VoiceLink } from './voice-link.ts';

/** Checked more often than a frame lasts, so that no frame is late. */
const CLOCK_MS = 10;
const VOICES_MS = 100;
const STATISTICS_MS = 10_000;
const CAPTURE_QUEUE_FRAMES = 8;
const ASSISTANT = t`Assistant`;

export interface VoiceBridgeOptions {
  config: BridgeConfig;
  report: Report;
  profile?: BotProfile;
  client?: Client;
  voiceLink?: VoiceLink;
  openDevices?: OpenAudioDevices;
}

/**
 * Connects one assistant with one Discord voice channel:
 *
 *   assistant's voice → capture device → AssistantVoice → Discord
 *   Discord → ParticipantListener → mixer → playback device → assistant's microphone
 *
 * If anything is not as agreed, the bridge stops for good. It never reconnects by itself.
 */
export class VoiceBridge {
  /** Resolves with the exit code once the bridge has stopped. */
  readonly stopped: Promise<number>;

  readonly #config: BridgeConfig;
  readonly #report: Report;
  readonly #profile: BotProfile | undefined;
  readonly #client: Client;
  readonly #voiceLink: VoiceLink;
  readonly #openDevices: OpenAudioDevices;

  readonly #floor: SpeechFloor;
  readonly #recorded = new FrameQueue(CAPTURE_QUEUE_FRAMES);
  readonly #levels = new LevelMeter();
  readonly #timers: ReturnType<typeof setInterval>[] = [];

  #guard: ParticipantGuard | null = null;
  #connection: VoiceConnection | null = null;
  #devices: AudioDevices | null = null;
  #mixer: ParticipantMixer | null = null;
  #listener: ParticipantListener | null = null;
  #assistantVoice: AssistantVoice | null = null;
  readonly #mutedNames = new Set<string>();
  #everybodyMuted = false;
  #framesToDiscord = 0;
  #isStopped = false;
  /** Ends the wait for Discord, which would otherwise outlive a stopped bridge. */
  readonly #joining = new AbortController();
  #resolveStopped: (exitCode: number) => void = () => {};

  constructor(options: VoiceBridgeOptions) {
    this.#config = options.config;
    this.#report = options.report;
    this.#profile = options.profile;
    this.#client =
      options.client ??
      new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
    this.#voiceLink = options.voiceLink ?? discordVoiceLink;
    this.#openDevices = options.openDevices ?? openAudioDevices;
    this.#floor = new SpeechFloor(options.config.floor);
    this.stopped = new Promise((resolve) => {
      this.#resolveStopped = resolve;
    });
  }

  async start(): Promise<void> {
    if (this.#isStopped) {
      return;
    }
    this.#report({ type: 'phase', phase: 'connecting', text: t`Connecting to Discord …` });
    this.#client.on(Events.Error, () => this.stop(t`Discord connection failed.`, 1));
    this.#client.on(Events.VoiceStateUpdate, (before, after) =>
      this.#handleMove(after.id, before.channelId, after.channelId),
    );
    this.#client.once(Events.ClientReady, (client) => {
      this.#connect(client).catch((error: unknown) => {
        this.stop(this.#withoutToken(errorMessage(error)) || t`Connection failed.`, 1);
      });
    });
    const login = this.#client.login(this.#config.token).then(
      () => {},
      () => this.stop(t`Bot login failed. Check the token and network locally.`, 1),
    );
    // Whoever stops the bridge does not wait for a slow login.
    await Promise.race([login, this.stopped]);
  }

  /**
   * Muted, the assistant hears nobody, or not this person. What it has not heard yet is thrown
   * away. Somebody who leaves and comes back stays muted. The assistant itself can be muted too.
   */
  mute({ muted, name, target }: MuteRequest): void {
    if (!this.#listener || this.#isStopped) {
      return;
    }
    if (target === 'assistant') {
      return this.#assistantVoice?.mute(muted);
    }
    if (name === undefined) {
      this.#everybodyMuted = muted;
      if (muted) {
        this.#mixer?.clear();
      }
      return this.#report({ type: 'muted', muted });
    }
    if (muted) {
      this.#mutedNames.add(name);
    } else {
      this.#mutedNames.delete(name);
    }
    for (const userId of muted ? this.#config.allowedUserIds : []) {
      if (this.#nameOf(userId) === name) {
        this.#mixer?.remove(userId);
      }
    }
  }

  stop(reason: string, exitCode = 0): void {
    if (this.#isStopped) {
      return;
    }
    this.#isStopped = true;
    this.#joining.abort();
    for (const timer of this.#timers) {
      clearInterval(timer);
    }
    this.#listener?.close();
    this.#assistantVoice?.close();
    this.#devices?.close();
    this.#recorded.clear();
    this.#mixer?.clear();
    this.#floor.clear();
    if (this.#connection?.state.status !== VoiceConnectionStatus.Destroyed) {
      this.#connection?.destroy();
    }
    void this.#client.destroy();
    if (exitCode) {
      this.#report({ type: 'message', level: 'error', text: reason });
    }
    this.#report({
      type: 'phase',
      phase: 'stopped',
      text: exitCode ? t`Bridge stopped.` : t`Bridge stopped: ${reason}`,
    });
    this.#resolveStopped(exitCode);
  }

  async #connect(client: Client<true>): Promise<void> {
    const ownId = client.user.id;
    const guard = new ParticipantGuard(this.#config, ownId);
    this.#guard = guard;
    const channel = await this.#fetchChannel(client);
    if (guard.hasStranger(channel.members.keys())) {
      throw new Error(t`Unapproved participants in the voice channel.`);
    }
    const mixer = await this.#createMixer(ownId);
    this.#mixer = mixer;
    if (this.#isStopped) {
      return;
    }

    const connection = this.#voiceLink.join(channel);
    this.#connection = connection;
    connection.on('error', () => this.stop(t`Discord voice connection failed.`, 1));
    await this.#voiceLink.waitUntilReady(connection, this.#joining.signal);
    if (this.#isStopped) {
      return;
    }
    if (guard.hasStranger(channel.members.keys())) {
      throw new Error(t`An unapproved participant joined.`);
    }
    connection.on(VoiceConnectionStatus.Disconnected, () =>
      this.stop(t`Voice connection lost; automatic reconnection is disabled.`, 1),
    );

    const devices = await this.#openVerifiedDevices();
    if (this.#isStopped) {
      return;
    }
    this.#forwardAudio(channel, connection, devices, mixer);
    this.#report({
      type: 'phase',
      phase: 'connected',
      text: t`Connected as ${client.user.username}. Only approved participants are forwarded.`,
    });
    void this.#showAssistant(channel);
  }

  /** Only cosmetic, so the call goes on if the bot must not do it. */
  async #showAssistant(channel: VoiceChannel): Promise<void> {
    try {
      await showAssistant(
        channel.guild,
        this.#config.assistant,
        this.#profile ? { profile: this.#profile } : undefined,
      );
    } catch {
      if (this.#isStopped) {
        return;
      }
      this.#report({
        type: 'message',
        level: 'warning',
        text: t`The bot could not update its name or avatar. Changing its name requires the Change Nickname permission on this server.`,
      });
    }
  }

  async #fetchChannel(client: Client<true>): Promise<VoiceChannel> {
    const channel = await client.channels.fetch(this.#config.channelId);
    if (channel?.type !== ChannelType.GuildVoice || channel.guildId !== this.#config.guildId) {
      throw new Error(t`Only the explicitly configured regular voice channel is allowed.`);
    }
    return channel;
  }

  async #createMixer(ownId: string): Promise<ParticipantMixer> {
    const { allowedUserIds, announceSpeakers, speakerNames } = this.#config;
    if (!announceSpeakers) {
      return new PlainMixer(allowedUserIds, ownId);
    }
    const announcements = await createAnnouncements(allowedUserIds, speakerNames);
    return new AnnouncingMixer(allowedUserIds, ownId, announcements, (userId) =>
      this.#report({ type: 'speaker', name: this.#nameOf(userId) }),
    );
  }

  /** No recorded audio is kept until the real audio connections are verified. */
  async #openVerifiedDevices(): Promise<AudioDevices> {
    const devices = this.#openDevices(this.#config.audio, (reason) => this.stop(reason, 1));
    this.#devices = devices;
    let verified = false;
    devices.capture.on('data', (chunk: Buffer) => {
      if (verified && !this.#isStopped) {
        this.#recorded.push(chunk);
      }
    });
    devices.capture.on('error', () => this.stop(t`Audio capture interrupted.`, 1));
    await devices.ready;
    verified = true;
    if (!this.#isStopped && this.#config.audio.backend !== 'windows') {
      this.#report({ type: 'check', check: 'routes', text: t`Audio routes verified` });
    }
    return devices;
  }

  #forwardAudio(
    channel: VoiceChannel,
    connection: VoiceConnection,
    devices: AudioDevices,
    mixer: ParticipantMixer,
  ): void {
    const listener = new ParticipantListener({
      source: connection.receiver,
      mixer,
      floor: this.#floor,
      bargeIn: {
        bargeInMs: this.#config.bargeInMs,
        bargeInThreshold: this.#config.bargeInThreshold,
      },
      presentIds: () => channel.members.keys(),
      isMuted: (userId) => this.#everybodyMuted || this.#mutedNames.has(this.#nameOf(userId)),
      onFrame: (userId, frame, passedOn) => this.#levels.record(userId, frame, passedOn),
    });
    const assistantVoice = new AssistantVoice({
      floor: this.#floor,
      threshold: this.#config.assistantThreshold,
      onFrameSent: () => this.#framesToDiscord++,
      onFailure: () => this.stop(t`Discord audio output failed.`, 1),
    });
    const playback = new PlaybackWriter(devices.playback);
    this.#listener = listener;
    this.#assistantVoice = assistantVoice;

    listener.start();
    connection.subscribe(assistantVoice.player);
    const clock = new FrameClock();
    this.#every(CLOCK_MS, () => {
      for (let due = clock.framesDue(); due > 0 && !this.#isStopped; due--) {
        const recorded = this.#recorded.shift() ?? SILENCE;
        assistantVoice.tick(recorded);
        this.#levels.record(ASSISTANT, recorded, this.#floor.isTransmitting);
        playback.write(mixer.next());
      }
    });
    this.#every(VOICES_MS, () => this.#reportVoices(channel, mixer));
    this.#every(STATISTICS_MS, () => this.#reportStatistics(listener, playback));
  }

  #handleMove(userId: string, from: string | null, to: string | null): void {
    if (!this.#connection || this.#isStopped) {
      return;
    }
    switch (this.#guard?.judge({ userId, from, to })) {
      case 'bot-moved':
        return this.stop(t`The bot left the agreed voice channel.`, 1);
      case 'stranger-joined':
        return this.stop(t`Unapproved participant in the voice channel. Audio stopped.`, 1);
      case 'participant-left':
        this.#mixer?.remove(userId);
        this.#listener?.remove(userId);
    }
  }

  #reportVoices(channel: VoiceChannel, mixer: ParticipantMixer): void {
    const participants = [...channel.members.keys()]
      .filter((userId) => mixer.accepts(userId))
      .map((userId) => {
        const name = this.#nameOf(userId);
        return { name, ...this.#levels.read(userId), muted: this.#mutedNames.has(name) };
      });
    this.#report({
      type: 'voices',
      assistant: {
        name: ASSISTANT,
        ...this.#levels.read(ASSISTANT),
        muted: this.#assistantVoice?.isMuted ?? false,
      },
      participants,
    });
    this.#levels.reset();
  }

  #reportStatistics(listener: ParticipantListener, playback: PlaybackWriter): void {
    const participants = [...listener.counters].map(([userId, counters]) => ({
      name: this.#nameOf(userId),
      ...counters,
    }));
    this.#report({
      type: 'statistics',
      framesToDiscord: this.#framesToDiscord,
      framesToAssistant: participants.reduce((sum, { forwarded }) => sum + forwarded, 0),
      droppedCapture: this.#recorded.dropped,
      skippedPlayback: playback.skipped,
      droppedWaiting: this.#floor.dropped,
      participants,
    });
    this.#framesToDiscord = 0;
    this.#recorded.dropped = 0;
    playback.skipped = 0;
    for (const counters of listener.counters.values()) {
      Object.assign(counters, { decoded: 0, forwarded: 0, errors: 0 });
    }
  }

  #every(ms: number, action: () => void): void {
    this.#timers.push(setInterval(action, ms));
  }

  #nameOf(userId: string): string {
    return speakerName(userId, this.#config.speakerNames);
  }

  #withoutToken(text: string): string {
    return text.replaceAll(this.#config.token, '[redacted]');
  }
}
