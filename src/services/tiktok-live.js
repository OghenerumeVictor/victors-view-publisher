import { publishingConfig, tiktokReady } from './publishing-config.js';
import { chooseVideo } from './video-file.js';
import { messageFor } from './caption.js';
import { openSavedMedia } from './saved-media.js';
import { jsonRequest } from './http.js';
import { setTimeout as delay } from 'node:timers/promises';
import fs from 'node:fs/promises';
import path from 'node:path';

const API = 'https://open.tiktokapis.com';
const LIMITS = { maxBytes: 500_000_000, minDuration: 3, maxDuration: 600 };
const PRIVACY = new Set(['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY']);
const outcome = (status, message, extra = {}) => ({ platform: 'tiktok', kind: 'video', status, message, at: new Date().toISOString(), ...extra });
export const tiktokConfig = (env = process.env) => publishingConfig(env).tiktok;
const ok = r => r.ok && r.data?.error?.code === 'ok';
const publishIdOk = value => typeof value === 'string' && /^[\w.~-]{8,64}$/.test(value);

function trustedUpload(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.hash && (parsed.hostname === 'tiktokapis.com' || parsed.hostname.endsWith('.tiktokapis.com'));
  } catch { return false; }
}

async function persistRotatedTokens(config, access, refresh) {
  config.token = access;
  if (refresh) config.refreshToken = refresh;
  process.env.TIKTOK_ACCESS_TOKEN = access;
  if (refresh) process.env.TIKTOK_REFRESH_TOKEN = refresh;
  const envPath = path.join(process.cwd(), '.env');
  try {
    let text = await fs.readFile(envPath, 'utf8');
    const set = (key, value) => {
      const line = `${key}=${value}`;
      text = new RegExp(`^${key}=.*$`, 'm').test(text) ? text.replace(new RegExp(`^${key}=.*$`, 'm'), line) : `${text.replace(/\s*$/, '')}\n${line}\n`;
    };
    set('TIKTOK_ACCESS_TOKEN', access);
    if (refresh) set('TIKTOK_REFRESH_TOKEN', refresh);
    await fs.writeFile(envPath, text);
  } catch (err) { if (err.code !== 'ENOENT') throw err; }
}

