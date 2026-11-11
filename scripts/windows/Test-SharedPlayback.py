"""Exercise the packaged libmpv through its public client API on Windows."""
import argparse
import ctypes as c
import json
import os
from pathlib import Path
import time


class Event(c.Structure):
    _fields_ = [('event_id', c.c_int), ('error', c.c_int), ('reply_userdata', c.c_uint64), ('data', c.c_void_p)]

class EndFile(c.Structure):
    _fields_ = [('reason', c.c_int), ('error', c.c_int)]

class Node(c.Structure):
    pass

class NodeList(c.Structure):
    _fields_ = [('count', c.c_int), ('values', c.POINTER(Node)), ('keys', c.POINTER(c.c_char_p))]

class NodeValue(c.Union):
    _fields_ = [('string', c.c_char_p), ('flag', c.c_int), ('integer', c.c_int64),
                ('number', c.c_double), ('items', c.POINTER(NodeList))]

Node._fields_ = [('value', NodeValue), ('format', c.c_int)]

def node_value(node):
    if node.format in (1, 2):
        return node.value.string.decode('utf-8', errors='replace') if node.value.string else ''
    if node.format == 3:
        return bool(node.value.flag)
    if node.format == 4:
        return node.value.integer
    if node.format == 5:
        return node.value.number
    if node.format in (7, 8):
        items = node.value.items.contents
        if node.format == 7:
            return [node_value(items.values[i]) for i in range(items.count)]
        return {items.keys[i].decode(): node_value(items.values[i]) for i in range(items.count)}
    return None

