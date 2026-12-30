import type { CallToolResult, ServerContext } from '@modelcontextprotocol/server';
import {
  declaresTasksExtension,
  InMemoryTaskStore,
  type TaskHandle,
  TasksExtension,
} from '@modelcontextprotocol/server/ext/tasks';
import { errorMessage } from '../shared/errors.ts';
import { failure } from './answer.ts';

const POLL_INTERVAL_MS = 2000;
/** How long the result stays available after the work must have ended. */
const RETENTION_MS = 60 * 60_000;

/**
 * Work that takes minutes or hours. The client gets a task at once, keeps working and is told
 * the result later.
 */
export class LongRunning {
  readonly #store = new InMemoryTaskStore();
  readonly extension = new TasksExtension(this.#store, { defaultPollIntervalMs: POLL_INTERVAL_MS });

  /** Older clients do not know tasks and need an answer soon. */
  isSupported(context: ServerContext): boolean {
    return declaresTasksExtension(context);
  }

  /** The signal is aborted when the client cancels the task or is gone. */
  async run(
    context: ServerContext,
    longestMs: number,
    work: (signal: AbortSignal) => Promise<CallToolResult>,
  ): Promise<CallToolResult> {
    const task = await this.extension.create(context, { ttlMs: longestMs + RETENTION_MS });
    void settle(this.#store.handle(task.taskId), work);
    return task;
  }

  /** Aborts everything that is still running. */
  close(): void {
    this.#store.close();
  }
}

async function settle(
  task: TaskHandle,
  work: (signal: AbortSignal) => Promise<CallToolResult>,
): Promise<void> {
  const result = await work(task.signal).catch((error) => failure(errorMessage(error)));
  // Nobody wants the result of a cancelled task any more.
  await task.complete(result).catch(() => {});
}
