export const DESTINATIONS = ['instagram', 'facebook', 'tiktok', 'youtube'];
export const MIN_DURATION = 3;
export const SHORT_LIMIT = 180;
export const INSTAGRAM_MAX_DURATION = 900;
export const TIKTOK_API_MAX_DURATION = 600;
export const DEFAULT_TIKTOK_MAX = 180;

const labelFor = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  youtube: 'YouTube',
};

function destination(platform, action, format, reason, warning = null) {
  return { platform, name: labelFor[platform], action, format, reason, warning };
}

export function routeDestinations({ duration, tiktokMaxSeconds = DEFAULT_TIKTOK_MAX } = {}) {
  const seconds = Number(duration);
  const tiktokMax = Number.isFinite(Number(tiktokMaxSeconds)) && Number(tiktokMaxSeconds) > 0
    ? Number(tiktokMaxSeconds)
    : DEFAULT_TIKTOK_MAX;

  if (!Number.isFinite(seconds) || seconds <= 0) {
    return DESTINATIONS.map((platform) => destination(platform, 'skip', null, 'Add a video to see where it will go.'));
  }
  if (seconds < MIN_DURATION) {
    return DESTINATIONS.map((platform) => destination(platform, 'skip', null, 'Videos need to be at least 3 seconds.'));
  }

  const instagramOk = seconds <= INSTAGRAM_MAX_DURATION;
  const tiktokLimit = Math.min(tiktokMax, TIKTOK_API_MAX_DURATION);
  const tiktokOk = seconds <= tiktokLimit;
  const youtubeShort = seconds <= SHORT_LIMIT;

  return [
    instagramOk
      ? destination(
          'instagram',
          'publish',
          'Reel',
          'Publish as an Instagram Reel.',
          seconds > SHORT_LIMIT ? 'Instagram says Reels over 3 minutes are not recommended to new audiences.' : null,
        )
      : destination('instagram', 'skip', null, 'Instagram Reels can be up to 15 minutes.'),
    instagramOk
      ? destination('facebook', 'share', 'Shared Reel', 'Facebook receives this through the Instagram link. The app checks the Page after Instagram publishes.')
      : destination('facebook', 'publish', 'Page video', 'Instagram cannot take this length, so Facebook gets a Page video.'),
    tiktokOk
      ? destination('tiktok', 'publish', 'Video', `TikTok account max is ${Math.round(tiktokLimit)} seconds.`)
      : destination('tiktok', 'skip', null, `This TikTok account can post up to ${Math.round(tiktokLimit)} seconds.`),
    destination(
      'youtube',
      'publish',
      youtubeShort ? 'Short' : 'Regular video',
      youtubeShort ? 'YouTube will treat this as a Short.' : 'YouTube will treat this as a regular video.',
    ),
  ];
}

export function planSummary(plan) {
  return (plan || []).map((item) => `${item.name}: ${item.action === 'skip' ? 'skipped' : item.format}`).join(' · ');
}
