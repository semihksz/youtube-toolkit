// Panodaki metinden tek bir YouTube videosu kimliği çıkarır. Playlist parametreleri atılır.
const HOSTS = new Set([
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtu.be',
]);
const ID = /^[A-Za-z0-9_-]{11}$/;

function parseYoutubeUrl(text) {
  if (typeof text !== 'string') return null;
  const first = text.trim().split(/\s+/)[0];
  if (!first) return null;
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(first) ? first : `https://${first}`);
  } catch {
    return null;
  }
  if (!HOSTS.has(u.hostname.toLowerCase())) return null;

  let id = null;
  if (u.hostname.toLowerCase().endsWith('youtu.be')) {
    id = u.pathname.split('/')[1];
  } else if (u.pathname === '/watch') {
    id = u.searchParams.get('v');
  } else {
    const m = /^\/(shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname);
    if (m) id = m[2];
  }
  if (!id || !ID.test(id)) return null;
  return { id, url: `https://www.youtube.com/watch?v=${id}` };
}

module.exports = { parseYoutubeUrl };
