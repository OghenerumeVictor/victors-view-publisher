import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { parseProgress } from './media.js';
import { MIN_DURATION } from './publish-plan.js';

const run = promisify(execFile);
export const MASTER_PROFILE = 'master-1080x1920-v1';
export const MASTER_WIDTH = 1080;
export const MASTER_HEIGHT = 1920;
export const MAX_MASTER_BYTES = 300_000_000;
const TARGET_MASTER_BYTES = 280_000_000;

function executable(name) {
  const override = process.env[name.toUpperCase() + '_PATH'];
  if (override) return override;
  const homebrew = '/opt/homebrew/bin/' + name;
  return process.platform === 'darwin' && existsSync(homebrew) ? homebrew : name;
}

function parseRate(value) {
  if (typeof value !== 'string' || !value.includes('/')) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  const [num, den] = value.split('/').map(Number);
  return den ? num / den : null;
}

export async function inspectVideo(input, { signal } = {}) {
  const { stdout } = await run(executable('ffprobe'), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', input], { maxBuffer: 4 * 1024 * 1024, timeout: 60000, signal });
  const data = JSON.parse(stdout);
  const video = data.streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!video) throw new Error('No readable video stream found.');
  const audio = data.streams.find((s) => s.codec_type === 'audio');
  const rotation = Math.abs(Number(video.side_data_list?.find((s) => s.rotation !== undefined)?.rotation || video.tags?.rotate || 0)) % 180;
  const [width, height] = rotation === 90 ? [video.height, video.width] : [video.width, video.height];
  const fps = parseRate(video.avg_frame_rate) || parseRate(video.r_frame_rate);
  return {
    width,
    height,
    codec: video.codec_name,
    duration: Number(data.format.duration) || null,
    aspectRatio: width && height ? Number((width / height).toFixed(3)) : null,
    fps: fps ? Number(fps.toFixed(3)) : null,
    pixFmt: video.pix_fmt || null,
    audioCodec: audio?.codec_name || null,
    sampleRate: audio ? Number(audio.sample_rate) || null : null,
    channels: audio ? Number(audio.channels) || null : null,
    size: Number(data.format.size) || null,
  };
}

export function masterProblem(metadata, size) {
  if (!metadata) return 'Master video metadata is missing.';
  if (metadata.codec !== 'h264') return 'Master video must be H.264.';
  if (metadata.width !== MASTER_WIDTH || metadata.height !== MASTER_HEIGHT) return 'Master video must be 1080 × 1920.';
  if (!Number.isFinite(metadata.duration) || metadata.duration < MIN_DURATION) return 'Videos need to be at least 3 seconds.';
  if (!Number.isFinite(metadata.fps) || metadata.fps < 23 || metadata.fps > 60) return 'Master video frame rate must be between 23 and 60 fps.';
  if (metadata.audioCodec !== 'aac') return 'Master video must include AAC audio.';
  if (metadata.sampleRate && metadata.sampleRate > 48000) return 'Master audio sample rate must be 48 kHz or lower.';
  if (Number.isFinite(size) && size > MAX_MASTER_BYTES) return 'Master video must stay under 300 MB.';
  return null;
}

export function targetVideoBitrate(duration, maxBytes = TARGET_MASTER_BYTES) {
  const seconds = Math.max(MIN_DURATION, Number(duration) || MIN_DURATION);
  const audioBits = 128_000;
  const budget = Math.floor((maxBytes * 8) / seconds) - audioBits;
  return Math.max(800_000, Math.min(8_000_000, budget));
}

function outputFps(fps) {
  return Number.isFinite(fps) && fps >= 23 && fps <= 60 ? null : 30;
}

