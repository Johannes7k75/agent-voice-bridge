import { homedir } from 'node:os';
import { join } from 'node:path';

/** Location of the unified config file, outside the project repository. */
export function defaultConfigFilePath(): string | null {
  const override = process.env.AGENT_VOICE_BRIDGE_CONFIG?.trim();
  if (override) {
    return override;
  }
  const base =
    process.env.XDG_CONFIG_HOME?.trim() || (homedir() ? join(homedir(), '.config') : undefined);
  return base ? join(base, 'dot-voice-bridge', 'config.toml') : null;
}
