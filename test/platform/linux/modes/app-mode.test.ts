import { expect, test } from 'bun:test';
import type { BridgeConfig } from '../../../../src/config/bridge-config.ts';
import { createPlatform } from '../../../../src/platform/index.ts';
import {
  type AppModeSystem,
  assertAppModePossible,
  runAppMode,
} from '../../../../src/platform/linux/modes/app-mode.ts';
import type {
  BridgeOptions,
  RunningBridge,
} from '../../../../src/platform/linux/modes/bridge-process.ts';
import type { RoutePlan } from '../../../../src/platform/linux/pipewire/route-plan.ts';
import { pretendJournal } from '../../../support/audio-system.ts';
import { EventLog } from '../../../support/events.ts';
import { graphOf, link, node, sink, stereoPorts } from '../../../support/pipewire.ts';

const isLinux = process.platform === 'linux';

const sinks = { output: 'dot_bridge_out', microphone: 'dot_bridge_in' };

function makeConfig(overrides: Partial<BridgeConfig['audio']> = {}): BridgeConfig {
  return {
    token: 'token',
    guildId: '111111111111111111',
    channelId: '222222222222222222',
    allowedUserIds: new Set(['333333333333333333']),
    ignoresStrangers: false,
    speakerNames: new Map(),
    announceSpeakers: false,
    audio: {
      backend: 'pipewire',
      captureDevice: 'dot_bridge_out.monitor',
      playbackDevice: 'dot_bridge_in',
      python: 'python3',
      ...overrides,
    },
    floor: { enabled: true, holdMs: 350, maxWaitMs: 1200, turnMs: 900 },
    bargeInMs: 400,
    bargeInThreshold: 35,
    assistantThreshold: 80,
  };
}

function makeGraph(parts: {
  includeAppOut?: boolean;
  includeAppIn?: boolean;
  extraOut?: boolean;
  routedToBridge?: boolean;
  extraOutRouted?: boolean;
  tapped?: boolean;
}) {
  const nodes = [
    sink(100, sinks.output),
    sink(101, sinks.microphone),
    sink(102, 'Speakers'),
    node(103, 'Microphone', { mediaClass: 'Audio/Source' }),
  ];
  const ports = [
    ...stereoPorts([200, 201], 100, 'in'),
    ...stereoPorts([202, 203], 101, 'out'),
    ...stereoPorts([204, 205], 102, 'in'),
    ...stereoPorts([206, 207], 103, 'out'),
  ];
  const links = [];

  if (parts.includeAppOut) {
    nodes.push(
      node(1, 'antigravity-out', {
        mediaClass: 'Stream/Output/Audio',
        binary: 'antigravity',
        appName: 'Antigravity',
      }),
    );
    ports.push(...stereoPorts([10, 11], 1, 'out'));
    if (parts.routedToBridge) {
      links.push(link(1, 100, 10, 200), link(1, 100, 11, 201));
    } else {
      links.push(link(1, 102, 10, 204), link(1, 102, 11, 205));
    }
    if (parts.tapped) {
      nodes.push(node(80, 'nativecast-mixer', { mediaClass: 'Audio/Sink/Internal' }));
      links.push(link(1, 80, 10, 800));
    }
  }
  if (parts.includeAppIn) {
    nodes.push(
      node(2, 'antigravity-in', {
        mediaClass: 'Stream/Input/Audio',
        binary: 'antigravity',
        appName: 'Chromium input',
      }),
    );
    ports.push(...stereoPorts([12, 13], 2, 'in'));
    if (parts.routedToBridge) {
      links.push(link(101, 2, 202, 12), link(101, 2, 203, 13));
    } else {
      links.push(link(103, 2, 206, 12), link(103, 2, 207, 13));
    }
  }
  if (parts.extraOut) {
    nodes.push(
      node(3, 'antigravity-out-2', {
        mediaClass: 'Stream/Output/Audio',
        binary: 'antigravity',
        appName: 'Antigravity',
      }),
    );
    ports.push(...stereoPorts([14, 15], 3, 'out'));
    if (parts.extraOutRouted) {
      links.push(link(3, 100, 14, 200), link(3, 100, 15, 201));
    } else {
      links.push(link(3, 102, 14, 204), link(3, 102, 15, 205));
    }
  }
  return graphOf(nodes, ports, links);
}

test.skipIf(!isLinux)(
  'assertAppModePossible strips .monitor and validates backends and distinct devices',
  () => {
    const own = { captureDevice: 'headset.monitor', playbackDevice: 'cable' };
    expect(assertAppModePossible(makeConfig(own), 'firefox')).toEqual({
      output: 'headset',
      microphone: 'cable',
    });
    expect(() => assertAppModePossible(makeConfig({ backend: 'windows' }), 'firefox')).toThrow(
      'PipeWire',
    );
    const same = { captureDevice: 'same.monitor', playbackDevice: 'same' };
    expect(() => assertAppModePossible(makeConfig(same), 'firefox')).toThrow('different');
  },
);

