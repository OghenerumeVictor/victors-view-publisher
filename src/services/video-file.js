const videoTypes = new Set(['video/mp4', 'video/quicktime']);
const safeName = (filename) => typeof filename === 'string' && /^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,180}$/.test(filename);

export function videoProblem(media, { maxBytes, minDuration = 0, maxDuration }) {
  if (!media || !safeName(media.filename)) return 'Invalid saved media filename.';
  if (!Number.isSafeInteger(media.size) || media.size <= 0) return 'Invalid saved media size.';
  if (!videoTypes.has(media.mimetype) || media.size > maxBytes) return `Use MP4 or MOV up to ${Math.round(maxBytes / 1_000_000)} MB for this platform.`;
  const d = media.metadata;
  if (!d || d.codec !== 'h264' || !Number.isFinite(d.width) || d.width <= 0 || !Number.isFinite(d.height) || d.height <= 0 || !Number.isFinite(d.duration) || d.duration < minDuration || d.duration > maxDuration) {
    return `Video needs FFprobe metadata and H.264, between ${minDuration} and ${Math.round(maxDuration)} seconds.`;
  }
  return null;
}

export function chooseVideo(post, limits) {
  const optimized = post.media?.optimized;
  if (optimized && !videoProblem(optimized, limits)) return { media: optimized, optimized: true };
  const error = videoProblem(post.media, limits);
  if (error) return { error };
  return { media: post.media, optimized: false };
}
