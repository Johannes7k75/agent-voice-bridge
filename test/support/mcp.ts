import { InMemoryTransport } from '@modelcontextprotocol/server';
import { loadSkills } from '@modelcontextprotocol/server/ext/skills/node';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import type { StartListener } from '../../src/direct-messages/listener.ts';
import { LongRunning } from '../../src/mcp/long-running.ts';
import { createBridgeServer } from '../../src/mcp/server.ts';
import { VoiceCall, type VoiceCallOptions } from '../../src/mcp/voice-call.ts';
import { projectFile } from '../../src/shared/project-files.ts';
import { sleep } from '../../src/shared/sleep.ts';
import { DirectMessageSetup } from './direct-messages.ts';

const PREFIX = 'io.modelcontextprotocol';
const TASKS = { extensions: { [`${PREFIX}/tasks`]: {} } };

/** An answer of the server, as far as the tests need it. */
export interface Answer {
  taskId: string;
  status: string;
  /** Result of a finished task. */
  result: Answer;
  content: { text: string }[];
  isError?: boolean;
  capabilities: { extensions: object };
  tools: { name: string }[];
  skills: { frontmatter: { name: string } }[];
  contents: { text: string }[];
}

interface Response {
  id: number;
  result: Answer;
  error?: { message: string };
}

/** The real server with the real protocol, but with a stand-in for Discord and for the bridge. */
export class McpSetup implements AsyncDisposable {
  readonly discord: DirectMessageSetup;
  readonly call: VoiceCall;
  readonly longRunning = new LongRunning();
  /** Signals the server that a direct message may have arrived. */
  announceMessage = () => {};
  readonly #client: InMemoryTransport;
  readonly #answers = new Map<number, (answer: Response) => void>();
  #lastId = 0;

  static async start(
    options: VoiceCallOptions = {},
    discord = new DirectMessageSetup(),
  ): Promise<McpSetup> {
    const skills = await loadSkills(projectFile('skills'), { strict: true });
    return new McpSetup(options, discord, skills);
  }

  private constructor(
    options: VoiceCallOptions,
    discord: DirectMessageSetup,
    skills: Awaited<ReturnType<typeof loadSkills>>,
  ) {
    this.discord = discord;
    this.call = new VoiceCall({ checkSettings: () => {}, ...options });
    const startListener: StartListener = ({ onSignal }) => {
      this.announceMessage = onSignal;
      return async () => {};
    };
    const [client, transport] = InMemoryTransport.createLinkedPair();
    this.#client = client;
    client.onmessage = (message) => {
      const response = message as unknown as Response;
      this.#answers.get(response.id)?.(response);
    };
    serveStdio(
      () =>
        createBridgeServer({
          call: this.call,
          longRunning: this.longRunning,
          skills,
          openMessages: () => this.discord.open(),
          startListener,
        }),
      { transport },
    );
  }

  /** Sends a request like Claude Code does. Without tasks it behaves like a simpler client. */
  async request(method: string, params: object = {}, knowsTasks = true): Promise<Answer> {
    const id = ++this.#lastId;
    const answer = new Promise<Response>((resolve) => this.#answers.set(id, resolve));
    const envelope = {
      [`${PREFIX}/protocolVersion`]: '2026-07-28',
      [`${PREFIX}/clientInfo`]: { name: 'test', version: '1' },
      [`${PREFIX}/clientCapabilities`]: knowsTasks ? TASKS : {},
    };
    await this.#client.send({
      jsonrpc: '2.0',
      id,
      method,
      params: { ...params, _meta: envelope },
    });
    const { result, error } = await answer;
    if (error) {
      throw new Error(error.message);
    }
    return result;
  }

  callTool(name: string, args: object = {}, knowsTasks = true): Promise<Answer> {
    return this.request('tools/call', { name, arguments: args }, knowsTasks);
  }

  /** Asks for a task until it has ended, as a client does in the background. */
  async finishTask(taskId: string): Promise<Answer> {
    for (;;) {
      const task = await this.request('tasks/get', { taskId });
      if (task.status !== 'working') {
        return task;
      }
      await sleep(10);
    }
  }

  async [Symbol.asyncDispose](): Promise<void> {
    this.longRunning.close();
    await this.call.stop();
    await this.#client.close();
    this.discord[Symbol.dispose]();
  }
}

/** What a tool returned. */
export function content(answer: Answer): Record<string, unknown> {
  return JSON.parse(text(answer)) as Record<string, unknown>;
}

/** The text of an answer, for example why a tool failed. */
export function text({ content: parts }: Answer): string {
  return parts.map((part) => part.text).join('\n');
}
