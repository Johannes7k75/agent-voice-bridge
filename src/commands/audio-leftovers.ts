// Tells the settings window whether an interrupted session left audio devices or connections
// behind. Only with --repair it undoes them. Always prints exactly one line of JSON.
// Linux only: on other systems there is never anything left behind.
import { parseArgs } from 'node:util';
import {
  describeLeftovers,
  findLeftovers,
  type Leftovers,
  repairLeftovers,
} from '../modes/audio-leftovers.ts';
import { errorMessage } from '../shared/errors.ts';

const NOTHING: Leftovers = { devices: 0, links: 0, busy: false };

const { values } = parseArgs({
  options: {
    repair: { type: 'boolean', default: false },
  },
});

try {
  const search = values.repair ? repairLeftovers : findLeftovers;
  const result = process.platform === 'linux' ? await search() : NOTHING;
  console.log(describeLeftovers(result));
  if ('problem' in result) {
    process.exitCode = 1;
  }
} catch (error) {
  console.log(describeLeftovers({ ...NOTHING, problem: errorMessage(error) }));
  process.exitCode = 1;
}
