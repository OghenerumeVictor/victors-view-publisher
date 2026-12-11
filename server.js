import 'dotenv/config';
import { facebookStatus } from './src/services/facebook.js';
import {liveConfig, verifyFacebook, publishLiveText, validateLiveText} from './src/services/facebook-live.js';
import express from 'express';
import fs from 'node:fs/promises';
import { analyzeMedia, optimizeVideo } from './src/services/media.js';
import multer from 'multer';
import path from 'path';
import { nanoid } from 'nanoid';
import { fileURLToPath } from 'url';
import { addPost, readPosts, simulateOnce, liveOnce } from './src/store.js';
import { publishToSelectedPlatforms } from './src/services/publisher.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const PORT = process.env.PORT || 3000;

const uploadDir = path.join(__dirname, 'uploads');
await fs.mkdir(uploadDir, { recursive: true });
const MAX_BYTES = 10 * 1024 ** 3;
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, path.join(__dirname, 'uploads')),
  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-z0-9.\-_]/gi, '_').toLowerCase();
    cb(null, `${nanoid()}-${safeName.slice(-100)}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: MAX_BYTES, files: 1, fields: 12 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/', 'video/'];
    if (allowed.some((type) => file.mimetype.startsWith(type))) cb(null, true);
    else cb(new Error('Only image and video files are allowed.'));
  }
});

// Local-only, same-origin API.
app.use((req,res,next) => {
  if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host)) return res.status(403).json({error:'Host not allowed'});
  if (req.headers.origin && req.headers.origin !== `http://localhost:${PORT}` && req.headers.origin !== `http://127.0.0.1:${PORT}`) return res.status(403).json({error:'Origin not allowed'});
  if (req.headers['sec-fetch-site'] === 'cross-site') return res.status(403).json({error:'Cross-site request not allowed'});
  next();
});
app.use(express.json({ limit: '10mb' }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, app: "Victor's View Publisher", mode: 'local' });
});

app.get('/api/accounts', async (_req, res) => res.json([liveConfig().enabled ? await verifyFacebook() : facebookStatus()]));

app.get('/api/posts', async (_req, res, next) => {
  try {
    res.json(await readPosts());
  } catch (err) {
    next(err);
  }
});

app.post('/api/posts', upload.single('media'), async (req, res, next) => {
  let optimizedPath;
  let saved = false;
  try {
    const platforms = JSON.parse(req.body.platforms || '[]');
    if (!Array.isArray(platforms) || platforms.some(p => !['facebook','instagram','tiktok','youtube','x'].includes(p))) throw new Error('Invalid platform selection.');
    if (!['draft','ready','scheduled'].includes(req.body.status || 'draft')) throw new Error('Invalid post status.');
    if (req.body.status === 'ready' && !platforms.length) throw new Error('Select at least one platform.');
    const post = {
      id: nanoid(),
      caption: req.body.caption || '',
      hashtags: req.body.hashtags || '',
      status: req.body.status || 'draft',
      platforms: [...new Set(platforms)],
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

    if (req.file) {
      try { post.media.metadata = await analyzeMedia(req.file.path); }
      catch (err) {
        if (err.code === 'ENOENT') post.media.warning = 'Install FFmpeg to enable media analysis.';
        else throw new Error('Media could not be analyzed. Check the file format.');
      }
      if (req.body.optimize === 'true' && req.file.mimetype.startsWith('video/')) {
        if (!post.media.metadata) throw new Error('FFmpeg and FFprobe are required for optimization.');
        const free = await fs.statfs(uploadDir);
        if (free.bavail * free.bsize < req.file.size + 256 * 1024 ** 2) throw new Error('Not enough free disk space for optimization.');
        const name = `${nanoid()}-optimized.mp4`;
        optimizedPath = path.join(uploadDir, name);
        const output = await optimizeVideo(req.file.path, optimizedPath);
        if (output.size < req.file.size) post.media.optimized = {...output, filename:name, url:`/uploads/${name}`, mimetype:'video/mp4'};
        else { await fs.rm(optimizedPath,{force:true}); optimizedPath = undefined; post.media.warning = 'Optimized file was not smaller; original retained.'; }
      }
    }
    await addPost(post);
    saved = true;
    res.status(201).json(post);
  } catch (err) {
    if (!saved) {
      if (req.file) await fs.rm(req.file.path,{force:true}).catch(console.error);
      if (optimizedPath) await fs.rm(optimizedPath,{force:true}).catch(console.error);
    }
    next(err);
  }
});

app.post('/api/posts/:id/publish', async (req, res, next) => {
  try {
    const config=liveConfig();
    const mode=req.body?.mode;
    if(config.enabled && mode!=='live') return res.status(409).json({error:'Live mode requires explicit confirmation. Refresh the dashboard.'});
    if(!config.enabled && mode==='live') return res.status(409).json({error:'Live publishing is disabled.'});
    if(config.enabled && (req.body?.confirmed!==true || ![`http://localhost:${PORT}`,`http://127.0.0.1:${PORT}`].includes(req.headers.origin))) return res.status(403).json({error:'Live publishing requires same-origin confirmation.'});
    const outcome = config.enabled ? await liveOnce(req.params.id, post=>publishLiveText(post,{config}), validateLiveText) : await simulateOnce(req.params.id, publishToSelectedPlatforms);
    res.status(outcome.code).json(outcome.post || {error: outcome.error});
  } catch (err) {
    next(err);
  }
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'File exceeds 10 GiB local limit.' : err.message || 'Something went wrong' });
});

const server = app.listen(PORT, '127.0.0.1', () => {
  console.log(`Victor's View Publisher running at http://localhost:${PORT}`);
});

server.requestTimeout = 0; // Large local uploads; bound to loopback only.
server.timeout = 0;
