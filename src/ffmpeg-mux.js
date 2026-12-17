'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

function resolveFfmpegPath() {
  let candidate = '';
  try {
    candidate = require('ffmpeg-static') || '';
  } catch {
    candidate = '';
  }
  if (candidate && candidate.includes('app.asar') && !candidate.includes('app.asar.unpacked')) {
    const unpacked = candidate.replace('app.asar', 'app.asar.unpacked');
    if (fs.existsSync(unpacked)) return unpacked;
  }
  if (candidate && fs.existsSync(candidate)) return candidate;
  return 'ffmpeg';
}

/**
 * Arrotonda le coordinate di ritaglio a valori pari >= 2 (richiesto da libx264 yuv420p).
 */
function sanitizeCropRect(crop, sourceW, sourceH) {
  if (!crop || !crop.w || !crop.h) return null;
  const maxW = Math.max(2, Math.floor(Number(sourceW) || 0));
  const maxH = Math.max(2, Math.floor(Number(sourceH) || 0));

  let x = Math.max(0, Math.round(Number(crop.x) || 0));
  let y = Math.max(0, Math.round(Number(crop.y) || 0));
  let w = Math.max(2, Math.round(Number(crop.w) || 0));
  let h = Math.max(2, Math.round(Number(crop.h) || 0));

  if (maxW > 0) {
    if (x >= maxW - 2) x = Math.max(0, maxW - 2);
    if (x + w > maxW) w = maxW - x;
  }
  if (maxH > 0) {
    if (y >= maxH - 2) y = Math.max(0, maxH - 2);
    if (y + h > maxH) h = maxH - y;
  }

  // libx264 yuv420p richiede larghezza e altezza pari
  w = Math.max(2, w - (w % 2));
  h = Math.max(2, h - (h % 2));
  return { x, y, w, h };
}

function buildMp4Args({ inputPath, outputPath, crop, sourceW, sourceH, fps = 30, preset = 'whatsapp', hasAudio = true }) {
  const args = ['-y', '-i', inputPath];
  const rect = sanitizeCropRect(crop, sourceW, sourceH);
  const filters = [];
  if (rect) {
    filters.push(`crop=${rect.w}:${rect.h}:${rect.x}:${rect.y}`);
  } else {
    filters.push('scale=trunc(iw/2)*2:trunc(ih/2)*2');
  }
  if (filters.length) {
    args.push('-vf', filters.join(','));
  }

  const crf = preset === 'high' ? '19' : '24';
  const speed = preset === 'high' ? 'fast' : 'veryfast';
  args.push(
    '-r', String(Number(fps) === 60 ? 60 : 30),
    '-c:v', 'libx264',
    '-preset', speed,
    '-crf', crf,
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    '-map_metadata', '-1'
  );

  if (hasAudio) {
    args.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2');
  } else {
    args.push('-an');
  }

  args.push(outputPath);
  return args;
}

function buildGifArgs({ inputPath, outputPath, crop, sourceW, sourceH, maxWidth = 960, fps = 15 }) {
  const rect = sanitizeCropRect(crop, sourceW, sourceH);
  const chain = [];
  if (rect) {
    chain.push(`crop=${rect.w}:${rect.h}:${rect.x}:${rect.y}`);
  }
  chain.push(`fps=${fps}`);
  chain.push(`scale='min(${maxWidth},iw)':-1:flags=lanczos`);
  const base = chain.join(',');
  const filterComplex = `${base},split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3`;

  return [
    '-y',
    '-i', inputPath,
    '-filter_complex', filterComplex,
    '-loop', '0',
    outputPath,
  ];
}

function runFfmpeg(args, onProgress) {
  return new Promise((resolve, reject) => {
    const bin = resolveFfmpegPath();
    const proc = spawn(bin, args, { windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', (chunk) => {
      const txt = chunk.toString('utf8');
      stderr += txt;
      if (typeof onProgress === 'function') {
        const m = txt.match(/time=(\d+):(\d+):(\d+\.\d+)/);
        if (m) {
          const sec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
          onProgress(sec);
        }
      }
    });
    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (code === 0) resolve({ ok: true });
      else reject(new Error(`ffmpeg uscito con codice ${code}: ${stderr.slice(-500)}`));
    });
  });
}

function copyFileToWindowsClipboard(filePath) {
  return new Promise((resolve) => {
    const escaped = String(filePath).replace(/'/g, "''");
    const proc = spawn(
      'powershell.exe',
      ['-NoProfile', '-STA', '-Command', `Set-Clipboard -LiteralPath '${escaped}'`],
      { windowsHide: true }
    );
    proc.on('close', (code) => resolve(code === 0));
    proc.on('error', () => resolve(false));
  });
}

module.exports = {
  resolveFfmpegPath,
  sanitizeCropRect,
  buildMp4Args,
  buildGifArgs,
  runFfmpeg,
  copyFileToWindowsClipboard,
};
