// Deliberately record a tested libmpv + FFmpeg release as one atomic package.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const [prefixArg, archiveArg] = process.argv.slice(2);
if (!prefixArg || !archiveArg) throw Error('Usage: record-shared-package.mjs <build-prefix> <new-archive>');
const prefix = path.resolve(prefixArg), archive = path.resolve(archiveArg);
if (fs.existsSync(archive)) throw Error('Use a new archive filename to avoid retaining obsolete ZIP entries.');
const resource = path.join(root, 'src-tauri/resources/media-tools');
const playback = path.join(root, 'src-tauri/resources/playback');
const lockPath = path.join(root, 'scripts/media-tools/shared-build.lock.json');
if (fs.readFileSync(lockPath, 'utf8').includes('\r')) throw Error('Normalize the build lock to LF before pinning.');
const build = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const json = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const result = spawnSync(path.join(prefix, 'bin/ffmpeg.exe'), ['-version'], {
  encoding: 'utf8', windowsHide: true, env: {SystemRoot: process.env.SystemRoot, PATH: ''},
});
const suffix = `luna-shared-${build.revision}`;
if (result.status !== 0 || !result.stdout.includes(suffix)) throw Error('Unexpected shared FFmpeg build');
const versionText = result.stdout.trim().replace(/\r\n/g, '\n');
const binaries = fs.readdirSync(path.join(prefix, 'bin')).filter(name => /\.(dll|exe)$/i.test(name)).sort();
for (const name of ['ffmpeg.exe', 'ffprobe.exe', 'libmpv-2.dll']) {
  if (!binaries.includes(name)) throw Error(`Missing ${name}`);
}
const files = binaries.map(name => ({path: name, archivePath: `bin/${name}`, sha256: hash(path.join(prefix, 'bin', name))}));
const runtimeFiles = files.filter(file => file.path.endsWith('.dll')).map(({path, sha256}) => ({path, sha256}));
const mpv = files.find(file => file.path === 'libmpv-2.dll');
const native = {library: 'libmpv-2.dll', architecture: 'x86_64', approved: true, sha256: mpv.sha256,
  runtimeFiles: runtimeFiles.filter(file => file.path !== 'libmpv-2.dll')};
if (fs.readFileSync(path.join(prefix, 'native-runtime.json'), 'utf8') !== JSON.stringify(native, null, 2) + '\n') {
  throw Error('Build-generated native manifest does not match the tested binaries.');
}
files.push({path: 'native-runtime.json', archivePath: 'native-runtime.json', sha256: hash(path.join(prefix, 'native-runtime.json'))});
files.push({path: 'licenses/FFmpeg.GPL-3.0.txt', archivePath: 'LICENSE.txt', sha256: hash(path.join(prefix, 'LICENSE.txt'))});
for (const name of fs.readdirSync(path.join(prefix, 'licenses')).sort()) {
  files.push({path: `licenses/${name}`, archivePath: `licenses/${name}`, sha256: hash(path.join(prefix, 'licenses', name))});
}
const directory = `luna-shared-player-win64-r${build.revision}${build.supportExports ? '-' + build.supportExports.sha256.slice(0,8) : ''}`;
const stageRoot = path.join(root, 'src-tauri/target/shared-runtime/archive-stage');
const stage = path.join(stageRoot, directory);
if (fs.existsSync(stage)) throw Error('Archive staging directory already exists; preserve it and use a fresh release stage.');
for (const file of files) {
  const destination = path.join(stage, file.archivePath);
  fs.mkdirSync(path.dirname(destination), {recursive: true});
  fs.copyFileSync(path.join(prefix, file.archivePath), destination);
}
fs.mkdirSync(path.dirname(archive), {recursive: true});
const zip = spawnSync('C:/Program Files/7-Zip/7z.exe', ['a', '-tzip', '-mx=9', archive, directory, '-bso0', '-bsp0'], {
  cwd: stageRoot, windowsHide: true, encoding: 'utf8',
});
if (zip.status !== 0) throw Error(zip.stderr || 'Archive creation failed');
const lock = {schemaVersion: 3, profile: 'core', version: `9.0.2-${suffix}`, architecture: 'x86_64', linkage: 'shared',
  asset: path.basename(archive), directory, archiveSha256: hash(archive), sourceCommit: build.sourceCommit,
  buildRecipeSha256: hash(path.join(root, 'scripts/media-tools/build-shared-ffmpeg.sh')),
  mpvBuildRecipeSha256: hash(path.join(root, 'scripts/media-tools/build-shared-mpv.sh')),
  supportBuildRecipeSha256: hash(path.join(root, 'scripts/media-tools/build-shared-support.sh')),
  buildLockSha256: hash(lockPath), files};
