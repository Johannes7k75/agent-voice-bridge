import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { loadBridgeConfig } from '../config/bridge-config.ts';
import type { Assistant } from '../config/settings-file.ts';
import { t } from '../i18n.ts';
import { bridgeEventSchema, type Phase } from '../reporting/events.ts';
import { IN_OWN_GROUP } from '../shared/programs.ts';
import { PROJECT_ROOT, projectFile, WINDOW_PROGRAM } from '../shared/project-files.ts';
import { parseJson } from '../shared/values.ts';

const BRIDGE = 'src/commands/bridge.ts';
const KEPT_PROBLEMS = 10;

export interface VoiceCallStatus {
  /** `stopped` when no call is running. */
  phase: Phase;
  text: string;
  /** Everybody else in the voice channel. */
  participants: string[];
  /** The latest warnings and errors of the current or last call. */
  problems: string[];
}

export interface VoiceCallOptions {
  /** Program and arguments. It reports its events as JSON lines and stops when its input ends. */
  chooseCommand?: (assistant: Assistant, showWindow: boolean) => string[];
  /** Throws if something is missing, above all the consent of all participants. */
  checkSettings?: (assistant: Assistant) => void;
}

/** The one voice call that this server can start. It never outlives the server. */
export class VoiceCall {
  readonly #chooseCommand: NonNullable<VoiceCallOptions['chooseCommand']>;
  readonly #checkSettings: NonNullable<VoiceCallOptions['checkSettings']>;
  #status: VoiceCallStatus = idle(t('call.notRunning'));
  #program: ChildProcess | null = null;
  #ended: Promise<void> = Promise.resolve();
  #onChange = () => {};

  constructor(options: VoiceCallOptions = {}) {
    this.#chooseCommand = options.chooseCommand ?? chooseCommand;
    this.#checkSettings = options.checkSettings ?? loadBridgeConfig;
  }

  get status(): VoiceCallStatus {
    return this.#status;
  }

  start(assistant: Assistant, showWindow: boolean): void {
    if (this.#program) {
      throw new Error(t('call.alreadyRunning'));
    }
    this.#checkSettings(assistant);
    this.#status = { ...idle(t('call.starting')), phase: 'starting' };

    const [program = '', ...args] = this.#chooseCommand(assistant, showWindow);
    // Consent is given in the settings file. One given for another call must not leak in here.
    const { CLAUDE_CALL_CONSENT: _, ...environment } = process.env;
    const child = spawn(program, args, {
      cwd: PROJECT_ROOT,
      env: environment,
      stdio: ['pipe', 'pipe', 'pipe'],
      ...IN_OWN_GROUP,
    });
    this.#program = child;
    child.stdin.on('error', () => {}); // The program may end before its input does.
    createInterface({ input: child.stdout }).on('line', (line) => this.#read(line));
    // Often harmless, for example hints of the graphics driver. Only a crash makes it interesting.
    const errorOutput: string[] = [];
    createInterface({ input: child.stderr }).on('line', (line) => {
      errorOutput.push(line);
      if (errorOutput.length > KEPT_PROBLEMS) {
        errorOutput.shift();
      }
    });
    this.#ended = new Promise((resolve) => {
      child.on('error', (error) => this.#addProblem(error.message));
      child.on('close', (code) => {
        this.#program = null;
        if (code !== 0 && !this.#status.problems.length) {
          errorOutput.forEach(this.#addProblem);
        }
        this.#status = { ...this.#status, phase: 'stopped', participants: [] };
        this.#onChange();
        resolve();
      });
    });
  }

  /** Resolves with true once the call is connected, and with false if it ended before. */
  async waitUntilConnected(): Promise<boolean> {
    while (this.#program && this.#status.phase !== 'connected') {
      await new Promise<void>((resolve) => {
        this.#onChange = resolve;
      });
    }
    return this.#status.phase === 'connected';
  }

  /** Resolves after the program has put the audio connections back. */
  async stop(): Promise<void> {
    this.#program?.stdin?.end();
    await this.#ended;
  }

  #read(line: string): void {
    const json = parseJson(line);
    if (json === undefined) {
      return this.#addProblem(line);
    }
    const { data: event } = bridgeEventSchema.safeParse(json);
    if (!event) {
      return; // For example from a window of another version.
    }
    switch (event.type) {
      case 'phase':
        this.#status = { ...this.#status, phase: event.phase, text: event.text };
        break;
      case 'message':
        if (event.level !== 'info') {
          this.#addProblem(event.text);
        }
        break;
      case 'listeners':
        if (event.names.length) {
          this.#addProblem(t('voices.othersListen', { names: event.names.join(', ') }));
        }
        break;
      case 'voices': {
        const participants = event.participants.map(({ name }) => name);
        this.#status = { ...this.#status, participants };
        break;
      }
    }
    this.#onChange();
  }

  readonly #addProblem = (output: string): void => {
    // Programs color their errors if the environment asks for it.
    const text = Bun.stripANSI(output).trim();
    if (!text) {
      return;
    }
    const problems = [...this.#status.problems, text].slice(-KEPT_PROBLEMS);
    this.#status = { ...this.#status, problems };
  };
}

function idle(text: string): VoiceCallStatus {
  return { phase: 'stopped', text, participants: [], problems: [] };
}

/** The window shows the call to the user. Without a built window or a screen it runs unseen. */
function chooseCommand(assistant: Assistant, showWindow: boolean): string[] {
  if (showWindow && hasScreen() && existsSync(WINDOW_PROGRAM)) {
    return [WINDOW_PROGRAM, '--remote', assistant];
  }
  return [process.execPath, projectFile(BRIDGE), '--events', '--app', assistant];
}

function hasScreen(): boolean {
  const { DISPLAY, WAYLAND_DISPLAY } = process.env;
  return process.platform !== 'linux' || Boolean(DISPLAY || WAYLAND_DISPLAY);
}
