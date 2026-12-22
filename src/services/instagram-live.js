import { publishingConfig, instagramReady } from './publishing-config.js';
import { videoProblem } from './video-file.js';
import { messageFor } from './caption.js';
import { openSavedMedia } from './saved-media.js';
import { jsonRequest } from './http.js';
import { setTimeout as delay } from 'node:timers/promises';

const GRAPH = 'https://graph.facebook.com/v25.0';
const LIMITS = { maxBytes: 300_000_000, minDuration: 3, maxDuration: 900 };
const numericId = value => typeof value === 'string' && /^\d+$/.test(value);
function uploadPhaseFailure(videoStatus) {
  const phase = videoStatus?.uploading_phase;
  if (phase?.status !== 'error') return null;
  const code = Number.isSafeInteger(phase.errors?.[0]?.code) ? phase.errors[0].code : null;
  const transferred = Number.isSafeInteger(phase.bytes_transferred) ? phase.bytes_transferred : null;
  return `Instagram did not accept the video upload${code ? ` (error ${code})` : ''}${transferred === 0 ? '; 0 bytes were stored' : ''}. No publication request was sent.`;
}
export const instagramConfig = (env = process.env) => publishingConfig(env).instagram;
const outcome = (status, message, extra = {}) => ({ platform: 'instagram', kind: 'reel', status, message, at: new Date().toISOString(), ...extra });
// Upload errors can use debug_info instead of Graph's usual error object.
// Keep only known labels, numbers and booleans; never persist raw messages or URIs.
const uploadErrorTypes = new Set(['ParameterValidationError', 'InvalidRequestError', 'InvalidParameterError', 'ProcessingFailedError', 'OAuthException', 'AuthorizationError', 'AuthenticationError', 'UploadFailedError', 'VideoUploadError', 'InvalidOffsetError', 'InvalidFileSizeError', 'TransientError', 'InternalError', 'NotFoundError', 'PermissionError']);
const details = (r, stage) => {
  const d = { stage, httpStatus: r.status, ...(Number.isSafeInteger(r.data?.error?.code) ? { errorCode: r.data.error.code } : {}), ...(Number.isSafeInteger(r.data?.error?.error_subcode) ? { errorSubcode: r.data.error.error_subcode } : {}) };
  if (stage === 'ig_upload') {
    const debug = r.data?.debug_info;
    d.responseKind = r.data === null ? 'non_json_or_null' : debug && typeof debug === 'object' ? 'debug_info' : r.data?.error ? 'graph_error' : 'other_json';
    if (typeof debug?.type === 'string') d.uploadErrorType = uploadErrorTypes.has(debug.type) ? debug.type : 'unrecognized_type';
    if (Number.isSafeInteger(debug?.code)) d.uploadErrorCode = debug.code;
    if (typeof debug?.retriable === 'boolean') d.retriable = debug.retriable;
  }
  return d;
};
const errorLabel = d => [d.stage, `HTTP ${d.httpStatus}`, d.errorCode !== undefined ? `code ${d.errorCode}` : '', d.errorSubcode !== undefined ? `subcode ${d.errorSubcode}` : '', d.responseKind, d.uploadErrorType, d.uploadErrorCode !== undefined ? `upload code ${d.uploadErrorCode}` : '', d.retriable !== undefined ? `retriable=${d.retriable}` : ''].filter(Boolean).join(' · ');
function request(config, fetcher, path, fields, timeout) {
  const headers = { Authorization: `Bearer ${config.token}` };
  return jsonRequest(fetcher, GRAPH + path, fields === undefined ? { headers } : { method: 'POST', headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) }, timeout);
}

