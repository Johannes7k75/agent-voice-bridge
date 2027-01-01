/** What an interrupted session left behind. */
export interface Leftovers {
  /** Audio devices to remove. */
  devices: number;
  /** Connections to remove or to put back. */
  links: number;
  /** Another bridge is running, so nothing may be changed now. */
  busy: boolean;
}

export interface RepairResult extends Leftovers {
  /** True if there was something and all of it is undone. */
  repaired: boolean;
  /** Why something is still left. */
  problem?: string;
}

export const EMPTY_LEFTOVERS: Leftovers = { devices: 0, links: 0, busy: false };

/** One line for the settings window. */
export function describeLeftovers(result: Leftovers & Partial<RepairResult>): string {
  const { devices, links, busy, repaired = false, problem } = result;
  return JSON.stringify({ found: devices + links, devices, links, busy, repaired, problem });
}
