// ID3v2.3 tag writer
// Header size is syncsafe; frame sizes are UInt32BE.

function publicSoundCloudPermalink(value) {
  if (typeof value !== 'string') return null;
  const url = URL.parse(value);
  if (
    !url ||
    !['https:', 'http:'].includes(url.protocol) ||
    !['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.port ||
    !/^\/[a-z\d_-]+\/[a-z\d_-]+\/?$/i.test(url.pathname)
  ) {
    return null;
  }
  return `https://soundcloud.com${url.pathname.replace(/\/$/, '')}`;
}

function stripSoundCloudShareLinks(text) {
  return text.replace(
    /\b(?:https?:\/\/)?(?:[a-z\d-]+\.)*soundcloud\.com(?::\d+)?(?=\/|[?#]|\s|$)[^\s<>"']*/gi,
    (link) => publicSoundCloudPermalink(link.includes('://') ? link : `https://${link}`) || ''
  );
}

function getArtworkMimeType(bytes) {
  return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 ? 'image/png' : 'image/jpeg';
}

function createId3v23Tag(title, artist, artworkBuffer, extra = {}) {
  const encoder = new TextEncoder();
  function packFrame(frameId, body, prefix) {
    if (!body?.length) return null;
    const size = body.length + (prefix?.length || 0);
    const frame = new Uint8Array(10 + size);
    for (let i = 0; i < 4; i++) frame[i] = frameId.charCodeAt(i);
    new DataView(frame.buffer).setUint32(4, size);
    if (prefix) frame.set(prefix, 10);
    frame.set(body, frame.length - body.length);
    return frame;
  }

  function makeTextFrame(frameId, text) {
    if (!text || typeof text !== 'string') return null;
    const isComment = frameId === 'COMM';
    let clean = stripSoundCloudShareLinks(text);
    if (isComment) clean = clean.slice(0, 255);
    clean = clean.trim();
    if (!clean) return null;

    // UTF-16LE with BOM. COMM also includes the language and an empty description.
    const prefix = isComment ? [1, 0x65, 0x6e, 0x67, 0xff, 0xfe, 0, 0, 0xff, 0xfe] : [1, 0xff, 0xfe];
    const bytes = new Uint8Array(clean.length * 2);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < clean.length; i++) view.setUint16(2 * i, clean.charCodeAt(i), true);
    return packFrame(frameId, bytes, prefix);
  }

  const permalink = publicSoundCloudPermalink(extra.url);
  const pictureHeader = artworkBuffer?.length ? encoder.encode(`\0${getArtworkMimeType(artworkBuffer)}\0\x03\0`) : null;
  const identity = /^\d{1,32}$/.test(String(extra.soundCloudId))
    ? encoder.encode(`\0SoundCloud Track ID\0${extra.soundCloudId}`)
    : null;
  const urlHash = /^[a-f\d]{64}$/.test(extra.soundCloudUrlHash)
    ? encoder.encode(`\0SoundCloud URL SHA-256\0${extra.soundCloudUrlHash}`)
    : null;
  const frames = [
    makeTextFrame('TIT2', title),
    makeTextFrame('TPE1', artist),
    makeTextFrame('TALB', extra.album && String(extra.album)),
    makeTextFrame('TRCK', extra.trackNumber && String(extra.trackNumber)),
    makeTextFrame('TYER', extra.year && String(extra.year)),
    packFrame('TXXX', identity || urlHash),
    makeTextFrame('TCON', extra.genre && String(extra.genre)),
    makeTextFrame('COMM', extra.comment),
    packFrame('WXXX', permalink && encoder.encode(permalink), [0, 0]),
    packFrame('APIC', artworkBuffer, pictureHeader)
  ].filter(Boolean);

  const totalFramesSize = frames.reduce((acc, f) => acc + f.length, 0);

  const header = new Uint8Array(10);
  header[0] = 0x49; // 'I'
  header[1] = 0x44; // 'D'
  header[2] = 0x33; // '3'
  header[3] = 0x03; // v2.3
  header[4] = 0x00;
  header[5] = 0x00;

  // Syncsafe tag size
  header[6] = (totalFramesSize >> 21) & 0x7f;
  header[7] = (totalFramesSize >> 14) & 0x7f;
  header[8] = (totalFramesSize >> 7) & 0x7f;
  header[9] = totalFramesSize & 0x7f;

  const tag = new Uint8Array(10 + totalFramesSize);
  tag.set(header, 0);
  let offset = 10;
  for (const f of frames) {
    tag.set(f, offset);
    offset += f.length;
  }
  return tag;
}

window.createId3v23Tag = createId3v23Tag;
window.stripSoundCloudShareLinks = stripSoundCloudShareLinks;
window.getArtworkMimeType = getArtworkMimeType;
