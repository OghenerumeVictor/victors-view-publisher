function result(platform, status, message, extra = {}) {
  return { platform, status, message, at: new Date().toISOString(), ...extra };
}

export async function publishToFacebook(post) {
  if (!process.env.FACEBOOK_PAGE_ACCESS_TOKEN || !process.env.FACEBOOK_PAGE_ID) {
    return result('facebook', 'dry-run', 'Facebook credentials missing. Simulated publish only.');
  }
  return result('facebook', 'not-implemented', 'Facebook connector placeholder ready for Meta Graph API integration.');
}

export async function publishToInstagram(post) {
  if (!process.env.INSTAGRAM_ACCESS_TOKEN || !process.env.INSTAGRAM_IG_USER_ID) {
    return result('instagram', 'dry-run', 'Instagram credentials missing. Simulated publish only.');
  }
  return result('instagram', 'not-implemented', 'Instagram connector placeholder ready for Instagram Graph API integration.');
}

export async function publishToTikTok(post) {
  if (!process.env.TIKTOK_CLIENT_KEY || !process.env.TIKTOK_CLIENT_SECRET) {
    return result('tiktok', 'dry-run', 'TikTok credentials missing. Simulated publish only.');
  }
  return result('tiktok', 'not-implemented', 'TikTok connector placeholder ready for Content Posting API integration.');
}

export async function publishToYouTube(post) {
  if (!process.env.YOUTUBE_CLIENT_ID || !process.env.YOUTUBE_CLIENT_SECRET) {
    return result('youtube', 'dry-run', 'YouTube credentials missing. Simulated publish only.');
  }
  return result('youtube', 'not-implemented', 'YouTube connector placeholder ready for YouTube Data API upload integration.');
}

export async function publishToX(post) {
  if (!process.env.X_BEARER_TOKEN) {
    return result('x', 'dry-run', 'X credentials missing. Simulated publish only.');
  }
  return result('x', 'not-implemented', 'X connector placeholder ready for X API integration.');
}

const publisherMap = {
  facebook: publishToFacebook,
  instagram: publishToInstagram,
  tiktok: publishToTikTok,
  youtube: publishToYouTube,
  x: publishToX
};

export async function publishToSelectedPlatforms(post) {
  const platforms = post.platforms || [];
  const results = [];

  for (const platform of platforms) {
    const publish = publisherMap[platform];
    if (!publish) {
      results.push(result(platform, 'skipped', 'Unsupported platform.'));
      continue;
    }
    try {
      results.push(await publish(post));
    } catch (error) {
      results.push(result(platform, 'error', error.message));
    }
  }

  return results;
}
