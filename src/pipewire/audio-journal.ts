import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { t } from '../i18n.ts';
import type { Report } from '../reporting/events.ts';
import { errorMessage } from '../shared/errors.ts';
import type { RoutePlan } from './route-plan.ts';

const PRIVATE_FOLDER = 0o700;
const PRIVATE_FILE = 0o600;

const pairSchema = z.tuple([z.number(), z.number()]);
const sinkSchema = z.object({
  name: z.string(),
  /** Exactly what `pactl load-module` got, as `pactl list` shows it. */
  argument: z.string(),
  server: z.number().optional(),
  /** Missing if the session ended before the answer of `pactl`. */
  moduleId: z.string().optional(),
  /** Null sinks that were there before. None of them can be the new one. */
  otherModules: z.array(z.string()),
  /** Serial number of the PipeWire node. */
  serial: z.number().optional(),
});
const routeSchema = z.object({
  server: z.number().optional(),
  desired: z.array(pairSchema),
  missing: z.array(pairSchema),
  originals: z.array(pairSchema),
  portSerials: z.array(z.tuple([z.number(), z.number()])),
});
const contentSchema = z.object({
  version: z.literal(1),
  bootId: z.string(),
  sinks: z.array(sinkSchema),
  routes: z.array(routeSchema),
});

type JournalContent = z.infer<typeof contentSchema>;
export type JournalSink = z.infer<typeof sinkSchema>;
type JournalRoute = z.infer<typeof routeSchema>;

/** What a mode notes about its audio devices. */
export type SinkJournal = Pick<
  AudioJournal,
  'planSink' | 'sinkCreated' | 'sinkFailed' | 'sinkSettled' | 'sinkRemoved'
>;

/** Where the journals are and who writes them. Tests put a stand-in here. */
export interface JournalPlace {
  folder: string;
  /** Linux describes its processes here. */
  procFolder: string;
  pid: number;
}

export function realJournalPlace(): JournalPlace {
  const base =
    process.env.XDG_STATE_HOME?.trim() || (homedir() ? join(homedir(), '.local/state') : '');
  const folder = base
    ? join(base, 'dot-voice-bridge', 'audio-sessions')
    : join(tmpdir(), `dot-voice-bridge-audio-sessions-${process.getuid?.() ?? 0}`);
  return { folder, procFolder: '/proc', pid: process.pid };
}

/**
 * Notes each change of the audio system before it is made, so that a later start can undo it if
 * this process dies. The file disappears by itself as soon as everything is undone.
 */
export class AudioJournal {
  readonly #place: JournalPlace;
  readonly #report: Report;
  #sinks: JournalSink[] = [];
  #routes: JournalRoute[] = [];
  #hasWarned = false;

  constructor(report: Report, place = realJournalPlace()) {
    this.#place = place;
    this.#report = report;
  }

  planSink(sink: Pick<JournalSink, 'name' | 'argument' | 'otherModules'>, server?: number): void {
    this.#sinks.push({ ...sink, ...(server === undefined ? {} : { server }) });
    this.#save();
  }

  sinkCreated(name: string, moduleId: string): void {
    this.#changeSink(name, { moduleId });
  }

  sinkSettled(name: string, serial: number): void {
    this.#changeSink(name, { serial });
  }

  sinkRemoved(moduleId: string): void {
    this.#sinks = this.#sinks.filter((sink) => sink.moduleId !== moduleId);
    this.#save();
  }

  /** The device was not created after all. */
  sinkFailed(name: string): void {
    this.#sinks = this.#sinks.filter((sink) => sink.name !== name);
    this.#save();
  }

  setRoutes(plans: readonly RoutePlan[]): void {
    this.#routes = plans.map(toJournalRoute);
    this.#save();
  }

  routesRestored(): void {
    this.setRoutes([]);
  }

