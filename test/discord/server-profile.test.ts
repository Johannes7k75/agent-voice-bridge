import { expect, test } from 'bun:test';
import type { Guild } from 'discord.js';
import { showAssistant } from '../../src/discord/server-profile.ts';
import { FakeClient } from '../support/discord.ts';

const ICON = import.meta.path; // Any file that exists.

function setup() {
  const { member, members } = new FakeClient();
  return { member, guild: { members } as unknown as Guild };
}

test('Claude brings its name and picture, and ChatGPT removes both', async () => {
  const { member, guild } = setup();
  await showAssistant(guild, 'claude', ICON);
  expect(member).toEqual({ nickname: 'Claude', avatar: ICON });
  await showAssistant(guild, 'chatgpt', ICON);
  expect(member).toEqual({ nickname: null, avatar: null });
});

test('nothing is sent if everything is right already', async () => {
  const { member, guild } = setup();
  Object.assign(member, { nickname: 'Claude', avatar: 'picture' });
  guild.members.editMe = () => Promise.reject(new Error('Unnecessary change'));
  await showAssistant(guild, 'claude', ICON);
});

test('without the icon only the name changes', async () => {
  const { member, guild } = setup();
  await showAssistant(guild, 'claude', '/does/not/exist.png');
  expect(member).toEqual({ nickname: 'Claude', avatar: null });
});
