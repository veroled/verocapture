'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  globalShortcut,
  desktopCapturer,
  screen,
  clipboard,
  nativeImage,
  ipcMain,
  shell,
  dialog,
} = require('electron');

const { loadConfig, saveConfig, buildCaptureFilename } = require('./config');
const { buildMp4Args, buildGifArgs, runFfmpeg, copyFileToWindowsClipboard } = require('./ffmpeg-mux');

const PKG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
const APP_VERSION = PKG.version || '1.0.0';

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let configPath = '';
let config = null;
let tray = null;
let overlayWin = null;
let toastWin = null;
let editorWin = null;
let recorderWin = null;
let settingsWin = null;
let shortcutStatus = {};

// Stato temporaneo della sessione di registrazione in corso
let activeRecording = null;

function ensureSaveDir() {
  fs.mkdirSync(config.saveDir, { recursive: true });
  return config.saveDir;
}

function addRecentItem(item) {
  const list = Array.isArray(config.recent) ? [...config.recent] : [];
  list.unshift({
    id: crypto.randomUUID(),
    ...item,
    createdAt: new Date().toISOString(),
  });
  config.recent = list.slice(0, 30);
  config = saveConfig(configPath, config);
  broadcastState();
}

function broadcastState() {
  const payload = getPublicState();
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.webContents.send('app:state-changed', payload);
  }
}

function getPublicState() {
  return {
    version: APP_VERSION,
    config,
    shortcutStatus,
    isRecording: Boolean(activeRecording),
  };
}

function applyAutoStart(enabled) {
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      args: ['--minimized'],
    });
  } catch {
    // non bloccante in ambiente dev
  }
}

function registerShortcuts() {
  globalShortcut.unregisterAll();
  shortcutStatus = {};
  const map = [
    ['screenshotArea', () => startOverlay('screenshot')],
    ['videoArea', () => startOverlay('video')],
    ['videoFullscreen', () => startFullscreenVideo()],
    ['openLastEditor', () => openLastImageInEditor()],
  ];
  for (const [key, handler] of map) {
    const accel = config.shortcuts[key];
    if (!accel) {
      shortcutStatus[key] = { accel: '', ok: false };
      continue;
    }
    try {
      const ok = globalShortcut.register(accel, handler);
      shortcutStatus[key] = { accel, ok };
    } catch {
      shortcutStatus[key] = { accel, ok: false };
    }
  }
  rebuildTrayMenu();
  broadcastState();
}

async function captureDisplayForCursor() {
  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  const scale = display.scaleFactor || 1;
  const physW = Math.round(display.bounds.width * scale);
  const physH = Math.round(display.bounds.height * scale);

  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: physW, height: physH },
  });

  // Trova la sorgente che corrisponde al display_id del monitor attivo
  const displayIdStr = String(display.id);
  let source = sources.find((s) => String(s.display_id || '') === displayIdStr);
  if (!source) {
    const allDisplays = screen.getAllDisplays();
    const idx = allDisplays.findIndex((d) => d.id === display.id);
    source = sources[idx >= 0 && idx < sources.length ? idx : 0];
  }
  return { display, scale, physW, physH, source };
}

async function startOverlay(mode) {
  if (activeRecording) {
    if (recorderWin && !recorderWin.isDestroyed()) recorderWin.focus();
    return;
  }
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.close();
    overlayWin = null;
  }
  if (toastWin && !toastWin.isDestroyed()) {
    toastWin.close();
    toastWin = null;
  }

  let cap;
  try {
    cap = await captureDisplayForCursor();
  } catch (err) {
    dialog.showErrorBox('VeroCapture', `Impossibile catturare lo schermo: ${err.message}`);
    return;
  }
  if (!cap.source) return;

  const { display, scale, physW, physH, source } = cap;
  const dataUrl = mode === 'screenshot' ? source.thumbnail.toDataURL() : '';

  overlayWin = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    frame: false,
    transparent: mode === 'video',
    backgroundColor: mode === 'screenshot' ? '#000000' : '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.setBounds(display.bounds);

  overlayWin.on('closed', () => {
    overlayWin = null;
  });

  await overlayWin.loadFile(path.join(__dirname, 'overlay.html'));
  overlayWin.webContents.send('overlay:init', {
    mode,
    sourceId: source.id,
    displayBounds: display.bounds,
    scaleFactor: scale,
    physW,
    physH,
    screenshotDataUrl: dataUrl,
  });
  overlayWin.focus();
}

