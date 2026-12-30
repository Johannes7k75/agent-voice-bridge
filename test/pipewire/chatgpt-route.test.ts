import { expect, test } from 'bun:test';
import {
  findChatGptCall,
  isChatGptRouteIntact,
  planChatGptRoute,
} from '../../src/pipewire/chatgpt-route.ts';
import type { AppCall } from '../../src/pipewire/route-plan.ts';
import { graphOf, link, node, sink, stereoPorts } from '../support/pipewire.ts';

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
  sink(3, 'dot_bridge_out'),
  sink(4, 'dot_bridge_in'),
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
  const plan = planChatGptRoute(usual, call);
  expect(plan.originals).toHaveLength(4);
  expect(plan.missing).toHaveLength(4);
  expect(isChatGptRouteIntact(bridged, call, plan)).toBe(true);
  expect(isChatGptRouteIntact(usual, call, plan)).toBe(false);

  const withoutMicrophone = nodes.filter(({ id }) => id !== 2);
  const ended = graphOf(withoutMicrophone, ports, bridgeLinks);
  expect(isChatGptRouteIntact(ended, call, plan)).toBe(false);
});

test('somebody sharing the audio prevents the start and stops a running bridge', () => {
  const plan = planChatGptRoute(usual, call);
  const sharing = [sink(7, 'nativecast-mixer'), link(1, 7, 10, 91)];
  expect(() => planChatGptRoute(graphOf(nodes, ports, usualLinks, sharing), call)).toThrow(
    'Audiofreigabe',
  );
  const tapped = graphOf(nodes, ports, bridgeLinks, sharing);
  expect(isChatGptRouteIntact(tapped, call, plan)).toBe(false);
});

test('a level meter may listen', () => {
  const plan = planChatGptRoute(usual, call);
  const meter = node(8, 'PulseAudio Volume Control', { mediaClass: 'Stream/Input/Audio' });
  const measured = graphOf(nodes, ports, bridgeLinks, [meter, link(1, 8, 10, 92)]);
  expect(isChatGptRouteIntact(measured, call, plan)).toBe(true);
});
