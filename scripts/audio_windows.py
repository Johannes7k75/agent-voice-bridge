"""Windows only: PortAudio helper. Binary PCM only on stdout/stdin. No recordings or network."""
import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

# Windows would otherwise use its old code page for a pipe, and the bridge reads UTF-8.
for output in (sys.stdout, sys.stderr):
    output.reconfigure(encoding='utf-8')

RATE, CHANNELS, BLOCK = 48000, 2, 960
FRAME_BYTES = BLOCK * CHANNELS * 2

LANGUAGE = os.environ.get('AGENT_VOICE_BRIDGE_LANGUAGE', '').strip().lower().replace('_', '-').split('-')[0]
LOCALE = 'de' if LANGUAGE == 'de' else 'en'
MESSAGES = json.loads((Path(__file__).resolve().parents[1] / f'locales/{LOCALE}.json').read_text(encoding='utf-8'))

def translate(key):
    group, name = key.split('.')
    return MESSAGES[group][name]

try:
    import sounddevice as sd
except (ImportError, OSError) as exc:
    print(f'{translate("windowsAudio.libraryNotLoaded")} ({exc})', file=sys.stderr)
    sys.exit(1)

# PortAudio cannot read and write the others step by step: DirectSound returns endless silence at
# once instead of waiting for the device, and WDM-KS refuses to start.
USABLE_HOST_APIS = ('MME', 'Windows WASAPI')

def host_api(device):
    return sd.query_hostapis(device['hostapi'])['name']

def list_devices():
    """Only the devices that work here, with the numbers that the settings expect."""
    for index, device in enumerate(sd.query_devices()):
        directions = [name for name in ('input', 'output') if device[f'max_{name}_channels'] >= CHANNELS]
        if directions and host_api(device) in USABLE_HOST_APIS:
            print(f"{index:4}  {'+'.join(directions):12}  {host_api(device):14}  {device['name']}")

def select_device(selector, direction):
    if not selector.isdecimal():
        raise ValueError(translate('windowsAudio.numericIdNeeded'))
    index = int(selector)
    device = sd.query_devices(index)
    if host_api(device) not in USABLE_HOST_APIS:
        raise ValueError(translate('windowsAudio.hostApiNotUsable'))
    if device[f'max_{direction}_channels'] < CHANNELS:
        raise ValueError(translate('windowsAudio.stereoNeeded'))
    return index

def stream_options(index):
    """WASAPI refuses any rate but that of the device, unless Windows may convert it."""
    options = {'device': index, 'samplerate': RATE, 'channels': CHANNELS, 'dtype': 'int16', 'blocksize': BLOCK}
    if host_api(sd.query_devices(index)) == 'Windows WASAPI':
        options['extra_settings'] = sd.WasapiSettings(auto_convert=True)
    return options

def is_voicemeeter_running():
    try:
        tasks = subprocess.run(['tasklist', '/FO', 'CSV', '/NH'], capture_output=True, timeout=10,
                               creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0), check=True)
    except (OSError, subprocess.SubprocessError):
        return True  # Unknown, and a wrong warning would only confuse.
    return any(line.lower().startswith(b'"voicemeeter') for line in tasks.stdout.splitlines())

def print_warnings(selectors):
    """The devices of Voicemeeter also exist while it is closed, but then they only carry silence."""
    devices = [sd.query_devices(int(selector)) for selector in selectors] or sd.query_devices()
    if any('voicemeeter' in device['name'].lower() for device in devices) and not is_voicemeeter_running():
        print(translate('windowsAudio.voicemeeterClosed'))

def capture(index):
    with sd.RawInputStream(**stream_options(index)) as stream:
        while True:
            data, overflow = stream.read(BLOCK)
            if overflow:
                print(translate('windowsAudio.captureOverflow'), file=sys.stderr)
            sys.stdout.buffer.write(data)
            sys.stdout.buffer.flush()

def playback(index):
    with sd.RawOutputStream(**stream_options(index)) as stream:
        while True:
            data = sys.stdin.buffer.read(FRAME_BYTES)
            if len(data) != FRAME_BYTES:
                break
            stream.write(data)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['list', 'check', 'capture', 'playback'])
    parser.add_argument('devices', nargs='*')
    args = parser.parse_args()
    device = args.devices[0] if args.devices else ''
    if args.mode == 'list':
        list_devices()
    elif args.mode == 'check':
        print_warnings(args.devices)
    elif args.mode == 'capture':
        capture(select_device(device, 'input'))
    else:
        playback(select_device(device, 'output'))

if __name__ == '__main__':
    try:
        main()
    except (KeyboardInterrupt, BrokenPipeError):
        pass
    except Exception as exc:
        print(f'{translate("windowsAudio.error")}: {exc}', file=sys.stderr)
        sys.exit(1)