  #changeSink(name: string, change: Partial<JournalSink>): void {
    this.#sinks = this.#sinks.map((sink) => (sink.name === name ? { ...sink, ...change } : sink));
    this.#save();
  }

  /** A call works without the journal too, so a full disk only leads to a warning. */
  #save(): void {
    try {
      this.#write();
    } catch (error) {
      if (this.#hasWarned) {
        return;
      }
      this.#hasWarned = true;
      this.#report({
        type: 'message',
        level: 'warning',
        text: t`Audio changes could not be noted (${errorMessage(error)}). After a crash they would not be undone automatically.`,
      });
    }
  }

  #write(): void {
    const { folder, procFolder, pid } = this.#place;
    const startTime = processStartTime(pid, procFolder);
    if (!startTime) {
      throw new Error('/proc');
    }
    const path = join(folder, `${pid}-${startTime}.json`);
    if (!this.#sinks.length && !this.#routes.length) {
      return rmSync(path, { force: true });
    }
    const content: JournalContent = {
      version: 1,
      bootId: readBootId(procFolder),
      sinks: this.#sinks,
      routes: this.#routes,
    };
    mkdirSync(folder, { recursive: true, mode: PRIVATE_FOLDER });
    chmodSync(folder, PRIVATE_FOLDER);
    // Replaced in one step, so that a crash never leaves half a journal.
    const temporaryPath = `${path}.tmp`;
    writeFileSync(temporaryPath, JSON.stringify(content), { mode: PRIVATE_FILE });
    renameSync(temporaryPath, path);
  }
}

/** The journal of a process that is gone. */
export interface AbandonedJournal {
  path: string;
  /** Nothing if there is nothing to undo any more: from before a restart, or unreadable. */
  content?: { sinks: JournalSink[]; routes: RoutePlan[] };
}

/** Finds the journals whose writers are gone, the newest first. Changes nothing. */
export function readAbandonedJournals({ folder, procFolder }: JournalPlace): AbandonedJournal[] {
  const journals: (AbandonedJournal & { startTime: number })[] = [];
  for (const file of listFiles(folder)) {
    const writer = /^(\d+)-(\d+)\.json(?:\.tmp)?$/.exec(file);
    if (!writer) {
      continue;
    }
    const startTime = writer[2] ?? '';
    if (isProcessAlive(Number(writer[1]), startTime, procFolder)) {
      continue;
    }
    const path = join(folder, file);
    const content = file.endsWith('.tmp') ? undefined : readContent(path, procFolder);
    journals.push({ path, startTime: Number(startTime), ...(content ? { content } : {}) });
  }
  return journals.sort((a, b) => b.startTime - a.startTime);
}

function readContent(path: string, procFolder: string): AbandonedJournal['content'] {
  const bootId = readBootId(procFolder);
  try {
    const content = contentSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
    if (content.bootId !== bootId) {
      return undefined;
    }
    return { sinks: content.sinks, routes: content.routes.map(toRoutePlan) };
  } catch {
    return undefined;
  }
}

function listFiles(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

function toJournalRoute(plan: RoutePlan): JournalRoute {
  const { server, desired, missing, originals } = plan;
  const ports = new Set([...desired, ...missing, ...originals].flat());
  return {
    ...(server === undefined ? {} : { server }),
    desired: desired.map(([output, input]) => [output, input]),
    missing: missing.map(([output, input]) => [output, input]),
    originals: originals.map(([output, input]) => [output, input]),
    portSerials: [...ports].flatMap((port): [number, number][] => {
      const serial = plan.portSerials.get(port);
      return typeof serial === 'number' ? [[port, serial]] : [];
    }),
  };
}

function toRoutePlan({ server, portSerials, ...pairs }: JournalRoute): RoutePlan {
  return { ...pairs, server, portSerials: new Map(portSerials) };
}

/** Another one after each start of the computer. */
function readBootId(procFolder: string): string {
  return readFileSync(join(procFolder, 'sys/kernel/random/boot_id'), 'utf8').trim();
}

/** Process ids are used again, but never with the same start time. */
function isProcessAlive(pid: number, startTime: string, procFolder: string): boolean {
  try {
    return processStartTime(pid, procFolder) === startTime;
  } catch {
    // Rather leave something behind than disturb a running call.
    return true;
  }
}

/** Returns nothing if the process has ended, even if its parent has not noticed that yet. */
function processStartTime(pid: number, procFolder: string): string | undefined {
  let status: string;
  try {
    status = readFileSync(join(procFolder, String(pid), 'stat'), 'utf8');
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ESRCH') {
      return undefined;
    }
    throw error;
  }
  // The program name before the last bracket may contain spaces and brackets itself.
  const fields = status.slice(status.lastIndexOf(')') + 2).split(' ');
  const [state] = fields;
  const startTime = fields[19];
  if (!state || !startTime) {
    throw new Error(`/proc/${pid}/stat`);
  }
  return state === 'Z' || state === 'X' ? undefined : startTime;
}
