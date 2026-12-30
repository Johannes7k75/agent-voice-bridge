import { expect, test } from 'bun:test';
import { ParticipantGuard } from '../../src/discord/participant-guard.ts';

const guard = new ParticipantGuard(
  { channelId: 'here', allowedUserIds: new Set(['anna', 'ben']) },
  'bot',
);

test('only listed people and the bot itself may be in the channel', () => {
  expect(guard.hasStranger(['bot', 'anna'])).toBe(false);
  expect(guard.hasStranger(['bot', 'anna', 'eve'])).toBe(true);
});

test.each([
  ['bot', 'here', 'elsewhere', 'bot-moved'],
  ['bot', 'here', null, 'bot-moved'],
  ['bot', null, 'here', 'irrelevant'],
  ['eve', null, 'here', 'stranger-joined'],
  ['eve', 'elsewhere', 'here', 'stranger-joined'],
  ['eve', null, 'elsewhere', 'irrelevant'],
  ['anna', null, 'here', 'irrelevant'],
  ['anna', 'here', null, 'participant-left'],
  ['anna', 'here', 'elsewhere', 'participant-left'],
  ['anna', 'elsewhere', null, 'irrelevant'],
] as const)('%s from %s to %s: %s', (userId, from, to, verdict) => {
  expect(guard.judge({ userId, from, to })).toBe(verdict);
});
