import 'dotenv/config';
import { facebookStatus } from './src/services/facebook.js';
import {liveConfig, verifyFacebook} from './src/services/facebook-live.js';
import {checkFacebookMedia} from './src/services/facebook-status.js';
import {publishLivePost, validateLivePost} from './src/services/facebook-media.js';
import {instagramConfig, verifyInstagram, publishInstagram, validateInstagram, inspectInstagram, completeInstagram, publicVideoUrl} from './src/services/instagram-live.js';
import {publishingConfig, anyLive} from './src/services/publishing-config.js';
import {tiktokConfig, verifyTikTok, publishTikTok, validateTikTok, inspectTikTok} from './src/services/tiktok-live.js';
import {youtubeConfig, verifyYouTube, publishYouTube, validateYouTube, inspectYouTube} from './src/services/youtube-live.js';
import express from 'express';
import fs from 'node:fs/promises';
import { analyzeMedia } from './src/services/media.js';
import { prepareMaster, MASTER_PROFILE } from './src/services/master-pipeline.js';
import { routeDestinations, DEFAULT_TIKTOK_MAX } from './src/services/publish-plan.js';
import multer from 'multer';
import { MediaJobs } from './src/services/media-jobs.js';
import { hashMedia, findReusableMedia } from './src/services/media-cache.js';
import path from 'path';
import { nanoid } from 'nanoid';
import { fileURLToPath } from 'url';
import { addPost, readPosts, simulateOnce, liveOnce, liveMany, resumeMany, refreshAcceptedMedia, refreshRemoteStatus, recoverInstagram, updatePost } from './src/store.js';
import { publishSavedMaster, resumeSavedMaster, masterPublishStatus } from './src/services/publish-run.js';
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
  limits: { fileSize: MAX_BYTES, files: 1, fields: 16 },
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

app.get('/api/publish-plan', (req, res) => {
  const duration = Number(req.query.duration);
  const tiktokMaxSeconds = Number(req.query.tiktokMaxSeconds) || DEFAULT_TIKTOK_MAX;
  res.set('Cache-Control', 'no-store').json({ duration: Number.isFinite(duration) ? duration : null, destinations: routeDestinations({ duration, tiktokMaxSeconds }) });
});

