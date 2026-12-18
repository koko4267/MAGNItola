const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { normalizeSoundCloudUrl } = require('./js/soundcloud-origin.js');
const { readId3Frames } = require('./id3-reader.cjs');

const directoryWrites = new Map();

function getTrackRequest(payload) {
  const fileName = payload.fileName;
  if (
    typeof fileName !== 'string' ||
    /[<>:"/\\|?*]/.test(fileName) ||
    Array.from(fileName).some((character) => character.charCodeAt(0) < 32) ||
    path.extname(fileName) !== '.mp3'
  ) {
    throw new Error('Invalid MP3 file name');
  }

  const id = /^\d{1,32}$/.test(String(payload.soundCloudId)) ? String(payload.soundCloudId) : null;
  const url = normalizeSoundCloudUrl(payload.soundCloudUrl);
  if (!id && !url) throw new Error('trackIdentityMissing');
  const urlHash = url && createHash('sha256').update(url).digest('hex');
  const suffix = id || urlHash.slice(0, 20);
  return { stem: path.basename(fileName, '.mp3'), id, url, urlHash, suffix };
}

const identityFrames = new Map([
  ['TXXX', 4096],
  ['WXXX', 4096]
]);

async function matchesTrack(filePath, track) {
  let urlMatches = false;
  for await (const [type, data] of readId3Frames(filePath, identityFrames)) {
    if (data[0] !== 0) continue;
    const separator = data.indexOf(0, 1);
    if (separator === -1) continue;
    const description = data.toString('latin1', 1, separator);
    const value = data.toString('latin1', separator + 1).replace(/\0+$/, '');
    // An explicit ID takes precedence even if an earlier permalink matched.
    if (type === 'TXXX' && description === 'SoundCloud Track ID' && track.id) return value === track.id;
    if (type === 'TXXX' && description === 'SoundCloud URL SHA-256' && track.urlHash) {
      urlMatches ||= value === track.urlHash;
    }
    if (type === 'WXXX' && !description && track.url) {
      urlMatches ||= track.url === normalizeSoundCloudUrl(value);
    }
  }
  return urlMatches;
}

function trimStem(stem, maxLength) {
  const truncated = stem.slice(0, maxLength).replace(/[\uD800-\uDBFF]$/, '');
  return truncated.trimEnd();
}

async function inspectTarget(directory, fileName, track) {
  const filePath = path.join(directory, fileName);
  try {
    const stat = await fs.lstat(filePath);
    const exists = stat.isFile() && (await matchesTrack(filePath, track));
    return { exists, occupied: true, filePath, fileName };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { exists: false, occupied: false, filePath, fileName };
  }
}

async function findTrackTarget(directory, track) {
  const base = await inspectTarget(directory, `${trimStem(track.stem, 251)}.mp3`, track);
  if (base.exists) return base;

  const marker = ` [${track.suffix}]`;
  const stem = trimStem(track.stem, 251 - marker.length - 12) + marker;
  const occupied = new Set();
  const standardName = stem + '.mp3';
  if (base.occupied) {
    const suffixed = await inspectTarget(directory, standardName, track);
    if (suffixed.exists) return suffixed;
    if (suffixed.occupied) occupied.add(1);
  }

  // Numbered matches can outlive the original name. Windows directory timestamps
  // can repeat between writes, so enumerate again even after a recent preflight.
  const entries = await fs.readdir(directory).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  const prefix = stem.toLowerCase();
  for (const entry of entries) {
    if (!entry.includes(']') || (occupied.has(1) && entry === standardName)) continue;
    const name = entry.toLowerCase();
    if (!name.startsWith(prefix)) continue;
    const ending = /^(?: \(([2-9]|[1-9]\d{1,9})\))?\.mp3$/.exec(name.slice(prefix.length));
    if (!ending) continue;
    const number = Number(ending[1] || 1);
    const candidate = await inspectTarget(directory, entry, track);
    if (candidate.exists) return candidate;
    if (candidate.occupied) occupied.add(number);
  }

  if (!base.occupied) return base;
  let number = 1;
  while (occupied.has(number)) number++;
  const fileName = `${stem}${number === 1 ? '' : ` (${number})`}.mp3`;
  return { exists: false, filePath: path.join(directory, fileName), fileName };
}

async function checkTrackFile(directory, payload) {
  const { exists, filePath, fileName } = await findTrackTarget(directory, getTrackRequest(payload));
  return { exists, filePath, fileName };
}

async function publishTrack(temporaryPath, destination) {
  try {
    // Publish the complete file in one step. An existing name is never replaced.
    await fs.link(temporaryPath, destination);
  } catch (error) {
    // FAT/exFAT and some network shares do not support hard links.
    if (error.code === 'EEXIST') throw error;
    await fs.copyFile(temporaryPath, destination, fs.constants.COPYFILE_EXCL);
  }
}

async function writeTrack(directory, track, buffer) {
  let target = await findTrackTarget(directory, track);
  if (target.exists) return target;

  const temporaryPath = path.join(directory, randomUUID() + '.part');
  const temporary = await fs.open(temporaryPath, 'wx');
  try {
    try {
      await fs.writeFile(temporary, buffer);
    } finally {
      await temporary.close();
    }
    while (!target.exists) {
      try {
        await publishTrack(temporaryPath, target.filePath);
        break;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        target = await findTrackTarget(directory, track);
      }
    }
    return target;
  } finally {
    await fs.rm(temporaryPath, { force: true }).catch(() => {});
  }
}

async function saveTrackFile(directory, payload) {
  const track = getTrackRequest(payload);
  if (!(payload.buffer instanceof Uint8Array)) throw new Error('Invalid MP3 data');
  await fs.mkdir(directory, { recursive: true });
  const realDirectory = await fs.realpath(directory);
  const key = process.platform === 'win32' ? realDirectory.toLowerCase() : realDirectory;
  const previous = directoryWrites.get(key) || Promise.resolve();
  const write = previous.catch(() => {}).then(() => writeTrack(directory, track, payload.buffer));
  directoryWrites.set(key, write);
  try {
    const { exists, filePath, fileName } = await write;
    return { success: true, exists, filePath, fileName };
  } finally {
    if (directoryWrites.get(key) === write) directoryWrites.delete(key);
  }
}

module.exports = { checkTrackFile, saveTrackFile };
