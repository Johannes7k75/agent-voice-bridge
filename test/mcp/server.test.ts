import { expect, test } from 'bun:test';
import { projectFile } from '../../src/shared/project-files.ts';
import { McpSetup } from '../support/mcp.ts';
import { isolatedEnvironment } from '../support/run-command.ts';

test('the server offers its tools, tasks and the skill', async () => {
  await using mcp = await McpSetup.start();
  const { capabilities } = await mcp.request('server/discover');
  expect(Object.keys(capabilities.extensions).sort()).toEqual([
    'io.modelcontextprotocol/skills',
    'io.modelcontextprotocol/tasks',
  ]);

  const { tools } = await mcp.request('tools/list');
  const names = tools.map(({ name }) => name).sort();
  expect(names).toEqual([
    'check_messages',
    'send_message',
    'send_status',
    'start_voice_call',
    'stop_voice_call',
    'voice_call_status',
    'wait_for_message',
  ]);

  const { skills } = await mcp.request('skills/list');
  expect(skills).toHaveLength(1);
  expect(skills[0]?.frontmatter.name).toBe('discord');
  const { contents } = await mcp.request('resources/read', { uri: 'skill://discord/SKILL.md' });
  for (const name of names.filter((name) => name !== 'voice_call_status')) {
    expect(contents[0]?.text).toContain(`\`${name}\``);
  }
});

test('the command speaks only MCP and ends with the program that started it', async () => {
  const command = [process.execPath, projectFile('src/commands/mcp-server.ts')];
  const server = Bun.spawn(command, {
    cwd: '/',
    env: isolatedEnvironment(),
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const opening = {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    },
  };
  void server.stdin.write(`${JSON.stringify(opening)}\n`);
  await server.stdin.flush();
  const reader = server.stdout.getReader();
  const { value } = await reader.read();
  expect(JSON.parse(new TextDecoder().decode(value))).toMatchObject({
    result: { serverInfo: { name: 'dot-voice-bridge' } },
  });

  await server.stdin.end();
  expect(await server.exited).toBe(0);
  expect((await reader.read()).done).toBe(true);
  expect(await server.stderr.text()).toBe('');
});
