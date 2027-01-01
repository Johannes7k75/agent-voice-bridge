import { expect, test } from 'bun:test';
import {
  assertBridgeSinksIsolated,
  listActiveApps,
  planAppRoute,
  routableAppStreams,
} from '../../../../src/platform/linux/pipewire/app-route.ts';
import {
  client,
  graphOf,
  link,
  node,
  type NodeOptions,
  port,
  sink,
  stereoPorts,
} from '../../../support/pipewire.ts';

const sinks = { output: 'dot_bridge_out', microphone: 'dot_bridge_in' };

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

const bridgeDevices = [
  sink(100, sinks.output),
  sink(101, sinks.microphone),
  sink(102, 'Speakers'),
  node(103, 'Microphone', { mediaClass: 'Audio/Source' }),
];

const bridgePorts = [
  ...stereoPorts([200, 201], 100, 'in'),
  ...stereoPorts([202, 203], 101, 'out'),
  ...stereoPorts([204, 205], 102, 'in'),
  ...stereoPorts([206, 207], 103, 'out'),
];

test('groups Electron playback and Chromium input streams under one binary id and picks a non-generic name', () => {
  const graph = graphOf([
    output(1, 'antigravity', { appName: 'Antigravity', state: 'running' }),
    input(2, 'antigravity', { appName: 'Chromium input', state: 'running' }),
    output(3, 'firefox', { appName: 'Firefox', state: 'running' }),
    output(4, 'vlc', { appName: 'VLC', state: 'idle' }),
    node(5, 'PulseAudio Volume Control', {
      mediaClass: 'Stream/Input/Audio',
      binary: 'pavucontrol',
    }),
    node(6, 'dot_voice_bridge_capture', {
      mediaClass: 'Stream/Input/Audio',
      appName: 'DotVoiceBridgeCapture',
    }),
    node(7, 'dot_voice_bridge_playback', {
      mediaClass: 'Stream/Output/Audio',
      appName: 'Discord Dot Voice Bridge',
    }),
    node(8, 'DotVoiceBridgeCapture', { mediaClass: 'Stream/Input/Audio' }),
    node(9, 'chromium-electron', {
      mediaClass: 'Stream/Output/Audio',
      appName: 'Chromium',
      binary: 'my-electron-app',
      state: 'running',
    }),
  ]);

  expect(listActiveApps(graph)).toEqual([
    {
      id: 'antigravity',
      name: 'Antigravity',
      hasOutput: true,
      hasInput: true,
      running: true,
    },
    {
      id: 'firefox',
      name: 'Firefox',
      hasOutput: true,
      hasInput: false,
      running: true,
    },
    {
      id: 'my-electron-app',
      name: 'my-electron-app',
      hasOutput: true,
      hasInput: false,
      running: true,
    },
    {
      id: 'vlc',
      name: 'VLC',
      hasOutput: true,
      hasInput: false,
      running: false,
    },
  ]);
});

test('uses client metadata fallback, disambiguates duplicate names, and skips portless streams', () => {
  const graph = graphOf(
    [
      client(50, 'app-one'),
      client(51, 'app-two'),
      node(1, 'stream-1', {
        mediaClass: 'Stream/Output/Audio',
        appName: 'Shared Name',
        clientId: 50,
      }),
      node(2, 'stream-2', {
        mediaClass: 'Stream/Output/Audio',
        appName: 'Shared Name',
        clientId: 51,
      }),
      node(3, 'no-binary', {
        mediaClass: 'Stream/Output/Audio',
        appName: 'Standalone App',
      }),
    ],
    stereoPorts([10, 11], 1, 'out'),
  );

  expect(listActiveApps(graph).map((app) => [app.id, app.name])).toEqual([
    ['app-one', 'Shared Name (app-one)'],
    ['app-two', 'Shared Name (app-two)'],
    ['Standalone App', 'Standalone App'],
  ]);
  expect(routableAppStreams(graph, 'app-one').map((node) => node.id)).toEqual([1]);
  expect(routableAppStreams(graph, 'app-two')).toEqual([]);
});

test('deduplicates pipetron mirrored outputs when matching app streams', () => {
  const original = node(10, 'original', {
    mediaClass: 'Stream/Output/Audio',
    mediaName: 'Playback',
    binary: 'antigravity',
  });
  const mirrored = node(11, 'mirror', {
    mediaClass: 'Stream/Output/Audio',
    mediaName: 'pipetron Playback',
    binary: 'antigravity',
    group: 'App-10',
  });
  const graph = graphOf(
    [original, mirrored],
    stereoPorts([30, 31], 10, 'out'),
    stereoPorts([32, 33], 11, 'out'),
  );
  expect(routableAppStreams(graph, 'ANTIGRAVITY').map((node) => node.id)).toEqual([11]);
});

