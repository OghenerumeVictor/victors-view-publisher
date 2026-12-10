import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
const run = promisify(execFile);
export async function analyzeMedia(input) {
  const { stdout } = await run('ffprobe', ['-v','error','-show_streams','-show_format','-of','json',input], {maxBuffer: 4*1024*1024, timeout: 60000});
  const data = JSON.parse(stdout);
  const video = data.streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!video) throw new Error('No readable video or image stream found.');
  const rotation = Math.abs(Number(video.side_data_list?.find(s => s.rotation !== undefined)?.rotation || video.tags?.rotate || 0)) % 180;
  const [width,height] = rotation === 90 ? [video.height,video.width] : [video.width,video.height];
  return {width,height,codec:video.codec_name,duration:Number(data.format.duration)||null,aspectRatio:width && height ? Number((width/height).toFixed(3)):null};
}
export async function optimizeVideo(input, output) {
  try {
    await run('ffmpeg',['-nostdin','-v','error','-n','-i',input,'-map','0:v:0','-map','0:a:0?','-vf',"scale=w='min(1920,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",'-c:v','libx264','-preset','fast','-crf','23','-pix_fmt','yuv420p','-c:a','aac','-b:a','128k','-movflags','+faststart',output],{maxBuffer:4*1024*1024,timeout: 4*60*60*1000});
    return {size:(await fs.stat(output)).size,metadata:await analyzeMedia(output)};
  } catch (err) { await fs.rm(output,{force:true}); throw err; }
}
