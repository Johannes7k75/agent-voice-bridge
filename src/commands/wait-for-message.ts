// Waits for the next direct message to the bot, so that an idle Claude session is woken up by it.
// Standard output holds nothing but the messages, one JSON line each.
import { parseArgs } from 'node:util';
import { loadDirectMessageConfig } from '../direct-messages/config.ts';
import type { DirectMessages, IncomingMessage } from '../direct-messages/direct-messages.ts';
import { listenForMessages, waitForMessages } from '../direct-messages/listener.ts';
import { openDirectMessages } from '../direct-messages/open.ts';
import { t } from '../i18n.ts';
import { errorMessage } from '../shared/errors.ts';

const NOTHING_NEW = t('command.dm.none');
const MAX_TIMEOUT_MINUTES = 1440;

// print() already reports a broken output.
process.stdout.on('error', () => {});

try {
  await main();
} catch (error) {
  console.error(t('command.dm.heading'), errorMessage(error));
  process.exitCode = 1;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      timeout: { type: 'string', default: '60' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    return console.log(t('command.dm.usage'));
  }
  return wait(parseTimeout(values.timeout));
}

async function wait(timeoutMinutes: number): Promise<void> {
  const config = loadDirectMessageConfig();
  const messages = openDirectMessages(config);
  const delivered = await waitForMessages({
    check: () => checkOnce(messages),
    startListener: (handlers) => listenForMessages(config.token, handlers),
    timeoutMs: timeoutMinutes * 60_000,
  });
  if (!delivered) {
    console.error(NOTHING_NEW);
  }
}

/** Tells whether anything was printed, even if the check failed afterwards. */
async function checkOnce(messages: DirectMessages): Promise<boolean> {
  let printed = 0;
  try {
    await messages.check(async (message) => {
      await print(message);
      printed++;
    });
  } catch (error) {
    if (!printed) {
      throw error;
    }
  }
  return printed > 0;
}

function parseTimeout(value: string): number {
  const minutes = Number(value);
  if (minutes > 0 && minutes <= MAX_TIMEOUT_MINUTES) {
    return minutes;
  }
  throw new Error(t('command.dm.invalidTimeout'));
}

/** Only a message that was really written counts as delivered. */
function print(message: IncomingMessage): Promise<void> {
  return new Promise((resolve, reject) => {
    process.stdout.write(`${JSON.stringify(message)}\n`, (error) =>
      error ? reject(error) : resolve(),
    );
  });
}
