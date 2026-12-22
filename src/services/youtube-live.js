import { publishingConfig, youtubeReady } from './publishing-config.js';
import { chooseVideo } from './video-file.js';
import { messageFor } from './caption.js';
import { openSavedMedia } from './saved-media.js';
import { jsonRequest } from './http.js';

const LIMITS = { maxBytes: 500_000_000, minDuration: 1, maxDuration: 12 * 60 * 60 };
const outcome = (status, message, extra = {}) => ({ platform: 'youtube', kind: extra.kind || 'video', status, message, at: new Date().toISOString(), ...extra });
export const youtubeConfig = (env = process.env) => publishingConfig(env).youtube;
const videoIdOk = value => typeof value === 'string' && /^[A-Za-z0-9_-]{6,20}$/.test(value);

function trustedSession(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.hash && (parsed.hostname === 'www.googleapis.com' || parsed.hostname.endsWith('.googleapis.com')) && parsed.pathname.startsWith('/upload/youtube/v3/');
  } catch { return false; }
}

export async function refreshYouTubeToken(config, fetcher = fetch) {
  if (!youtubeReady(config)) return false;
  const r = await jsonRequest(fetcher, 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, refresh_token: config.refreshToken, grant_type: 'refresh_token' })
  });
  if (!r.ok || typeof r.data?.access_token !== 'string' || !r.data.access_token) return false;
  config.token = r.data.access_token;
  return true;
}

async function token(config, fetcher) {
  if (config.token) return true;
  return refreshYouTubeToken(config, fetcher);
}

export async function verifyYouTube({ config = youtubeConfig(), fetcher = fetch } = {}) {
  const base = { platform: 'youtube', connected: false, mode: config.enabled ? 'live' : 'simulation', liveEnabled: config.enabled, capabilities: ['short'] };
  if (!config.enabled) return { ...base, message: 'YouTube live publishing is disabled.' };
  if (!youtubeReady(config)) return { ...base, message: 'YouTube server-side OAuth configuration is incomplete.' };
  if (!(await token(config, fetcher))) return { ...base, message: 'YouTube access token refresh failed.' };
  try {
    const r = await jsonRequest(fetcher, 'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', { headers: { Authorization: `Bearer ${config.token}` } });
    const channel = r.data?.items?.[0];
    if (r.ok && typeof channel?.id === 'string' && typeof channel?.snippet?.title === 'string') {
      return { ...base, connected: true, channelId: channel.id, channelTitle: channel.snippet.title, message: `YouTube channel verified: ${channel.snippet.title}. Shorts connector available.` };
    }
    return { ...base, message: 'YouTube channel verification failed. Check the authorized channel and youtube.upload scope.' };
  } catch { return { ...base, message: 'YouTube connection check failed (network or unreadable response).' }; }
}

export function planYouTube(post) {
  if (!Array.isArray(post.platforms) || post.platforms.length !== 1 || post.platforms[0] !== 'youtube') return { error: 'Select YouTube only for this release.' };
  if (!post.media?.mimetype?.startsWith('video/')) return { error: 'YouTube Shorts currently supports video only.' };
  const caption = messageFor(post, 'youtube');
  if (!caption) return { error: 'Enter a caption or hashtags for the YouTube title.' };
  if ([...caption].length > 5000) return { error: 'YouTube description exceeds the 5000-character limit.' };
  const chosen = chooseVideo(post, LIMITS);
  if (chosen.error) return chosen;
  const { width, height, duration } = chosen.media.metadata;
  if (width > height) return { error: 'YouTube needs a square or vertical video in this release.' };
  const kind = duration <= 180 ? 'short' : 'video';
  return { ...chosen, kind, error: null };
}
export const validateYouTube = post => planYouTube(post).error || null;