export async function verifyInstagram({ config = instagramConfig(), fetcher = fetch } = {}) {
  const base = { platform: 'instagram', connected: false, mode: config.enabled ? 'live' : 'simulation', liveEnabled: config.enabled, capabilities: ['reel'] };
  if (!config.enabled) return { ...base, message: 'Instagram live publishing is disabled.' };
  if (!instagramReady(config)) return { ...base, message: 'Instagram server-side account configuration is incomplete.' };
  try {
    const r = await request(config, fetcher, `/${config.igUserId}?fields=id,username`);
    if (r.ok && r.data?.id === config.igUserId && typeof r.data.username === 'string' && r.data.username) {
      return { ...base, connected: true, username: r.data.username, message: `Instagram identity verified: @${r.data.username}. Reel connector available; publishing authorization requires live verification.` };
    }
    const d = details(r, 'identity');
    return { ...base, ...d, message: `Instagram account verification failed (${errorLabel(d)}). Check account identity and authorized permissions.` };
  } catch { return { ...base, message: 'Instagram connection check failed (network or unreadable response).' }; }
}
function mediaProblem(media) {
  const invalid = videoProblem(media, LIMITS);
  if (invalid) return invalid;
  const { width, height } = media.metadata;
  if (width < 540 || height < 960 || width > 1920 || Math.abs(width / height - 9 / 16) > 0.005) return 'Instagram Reel requires 9:16 video, at least 540×960 and no more than 1920 horizontal pixels in this release.';
  return null;
}
export function planInstagram(post) {
  if (!Array.isArray(post.platforms) || post.platforms.length !== 1 || post.platforms[0] !== 'instagram') return { error: 'Select Instagram only for this release.' };
  if (!post.media?.mimetype?.startsWith('video/')) return { error: 'Instagram currently supports video Reels only; image hosting is not configured.' };
  if ([...messageFor(post, 'instagram')].length > 2200) return { error: 'Instagram caption including hashtags exceeds the 2200-character limit.' };
  const optimized = post.media.optimized;
  const optimizedError = optimized ? mediaProblem(optimized) : null;
  if (optimized && !optimizedError) return { media: optimized, optimized: true, error: null };
  const error = mediaProblem(post.media);
  return { media: post.media, optimized: false, error: error && optimized ? `Optimized copy: ${optimizedError}. Original: ${error}` : error };
}
export const validateInstagram = post => planInstagram(post).error || publicVideoUrl(post.instagramVideoUrl)?.error || null;
export function publicVideoUrl(value) {
  if (value == null || String(value).trim() === '') return null;
  let url;
  try { url = new URL(String(value).trim()); } catch { return { error: 'Public video URL is not valid.' }; }
  const host = url.hostname.toLowerCase();
  const privateHost = host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '::1' || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || privateHost) return { error: 'Use a public HTTPS video URL. Local and private addresses cannot be used.' };
  if (url.href.length > 2000) return { error: 'Public video URL is too long.' };
  return { href: url.href, host: url.host };
}

