// Linux only: needs PipeWire.
import type { BridgeConfig } from '../../../config/bridge-config.ts';
import { resolveAppIdentity } from '../../../discord/app-identity.ts';
import { t } from '../../../i18n.ts';
import type { Report } from '../../../reporting/events.ts';
import { listenerReporter } from '../../../reporting/listeners.ts';
import { errorMessage } from '../../../shared/errors.ts';
import type { MuteRequest } from '../../../shared/mute-request.ts';
import { sleep } from '../../../shared/sleep.ts';
import {
  assertBridgeSinksIsolated,
  listActiveApps,
  planAppRoute,
  routableAppStreams,
} from '../pipewire/app-route.ts';
import { type AudioGraph, type AudioNode, readAudioGraph } from '../pipewire/audio-graph.ts';
import { AudioJournal, type SinkJournal } from '../pipewire/audio-journal.ts';
import { type AppSinkPair, sinkDefinitions, sinksFor } from '../pipewire/bridge-sinks.ts';
import { findListeners } from '../pipewire/listeners.ts';
import { type RoutePlan, applyRoute, isRestorable, restoreRoute } from '../pipewire/route-plan.ts';
import { VirtualSinks } from '../pipewire/virtual-sinks.ts';
import { repairBeforeCall } from './audio-leftovers.ts';
import { type BridgeOptions, BridgeProcess, type RunningBridge } from './bridge-process.ts';
import { assertNoOtherBridge } from './running-bridges.ts';

const MINUTE_MS = 60_000;
const WAIT_FOR_STREAMS_MS = 5 * MINUTE_MS;
const WAIT_INTERVAL_MS = 250;
const STREAM_CONFIRMATIONS = 2;
const ROUTE_SETTLE_MS = 300;
const CHECK_INTERVAL_MS = 250;
const TOLERATED_MISSES = 1;
const CONNECT_TIMEOUT_MS = 35_000;
const MAX_CALL_MS = 120 * MINUTE_MS;
/** Some apps close their microphone between two turns, so a short break is not the end. */
const MICROPHONE_GONE_MS = MINUTE_MS;

export interface AppModeOptions {
  profileId?: string;
  appId: string;
  /** Name of the app, if it is known already. Otherwise it is taken from its streams. */
  name?: string;
  sinks: AppSinkPair;
  devices?: { create(journal: SinkJournal): Promise<void>; remove(): Promise<void> };
}

/** Access to the running system. Tests put a stand-in here. */
export interface AppModeSystem {
  assertNoOtherBridge(): Promise<void>;
  /** Undoes what an interrupted session left behind. Never fails. */
  repairLeftovers(report: Report): Promise<void>;
  openJournal(report: Report): AudioJournal;
  readGraph(): Promise<AudioGraph>;
  applyRoute(plan: RoutePlan): Promise<void>;
  restoreRoute(plan: RoutePlan): Promise<void>;
  startBridge(options: BridgeOptions, report: Report): RunningBridge;
  sleep(ms: number): Promise<void>;
  now(): number;
}

const realSystem: AppModeSystem = {
  assertNoOtherBridge,
  repairLeftovers: (report) => repairBeforeCall(report),
  openJournal: (report) => new AudioJournal(report),
  readGraph: () => readAudioGraph(),
  applyRoute: (plan) => applyRoute(plan),
  restoreRoute: (plan) => restoreRoute(plan),
  startBridge: (options, report) => new BridgeProcess(options, report),
  sleep,
  now: Date.now,
};

/** Makes the connections of streams that are new in the graph. */
type AddRoute = (graph: AudioGraph, plan: RoutePlan) => Promise<void>;

interface Context {
  report: Report;
  signal: AbortSignal;
  system: AppModeSystem;
}

/** Returns the devices for this app: named after it, or those from the settings. */
export function assertAppModePossible(config: BridgeConfig, appId: string): AppSinkPair {
  if (config.audio.backend !== 'pipewire' && config.audio.backend !== 'pulse') {
    throw new Error(t('mode.app.soundSystemNeeded'));
  }
  return sinksFor(config.audio, appId);
}

/**
 * Routes all active and newly appearing PipeWire audio streams of the selected app through the
 * bridge virtual sinks, watches them until the call ends or the route is altered, and restores
 * everything in reverse.
 */
