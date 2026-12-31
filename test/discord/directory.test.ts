import { expect, test } from 'bun:test';
import { type DiscordCall, DiscordError } from '../../src/direct-messages/discord-api.ts';
import {
  findMembers,
  findUsers,
  listServers,
  parseDirectoryRequest,
} from '../../src/discord/directory.ts';

const SERVER = '111111111111111111';
const ANNA = '222222222222222222';

/** Answers the given paths, everything else does not exist. */
function discord(answers: Record<string, unknown>) {
  const paths: string[] = [];
  const call: DiscordCall = async <T>(_: string, path: string) => {
    paths.push(path);
    const answer = path in answers ? answers[path] : 404;
    if (typeof answer === 'number') {
      throw new DiscordError(`HTTP ${answer}`, answer >= 500, answer);
    }
    return answer as T;
  };
  return { call, paths };
}

const VIEW = 1 << 10;
const TALK = (1 << 20) | (1 << 21);
const EVERYTHING = String(VIEW | TALK);

test('servers come with their picture and voice channels, in the order of Discord', async () => {
  const { call } = discord({
    '/users/@me': { id: 'bot' },
    '/users/@me/guilds': [
      { id: '2', name: 'Zebra', permissions: EVERYTHING },
      { id: '1', name: 'Alpha', icon: 'hash', permissions: EVERYTHING },
    ],
    '/guilds/1/members/bot': { roles: [] },
    '/guilds/2/members/bot': { roles: [] },
    '/guilds/1/channels': [
      { id: '10', name: 'text', type: 0, position: 0 },
      { id: '11', name: 'Late', type: 2, position: 0, parent_id: '19' },
      { id: '12', name: 'Second', type: 2, position: 2, parent_id: '18' },
      { id: '13', name: 'First', type: 2, position: 1, parent_id: '18' },
      { id: '14', name: 'Top', type: 2, position: 9 },
      { id: '15', name: 'Stage', type: 13, position: 10 },
      { id: '18', name: 'A', type: 4, position: 1 },
      { id: '19', name: 'B', type: 4, position: 2 },
    ],
    '/guilds/2/channels': [],
  });
  const servers = await listServers(call, async (path) => (path === 'icons/1/hash' ? [1] : []));
  expect(servers.map(({ name, icon }) => [name, icon])).toEqual([
    ['Alpha', [1]],
    ['Zebra', null],
  ]);
  expect(servers[0]?.channels.map(({ name, kind, category }) => [name, kind, category])).toEqual([
    ['Top', 'voice', ''],
    ['Stage', 'stage', ''],
    ['First', 'voice', 'A'],
    ['Second', 'voice', 'A'],
    ['Late', 'voice', 'B'],
  ]);
});

test('channels the bot cannot see are left out, and closed ones are marked', async () => {
  const closed = (id: string, bits: number) => ({ id, allow: '0', deny: String(bits) });
  const opened = (id: string, bits: number) => ({ id, allow: String(bits), deny: '0' });
  const channel = (name: string, ...permission_overwrites: unknown[]) => ({
    id: name,
    name,
    type: 2,
    position: 0,
    permission_overwrites,
  });
  const answers = (permissions: string) => ({
    '/users/@me': { id: 'bot' },
    '/users/@me/guilds': [{ id: '1', name: 'Alpha', permissions }],
    '/guilds/1/members/bot': { roles: ['role'] },
    '/guilds/1/channels': [
      channel('open'),
      channel('hidden', closed('1', VIEW)),
      channel('by role', opened('role', VIEW), closed('1', VIEW)),
      channel('not for the bot', opened('role', TALK), closed('bot', TALK)),
      channel('for others', closed('another role', TALK)),
    ],
  });
  const seen = async (permissions: string) =>
    (await listServers(discord(answers(permissions)).call))[0]?.channels.map((entry) => [
      entry.name,
      entry.canJoin,
    ]);
  expect(await seen(EVERYTHING)).toEqual([
    ['open', true],
    ['by role', true],
    ['not for the bot', false],
    ['for others', true],
  ]);
  expect((await seen(String(1 << 3)))?.every(([, canJoin]) => canJoin)).toBe(true);
});

