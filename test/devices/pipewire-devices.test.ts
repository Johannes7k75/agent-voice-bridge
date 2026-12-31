import { expect, test } from 'bun:test';
import { areBridgeLinksCorrect, playbackProperties } from '../../src/devices/pipewire-devices.ts';
import { graphOf, link, node, plasmaMeter, sink } from '../support/pipewire.ts';

test('Nativecast recognizes the playback as Discord, and the stream stays where it is', () => {
  const properties = JSON.parse(playbackProperties()) as Record<string, unknown>;
  expect(properties['node.name']).toBe('dot_voice_bridge_playback');
  expect(properties['application.name']).toMatch(/discord/i);
  expect(properties['node.dont-move']).toBe(true);
  expect(properties['node.dont-reconnect']).toBe(true);
});

const nodes = [
  sink(1, 'bridge_out'),
  sink(2, 'bridge_in'),
  sink(3, 'Speakers'),
  node(4, 'dot_voice_bridge_capture'),
  node(5, 'dot_voice_bridge_playback'),
  node(6, 'PulseAudio Volume Control'),
];
const captureLinks = [link(1, 4, 10, 40), link(1, 4, 11, 41)];
const playbackLinks = [link(5, 2, 50, 20), link(5, 2, 51, 21)];
const isCorrect = (...links: Parameters<typeof graphOf>) =>
  areBridgeLinksCorrect(graphOf(nodes, ...links), 'bridge_out', 'bridge_in');

test('both streams must be connected in stereo to exactly their own device', () => {
  expect(isCorrect(captureLinks, playbackLinks)).toBe(true);
  expect(isCorrect(captureLinks, playbackLinks, [link(5, 6, 50, 60)])).toBe(true);

  expect(isCorrect(captureLinks)).toBe(false);
  expect(isCorrect(playbackLinks)).toBe(false);
  expect(isCorrect(captureLinks.slice(1), playbackLinks)).toBe(false);
  expect(isCorrect(captureLinks, playbackLinks, [link(5, 3, 50, 30)])).toBe(false);
  expect(isCorrect(captureLinks, playbackLinks, [link(3, 4, 30, 40)])).toBe(false);
});

test('the meters of KDE Plasma may measure, but nothing may record under their name', () => {
  const measured = (more?: Record<string, unknown>) =>
    isCorrect(captureLinks, playbackLinks, [plasmaMeter(7, more), link(5, 7, 50, 70)]);
  expect(measured()).toBe(true);
  expect(measured({ 'resample.peaks': undefined })).toBe(false);
  expect(measured({ 'node.rate': '1/48000' })).toBe(false);
  expect(measured({ 'media.name': 'Recording' })).toBe(false);
});