test('plans duplex, mono microphone, AUX port, and output-only routes', () => {
  const appOut = output(1, 'antigravity');
  const appIn = input(2, 'antigravity');
  const auxOut = output(3, 'game');
  const graph = graphOf(
    [appOut, appIn, auxOut, ...bridgeDevices],
    [
      ...stereoPorts([10, 11], 1, 'out'),
      port(12, 2, 'in', 'MONO'),
      port(13, 3, 'out', 'AUX0'),
      port(14, 3, 'out', 'AUX1'),
      ...bridgePorts,
    ],
    [link(1, 102, 10, 204), link(1, 102, 11, 205), link(103, 2, 206, 12)],
  );

  const duplexPlan = planAppRoute(graph, [graph.node(1)!, graph.node(2)!], sinks, 'Antigravity');
  expect(duplexPlan.desired).toEqual([
    [10, 200],
    [11, 201],
    [202, 12],
  ]);
  expect(duplexPlan.originals).toEqual([
    [10, 204],
    [11, 205],
    [206, 12],
  ]);

  const auxPlan = planAppRoute(graph, [graph.node(3)!], sinks, 'Game');
  expect(auxPlan.desired).toEqual([
    [13, 200],
    [14, 201],
  ]);
});

test('rejects unrelated sources while allowing bridge streams, level meters and listeners', () => {
  const appOut = output(1, 'antigravity');
  const appIn = input(2, 'antigravity');
  const meter = node(50, 'PulseAudio Volume Control', { mediaClass: 'Stream/Input/Audio' });
  const capture = node(51, 'dot_voice_bridge_capture', { mediaClass: 'Stream/Input/Audio' });
  const pulsePlayback = node(52, 'pacat', {
    mediaClass: 'Stream/Output/Audio',
    appName: 'DotVoiceBridgePlayback',
  });
  const rogue = output(53, 'spotify');
  const mixer = node(54, 'nativecast-mixer', { mediaClass: 'Audio/Sink/Internal' });

  const baseNodes = [appOut, appIn, meter, capture, pulsePlayback, rogue, mixer, ...bridgeDevices];
  const basePorts = [
    ...stereoPorts([10, 11], 1, 'out'),
    ...stereoPorts([12, 13], 2, 'in'),
    ...bridgePorts,
  ];
  const validLinks = [
    link(1, 100, 10, 200),
    link(1, 100, 11, 201),
    link(101, 2, 202, 12),
    link(101, 2, 203, 13),
    link(100, 50, 200, 500),
    link(100, 51, 200, 510),
    link(52, 101, 520, 202),
    link(1, 50, 10, 501),
  ];

  const clean = graphOf(baseNodes, basePorts, validLinks);
  const plan = planAppRoute(clean, [clean.node(1)!, clean.node(2)!], sinks, 'Antigravity');
  expect(plan.missing).toEqual([]);
  expect(plan.originals).toEqual([]);
  expect(() => assertBridgeSinksIsolated(clean, sinks, new Set([1]))).not.toThrow();

  const tapped = graphOf(baseNodes, basePorts, [...validLinks, link(1, 54, 10, 540)]);
  const planned = planAppRoute(tapped, [tapped.node(1)!, tapped.node(2)!], sinks, 'Antigravity');
  expect(planned.missing).toEqual([]);
  expect(planned.originals).toEqual([]);

  const unrelatedIn = graphOf(baseNodes, basePorts, [...validLinks, link(53, 100, 530, 200)]);
  expect(() =>
    planAppRoute(unrelatedIn, [unrelatedIn.node(1)!, unrelatedIn.node(2)!], sinks, 'Antigravity'),
  ).toThrow('Unrelated audio routed to dot_bridge_out');
  expect(() => assertBridgeSinksIsolated(unrelatedIn, sinks, new Set([1]))).toThrow(
    'Unrelated audio routed to dot_bridge_out',
  );
});

test('the devices of another call are neither a target nor a microphone, whatever the app', () => {
  for (const [name, isMicrophone] of [
    ['firefox_bridge_out', false],
    ['firefox_bridge_in', true],
  ] as const) {
    const graph = graphOf(
      [
        node(1, 'app', { mediaClass: isMicrophone ? 'Stream/Input/Audio' : 'Stream/Output/Audio' }),
        sink(100, sinks.output),
        sink(101, sinks.microphone),
        sink(102, name),
      ],
      [
        ...stereoPorts([10, 11], 1, isMicrophone ? 'in' : 'out'),
        ...stereoPorts([200, 201], 100, 'in'),
        ...stereoPorts([202, 203], 101, 'out'),
      ],
      [isMicrophone ? link(102, 1, 204, 10) : link(1, 102, 10, 204)],
    );
    expect(() => planAppRoute(graph, [graph.node(1)!], sinks, 'App')).toThrow(name);
  }
});

test('the ChatGPT app is found by its usual ID, with the copy instead of the original', () => {
  const graph = graphOf(
    [
      output(1, 'ChatGPT'),
      output(2, 'ChatGPT', { mediaName: 'pipetron Playback', group: 'ChatGPT-1' }),
      input(3, 'ChatGPT', { appName: 'Chromium input' }),
      output(4, 'claude-desktop'),
    ],
    stereoPorts([10, 11], 1, 'out'),
    stereoPorts([12, 13], 2, 'out'),
    stereoPorts([14, 15], 3, 'in'),
    stereoPorts([16, 17], 4, 'out'),
  );
  expect(routableAppStreams(graph, 'chatgpt').map(({ id }) => id)).toEqual([2, 3]);
});
