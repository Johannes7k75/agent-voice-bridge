// Linux only: started by the modes that follow an app.
import { type ChildProcess, spawn } from 'node:child_process';
import type { Assistant } from '../config/settings-file.ts';
import type { BotProfile } from '../discord/profile-config.ts';
import type { AppSinkPair } from '../pipewire/bridge-sinks.ts';
import type { BridgeEvent, Report } from '../reporting/events.ts';
import type { MuteRequest } from '../shared/mute-request.ts';
import { PROJECT_ROOT, projectFile } from '../shared/project-files.ts';

const BRIDGE_COMMAND = projectFile('src/commands/bridge.ts');
const STOP_TIMEOUT_MS = 2000;

/** The bridge as seen by the mode that started it. */
export interface RunningBridge {
  readonly isConnected: boolean;
  readonly hasExited: boolean;
  /** The bridge confirms it with an event. */
  mute(request: MuteRequest): void;
  /** Resolves once the process is gone. */
  stop(): Promise<void>;
}

export interface BridgeOptions {
  assistant: Assistant;
  /** The devices that the mode has connected with the app. */
  sinks: AppSinkPair;
  profile?: BotProfile;
  profileId?: string;
}

export function bridgeArguments({ assistant, sinks, profile, profileId }: BridgeOptions): string[] {
  const args = ['--assistant', assistant];
  args.push('--capture-device', `${sinks.output}.monitor`);
  args.push('--playback-device', sinks.microphone);
  if (profileId) {
    args.push('--profile', profileId);
  }
  if (profile?.useDefault) {
    args.push('--profile-default');
  } else {
    if (profile?.name) {
      args.push('--profile-name', profile.name);
    }
    if (profile?.icon) {
      args.push('--profile-icon', profile.icon);
    }
  }
  return args;
}

/**
 * Runs the bridge in its own process. Whatever happens to it, the mode survives and can put the
 * audio connections back.
 */
export class BridgeProcess implements RunningBridge {
  #isConnected = false;
  #hasExited = false;
  readonly #child: ChildProcess;
  readonly #exited: Promise<void>;

  constructor(options: BridgeOptions, report: Report) {
    this.#child = spawn(process.execPath, [BRIDGE_COMMAND, ...bridgeArguments(options)], {
      cwd: PROJECT_ROOT,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    this.#exited = new Promise((resolve) => {
      const finish = () => {
        this.#hasExited = true;
        resolve();
      };
      this.#child.on('exit', finish);
      this.#child.on('error', finish);
    });
    this.#child.on('message', (message) => this.#forward(message as BridgeEvent, report));
    const reportOutput = (output: Buffer) => {
      const text = Bun.stripANSI(output.toString()).trim();
      if (text) {
        report({ type: 'message', level: 'warning', text });
      }
    };
    this.#child.stdout?.on('data', reportOutput);
    this.#child.stderr?.on('data', reportOutput);
  }

  get isConnected(): boolean {
    return this.#isConnected;
  }

  get hasExited(): boolean {
    return this.#hasExited;
  }

  mute(request: MuteRequest): void {
    if (!this.#hasExited) {
      this.#child.send(request);
    }
  }

  async stop(): Promise<void> {
    if (this.#hasExited) {
      return;
    }
    this.#child.kill('SIGTERM');
    const timer = setTimeout(() => this.#child.kill('SIGKILL'), STOP_TIMEOUT_MS);
    await this.#exited;
    clearTimeout(timer);
  }

  #forward(event: BridgeEvent, report: Report): void {
    // The mode also sees who listens to the app's microphone and reports all of them itself.
    if (event.type === 'listeners') {
      return;
    }
    if (event.type === 'phase') {
      this.#isConnected = event.phase === 'connected';
      // The mode itself is only finished after its own cleanup.
      if (event.phase === 'stopped') {
        return report({ type: 'message', level: 'info', text: event.text });
      }
    }
    report(event);
  }
}
