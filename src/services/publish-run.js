const stamp = (platform, status, message, extra = {}) => ({ platform, status, message, at: new Date().toISOString(), ...extra });

function single(post, platform) {
  return { ...post, platforms: [platform], facebookVideoKind: 'video' };
}

export async function publishSavedMaster(post, {
  instagram,
  facebook,
  tiktok,
  youtube,
  onResult,
  configs,
} = {}) {
  const results = [...(post.publishResults || [])];
  const record = async (result) => {
    results.push(result);
    await onResult?.(result);
    return result;
  };
  for (const item of post.publishPlan || []) {
    if (item.action === 'skip') {
      await record(stamp(item.platform, 'skipped', item.reason));
      continue;
    }
    if (item.platform === 'instagram') {
      if (!configs.instagram) {
        await record(stamp('instagram', 'skipped', 'Instagram live publishing is disabled.'));
        continue;
      }
      await record(await instagram(single(post, 'instagram')));
      continue;
    }
    if (item.platform === 'facebook') {
      const instagramResult = results.find((result) => result.platform === 'instagram');
      if (item.action === 'share' && instagramResult?.status === 'unknown') {
        await record(stamp('facebook', 'skipped', 'Instagram outcome is uncertain, so no separate Facebook upload was sent.'));
        continue;
      }
      if (!configs.facebook) {
        await record(stamp('facebook', 'skipped', 'Facebook live publishing is disabled.'));
        continue;
      }
      if (item.action === 'share' && ['published', 'accepted'].includes(instagramResult?.status)) {
        await record(stamp('facebook', 'share_pending', 'Instagram accepted the Reel. Facebook should receive it through the linked account. No separate Facebook upload was sent.'));
        continue;
      }
      await record(await facebook(single(post, 'facebook')));
      continue;
    }
    if (item.platform === 'tiktok') {
      if (!configs.tiktok) {
        await record(stamp('tiktok', 'skipped', 'TikTok live publishing is disabled.'));
        continue;
      }
      await record(await tiktok(single(post, 'tiktok')));
      continue;
    }
    if (item.platform === 'youtube') {
      if (!configs.youtube) {
        await record(stamp('youtube', 'skipped', 'YouTube live publishing is disabled.'));
        continue;
      }
      await record(await youtube(single(post, 'youtube')));
    }
  }
  return results;
}

export async function resumeSavedMaster(post, options = {}) {
  const done = new Set((post.publishResults || []).map((result) => result.platform));
  return publishSavedMaster({
    ...post,
    publishPlan: (post.publishPlan || []).filter((item) => !done.has(item.platform)),
  }, options);
}

export function masterPublishStatus(results) {
  if (results.some((result) => result.status === 'unknown')) return 'live_unknown';
  if (results.some((result) => ['published', 'accepted', 'share_pending'].includes(result.status))) {
    return results.some((result) => result.status === 'error') ? 'live_accepted' : 'live_published';
  }
  return 'live_failed';
}
