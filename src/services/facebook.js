// Local test adapter. No network requests or account credentials are used.
export function facebookStatus() {
  return { platform: 'facebook', connected: false, mode: 'simulation', message: 'Local Facebook test adapter ready; live connection not verified.' };
}
export async function simulateFacebook(post) {
  const media = post.media?.optimized || post.media;
  const caption = [post.platformCaptions?.facebook?.trim() || post.caption || '', post.hashtags || ''].filter(Boolean).join('\n');
  const kind = !media ? 'text' : media.mimetype?.startsWith('video/') ? 'video' : media.mimetype?.startsWith('image/') ? 'image' : 'unsupported';
  const result = (status, message, extra = {}) => ({ platform: 'facebook', status, message, at: new Date().toISOString(), ...extra });
  if (kind === 'unsupported') return result('error', 'Unsupported media type.');
  if (!media && !caption.trim()) return result('error', 'A caption or media is required.');
  if (media && (!Number.isFinite(media.size) || media.size <= 0 || media.size > 10 * 1024 ** 3)) return result('error', 'Invalid media size for local testing.');
  return result('dry-run', `Simulated Facebook ${kind} request; nothing published.`, { kind, mediaSize: media?.size || 0, optimized: Boolean(post.media?.optimized) });
}
