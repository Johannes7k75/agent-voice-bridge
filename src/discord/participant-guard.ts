import type { BridgeConfig } from '../config/bridge-config.ts';

/** A change of one user's voice channel, as Discord reports it. */
export interface ChannelMove {
  userId: string;
  from: string | null;
  to: string | null;
}

export type MoveVerdict = 'bot-moved' | 'stranger-joined' | 'participant-left' | 'irrelevant';

/**
 * Decides who may be in the voice channel. The bridge stops as soon as anybody else is there,
 * unless the settings say that such people are only ignored.
 */
export class ParticipantGuard {
  readonly #channelId: string;
  readonly #allowedIds: ReadonlySet<string>;
  readonly #ignoresStrangers: boolean;
  readonly #ownId: string;

  constructor(
    config: Pick<BridgeConfig, 'channelId' | 'allowedUserIds' | 'ignoresStrangers'>,
    ownId: string,
  ) {
    this.#channelId = config.channelId;
    this.#allowedIds = config.allowedUserIds;
    this.#ignoresStrangers = config.ignoresStrangers;
    this.#ownId = ownId;
  }

  hasStranger(userIds: Iterable<string>): boolean {
    return [...userIds].some((userId) => this.#isStranger(userId));
  }

  judge({ userId, from, to }: ChannelMove): MoveVerdict {
    const isHere = to === this.#channelId;
    if (userId === this.#ownId) {
      return isHere ? 'irrelevant' : 'bot-moved';
    }
    if (isHere) {
      return this.#isStranger(userId) ? 'stranger-joined' : 'irrelevant';
    }
    return from === this.#channelId ? 'participant-left' : 'irrelevant';
  }

  #isStranger(userId: string): boolean {
    if (this.#ignoresStrangers) {
      return false;
    }
    return userId !== this.#ownId && !this.#allowedIds.has(userId);
  }
}