test.skipIf(!isLinux)('automatic devices are named after the app', () => {
  const firefox = { output: 'firefox_bridge_out', microphone: 'firefox_bridge_in' };
  expect(assertAppModePossible(makeConfig(), 'firefox')).toEqual(firefox);
});

test('other systems are told that the app mode needs Linux', async () => {
  const context = {
    report: new EventLog().report,
    signal: new AbortController().signal,
    onMute: () => {},
  };
  for (const os of ['win32', 'darwin'] as const) {
    await expect(
      createPlatform(os).appRouting.followApp({ appId: 'firefox' }, context),
    ).rejects.toThrow('requires Linux');
  }
});

test('attaches new streams mid-call, survives brief stream closure, and restores all routes', async () => {
  const usual = makeGraph({ includeAppOut: true, includeAppIn: true });
  const routed = makeGraph({ includeAppOut: true, includeAppIn: true, routedToBridge: true });
  const withNewStream = makeGraph({
    includeAppOut: true,
    includeAppIn: true,
    extraOut: true,
    routedToBridge: true,
  });
  const idleBetweenTurns = makeGraph({});
  const sequence = [usual, usual, usual, routed, routed, withNewStream, idleBetweenTurns];

  const steps: string[] = [];
  const applied: RoutePlan[] = [];
  const restored: RoutePlan[] = [];
  let started: BridgeOptions | undefined;
  let now = 0;
  const user = new AbortController();
  const log = new EventLog();
  const bridge: RunningBridge = {
    isConnected: true,
    hasExited: false,
    mute: () => {},
    stop: async () => {
      steps.push('bridge stopped');
    },
  };
  const system: AppModeSystem = {
    assertNoOtherBridge: async () => {},
    repairLeftovers: async () => {},
    openJournal: pretendJournal,
    readGraph: async () => (sequence.length > 1 ? sequence.shift()! : sequence[0]!),
    applyRoute: async (plan) => {
      applied.push(plan);
      steps.push('route applied');
    },
    restoreRoute: async (plan) => {
      restored.push(plan);
      steps.push('route restored');
    },
    startBridge: (options) => {
      started = options;
      steps.push('bridge started');
      return bridge;
    },
    sleep: async (ms) => {
      now += ms;
      if (now >= 1_200) {
        user.abort();
      }
    },
    now: () => now,
  };

  await runAppMode(
    {
      appId: 'antigravity',
      sinks,
      devices: {
        create: async () => void steps.push('devices created'),
        remove: async () => void steps.push('devices removed'),
      },
    },
    { report: log.report, signal: user.signal, system },
  );

  expect(applied).toHaveLength(2);
  expect(started?.profile?.name).toBe('Antigravity');
  // The bridge listens where the app was connected.
  expect(started?.sinks).toEqual(sinks);
  expect(restored.flatMap((plan) => plan.originals)).toEqual([
    [14, 204],
    [15, 205],
    [10, 204],
    [11, 205],
    [206, 12],
    [207, 13],
  ]);
  expect(steps).toEqual([
    'devices created',
    'route applied',
    'bridge started',
    'route applied',
    'bridge stopped',
    'route restored',
    'route restored',
    'devices removed',
  ]);
});

test('an output-only app stays connected while others listen, until its sound goes elsewhere', async () => {
  const usual = makeGraph({ includeAppOut: true });
  const routed = makeGraph({ includeAppOut: true, routedToBridge: true });
  const tapped = makeGraph({ includeAppOut: true, routedToBridge: true, tapped: true });
  const sequence = [usual, usual, usual, routed, routed, tapped, tapped, routed, usual];
  const log = new EventLog();
  let now = 0;
  let stopped = false;

  const system: AppModeSystem = {
    assertNoOtherBridge: async () => {},
    repairLeftovers: async () => {},
    openJournal: pretendJournal,
    readGraph: async () => (sequence.length > 1 ? sequence.shift()! : sequence[0]!),
    applyRoute: async () => {},
    restoreRoute: async () => {},
    startBridge: () => ({
      isConnected: true,
      hasExited: false,
      mute: () => {},
      stop: async () => {
        stopped = true;
      },
    }),
    sleep: async (ms) => {
      now += ms;
    },
    now: () => now,
  };

  await runAppMode(
    {
      appId: 'antigravity',
      sinks,
      devices: { create: async () => {}, remove: async () => {} },
    },
    { report: log.report, signal: new AbortController().signal, system },
  );

  expect(stopped).toBe(true);
  const reported = log.events.map((event) => {
    if (event.type === 'listeners') {
      return event.names;
    }
    return 'text' in event ? event.text : event.type;
  });
  const end = 'Antigravity audio route changed. Disconnecting the bot.';
  expect(reported.slice(1, 4)).toEqual([['nativecast-mixer'], [], end]);
});
