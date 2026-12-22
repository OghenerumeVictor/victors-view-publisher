import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { inspectVideo, prepareMaster, masterProblem, targetVideoBitrate, MASTER_PROFILE } from '../src/services/master-pipeline.js';

let hasFFmpeg = true;
try {
  execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  execFileSync('ffprobe', ['-version'], { stdio: 'ignore' });
} catch {
  hasFFmpeg = false;
}

test('target bitrate keeps long masters under the Instagram size budget', () => {
  const tenMinutes = targetVideoBitrate(600);
  assert.ok(tenMinutes < 4_000_000);
  assert.ok(targetVideoBitrate(30) <= 8_000_000);
});

test('master problem rejects a landscape file', () => {
  assert.match(masterProblem({ codec: 'h264', width: 1920, height: 1080, duration: 12, fps: 30, audioCodec: 'aac', sampleRate: 48000 }, 1000), /1080/);
});

test('prepareMaster turns a landscape clip into a 1080x1920 H.264 master', { skip: !hasFFmpeg }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vvp-master-'));
  try {
    const input = path.join(root, 'input.mp4');
    const output = path.join(root, 'master.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000', '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', input]);
    const source = await inspectVideo(input);
    assert.equal(source.width, 640);
    const updates = [];
    const result = await prepareMaster(input, output, { preferHardware: false, onProgress: (p) => updates.push(p) });
    assert.equal(result.profile, MASTER_PROFILE);
    assert.equal(result.metadata.codec, 'h264');
    assert.equal(result.metadata.width, 1080);
    assert.equal(result.metadata.height, 1920);
    assert.equal(result.metadata.audioCodec, 'aac');
    assert.ok(result.metadata.duration >= 3);
    assert.ok(result.size > 0 && result.size <= 300_000_000);
    assert.equal(masterProblem(result.metadata, result.size), null);
    assert.ok(updates.length > 1);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('prepareMaster rejects clips under 3 seconds', { skip: !hasFFmpeg }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vvp-short-'));
  try {
    const input = path.join(root, 'short.mp4');
    const output = path.join(root, 'master.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=1080x1920:rate=30:color=blue', '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', input]);
    await assert.rejects(prepareMaster(input, output, { preferHardware: false }), /3 seconds/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
