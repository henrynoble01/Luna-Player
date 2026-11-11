import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const [baselineArg, candidateArg, artifactsArg, profile = 'core'] = process.argv.slice(2);
if (!baselineArg || !candidateArg || !artifactsArg) {
  throw new Error('Usage: node Test-CoreMediaTools.mjs <full-package-bin> <core-package-bin> <artifacts>');
}
const baseline = path.resolve(baselineArg);
const candidate = path.resolve(candidateArg);
const artifacts = path.resolve(artifactsArg);
fs.mkdirSync(artifacts, { recursive: true });
function run(directory, tool, args, binary = false) {
  const result = spawnSync(path.join(directory, `${tool}.exe`), args, {
    windowsHide: true,
    env: { SystemRoot: process.env.SystemRoot, PATH: '' },
    encoding: binary ? undefined : 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: 120000,
  });
  if (result.error || result.status !== 0) {
    throw new Error(`${tool} ${args.join(' ')} failed: ${result.error ?? result.stderr}`);
  }
  return result.stdout;
}
function list(directory, kind, pattern) {
  return [...new Set(run(directory, 'ffmpeg', ['-hide_banner', `-${kind}`])
    .split(/\r?\n/).flatMap(line => line.match(pattern)?.[1]?.split(',') ?? []).filter(name => name !== '='))].sort();
}
const codecs = directory => list(directory, 'codecs', /^\s*D[A-Z.]{5}\s+(\S+)/);
const demuxers = directory => list(directory, 'demuxers', /^ D[ E][ d]\s+(\S+)/);
const devices = new Set(list(baseline, 'devices', /^\s*D[E ]\s+(\S+)/));
const beforeCodecs = codecs(baseline), afterCodecs = codecs(candidate);
const beforeFormats = demuxers(baseline).filter(name => !devices.has(name));
const afterFormats = demuxers(candidate);
const missingCodecs = beforeCodecs.filter(name => !afterCodecs.includes(name));
const missingFormats = beforeFormats.filter(name => !afterFormats.includes(name));
const capabilities = {
  decodedCodecs: { before: beforeCodecs.length, after: afterCodecs.length, missing: missingCodecs },
  fileDemuxers: { before: beforeFormats.length, after: afterFormats.length, missing: missingFormats },
  excludedCaptureDevices: [...devices],
  coreEncoders: list(candidate, 'encoders', /^\s*[VAS][A-Z.]{5}\s+(\S+)/),
};
fs.writeFileSync(path.join(artifacts, 'capabilities.json'), JSON.stringify(capabilities, null, 2));
if (missingCodecs.length || missingFormats.length) {
  throw new Error(`Core lost input support: ${JSON.stringify(capabilities)}`);
}
const allowedEncoders = profile === 'shared-player'
  ? ['rawvideo', 'wrapped_avframe', 'ac3', 'png', 'mjpeg']
  : ['rawvideo', 'wrapped_avframe'];
if (baseline !== candidate && capabilities.coreEncoders.some(name => !allowedEncoders.includes(name))) {
  throw new Error(`Unexpected export encoders in the core package: ${capabilities.coreEncoders.join(', ')}`);
}

const cases = [
  ['h264-aac.mp4', ['-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac']],
  ['hevc-ac3.mkv', ['-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error:pools=none', '-c:a', 'ac3']],
  ['vp9-opus.webm', ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus']],
  ['mpeg4-mp3.avi', ['-c:v', 'mpeg4', '-c:a', 'libmp3lame']],
  ['prores-pcm.mov', ['-c:v', 'prores_ks', '-profile:v', '0', '-pix_fmt', 'yuv422p10le', '-c:a', 'pcm_s16le']],
  ['av1-opus.mkv', ['-c:v', 'libaom-av1', '-cpu-used', '8', '-threads', '2', '-c:a', 'libopus']],
  ['wmv-wma.wmv', ['-c:v', 'wmv2', '-c:a', 'wmav2']],
  ['transport.ts', ['-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-f', 'mpegts']],
  ['transport.m2ts', ['-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-f', 'mpegts']],
  ['mobile.3gp', ['-c:v', 'mpeg4', '-c:a', 'aac', '-ar', '44100', '-f', '3gp']],
  ['apple.m4v', ['-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-f', 'mp4']],
  ['unicode-旅行.mp4', ['-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac']],
];
const quiet = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
for (const [name, options] of cases) {
  const file = path.join(artifacts, name);
  if (!fs.existsSync(file)) run(baseline, 'ffmpeg', [...quiet, '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '0.6', ...options, '-y', file]);
}
for (const extension of ['png', 'jpg', 'webp', 'gif', 'bmp', 'tiff']) {
  const name = `image.${extension}`, file = path.join(artifacts, name);
  if (!fs.existsSync(file)) run(baseline, 'ffmpeg', [...quiet, '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=1', '-frames:v', '1', '-y', file]);
  cases.push([name]);
}
const svg = path.join(artifacts, 'image.svg');
if (!fs.existsSync(svg)) fs.writeFileSync(svg, `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180">
<rect width="320" height="180" fill="#183048"/><circle cx="60" cy="60" r="35" fill="#f0a040"/>
<text x="15" y="135" fill="white" font-family="Arial" font-size="22">Luna مرحبا 旅行</text></svg>`, 'utf8');
cases.push(['image.svg']);
for (const degrees of [90, 180, 270]) {
  const name = `rotated-${degrees}.mp4`, file = path.join(artifacts, name);
  if (!fs.existsSync(file)) run(baseline, 'ffmpeg', [...quiet, '-i', path.join(artifacts, 'h264-aac.mp4'),
    '-c', 'copy', '-metadata:s:v:0', `rotate=${degrees}`, '-y', file]);
  cases.push([name]);
}
const results = [];
for (const [name] of cases) {
  const file = path.join(artifacts, name);
  const probeArgs = ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,duration:format=duration', '-of', 'json', file];
  const oldMetadata = JSON.parse(run(baseline, 'ffprobe', probeArgs));
  const newMetadata = JSON.parse(run(candidate, 'ffprobe', probeArgs));
  if (JSON.stringify(oldMetadata) !== JSON.stringify(newMetadata)) throw new Error(`Metadata changed: ${name}`);
  const seek = name.startsWith('image.') ? [] : ['-ss', '0.06'];
  const thumbnailArgs = [...quiet, ...seek, '-i', file, '-map', '0:v:0', '-frames:v', '1', '-vf',
    'scale=w=160:h=90:flags=lanczos,format=rgba', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'];
  const oldFrame = run(baseline, 'ffmpeg', thumbnailArgs, true);
  const newFrame = run(candidate, 'ffmpeg', thumbnailArgs, true);
  if (newFrame.length !== 160 * 90 * 4) throw new Error(`Thumbnail size changed: ${name}`);
  // Different optimization/library versions may round pixels differently.
  let maxDifference = 0, totalDifference = 0;
  for (let i = 0; i < newFrame.length; i++) {
    const difference = Math.abs(newFrame[i] - oldFrame[i]);
    totalDifference += difference;
    maxDifference = Math.max(maxDifference, difference);
  }
  const meanDifference = totalDifference / newFrame.length;
  if (meanDifference > 1 || maxDifference > 16) throw new Error(`Thumbnail appearance changed: ${name} (${meanDifference}/${maxDifference})`);
  results.push({ file: name, metadata: 'PASS', thumbnail: 'PASS', meanPixelDifference: meanDifference, maxPixelDifference: maxDifference });
}
fs.writeFileSync(path.join(artifacts, 'results.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify({ capabilities, cleanPath: true, mediaCasesPassed: results.length }, null, 2));
