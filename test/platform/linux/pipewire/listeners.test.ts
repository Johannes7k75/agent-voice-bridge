import { expect, test } from 'bun:test';
import { findListeners } from '../../../../src/platform/linux/pipewire/listeners.ts';
import { listenerReporter } from '../../../../src/reporting/listeners.ts';
import { EventLog } from '../../../support/events.ts';
import { graphOf, link, node, plasmaMeter, sink } from '../../../support/pipewire.ts';

const SINKS = { output: 'app_out', microphone: 'app_in' };
const recorder = (id: number, name: string, appName?: string) =>
  node(id, name, { mediaClass: 'Stream/Input/Audio', ...(appName ? { appName } : {}) });
const nodes = [
  node(1, 'app', { mediaClass: 'Stream/Output/Audio' }),
  recorder(2, 'app'),
  sink(3, SINKS.output),
  sink(4, SINKS.microphone),
  recorder(5, 'dot_voice_bridge_capture'),
  node(6, 'dot_voice_bridge_playback', { mediaClass: 'Stream/Output/Audio' }),
  sink(7, 'Speakers'),
  node(8, 'music', { mediaClass: 'Stream/Output/Audio' }),
  recorder(9, 'obs', 'OBS Studio'),
];
const usual = [link(1, 3, 10, 30), link(3, 5, 31, 50), link(6, 4, 60, 40), link(4, 2, 41, 20)];
const APP = new Set([1, 2]);
const listeners = (...links: Parameters<typeof graphOf>) =>
  findListeners(graphOf(nodes, usual, ...links), SINKS, APP);

test('the call itself, level meters and other sounds have no listeners', () => {
  expect(listeners()).toEqual([]);
  expect(listeners([plasmaMeter(12), link(3, 12, 31, 90), link(1, 12, 10, 90)])).toEqual([]);
  expect(listeners([link(8, 9, 80, 91), link(8, 7, 80, 70)])).toEqual([]);
});

test.each([
  ['the voice of the app', 1],
  ['the device with the voice', 3],
  ['the device with the participants', 4],
  ['the bridge itself', 6],
])('a program that records %s is found', (_, source) => {
  expect(listeners([link(source, 9, 100, 91)])).toEqual(['OBS Studio']);
});

test('a sharing program with its own device is found, and each program only once', () => {
  const mixer = sink(12, 'nativecast-mixer');
  const links = [link(1, 12, 10, 90), link(4, 9, 41, 91), link(6, 9, 60, 91)];
  expect(listeners([mixer], links)).toEqual(['OBS Studio', 'nativecast-mixer']);
});

test('without a known app, whoever uses the microphone device is probably the assistant', () => {
  const graph = graphOf(nodes, usual, [link(3, 9, 31, 91)]);
  expect(findListeners(graph, SINKS)).toEqual(['OBS Studio']);
});

test('only changes are reported', () => {
  const log = new EventLog();
  const report = listenerReporter(log.report);
  for (const names of [[], ['OBS'], ['OBS'], []]) {
    report(names);
  }
  expect(log.events).toEqual([
    { type: 'listeners', names: ['OBS'] },
    { type: 'listeners', names: [] },
  ]);
});
