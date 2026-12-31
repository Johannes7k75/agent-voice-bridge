import { expect, test } from 'bun:test';
import { sleep } from '../../src/shared/sleep.ts';
import { content, McpSetup, text } from '../support/mcp.ts';

const say = (event: object) => `console.log(${JSON.stringify(JSON.stringify(event))});`;
const phase = (name: string, words: string) => say({ type: 'phase', phase: name, text: words });
const VOICES = {
  type: 'voices',
  assistant: { name: 'Claude', level: 0, speaking: false },
  participants: [{ name: 'Anna', level: 0.2, speaking: true }],
};
const UNTIL_INPUT_ENDS = 'await Bun.stdin.text();';

const script = (...lines: string[]) => ({
  chooseCommand: () => [process.execPath, '-e', lines.join('\n')],
});

const connects = script(
  phase('waiting', 'Warte auf den Anruf'),
  phase('connected', 'Connected'),
  say(VOICES),
  UNTIL_INPUT_ENDS,
  phase('stopped', 'Aus'),
);

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200 && !condition(); attempt++) {
    await sleep(10);
  }
  expect(condition()).toBe(true);
}

test('the client is told as soon as the call is connected, and the call goes on', async () => {
  await using mcp = await McpSetup.start(connects);
  const { taskId } = await mcp.callTool('start_voice_call');
  const { result } = await mcp.finishTask(taskId);
  expect(content(result)).toMatchObject({ phase: 'connected', text: 'Connected' });

  await waitFor(() => mcp.call.status.participants.length > 0);
  // Forgetting the finished task must not hang up.
  mcp.longRunning.close();
  await sleep(30);
  expect(content(await mcp.callTool('voice_call_status'))).toEqual({
    phase: 'connected',
    text: 'Connected',
    participants: ['Anna'],
    problems: [],
  });

  const second = await mcp.callTool('start_voice_call');
  expect(text(second)).toContain('call is already running');
  const stopped = content(await mcp.callTool('stop_voice_call'));
  expect(stopped).toMatchObject({ phase: 'stopped', text: 'Aus', participants: [] });
});

test('a start that fails is explained, and the next one is possible', async () => {
  const reason = 'No Claude call connected.';
  await using mcp = await McpSetup.start(
    script(phase('waiting', 'Warte'), say({ type: 'message', level: 'warning', text: reason })),
  );
  for (const _ of ['first', 'second']) {
    const { taskId } = await mcp.callTool('start_voice_call');
    const { status, result } = await mcp.finishTask(taskId);
    expect({ status, isError: result.isError }).toEqual({ status: 'completed', isError: true });
    expect(text(result)).toContain(reason);
  }
});

test('events that are unknown or incomplete change nothing, other output is a problem', async () => {
  await using mcp = await McpSetup.start(
    script(
      say({ type: 'future', text: 'x' }),
      say({ type: 'voices', participants: 'nobody' }),
      say({ type: 'phase', phase: 'dancing', text: 'x' }),
      "console.log('kein JSON');",
      phase('connected', 'Connected'),
      UNTIL_INPUT_ENDS,
    ),
  );
  const { taskId } = await mcp.callTool('start_voice_call');
  const { result } = await mcp.finishTask(taskId);
  expect(content(result)).toMatchObject({
    phase: 'connected',
    participants: [],
    problems: ['kein JSON'],
  });
});

test('without the consent of everybody nothing is started', async () => {
  let started = false;
  await using mcp = await McpSetup.start({
    checkSettings: () => {
      throw new Error('The consent is missing.');
    },
    chooseCommand: () => {
      started = true;
      return ['true'];
    },
  });
  const result = await mcp.callTool('start_voice_call');
  expect(result.isError).toBe(true);
  expect(text(result)).toContain('consent');
  expect(started).toBe(false);
});

test('a consent given for another call does not reach the bridge', async () => {
  process.env.CLAUDE_CALL_CONSENT = 'yes';
  try {
    await using mcp = await McpSetup.start(
      script(
        'if (process.env.CLAUDE_CALL_CONSENT) process.exit(1);',
        phase('connected', 'Connected'),
      ),
    );
    const { taskId } = await mcp.callTool('start_voice_call');
    await mcp.finishTask(taskId);
    expect(mcp.call.status.text).toBe('Connected');
  } finally {
    delete process.env.CLAUDE_CALL_CONSENT;
  }
});

test('cancelling before the call is connected stops the bridge', async () => {
  await using mcp = await McpSetup.start(
    script(phase('waiting', 'Warte'), UNTIL_INPUT_ENDS, phase('stopped', 'Aus')),
  );
  const { taskId } = await mcp.callTool('start_voice_call');
  await waitFor(() => mcp.call.status.phase === 'waiting');
  await mcp.request('tasks/cancel', { taskId });
  await waitFor(() => mcp.call.status.phase === 'stopped');
  expect(mcp.call.status.text).toBe('Aus');
});

test('error output counts only if the program crashes', async () => {
  await using harmless = await McpSetup.start(script('console.error("Graphics notice");'));
  await using crash = await McpSetup.start(
    script(String.raw`console.error("\x1b[31mkaputt\x1b[0m"); process.exit(3);`),
  );
  await using missing = await McpSetup.start({ chooseCommand: () => ['/gibt/es/nicht'] });
  for (const { call } of [harmless, crash, missing]) {
    call.start('claude', true);
    expect(await call.waitUntilConnected()).toBe(false);
  }
  expect(harmless.call.status.problems).toEqual([]);
  expect(crash.call.status.problems).toEqual(['kaputt']);
  expect(missing.call.status.problems[0]).toContain('/gibt/es/nicht');
});

test('clients without tasks are told to look again', async () => {
  await using mcp = await McpSetup.start(connects);
  const result = content(await mcp.callTool('start_voice_call', {}, false));
  expect(result).toMatchObject({ phase: 'starting' });
  expect(result.next).toContain('voice_call_status');
});
