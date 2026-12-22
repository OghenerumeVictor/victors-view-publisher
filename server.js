import 'dotenv/config';
import { facebookStatus } from './src/services/facebook.js';
import {liveConfig, verifyFacebook} from './src/services/facebook-live.js';
import {checkFacebookMedia} from './src/services/facebook-status.js';
import {publishLivePost, validateLivePost} from './src/services/facebook-media.js';
import express from 'express';
import fs from 'node:fs/promises';
import { analyzeMedia, optimizeVideo } from './src/services/media.js';
import multer from 'multer';
import { MediaJobs } from './src/services/media-jobs.js';
import { hashMedia, findReusableMedia } from './src/services/media-cache.js';
import path from 'path';
import { nanoid } from 'nanoid';
import { fileURLToPath } from 'url';
import { addPost, readPosts, simulateOnce, liveOnce, refreshAcceptedMedia } from './src/store.js';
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

app.get('/api/accounts', async (_req, res) => {
  if (!liveConfig().enabled) return res.json([facebookStatus()]);
  const account = await verifyFacebook();
  res.json([{...account,capabilities:['text','image','video','reel'],message:account.connected ? `Page identity verified: ${account.pageName}. Text, photos, videos and Reels supported by connector.` : account.message}]);
});

app.get('/api/posts', async (_req, res, next) => {
  try {
    res.json(await readPosts());
  } catch (err) {
    next(err);
  }
});

const mediaJobs = new MediaJobs();
app.get('/api/media-jobs/:id', (req,res)=>{
  const job=mediaJobs.get(req.params.id);
  res.set('Cache-Control','no-store').status(job?200:404).json(job||{error:'Media job not found.'});
});
app.post('/api/media-jobs/:id/cancel', (req,res)=>{
  if(!mediaJobs.cancel(req.params.id))return res.status(409).json({error:'This job cannot be canceled now.'});
  res.json({canceling:true});
});
function admitSave(req,res,next) {
  let job;
  try {job=mediaJobs.start(req.get('X-Media-Job')||undefined);}catch(e){return next(e);}
  req.mediaJob=job;
  res.once('close',()=>{
    if(res.writableFinished)return;
    mediaJobs.cancel(job.id);
    // An interrupted multipart request may never call its completion callback.
    if(!req.file && !req.mediaUploadComplete)mediaJobs.finish(job,'canceled');
  });
  upload.single('media')(req,res,err=>{
    req.mediaUploadComplete=true;
    if(err||job.controller.signal.aborted){
      if(req.file)fs.rm(req.file.path,{force:true}).catch(console.error);
      mediaJobs.finish(job,job.controller.signal.aborted?'canceled':'failed');
      if(!res.destroyed)next(err||Object.assign(Error('Local save canceled.'),{status:409}));
      return;
    }
    next();
  });
}
app.post('/api/posts', admitSave, async (req, res, next) => {
  const job=req.mediaJob, signal=job.controller.signal;
  const progress=patch=>mediaJobs.update(job,patch);
  const check=()=>signal.throwIfAborted();
  let optimizedPath;
  let saved = false;
  try {
    const platforms = JSON.parse(req.body.platforms || '[]');
    if (!Array.isArray(platforms) || platforms.some(p => !['facebook','instagram','tiktok','youtube','x'].includes(p))) throw new Error('Invalid platform selection.');
    if (!['draft','ready','scheduled'].includes(req.body.status || 'draft')) throw new Error('Invalid post status.');
    if (req.body.status === 'ready' && !platforms.length) throw new Error('Select at least one platform.');
    if (req.body.facebookVideoKind && !['video','reel'].includes(req.body.facebookVideoKind)) throw new Error('Invalid Facebook video format.');
    const post = {
      facebookVideoKind: req.body.facebookVideoKind || 'video',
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
      progress({stage:'hashing',percent:0,originalBytes:req.file.size});
      const sha256=await hashMedia(req.file.path,{signal,size:req.file.size,onProgress:percent=>progress({percent})});
      post.media.sha256=sha256;
      progress({stage:'hashing',percent:null,note:'Checking previously saved media for an exact match.'});
      const reuse=await findReusableMedia(uploadDir,await readPosts(),post.media,sha256,{signal});
      let input=req.file.path;
      if(reuse.original){
        input=path.join(uploadDir,reuse.original.filename);
        await fs.rm(req.file.path,{force:true});
        post.media={...post.media,filename:reuse.original.filename,url:`/uploads/${reuse.original.filename}`,reusedOriginal:true};
      }
      check();
      progress({stage:'analyzing',percent:null,note:reuse.original?'Reusing identical saved original.':''});
      try { post.media.metadata = await analyzeMedia(input,{signal}); }
      catch (err) {
        check();
        if (err.code === 'ENOENT') post.media.warning = 'FFprobe executable not found. Check FFPROBE_PATH or server PATH.';
        else throw new Error('Media analysis failed. Check the file format and server logs.',{cause:err});
      }
      if (req.body.optimize === 'true' && req.file.mimetype.startsWith('video/')) {
        if (!post.media.metadata) throw new Error('FFprobe is required for optimization. Check FFPROBE_PATH or server PATH.');
        if(reuse.optimized){
          post.media.optimized={...reuse.optimized,reused:true};
          progress({stage:'compressing',percent:100,outputBytes:reuse.optimized.size,note:'Reusing existing optimized video.'});
        }else{
          const free = await fs.statfs(uploadDir);
          if (free.bavail * free.bsize < req.file.size + 256 * 1024 ** 2) throw new Error('Not enough free disk space for optimization.');
          const name = `${nanoid()}-optimized.mp4`;
          optimizedPath = path.join(uploadDir, name);
          progress({stage:'compressing',percent:0,note:''});
          const output = await optimizeVideo(input, optimizedPath,{signal,duration:post.media.metadata.duration,onProgress:progress});
          if (output.size < req.file.size) post.media.optimized = {...output, filename:name, url:`/uploads/${name}`, mimetype:'video/mp4'};
          else { await fs.rm(optimizedPath,{force:true}); optimizedPath = undefined; post.media.warning = 'Optimized file was not smaller; original retained.'; }
        }
      }
    }
    check();
    progress({stage:'saving',percent:null,etaSeconds:null});
    await addPost(post);
    saved = true;
    mediaJobs.finish(job,'complete');
    res.status(201).json(post);
  } catch (err) {
    if (!saved) {
      if (req.file) await fs.rm(req.file.path,{force:true}).catch(console.error);
      if (optimizedPath) await fs.rm(optimizedPath,{force:true}).catch(console.error);
    }
    mediaJobs.finish(job,signal.aborted?'canceled':'failed');
    if(res.destroyed)return;
    if(signal.aborted)err=Object.assign(Error('Local save canceled.'),{status:409});
    next(err);
  }
});

