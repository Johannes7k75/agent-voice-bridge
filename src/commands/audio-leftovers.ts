// Tells the settings window whether an interrupted session left audio devices or connections
// behind. Only with --repair it undoes them. Always prints exactly one line of JSON.
import { parseArgs } from 'node:util';
import { createPlatform } from '../platform/index.ts';
import { describeLeftovers, EMPTY_LEFTOVERS } from '../platform/shared/leftovers.ts';
import { errorMessage } from '../shared/errors.ts';

const platform = createPlatform();

const { values } = parseArgs({
  options: {
    repair: { type: 'boolean', default: false },
  },
});

try {
  const result = values.repair
    ? await platform.leftovers.repair()
    : await platform.leftovers.find();
  console.log(describeLeftovers(result));
  if ('problem' in result && result.problem) {
    process.exitCode = 1;
  }
} catch (error) {
  console.log(describeLeftovers({ ...EMPTY_LEFTOVERS, problem: errorMessage(error) }));
  process.exitCode = 1;
}
