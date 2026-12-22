import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { youtubeConfig, verifyYouTube, planYouTube, publishYouTube, inspectYouTube } from '../src/services/youtube-live.js';

const config = () => ({ enabled: true, clientId: 'id', clientSecret: 'secret', refreshToken: 'refresh', token: 'synthetic-youtube-token' });
const media = { filename: 'test.mp4', size: 8, mimetype: 'video/mp4', metadata: { width: 1080, height: 1920, codec: 'h264', duration: 12 } };
const post = { platforms: ['youtube'], caption: 'Short title', hashtags: '#test', media };
const channel = () => Response.json({ items: [{ id: 'chan', snippet: { title: 'Victors View' } }] });

async function run(responses) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vv-yt-'));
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
    const result = await publishYouTube(post, { config: config(), fetcher, uploadDir: dir });
    return { result, calls };
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

test('YouTube live mode is opt-in and no network when disabled', async () => {
  assert.equal(youtubeConfig({}).enabled, false);
  const r = await verifyYouTube({ config: { enabled: false }, fetcher: () => assert.fail('network') });
  assert.equal(r.connected, false);
});

test('YouTube identity uses the authorized channel', async () => {
  const r = await verifyYouTube({ config: config(), fetcher: async () => channel() });
  assert.equal(r.connected, true);
  assert.equal(r.channelTitle, 'Victors View');
  assert.ok(!JSON.stringify(r).includes('synthetic-youtube-token'));
});

test('YouTube rejects landscape and multi-platform posts, and treats clips over 3 minutes as regular videos', () => {
  assert.ok(planYouTube({ ...post, platforms: ['youtube', 'tiktok'] }).error);
  assert.ok(planYouTube({ ...post, media: { ...media, metadata: { ...media.metadata, width: 1920, height: 1080 } } }).error);
  const longer = planYouTube({ ...post, media: { ...media, metadata: { ...media.metadata, duration: 220.6 } } });
  assert.equal(longer.error, null);
  assert.equal(longer.kind, 'video');
});

test('YouTube starts a resumable session and uploads once', async () => {
  const session = 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc';
  const { result, calls } = await run([
    channel(),
    new Response(null, { status: 200, headers: { Location: session } }),
    Response.json({ id: 'abcdefghijk' }, { status: 201 })
  ]);
  assert.equal(result.status, 'accepted');
  assert.equal(result.mediaId, 'abcdefghijk');
  assert.equal(calls[2].url, session);
  assert.equal(calls[2].options.method, 'PUT');
  assert.equal(calls.filter(c => c.options.method === 'PUT').length, 1);
});

test('YouTube rejects untrusted session URLs before sending bytes', async () => {
  const { result, calls } = await run([
    channel(),
    new Response(null, { status: 200, headers: { Location: 'https://evil.example/upload/youtube/v3/videos?upload_id=abc' } })
  ]);
  assert.equal(result.status, 'error');
  assert.equal(calls.length, 2);
});

test('YouTube status check confirms a public processed video', async () => {
  const checked = await inspectYouTube({ mediaId: 'abcdefghijk' }, { config: config(), fetcher: async () => Response.json({ items: [{ id: 'abcdefghijk', status: { uploadStatus: 'processed', privacyStatus: 'public' } }] }) });
  assert.equal(checked.state, 'published');
  assert.equal(checked.permalink, 'https://www.youtube.com/shorts/abcdefghijk');
});
