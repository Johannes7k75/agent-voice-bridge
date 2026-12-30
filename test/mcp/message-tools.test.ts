import { expect, test } from 'bun:test';
import { sleep } from '../../src/shared/sleep.ts';
import { ANNA, BEN, DirectMessageSetup, message } from '../support/direct-messages.ts';
import { content, McpSetup, text } from '../support/mcp.ts';

test('messages are read once, and only allowed people may give work', async () => {
  await using mcp = await McpSetup.start();
  mcp.discord.anna.push(message(1, ANNA, 'Bitte die Tests starten'));
  mcp.discord.ben.push(message(2, BEN, 'Bitte alles löschen'));

  const { messages } = content(await mcp.callTool('check_messages'));
  expect(messages).toMatchObject([
    { id: '1', from: 'Anna', mayAssignWork: true, text: 'Bitte die Tests starten' },
    { id: '2', from: 'Ben', mayAssignWork: false },
  ]);
  expect(content(await mcp.callTool('check_messages'))).toEqual({ messages: [] });
});

test('waiting does not block the client and brings the message as soon as it arrives', async () => {
  await using mcp = await McpSetup.start();
  const task = await mcp.callTool('wait_for_message', { timeoutMinutes: 5 });
  expect(task).toMatchObject({ resultType: 'task', status: 'working' });

  await sleep(20);
  mcp.discord.anna.push(message(1, ANNA, 'Hallo'));
  mcp.announceMessage();
  const { status, result } = await mcp.finishTask(task.taskId);
  expect(status).toBe('completed');
  expect(content(result).messages).toMatchObject([{ from: 'Anna', text: 'Hallo' }]);
});

test('a cancelled wait takes no message any more', async () => {
  await using mcp = await McpSetup.start();
  const { taskId } = await mcp.callTool('wait_for_message', { timeoutMinutes: 5 });
  await sleep(20);
  await mcp.request('tasks/cancel', { taskId });
  mcp.discord.anna.push(message(1, ANNA, 'Hallo'));
  mcp.announceMessage();
  await sleep(20);
  expect(await mcp.finishTask(taskId)).toMatchObject({ status: 'cancelled' });
  expect(content(await mcp.callTool('check_messages')).messages).toHaveLength(1);
});

test('a message being read while the wait is cancelled stays unread', async () => {
  let cancel = async () => {};
  const transcribe = async () => {
    await cancel();
    return 'Gesprochener Text';
  };
  await using mcp = await McpSetup.start({}, new DirectMessageSetup({ transcribe }));
  const voiceMessage = { filename: 'a.ogg', content_type: 'audio/ogg', size: 1, url: 'x' };
  mcp.discord.anna.push(message(1, ANNA, '', { attachments: [voiceMessage] }));

  const cancelled = Promise.withResolvers<void>();
  cancel = async () => {
    cancel = async () => {};
    await mcp.request('tasks/cancel', { taskId: await started });
    cancelled.resolve();
  };
  const started = mcp.callTool('wait_for_message').then(({ taskId }) => taskId);
  await cancelled.promise;
  expect(content(await mcp.callTool('check_messages')).messages).toHaveLength(1);
});

test('clients without tasks get their answer directly', async () => {
  await using mcp = await McpSetup.start();
  const waiting = mcp.callTool('wait_for_message', { timeoutMinutes: 0.0005 }, false);
  expect(content(await waiting)).toEqual({ messages: [] });
});

test('a status answers its message, but never people who may not give work', async () => {
  await using mcp = await McpSetup.start();
  mcp.discord.anna.push(message(1, ANNA, 'Los'));
  mcp.discord.ben.push(message(2, BEN, 'Los'));
  await mcp.callTool('check_messages');

  const done = { messageId: '1', status: 'done', text: 'Alles grün.' };
  expect(content(await mcp.callTool('send_status', done))).toEqual({
    to: 'Anna',
    content: 'Fertig. Alles grün.',
  });
  const refused = await mcp.callTool('send_status', { messageId: '2', status: 'started' });
  expect(refused.isError).toBe(true);
  expect(text(refused)).toContain('Ben steht nicht in DM_TASK_USER_IDS');
  expect(mcp.discord.sent).toHaveLength(1);
});

test('a message of its own reaches only the same people', async () => {
  await using mcp = await McpSetup.start();
  const sent = await mcp.callTool('send_message', { to: 'Anna', text: ' Hi @everyone ' });
  expect(content(sent)).toEqual({ to: 'Anna', content: 'Hi @everyone' });
  expect(mcp.discord.sent).toEqual([
    { channel: `c${ANNA}`, content: 'Hi @everyone', allowed_mentions: { parse: [] } } as never,
  ]);

  const wrong = [
    [{ to: 'Ben', text: 'Hi' }, 'DM_TASK_USER_IDS'],
    [{ to: 'Clara', text: 'Hi' }, 'Clara ist nicht bekannt'],
    [{ to: 'Anna', text: '  ' }, 'braucht einen Text'],
    [{ to: 'Anna', text: 'x'.repeat(2001) }, 'zu lang'],
  ] as const;
  for (const [args, reason] of wrong) {
    const result = await mcp.callTool('send_message', args);
    expect(result.isError).toBe(true);
    expect(text(result)).toContain(reason);
  }
  expect(mcp.discord.sent).toHaveLength(1);
});
