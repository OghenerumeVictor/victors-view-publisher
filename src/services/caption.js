export function messageFor(post, platform) {
  const custom = post.platformCaptions?.[platform];
  const caption = typeof custom === 'string' && custom.trim() ? custom.trim() : (post.caption || '');
  return [caption, post.hashtags || ''].filter(Boolean).join('\n').trim();
}