// No redirects, arbitrary credential destinations, automatic POST retries, or
// publication while a container is still processing. Status polling is read-only.
export async function publishInstagram(post, {
  config = instagramConfig(), fetcher = fetch, uploadDir, onProgress = async () => {},
  sleep = delay, pollAttempts = 5, pollInterval = 60_000
} = {}) {
  const plan = planInstagram(post);
  if (plan.error) return outcome('error', plan.error);
  const source = publicVideoUrl(post.instagramVideoUrl);
  if (source?.error) return outcome('error', source.error);
  if (!instagramReady(config)) return outcome('error', 'Instagram live configuration is unavailable.');
  let blob;
  if (!source) {
    try { blob = await openSavedMedia(uploadDir, plan.media); } catch { return outcome('error', 'Saved media is missing, changed or unreadable.'); }
  }
  const identity = await verifyInstagram({ config, fetcher });
  if (!identity.connected) return outcome('error', identity.message);
  let stage = 'ig_start', containerId, acknowledged = 0, uploadDiagnostic;
  const mediaSize = blob?.size || plan.media.size;
  const method = source ? 'instagram_video_url' : 'instagram_resumable';
  const extra = () => ({ optimized: plan.optimized, mediaSize, ...(source ? { videoHost: source.host } : {}), ...(containerId ? { containerId, igUserId: config.igUserId } : {}), ...(uploadDiagnostic ? { uploadDiagnostic } : {}) });
  const report = () => onProgress({ stage, method, totalBytes: mediaSize, transferredBytes: acknowledged, ...(containerId ? { uploadSessionId: containerId, igUserId: config.igUserId } : {}) });
  const fail = (r) => {
    const diagnostic = details(r, stage);
    const definitive = r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429 && Boolean(r.data?.error);
    return outcome(definitive || stage !== 'ig_publish' ? 'error' : 'unknown', `Instagram ${stage === 'ig_publish' && !definitive ? 'publication outcome uncertain' : 'request failed'} (${errorLabel(diagnostic)}). No automatic retry.`, { ...extra(), diagnostic });
  };
  try {
    await report();
    const created = await request(config, fetcher, `/${config.igUserId}/media`, source
      ? { media_type: 'REELS', video_url: source.href, caption: messageFor(post, 'instagram'), share_to_feed: post.instagramShareToFeed === false ? 'false' : 'true' }
      : { media_type: 'REELS', upload_type: 'resumable', caption: messageFor(post, 'instagram'), share_to_feed: post.instagramShareToFeed === false ? 'false' : 'true' }, 120_000);
    if (!created.ok || created.data?.error) return fail(created);
    if (!numericId(created.data?.id)) return outcome('error', 'Instagram did not return a valid container ID.', extra());
    containerId = created.data.id;
    if (source) {
      stage = 'ig_processing';
      acknowledged = mediaSize;
      await report();
    } else {
    stage = 'ig_upload';
    await report();
    // Validate the returned session destination; preserve its path and query exactly.
    let returned;
    try { returned = new URL(created.data.uri); } catch { return outcome('error', 'Instagram did not return a valid upload URI.', { ...extra(), diagnostic: { stage, reason: 'invalid_uri' } }); }
    const trustedOrigin = returned.origin === 'https://rupload.facebook.com' && !returned.username && !returned.password && !returned.hash;
    const route = /^\/ig-api-upload\/(?:v\d+\.\d+\/)?(\d+)\/?$/.exec(returned.pathname);
    if (!trustedOrigin || !route || route[1] !== containerId) {
      const reason = !trustedOrigin ? 'untrusted_origin_or_fragment' : !route ? 'unrecognized_upload_path' : 'container_id_mismatch';
      return outcome('error', `Unexpected Instagram upload URI (${reason}); credentials were not sent.`, { ...extra(), diagnostic: { stage, reason } });
    }
    // The returned query may contain session-specific parameters. Do not log it.
    const uploaded = await jsonRequest(fetcher, returned.href, { method: 'POST', headers: { Authorization: `OAuth ${config.token}`, offset: '0', file_size: String(blob.size), 'Content-Type': 'application/octet-stream' }, body: blob }, 30 * 60_000);
    if (!uploaded.ok || uploaded.data?.error) {
      // A ProcessingFailedError can coexist with a successfully processed container.
      // Reconcile the existing container with read-only GETs; never retry the upload.
      if (uploaded.status !== 400 || uploaded.data?.debug_info?.type !== 'ProcessingFailedError') return fail(uploaded);
      uploadDiagnostic = details(uploaded, stage);
    } else {
      if (uploaded.data?.success !== true) return outcome('error', 'Instagram did not acknowledge the upload; publication was not attempted.', extra());
      acknowledged = blob.size;
    }
    stage = 'ig_processing'; await report();
    }
    let ready = false;
    for (let i = 0; i < pollAttempts; i++) {
      if (i > 0) await sleep(pollInterval);
      const check = await request(config, fetcher, `/${containerId}?fields=id,status_code,video_status`);
      if (!check.ok || check.data?.error) {
        if (uploadDiagnostic) return outcome('unknown', 'Instagram upload response conflicted with container status; status check failed. No publication request sent. Check the existing container before retrying.', { ...extra(), diagnostic: details(check, stage) });
        return fail(check);
      }
      const uploadFailure = uploadPhaseFailure(check.data?.video_status);
      if (uploadFailure) return outcome('error', uploadFailure, { ...extra(), publicationAttempted: false, diagnostic: { stage: 'ig_upload', reason: 'upload_phase_error', uploadErrorCode: check.data.video_status?.uploading_phase?.errors?.[0]?.code } });
      const state = check.data?.status_code;
      if (state === 'FINISHED') { acknowledged = mediaSize; ready = true; break; }
      if (state === 'PUBLISHED') return outcome('unknown', 'Instagram reports this container is already published. Verify the existing Reel; no additional publication request was sent.', extra());
      if (state === 'ERROR' || state === 'EXPIRED') return outcome('error', `Instagram container is ${state.toLowerCase()}; publication was not attempted.`, extra());
      if (state !== 'IN_PROGRESS') return outcome('unknown', 'Unexpected Instagram container state. Check Instagram before attempting another post.', extra());
    }
    if (!ready) return outcome('processing', 'Instagram is still processing. No publication request was sent. Check the existing container from publishing history.', { ...extra(), containerStatus: 'IN_PROGRESS', publicationAttempted: false });
    stage = 'ig_publish'; await report();
    const published = await request(config, fetcher, `/${config.igUserId}/media_publish`, { creation_id: containerId }, 120_000);
    if (!published.ok || published.data?.error) return fail(published);
    if (!numericId(published.data?.id)) return outcome('unknown', 'Instagram returned no confirmed media ID. Check Instagram before submitting another post.', extra());
    return outcome('published', 'Instagram accepted the Reel publication and returned a media ID. Verify visibility in Instagram.', { ...extra(), mediaId: published.data.id, publicationAttempted: true });
  } catch (err) {
    const reason = err?.name === 'TimeoutError' ? 'timeout' : 'network_or_checkpoint_error';
    return outcome(stage === 'ig_publish' || (stage === 'ig_processing' && uploadDiagnostic) ? 'unknown' : 'error', `Instagram ${stage} failed (${reason}). No automatic retry.`, { ...extra(), diagnostic: { stage, reason } });
  }
}