export async function refreshTikTokToken(config, fetcher = fetch) {
  if (!config.refreshToken || !config.clientKey || !config.clientSecret) return false;
  const r = await jsonRequest(fetcher, `${API}/v2/oauth/token/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_key: config.clientKey, client_secret: config.clientSecret, grant_type: 'refresh_token', refresh_token: config.refreshToken })
  });
  if (!r.ok || typeof r.data?.access_token !== 'string' || !r.data.access_token) return false;
  await persistRotatedTokens(config, r.data.access_token, typeof r.data.refresh_token === 'string' ? r.data.refresh_token : '');
  return true;
}

async function api(config, fetcher, path, body) {
  const send = () => jsonRequest(fetcher, API + path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(body ?? {})
  });
  let r = await send();
  if ((r.status === 401 || r.data?.error?.code === 'access_token_invalid') && await refreshTikTokToken(config, fetcher)) r = await send();
  return r;
}

export async function verifyTikTok({ config = tiktokConfig(), fetcher = fetch } = {}) {
  const base = { platform: 'tiktok', connected: false, mode: config.enabled ? 'live' : 'simulation', liveEnabled: config.enabled, capabilities: ['video'] };
  if (!config.enabled) return { ...base, message: 'TikTok live publishing is disabled.' };
  if (!tiktokReady(config)) return { ...base, message: 'TikTok server-side account configuration is incomplete.' };
  if (!config.token && !(await refreshTikTokToken(config, fetcher))) return { ...base, message: 'TikTok access token refresh failed.' };
  try {
    const r = await api(config, fetcher, '/v2/post/publish/creator_info/query/', {});
    const info = r.data?.data;
    if (ok(r) && typeof info?.creator_username === 'string' && info.creator_username) {
      const privacy = Array.isArray(info.privacy_level_options) ? info.privacy_level_options.filter(v => PRIVACY.has(v)) : [];
      return { ...base, connected: true, username: info.creator_username, privacyLevelOptions: privacy, maxDuration: Number(info.max_video_post_duration_sec) || LIMITS.maxDuration, message: `TikTok identity verified: @${info.creator_username}. Video connector available.` };
    }
    const code = typeof r.data?.error?.code === 'string' ? r.data.error.code : 'unknown';
    return { ...base, message: `TikTok account verification failed (${code}). Check the authorized account and video.publish scope.` };
  } catch { return { ...base, message: 'TikTok connection check failed (network or unreadable response).' }; }
}

export function planTikTok(post) {
  if (!Array.isArray(post.platforms) || post.platforms.length !== 1 || post.platforms[0] !== 'tiktok') return { error: 'Select TikTok only for this release.' };
  if (!post.media?.mimetype?.startsWith('video/')) return { error: 'TikTok currently supports video posts only.' };
  if ([...messageFor(post, 'tiktok')].length > 2200) return { error: 'TikTok caption including hashtags exceeds the 2200-character limit.' };
  if (post.tiktokPrivacyLevel && !PRIVACY.has(post.tiktokPrivacyLevel)) return { error: 'Invalid TikTok privacy level.' };
  const chosen = chooseVideo(post, LIMITS);
  return chosen.error ? chosen : { ...chosen, error: null };
}
export const validateTikTok = post => planTikTok(post).error || null;

function chunks(size) {
  if (size <= 64_000_000) return [{ start: 0, end: size - 1, size }];
  const chunk = 10_000_000;
  const parts = [];
  for (let start = 0; start < size; start += chunk) {
    const end = Math.min(size, start + chunk) - 1;
    parts.push({ start, end, size: end - start + 1 });
  }
  if (parts.length > 1 && parts.at(-1).size < 5_000_000) {
    const last = parts.pop();
    const prev = parts.at(-1);
    prev.end = last.end;
    prev.size = prev.end - prev.start + 1;
  }
  return parts;
}

export async function publishTikTok(post, {
  config = tiktokConfig(), fetcher = fetch, uploadDir, onProgress = async () => {},
  sleep = delay, pollAttempts = 4, pollInterval = 5_000
} = {}) {
  const plan = planTikTok(post);
  if (plan.error) return outcome('error', plan.error);
  if (!tiktokReady(config)) return outcome('error', 'TikTok live configuration is unavailable.');
  let blob;
  try { blob = await openSavedMedia(uploadDir, plan.media); } catch { return outcome('error', 'Saved media is missing, changed or unreadable.'); }
  const identity = await verifyTikTok({ config, fetcher });
  if (!identity.connected) return outcome('error', identity.message);
  const duration = plan.media.metadata?.duration;
  if (Number.isFinite(duration) && duration > identity.maxDuration) return outcome('error', `TikTok allows at most ${identity.maxDuration} seconds for this account.`);
  const privacy = post.tiktokPrivacyLevel || (identity.privacyLevelOptions.includes('PUBLIC_TO_EVERYONE') ? 'PUBLIC_TO_EVERYONE' : identity.privacyLevelOptions[0]);
  if (!privacy || !identity.privacyLevelOptions.includes(privacy)) return outcome('error', 'Selected TikTok privacy level is not available for this account.');
  const extra = () => ({ optimized: plan.optimized, mediaSize: blob.size, privacyLevel: privacy, ...(publishId ? { publishId } : {}) });
  let stage = 'tt_init', publishId, acknowledged = 0;
  const report = () => onProgress({ stage, method: 'tiktok_file_upload', totalBytes: blob.size, transferredBytes: acknowledged, ...(publishId ? { uploadSessionId: publishId, publishId } : {}) });
  try {
    await report();
    const parts = chunks(blob.size);
    const init = await api(config, fetcher, '/v2/post/publish/video/init/', {
      post_info: { title: messageFor(post, 'tiktok'), privacy_level: privacy, disable_duet: false, disable_comment: false, disable_stitch: false },
      source_info: { source: 'FILE_UPLOAD', video_size: blob.size, chunk_size: parts[0].size, total_chunk_count: parts.length }
    });
    if (!ok(init) || !publishIdOk(init.data?.data?.publish_id)) return outcome('error', 'TikTok did not start a valid upload session.', extra());
    publishId = init.data.data.publish_id;
    const uploadUrl = init.data.data.upload_url;
    if (!trustedUpload(uploadUrl)) return outcome('error', 'TikTok returned an unexpected upload URL; credentials were not sent.', extra());
    stage = 'tt_upload'; await report();
    for (const [index, part] of parts.entries()) {
      const last = index === parts.length - 1;
      const response = await fetcher(uploadUrl, {
        method: 'PUT', redirect: 'error', signal: AbortSignal.timeout(30 * 60_000),
        headers: { 'Content-Type': plan.media.mimetype || 'video/mp4', 'Content-Length': String(part.size), 'Content-Range': `bytes ${part.start}-${part.end}/${blob.size}` },
        body: blob.slice(part.start, part.end + 1)
      });
      if (response.status !== (last ? 201 : 206)) return outcome(response.status >= 500 ? 'unknown' : 'error', `TikTok upload failed (HTTP ${response.status}). No automatic retry.`, extra());
      acknowledged = part.end + 1;
      await report();
    }
    stage = 'tt_processing'; await report();
    for (let i = 0; i < pollAttempts; i++) {
      if (i > 0) await sleep(pollInterval);
      const checked = await inspectTikTok({ publishId }, { config, fetcher });
      if (checked.state === 'PUBLISH_COMPLETE') return outcome('published', checked.message, { ...extra(), ...(checked.postId ? { postId: checked.postId } : {}) });
      if (checked.state === 'FAILED') return outcome('error', checked.message, extra());
      if (checked.state === 'unknown') return outcome('unknown', checked.message, extra());
    }
    return outcome('processing', 'TikTok is still processing. Check status from publishing history; no automatic retry.', extra());
  } catch (err) {
    const reason = err?.name === 'TimeoutError' ? 'timeout' : 'network_or_checkpoint_error';
    return outcome(stage === 'tt_init' ? 'error' : 'unknown', `TikTok ${stage} failed (${reason}). No automatic retry.`, extra());
  }
}

export async function inspectTikTok(result, { config = tiktokConfig(), fetcher = fetch } = {}) {
  if (!tiktokReady(config) || !publishIdOk(result?.publishId)) return { state: 'unknown', message: 'No valid saved TikTok publish ID.' };
  if (!config.token && !(await refreshTikTokToken(config, fetcher))) return { state: 'unknown', message: 'TikTok access token refresh failed.' };
  try {
    const r = await api(config, fetcher, '/v2/post/publish/status/fetch/', { publish_id: result.publishId });
    const status = r.data?.data?.status;
    if (!ok(r) || !['PROCESSING_UPLOAD', 'PROCESSING_DOWNLOAD', 'PUBLISH_COMPLETE', 'FAILED'].includes(status)) return { state: 'unknown', message: 'TikTok status could not be verified.' };
    if (status === 'FAILED') return { state: 'FAILED', message: `TikTok processing failed (${typeof r.data.data.fail_reason === 'string' ? r.data.data.fail_reason : 'unknown'}).` };
    if (status === 'PUBLISH_COMPLETE') {
      const id = r.data.data.publicaly_available_post_id?.[0];
      return { state: 'PUBLISH_COMPLETE', ...(id != null ? { postId: String(id) } : {}), message: 'TikTok reports the post is published.' };
    }
    return { state: status, message: `TikTok status: ${status}.` };
  } catch { return { state: 'unknown', message: 'TikTok status check failed. No publication request was sent.' }; }
}
