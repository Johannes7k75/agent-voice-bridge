import { expect, test } from 'bun:test';
import { appSinks } from '../../src/pipewire/bridge-sinks.ts';
import {
  claudeStreams,
  findClaudeCall,
  isClaudeRouteIntact,
  planClaudeRoute,
} from '../../src/pipewire/claude-route.ts';
import type { AppCall } from '../../src/pipewire/route-plan.ts';
import {
  client,
  graphOf,
  link,
  node,
  type NodeOptions,
  plasmaMeter,
  port,
  sink,
  stereoPorts,
} from '../support/pipewire.ts';

const SINKS = appSinks('claude');
const output = (id: number, binary: string, options: NodeOptions = {}) =>
  node(id, `${binary} output`, {
    mediaClass: 'Stream/Output/Audio',
    mediaName: 'Playback',
    binary,
    ...options,
  });
const input = (id: number, binary: string, options: NodeOptions = {}) =>
  node(id, `${binary} input`, {
    mediaClass: 'Stream/Input/Audio',
    mediaName: 'RecordStream',
    binary,
    ...options,
  });

const claude = [output(1, 'claude-desktop'), input(2, 'claude-desktop')];
const others = [
  sink(3, 'claude_bridge_out'),
  sink(4, 'claude_bridge_in'),
  sink(5, 'Speakers'),
  node(6, 'Microphone', { mediaClass: 'Audio/Source' }),
  output(7, 'Discord'),
  input(8, 'Discord'),
  output(9, 'ChatGPT'),
  input(10, 'ChatGPT'),
];
const nodes = [...claude, ...others];
const microphonePorts = stereoPorts([12, 13], 2, 'in');
const otherPorts = [
  ...stereoPorts([10, 11], 1, 'out'),
  ...stereoPorts([14, 15], 3, 'in'),
  ...stereoPorts([16, 17], 4, 'out'),
  ...stereoPorts([18, 19], 5, 'in'),
  ...stereoPorts([20, 21], 6, 'out'),
];
const ports = [...microphonePorts, ...otherPorts];
const discordLinks = [link(7, 5, 70, 18), link(6, 8, 20, 80)];
const usualLinks = [
  link(1, 5, 10, 18),
  link(1, 5, 11, 19),
  link(6, 2, 20, 12),
  link(6, 2, 21, 13),
  ...discordLinks,
];
const bridgeLinks = [
  link(1, 3, 10, 14),
  link(1, 3, 11, 15),
  link(4, 2, 16, 12),
  link(4, 2, 17, 13),
  ...discordLinks,
];

const usual = graphOf(nodes, ports, usualLinks);
const call = findClaudeCall(usual) as AppCall;

test('only one clear, active call of Claude Desktop counts', () => {
  expect(claudeStreams(usual)).toHaveLength(2);
  expect(call).toMatchObject({ outputNode: 1, inputNode: 2 });
  expect(findClaudeCall(graphOf(others))).toBeNull();
  expect(findClaudeCall(graphOf(nodes, [input(12, 'claude-desktop')]))).toBeNull();
  const muted = [output(1, 'claude-desktop'), input(2, 'claude-desktop', { state: 'idle' })];
  expect(findClaudeCall(graphOf(muted, others))).toBeNull();
});

test('only the streams of Claude are moved', () => {
  const plan = planClaudeRoute(usual, call, SINKS);
  expect(plan.originals).toEqual([
    [10, 18],
    [11, 19],
    [20, 12],
    [21, 13],
  ]);
  expect(plan.missing).toHaveLength(4);
});

test('others may listen to the devices, but nothing foreign may play into them', () => {
  const plan = planClaudeRoute(usual, call, SINKS);
  const isIntact = (...more: Parameters<typeof graphOf>) =>
    isClaudeRouteIntact(graphOf(nodes, ports, bridgeLinks, ...more), call, plan, SINKS);
  expect(isIntact()).toBe(true);
  const mixer = node(11, 'nativecast-mixer-123', { mediaClass: 'Audio/Sink/Internal' });
  // Discord plays into Claude's voice, Claude plays into another device or that of another call.
  expect(isIntact([link(7, 3, 70, 14)])).toBe(false);
  expect(isIntact([link(1, 5, 10, 18)])).toBe(false);
  expect(isIntact([sink(12, 'firefox_bridge_in'), link(1, 12, 10, 90)])).toBe(false);
  // Sound from the mixer must never reach the microphone of Claude.
  expect(isIntact([mixer, link(11, 2, 82, 12)])).toBe(false);
  expect(isIntact([mixer, link(11, 4, 82, 16)])).toBe(false);
  // A mixer records Claude's voice, Discord records the participants. Both only listen.
  expect(isIntact([mixer, link(1, 11, 10, 81)])).toBe(true);
  expect(isIntact([link(4, 8, 16, 80)])).toBe(true);
  // Meters only see how loud it is, on both devices and on Claude's own voice.
  const meters = [link(1, 12, 10, 90), link(3, 12, 14, 90), link(4, 12, 16, 90)];
  expect(isIntact([plasmaMeter(12)], meters)).toBe(true);
});

test('the call ends with its microphone, but silence of the voice is normal', () => {
  const plan = planClaudeRoute(usual, call, SINKS);
  const withoutMicrophone = graphOf(claude.slice(0, 1), others, ports, bridgeLinks);
  expect(isClaudeRouteIntact(withoutMicrophone, call, plan, SINKS)).toBe(false);
  const silent = [output(1, 'claude-desktop', { state: 'idle' }), input(2, 'claude-desktop')];
  expect(isClaudeRouteIntact(graphOf(silent, others, ports, bridgeLinks), call, plan, SINKS)).toBe(
    true,
  );
});

test('a mono microphone gets the left side', () => {
  const monoPorts = [port(12, 2, 'in', 'MONO'), ...otherPorts];
  const monoLinks = usualLinks.filter(({ info }) => info?.['input-port-id'] !== 13);
  const plan = planClaudeRoute(graphOf(nodes, monoPorts, monoLinks), call, SINKS);
  expect(plan.missing).toHaveLength(3);
  expect(plan.desired).toContainEqual([16, 12]);
  expect(plan.desired.some(([from]) => from === 17)).toBe(false);
});

test('Claude is also recognized by its PipeWire client', () => {
  const { binary: _, ...anonymous } = { binary: '', mediaClass: 'Stream/Output/Audio' };
  const stream = node(1, 'Claude', { ...anonymous, clientId: 99 });
  expect(claudeStreams(graphOf([client(99, 'claude-desktop'), stream]))).toHaveLength(1);
  expect(claudeStreams(graphOf([client(99, 'chrome'), stream]))).toHaveLength(0);
});
