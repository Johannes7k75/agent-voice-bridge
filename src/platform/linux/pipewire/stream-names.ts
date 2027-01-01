// Linux only: needs PipeWire.
/** Names of the bridge's own PipeWire streams. Route checks and audio sharing apps rely on them. */
export const BRIDGE_CAPTURE_NODE = 'dot_voice_bridge_capture';
export const BRIDGE_PLAYBACK_NODE = 'dot_voice_bridge_playback';

/**
 * Nativecast recognizes Discord audio by the app name. This truthful name makes sure that the
 * bridge's playback is left out of a shared stream by default.
 */
export const BRIDGE_PLAYBACK_APP = 'Discord Dot Voice Bridge';
