import { expect, test } from 'bun:test';
import { parseMappings } from '../../src/config/app-mappings.ts';

test('only entries under apps are read, and invalid ones are dropped', () => {
  for (const raw of [undefined, 'text', {}, { apps: [] }, { claude: { name: 'Ignored' } }]) {
    expect(parseMappings(raw)).toEqual({ apps: {} });
  }
  const apps = { chatgpt: { use_default: false }, firefox: { name: ' Fox ', icon: 3 } };
  expect(parseMappings({ apps })).toEqual({
    apps: { chatgpt: { useDefault: false }, firefox: { name: 'Fox' } },
  });
});