async function startFullscreenVideo() {
  if (activeRecording) {
    if (recorderWin && !recorderWin.isDestroyed()) recorderWin.focus();
    return;
  }
  const cap = await captureDisplayForCursor();
  if (!cap.source) return;
  await launchRecorder({
    sourceId: cap.source.id,
    displayBounds: cap.display.bounds,
    scaleFactor: cap.scale,
    physW: cap.physW,
    physH: cap.physH,
    crop: null,
  });
}

function encodeNativeImage(img, fmt) {
  if (fmt === 'jpg') return img.toJPEG(92);
  // Electron nativeImage esporta PNG nativamente (WebP convertito via canvas nell'editor se scelto)
  return img.toPNG();
}

async function handleScreenshotCrop({ dataUrl, rect, scaleFactor, physW, physH }) {
  ensureSaveDir();
  const baseImg = nativeImage.createFromDataURL(dataUrl);
  const sz = baseImg.getSize();
  const sx = sz.width / (physW / scaleFactor);
  const sy = sz.height / (physH / scaleFactor);

  let finalImg = baseImg;
  if (rect && rect.w > 4 && rect.h > 4) {
    const cropBox = {
      x: Math.max(0, Math.min(sz.width - 2, Math.round(rect.x * sx))),
      y: Math.max(0, Math.min(sz.height - 2, Math.round(rect.y * sy))),
      width: Math.max(2, Math.round(rect.w * sx)),
      height: Math.max(2, Math.round(rect.h * sy)),
    };
    if (cropBox.x + cropBox.width > sz.width) cropBox.width = sz.width - cropBox.x;
    if (cropBox.y + cropBox.height > sz.height) cropBox.height = sz.height - cropBox.y;
    finalImg = baseImg.crop(cropBox);
  }

  const ext = config.imageFormat === 'jpg' ? 'jpg' : 'png';
  const filename = buildCaptureFilename('VeroCapture', ext);
  const filePath = path.join(config.saveDir, filename);
  const buf = encodeNativeImage(finalImg, ext);
  fs.writeFileSync(filePath, buf);

  if (config.copyAfterCapture) {
    clipboard.writeImage(finalImg);
  }

  const finalSize = finalImg.getSize();
  addRecentItem({
    type: 'image',
    filePath,
    filename,
    width: finalSize.width,
    height: finalSize.height,
    sizeBytes: buf.length,
  });

  showToast({
    type: 'image',
    filePath,
    filename,
    width: finalSize.width,
    height: finalSize.height,
    sizeBytes: buf.length,
    copied: config.copyAfterCapture,
    previewDataUrl: finalImg.resize({ width: Math.min(360, finalSize.width) }).toDataURL(),
  });

  return { ok: true, filePath };
}

