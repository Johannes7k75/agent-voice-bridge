// Linux only: needs PipeWire.
import type { Assistant } from '../config/settings-file.ts';
import { t } from '../i18n.ts';
import type { AudioGraph } from '../pipewire/audio-graph.ts';
import { readAudioGraph } from '../pipewire/audio-graph.ts';
import { AudioJournal, type SinkJournal } from '../pipewire/audio-journal.ts';
import type { AppSinkPair } from '../pipewire/bridge-sinks.ts';
import { findListeners, listenerReporter } from '../pipewire/listeners.ts';
import { type AppCall, applyRoute, type RoutePlan, restoreRoute } from '../pipewire/route-plan.ts';
import type { Report } from '../reporting/events.ts';
import { errorMessage } from '../shared/errors.ts';
import type { MuteRequest } from '../shared/mute-request.ts';
import { sleep } from '../shared/sleep.ts';
import { repairBeforeCall } from './audio-leftovers.ts';
import { type BridgeOptions, BridgeProcess, type RunningBridge } from './bridge-process.ts';
import { assertNoOtherBridge } from './running-bridges.ts';

const MINUTE_MS = 60_000;
const WAIT_FOR_CALL_MS = 5 * MINUTE_MS;
const WAIT_INTERVAL_MS = 500;
/** The same call must be found this often in a row. */
const CALL_CONFIRMATIONS = 3;
/** The reason why no call is found must last this long before it is shown. */
const EXPLAIN_AFTER_MS = 4_000;
const ROUTE_SETTLE_MS = 300;
const CONNECT_TIMEOUT_MS = 35_000;
const MAX_CALL_MS = 120 * MINUTE_MS;

/** What differs between the assistants. The rules are different on purpose. */
export interface CallMode {
  assistant: Assistant;
  profileId?: string;
  /** Name of the app in messages. */
  appName: string;
  findCall(graph: AudioGraph): AppCall | null;
  /** Says what is missing if the app is active but no call is found. */
  explainMissingCall?(graph: AudioGraph): string | null;
  /** Plans the connections. Throws if the audio cannot be routed safely. */
  planRoute(graph: AudioGraph, call: AppCall): RoutePlan;
  isRouteIntact(graph: AudioGraph, call: AppCall, plan: RoutePlan): boolean;
  /** The devices that `planRoute` connects with the app. */
  sinks: AppSinkPair;
  /** Creates and removes them, if the mode does that itself. */
  devices?: { create(journal: SinkJournal): Promise<void>; remove(): Promise<void> };
  checkIntervalMs: number;
  /** So many failed route checks in a row are tolerated. */
  toleratedMisses: number;
  /** What to do if the app does not keep its new connections. */
  routeLostHint: string;
}

