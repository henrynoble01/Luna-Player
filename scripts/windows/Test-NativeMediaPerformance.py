"""Compare the same decode/thumbnail workload with interleaved Windows runs."""
import argparse
import json
import os
from pathlib import Path
import statistics
import subprocess
import time

p = argparse.ArgumentParser()
p.add_argument('baseline')
p.add_argument('candidate')
p.add_argument('fixture')
p.add_argument('--output', required=True)
args = p.parse_args()
fixture = str(Path(args.fixture).resolve())
def measure(directory):
    command = [str(Path(directory).resolve() / 'ffmpeg.exe'), '-hide_banner', '-nostdin',
               '-loglevel', 'error', '-threads', '2', '-filter_threads', '2', '-i', fixture,
               '-an', '-vf', 'scale=160:90:flags=lanczos,format=rgba', '-frames:v', '300',
               '-pix_fmt', 'rgba', '-f', 'rawvideo', '-y', 'NUL']
    start = time.perf_counter()
    result = subprocess.run(command, capture_output=True, timeout=90,
                            env={**os.environ, 'PATH': ''}, creationflags=0x08000000)
    if result.returncode:
        raise RuntimeError(result.stderr.decode('utf-8', errors='replace'))
    return time.perf_counter() - start

measure(args.baseline)
measure(args.candidate)
times = {'baseline': [], 'candidate': []}
for round in range(5):
    order = ['baseline', 'candidate'] if round % 2 == 0 else ['candidate', 'baseline']
    for name in order:
        times[name].append(measure(getattr(args, name)))
medians = {name: statistics.median(values) for name, values in times.items()}
ratio = medians['candidate'] / medians['baseline']
report = {'fixture': fixture, 'workload': '300 frames: H.264 1080p decode + Lanczos RGBA thumbnails; two threads',
          'seconds': times, 'medianSeconds': medians, 'candidateToBaselineRatio': ratio,
          'result': 'PASS' if ratio <= 1.10 else 'REGRESSION'}
Path(args.output).write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
print(json.dumps(report, indent=2))
if ratio > 1.10:
    raise SystemExit('Candidate exceeded the 10% performance-regression gate.')
