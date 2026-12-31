import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { t } from '../i18n.ts';
import type { AudioGraph } from '../pipewire/audio-graph.ts';
import {
  type AbandonedJournal,
  type JournalPlace,
  readAbandonedJournals,
  realJournalPlace,
} from '../pipewire/audio-journal.ts';
import {
  type LinkSystem,
  planRestoration,
  realLinkSystem,
  restoreRoute,
  withoutMovedStreams,
} from '../pipewire/route-plan.ts';
import {
  findOwnModule,
  listNullSinks,
  type NullSinkModule,
  realSinkSystem,
  type SinkSystem,
} from '../pipewire/virtual-sinks.ts';
import type { Report } from '../reporting/events.ts';
import { errorMessage } from '../shared/errors.ts';
import { sleep } from '../shared/sleep.ts';
import { assertNoOtherBridge } from './running-bridges.ts';

const LOCK_TIMEOUT_MS = 10_000;
const LOCK_INTERVAL_MS = 100;

/** What an interrupted session left behind. */
export interface Leftovers {
  /** Audio devices to remove. */
  devices: number;
  /** Connections to remove or to put back. */
  links: number;
  /** Another bridge is running, so nothing may be changed now. */
  busy: boolean;
}

export interface RepairResult extends Leftovers {
  /** True if there was something and all of it is undone. */
  repaired: boolean;
  /** Why something is still left. */
  problem?: string;
}

/** Access to the running system. Tests put a stand-in here. */
export interface LeftoverSystem extends LinkSystem, SinkSystem {
  place: JournalPlace;
  assertNoOtherBridge(): Promise<void>;
  /** Never lets two repairs run at the same time. */
  withLock<T>(work: () => Promise<T>): Promise<T>;
}

function realSystem(): LeftoverSystem {
  const place = realJournalPlace();
  return {
    ...realLinkSystem,
    ...realSinkSystem,
    place,
    assertNoOtherBridge,
    withLock: (work) => withRepairLock(place.folder, work),
  };
}

/** Looks for leftovers of sessions that could not clean up. Changes nothing. */
export async function findLeftovers(system = realSystem()): Promise<Leftovers> {
  const leftovers = await count(readAbandonedJournals(system.place), system);
  const isFound = leftovers.devices + leftovers.links > 0;
  return { ...leftovers, busy: isFound && (await isOtherBridgeRunning(system)) };
}

/**
 * Undoes what is left of earlier sessions. A journal stays until all of its changes are undone.
 */
export async function repairLeftovers(system = realSystem()): Promise<RepairResult> {
  if (!readAbandonedJournals(system.place).length) {
    return { devices: 0, links: 0, busy: false, repaired: false };
  }
  // A mode that starts now waits for the lock, one that runs already is noticed inside.
  return system.withLock(async () => {
    const journals = readAbandonedJournals(system.place);
    const found = await count(journals, system);
    if (await isOtherBridgeRunning(system)) {
      return { ...found, busy: true, repaired: false };
    }
    const problems: string[] = [];
    for (const journal of journals) {
      const journalProblems = await undo(journal, system);
      if (!journalProblems.length) {
        rmSync(journal.path, { force: true });
      }
      problems.push(...journalProblems);
    }
    return {
      ...found,
      busy: false,
      repaired: found.devices + found.links > 0 && !problems.length,
      ...(problems.length ? { problem: problems.join(' ') } : {}),
    };
  });
}

/** For the start of a mode. A failed repair never prevents the call. */
export async function repairBeforeCall(
  report: Report,
  repair: () => Promise<RepairResult> = repairLeftovers,
): Promise<void> {
  let problem: string | undefined;
  try {
    const result = await repair();
    problem = result.problem;
    if (result.repaired) {
      report({
        type: 'message',
        level: 'info',
        text: t`Cleaned up after an interrupted session. Audio devices removed: ${result.devices}, connections restored: ${result.links}.`,
      });
    }
  } catch (error) {
    problem = errorMessage(error);
  }
  if (problem) {
    report({
      type: 'message',
      level: 'warning',
      text: t`Leftovers of an interrupted session could not be cleaned up completely (${problem}). The next start tries again.`,
    });
  }
}