// These helpers do not create containers or upload any media. A saved container
// is checked against the configured identity before any publication request.
export async function inspectInstagram(result, { config = instagramConfig(), fetcher = fetch } = {}) {
  if (!instagramReady(config) || (result.igUserId && result.igUserId !== config.igUserId)) return { state: 'unknown', message: 'Instagram account configuration does not match the saved attempt.' };
  if (!(await verifyInstagram({ config, fetcher })).connected) return { state: 'unknown', message: 'Instagram identity could not be verified.' };
  try {
    if (numericId(result.mediaId)) {
      const r = await request(config, fetcher, `/${result.mediaId}?fields=id,media_type,media_product_type,permalink,timestamp`);
      if (!r.ok || r.data?.id !== result.mediaId) return { state: 'unknown', message: 'Published media could not be verified; it may have been deleted or access may have changed.' };
      let permalink;
      try {
        const u = new URL(r.data.permalink);
        if (u.origin === 'https://www.instagram.com' && !u.username && !u.password && /^\/(reel|p)\/[A-Za-z0-9_-]+\/?$/.test(u.pathname)) permalink = u.origin + u.pathname;
      } catch {}
      return { state: 'PUBLISHED', mediaId: result.mediaId, verified: true, ...(permalink ? { permalink } : {}), message: 'Instagram returned the published media object.' };
    }
    if (!numericId(result.containerId)) return { state: 'unknown', message: 'No valid saved Instagram container ID.' };
    const r = await request(config, fetcher, `/${result.containerId}?fields=id,status_code,video_status`);
    if (!r.ok || r.data?.id !== result.containerId || !['IN_PROGRESS','FINISHED','ERROR','EXPIRED','PUBLISHED'].includes(r.data?.status_code)) return { state: 'unknown', message: 'Instagram container status could not be verified.' };
    const uploadFailure = uploadPhaseFailure(r.data.video_status);
    if (uploadFailure && r.data.status_code !== 'PUBLISHED' && r.data.status_code !== 'FINISHED') return { state: 'ERROR', message: uploadFailure };
    const state = r.data.status_code;
    return { state, message: `Instagram container: ${state}.` };
  } catch { return { state: 'unknown', message: 'Instagram status check failed. No publication request was sent.' }; }
}

export async function completeInstagram(result, { config = instagramConfig(), fetcher = fetch } = {}) {
  const extra = { containerId: result.containerId, igUserId: config.igUserId, publicationAttempted: true };
  if (!instagramReady(config) || !numericId(result.containerId) || (result.igUserId && result.igUserId !== config.igUserId)) return outcome('unknown', 'Instagram configuration or container mismatch; reconciliation required.', extra);
  try {
    const r = await request(config, fetcher, `/${config.igUserId}/media_publish`, { creation_id: result.containerId }, 120_000);
    if (!r.ok || !numericId(r.data?.id) || r.data?.error) return outcome('unknown', 'Instagram publication outcome uncertain. Check status; do not repeat publication.', { ...extra, diagnostic: details(r, 'ig_publish') });
    return outcome('published', 'Instagram accepted the existing container and returned a media ID.', { ...extra, mediaId: r.data.id });
  } catch { return outcome('unknown', 'Instagram publication outcome uncertain. Check status; do not repeat publication.', extra); }
}
