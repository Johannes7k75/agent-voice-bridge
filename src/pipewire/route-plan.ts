// Linux only: needs PipeWire.
import { t } from '../i18n.ts';
import { runProgram } from '../shared/programs.ts';
import {
  type AudioGraph,
  type AudioLink,
  type AudioNode,
  isLevelMeter,
  isListener,
  type PortPair,
  readAudioGraph,
} from './audio-graph.ts';

/** The two audio streams of the assistant app during a voice call. */
export interface AppCall {
  outputNode: number;
  inputNode: number;
  outputSerial: unknown;
  inputSerial: unknown;
}

export interface RoutePlan {
  /** All connections the call needs while the bridge is running. */
  desired: PortPair[];
  /** Those of them that do not exist yet. */
  missing: PortPair[];
  /** The app's own connections, to be replaced now and restored afterwards. */
  originals: PortPair[];
  portSerials: ReadonlyMap<number, unknown>;
  /** The PipeWire session that the ids and serial numbers belong to. */
  server?: number | undefined;
}

/** Access to the running system. Tests put a stand-in here. */
export interface LinkSystem {
  readGraph(): Promise<AudioGraph>;
  connect(pair: PortPair): Promise<void>;
  disconnect(pair: PortPair): Promise<void>;
}

export const realLinkSystem: LinkSystem = {
  readGraph: () => readAudioGraph(),
  connect,
  disconnect,
};

/** Decides about a connection that is not part of the plan. Throws if it must not exist at all. */
export type LinkRule = (link: AudioLink) => 'replace' | 'ignore';

export function createRoutePlan(
  graph: AudioGraph,
  desired: PortPair[],
  judgeLink: LinkRule,
): RoutePlan {
  const wanted = new Set(desired.map(pairKey));
  const existing = new Set(graph.links.map((link) => pairKey(link.ports)));
  const originals = graph.links
    .filter((link) => !wanted.has(pairKey(link.ports)))
    .filter((link) => judgeLink(link) === 'replace')
    .map((link) => link.ports);
  return {
    desired,
    missing: desired.filter((pair) => !existing.has(pairKey(pair))),
    originals,
    portSerials: serialsByPort(graph),
    server: graph.server,
  };
}

/** True if a fresh plan has nothing left to do and wants the same connections as before. */
export function isFulfilled(fresh: RoutePlan, plan: RoutePlan): boolean {
  const planned = new Set(plan.desired.map(pairKey));
  return (
    fresh.missing.length === 0 &&
    fresh.originals.length === 0 &&
    fresh.desired.length === plan.desired.length &&
    fresh.desired.every((pair) => planned.has(pairKey(pair)))
  );
}

export async function applyRoute(
  plan: RoutePlan,
  system: LinkSystem = realLinkSystem,
): Promise<void> {
  for (const pair of plan.originals) {
    await system.disconnect(pair);
  }
  for (const pair of plan.missing) {
    await system.connect(pair);
  }
}

/** What is still to be done to put the app's connections back. */
export interface RouteRestoration {
  disconnect: PortPair[];
  connect: PortPair[];
}

/**
 * Ports are compared by serial number, so a port that belongs to something new by now (for example
 * because the call has ended) is never touched. After a restart of PipeWire no port is the same.
 */
export function planRestoration(graph: AudioGraph, plan: RoutePlan): RouteRestoration {
  if (plan.server !== graph.server) {
    return { disconnect: [], connect: [] };
  }
  const stillExists = existingPairs(graph, plan);
  const connected = new Set(graph.links.map((link) => pairKey(link.ports)));
  return {
    disconnect: plan.missing.filter((pair) => stillExists(pair) && connected.has(pairKey(pair))),
    connect: plan.originals.filter((pair) => stillExists(pair) && !connected.has(pairKey(pair))),
  };
}

/** False once all streams of the plan are closed, so that there is nothing left to put back. */
export function isRestorable(graph: AudioGraph, plan: RoutePlan): boolean {
  // An incomplete answer says nothing.
  if (graph.server === undefined) {
    return true;
  }
  return (
    plan.server === graph.server &&
    [...plan.missing, ...plan.originals].some(existingPairs(graph, plan))
  );
}

/** Puts the app's connections back. */
export async function restoreRoute(
  plan: RoutePlan,
  system: LinkSystem = realLinkSystem,
): Promise<void> {
  const graph = await system.readGraph();
  // An empty answer must not look as if everything was gone already.
  if (plan.server !== undefined && graph.server === undefined) {
    throw new Error(t('leftovers.incompleteGraph'));
  }
  const restoration = planRestoration(graph, plan);
  let failed = 0;
  const attempt = (change: Promise<void>) => change.catch(() => void failed++);
  for (const pair of restoration.disconnect) {
    await attempt(system.disconnect(pair));
  }
  for (const pair of restoration.connect) {
    await attempt(system.connect(pair));
  }
  if (failed) {
    throw new Error(t('route.notRestored', { count: failed }));
  }
}

/**
 * Leaves out the original connections of streams that were moved elsewhere since the plan was
 * made, by the user or the system. Otherwise they would play in two places.
 */
export function withoutMovedStreams(graph: AudioGraph, plan: RoutePlan): RoutePlan {
  const appPorts = new Set(plan.desired.flat());
  const desired = new Set(plan.desired.map(pairKey));
  const originals = new Set(plan.originals.map(pairKey));
  const isPassive = (node?: AudioNode) => isLevelMeter(node) || isListener(node);
  const wasMoved = (port: number) => {
    const links = graph.links.filter(
      ({ ports, toNode }) =>
        ports[1] === port || (ports[0] === port && !isPassive(graph.node(toNode))),
    );
    const isStillRouted = links.some((link) => desired.has(pairKey(link.ports)));
    return !isStillRouted && links.some((link) => !originals.has(pairKey(link.ports)));
  };
  return {
    ...plan,
    originals: plan.originals.filter(
      (pair) => !pair.some((port) => appPorts.has(port) && wasMoved(port)),
    ),
  };
}

async function connect([output, input]: PortPair): Promise<void> {
  await runProgram('pw-link', ['-L', String(output), String(input)]);
}

async function disconnect([output, input]: PortPair): Promise<void> {
  await runProgram('pw-link', ['-d', String(output), String(input)]);
}

function serialsByPort(graph: AudioGraph): Map<number, unknown> {
  return new Map(graph.ports.map((port) => [port.id, port.serial]));
}

function existingPairs(graph: AudioGraph, plan: RoutePlan): (pair: PortPair) => boolean {
  const currentSerials = serialsByPort(graph);
  return (pair) =>
    pair.every((port) => {
      const serial = plan.portSerials.get(port);
      return serial != null && currentSerials.get(port) === serial;
    });
}

function pairKey(pair: PortPair): string {
  return pair.join(':');
}