function encode(input, output, encoder, { signal, duration, bitrate, fps, hasAudio, onProgress }) {
  signal?.throwIfAborted();
  const filters = [
    `scale=${MASTER_WIDTH}:${MASTER_HEIGHT}:force_original_aspect_ratio=increase`,
    `crop=${MASTER_WIDTH}:${MASTER_HEIGHT}`,
    fps ? `fps=${fps}` : null,
    'format=yuv420p',
  ].filter(Boolean).join(',');
  const args = ['-nostdin', '-v', 'error', '-n', '-i', input];
  if (!hasAudio) args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
  args.push('-map', '0:v:0', '-map', hasAudio ? '0:a:0' : '1:a:0', '-vf', filters, '-c:v', encoder);
  if (encoder === 'h264_videotoolbox') args.push('-b:v', String(bitrate), '-maxrate', String(Math.round(bitrate * 1.4)), '-bufsize', String(bitrate * 2));
  else args.push('-preset', 'fast', '-b:v', String(bitrate), '-maxrate', String(Math.round(bitrate * 1.4)), '-bufsize', String(bitrate * 2));
  args.push('-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', '-shortest', '-progress', 'pipe:1', '-nostats', output);
  return new Promise((resolve, reject) => {
    const child = spawn(executable('ffmpeg'), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '', pending = '', timedOut = false, spawnError, killTimer;
    const state = { seconds: 0, outputBytes: 0, speed: 0 };
    const stop = () => { child.kill('SIGTERM'); killTimer ??= setTimeout(() => child.kill('SIGKILL'), 5000); };
    const timer = setTimeout(() => { timedOut = true; stop(); }, 4 * 60 * 60 * 1000);
    const abort = () => stop();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) stop();
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop();
      for (const line of lines) {
        if (parseProgress(line, state)) {
          onProgress?.({
            encoder,
            percent: duration > 0 ? Math.min(99, Math.floor(state.seconds / duration * 100)) : null,
            outputBytes: state.outputBytes,
            etaSeconds: duration > 0 && state.speed > 0 ? Math.max(0, Math.round((duration - state.seconds) / state.speed)) : null,
          });
        }
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-8192); });
    child.on('error', (e) => { spawnError = e; });
    child.on('close', (code) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) reject(signal.reason);
      else if (timedOut) reject(Error('Master encode timed out.'));
      else if (spawnError) reject(spawnError);
      else if (code !== 0) reject(Error('FFmpeg master encode failed: ' + stderr.trim().slice(-500)));
      else resolve();
    });
  });
}

export async function prepareMaster(input, output, { signal, onProgress, preferHardware = process.platform === 'darwin' && process.env.MEDIA_ENCODER !== 'cpu' } = {}) {
  const source = await inspectVideo(input, { signal });
  if (!Number.isFinite(source.duration) || source.duration < MIN_DURATION) throw new Error('Videos need to be at least 3 seconds.');
  const encoders = preferHardware ? ['h264_videotoolbox', 'libx264'] : ['libx264'];
  let bitrate = targetVideoBitrate(source.duration);
  const fps = outputFps(source.fps);
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    for (const encoder of encoders) {
      signal?.throwIfAborted();
      onProgress?.({ encoder, percent: 0, outputBytes: 0, etaSeconds: null, stage: 'mastering' });
      try {
        await fs.rm(output, { force: true });
        await encode(input, output, encoder, { signal, duration: source.duration, bitrate, fps, hasAudio: Boolean(source.audioCodec), onProgress });
        const metadata = await inspectVideo(output, { signal });
        const size = (await fs.stat(output)).size;
        if (size > MAX_MASTER_BYTES && attempt === 0) {
          bitrate = targetVideoBitrate(source.duration, Math.floor(TARGET_MASTER_BYTES * 0.8));
          lastError = new Error('Master video must stay under 300 MB.');
          break;
        }
        const problem = masterProblem(metadata, size);
        if (problem) throw new Error(problem);
        return { size, metadata, encoder, profile: MASTER_PROFILE, source };
      } catch (err) {
        await fs.rm(output, { force: true });
        if (signal?.aborted || err.code === 'ENOENT') throw err;
        lastError = err;
        if (encoder === 'h264_videotoolbox') {
          onProgress?.({ encoder: 'libx264', percent: 0, outputBytes: 0, etaSeconds: null, note: 'Hardware encoder unavailable or failed; switching to CPU.' });
          continue;
        }
        throw err;
      }
    }
  }
  throw lastError || new Error('Master encode failed.');
}
