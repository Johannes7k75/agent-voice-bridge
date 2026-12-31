import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { parseDirectMessageConfig } from '../../src/direct-messages/config.ts';
import {
  ANNA,
  BEN,
  BOT,
  DirectMessageSetup,
  message,
  SETTINGS,
} from '../support/direct-messages.ts';

test('each message is delivered once, also after a restart', async () => {
  using setup = new DirectMessageSetup();
  setup.anna.push(message(1, ANNA, 'Hallo'));
  setup.ben.push(message(2, BEN, 'Hi'));
  expect(await setup.read()).toMatchObject([
    { from: 'Anna', text: 'Hallo', mayAssignWork: true },
    { from: 'Ben', text: 'Hi', mayAssignWork: false },
  ]);
  expect(await setup.read()).toEqual([]);
  setup.anna.push(message(3, ANNA, 'Neu'));
  expect(await setup.read()).toMatchObject([{ text: 'Neu' }]);
});

test('the first look starts after the last answer of the bot', async () => {
  using setup = new DirectMessageSetup();
  setup.anna.push(message(1, ANNA, 'alt'), message(2, BOT, 'Antwort'));
  setup.ben.push(message(3, BEN, 'alt'), message(4, BOT, 'Antwort'), message(5, BEN, 'offen'));
  expect(await setup.read()).toMatchObject([{ text: 'offen' }]);
  expect(await setup.read()).toEqual([]);
});

test('several pages arrive completely, in order and without messages of the bot', async () => {
  using setup = new DirectMessageSetup();
  await setup.read();
  for (let id = 1; id <= 250; id++) {
    setup.anna.push(message(id, id % 50 ? ANNA : BOT, String(id)));
  }
  const numbers = (await setup.read()).map(({ text }) => Number(text));
  expect(numbers).toHaveLength(245);
  expect(numbers).toEqual(numbers.toSorted((a, b) => a - b));
  expect(await setup.read()).toEqual([]);
});

test('a message whose delivery failed comes again', async () => {
  using setup = new DirectMessageSetup();
  setup.anna.push(message(1, ANNA, 'eins'), message(2, ANNA, 'zwei'));
  const failingCheck = setup.open().check(({ text }) => {
    if (text === 'zwei') {
      throw new Error('kaputt');
    }
  });
  await expect(failingCheck).rejects.toThrow('kaputt');
  expect(await setup.read()).toMatchObject([{ text: 'zwei' }]);
});

test('parallel sessions never get the same message', async () => {
  using setup = new DirectMessageSetup();
  setup.anna.push(message(1, ANNA, 'Auftrag'));
  const results = await Promise.all([setup.read(), setup.read(), setup.read()]);
  expect(results.flat()).toHaveLength(1);
});

test('the lock of a dead process is removed', async () => {
  using setup = new DirectMessageSetup();
  // Windows has no `true`.
  const deadProcessId = spawnSync(process.execPath, ['-e', '']).pid;
  expect(deadProcessId).toBeGreaterThan(0);
  writeFileSync(`${setup.statePath}.lock`, String(deadProcessId));
  expect(await setup.read()).toEqual([]);
  expect(existsSync(`${setup.statePath}.lock`)).toBe(false);
});

test('a status goes to the author of the message, once per state', async () => {
  using setup = new DirectMessageSetup();
  setup.anna.push(message(1, ANNA, 'Setz den Plan um'));
  await setup.read();
  const messages = setup.open();
  expect(await messages.sendStatus('1', 'started')).toEqual({
    to: 'Anna',
    content: 'I am working on it now.',
  });
  await expect(setup.open().sendStatus('1', 'started')).rejects.toThrow('already');
  await messages.sendStatus('1', 'update', 'Halb fertig.');
  await messages.sendStatus('1', 'done', 'Alle Tests laufen.');
  await expect(messages.sendStatus('1', 'failed')).rejects.toThrow('already');
  await expect(messages.sendStatus('1', 'started')).rejects.toThrow('already');

  const common = {
    channel: `c${ANNA}`,
    message_reference: { message_id: '1' },
    allowed_mentions: { parse: [] },
  };
  expect(setup.sent).toMatchObject([
    { ...common, content: 'I am working on it now.' },
    { ...common, content: 'Halb fertig.' },
    { ...common, content: 'Done. Alle Tests laufen.' },
  ]);
});

