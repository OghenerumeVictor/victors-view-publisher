import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { publishSavedMaster, resumeSavedMaster, masterPublishStatus } from '../src/services/publish-run.js';

const plan = [
  { platform: 'instagram', action: 'publish', format: 'Reel', reason: 'Publish as an Instagram Reel.' },
  { platform: 'facebook', action: 'share', format: 'Shared Reel', reason: 'Facebook follows Instagram.' },
  { platform: 'tiktok', action: 'skip', reason: 'This TikTok account can post up to 180 seconds.' },
  { platform: 'youtube', action: 'publish', format: 'Regular video', reason: 'YouTube regular video.' },
];

test('one-button publish sends Instagram, waits on Facebook, and skips disabled platforms', async () => {
  const calls = [];
  const results = await publishSavedMaster({ publishPlan: plan, platforms: ['instagram', 'facebook', 'tiktok', 'youtube'] }, {
    configs: { instagram: true, facebook: true, tiktok: false, youtube: false },
    instagram: async (post) => { calls.push(post.platforms); return { platform: 'instagram', status: 'published', message: 'published' }; },
    facebook: async () => { calls.push('facebook-upload'); return { platform: 'facebook', status: 'accepted', message: 'uploaded' }; },
    tiktok: async () => { throw new Error('tiktok should not be called'); },
    youtube: async () => { throw new Error('youtube should not be called'); },
  });
  assert.deepEqual(calls, [['instagram']]);
  assert.equal(results.find((result) => result.platform === 'facebook').status, 'share_pending');
  assert.equal(results.find((result) => result.platform === 'tiktok').status, 'skipped');
  assert.equal(results.find((result) => result.platform === 'youtube').status, 'skipped');
  assert.equal(masterPublishStatus(results), 'live_published');
});

test('Facebook gets its own upload when Instagram fails', async () => {
  const calls = [];
  const results = await publishSavedMaster({ publishPlan: plan }, {
    configs: { instagram: true, facebook: true, tiktok: false, youtube: false },
    instagram: async () => ({ platform: 'instagram', status: 'error', message: 'failed' }),
    facebook: async (post) => { calls.push(post.facebookVideoKind); return { platform: 'facebook', status: 'accepted', message: 'uploaded' }; },
  });
  assert.deepEqual(calls, ['video']);
  assert.equal(masterPublishStatus(results), 'live_accepted');
});

test('resume sends only destinations that never started', async () => {
  const calls = [];
  const results = await resumeSavedMaster({
    publishPlan: plan,
    publishResults: [{ platform: 'instagram', status: 'error', message: 'failed' }],
  }, {
    configs: { instagram: true, facebook: true, tiktok: false, youtube: false },
    instagram: async () => { throw new Error('instagram should not be retried'); },
    facebook: async (post) => { calls.push(post.facebookVideoKind); return { platform: 'facebook', status: 'accepted', message: 'uploaded' }; },
  });
  assert.deepEqual(calls, ['video']);
  assert.equal(results.find((result) => result.platform === 'instagram').status, 'error');
  assert.equal(results.find((result) => result.platform === 'facebook').status, 'accepted');
});

test('liveMany stores each result and does not repeat a finished attempt', async () => {
  const previous = process.cwd();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vvp-live-many-'));
  process.chdir(root);
  try {
    await fs.mkdir(path.join(root, 'data'));
    const { liveMany, addPost, readPosts } = await import('../src/store.js');
    const post = await addPost({ id: 'ready-master', status: 'ready', platforms: ['instagram'], publishPlan: [{ platform: 'instagram', action: 'publish', reason: 'go' }], media: { master: { filename: 'master.mp4' } }, publishResults: [] });
    let sends = 0;
    const first = await liveMany(post.id, async (_post, _checkpoint, save) => {
      sends += 1;
      await save({ platform: 'instagram', status: 'published', message: 'once' });
    }, () => 'live_published');
    const second = await liveMany(post.id, async () => { sends += 1; }, () => 'live_published');
    assert.equal(sends, 1);
    assert.equal(first.post.status, 'live_published');
    assert.equal(second.post.id, first.post.id);
    assert.equal((await readPosts())[0].publishResults[0].message, 'once');
  } finally {
    process.chdir(previous);
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('resumeMany refuses to continue before the Instagram attempt is checked', async () => {
  const previous = process.cwd();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vvp-resume-many-'));
  process.chdir(root);
  try {
    await fs.mkdir(path.join(root, 'data'));
    const { resumeMany, addPost } = await import('../src/store.js');
    await addPost({ id: 'interrupted', status: 'live_pending', platforms: ['instagram', 'facebook'], publishPlan: [{ platform: 'instagram' }, { platform: 'facebook' }], media: { master: { filename: 'master.mp4' } }, publishResults: [], uploadProgress: { stage: 'ig_processing', uploadSessionId: '456' } });
    const blocked = await resumeMany('interrupted', async () => { throw new Error('should not send'); }, () => 'live_failed');
    assert.equal(blocked.code, 409);
  } finally {
    process.chdir(previous);
    await fs.rm(root, { recursive: true, force: true });
  }
});
