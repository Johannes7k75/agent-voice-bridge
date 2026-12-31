"""Stand-in for the real module, so that the Windows helper can be tested without a sound card."""
import json
import os
import sys

HOST_APIS = [{'name': 'MME'}, {'name': 'Windows WASAPI'}, {'name': 'Windows DirectSound'}]
DEVICES = [
    {'name': 'Gerät 日本', 'hostapi': 0, 'max_input_channels': 2, 'max_output_channels': 2},
    {'name': 'Voicemeeter', 'hostapi': 1, 'max_input_channels': 2, 'max_output_channels': 2},
    {'name': 'Headset', 'hostapi': 1, 'max_input_channels': 1, 'max_output_channels': 0},
    {'name': 'Voicemeeter', 'hostapi': 2, 'max_input_channels': 2, 'max_output_channels': 2},
]


def query_devices(index=None):
    return DEVICES if index is None else DEVICES[index]


def query_hostapis(index):
    return HOST_APIS[index]


class WasapiSettings:
    def __init__(self, auto_convert):
        self.auto_convert = auto_convert


class _Stream:
    def __init__(self, extra_settings=None, **options):
        self.options = {**options, 'converts': bool(extra_settings and extra_settings.auto_convert)}

    def __enter__(self):
        print(json.dumps(self.options), file=sys.stderr)
        return self

    def __exit__(self, *_):
        pass


class RawInputStream(_Stream):
    """Records three frames and then reports a problem."""

    blocks = 0

    def read(self, frames):
        self.blocks += 1
        if self.blocks > 3:
            raise RuntimeError('unplugged')
        return bytes([self.blocks]) * (frames * 4), False


class RawOutputStream(_Stream):
    def write(self, data):
        with open(os.environ['PLAYED_FILE'], 'ab') as file:
            file.write(data)
