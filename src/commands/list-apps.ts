// Lists currently active PipeWire audio apps that can be routed through the bridge.
import { parseArgs } from 'node:util';
import { listActiveApps } from '../pipewire/app-route.ts';
import { readAudioGraph } from '../pipewire/audio-graph.ts';

const { values } = parseArgs({
  options: {
    json: { type: 'boolean', default: false },
  },
});

if (process.platform !== 'linux') {
  if (values.json) {
    console.log('[]');
  }
} else {
  const apps = listActiveApps(await readAudioGraph(2000));
  if (values.json) {
    console.log(JSON.stringify(apps));
  } else {
    for (const app of apps) {
      const directions = [app.hasOutput ? 'out' : null, app.hasInput ? 'in' : null]
        .filter(Boolean)
        .join('+');
      console.log(
        `${app.name}\t${app.id}\t${directions || '-'}\t${app.running ? 'running' : 'idle'}`,
      );
    }
  }
}
