import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
const run = promisify(execFile);
export const OPTIMIZATION_PROFILE = 'h264-1920-v2';
function executable(name) {
  const override=process.env[name.toUpperCase()+'_PATH'];
  if(override)return override;
  const homebrew='/opt/homebrew/bin/'+name;
  return process.platform==='darwin' && existsSync(homebrew) ? homebrew : name;
}
export async function analyzeMedia(input, {signal}={}) {
  const { stdout } = await run(executable('ffprobe'), ['-v','error','-show_streams','-show_format','-of','json',input], {maxBuffer: 4*1024*1024, timeout: 60000,signal});
  const data = JSON.parse(stdout);
  const video = data.streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!video) throw new Error('No readable video or image stream found.');
  const rotation = Math.abs(Number(video.side_data_list?.find(s => s.rotation !== undefined)?.rotation || video.tags?.rotate || 0)) % 180;
  const [width,height] = rotation === 90 ? [video.height,video.width] : [video.width,video.height];
  return {width,height,codec:video.codec_name,duration:Number(data.format.duration)||null,aspectRatio:width && height ? Number((width/height).toFixed(3)):null};
}
export function parseProgress(line, state) {
  const i=line.indexOf('='); if(i<0)return false;
  const key=line.slice(0,i), val=line.slice(i+1).trim();
  if(key==='out_time_us' && Number.isFinite(Number(val)))state.seconds=Math.max(0,Number(val)/1e6);
  if(key==='total_size' && /^\d+$/.test(val))state.outputBytes=Number(val);
  if(key==='speed' && Number.isFinite(parseFloat(val)))state.speed=Math.max(0,parseFloat(val));
  return key==='progress';
}
function encode(input,output,encoder,{signal,duration,onProgress}) {
  signal?.throwIfAborted();
  const args=['-nostdin','-v','error','-n','-i',input,'-map','0:v:0','-map','0:a:0?','-vf',"scale=w='min(1920,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",'-c:v',encoder];
  args.push(...(encoder==='h264_videotoolbox'?['-b:v','5M','-maxrate','8M','-bufsize','10M']:['-preset','fast','-crf','23']));
  args.push('-pix_fmt','yuv420p','-c:a','aac','-b:a','128k','-movflags','+faststart','-progress','pipe:1','-nostats',output);
  return new Promise((resolve,reject)=>{
    const child=spawn(executable('ffmpeg'),args,{stdio:['ignore','pipe','pipe']});
    let stderr='', pending='', timedOut=false, spawnError, killTimer;
    const state={seconds:0,outputBytes:0,speed:0};
    const stop=()=>{child.kill('SIGTERM');killTimer??=setTimeout(()=>child.kill('SIGKILL'),5000);};
    const timer=setTimeout(()=>{timedOut=true;stop();},4*60*60*1000);
    const abort=()=>stop(); signal?.addEventListener('abort',abort,{once:true}); if(signal?.aborted)stop();
    child.stdout.setEncoding('utf8'); child.stdout.on('data',chunk=>{
      pending+=chunk;const lines=pending.split(/\r?\n/);pending=lines.pop();
      for(const line of lines)if(parseProgress(line,state))onProgress?.({encoder,percent:duration>0?Math.min(99,Math.floor(state.seconds/duration*100)):null,outputBytes:state.outputBytes,etaSeconds:duration>0&&state.speed>0?Math.max(0,Math.round((duration-state.seconds)/state.speed)):null});
    });
    child.stderr.setEncoding('utf8');child.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-8192);});
    child.on('error',e=>{spawnError=e;});
    child.on('close',code=>{clearTimeout(timer);clearTimeout(killTimer);signal?.removeEventListener('abort',abort);
      if(signal?.aborted)reject(signal.reason);else if(timedOut)reject(Error('Video compression timed out.'));else if(spawnError)reject(spawnError);else if(code!==0)reject(Error('FFmpeg compression failed: '+stderr.trim().slice(-500)));else resolve();
    });
  });
}
export async function optimizeVideo(input, output, {signal,duration,onProgress,preferHardware=process.platform==='darwin' && process.env.MEDIA_ENCODER!=='cpu'}={}) {
  const encoders=preferHardware?['h264_videotoolbox','libx264']:['libx264'];
  for(const encoder of encoders) {
    signal?.throwIfAborted();
    onProgress?.({encoder,percent:0,outputBytes:0,etaSeconds:null});
    try {
      await encode(input,output,encoder,{signal,duration,onProgress});
      const metadata=await analyzeMedia(output,{signal});
      return {size:(await fs.stat(output)).size,metadata,encoder,profile:OPTIMIZATION_PROFILE};
    } catch(err) {
      await fs.rm(output,{force:true});
      if(signal?.aborted || encoder==='libx264' || err.code==='ENOENT')throw err;
      onProgress?.({encoder:'libx264',percent:0,outputBytes:0,etaSeconds:null,note:'Hardware encoder unavailable or failed; switching to CPU.'});
    }
  }
}
