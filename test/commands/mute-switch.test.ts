import { expect, test } from 'bun:test';
import { PassThrough } from 'node:stream';
import { readMuteRequests } from '../../src/commands/mute-switch.ts';

test('requests are understood in pieces, and anything else is ignored', () => {
  const input = new PassThrough();
  const requests: boolean[] = [];
  readMuteRequests(input, (muted) => requests.push(muted));
  const write = (text: string) => input.emit('data', Buffer.from(text));
  write('{"type":"mute","mu');
  write('ted":true}\nkaputt\n{"type":"mute"}\n{"type":"mute","muted":"nein"}\n');
  write('{"type":"other","muted":true}\n{"type":"mute","muted":false}\n');
  expect(requests).toEqual([true, false]);
});
