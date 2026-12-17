import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { normalizeConfig, loadConfig, saveConfig, buildCaptureFilename } = require('../src/config.js');
const { sanitizeCropRect, buildMp4Args, buildGifArgs, resolveFfmpegPath } = require('../src/ffmpeg-mux.js');

test('config: normalizza i valori predefiniti e sanitizza i campi non validi', () => {
  const cfg = normalizeConfig({
    imageFormat: 'bmp',
    videoFps: 144,
    videoPreset: 'ultra',
    shortcuts: { screenshotArea: '' },
  });
  assert.equal(cfg.imageFormat, 'png');
  assert.equal(cfg.videoFps, 30);
  assert.equal(cfg.videoPreset, 'whatsapp');
  assert.equal(cfg.shortcuts.screenshotArea, 'Alt+Shift+S');
  assert.equal(cfg.shortcuts.videoArea, 'Alt+Shift+R');
  assert.equal(cfg.copyAfterCapture, true);
});

test('config: salva e rilegge correttamente la configurazione su disco', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-cfg-'));
  const file = path.join(dir, 'config.json');
  try {
    saveConfig(file, { videoFps: 60, imageFormat: 'jpg', shortcuts: { videoArea: 'Ctrl+Alt+R' } });
    const loaded = loadConfig(file);
    assert.equal(loaded.videoFps, 60);
    assert.equal(loaded.imageFormat, 'jpg');
    assert.equal(loaded.shortcuts.videoArea, 'Ctrl+Alt+R');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('config: genera nomi file ordinabili con data e ora', () => {
  const name = buildCaptureFilename('VeroCapture_Video', 'mp4', new Date(2026, 11, 17, 15, 42, 9));
  assert.equal(name, 'VeroCapture_Video_2026-12-17_15-42-09.mp4');
});

test('ffmpeg-mux: sanitizeCropRect arrotonda larghezza e altezza a numeri pari dentro i limiti', () => {
  const rect = sanitizeCropRect({ x: 101.4, y: 50.6, w: 777, h: 433 }, 1920, 1080);
  assert.deepEqual(rect, { x: 101, y: 51, w: 776, h: 432 });
  assert.equal(rect.w % 2, 0);
  assert.equal(rect.h % 2, 0);

  const clamped = sanitizeCropRect({ x: 1800, y: 1000, w: 500, h: 500 }, 1920, 1080);
  assert.equal(clamped.x + clamped.w <= 1920, true);
  assert.equal(clamped.y + clamped.h <= 1080, true);
  assert.equal(clamped.w % 2, 0);
  assert.equal(clamped.h % 2, 0);
});

test('ffmpeg-mux: buildMp4Args produce comando H.264 yuv420p +faststart senza metadati', () => {
  const args = buildMp4Args({
    inputPath: 'in.webm',
    outputPath: 'out.mp4',
    crop: { x: 10, y: 20, w: 641, h: 361 },
    sourceW: 1920,
    sourceH: 1080,
    fps: 60,
    preset: 'whatsapp',
    hasAudio: true,
  });
  assert.ok(args.includes('-vf'));
  assert.ok(args.includes('crop=640:360:10:20'));
  assert.ok(args.includes('libx264'));
  assert.ok(args.includes('yuv420p'));
  assert.ok(args.includes('+faststart'));
  assert.ok(args.includes('-map_metadata'));
  assert.ok(args.includes('-1'));
  assert.ok(args.includes('aac'));
});

test('ffmpeg-mux: buildGifArgs usa palette 2-pass e ritaglio esatto', () => {
  const args = buildGifArgs({
    inputPath: 'in.webm',
    outputPath: 'out.gif',
    crop: { x: 0, y: 0, w: 800, h: 450 },
    sourceW: 1920,
    sourceH: 1080,
    fps: 15,
    maxWidth: 960,
  });
  const fc = args[args.indexOf('-filter_complex') + 1];
  assert.ok(fc.includes('crop=800:450:0:0'));
  assert.ok(fc.includes('palettegen'));
  assert.ok(fc.includes('paletteuse'));
});

test('ffmpeg-mux: ffmpeg-static e risolto correttamente', () => {
  const bin = resolveFfmpegPath();
  assert.ok(typeof bin === 'string' && bin.length > 0);
});

test('asset ufficiali: presenti icona V e wordmark VEROLED SVG', () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  assert.equal(fs.existsSync(path.join(root, 'assets', 'icon.ico')), true);
  assert.equal(fs.existsSync(path.join(root, 'assets', 'icon.png')), true);
  assert.equal(fs.existsSync(path.join(root, 'assets', 'wordmark-white.svg')), true);
});
