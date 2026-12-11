import { buildFacebookRequest, executeMock } from './facebook-requests.js';
// Local test adapter. No network requests or account credentials are used.
export function facebookStatus() {
  return { platform: 'facebook', connected: false, mode: 'simulation', capabilities: ['text', 'image', 'video'], liveEnabled: false, message: 'Local Facebook test adapter ready; live connection not verified.' };
}
export async function simulateFacebook(post, { transport = async () => ({ ok: true }), timeoutMs = 5000 } = {}) {
  const optimized = post.media?.optimized;
  const useOptimized = Boolean(optimized && optimized.mimetype === 'video/mp4' && Number.isFinite(optimized.size) && optimized.size > 0 && optimized.size < post.media.size);
  const media = useOptimized ? optimized : post.media;
  const caption = [post.platformCaptions?.facebook?.trim() || post.caption || '', post.hashtags || ''].filter(Boolean).join('\n');
  const kind = !media ? 'text' : media.mimetype?.startsWith('video/') ? 'video' : media.mimetype?.startsWith('image/') ? 'image' : 'unsupported';
  const result = (status, message, extra = {}) => ({ platform: 'facebook', status, message, at: new Date().toISOString(), ...extra });
  if (kind === 'unsupported') return result('error', 'Unsupported media type.');
  if (!media && !caption.trim()) return result('error', 'A caption or media is required.');
  if (media && (!Number.isFinite(media.size) || media.size <= 0 || media.size > 10 * 1024 ** 3)) return result('error', 'Invalid media size for local testing.');
  try {
    const request = buildFacebookRequest({ kind, caption, mediaSize: media?.size || 0 });
    const response = await executeMock(request, transport, timeoutMs);
    if (!response?.ok) return result('error', 'Mock service rejected the request.');
  } catch {
    return result('error', 'Mock service unavailable or timed out.');
  }
  return result('dry-run', `Simulated Facebook ${kind} request; nothing published.`, { kind, mediaSize: media?.size || 0, optimized: useOptimized });
}
