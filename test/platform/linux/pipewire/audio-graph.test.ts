import { expect, test } from 'bun:test';
import { parseAudioGraph } from '../../../../src/platform/linux/pipewire/audio-graph.ts';
import { link, node } from '../../../support/pipewire.ts';

test('a strange entry of another program does not hide the others', () => {
  const strange = [null, 'text', { id: 'x' }, { id: 7, type: 'Other', info: { props: 3 } }];
  const withoutInfo = { id: 8, type: 'PipeWire:Interface:Node', info: null };
  const dump = [...strange, node(1, 'app'), withoutInfo, link(1, 2, 3, 4)];
  const graph = parseAudioGraph(JSON.stringify(dump));
  expect(graph.nodes.map(({ id, name }) => [id, name])).toEqual([
    [1, 'app'],
    [8, undefined],
  ]);
  expect(graph.links).toEqual([{ fromNode: 1, toNode: 2, ports: [3, 4] }]);
});

test('output that is no list is refused', () => {
  expect(() => parseAudioGraph('{}')).toThrow();
  expect(() => parseAudioGraph('')).toThrow();
});