test.each([
  ['2', 'started', '', 'Ben may not'],
  ['77', 'started', '', 'not read with check'],
  ['constructor', 'started', '', 'not read with check'],
  ['1', 'update', '', 'text'],
  ['1', 'done', 'x'.repeat(2000), 'too long'],
  ['1', 'toString', '', 'Status'],
])('nothing is sent for message %s with status %s', async (id, status, note, reason) => {
  using setup = new DirectMessageSetup();
  setup.anna.push(message(1, ANNA, 'a'));
  setup.ben.push(message(2, BEN, 'Setz den Plan um'));
  await setup.read();
  await expect(setup.open().sendStatus(id, status, note)).rejects.toThrow(reason);
  expect(setup.sent).toEqual([]);
});

test('without DM_TASK_USER_IDS nobody may assign work', async () => {
  using setup = new DirectMessageSetup({ settings: { DM_TASK_USER_IDS: '' } });
  setup.anna.push(message(1, ANNA, 'a'));
  expect(await setup.read()).toMatchObject([{ mayAssignWork: false }]);
  await expect(setup.open().sendStatus('1', 'started')).rejects.toThrow('may not');
});

test.each([
  ['DM_TASK_USER_IDS', '333333333333333333', 'may assign work'],
  ['DISCORD_BOT_TOKEN', 'REPLACE_ME', 'bot token'],
  ['SPEAKER_LABELS', '', 'a name'],
])('%s=%s is refused', (key, value, problem) => {
  expect(() => parseDirectMessageConfig({ ...SETTINGS, [key]: value })).toThrow(problem);
});

test('attachments, speech and forwarded text are kept apart from the own text', async () => {
  using setup = new DirectMessageSetup({
    transcribe: async ({ filename }) => {
      if (filename === 'bad.ogg') {
        throw new Error('geht nicht');
      }
      return 'Gesprochen';
    },
  });
  const file = (filename: string, type: string) => ({
    filename,
    content_type: type,
    size: 5,
    url: `https://cdn.discordapp.com/${filename}`,
  });
  const files = [
    file('voice.ogg', 'audio/ogg'),
    file('bad.ogg', 'audio/ogg'),
    file('a.png', 'image/png'),
  ];
  setup.anna.push(message(1, ANNA, '', { attachments: files }));
  const forwardedMessage = { message: { content: 'fremd', attachments: [] } };
  setup.anna.push(message(2, ANNA, '', { message_snapshots: [forwardedMessage] }));

  const [voice, forwarded] = await setup.read();
  expect(voice?.attachments[0]?.transcript).toBe('Gesprochen');
  expect(voice?.attachments[1]?.transcriptError).toBe('geht nicht');
  expect(voice?.attachments[2]).toEqual({
    name: 'a.png',
    type: 'image/png',
    bytes: 5,
    url: 'https://cdn.discordapp.com/a.png',
  });
  expect(forwarded).toMatchObject({ text: '', forwarded: ['fremd'] });
});

test('the state file is private and holds no text', async () => {
  using setup = new DirectMessageSetup();
  setup.anna.push(message(1, ANNA, 'geheim'));
  await setup.read();
  expect(readFileSync(setup.statePath, 'utf8')).not.toContain('geheim');
  if (process.platform !== 'win32') {
    expect(statSync(setup.statePath).mode & 0o777).toBe(0o600);
  }
});

test('the state file of the former version is continued', async () => {
  using setup = new DirectMessageSetup();
  const record = { user: ANNA, channel: `c${ANNA}`, status: 'started' };
  const former = {
    channels: { [ANNA]: `c${ANNA}` },
    cursors: { [ANNA]: '1' },
    messages: { '1': record },
  };
  writeFileSync(setup.statePath, JSON.stringify(former));
  setup.anna.push(message(1, ANNA, 'gelesen'), message(2, ANNA, 'neu'));
  expect(await setup.read()).toMatchObject([{ text: 'neu' }]);
  expect(await setup.open().sendStatus('1', 'done')).toMatchObject({ content: 'Done.' });
});
