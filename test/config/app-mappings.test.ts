import { expect, test } from 'bun:test';
import { parseMappings } from '../../src/config/app-mappings.ts';

test('the assistants are ordinary apps with a default', () => {
  const usual = { 'claude-desktop': {}, chatgpt: { useDefault: true } };
  for (const raw of [undefined, 'text', {}, { apps: [] }]) {
    expect(parseMappings(raw)).toEqual({ apps: usual });
  }
  const apps = { chatgpt: { use_default: false }, firefox: { name: ' Fox ', icon: 3 } };
  expect(parseMappings({ apps })).toEqual({
    apps: { ...usual, chatgpt: { useDefault: false }, firefox: { name: 'Fox' } },
  });
});

test('older files with the assistants beside the apps keep their meaning', () => {
  const read = (raw: object) => parseMappings(raw).apps;
  const unchanged = read({ claude: { use_default: false }, chatgpt: { use_default: false } });
  expect(unchanged).toEqual({
    'claude-desktop': { useDefault: false },
    chatgpt: { useDefault: true },
  });
  expect(read({ chatgpt: { name: 'GPT', useDefault: false } }).chatgpt).toEqual({
    name: 'GPT',
    useDefault: false,
  });
  const both = { claude: { name: 'Old' }, apps: { 'claude-desktop': { name: 'New' } } };
  expect(read(both)['claude-desktop']).toEqual({ name: 'New' });
});
