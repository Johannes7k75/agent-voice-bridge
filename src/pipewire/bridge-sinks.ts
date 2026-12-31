import type { AudioConfig } from '../config/bridge-config.ts';
import { t } from '../i18n.ts';
import type { VirtualSink } from './virtual-sinks.ts';

/** The two temporary audio devices of a call. */
export interface AppSinkPair {
  /** The app's voice goes here. */
  output: string;
  /** The app's microphone listens to the monitor of this device. */
  microphone: string;
}

/** Any device made by the bridge, for whichever app. */
export const BRIDGE_SINK_NAME = /_bridge_(?:in|out)/i;

const SINK_NAME = /^(.+)_bridge_(out|in)$/;
const MAX_APP_LENGTH = 40;
/** What the settings contain as long as nobody has chosen devices. */
const WITHOUT_APP = 'dot';
const AUTOMATIC_APPS = [WITHOUT_APP, 'claude'];
/** Stands for the app in the names that the user has chosen. */
const PLACEHOLDER = '{name}';
/** Anything else could be taken for a further argument of `pactl`. */
const DEVICE_NAME = /^[\w.-]+$/;
const SPELLINGS = new Map([['chatgpt', 'ChatGPT']]);

type DeviceSettings = Pick<AudioConfig, 'captureDevice' | 'playbackDevice'>;

/** Names the devices after the app, for example `claude_bridge_out` and `claude_bridge_in`. */
export function appSinks(appId: string): AppSinkPair {
  const app = plainName(appId);
  return { output: `${app}_bridge_out`, microphone: `${app}_bridge_in` };
}

/** The devices for a call with this app: the automatic ones, or those from the settings. */
export function sinksFor(settings: DeviceSettings, appId: string): AppSinkPair {
  const configured = configuredSinks(settings);
  if (areAutomatic(configured)) {
    return appSinks(appId);
  }
  const output = fillIn(configured.output, appId);
  const microphone = fillIn(configured.microphone, appId);
  if (!output || !microphone || output === microphone) {
    throw new Error(t`The two audio devices must be different.`);
  }
  return { output, microphone };
}

/** Whether each app gets two devices of its own. */
export function areNamedAfterApp(settings: DeviceSettings): boolean {
  const sinks = configuredSinks(settings);
  const names = [sinks.output, sinks.microphone];
  return areAutomatic(sinks) || names.every((name) => name.includes(PLACEHOLDER));
}

/** Without an app, the name is that of the devices made by `scripts/linux-audio.sh`. */
export function devicesWithoutApp(settings: DeviceSettings): DeviceSettings {
  const { captureDevice, playbackDevice } = settings;
  const output = configuredSinks(settings).output;
  return {
    captureDevice: output.includes(PLACEHOLDER)
      ? `${fillIn(output, WITHOUT_APP)}.monitor`
      : captureDevice,
    playbackDevice: fillIn(playbackDevice, WITHOUT_APP),
  };
}

function configuredSinks({ captureDevice, playbackDevice }: DeviceSettings): AppSinkPair {
  return {
    output: captureDevice.trim().replace(/\.monitor$/, ''),
    microphone: playbackDevice.trim(),
  };
}

function fillIn(template: string, appId: string): string {
  if (!template.includes(PLACEHOLDER)) {
    return template;
  }
  const name = template.replaceAll(PLACEHOLDER, plainName(appId));
  if (!DEVICE_NAME.test(name)) {
    throw new Error(
      t`Device names with {name} may otherwise only contain letters, digits, dots, hyphens and underscores.`,
    );
  }
  return name;
}

function plainName(appId: string): string {
  return (
    appId
      .normalize('NFKD')
      .replace(/\p{Mark}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .slice(0, MAX_APP_LENGTH)
      .replace(/^_+|_+$/g, '') || 'app'
  );
}

/** Whether the settings leave the choice of the devices to the bridge. */
function areAutomatic({ output, microphone }: AppSinkPair): boolean {
  return AUTOMATIC_APPS.some((app) => {
    const sinks = appSinks(app);
    return output === sinks.output && microphone === sinks.microphone;
  });
}

export function sinkDefinitions({ output, microphone }: AppSinkPair): VirtualSink[] {
  return [output, microphone].map((name) => ({ name, label: sinkLabel(name) }));
}

/** `claude_desktop_bridge_out` is shown as `Claude_Desktop_Output`. */
function sinkLabel(name: string): string {
  const [, app, direction] = SINK_NAME.exec(name) ?? [];
  if (!app) {
    return name;
  }
  const words = app.split('_').map((word) => word.charAt(0).toUpperCase() + word.slice(1));
  const title = SPELLINGS.get(app) ?? words.join('_');
  return `${title}_${direction === 'out' ? 'Output' : 'Microphone'}`;
}
