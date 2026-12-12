import { openAsBlob } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

const safeName = (filename) => typeof filename === 'string' && /^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,180}$/.test(filename);

export async function openSavedMedia(root, media) {
  if (!media || !safeName(media.filename)) throw Error('Invalid saved media filename.');
  const actualRoot = await fs.realpath(root);
  const target = path.join(actualRoot, media.filename);
  const st = await fs.lstat(target);
  if (!st.isFile() || st.size !== media.size) throw Error('Media file missing or changed.');
  const resolved = await fs.realpath(target);
  if (path.dirname(resolved) !== actualRoot) throw Error('Invalid media path.');
  const blob = await openAsBlob(resolved, { type: media.mimetype });
  if (blob.size !== media.size) throw Error('Media file changed.');
  return blob;
}