/** Shows which picture would be loaded. */
const pictures: string[] = [];
const loadIcon = async (path: string) => [pictures.push(path)];

test('members are found by the start of their name, with a name that can be spoken', async () => {
  pictures.length = 0;
  const { call, paths } = discord({
    [`/guilds/${SERVER}/members/search?query=an+%26&limit=25`]: [
      { nick: 'Anna', avatar: 'here', user: { id: ANNA, username: 'anna99', avatar: 'usual' } },
      { user: { id: '3', username: 'andi', global_name: '★ Andi ★', bot: true, avatar: 'usual' } },
      { user: { id: '4', username: '_an_' } },
    ],
  });
  const { members } = await findMembers(call, SERVER, ' an & ', loadIcon);
  expect(members.map(({ name, suggestedName, bot }) => [name, suggestedName, bot])).toEqual([
    ['Anna', 'Anna', false],
    ['★ Andi ★', 'andi', true],
    ['_an_', '', false],
  ]);
  expect(pictures).toEqual([`guilds/${SERVER}/users/${ANNA}/avatars/here`, 'avatars/3/usual']);
  expect(members[2]?.icon).toBeNull();
  expect(paths).toHaveLength(1);
  await expect(findMembers(call, '../users', 'a')).rejects.toThrow('Select a server first.');
});

test('without a query everybody is listed, if Discord allows it', async () => {
  const list = `/guilds/${SERVER}/members?limit=1000`;
  const people = ['Zoe', 'Anna'].map((username) => ({ user: { id: username, username } }));
  const answer = (value: unknown) => findMembers(discord({ [list]: value }).call, SERVER, '');
  const everybody = await answer(people);
  expect(everybody.mayList).toBe(true);
  expect(everybody.members.map(({ name }) => name)).toEqual(['Anna', 'Zoe']);
  expect(await answer(403)).toEqual({ members: [], mayList: false });
  await expect(answer(401)).rejects.toThrow('HTTP 401');
});

test('an ID also finds people who are not on the server', async () => {
  const user = { id: ANNA, username: 'anna', avatar: 'usual' };
  const onServer = { [`/guilds/${SERVER}/members/${ANNA}`]: { nick: 'Anna', user } };
  const anywhere = { [`/users/${ANNA}`]: user };
  const found = async (answers: Record<string, unknown>, server = SERVER) => {
    const { members } = await findMembers(discord(answers).call, server, ANNA, loadIcon);
    return members.map((member) => [member.name, member.onServer]);
  };
  expect(await found({ ...onServer, ...anywhere })).toEqual([['Anna', true]]);
  expect(await found(anywhere)).toEqual([['anna', false]]);
  expect(await found(anywhere, '')).toEqual([['anna', false]]);
  expect(await found({})).toEqual([]);
  await expect(found({ [`/users/${ANNA}`]: 401 })).rejects.toThrow('HTTP 401');
});

test('saved people get their picture back, and deleted accounts are left out', async () => {
  const { call } = discord({ [`/users/${ANNA}`]: { id: ANNA, username: 'anna', avatar: 'a' } });
  const users = await findUsers(call, ['333333333333333333', ANNA], async () => [7]);
  expect(users.map(({ id, icon }) => [id, icon])).toEqual([[ANNA, [7]]]);
});

test('a broken request is refused without repeating the token', () => {
  expect(parseDirectoryRequest('{"request":"servers","token":"x"}')).toEqual({
    request: 'servers',
    token: 'x',
  });
  for (const input of [
    '{"token":"secret"',
    '{"token":"secret","request":"members"}',
    'null',
    '{"token":"secret","request":"users","ids":["../x"]}',
  ]) {
    expect(() => parseDirectoryRequest(input)).toThrow(/^Invalid directory request\.$/);
  }
});
