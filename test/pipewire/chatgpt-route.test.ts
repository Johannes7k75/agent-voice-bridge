import { expect, test } from 'bun:test';
import { appSinks } from '../../src/pipewire/bridge-sinks.ts';
import {
  explainMissingChatGptCall,
  findChatGptCall,
  isChatGptRouteIntact,
  planChatGptRoute,
} from '../../src/pipewire/chatgpt-route.ts';
import type { AppCall } from '../../src/pipewire/route-plan.ts';
import { graphOf, link, node, sink, stereoPorts } from '../support/pipewire.ts';

const SINKS = appSinks('chatgpt');
const voice = node(1, 'ChatGPT', {
  mediaClass: 'Stream/Output/Audio',
  mediaName: 'pipetron Playback',
  binary: 'ChatGPT',
  appName: 'ChatGPT',
});
const microphone = (state: 'running' | 'idle' = 'running') =>
  node(2, 'Chromium input', {
    mediaClass: 'Stream/Input/Audio',
    mediaName: 'RecordStream',
    binary: 'ChatGPT',
    appName: 'Chromium input',
    state,
  });
const devices = [
  sink(3, 'chatgpt_bridge_out'),
  sink(4, 'chatgpt_bridge_in'),
  sink(5, 'Speakers'),
  node(6, 'Microphone', { mediaClass: 'Audio/Source' }),
];
const nodes = [voice, microphone(), ...devices];
const ports = [
  ...stereoPorts([10, 11], 1, 'out'),
  ...stereoPorts([12, 13], 2, 'in'),
  ...stereoPorts([14, 15], 3, 'in'),
  ...stereoPorts([16, 17], 4, 'out'),
  ...stereoPorts([18, 19], 5, 'in'),
  ...stereoPorts([20, 21], 6, 'out'),
];
const usualLinks = [link(1, 5, 10, 18), link(1, 5, 11, 19), link(6, 2, 20, 12), link(6, 2, 21, 13)];
const bridgeLinks = [
  link(1, 3, 10, 14),
  link(1, 3, 11, 15),
  link(4, 2, 16, 12),
  link(4, 2, 17, 13),
];

const usual = graphOf(nodes, ports, usualLinks);
const bridged = graphOf(nodes, ports, bridgeLinks);
const call = findChatGptCall(usual) as AppCall;

test('only one clear, active call counts, and a plain recording is not enough', () => {
  expect(call).toMatchObject({ outputNode: 1, inputNode: 2 });
  expect(findChatGptCall(graphOf([microphone()]))).toBeNull();
  expect(findChatGptCall(graphOf([voice, microphone('idle')]))).toBeNull();
  expect(findChatGptCall(graphOf(nodes, [{ ...voice, id: 7 }]))).toBeNull();
});

test('exactly four connections are replaced, and changes or the end of the call are noticed', () => {
  const plan = planChatGptRoute(usual, call, SINKS);
  expect(plan.originals).toHaveLength(4);
  expect(plan.missing).toHaveLength(4);
  expect(isChatGptRouteIntact(bridged, call, plan, SINKS)).toBe(true);
  expect(isChatGptRouteIntact(usual, call, plan, SINKS)).toBe(false);

  const withoutMicrophone = nodes.filter(({ id }) => id !== 2);
  const ended = graphOf(withoutMicrophone, ports, bridgeLinks);
  expect(isChatGptRouteIntact(ended, call, plan, SINKS)).toBe(false);
});

test('somebody sharing the audio neither prevents the start nor stops a running bridge', () => {
  const plan = planChatGptRoute(usual, call, SINKS);
  const sharing = [sink(7, 'nativecast-mixer'), link(1, 7, 10, 91)];
  const shared = planChatGptRoute(graphOf(nodes, ports, usualLinks, sharing), call, SINKS);
  // The sharing program keeps its own connection.
  expect(shared.originals).toEqual(plan.originals);
  const tapped = graphOf(nodes, ports, bridgeLinks, sharing);
  expect(isChatGptRouteIntact(tapped, call, plan, SINKS)).toBe(true);
});

test('a level meter may listen', () => {
  const plan = planChatGptRoute(usual, call, SINKS);
  const meter = node(8, 'PulseAudio Volume Control', { mediaClass: 'Stream/Input/Audio' });
  const measured = graphOf(nodes, ports, bridgeLinks, [meter, link(1, 8, 10, 92)]);
  expect(isChatGptRouteIntact(measured, call, plan, SINKS)).toBe(true);
});

/** A stream of the app and the copy of it that pipetron plays. */
const mirrored = (id: number, state: 'running' | 'idle') => [
  node(id, 'Chromium', {
    mediaClass: 'Stream/Output/Audio',
    mediaName: 'Playback',
    binary: 'ChatGPT',
    state,
  }),
  node(id + 1, 'ChatGPT', {
    mediaClass: 'Stream/Output/Audio',
    mediaName: 'pipetron Playback',
    binary: 'ChatGPT',
    group: `ChatGPT-${id}`,
  }),
];

test('the copy of a paused stream does not hide the call', () => {
  const graph = graphOf([microphone()], mirrored(30, 'idle'), mirrored(40, 'running'));
  expect(findChatGptCall(graph)).toMatchObject({ outputNode: 41, inputNode: 2 });
  const both = graphOf([microphone()], mirrored(30, 'running'), mirrored(40, 'running'));
  expect(findChatGptCall(both)).toBeNull();
});

test('another sound of the app does not end the call, a new microphone does', () => {
  const plan = planChatGptRoute(usual, call, SINKS);
  const withSound = graphOf(nodes, ports, bridgeLinks, mirrored(30, 'running'));
  expect(isChatGptRouteIntact(withSound, call, plan, SINKS)).toBe(true);
  expect(isChatGptRouteIntact(withSound, { ...call, inputSerial: 9 }, plan, SINKS)).toBe(false);
});

test('it says what is missing for a call', () => {
  const explain = (...parts: Parameters<typeof graphOf>) =>
    explainMissingChatGptCall(graphOf(...parts));
  expect(explain([])).toBeNull();
  expect(explain(mirrored(30, 'running'))).toContain('not using a microphone');
  expect(explain([microphone()], mirrored(30, 'idle'))).toContain('not playing audio');
  expect(explain([microphone()], mirrored(30, 'running'), mirrored(40, 'running'))).toContain(
    'multiple audio streams',
  );
});
