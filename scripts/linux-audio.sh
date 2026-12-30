#!/usr/bin/env bash
# Creates or removes the two virtual audio devices for ChatGPT. They exist until the next login.
# Default devices are never changed.
set -euo pipefail

create_sink() {
  local name=$1 label=$2
  if pactl list short sinks | cut -f2 | grep -Fxq "$name"; then
    echo "Schon vorhanden: $label"
    return
  fi
  pactl load-module module-null-sink "sink_name=$name" "sink_properties=device.description=$label" >/dev/null
  echo "Angelegt: $label"
}

setup() {
  create_sink dot_bridge_out Dot_Output
  create_sink dot_bridge_in Dot_Microphone
  echo
  echo 'Ausgabe von ChatGPT:  Dot_Output'
  echo 'Mikrofon von ChatGPT: Monitor von Dot_Microphone'
}

# Matches only the two exact names created above.
cleanup() {
  pactl list short modules |
    awk '$2 == "module-null-sink" && /(^|[[:space:]])sink_name=dot_bridge_(out|in)([[:space:]]|$)/ { print $1 }' |
    while read -r module_id; do
      pactl unload-module "$module_id"
      echo "Entfernt: Modul $module_id"
    done
}

case "${1:-setup}" in
  setup) setup ;;
  cleanup) cleanup ;;
  *)
    echo "Aufruf: $0 setup|cleanup" >&2
    exit 2
    ;;
esac
