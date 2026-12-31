import { isSpeakerName } from '../config/speaker-names.ts';
import { DiscordError, type DiscordCall } from '../direct-messages/discord-api.ts';
import { t } from '../i18n.ts';

const CATEGORY = 4;
const VOICE_KINDS: Record<number, 'voice' | 'stage' | undefined> = { 2: 'voice', 13: 'stage' };
const ADMINISTRATOR = 1n << 3n;
const VIEW_CHANNEL = 1n << 10n;
const CONNECT = 1n << 20n;
const SPEAK = 1n << 21n;
const ICON_TIMEOUT_MS = 3000;
const DISCORD_ID = /^\d{17,20}$/;
const MAX_FOUND = 25;
const MAX_LISTED = 1000;
/** A long list does not load a picture for everybody. */
const MAX_PICTURES = 100;

export interface DirectoryChannel {
  id: string;
  name: string;
  /** The bridge only supports regular voice channels. */
  kind: 'voice' | 'stage';
  /** Heading above the channel in Discord, or empty. */
  category: string;
  /** Whether the bot may connect and speak there. */
  canJoin: boolean;
}

export interface DirectoryServer {
  id: string;
  name: string;
  /** Bytes of a small PNG picture. */
  icon: number[] | null;
  /** The voice channels the bot can see, in the order Discord shows them. */
  channels: DirectoryChannel[];
}

export interface DirectoryMember {
  id: string;
  /** As shown on this server. */
  name: string;
  username: string;
  bot: boolean;
  /** Short enough to be spoken, or empty. Only a proposal: the user decides about the name. */
  suggestedName: string;
  onServer: boolean;
  /** Bytes of a small PNG picture. */
  icon: number[] | null;
}

export interface FoundMembers {
  members: DirectoryMember[];
  /** False if Discord does not let this bot list everybody. Searching works anyway. */
  mayList: boolean;
}

export type DirectoryRequest =
  | { request: 'servers'; token: string }
  | { request: 'members'; token: string; serverId: string; query: string }
  | { request: 'users'; token: string; ids: string[] };

interface ApiChannel {
  id: string;
  name: string;
  type: number;
  position: number;
  parent_id?: string | null;
  permission_overwrites?: { id: string; allow: string; deny: string }[];
}

interface ApiGuild {
  id: string;
  name: string;
  icon?: string | null;
  /** Of the bot on the whole server. Single channels can differ. */
  permissions: string;
}

/** Takes the path of a picture on Discord's file server, without its ending. */
export type LoadIcon = (path: string) => Promise<number[] | null>;

interface ApiUser {
  id: string;
  username: string;
  global_name?: string | null;
  bot?: boolean;
  avatar?: string | null;
}

interface ApiMember {
  nick?: string | null;
  /** Only if it differs on this server. */
  avatar?: string | null;
  user: ApiUser;
}

