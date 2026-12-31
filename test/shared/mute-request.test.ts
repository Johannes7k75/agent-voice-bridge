import { expect, test } from 'bun:test';
import { PassThrough } from 'node:stream';
import { type MuteRequest, readMuteRequests } from '../../src/shared/mute-request.ts';

test('requests are understood in pieces, and anything else is ignored', () => {
  const input = new PassThrough();
  const requests: MuteRequest[] = [];
  readMuteRequests(input, (request) => requests.push(request));
  const write = (text: string) => input.emit('data', Buffer.from(text));
  write('{"type":"mute","mu');
  write('ted":true}\nkaputt\n{"type":"mute"}\n{"type":"mute","muted":"nein"}\n');
  write('{"type":"mute","muted":true,"name":5}\n{"type":"mute","muted":true,"name":"Anna"}\n');
  write('{"type":"other","muted":true}\n{"type":"mute","muted":false}\n');
  write('{"type":"mute","muted":true,"target":"assistant"}\n');
  write('{"type":"mute","muted":true,"target":"somebody"}\n');
  expect(requests).toEqual([
    { type: 'mute', muted: true },
    { type: 'mute', muted: true, name: 'Anna' },
    { type: 'mute', muted: false },
    { type: 'mute', muted: true, target: 'assistant' },
  ]);
});
