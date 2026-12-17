'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DEFAULT_SAVE_DIR = path.join(os.homedir(), 'Pictures', 'VeroCapture');

const DEFAULT_CONFIG = Object.freeze({
  saveDir: DEFAULT_SAVE_DIR,
  imageFormat: 'png', // 'png' | 'jpg' | 'webp'
  videoFps: 30, // 30 | 60
  videoPreset: 'whatsapp', // 'whatsapp' | 'high'
  recordMic: false,
  recordSystemAudio: true,
  copyAfterCapture: true,
  autoStart: false,
  shortcuts: {
    screenshotArea: 'Alt+Shift+S',
    videoArea: 'Alt+Shift+R',
    videoFullscreen: 'Alt+Shift+F',
    openLastEditor: 'Alt+Shift+E',
  },
  recent: [],
});

const ALLOWED_IMAGE_FORMATS = new Set(['png', 'jpg', 'webp']);
const ALLOWED_VIDEO_PRESETS = new Set(['whatsapp', 'high']);

function sanitizeShortcut(raw, fallback) {
  const s = String(raw || '').trim();
  if (!s || s.length > 40) return fallback;
  return s;
}

function normalizeConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const sc = src.shortcuts && typeof src.shortcuts === 'object' ? src.shortcuts : {};
  const saveDir = typeof src.saveDir === 'string' && src.saveDir.trim()
    ? path.resolve(src.saveDir.trim())
    : DEFAULT_SAVE_DIR;

  const imageFormat = ALLOWED_IMAGE_FORMATS.has(src.imageFormat) ? src.imageFormat : 'png';
  const videoFps = Number(src.videoFps) === 60 ? 60 : 30;
  const videoPreset = ALLOWED_VIDEO_PRESETS.has(src.videoPreset) ? src.videoPreset : 'whatsapp';

  const recent = Array.isArray(src.recent)
    ? src.recent
        .filter((r) => r && typeof r.filePath === 'string' && r.filePath.trim())
        .slice(0, 30)
        .map((r) => ({
          id: String(r.id || ''),
          type: r.type === 'video' || r.type === 'gif' ? r.type : 'image',
          filePath: String(r.filePath),
          filename: String(r.filename || path.basename(r.filePath)),
          width: Number(r.width) || 0,
          height: Number(r.height) || 0,
          durationSec: Number(r.durationSec) || 0,
          sizeBytes: Number(r.sizeBytes) || 0,
          createdAt: String(r.createdAt || new Date().toISOString()),
        }))
    : [];

  return {
    saveDir,
    imageFormat,
    videoFps,
    videoPreset,
    recordMic: Boolean(src.recordMic),
    recordSystemAudio: src.recordSystemAudio === undefined ? true : Boolean(src.recordSystemAudio),
    copyAfterCapture: src.copyAfterCapture === undefined ? true : Boolean(src.copyAfterCapture),
    autoStart: Boolean(src.autoStart),
    shortcuts: {
      screenshotArea: sanitizeShortcut(sc.screenshotArea, DEFAULT_CONFIG.shortcuts.screenshotArea),
      videoArea: sanitizeShortcut(sc.videoArea, DEFAULT_CONFIG.shortcuts.videoArea),
      videoFullscreen: sanitizeShortcut(sc.videoFullscreen, DEFAULT_CONFIG.shortcuts.videoFullscreen),
      openLastEditor: sanitizeShortcut(sc.openLastEditor, DEFAULT_CONFIG.shortcuts.openLastEditor),
    },
    recent,
  };
}

function loadConfig(configPath) {
  try {
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      return normalizeConfig(parsed);
    }
  } catch {
    // fallback ai predefiniti
  }
  return normalizeConfig({});
}

function saveConfig(configPath, cfg) {
  const normalized = normalizeConfig(cfg);
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(normalized, null, 2), 'utf8');
  return normalized;
}

function buildCaptureFilename(prefix, ext, now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  const cleanExt = String(ext || 'png').replace(/^\./, '').toLowerCase();
  return `${prefix}_${stamp}.${cleanExt}`;
}

module.exports = {
  DEFAULT_CONFIG,
  DEFAULT_SAVE_DIR,
  normalizeConfig,
  loadConfig,
  saveConfig,
  buildCaptureFilename,
};
