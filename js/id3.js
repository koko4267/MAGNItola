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

function createId3v23Tag(title, artist, artworkBuffer, extra = {}) {
  function packFrame(frameId, body) {
    if (!body || body.length === 0) return null;
    const frame = new Uint8Array(10 + body.length);
    for (let i = 0; i < 4; i++) frame[i] = frameId.charCodeAt(i);

    const sz = body.length;
    frame[4] = (sz >> 24) & 0xff;
    frame[5] = (sz >> 16) & 0xff;
    frame[6] = (sz >> 8) & 0xff;
    frame[7] = sz & 0xff;
    frame.set(body, 10);
    return frame;
  }

  function makeTextFrame(frameId, text) {
    if (!text || typeof text !== 'string') return null;
    const clean = stripSoundCloudShareLinks(text).trim();
    if (!clean) return null;

    const bytes = [0x01, 0xff, 0xfe];
    for (let i = 0; i < clean.length; i++) {
      const code = clean.charCodeAt(i);
      bytes.push(code & 0xff, (code >> 8) & 0xff);
    }
    return packFrame(frameId, new Uint8Array(bytes));
  }

  function makeCommentFrame(commentText) {
    if (!commentText || typeof commentText !== 'string') return null;
    const clean = stripSoundCloudShareLinks(commentText).slice(0, 255).trim();
    if (!clean) return null;

    const bytes = [0x01, 0x65, 0x6e, 0x67, 0xff, 0xfe, 0x00, 0x00, 0xff, 0xfe];
    for (let i = 0; i < clean.length; i++) {
      const code = clean.charCodeAt(i);
      bytes.push(code & 0xff, (code >> 8) & 0xff);
    }
    return packFrame('COMM', new Uint8Array(bytes));
  }

  function makeUrlFrame(url) {
    const cleanUrl = publicSoundCloudPermalink(url);
    if (!cleanUrl) return null;

    const bytes = [0x00, 0x00];
    for (let i = 0; i < cleanUrl.length; i++) {
      bytes.push(cleanUrl.charCodeAt(i) & 0x7f);
    }
    return packFrame('WXXX', new Uint8Array(bytes));
  }

  function makeApicFrame(imgBytes) {
    if (!imgBytes || imgBytes.length === 0) return null;
    const mime = 'image/jpeg\0';
    const body = new Uint8Array(1 + mime.length + 2 + imgBytes.length);
    let p = 0;
    body[p++] = 0x00;
    for (let i = 0; i < mime.length; i++) body[p++] = mime.charCodeAt(i);
    body[p++] = 0x03;
    body[p++] = 0x00;
    body.set(imgBytes, p);
    return packFrame('APIC', body);
  }

  const identity = /^\d{1,32}$/.test(String(extra.soundCloudId))
    ? new TextEncoder().encode(`\0SoundCloud Track ID\0${extra.soundCloudId}`)
    : null;
  const urlHash = /^[a-f\d]{64}$/.test(extra.soundCloudUrlHash)
    ? new TextEncoder().encode(`\0SoundCloud URL SHA-256\0${extra.soundCloudUrlHash}`)
    : null;
  const frames = [
    makeTextFrame('TIT2', title),
    makeTextFrame('TPE1', artist),
    makeTextFrame('TALB', extra.album && String(extra.album)),
    makeTextFrame('TRCK', extra.trackNumber && String(extra.trackNumber)),
    makeTextFrame('TYER', extra.year && String(extra.year)),
    packFrame('TXXX', identity || urlHash),
    makeTextFrame('TCON', extra.genre && String(extra.genre)),
    makeCommentFrame(extra.comment),
    makeUrlFrame(extra.url),
    makeApicFrame(artworkBuffer)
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
