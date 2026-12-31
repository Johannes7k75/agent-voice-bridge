// Adds the window to the app menu of Linux or the start menu of Windows, or removes it again.
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { t } from '../i18n.ts';
import { errorMessage } from '../shared/errors.ts';
import { menuEntry } from '../shared/menu-entry.ts';
import { WINDOW_PROGRAM } from '../shared/project-files.ts';

try {
  await main();
} catch (error) {
  console.error(errorMessage(error));
  process.exitCode = 1;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      remove: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    return console.log(t('menuEntry.usage'));
  }
  const entry = menuEntry();
  if (values.remove) {
    entry.remove();
    return console.log(t('menuEntry.removed', { path: entry.path }));
  }
  if (!existsSync(WINDOW_PROGRAM)) {
    throw new Error(t('menuEntry.notBuilt'));
  }
  await entry.create(WINDOW_PROGRAM);
  console.log(t('menuEntry.created', { path: entry.path }));
}
