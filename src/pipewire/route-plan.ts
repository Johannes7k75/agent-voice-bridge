import { runProgram } from '../shared/programs.ts';
import { type AudioGraph, type AudioLink, type PortPair, readAudioGraph } from './audio-graph.ts';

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
}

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

export async function applyRoute(plan: RoutePlan): Promise<void> {
  for (const pair of plan.originals) await disconnect(pair);
  for (const pair of plan.missing) await connect(pair);
}

/**
 * Puts the app's connections back. Ports are compared by serial number, so a port that belongs
 * to something new by now (for example because the call has ended) is never touched.
 */
export async function restoreRoute(plan: RoutePlan): Promise<void> {
  const graph = await readAudioGraph();
  const currentSerials = serialsByPort(graph);
  const connected = new Set(graph.links.map((link) => pairKey(link.ports)));
  const stillExists = (pair: PortPair) =>
    pair.every((port) => {
      const serial = plan.portSerials.get(port);
      return serial != null && currentSerials.get(port) === serial;
    });

  let failed = 0;
  const attempt = (change: Promise<void>) => change.catch(() => void failed++);
  for (const pair of plan.missing.filter(stillExists)) {
    if (connected.has(pairKey(pair))) await attempt(disconnect(pair));
  }
  for (const pair of plan.originals.filter(stillExists)) {
    if (!connected.has(pairKey(pair))) await attempt(connect(pair));
  }
  if (failed) throw new Error(`${failed} Audioverbindungen ließen sich nicht zurückstellen.`);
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

function pairKey(pair: PortPair): string {
  return pair.join(':');
}
