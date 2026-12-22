import { liveConfig } from './facebook-live.js';

export function publishingConfig(env = process.env) {
  return {
    facebook: liveConfig(env),
    instagram: {
      enabled: env.INSTAGRAM_MODE === 'live',
      igUserId: env.INSTAGRAM_IG_USER_ID?.trim() || '',
      token: env.INSTAGRAM_ACCESS_TOKEN?.trim() || '',
      reason: ''
    },
    tiktok: {
      enabled: env.TIKTOK_MODE === 'live',
      token: env.TIKTOK_ACCESS_TOKEN?.trim() || '',
      refreshToken: env.TIKTOK_REFRESH_TOKEN?.trim() || '',
      clientKey: env.TIKTOK_CLIENT_KEY?.trim() || '',
      clientSecret: env.TIKTOK_CLIENT_SECRET?.trim() || ''
    },
    youtube: {
      enabled: env.YOUTUBE_MODE === 'live',
      clientId: env.YOUTUBE_CLIENT_ID?.trim() || '',
      clientSecret: env.YOUTUBE_CLIENT_SECRET?.trim() || '',
      refreshToken: env.YOUTUBE_REFRESH_TOKEN?.trim() || ''
    }
  };
}

export function anyLive(config = publishingConfig()) {
  return config.facebook.enabled || config.instagram.enabled || config.tiktok.enabled || config.youtube.enabled;
}

export function facebookReady(config) {
  return Boolean(config.enabled && /^\d+$/.test(config.pageId || '') && config.token);
}

export function instagramReady(config) {
  return Boolean(config.enabled && /^\d+$/.test(config.igUserId || '') && config.token);
}

export function tiktokReady(config) {
  return Boolean(config.enabled && (config.token || (config.refreshToken && config.clientKey && config.clientSecret)));
}

export function youtubeReady(config) {
  return Boolean(config.enabled && config.clientId && config.clientSecret && config.refreshToken);
}
