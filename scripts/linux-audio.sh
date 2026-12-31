#!/usr/bin/env bash
# Linux only: creates or removes the two virtual audio devices for ChatGPT. They exist until the next
# login. Default devices are never changed.
set -euo pipefail

message() {
  if [[ ${AGENT_VOICE_BRIDGE_LANGUAGE:-en} =~ ^[dD][eE]([-_].*)?$ ]]; then
    printf '%s\n' "$2"
  else
    printf '%s\n' "$1"
  fi
}

create_sink() {
  local name=$1 label=$2
  if pactl list short sinks | cut -f2 | grep -Fxq "$name"; then
    message "Already exists: $label" "Schon vorhanden: $label"
    return
  fi
  pactl load-module module-null-sink "sink_name=$name" "sink_properties=device.description=$label" >/dev/null
  message "Created: $label" "Angelegt: $label"
}

setup() {
  create_sink dot_bridge_out Dot_Output
  create_sink dot_bridge_in Dot_Microphone
  echo
  message 'ChatGPT output: Dot_Output' 'Ausgabe von ChatGPT: Dot_Output'
  message 'ChatGPT microphone: Monitor of Dot_Microphone' 'Mikrofon von ChatGPT: Monitor von Dot_Microphone'
}

# Matches only the two exact names created above.
cleanup() {
  pactl list short modules |
    awk '$2 == "module-null-sink" && /(^|[[:space:]])sink_name=dot_bridge_(out|in)([[:space:]]|$)/ { print $1 }' |
    while read -r module_id; do
      pactl unload-module "$module_id"
      message "Removed: module $module_id" "Entfernt: Modul $module_id"
    done
}

case "${1:-setup}" in
  setup) setup ;;
  cleanup) cleanup ;;
  *)
    message "Usage: $0 setup|cleanup" "Aufruf: $0 setup|cleanup" >&2
    exit 2
    ;;
esac
