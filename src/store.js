import fs from 'fs/promises';
import path from 'path';

const dbPath = path.join(process.cwd(), 'data', 'posts.json');

export async function readPosts() {
  try {
    const raw = await fs.readFile(dbPath, 'utf-8');
    return JSON.parse(raw || '[]');
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

export async function writePosts(posts) {
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  await fs.writeFile(dbPath, JSON.stringify(posts, null, 2));
}

export async function addPost(post) {
  const posts = await readPosts();
  posts.unshift(post);
  await writePosts(posts);
  return post;
}

export async function updatePost(id, patch) {
  const posts = await readPosts();
  const index = posts.findIndex((p) => p.id === id);
  if (index === -1) return null;
  posts[index] = { ...posts[index], ...patch, updatedAt: new Date().toISOString() };
  await writePosts(posts);
  return posts[index];
}