def loaded_modules():
    kernel = c.WinDLL('kernel32', use_last_error=True)
    kernel.GetCurrentProcess.restype = c.c_void_p
    kernel.K32EnumProcessModules.argtypes = [c.c_void_p, c.POINTER(c.c_void_p), c.c_ulong, c.POINTER(c.c_ulong)]
    kernel.K32GetModuleFileNameExW.argtypes = [c.c_void_p, c.c_void_p, c.c_wchar_p, c.c_ulong]
    process = kernel.GetCurrentProcess()
    modules = (c.c_void_p * 2048)()
    needed = c.c_ulong()
    if not kernel.K32EnumProcessModules(process, modules, c.sizeof(modules), c.byref(needed)):
        raise c.WinError(c.get_last_error())
    paths = []
    for module in modules[:needed.value // c.sizeof(c.c_void_p)]:
        name = c.create_unicode_buffer(32768)
        kernel.K32GetModuleFileNameExW(process, module, name, len(name))
        paths.append(name.value)
    return paths


class Player:
    def __init__(self, library, video_output='null', hardware='no', gpu_api='d3d11'):
        self.lib = c.CDLL(str(Path(library).resolve()), winmode=0x1100)
        declarations = {
            'mpv_create': (c.c_void_p, []),
            'mpv_set_option_string': (c.c_int, [c.c_void_p, c.c_char_p, c.c_char_p]),
            'mpv_initialize': (c.c_int, [c.c_void_p]),
            'mpv_command': (c.c_int, [c.c_void_p, c.POINTER(c.c_char_p)]),
            'mpv_get_property_string': (c.c_void_p, [c.c_void_p, c.c_char_p]),
            'mpv_get_property': (c.c_int, [c.c_void_p, c.c_char_p, c.c_int, c.c_void_p]),
            'mpv_free_node_contents': (None, [c.POINTER(Node)]),
            'mpv_set_property_string': (c.c_int, [c.c_void_p, c.c_char_p, c.c_char_p]),
            'mpv_wait_event': (c.POINTER(Event), [c.c_void_p, c.c_double]),
            'mpv_free': (None, [c.c_void_p]),
            'mpv_terminate_destroy': (None, [c.c_void_p]),
        }
        for name, (result, args) in declarations.items():
            function = getattr(self.lib, name)
            function.restype, function.argtypes = result, args
        self.handle = self.lib.mpv_create()
        if not self.handle:
            raise RuntimeError('mpv_create failed')
        options = {'config': 'no', 'terminal': 'no', 'vo': video_output, 'ao': 'null',
                   'pause': 'yes', 'idle': 'yes', 'keep-open': 'yes', 'hwdec': hardware,
                   'resume-playback': 'no', 'osc': 'no', 'input-default-bindings': 'no'}
        if os.environ.get('LUNA_TEST_MPV_LOG'):
            options['log-file'] = str(Path(os.environ['LUNA_TEST_MPV_LOG']).resolve())
        if video_output == 'gpu':
            user = c.WinDLL('user32', use_last_error=True)
            user.CreateWindowExW.restype = c.c_void_p
            user.CreateWindowExW.argtypes = [c.c_ulong, c.c_wchar_p, c.c_wchar_p, c.c_ulong,
                                           c.c_int, c.c_int, c.c_int, c.c_int,
                                           c.c_void_p, c.c_void_p, c.c_void_p, c.c_void_p]
            self.window = user.CreateWindowExW(0, 'STATIC', 'Luna build validation', 0x00CF0000,
                                             0, 0, 640, 360, None, None, None, None)
            if not self.window:
                raise c.WinError(c.get_last_error())
            options.update({'gpu-api': gpu_api, 'wid': str(self.window), 'force-window': 'yes'})
        for name, value in options.items():
            self.check(self.lib.mpv_set_option_string(self.handle, name.encode(), value.encode()), name)
        self.check(self.lib.mpv_initialize(self.handle), 'initialize')

    @staticmethod
    def check(result, operation):
        if result < 0:
            raise RuntimeError(f'{operation}: libmpv error {result}')

    def get(self, name):
        value = self.lib.mpv_get_property_string(self.handle, name.encode())
        if not value:
            return None
        try:
            return c.string_at(value).decode('utf-8', errors='replace')
        finally:
            self.lib.mpv_free(value)

    def set(self, name, value):
        self.check(self.lib.mpv_set_property_string(self.handle, name.encode(), str(value).encode()), name)

    def node(self, name):
        value = Node()
        self.check(self.lib.mpv_get_property(self.handle, name.encode(), 6, c.byref(value)), name)
        try:
            return node_value(value)
        finally:
            self.lib.mpv_free_node_contents(c.byref(value))

    def pump(self, seconds=0.3):
        until = time.monotonic() + seconds
        while time.monotonic() < until:
            self.lib.mpv_wait_event(self.handle, 0.03)

    def command(self, *args):
        values = (c.c_char_p * (len(args) + 1))(*[str(arg).encode('utf-8') for arg in args], None)
        self.check(self.lib.mpv_command(self.handle, values), str(args))

    def load(self, path):
        self.command('loadfile', str(Path(path).resolve()), 'replace')
        started = False
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            event = self.lib.mpv_wait_event(self.handle, 0.05).contents
            if event.event_id == 6:
                started = True
            if event.event_id == 21 and started:
                return
            if event.event_id == 7 and started:
                ended = c.cast(event.data, c.POINTER(EndFile)).contents
                raise RuntimeError(f'Playback ended before first frame: {path}, reason {ended.reason}, error {ended.error}')
        raise RuntimeError(f'No first frame: {path}')

    def close(self):
        self.lib.mpv_terminate_destroy(self.handle)
        if getattr(self, 'window', None):
            destroy = c.WinDLL('user32').DestroyWindow
            destroy.argtypes = [c.c_void_p]
            destroy(self.window)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('library')
    parser.add_argument('--output', required=True)
    parser.add_argument('--fixtures')
    parser.add_argument('--baseline')
    parser.add_argument('--gpu', action='store_true')
    parser.add_argument('--gpu-api', choices=['d3d11', 'vulkan', 'opengl'], default='d3d11')
    parser.add_argument('--require-shared', action='store_true')
    args = parser.parse_args()
    os.environ['PATH'] = ''
    player = Player(args.library)
    try:
        report = {name: player.get(name) for name in ['mpv-version', 'mpv-configuration', 'ffmpeg-version', 'options/hwdec', 'options/audio-pitch-correction']}
        report['decoderList'] = player.node('decoder-list')
        report['decodedCodecs'] = sorted({entry['codec'] for entry in report['decoderList']})
        if args.baseline:
            before = json.loads(Path(args.baseline).read_text(encoding='utf-8-sig'))
            missing = sorted(set(before['decodedCodecs']) - set(report['decodedCodecs']))
            if missing:
                raise RuntimeError(f'Playback lost codecs: {missing}')
            report['baselineCodecComparison'] = 'PASS'
        if args.require_shared:
            expected = {'avcodec-63.dll', 'avformat-63.dll', 'avfilter-12.dll', 'avutil-61.dll', 'swresample-7.dll', 'swscale-10.dll'}
            if (Path(args.library).resolve().parent / 'luna-support-1.dll').is_file():
                expected.add('luna-support-1.dll')
            modules = [Path(p) for p in loaded_modules() if Path(p).name.lower() in expected]
            if {p.name.lower() for p in modules} != expected or any(p.parent != Path(args.library).resolve().parent for p in modules):
                raise RuntimeError(f'FFmpeg DLLs did not load from the shared package: {modules}')
            report['sharedModules'] = [str(p) for p in modules]
        if args.fixtures:
            fixtures = Path(args.fixtures)
            media_results = []
            for case in json.loads((fixtures / 'results.json').read_text(encoding='utf-8')):
                player.load(fixtures / case['file'])
                if not player.get('video-params/w'):
                    raise RuntimeError(f"No decoded video: {case['file']}")
                media_results.append({'file': case['file'], 'decoded': True})
            report['mediaCases'] = media_results
            player.load(fixtures / 'playback-controls.mkv')
            tracks = player.node('track-list')
            audio = [track['id'] for track in tracks if track['type'] == 'audio']
            subtitles = [track['id'] for track in tracks if track['type'] == 'sub']
            assert len(audio) == 2 and len(subtitles) == 1, tracks
            for track in audio:
                player.set('aid', track)
                player.pump()
                assert player.get('aid') == str(track)
            player.set('sid', subtitles[0])
            player.set('volume', 37)
            assert abs(float(player.get('volume')) - 37) < 0.01
            for speed in [0.5, 1.0, 1.5, 2.0]:
                player.set('speed', speed)
                assert abs(float(player.get('speed')) - speed) < 0.01
            player.set('speed', 1)
            equalizer = ','.join(f'equalizer=f={hz}:t=o:w=1:g={gain}' for hz, gain in zip([100,300,1000,3000,10000], [3,-2,1,4,-1]))
            player.command('af', 'add', f'@luna-equalizer:lavfi=[{equalizer}]')
            player.set('pause', 'no')
            player.pump(0.5)
            assert player.get('audio-pts') is not None
            assert any(item.get('label') == 'luna-equalizer' for item in player.node('af'))
            player.command('af', 'remove', '@luna-equalizer')
            for name in ['captions.ass', 'captions.vtt']:
                player.command('sub-add', str((fixtures / name).resolve()), 'select')
                player.pump()
                assert any(item.get('external') and item.get('selected') for item in player.node('track-list'))
            for position in [3.25, 8.0, 0.0]:
                player.set('pause', 'yes')
                player.set('start', position)
                player.load(fixtures / 'playback-controls.mkv')
                actual = float(player.get('time-pos'))
                assert abs(actual - position) < 0.15, (position, actual)
                player.command('stop')
            report['controls'] = {'audioTracks': True, 'subtitles': True, 'volume': True,
                                  'speed': True, 'fiveBandEqualizer': True, 'seekAndWarmReopen': True}
            if (fixtures / 'dvd-audio.aob').is_file():
                player.load(fixtures / 'dvd-audio.aob')
                player.set('pause', 'no')
                player.pump(0.5)
                assert player.get('audio-codec-name') == 'pcm_dvda'
                assert player.get('audio-params/samplerate') == '48000'
                assert player.get('audio-pts') is not None
                report['dvdAudioDecode'] = 'PASS'
    finally:
        player.close()
    if args.gpu:
        gpu = Player(args.library, video_output='gpu', hardware='auto-safe', gpu_api=args.gpu_api)
        try:
            gpu.load(Path(args.fixtures) / 'playback-controls.mkv')
            gpu.set('pause', 'no')
            gpu.pump(0.5)
            report['gpu'] = {name: gpu.get(name) for name in ['current-vo', 'hwdec-current', 'video-params/pixelformat', 'video-out-params/w']}
            assert report['gpu']['current-vo'] == 'gpu', report['gpu']
            screenshot = Path(args.output).resolve().with_suffix('.png')
            gpu.command('screenshot-to-file', str(screenshot), 'video')
            assert screenshot.is_file() and screenshot.stat().st_size > 100
            gpu.set('pause', 'yes')
            gpu.set('start', 2.0)
            gpu.load(Path(args.fixtures) / 'playback-controls.mkv')
            gpu.command('sub-add', str((Path(args.fixtures) / 'captions.ass').resolve()), 'select')
            gpu.pump(0.5)
            subtitle_image = screenshot.with_name(screenshot.stem + '-subtitles.png')
            gpu.command('screenshot-to-file', str(subtitle_image), 'subtitles')
            assert subtitle_image.is_file() and subtitle_image.stat().st_size > 100
            report['subtitleScreenshot'] = str(subtitle_image)
        finally:
            gpu.close()
    Path(args.output).write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps({key: value for key, value in report.items() if key not in ['decoderList', 'decodedCodecs', 'mpv-configuration']}, indent=2))


if __name__ == '__main__':
    main()