/** Access to the running system. Tests put a stand-in here. */
export interface CallModeSystem {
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

const realSystem: CallModeSystem = {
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

interface Context {
  report: Report;
  /** Aborted as soon as the user wants to stop. */
  signal: AbortSignal;
  /** Sets who is told when the user mutes the participants. */
  onMute?: (listener: (request: MuteRequest) => void) => void;
  system: CallModeSystem;
}

/**
 * Accompanies exactly one voice call: waits for it, connects its audio with the bridge, watches
 * both and finally puts everything back, in the reverse order.
 */
export async function runCallMode(
  mode: CallMode,
  {
    report,
    signal,
    onMute,
    system = realSystem,
  }: Omit<Context, 'system'> & { system?: CallModeSystem },
): Promise<void> {
  const context: Context = { report, signal, system };
  const journal = system.openJournal(report);
  let plan: RoutePlan | undefined;
  let bridge: RunningBridge | undefined;
  try {
    await system.assertNoOtherBridge();
    await system.repairLeftovers(report);
    const call = await waitForCall(mode, context);
    if (!call) {
      report({ type: 'message', level: 'info', text: t('mode.noCall', { app: mode.appName }) });
      return;
    }
    await system.assertNoOtherBridge();
    await mode.devices?.create(journal);
    plan = mode.planRoute(await system.readGraph(), call);
    journal.setRoutes([plan]);
    await system.applyRoute(plan);
    await system.sleep(ROUTE_SETTLE_MS);
    if (!mode.isRouteIntact(await system.readGraph(), call, plan)) {
      throw new Error(t('mode.routeLost', { app: mode.appName, hint: mode.routeLostHint }));
    }
    if (signal.aborted) {
      return;
    }
    const { assistant, sinks, profileId } = mode;
    const running = system.startBridge(
      { assistant, sinks, ...(profileId ? { profileId } : {}) },
      report,
    );
    bridge = running;
    onMute?.((request) => running.mute(request));
    await accompanyCall(mode, call, plan, bridge, context);
  } finally {
    report({ type: 'phase', phase: 'stopping', text: t('mode.cleaningUp') });
    await bridge?.stop();
    if (plan && (await restore(plan, mode, context))) {
      journal.routesRestored();
    }
    await mode.devices?.remove();
  }
}

/** Returns nothing if the user stopped or no clear call appeared in time. */
async function waitForCall(
  mode: CallMode,
  { report, signal, system }: Context,
): Promise<AppCall | null> {
  report({
    type: 'phase',
    phase: 'waiting',
    text: t('mode.waitingForCall', { app: mode.appName }),
  });
  const deadline = system.now() + WAIT_FOR_CALL_MS;
  let previous: AppCall | null = null;
  let confirmations = 0;
  let reason: string | null = null;
  let reasonSince = 0;
  let shownReason: string | null = null;
  while (!signal.aborted && system.now() < deadline) {
    const graph = await system.readGraph();
    const call = mode.findCall(graph);
    confirmations = call && isSameCall(call, previous) ? confirmations + 1 : 1;
    if (call && confirmations >= CALL_CONFIRMATIONS) {
      return call;
    }
    previous = call;
    const newReason = call ? null : (mode.explainMissingCall?.(graph) ?? null);
    if (newReason !== reason) {
      reason = newReason;
      reasonSince = system.now();
    } else if (reason && reason !== shownReason && system.now() - reasonSince >= EXPLAIN_AFTER_MS) {
      shownReason = reason;
      report({ type: 'message', level: 'info', text: reason });
    }
    await system.sleep(WAIT_INTERVAL_MS);
  }
  return null;
}

/** Returns as soon as the call, the bridge or the user has ended it. */
async function accompanyCall(
  mode: CallMode,
  call: AppCall,
  plan: RoutePlan,
  bridge: RunningBridge,
  { report, signal, system }: Context,
): Promise<void> {
  const connectDeadline = system.now() + CONNECT_TIMEOUT_MS;
  const end = system.now() + MAX_CALL_MS;
  const reportListeners = listenerReporter(report);
  let misses = 0;
  while (!signal.aborted && !bridge.hasExited && system.now() < end) {
    if (!bridge.isConnected && system.now() > connectDeadline) {
      throw new Error(t('mode.botNotReady'));
    }
    const graph = await system.readGraph();
    reportListeners(findListeners(graph, mode.sinks, new Set([call.outputNode, call.inputNode])));
    const intact = mode.isRouteIntact(graph, call, plan);
    misses = intact ? 0 : misses + 1;
    if (misses > mode.toleratedMisses) {
      report({
        type: 'message',
        level: 'info',
        text: t('mode.callEnded', { app: mode.appName }),
      });
      return;
    }
    await system.sleep(mode.checkIntervalMs);
  }
}

async function restore(
  plan: RoutePlan,
  mode: CallMode,
  { report, system }: Context,
): Promise<boolean> {
  try {
    await system.restoreRoute(plan);
    return true;
  } catch (error) {
    report({
      type: 'message',
      level: 'warning',
      text: t('mode.routesNotRestored', { problem: errorMessage(error), app: mode.appName }),
    });
    return false;
  }
}

export function isSameCall(call: AppCall | null, other: AppCall | null): boolean {
  return (
    call !== null &&
    other !== null &&
    call.outputSerial === other.outputSerial &&
    call.inputSerial === other.inputSerial
  );
}
