"""PortAudio helper. Binary PCM only on stdout/stdin. No recordings or network."""
import argparse
import sys
import sounddevice as sd

RATE, CHANNELS, BLOCK = 48000, 2, 960
FRAME_BYTES = BLOCK * CHANNELS * 2

def select_device(selector, direction):
    if not selector.isdecimal():
        raise ValueError('Use the explicit numeric audio-device ID from the device list.')
    index = int(selector)
    device = sd.query_devices(index)
    if device[f'max_{direction}_channels'] < CHANNELS:
        raise ValueError('Selected device does not offer two channels.')
    return index

def capture(index):
    with sd.RawInputStream(device=index, samplerate=RATE, channels=CHANNELS, dtype='int16', blocksize=BLOCK) as stream:
        while True:
            data, overflow = stream.read(BLOCK)
            if overflow:
                print('Capture overflow', file=sys.stderr)
            sys.stdout.buffer.write(data)
            sys.stdout.buffer.flush()

def playback(index):
    with sd.RawOutputStream(device=index, samplerate=RATE, channels=CHANNELS, dtype='int16', blocksize=BLOCK) as stream:
        while True:
            data = sys.stdin.buffer.read(FRAME_BYTES)
            if len(data) != FRAME_BYTES:
                break
            stream.write(data)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['list','capture','playback'])
    parser.add_argument('device', nargs='?')
    args = parser.parse_args()
    if args.mode == 'list':
        print(sd.query_devices())
    elif args.mode == 'capture':
        capture(select_device(args.device or '', 'input'))
    else:
        playback(select_device(args.device or '', 'output'))

if __name__ == '__main__':
    try:
        main()
    except (KeyboardInterrupt, BrokenPipeError):
        pass
    except Exception as exc:
        print(f'Audio error: {exc}', file=sys.stderr)
        sys.exit(1)