export async function publishYouTube(post, { config = youtubeConfig(), fetcher = fetch, uploadDir, onProgress = async () => {} } = {}) {
  const plan = planYouTube(post);
  if (plan.error) return outcome('error', plan.error);
  if (!youtubeReady(config)) return outcome('error', 'YouTube live configuration is unavailable.');
  let blob;
  try { blob = await openSavedMedia(uploadDir, plan.media); } catch { return outcome('error', 'Saved media is missing, changed or unreadable.'); }
  const identity = await verifyYouTube({ config, fetcher });
  if (!identity.connected) return outcome('error', identity.message);
  const caption = messageFor(post, 'youtube');
  const title = caption.split('\n')[0].slice(0, 100) || "Victor's View";
  const extra = () => ({ optimized: plan.optimized, mediaSize: blob.size, channelId: identity.channelId });
  let stage = 'yt_start';
  try {
    await onProgress({ stage, method: 'youtube_resumable', totalBytes: blob.size, transferredBytes: 0 });
    const start = await fetcher('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(120_000),
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(blob.size), 'X-Upload-Content-Type': plan.media.mimetype || 'video/mp4' },
      body: JSON.stringify({ snippet: { title, description: caption, categoryId: '17' }, status: { privacyStatus: 'public', selfDeclaredMadeForKids: false } })
    });
    const session = start.headers.get('location');
    if (!start.ok || !trustedSession(session)) return outcome('error', 'YouTube did not return a trusted upload session.', extra());
    stage = 'yt_upload';
    await onProgress({ stage, method: 'youtube_resumable', totalBytes: blob.size, transferredBytes: 0 });
    const uploaded = await fetcher(session, {
      method: 'PUT', redirect: 'error', signal: AbortSignal.timeout(30 * 60_000),
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': plan.media.mimetype || 'video/mp4', 'Content-Length': String(blob.size) },
      body: blob
    });
    let data = null;
    try { data = await uploaded.json(); } catch { data = null; }
    if (uploaded.status !== 200 && uploaded.status !== 201) return outcome(uploaded.status >= 500 ? 'unknown' : 'error', `YouTube upload failed (HTTP ${uploaded.status}). No automatic retry.`, extra());
    if (!videoIdOk(data?.id)) return outcome('unknown', 'YouTube returned no confirmed video ID. Check the channel before submitting another post.', extra());
    await onProgress({ stage: 'yt_finish', method: 'youtube_resumable', totalBytes: blob.size, transferredBytes: blob.size, mediaId: data.id });
    return outcome('accepted', plan.kind === 'short' ? 'YouTube accepted the upload. Processing and Shorts classification are not yet verified.' : 'YouTube accepted the upload as a regular video. Processing is not yet verified.', { ...extra(), kind: plan.kind, mediaId: data.id });
  } catch (err) {
    const reason = err?.name === 'TimeoutError' ? 'timeout' : 'network_or_checkpoint_error';
    return outcome(stage === 'yt_start' ? 'error' : 'unknown', `YouTube ${stage} failed (${reason}). No automatic retry.`, extra());
  }
}

export async function inspectYouTube(result, { config = youtubeConfig(), fetcher = fetch } = {}) {
  if (!youtubeReady(config) || !videoIdOk(result?.mediaId)) return { state: 'unknown', message: 'No valid saved YouTube video ID.' };
  if (!(await token(config, fetcher))) return { state: 'unknown', message: 'YouTube access token refresh failed.' };
  try {
    const r = await jsonRequest(fetcher, `https://www.googleapis.com/youtube/v3/videos?part=status,snippet&id=${encodeURIComponent(result.mediaId)}`, { headers: { Authorization: `Bearer ${config.token}` } });
    const video = r.data?.items?.[0];
    if (!r.ok || video?.id !== result.mediaId) return { state: 'unknown', message: 'YouTube video status could not be verified.' };
    const upload = video.status?.uploadStatus;
    if (upload === 'processed' && video.status?.privacyStatus === 'public') return { state: 'published', message: 'YouTube reports the video is processed and public.', permalink: `https://www.youtube.com/shorts/${result.mediaId}` };
    if (upload === 'failed' || upload === 'rejected' || upload === 'deleted') return { state: 'failed', message: `YouTube processing ended as ${upload}.` };
    return { state: 'accepted', message: `YouTube status: ${upload || 'processing'}.` };
  } catch { return { state: 'unknown', message: 'YouTube status check failed. No publication request was sent.' }; }
}