app.get('/api/accounts', async (_req, res) => {
  const [account, instagram, tiktok, youtube] = await Promise.all([liveConfig().enabled ? verifyFacebook() : facebookStatus(), verifyInstagram(), verifyTikTok(), verifyYouTube()]);
  const facebook = account.mode === 'live' ? {...account,capabilities:['text','image','video','reel'],message:account.connected ? `Page identity verified: ${account.pageName}. Text, photos, videos and Reels supported by connector.` : account.message} : account;
  res.set('Cache-Control','no-store').json([facebook, instagram, tiktok, youtube]);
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
    if (req.body.tiktokPrivacyLevel && !['PUBLIC_TO_EVERYONE','MUTUAL_FOLLOW_FRIENDS','FOLLOWER_OF_CREATOR','SELF_ONLY'].includes(req.body.tiktokPrivacyLevel)) throw new Error('Invalid TikTok privacy level.');
    const videoUrl = publicVideoUrl(req.body.instagramVideoUrl);
    if (videoUrl?.error) throw new Error(videoUrl.error);
    const post = {
      facebookVideoKind: req.body.facebookVideoKind || 'video',
      instagramShareToFeed: req.body.instagramShareToFeed !== 'false',
      instagramVideoUrl: videoUrl?.href || null,
      tiktokPrivacyLevel: req.body.tiktokPrivacyLevel || null,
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
      if (req.file.mimetype.startsWith('video/')) {
        if (!post.media.metadata) throw new Error('FFprobe is required to prepare the master video. Check FFPROBE_PATH or server PATH.');
        if (post.media.metadata.duration < 3) throw new Error('Videos need to be at least 3 seconds.');
        const reuseMaster = reuse.optimized?.profile === MASTER_PROFILE ? reuse.optimized : null;
        if (reuseMaster) {
          post.media.master = { ...reuseMaster, reused: true };
          post.media.optimized = post.media.master;
          progress({ stage: 'mastering', percent: 100, outputBytes: reuseMaster.size, note: 'Reusing existing master video.' });
        } else {
          const free = await fs.statfs(uploadDir);
          if (free.bavail * free.bsize < req.file.size + 256 * 1024 ** 2) throw new Error('Not enough free disk space to prepare the master video.');
          const name = `${nanoid()}-master.mp4`;
          optimizedPath = path.join(uploadDir, name);
          progress({ stage: 'mastering', percent: 0, note: '' });
          const output = await prepareMaster(input, optimizedPath, { signal, onProgress: progress });
          post.media.master = { size: output.size, metadata: output.metadata, encoder: output.encoder, profile: output.profile, filename: name, url: `/uploads/${name}`, mimetype: 'video/mp4' };
          post.media.optimized = post.media.master;
        }
        post.publishPlan = routeDestinations({ duration: post.media.master.metadata.duration, tiktokMaxSeconds: Number(req.body.tiktokMaxSeconds) || undefined });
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
    const igConfig=instagramConfig();
    const ttConfig=tiktokConfig();
    const ytConfig=youtubeConfig();
    const enabled=anyLive(publishingConfig());
    const mode=req.body?.mode;
    if(enabled && mode!=='live') return res.status(409).json({error:'Live mode requires explicit confirmation. Refresh the dashboard.'});
    if(!enabled && mode==='live') return res.status(409).json({error:'Live publishing is disabled.'});
    if(enabled && (req.body?.confirmed!==true || ![`http://localhost:${PORT}`,`http://127.0.0.1:${PORT}`].includes(req.headers.origin))) return res.status(403).json({error:'Live publishing requires same-origin confirmation.'});
    const existing=(await readPosts()).find(p=>p.id===req.params.id);
    if(existing?.publishPlan?.length && existing.platforms?.length>1){
      const outcome=await liveMany(req.params.id, (post,checkpoint,save)=>publishSavedMaster(post,{
        configs:{instagram:igConfig.enabled,facebook:config.enabled,tiktok:ttConfig.enabled,youtube:ytConfig.enabled},
        onResult:save,
        instagram:async single=>{
          const result=await publishInstagram(single,{config:igConfig,uploadDir,onProgress:checkpoint});
          if(result.status==='published'&&result.mediaId){
            const checked=await inspectInstagram(result,{config:igConfig});
            if(checked.verified)return {...result,verified:true,...(checked.permalink?{permalink:checked.permalink}:{})};
          }
          return result;
        },
        facebook:single=>publishLivePost(single,{config,uploadDir,onProgress:checkpoint}),
        tiktok:single=>publishTikTok(single,{config:ttConfig,uploadDir,onProgress:checkpoint}),
        youtube:single=>publishYouTube(single,{config:ytConfig,uploadDir,onProgress:checkpoint}),
      }), masterPublishStatus);
      return res.status(outcome.code).json(outcome.post||{error:outcome.error});
    }
    const validate=post=>{
      if(post.platforms?.length!==1)return 'Select one live platform per post.';
      if(post.platforms[0]==='facebook')return config.enabled?validateLivePost(post):'Facebook live publishing is disabled.';
      if(post.platforms[0]==='instagram')return igConfig.enabled?validateInstagram(post):'Instagram live publishing is disabled.';
      if(post.platforms[0]==='tiktok')return ttConfig.enabled?validateTikTok(post):'TikTok live publishing is disabled.';
      if(post.platforms[0]==='youtube')return ytConfig.enabled?validateYouTube(post):'YouTube live publishing is disabled.';
      return 'Live publishing is not implemented for this platform.';
    };
    const publish=async(post,checkpoint)=>{
      if(post.platforms[0]==='instagram'){
        const result=await publishInstagram(post,{config:igConfig,uploadDir,onProgress:checkpoint});
        if(result.status==='published'&&result.mediaId){
          const checked=await inspectInstagram(result,{config:igConfig});
          if(checked.verified)return {...result,verified:true,...(checked.permalink?{permalink:checked.permalink}:{})};
        }
        return result;
      }
      if(post.platforms[0]==='tiktok')return publishTikTok(post,{config:ttConfig,uploadDir,onProgress:checkpoint});
      if(post.platforms[0]==='youtube')return publishYouTube(post,{config:ytConfig,uploadDir,onProgress:checkpoint});
      return publishLivePost(post,{config,uploadDir,onProgress:checkpoint});
    };
    const outcome = enabled ? await liveOnce(req.params.id,publish,validate) : await simulateOnce(req.params.id, publishToSelectedPlatforms);
    if (outcome.post?.instagramVideoUrl) {
      const host = publicVideoUrl(outcome.post.instagramVideoUrl)?.host;
      outcome.post = await updatePost(outcome.post.id, { instagramVideoUrl: null, instagramVideoHost: host || null }) || outcome.post;
    }
    res.status(outcome.code).json(outcome.post || {error: outcome.error});
  } catch (err) {
    next(err);
  }
});

app.post('/api/posts/:id/resume-publish', async (req, res, next) => {
  try {
    const config=liveConfig();
    const igConfig=instagramConfig();
    const ttConfig=tiktokConfig();
    const ytConfig=youtubeConfig();
    if(!anyLive(publishingConfig())) return res.status(409).json({error:'Live publishing is disabled.'});
    if(req.body?.mode!=='live' || req.body?.confirmed!==true || ![`http://localhost:${PORT}`,`http://127.0.0.1:${PORT}`].includes(req.headers.origin)) return res.status(403).json({error:'Live publishing requires same-origin confirmation.'});
    const outcome=await resumeMany(req.params.id, (post,checkpoint,save)=>resumeSavedMaster(post,{
      configs:{instagram:igConfig.enabled,facebook:config.enabled,tiktok:ttConfig.enabled,youtube:ytConfig.enabled},
      onResult:save,
      instagram:async()=>({platform:'instagram',status:'skipped',message:'Instagram was already attempted. No second Instagram upload was sent.'}),
      facebook:single=>publishLivePost(single,{config,uploadDir,onProgress:checkpoint}),
      tiktok:single=>publishTikTok(single,{config:ttConfig,uploadDir,onProgress:checkpoint}),
      youtube:single=>publishYouTube(single,{config:ytConfig,uploadDir,onProgress:checkpoint}),
    }), masterPublishStatus);
    res.status(outcome.code).json(outcome.post||{error:outcome.error});
  } catch (err) {
    next(err);
  }
});

app.post('/api/posts/:id/refresh-status', async (req,res,next)=>{
  try {
    if(![`http://localhost:${PORT}`,`http://127.0.0.1:${PORT}`].includes(req.headers.origin))return res.status(403).json({error:'Same-origin request required.'});
    const posts=await readPosts();
    const post=posts.find(p=>p.id===req.params.id);
    if(!post)return res.status(404).json({error:'Post not found'});
    const platform=post.platforms?.[0];
    if(platform==='facebook'){
      if(!liveConfig().enabled)return res.status(409).json({error:'Live connection is disabled.'});
      const outcome=await refreshAcceptedMedia(req.params.id, result=>checkFacebookMedia(result));
      return res.status(outcome.code).json(outcome.post||{error:outcome.error});
    }
    if(platform==='tiktok'){
      if(!tiktokConfig().enabled)return res.status(409).json({error:'TikTok live connection is disabled.'});
      const outcome=await refreshRemoteStatus(req.params.id, result=>inspectTikTok({publishId:result.publishId||post.uploadProgress?.publishId||post.uploadProgress?.uploadSessionId}));
      return res.status(outcome.code).json(outcome.post||{error:outcome.error});
    }
    if(platform==='youtube'){
      if(!youtubeConfig().enabled)return res.status(409).json({error:'YouTube live connection is disabled.'});
      const outcome=await refreshRemoteStatus(req.params.id, result=>inspectYouTube(result));
      return res.status(outcome.code).json(outcome.post||{error:outcome.error});
    }
    return res.status(409).json({error:'Status refresh is not available for this platform.'});
  }catch(err){next(err);}
});

app.post('/api/posts/:id/instagram-recovery', async (req,res,next)=>{
  try {
    if(![`http://localhost:${PORT}`,`http://127.0.0.1:${PORT}`].includes(req.headers.origin))return res.status(403).json({error:'Same-origin request required.'});
    const config=instagramConfig();
    if(!config.enabled)return res.status(409).json({error:'Instagram live connection is disabled.'});
    const complete=req.body?.action==='complete';
    if(req.body?.action!=='check'&&!complete)return res.status(400).json({error:'Invalid recovery action.'});
    if(complete&&req.body?.confirmed!==true)return res.status(403).json({error:'Explicit publication confirmation required.'});
    const outcome=await recoverInstagram(req.params.id,{accountId:config.igUserId,complete,check:r=>inspectInstagram(r,{config}),publish:r=>completeInstagram(r,{config})});
    res.set('Cache-Control','no-store').status(outcome.code).json(outcome.post||{error:outcome.error});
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