export async function runAppMode(
  options: AppModeOptions,
  {
    report,
    signal,
    onMute,
    system = realSystem,
  }: {
    report: Report;
    signal: AbortSignal;
    onMute?: (listener: (request: MuteRequest) => void) => void;
    system?: AppModeSystem;
  },
): Promise<void> {
  const context: Context = { report, signal, system };
  const devices = options.devices ?? new VirtualSinks(sinkDefinitions(options.sinks));
  const journal = system.openJournal(report);
  let plans: RoutePlan[] = [];
  // Noted before the change, so that even a route that fails halfway is put back. Each plan keeps
  // its own serial numbers, because a new stream may get the port ids of a closed one.
  const addRoute: AddRoute = async (graph, plan) => {
    plans = [...plans.filter((earlier) => isRestorable(graph, earlier)), plan];
    journal.setRoutes(plans);
    await system.applyRoute(plan);
  };
  let bridge: RunningBridge | undefined;
  let displayName = options.name ?? options.appId;

  try {
    await system.assertNoOtherBridge();
    await system.repairLeftovers(report);
    const initial = await waitForAppStreams(options, context);
    if (!initial) {
      report({
        type: 'message',
        level: 'info',
        text: t('mode.app.noStreams', { app: displayName }),
      });
      return;
    }
    displayName = initial.displayName;

    await system.assertNoOtherBridge();
    await devices.create(journal);

    const graph = await system.readGraph();
    const streams = routableAppStreams(graph, options.appId);
    if (!streams.length) {
      report({
        type: 'message',
        level: 'info',
        text: t('mode.app.noStreams', { app: displayName }),
      });
      return;
    }

    const plan = planAppRoute(
      graph,
      streams,
      options.sinks,
      displayName,
      new Set(streams.map((stream) => stream.id)),
    );
    await addRoute(graph, plan);
    const tracked = new Map<number, unknown>(streams.map((stream) => [stream.id, stream.serial]));

    await system.sleep(ROUTE_SETTLE_MS);
    const settled = await system.readGraph();
    if (!verifySettled(settled, options.appId, options.sinks, displayName, tracked)) {
      throw new Error(t('mode.app.routeLost', { app: displayName }));
    }
    if (signal.aborted) {
      return;
    }

    const profile = resolveAppIdentity(options.appId, displayName);
    const { sinks, profileId } = options;
    const running = system.startBridge(
      { sinks, profile, ...(profileId ? { profileId } : {}) },
      report,
    );
    bridge = running;
    onMute?.((request) => running.mute(request));
    await accompanyApp({ ...options, displayName }, tracked, addRoute, bridge, context);
  } finally {
    report({ type: 'phase', phase: 'stopping', text: t('mode.cleaningUp') });
    await bridge?.stop();
    if (await restore(plans, displayName, context)) {
      journal.routesRestored();
    }
    await devices.remove();
  }
}

async function waitForAppStreams(
  { appId, name }: AppModeOptions,
  { report, signal, system }: Context,
): Promise<{ displayName: string } | null> {
  const initialGraph = await system.readGraph();
  const initialName = name ?? resolveDisplayName(initialGraph, appId);
  report({
    type: 'phase',
    phase: 'waiting',
    text: t('mode.app.waiting', { app: initialName }),
  });

  const deadline = system.now() + WAIT_FOR_STREAMS_MS;
  let confirmations = 0;
  let graph = initialGraph;
  while (!signal.aborted && system.now() < deadline) {
    const streams = routableAppStreams(graph, appId);
    confirmations = streams.length ? confirmations + 1 : 0;
    if (confirmations >= STREAM_CONFIRMATIONS) {
      return { displayName: name ?? resolveDisplayName(graph, appId) };
    }
    await system.sleep(WAIT_INTERVAL_MS);
    if (signal.aborted) {
      break;
    }
    graph = await system.readGraph();
  }
  return null;
}

function resolveDisplayName(graph: AudioGraph, appId: string): string {
  const needle = appId.toLowerCase();
  const apps = listActiveApps(graph);
  const exact = apps.find((app) => app.id === appId);
  if (exact) {
    return exact.name;
  }
  const fallback = apps.find(
    (app) => app.id.toLowerCase() === needle || app.name.toLowerCase() === needle,
  );
  return fallback?.name ?? appId;
}

