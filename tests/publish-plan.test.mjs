import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeDestinations } from '../src/services/publish-plan.js';

const byPlatform = (plan) => Object.fromEntries(plan.map((item) => [item.platform, item]));

test('clips up to 3 minutes route to Reel, shared Facebook, TikTok, and Short', () => {
  const plan = byPlatform(routeDestinations({ duration: 173.6, tiktokMaxSeconds: 180 }));
  assert.equal(plan.instagram.format, 'Reel');
  assert.equal(plan.facebook.action, 'share');
  assert.equal(plan.tiktok.action, 'publish');
  assert.equal(plan.youtube.format, 'Short');
});

test('clips over 3 minutes stay publishable and change YouTube to a regular video', () => {
  const plan = byPlatform(routeDestinations({ duration: 247, tiktokMaxSeconds: 300 }));
  assert.equal(plan.instagram.action, 'publish');
  assert.match(plan.instagram.warning, /3 minutes/);
  assert.equal(plan.tiktok.action, 'publish');
  assert.equal(plan.youtube.format, 'Regular video');
});

test('TikTok is skipped when the clip exceeds the account max', () => {
  const plan = byPlatform(routeDestinations({ duration: 400, tiktokMaxSeconds: 180 }));
  assert.equal(plan.instagram.action, 'publish');
  assert.equal(plan.tiktok.action, 'skip');
  assert.equal(plan.youtube.format, 'Regular video');
});

test('Instagram is skipped after 15 minutes and Facebook falls back to a Page video', () => {
  const plan = byPlatform(routeDestinations({ duration: 901, tiktokMaxSeconds: 600 }));
  assert.equal(plan.instagram.action, 'skip');
  assert.equal(plan.facebook.format, 'Page video');
  assert.equal(plan.tiktok.action, 'skip');
  assert.equal(plan.youtube.format, 'Regular video');
});

test('videos under 3 seconds are rejected for every destination', () => {
  const plan = routeDestinations({ duration: 2.4 });
  assert.ok(plan.every((item) => item.action === 'skip'));
});