const sourceUrl = `https://github.com/FFmpeg/FFmpeg/tree/${build.sourceCommit}`;
const source = {url: sourceUrl, retrievedAt: new Date().toISOString(),
  provenance: `Shared player build from verified source ${build.sourceSha256}; compiler image ${build.image}; build lock SHA-256 ${lock.buildLockSha256}`};
const dependencies = build.additionalSources.map(dependency => ({name: dependency.name, version: dependency.commit,
  license: 'Individual upstream licenses; GPL-3.0-or-later aggregate build', source: dependency.url}));
dependencies.push({name: 'FFmpeg and compiler-image dependencies', version: build.image,
  license: 'Individual upstream licenses; GPL-3.0-or-later aggregate build', source: 'https://github.com/BtbN/FFmpeg-Builds'});
const manifest = {schemaVersion: 1, status: 'approved', profile: 'core', target: {os: 'windows', architecture: 'x86_64'},
  tools: ['ffmpeg','ffprobe'].map(name => ({name, path: `${name}.exe`, version: '9.0.2', build: versionText.split('\n')[0],
    architecture: 'x86_64', source, sha256: files.find(file => file.path === `${name}.exe`).sha256,
    licenses: [{name: 'GNU General Public License version 3 or later', spdx: 'GPL-3.0-or-later', noticeFile: 'licenses/FFmpeg.GPL-3.0.txt'}], dependencies})),
  runtimeFiles};
json(path.join(resource, 'ffmpeg.lock.json'), lock);
json(path.join(resource, 'manifest.json'), manifest);
json(path.join(resource, 'dependency-versions.json'), {package: lock.version, profile: 'core-shared-player',
  sourceCommit: build.sourceCommit, sourceSha256: build.sourceSha256, builderImage: build.image,
  buildRecipeSha256: lock.buildRecipeSha256, mpvBuildRecipeSha256: lock.mpvBuildRecipeSha256,
  supportBuildRecipeSha256: lock.supportBuildRecipeSha256,
  buildLockSha256: lock.buildLockSha256,
  components: dependencies, additionalSources: build.additionalSources, additionalFiles: build.additionalFiles,
  supportExports: build.supportExports,
  ffmpegConfiguration: versionText, mpvConfiguration: fs.readFileSync(path.join(prefix, '../mpv-config.h'), 'utf8'),
  builderInventory: fs.readFileSync(path.join(prefix, '../dependency-versions.txt'), 'utf8').trim().split(/\r?\n/),
  sharedSupport: {libraries: fs.readFileSync(path.join(prefix, 'support/libraries.txt'), 'utf8').trim().split('\n'),
    originalArchiveHashes: fs.readFileSync(path.join(prefix, 'support/input-archives.sha256'), 'utf8').trim().split('\n'),
    exportsSha256: hash(path.join(prefix, 'support/luna-support.def'))},
  subtitleCargoLockSha256: hash(path.join(prefix, '../subrandr-Cargo.lock'))});
fs.writeFileSync(path.join(resource, 'licenses/FFmpeg.BUILD.txt'), [
  'Luna Player shared playback / metadata / thumbnail runtime', `Source: ${sourceUrl}`,
  `Builder: ${build.image}`, `Build lock SHA-256: ${lock.buildLockSha256}`,
  'Recipes: scripts/media-tools/build-shared-{support,ffmpeg,mpv}.sh in the application source distribution', '', versionText, '',
].join('\n'));
const mpvSource = build.additionalSources.find(source => source.name === 'mpv');
json(path.join(playback, 'libmpv.lock.json'), {schemaVersion: 2, library: 'libmpv-2.dll', architecture: 'x86_64',
  packageLock: '../media-tools/ffmpeg.lock.json', source: mpvSource, pinned: {librarySha256: mpv.sha256, archiveSha256: lock.archiveSha256}});
fs.writeFileSync(path.join(playback, 'licenses/libmpv.NOTICE.txt'), [
  'libmpv - Luna Player shared runtime', `Source: ${mpvSource.url}`, `Source SHA-256: ${mpvSource.sha256}`,
  `Library SHA-256: ${mpv.sha256}`, `Builder: ${build.image}`,
  'Source license: GPL-2.0-or-later; aggregate with shared FFmpeg: GPL-3.0-or-later.',
  'Source patch: explicitly request dynamic linkage for the six FFmpeg libraries in meson.build.',
  'Build recipe: scripts/media-tools/build-shared-mpv.sh; source pins: shared-build.lock.json.',
  'License texts and dependency inventory are in resources/media-tools/licenses and dependency-versions.json.', '',
].join('\n'));
console.log(JSON.stringify({archive, archiveBytes: fs.statSync(archive).size,
  binaryBytes: binaries.reduce((total, name) => total + fs.statSync(path.join(prefix, 'bin', name)).size, 0),
  binaries, archiveSha256: lock.archiveSha256}, null, 2));
