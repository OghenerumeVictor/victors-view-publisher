import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import path from 'path';
import { nanoid } from 'nanoid';
import { fileURLToPath } from 'url';
import { addPost, readPosts, updatePost } from './src/store.js';
import { publishToSelectedPlatforms } from './src/services/publisher.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const PORT = process.env.PORT || 3000;

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, path.join(__dirname, 'uploads')),
  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-z0-9.\-_]/gi, '_').toLowerCase();
    cb(null, `${Date.now()}-${safeName}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 1024 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/', 'video/'];
    if (allowed.some((type) => file.mimetype.startsWith(type))) cb(null, true);
    else cb(new Error('Only image and video files are allowed.'));
  }
});

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, app: "Victor's View Publisher", mode: 'local' });
});

app.get('/api/posts', async (_req, res, next) => {
  try {
    res.json(await readPosts());
  } catch (err) {
    next(err);
  }
});

app.post('/api/posts', upload.single('media'), async (req, res, next) => {
  try {
    const platforms = JSON.parse(req.body.platforms || '[]');
    const post = {
      id: nanoid(),
      caption: req.body.caption || '',
      hashtags: req.body.hashtags || '',
      status: req.body.status || 'draft',
      platforms,
      scheduleAt: req.body.scheduleAt || null,
      platformCaptions: JSON.parse(req.body.platformCaptions || '{}'),
      media: req.file
        ? {
            filename: req.file.filename,
            originalname: req.file.originalname,
            mimetype: req.file.mimetype,
            size: req.file.size,
            url: `/uploads/${req.file.filename}`
          }
        : null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      publishResults: []
    };

    await addPost(post);
    res.status(201).json(post);
  } catch (err) {
    next(err);
  }
});

app.post('/api/posts/:id/publish', async (req, res, next) => {
  try {
    const posts = await readPosts();
    const post = posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: 'Post not found' });

    const results = await publishToSelectedPlatforms(post);
    const updated = await updatePost(post.id, {
      status: 'published',
      publishResults: results,
      publishedAt: new Date().toISOString()
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(400).json({ error: err.message || 'Something went wrong' });
});

app.listen(PORT, () => {
  console.log(`Victor's View Publisher running at http://localhost:${PORT}`);
});