function showToast(payload) {
  if (toastWin && !toastWin.isDestroyed()) {
    toastWin.close();
    toastWin = null;
  }
  const primary = screen.getPrimaryDisplay();
  const work = primary.workArea;
  const w = 376;
  const h = payload.type === 'image' ? 248 : 168;

  toastWin = new BrowserWindow({
    x: work.x + work.width - w - 18,
    y: work.y + work.height - h - 18,
    width: w,
    height: h,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  toastWin.setAlwaysOnTop(true, 'floating');
  toastWin.on('closed', () => { toastWin = null; });
  toastWin.loadFile(path.join(__dirname, 'toast.html')).then(() => {
    if (toastWin && !toastWin.isDestroyed()) {
      toastWin.webContents.send('toast:init', payload);
    }
  });
}

function openImageInEditor(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return;
  if (editorWin && !editorWin.isDestroyed()) {
    editorWin.focus();
  } else {
    editorWin = new BrowserWindow({
      width: 1120,
      height: 760,
      minWidth: 820,
      minHeight: 560,
      backgroundColor: '#0b0c0e',
      icon: path.join(__dirname, '..', 'assets', 'icon.ico'),
      title: `VeroCapture Editor — v${APP_VERSION}`,
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    editorWin.on('closed', () => { editorWin = null; });
  }

  const img = nativeImage.createFromPath(filePath);
  const dataUrl = img.toDataURL();
  const sz = img.getSize();
  editorWin.loadFile(path.join(__dirname, 'editor.html')).then(() => {
    if (editorWin && !editorWin.isDestroyed()) {
      editorWin.webContents.send('editor:init', {
        filePath,
        filename: path.basename(filePath),
        width: sz.width,
        height: sz.height,
        dataUrl,
        version: APP_VERSION,
      });
    }
  });
}

function openLastImageInEditor() {
  const lastImg = (config.recent || []).find((r) => r.type === 'image' && fs.existsSync(r.filePath));
  if (lastImg) {
    openImageInEditor(lastImg.filePath);
  } else {
    openSettingsWindow();
  }
}

async function launchRecorder({ sourceId, displayBounds, scaleFactor, physW, physH, crop }) {
  if (recorderWin && !recorderWin.isDestroyed()) {
    recorderWin.close();
    recorderWin = null;
  }

  const tmpWebm = path.join(os.tmpdir(), `verocapture-rec-${Date.now()}.webm`);
  const writeStream = fs.createWriteStream(tmpWebm);

  activeRecording = {
    tmpWebm,
    writeStream,
    crop: crop
      ? {
          x: Math.round(crop.x * scaleFactor),
          y: Math.round(crop.y * scaleFactor),
          w: Math.round(crop.w * scaleFactor),
          h: Math.round(crop.h * scaleFactor),
        }
      : null,
    physW,
    physH,
    startedAt: Date.now(),
  };

  const barW = 540;
  const barH = 60;
  const work = screen.getDisplayNearestPoint({ x: displayBounds.x + 10, y: displayBounds.y + 10 }).workArea;
  const bx = Math.round(work.x + (work.width - barW) / 2);
  const by = Math.round(work.y + work.height - barH - 22);

  recorderWin = new BrowserWindow({
    x: bx,
    y: by,
    width: barW,
    height: barH,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: false,
    icon: path.join(__dirname, '..', 'assets', 'icon.ico'),
    title: 'VeroCapture — Registrazione',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Esclude la barra di controllo dalla cattura schermo su Windows 10/11!
  recorderWin.setContentProtection(true);
  recorderWin.setAlwaysOnTop(true, 'screen-saver');

  recorderWin.on('closed', () => {
    recorderWin = null;
    if (activeRecording) {
      cleanupActiveRecording();
    }
    broadcastState();
  });

  await recorderWin.loadFile(path.join(__dirname, 'recorder.html'));
  recorderWin.webContents.send('recorder:init', {
    sourceId,
    physW,
    physH,
    areaLabel: crop ? `${Math.round(crop.w * scaleFactor)}x${Math.round(crop.h * scaleFactor)}` : `${physW}x${physH}`,
    fps: config.videoFps,
    recordMic: config.recordMic,
    recordSystemAudio: config.recordSystemAudio,
  });
  broadcastState();
}

function cleanupActiveRecording() {
  if (!activeRecording) return;
  const rec = activeRecording;
  activeRecording = null;
  try { rec.writeStream.end(); } catch {}
  setTimeout(() => {
    try { if (fs.existsSync(rec.tmpWebm)) fs.unlinkSync(rec.tmpWebm); } catch {}
  }, 600);
}

function openSettingsWindow() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    broadcastState();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 920,
    height: 680,
    minWidth: 740,
    minHeight: 520,
    backgroundColor: '#0b0c0e',
    icon: path.join(__dirname, '..', 'assets', 'icon.ico'),
    title: `VeroCapture v${APP_VERSION} — VEROLED`,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  settingsWin.on('closed', () => { settingsWin = null; });
  settingsWin.loadFile(path.join(__dirname, 'settings.html'));
}

function rebuildTrayMenu() {
  if (!tray) return;
  const sc = config.shortcuts;
  const menu = Menu.buildFromTemplate([
    { label: `VeroCapture v${APP_VERSION} — VEROLED`, enabled: false },
    { type: 'separator' },
    { label: `Screenshot Area (${sc.screenshotArea})`, click: () => startOverlay('screenshot') },
    { label: `Registra Video Area (${sc.videoArea})`, click: () => startOverlay('video') },
    { label: `Registra Schermo Intero (${sc.videoFullscreen})`, click: () => startFullscreenVideo() },
    { label: `Apri ultimo scatto nell'Editor (${sc.openLastEditor})`, click: () => openLastImageInEditor() },
    { type: 'separator' },
    { label: 'Impostazioni e Cronologia', click: () => openSettingsWindow() },
    { label: 'Apri cartella salvataggio', click: () => { ensureSaveDir(); shell.openPath(config.saveDir); } },
    { type: 'separator' },
    { label: 'Esci da VeroCapture', click: () => { app.isQuitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  const iconPath = path.join(__dirname, '..', 'assets', 'icon.png');
  const img = nativeImage.createFromPath(iconPath).resize({ width: 20, height: 20 });
  tray = new Tray(img);
  tray.setToolTip(`VeroCapture v${APP_VERSION} — VEROLED`);
  tray.on('double-click', () => openSettingsWindow());
  rebuildTrayMenu();
}

function wireIpc() {
  ipcMain.handle('overlay:cancel', () => {
    if (overlayWin && !overlayWin.isDestroyed()) overlayWin.close();
    return { ok: true };
  });

  ipcMain.handle('overlay:submit', async (_e, payload) => {
    if (overlayWin && !overlayWin.isDestroyed()) overlayWin.close();
    if (payload.mode === 'screenshot') {
      return await handleScreenshotCrop(payload);
    }
    if (payload.mode === 'video') {
      await launchRecorder({
        sourceId: payload.sourceId,
        displayBounds: payload.displayBounds,
        scaleFactor: payload.scaleFactor,
        physW: payload.physW,
        physH: payload.physH,
        crop: payload.rect && payload.rect.w > 10 && payload.rect.h > 10 ? payload.rect : null,
      });
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.handle('toast:action', async (_e, { action, payload }) => {
    if (action === 'close') {
      if (toastWin && !toastWin.isDestroyed()) toastWin.close();
      return { ok: true };
    }
    if (action === 'edit' && payload?.filePath) {
      if (toastWin && !toastWin.isDestroyed()) toastWin.close();
      openImageInEditor(payload.filePath);
      return { ok: true };
    }
    if (action === 'copy' && payload?.filePath && fs.existsSync(payload.filePath)) {
      if (payload.type === 'image') {
        clipboard.writeImage(nativeImage.createFromPath(payload.filePath));
      } else {
        await copyFileToWindowsClipboard(payload.filePath);
      }
      return { ok: true };
    }
    if (action === 'reveal' && payload?.filePath) {
      shell.showItemInFolder(payload.filePath);
      return { ok: true };
    }
    if (action === 'open' && payload?.filePath) {
      shell.openPath(payload.filePath);
      return { ok: true };
    }
    if (action === 'delete' && payload?.filePath) {
      try { if (fs.existsSync(payload.filePath)) fs.unlinkSync(payload.filePath); } catch {}
      config.recent = (config.recent || []).filter((r) => r.filePath !== payload.filePath);
      config = saveConfig(configPath, config);
      broadcastState();
      if (toastWin && !toastWin.isDestroyed()) toastWin.close();
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.handle('editor:save', async (_e, { filePath, dataUrl, saveAsNew }) => {
    ensureSaveDir();
    const img = nativeImage.createFromDataURL(dataUrl);
    const ext = path.extname(filePath || '').replace('.', '').toLowerCase() === 'jpg' ? 'jpg' : 'png';
    const targetPath = saveAsNew || !filePath
      ? path.join(config.saveDir, buildCaptureFilename('VeroCapture_edit', ext))
      : filePath;
    const buf = encodeNativeImage(img, ext);
    fs.writeFileSync(targetPath, buf);
    if (config.copyAfterCapture) {
      clipboard.writeImage(img);
    }
    const sz = img.getSize();
    if (saveAsNew) {
      addRecentItem({
        type: 'image',
        filePath: targetPath,
        filename: path.basename(targetPath),
        width: sz.width,
        height: sz.height,
        sizeBytes: buf.length,
      });
    } else {
      broadcastState();
    }
    return { ok: true, filePath: targetPath };
  });

  ipcMain.handle('editor:copy', async (_e, { dataUrl }) => {
    const img = nativeImage.createFromDataURL(dataUrl);
    clipboard.writeImage(img);
    return { ok: true };
  });

  ipcMain.handle('recorder:chunk', async (_e, ab) => {
    if (!activeRecording || !activeRecording.writeStream) return { ok: false };
    const buf = Buffer.from(ab);
    activeRecording.writeStream.write(buf);
    return { ok: true };
  });

  ipcMain.handle('recorder:cancel', async () => {
    cleanupActiveRecording();
    if (recorderWin && !recorderWin.isDestroyed()) recorderWin.close();
    broadcastState();
    return { ok: true };
  });

  ipcMain.handle('recorder:finish', async (_e, { format = 'mp4', durationSec = 0, hasAudio = true }) => {
    if (!activeRecording) return { ok: false, error: 'Nessuna registrazione attiva' };
    const rec = activeRecording;
    activeRecording = null;

    await new Promise((resolve) => rec.writeStream.end(resolve));

    ensureSaveDir();
    const ext = format === 'gif' ? 'gif' : 'mp4';
    const filename = buildCaptureFilename('VeroCapture_Video', ext);
    const outputPath = path.join(config.saveDir, filename);

    try {
      const args = ext === 'gif'
        ? buildGifArgs({
            inputPath: rec.tmpWebm,
            outputPath,
            crop: rec.crop,
            sourceW: rec.physW,
            sourceH: rec.physH,
            fps: 15,
            maxWidth: 960,
          })
        : buildMp4Args({
            inputPath: rec.tmpWebm,
            outputPath,
            crop: rec.crop,
            sourceW: rec.physW,
            sourceH: rec.physH,
            fps: config.videoFps,
            preset: config.videoPreset,
            hasAudio,
          });

      await runFfmpeg(args);
    } catch (err) {
      try { if (fs.existsSync(rec.tmpWebm)) fs.unlinkSync(rec.tmpWebm); } catch {}
      if (recorderWin && !recorderWin.isDestroyed()) recorderWin.close();
      dialog.showErrorBox('VeroCapture — Errore esportazione video', String(err.message || err));
      return { ok: false, error: String(err.message || err) };
    }

    try { if (fs.existsSync(rec.tmpWebm)) fs.unlinkSync(rec.tmpWebm); } catch {}
    if (recorderWin && !recorderWin.isDestroyed()) recorderWin.close();

    const sizeBytes = fs.existsSync(outputPath) ? fs.statSync(outputPath).size : 0;
    let copied = false;
    if (config.copyAfterCapture && fs.existsSync(outputPath)) {
      copied = await copyFileToWindowsClipboard(outputPath);
    }

    addRecentItem({
      type: ext === 'gif' ? 'gif' : 'video',
      filePath: outputPath,
      filename,
      width: rec.crop ? rec.crop.w : rec.physW,
      height: rec.crop ? rec.crop.h : rec.physH,
      durationSec: Math.round(durationSec),
      sizeBytes,
    });

    showToast({
      type: ext === 'gif' ? 'gif' : 'video',
      filePath: outputPath,
      filename,
      durationSec: Math.round(durationSec),
      sizeBytes,
      copied,
    });

    broadcastState();
    return { ok: true, filePath: outputPath, copied };
  });

  ipcMain.handle('app:get-state', () => getPublicState());

  ipcMain.handle('app:save-settings', (_e, patch) => {
    const merged = {
      ...config,
      ...(patch || {}),
      shortcuts: {
        ...config.shortcuts,
        ...((patch && patch.shortcuts) || {}),
      },
    };
    config = saveConfig(configPath, merged);
    applyAutoStart(config.autoStart);
    registerShortcuts();
    return getPublicState();
  });

  ipcMain.handle('app:choose-save-dir', async () => {
    const res = await dialog.showOpenDialog(settingsWin || undefined, {
      title: 'Scegli cartella di salvataggio VeroCapture',
      defaultPath: config.saveDir,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return { canceled: true };
    config.saveDir = res.filePaths[0];
    config = saveConfig(configPath, config);
    broadcastState();
    return { canceled: false, saveDir: config.saveDir };
  });

  ipcMain.handle('app:trigger', async (_e, { action, payload }) => {
    if (action === 'screenshot-area') {
      if (settingsWin && !settingsWin.isDestroyed()) settingsWin.minimize();
      setTimeout(() => startOverlay('screenshot'), 180);
      return { ok: true };
    }
    if (action === 'video-area') {
      if (settingsWin && !settingsWin.isDestroyed()) settingsWin.minimize();
      setTimeout(() => startOverlay('video'), 180);
      return { ok: true };
    }
    if (action === 'video-fullscreen') {
      if (settingsWin && !settingsWin.isDestroyed()) settingsWin.minimize();
      setTimeout(() => startFullscreenVideo(), 180);
      return { ok: true };
    }
    if (action === 'open-folder') {
      ensureSaveDir();
      shell.openPath(config.saveDir);
      return { ok: true };
    }
    if (action === 'open-file' && payload?.filePath) {
      if (payload.type === 'image') openImageInEditor(payload.filePath);
      else shell.openPath(payload.filePath);
      return { ok: true };
    }
    if (action === 'reveal-file' && payload?.filePath) {
      shell.showItemInFolder(payload.filePath);
      return { ok: true };
    }
    if (action === 'copy-file' && payload?.filePath && fs.existsSync(payload.filePath)) {
      if (payload.type === 'image') clipboard.writeImage(nativeImage.createFromPath(payload.filePath));
      else await copyFileToWindowsClipboard(payload.filePath);
      return { ok: true };
    }
    return { ok: false };
  });
}

app.on('second-instance', () => {
  openSettingsWindow();
});

app.on('window-all-closed', (e) => {
  // Resta attiva nella barra di sistema (tray)
  if (!app.isQuitting) {
    e.preventDefault();
  }
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  cleanupActiveRecording();
});

app.whenReady().then(() => {
  configPath = path.join(app.getPath('userData'), 'config.json');
  config = loadConfig(configPath);
  ensureSaveDir();
  applyAutoStart(config.autoStart);
  wireIpc();
  createTray();
  registerShortcuts();

  const startMinimized = process.argv.includes('--minimized');
  if (!startMinimized) {
    openSettingsWindow();
  }
});