function verifySettled(
  graph: AudioGraph,
  appId: string,
  sinks: AppSinkPair,
  displayName: string,
  tracked: ReadonlyMap<number, unknown>,
): boolean {
  const current = routableAppStreams(graph, appId);
  const existing = current.filter((stream) => tracked.get(stream.id) === stream.serial);
  if (!existing.length) {
    return false;
  }
  try {
    const plan = planAppRoute(
      graph,
      existing,
      sinks,
      displayName,
      new Set(current.map((stream) => stream.id)),
    );
    return plan.missing.length === 0 && plan.originals.length === 0;
  } catch {
    return false;
  }
}

async function accompanyApp(
  { appId, sinks, displayName }: { appId: string; sinks: AppSinkPair; displayName: string },
  tracked: Map<number, unknown>,
  addRoute: AddRoute,
  bridge: RunningBridge,
  { report, signal, system }: Context,
): Promise<void> {
  const connectDeadline = system.now() + CONNECT_TIMEOUT_MS;
  const end = system.now() + MAX_CALL_MS;
  const reportListeners = listenerReporter(report);
  let misses = 0;
  /** When the app last used its microphone. An app that never does has no call to end. */
  let microphoneUsedAt: number | undefined;

  while (!signal.aborted && !bridge.hasExited && system.now() < end) {
    if (!bridge.isConnected && system.now() > connectDeadline) {
      throw new Error(t('mode.botNotReady'));
    }
    const graph = await system.readGraph();
    const current = routableAppStreams(graph, appId);
    if (current.some((node) => node.running && node.mediaClass === 'Stream/Input/Audio')) {
      microphoneUsedAt = system.now();
    } else if (
      microphoneUsedAt !== undefined &&
      system.now() - microphoneUsedAt >= MICROPHONE_GONE_MS
    ) {
      const text = t('mode.app.callEnded', { app: displayName });
      report({ type: 'message', level: 'info', text });
      return;
    }
    const currentById = new Map<number, AudioNode>(current.map((stream) => [stream.id, stream]));
    for (const [id, serial] of tracked) {
      if (currentById.get(id)?.serial !== serial) {
        tracked.delete(id);
      }
    }

    const existing: AudioNode[] = [];
    const added: AudioNode[] = [];
    for (const stream of current) {
      if (tracked.get(stream.id) === stream.serial) {
        existing.push(stream);
      } else {
        added.push(stream);
      }
    }

    const allCurrentIds = new Set(current.map((stream) => stream.id));
    reportListeners(findListeners(graph, sinks, allCurrentIds));
    let ok = true;
    try {
      if (existing.length) {
        const check = planAppRoute(graph, existing, sinks, displayName, allCurrentIds);
        ok = check.missing.length === 0 && check.originals.length === 0;
      } else {
        assertBridgeSinksIsolated(graph, sinks, new Set());
      }
      if (ok && added.length) {
        await addRoute(graph, planAppRoute(graph, added, sinks, displayName, allCurrentIds));
        for (const stream of added) {
          tracked.set(stream.id, stream.serial);
        }
      }
    } catch {
      ok = false;
    }

    misses = ok ? 0 : misses + 1;
    if (misses > TOLERATED_MISSES) {
      report({
        type: 'message',
        level: 'info',
        text: t('mode.app.routeChanged', { app: displayName }),
      });
      return;
    }
    await system.sleep(CHECK_INTERVAL_MS);
  }
}

/** Describes what an app is playing and recording, without touching or reading any audio. */
export function describeAppAudio(graph: AudioGraph, appId: string): string[] {
  const streams = routableAppStreams(graph, appId);
  return [
    t('mode.app.streams', { count: streams.length }),
    ...streams.map(
      ({ mediaClass, mediaName, running }) =>
        `${mediaClass} | ${mediaName ?? '–'} | ${running ? t('mode.app.active') : t('mode.app.inactive')}`,
    ),
  ];
}

/** Tries every plan, the newest first, and returns true if all of them were put back. */
async function restore(
  plans: readonly RoutePlan[],
  displayName: string,
  { report, system }: Context,
): Promise<boolean> {
  const problems = new Set<string>();
  for (const plan of plans.toReversed()) {
    await system.restoreRoute(plan).catch((error: unknown) => problems.add(errorMessage(error)));
  }
  if (!problems.size) {
    return true;
  }
  report({
    type: 'message',
    level: 'warning',
    text: t('mode.app.routesNotRestored', { problems: [...problems].join(' '), app: displayName }),
  });
  return false;
}