/** All servers the bot is on. */
export async function listServers(
  call: DiscordCall,
  loadIcon: LoadIcon = downloadIcon,
): Promise<DirectoryServer[]> {
  const guilds = await call<ApiGuild[]>('GET', '/users/@me/guilds');
  const icons = Promise.all(
    guilds.map(({ id, icon }) => (icon ? loadIcon(`icons/${id}/${icon}`) : Promise.resolve(null))),
  );
  const { id: botId } = await call<{ id: string }>('GET', '/users/@me');
  const servers: Omit<DirectoryServer, 'icon'>[] = [];
  // One after the other: Discord limits how fast a bot may ask.
  for (const { id, name, permissions } of guilds) {
    const channels = await call<ApiChannel[]>('GET', `/guilds/${id}/channels`);
    const { roles } = await call<{ roles: string[] }>('GET', `/guilds/${id}/members/${botId}`);
    const rights = (channel: ApiChannel) =>
      channelRights(BigInt(permissions), channel, { everyone: id, roles, member: botId });
    servers.push({ id, name, channels: voiceChannels(channels, rights) });
  }
  const loaded = await icons;
  return servers
    .map((server, index) => ({ ...server, icon: loaded[index] ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Members whose name starts with the query, or everybody if it is empty. An ID also finds people who
 * are not on the server.
 */
export async function findMembers(
  call: DiscordCall,
  serverId: string,
  query: string,
  loadIcon: LoadIcon = downloadIcon,
): Promise<FoundMembers> {
  const text = query.trim();
  if (isDiscordId(text)) {
    const person = await findPerson(call, serverId, text);
    return { members: await withPictures(person ? [person] : [], loadIcon), mayList: true };
  }
  if (!isDiscordId(serverId)) {
    throw new Error(t('directory.serverMissing'));
  }
  const members = `/guilds/${serverId}/members`;
  if (text) {
    const search = new URLSearchParams({ query: text, limit: String(MAX_FOUND) });
    const found = await call<ApiMember[]>('GET', `${members}/search?${search.toString()}`);
    return {
      members: await withPictures(found.map(fromMember(serverId)), loadIcon),
      mayList: true,
    };
  }
  try {
    const everybody = await call<ApiMember[]>('GET', `${members}?limit=${MAX_LISTED}`);
    const sorted = everybody
      .map(fromMember(serverId))
      .sort((a, b) => a.member.name.localeCompare(b.member.name));
    return { members: await withPictures(sorted, loadIcon), mayList: true };
  } catch (error) {
    // Needs the "Server Members Intent", which only the owner of the bot can switch on.
    if (hasStatus(error, 403)) {
      return { members: [], mayList: false };
    }
    throw error;
  }
}

/** The people with these IDs. Those who no longer exist are left out. */
export async function findUsers(
  call: DiscordCall,
  ids: string[],
  loadIcon: LoadIcon = downloadIcon,
): Promise<DirectoryMember[]> {
  const people: Person[] = [];
  for (const id of ids) {
    const person = await findUser(call, id);
    if (person) {
      people.push(person);
    }
  }
  return withPictures(people, loadIcon);
}

async function findPerson(call: DiscordCall, serverId: string, id: string): Promise<Person | null> {
  if (isDiscordId(serverId)) {
    try {
      const member = await call<ApiMember>('GET', `/guilds/${serverId}/members/${id}`);
      return fromMember(serverId)(member);
    } catch (error) {
      if (!(error instanceof DiscordError) || error.temporary) {
        throw error;
      }
    }
  }
  return findUser(call, id);
}

async function findUser(call: DiscordCall, id: string): Promise<Person | null> {
  try {
    const user = await call<ApiUser>('GET', `/users/${id}`);
    return { member: describe(user, null, false), picture: userPicture(user) };
  } catch (error) {
    if (hasStatus(error, 404)) {
      return null;
    }
    throw error;
  }
}

function hasStatus(error: unknown, status: number): boolean {
  return error instanceof DiscordError && error.status === status;
}

function isDiscordId(value: unknown): value is string {
  return typeof value === 'string' && DISCORD_ID.test(value);
}

export function parseDirectoryRequest(input: string): DirectoryRequest {
  let request: Partial<Record<string, unknown>> | null;
  try {
    request = JSON.parse(input) as typeof request;
  } catch {
    request = null; // The original error could quote the token.
  }
  const { token, serverId, query } = request ?? {};
  if (typeof token === 'string' && token) {
    if (request?.request === 'servers') {
      return { request: 'servers', token };
    }
    const ids = request?.ids;
    if (request?.request === 'users' && Array.isArray(ids) && ids.every(isDiscordId)) {
      return { request: 'users', token, ids };
    }
    if (
      request?.request === 'members' &&
      typeof serverId === 'string' &&
      typeof query === 'string'
    ) {
      return { request: 'members', token, serverId, query };
    }
  }
  throw new Error(t('directory.invalidRequest'));
}

function voiceChannels(
  channels: ApiChannel[],
  rightsIn: (channel: ApiChannel) => bigint,
): DirectoryChannel[] {
  const categories = new Map(
    channels.filter(({ type }) => type === CATEGORY).map((category) => [category.id, category]),
  );
  const categoryOf = ({ parent_id }: ApiChannel) => categories.get(parent_id ?? '');
  const order = (channel: ApiChannel) => categoryOf(channel)?.position ?? -1;
  return channels
    .sort((a, b) => order(a) - order(b) || a.position - b.position)
    .flatMap((channel) => {
      const kind = VOICE_KINDS[channel.type];
      const rights = rightsIn(channel);
      if (!kind || !includes(rights, VIEW_CHANNEL)) {
        return [];
      }
      return {
        id: channel.id,
        name: channel.name,
        kind,
        category: categoryOf(channel)?.name ?? '',
        canJoin: includes(rights, CONNECT | SPEAK),
      };
    });
}

/** Discord's rule: first what applies to everyone, then all roles together, then the member. */
function channelRights(
  onServer: bigint,
  { permission_overwrites: overwrites = [] }: ApiChannel,
  bot: { everyone: string; roles: string[]; member: string },
): bigint {
  if (includes(onServer, ADMINISTRATOR)) {
    return -1n;
  }
  let rights = onServer;
  for (const ids of [[bot.everyone], bot.roles, [bot.member]]) {
    const matching = overwrites.filter(({ id }) => ids.includes(id));
    for (const { deny } of matching) {
      rights &= ~BigInt(deny);
    }
    for (const { allow } of matching) {
      rights |= BigInt(allow);
    }
  }
  return rights;
}

function includes(rights: bigint, wanted: bigint): boolean {
  return (rights & wanted) === wanted;
}

/** Only decoration, so a missing picture is no error. */
async function downloadIcon(path: string): Promise<number[] | null> {
  try {
    const response = await fetch(`https://cdn.discordapp.com/${path}.png?size=64`, {
      signal: AbortSignal.timeout(ICON_TIMEOUT_MS),
    });
    return response.ok ? [...(await response.bytes())] : null;
  } catch {
    return null;
  }
}

/** Somebody with the path of their picture, which is only loaded for those who are shown. */
interface Person {
  member: Omit<DirectoryMember, 'icon'>;
  picture: string | null;
}

function fromMember(serverId: string) {
  return ({ nick, avatar, user }: ApiMember): Person => ({
    member: describe(user, nick, true),
    picture: avatar ? `guilds/${serverId}/users/${user.id}/avatars/${avatar}` : userPicture(user),
  });
}

function userPicture({ id, avatar }: ApiUser): string | null {
  return avatar ? `avatars/${id}/${avatar}` : null;
}

function describe(user: ApiUser, nick: string | null | undefined, onServer: boolean) {
  const name = nick || user.global_name || user.username;
  return {
    id: user.id,
    name,
    username: user.username,
    bot: user.bot === true,
    suggestedName: [name, user.username].find(isSpeakerName) ?? '',
    onServer,
  };
}

function withPictures(people: Person[], loadIcon: LoadIcon): Promise<DirectoryMember[]> {
  return Promise.all(
    people.map(async ({ member, picture }, index) => ({
      ...member,
      icon: picture && index < MAX_PICTURES ? await loadIcon(picture) : null,
    })),
  );
}
