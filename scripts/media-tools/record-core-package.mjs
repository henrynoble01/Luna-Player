// Deliberate release-pin update after the core build and compatibility gate.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const [prefixArg, archiveArg] = process.argv.slice(2);
if (!prefixArg || !archiveArg) throw new Error('Usage: record-core-package.mjs <build-prefix> <package-archive>');
const prefix = path.resolve(prefixArg), archive = path.resolve(archiveArg);
const resource = path.join(root, 'src-tauri/resources/media-tools');
const buildLockPath = path.join(root, 'scripts/media-tools/core-build.lock.json');
const buildLock = JSON.parse(fs.readFileSync(buildLockPath, 'utf8'));
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const writeJson = (name, data) => fs.writeFileSync(path.join(resource, name), `${JSON.stringify(data, null, 2)}\n`);
const output = spawnSync(path.join(prefix, 'bin/ffmpeg.exe'), ['-version'], { encoding: 'utf8', windowsHide: true });
if (output.status !== 0) throw new Error(output.stderr || 'Core ffmpeg did not start');
const version = output.stdout.split(/\r?\n/)[0];
if (!version.includes('luna-core-1')) throw new Error('Not the expected core build');
const configuration = output.stdout.split(/\r?\n/).find(line => line.startsWith('configuration:'));
const sourceUrl = `https://github.com/FFmpeg/FFmpeg/tree/${buildLock.sourceCommit}`;
const dependencies = [...output.stdout.matchAll(/^(lib\w+)\s+([\d. ]+)\s+\//gm)].map(match => ({
  name: match[1], version: match[2].replaceAll(' ', ''),
  license: 'GPL-3.0-or-later (configured aggregate build)', source: sourceUrl,
}));
dependencies.push({ name: 'BtbN compiler and external input-codec libraries', version: buildLock.image,
  license: 'Individual upstream licenses; GPL-3.0-or-later aggregate', source: 'https://github.com/BtbN/FFmpeg-Builds' });
for (const dependency of buildLock.additionalSources) {
  dependencies.push({ name: dependency.name, version: dependency.commit,
    license: 'GPL-3.0-or-later aggregate; individual upstream license applies', source: dependency.url });
}
const binaries = fs.readdirSync(path.join(prefix, 'bin')).filter(name => /\.(dll|exe)$/i.test(name)).sort();
for (const required of ['ffmpeg.exe', 'ffprobe.exe']) if (!binaries.includes(required)) throw new Error(`Missing ${required}`);
const files = binaries.map(name => ({ path: name, archivePath: `bin/${name}`, sha256: hash(path.join(prefix, 'bin', name)) }));
files.push({ path: 'licenses/FFmpeg.GPL-3.0.txt', archivePath: 'LICENSE.txt', sha256: hash(path.join(prefix, 'LICENSE.txt')) });
for (const name of fs.readdirSync(path.join(prefix, 'licenses'))) {
  files.push({ path: `licenses/${name}`, archivePath: `licenses/${name}`, sha256: hash(path.join(prefix, 'licenses', name)) });
}
const lock = {
  schemaVersion: 2, profile: 'core', version: '9.0.2-luna-core-1', architecture: 'x86_64', linkage: 'shared',
  asset: path.basename(archive), directory: 'luna-core-ffmpeg-9.0.2-win64-r1', archiveSha256: hash(archive),
  sourceCommit: buildLock.sourceCommit, buildRecipeSha256: hash(path.join(root, 'scripts/media-tools/build-core.sh')),
  buildLockSha256: hash(buildLockPath), files,
};
const source = { url: sourceUrl, retrievedAt: new Date().toISOString(),
  provenance: `Locally compiled core profile from SHA-256-verified FFmpeg source ${buildLock.sourceSha256}; digest-pinned builder ${buildLock.image}; recipe SHA-256 ${lock.buildRecipeSha256}` };
const manifest = {
  schemaVersion: 1, status: 'approved', profile: 'core', target: { os: 'windows', architecture: 'x86_64' },
  tools: ['ffmpeg', 'ffprobe'].map(name => ({ name, path: `${name}.exe`, version: '9.0.2', build: version,
    architecture: 'x86_64', source,
    licenses: [{ name: 'GNU General Public License version 3 or later', spdx: 'GPL-3.0-or-later', noticeFile: 'licenses/FFmpeg.GPL-3.0.txt' }],
    sha256: files.find(file => file.path === `${name}.exe`).sha256, dependencies })),
  runtimeFiles: files.filter(file => file.path.endsWith('.dll')).map(({ path, sha256 }) => ({ path, sha256 })),
};
writeJson('ffmpeg.lock.json', lock);
writeJson('manifest.json', manifest);
writeJson('dependency-versions.json', {
  package: lock.version, profile: 'core', sourceCommit: buildLock.sourceCommit, sourceSha256: buildLock.sourceSha256,
  builderImage: buildLock.image, buildRecipeSha256: lock.buildRecipeSha256, components: dependencies, configuration,
  additionalSources: buildLock.additionalSources,
  builderInventory: fs.readFileSync(path.join(prefix, '../dependency-versions.txt'), 'utf8').trim().split(/\r?\n/),
  builderInventoryNote: 'The image inventory includes unused build dependencies. Enabled linked features are recorded in the configuration above.',
});
fs.writeFileSync(path.join(resource, 'licenses/FFmpeg.BUILD.txt'), [
  'Luna Player core FFmpeg build (metadata and thumbnails)',
  `Source: ${sourceUrl}`, `Source archive SHA-256: ${buildLock.sourceSha256}`,
  `Builder: ${buildLock.image}`, `Recipe SHA-256: ${lock.buildRecipeSha256}`,
  'Recipe: scripts/media-tools/build-core.sh in the Luna Player source distribution', '', output.stdout.trim().replace(/\r\n/g, '\n'), '',
].join('\n'));
console.log(JSON.stringify({ version: lock.version, archiveBytes: fs.statSync(archive).size,
  binaryBytes: binaries.reduce((sum, name) => sum + fs.statSync(path.join(prefix, 'bin', name)).size, 0),
  binaries, archiveSha256: lock.archiveSha256 }, null, 2));
