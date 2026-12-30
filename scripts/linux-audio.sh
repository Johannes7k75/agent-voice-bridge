#!/usr/bin/env bash
set -euo pipefail
# Only temporary per-user PipeWire/PulseAudio sinks. No default device changes.
case "${1:-setup}" in
 setup)
  for name in dot_bridge_out dot_bridge_in; do
   if pactl list short sinks | cut -f2 | grep -Fxq "$name"; then echo "Already exists: $name"; continue; fi
   if [ "$name" = dot_bridge_out ]; then label=Dot_Output; else label=Dot_Microphone; fi
   pactl load-module module-null-sink sink_name="$name" sink_properties=device.description="$label" >/dev/null
  done
  echo 'Dot output -> Dot_Output; Dot microphone -> Monitor of Dot_Microphone.'
  echo 'Bridge capture dot_bridge_out.monitor; playback dot_bridge_in.'
  pactl list short sinks
  pactl list short sources
  ;;
 cleanup)
  # Match only the two exact module-owned sink names created above.
  pactl list short modules | awk '$2=="module-null-sink" && $0 ~ /(^|[[:space:]])sink_name=dot_bridge_(out|in)([[:space:]]|$)/ {print $1}' | while read -r id; do pactl unload-module "$id"; done
  ;;
 *) echo "Usage: $0 setup|cleanup" >&2; exit 2;;
esac
