// Video editing with FFmpeg (trim, reel / square / landscape, speed, mute, music, text, logo, fade, compress).
// Text overlays are drawn by the Python service (correct Hindi shaping) and laid over the video;
// if that service is down, FFmpeg's own drawtext is used.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config.js';
import { callAI } from '../ml/ai-client.js';

const FONT = path.join(config.root, 'server', 'assets', 'fonts', 'FreeSansBold.ttf');
const run = (cmd, args, timeout = 600e3) => new Promise((resolve, reject) => {
  const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('Video processing took too long')); }, timeout);
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
  p.on('error', (e) => { clearTimeout(t); reject(new Error(e.code === 'ENOENT' ? 'FFmpeg is not installed on the server' : e.message)); });
  p.on('close', (c) => { clearTimeout(t); c === 0 ? resolve(out) : reject(new Error('FFmpeg: ' + err.split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300))); });
});

export async function probe(file) {
  const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', file], 60e3);
  const j = JSON.parse(out);
  const v = (j.streams || []).find((s) => s.codec_type === 'video') || {};
  return { duration: Number(j.format?.duration || 0), width: v.width || 0, height: v.height || 0, hasAudio: (j.streams || []).some((s) => s.codec_type === 'audio') };
}
export const ffmpegAvailable = async () => { try { await run('ffmpeg', ['-version'], 10e3); return true; } catch { return false; } };

const ASPECTS = { '9:16': [1080, 1920], '1:1': [1080, 1080], '16:9': [1920, 1080], '4:5': [1080, 1350] };

// ops: [{op:'trim', start, end} | {op:'aspect', ratio} | {op:'speed', factor} | {op:'mute'} | {op:'music', audio} |
//       {op:'text', text, position} | {op:'logo', position} | {op:'fade'} | {op:'compress'}]
export async function editVideo(input, ops, output, { logo = null, audioFile = null, brand = '#a3f060' } = {}) {
  const info = await probe(input);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-vid-'));
  try {
    const args = ['-y', '-loglevel', 'error'];
    const trim = ops.find((o) => o.op === 'trim');
    let start = 0, dur = info.duration;
    if (trim) {
      start = Math.max(0, Number(trim.start) || 0);
      const end = trim.end !== undefined && trim.end !== null ? Math.min(info.duration, Number(trim.end)) : info.duration;
      dur = Math.max(0.5, end - start);
      args.push('-ss', String(start), '-t', String(dur));
    }
    args.push('-i', input);
    const inputs = [];
    const speed = Number(ops.find((o) => o.op === 'speed')?.factor || 1);
    const finalDur = dur / speed;
    let size = [info.width, info.height];
    const v = [];
    const asp = ops.find((o) => o.op === 'aspect');
    if (asp && ASPECTS[asp.ratio]) {
      const [W, H] = ASPECTS[asp.ratio], R = W / H;
      v.push(`crop='if(gt(a,${R}),ih*${R},iw)':'if(gt(a,${R}),ih,iw/${R})'`, `scale=${W}:${H}`, 'setsar=1');
      size = [W, H];
    }
    if (ops.some((o) => o.op === 'compress')) { const h = Math.min(720, size[1]); v.push(`scale=-2:${h}`); size = [Math.round(size[0] * h / size[1] / 2) * 2, h]; }
    if (speed !== 1) v.push(`setpts=PTS/${speed}`);
    if (ops.some((o) => o.op === 'fade')) v.push('fade=t=in:st=0:d=0.8', `fade=t=out:st=${Math.max(0, finalDur - 0.8).toFixed(2)}:d=0.8`);
    let chain = `[0:v]${v.length ? v.join(',') : 'null'}[v0]`, last = 'v0', idx = 1;
    // text overlays: transparent PNG drawn by the AI service (proper Hindi shaping), else drawtext
    for (const t of ops.filter((o) => o.op === 'text')) {
      const canvas = await callAI('/v1/studio/image/edit', { image: blankPng(size[0], size[1]), ops: [{ op: 'text', text: t.text, position: t.position || 'bottom' }] }, 30000);
      if (canvas?.image) {
        const f = path.join(tmp, `t${idx}.png`); fs.writeFileSync(f, Buffer.from(canvas.image, 'base64'));
        inputs.push('-i', f); chain += `;[${last}][${idx}:v]overlay=0:0[v${idx}]`; last = `v${idx}`; idx++;
      } else {
        const tf = path.join(tmp, `t${idx}.txt`); fs.writeFileSync(tf, t.text);
        const y = t.position === 'top' ? 'h/12' : t.position === 'center' ? '(h-th)/2' : 'h-th-h/10';
        chain += `;[${last}]drawtext=fontfile='${FONT}':textfile='${tf}':fontcolor=white:fontsize=h/20:box=1:boxcolor=black@0.55:boxborderw=24:x=(w-text_w)/2:y=${y}[d${idx}]`; last = `d${idx}`; idx++;
      }
    }
    const lg = ops.find((o) => o.op === 'logo');
    if (lg && logo) {
      inputs.push('-i', logo);
      const pos = lg.position || 'top-right', m = Math.round(size[0] * 0.04);
      const x = pos.includes('left') ? m : `W-w-${m}`, y = pos.includes('bottom') ? `H-h-${m}` : m;
      chain += `;[${idx}:v]scale=${Math.round(size[0] * 0.18)}:-1[lg];[${last}][lg]overlay=${x}:${y}[v${idx}]`; last = `v${idx}`; idx++;
    }
    const music = ops.find((o) => o.op === 'music') && audioFile;
    const mute = ops.some((o) => o.op === 'mute');
    if (music) inputs.push('-i', audioFile);
    args.push(...inputs, '-filter_complex', chain, '-map', `[${last}]`);
    if (music) args.push('-map', `${idx}:a`, '-shortest');
    else if (!mute && info.hasAudio) {
      args.push('-map', '0:a?');
      if (speed !== 1) args.push('-af', speed > 2 ? 'atempo=2,atempo=' + (speed / 2) : speed < 0.5 ? 'atempo=0.5,atempo=' + (speed / 0.5) : `atempo=${speed}`);
    }
    if (mute && !music) args.push('-an');
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', ops.some((o) => o.op === 'compress') ? '30' : '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', output);
    await run('ffmpeg', args);
    return { ...(await probe(output)), brand };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// a fully transparent PNG of the given size (for text overlays), built without image libraries
function blankPng(w, h) {
  const zlib = globalThisZlib();
  const raw = Buffer.alloc((w * 4 + 1) * h); // filter byte 0 + RGBA zeros
  const crc = (buf) => { let c, crcv = 0xffffffff; for (const b of buf) { c = (crcv ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcv = (crcv >>> 8) ^ c; } return (crcv ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}
import zlibMod from 'node:zlib';
const globalThisZlib = () => zlibMod;

// poster / thumbnail frame from a video (first second)
export async function videoThumb(input, output) {
  await run('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '1', '-i', input, '-frames:v', '1', '-vf', 'scale=640:-2', output], 60e3);
}
