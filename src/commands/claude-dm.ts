// Lets Claude read direct messages to its bot and answer their author with a status.
// Standard output holds nothing but the messages, one JSON line each.
import { parseArgs } from 'node:util';
import { loadDirectMessageConfig } from '../direct-messages/config.ts';
import type { DirectMessages, IncomingMessage } from '../direct-messages/direct-messages.ts';
import { listenForMessages, waitForMessages } from '../direct-messages/listener.ts';
import { openDirectMessages } from '../direct-messages/open.ts';
import { errorMessage } from '../shared/errors.ts';

const USAGE = `Aufruf: bun src/commands/claude-dm.ts BEFEHL
  check                          neue Direktnachrichten ausgeben, eine JSON-Zeile je Nachricht
  wait [--timeout MINUTEN]       warten, bis eine neue Nachricht da ist (Standard: 60)
  status ID started [TEXT]       dem Absender „Ich arbeite jetzt dran.“ antworten
  status ID update TEXT          Zwischenstand oder Rückfrage senden
  status ID done [TEXT]          „Fertig.“ antworten
  status ID failed [TEXT]        „Hat nicht geklappt.“ antworten`;

const NOTHING_NEW = 'Keine neuen Direktnachrichten.';
const MAX_TIMEOUT_MINUTES = 1440;

// print() already reports a broken output.
process.stdout.on('error', () => {});

try {
  await main();
} catch (error) {
  console.error('Direktnachrichten:', errorMessage(error));
  process.exitCode = 1;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      timeout: { type: 'string', default: '60' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) return console.log(USAGE);

  const [command, ...rest] = positionals;
  if (command === 'check' && !rest.length) return check();
  if (command === 'wait' && !rest.length) return wait(parseTimeout(values.timeout));
  const [messageId, status, ...note] = rest;
  if (command === 'status' && messageId && status) {
    return sendStatus(messageId, status, note.join(' '));
  }
  console.error(USAGE);
  process.exitCode = 2;
}

async function check(): Promise<void> {
  const messages = openDirectMessages(loadDirectMessageConfig());
  if (!(await messages.check(print))) console.error(NOTHING_NEW);
}

async function wait(timeoutMinutes: number): Promise<void> {
  const config = loadDirectMessageConfig();
  const messages = openDirectMessages(config);
  const delivered = await waitForMessages({
    check: () => checkOnce(messages),
    startListener: (handlers) => listenForMessages(config.token, handlers),
    timeoutMs: timeoutMinutes * 60_000,
  });
  if (!delivered) console.error(NOTHING_NEW);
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
    if (!printed) throw error;
  }
  return printed > 0;
}

async function sendStatus(messageId: string, status: string, note: string): Promise<void> {
  const messages = openDirectMessages(loadDirectMessageConfig());
  const { to, content } = await messages.sendStatus(messageId, status, note);
  console.log(`An ${to} gesendet: ${content}`);
}

function parseTimeout(value: string): number {
  const minutes = Number(value);
  if (minutes > 0 && minutes <= MAX_TIMEOUT_MINUTES) return minutes;
  throw new Error('--timeout muss zwischen 0 und 1440 Minuten liegen.');
}

/** Only a message that was really written counts as delivered. */
function print(message: IncomingMessage): Promise<void> {
  return new Promise((resolve, reject) => {
    process.stdout.write(`${JSON.stringify(message)}\n`, (error) =>
      error ? reject(error) : resolve(),
    );
  });
}
