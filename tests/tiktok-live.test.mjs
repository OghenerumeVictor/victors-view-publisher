import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { tiktokConfig, verifyTikTok, planTikTok, publishTikTok, inspectTikTok } from '../src/services/tiktok-live.js';

const config = () => ({ enabled: true, token: 'synthetic-tiktok-token', refreshToken: '', clientKey: '', clientSecret: '' });
const media = { filename: 'test.mp4', size: 8, mimetype: 'video/mp4', metadata: { width: 1080, height: 1920, codec: 'h264', duration: 12 } };
const post = { platforms: ['tiktok'], caption: 'clip', hashtags: '#test', media, tiktokPrivacyLevel: 'PUBLIC_TO_EVERYONE' };
const ok = data => Response.json({ data, error: { code: 'ok', message: '' } });
const creator = () => ok({ creator_username: 'victorsview', privacy_level_options: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'], max_video_post_duration_sec: 180 });

async function run(responses, override = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vv-tt-'));
  const calls = [];
  try {
    await fs.writeFile(path.join(dir, media.filename), Buffer.alloc(media.size, 1));
    const fetcher = async (url, options) => {
      calls.push({ url: String(url), options });
      const r = responses.shift();
      assert.ok(r, 'unexpected request');
      if (r instanceof Error) throw r;
      return r;
    };
    const result = await publishTikTok(post, { config: config(), fetcher, uploadDir: dir, sleep: async () => {}, pollAttempts: 2, ...override });
    return { result, calls };
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

test('TikTok live mode is opt-in and no network when disabled', async () => {
  assert.equal(tiktokConfig({}).enabled, false);
  const r = await verifyTikTok({ config: { enabled: false }, fetcher: () => assert.fail('network') });
  assert.equal(r.connected, false);
});

test('TikTok identity uses creator info and hides tokens', async () => {
  const r = await verifyTikTok({ config: config(), fetcher: async () => creator() });
  assert.equal(r.connected, true);
  assert.equal(r.username, 'victorsview');
  assert.ok(!JSON.stringify(r).includes('synthetic-tiktok-token'));
});

test('TikTok rejects images, multi-platform requests and long captions', () => {
  assert.ok(planTikTok({ ...post, platforms: ['tiktok', 'youtube'] }).error);
  assert.ok(planTikTok({ ...post, media: { ...media, mimetype: 'image/jpeg' } }).error);
  assert.match(planTikTok({ ...post, caption: 'x'.repeat(2201) }).error, /2200/);
});

test('TikTok uploads one chunk, polls status, and publishes', async () => {
  const { result, calls } = await run([
    creator(),
    ok({ publish_id: 'v_pub_file~v2-1.123', upload_url: 'https://open-upload.tiktokapis.com/video/?upload_id=1' }),
    new Response(null, { status: 201 }),
    ok({ status: 'PUBLISH_COMPLETE', publicaly_available_post_id: [99] })
  ]);
  assert.equal(result.status, 'published');
  assert.equal(result.publishId, 'v_pub_file~v2-1.123');
  assert.equal(result.postId, '99');
  assert.equal(calls[2].options.method, 'PUT');
  assert.equal(calls[2].options.headers['Content-Range'], 'bytes 0-7/8');
  assert.equal(calls[2].options.headers.Authorization, undefined);
});

test('TikTok rejects untrusted upload hosts before sending bytes', async () => {
  const { result, calls } = await run([
    creator(),
    ok({ publish_id: 'v_pub_file~v2-1.123', upload_url: 'https://evil.example/video/?upload_id=1' })
  ]);
  assert.equal(result.status, 'error');
  assert.equal(calls.length, 2);
});

test('TikTok processing stays recoverable and does not retry upload', async () => {
  const { result, calls } = await run([
    creator(),
    ok({ publish_id: 'v_pub_file~v2-1.123', upload_url: 'https://open-upload.tiktokapis.com/video/?upload_id=1' }),
    new Response(null, { status: 201 }),
    ok({ status: 'PROCESSING_UPLOAD' }),
    ok({ status: 'PROCESSING_UPLOAD' })
  ]);
  assert.equal(result.status, 'processing');
  assert.equal(calls.filter(c => c.options.method === 'PUT').length, 1);
});

test('TikTok status check uses the saved publish ID only', async () => {
  const calls = [];
  const checked = await inspectTikTok({ publishId: 'v_pub_file~v2-1.123' }, { config: config(), fetcher: async (url, options) => {
    calls.push({ url: String(url), options });
    return ok({ status: 'PUBLISH_COMPLETE' });
  }});
  assert.equal(checked.state, 'PUBLISH_COMPLETE');
  assert.equal(JSON.parse(calls[0].options.body).publish_id, 'v_pub_file~v2-1.123');
});