/** One line for the settings window. */
export function describeLeftovers(result: Leftovers & Partial<RepairResult>): string {
  const { devices, links, busy, repaired = false, problem } = result;
  return JSON.stringify({ found: devices + links, devices, links, busy, repaired, problem });
}

async function count(
  journals: readonly AbandonedJournal[],
  system: LeftoverSystem,
): Promise<Leftovers> {
  const devices = new Set<string>();
  const links = new Set<string>();
  if (journals.some(({ content }) => content)) {
    const { graph, modules } = await readState(system);
    for (const { content } of journals) {
      for (const sink of content?.sinks ?? []) {
        const moduleId = findOwnModule(sink, graph, modules);
        if (moduleId) {
          devices.add(moduleId);
        }
      }
      for (const plan of content?.routes ?? []) {
        const { disconnect, connect } = planRestoration(graph, withoutMovedStreams(graph, plan));
        for (const pair of [...disconnect, ...connect]) {
          links.add(pair.join(':'));
        }
      }
    }
  }
  return { devices: devices.size, links: links.size, busy: false };
}

/** Undoes everything in the reverse order and returns what went wrong. */
async function undo({ content }: AbandonedJournal, system: LeftoverSystem): Promise<string[]> {
  const problems: string[] = [];
  const attempt = async (step: Promise<unknown>) => {
    await step.catch((error: unknown) => problems.push(errorMessage(error)));
  };
  for (const plan of content?.routes.toReversed() ?? []) {
    const { graph } = await readState(system);
    await attempt(restoreRoute(withoutMovedStreams(graph, plan), system));
  }
  for (const sink of content?.sinks.toReversed() ?? []) {
    const { graph, modules } = await readState(system);
    const moduleId = findOwnModule(sink, graph, modules);
    if (moduleId) {
      await attempt(system.pactl('unload-module', moduleId));
    }
  }
  return problems;
}

async function readState(
  system: LeftoverSystem,
): Promise<{ graph: AudioGraph; modules: NullSinkModule[] }> {
  const graph = await system.readGraph();
  // An empty answer must not look as if everything was gone already.
  if (graph.server === undefined) {
    throw new Error(t`PipeWire did not describe itself completely.`);
  }
  return { graph, modules: await listNullSinks(system) };
}

async function isOtherBridgeRunning(system: LeftoverSystem): Promise<boolean> {
  return system.assertNoOtherBridge().then(
    () => false,
    () => true,
  );
}

/**
 * An abstract Unix socket exists only once and disappears with its process, so a crash can never
 * leave the lock behind.
 */
export async function withRepairLock<T>(
  folder: string,
  work: () => Promise<T>,
  timeoutMs = LOCK_TIMEOUT_MS,
): Promise<T> {
  const folderId = createHash('sha256').update(folder).digest('hex').slice(0, 16);
  const path = `\0dot-voice-bridge-repair-${process.getuid?.() ?? 0}-${folderId}`;
  const deadline = Date.now() + timeoutMs;
  let lock = await tryListen(path);
  while (!lock) {
    if (Date.now() >= deadline) {
      throw new Error(t`Another cleanup is still running.`);
    }
    await sleep(LOCK_INTERVAL_MS);
    lock = await tryListen(path);
  }
  const held = lock;
  try {
    return await work();
  } finally {
    await new Promise((resolve) => held.close(resolve));
  }
}

function tryListen(path: string): Promise<Server | null> {
  return new Promise((resolve, reject) => {
    const server = createServer((socket) => socket.destroy());
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') {
        resolve(null);
      } else {
        reject(error);
      }
    });
    server.listen({ path }, () => resolve(server));
  });
}
