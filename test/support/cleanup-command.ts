import { once } from 'node:events';
// A command like the modes: runs until it is stopped and then needs a moment to clean up.
import { appendFileSync } from 'node:fs';
import { runCommand } from '../../src/commands/command.ts';
import { sleep } from '../../src/shared/sleep.ts';

const [protocolFile = '', ...flags] = process.argv.slice(2);
const write = (text: string) => appendFileSync(protocolFile, `${text}\n`);

await runCommand(
  { title: 'Test', events: flags.includes('--events') },
  async ({ report, signal }) => {
    if (flags.includes('--linger')) {
      setTimeout(() => {}, 30_000);
    }
    if (flags.includes('--fail')) {
      throw new Error('kaputt');
    }
    const ticker = setInterval(
      () => report({ type: 'message', level: 'info', text: 'Lebenszeichen' }),
      5,
    );
    write('running');
    if (flags.includes('--finish')) {
      await sleep(50);
    } else {
      await once(signal, 'abort');
    }
    for (let step = 0; step < 10; step++) {
      report({ type: 'message', level: 'info', text: 'Räume auf' });
      await sleep(20);
    }
    clearInterval(ticker);
    write('cleaned up');
    return 0;
  },
);