app.get('/api/posts/:id/upload-progress', async (req,res,next)=>{
  try{
    const post=(await readPosts()).find(p=>p.id===req.params.id);
    if(!post)return res.status(404).json({error:'Post not found'});
    const progress=post.uploadProgress;
    // No credentials, upload session IDs or remote response bodies in progress polling.
    const {stage,method,transferredBytes,totalBytes}=progress||{};
    res.set('Cache-Control','no-store').json({status:post.status,stage,method,transferredBytes,totalBytes});
  }catch(err){next(err);}
});
app.post('/api/posts/:id/publish', async (req, res, next) => {
  try {
    const config=liveConfig();
    const mode=req.body?.mode;
    if(config.enabled && mode!=='live') return res.status(409).json({error:'Live mode requires explicit confirmation. Refresh the dashboard.'});
    if(!config.enabled && mode==='live') return res.status(409).json({error:'Live publishing is disabled.'});
    if(config.enabled && (req.body?.confirmed!==true || ![`http://localhost:${PORT}`,`http://127.0.0.1:${PORT}`].includes(req.headers.origin))) return res.status(403).json({error:'Live publishing requires same-origin confirmation.'});
    const outcome = config.enabled ? await liveOnce(req.params.id, (post,checkpoint)=>publishLivePost(post,{config,uploadDir,onProgress:checkpoint}), validateLivePost) : await simulateOnce(req.params.id, publishToSelectedPlatforms);
    res.status(outcome.code).json(outcome.post || {error: outcome.error});
  } catch (err) {
    next(err);
  }
});

app.post('/api/posts/:id/refresh-status', async (req,res,next)=>{
  try {
    if(![`http://localhost:${PORT}`,`http://127.0.0.1:${PORT}`].includes(req.headers.origin))return res.status(403).json({error:'Same-origin request required.'});
    if(!liveConfig().enabled)return res.status(409).json({error:'Live connection is disabled.'});
    const outcome=await refreshAcceptedMedia(req.params.id, result=>checkFacebookMedia(result));
    res.status(outcome.code).json(outcome.post||{error:outcome.error});
  }catch(err){next(err);}
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : err.status || 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'File exceeds 10 GiB local limit.' : err.message || 'Something went wrong' });
});

const server = app.listen(PORT, '127.0.0.1', () => {
  console.log(`Victor's View Publisher running at http://localhost:${PORT}`);
});

server.requestTimeout = 0; // Large local uploads; bound to loopback only.
server.timeout = 0;
