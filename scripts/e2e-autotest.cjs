'use strict';
/**
 * e2e-autotest.cjs — Auto-Tester E2E per VeroCapture:
 *  1) Avvio reale delle 4 schermate Electron (settings, editor GDPR, recorder, toast)
 *  2) Verifica 0 errori JS, 0 immagini rotte, 0 overflow orizzontali, toolbar editor su 1 riga, badge toast su 1 riga
 *  3) Test pipeline reale FFmpeg (genera un vero MP4 H.264 ftyp e una vera GIF89a da sorgente sintetica)
 *  4) Salva screenshot freschi in test-results/e2e/
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');

const APP_ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(APP_ROOT, 'test-results', 'e2e');
fs.mkdirSync(OUT_DIR, { recursive: true });

const { DEFAULT_CONFIG } = require(path.join(APP_ROOT, 'src', 'config.js'));
const { buildMp4Args, buildGifArgs, runFfmpeg } = require(path.join(APP_ROOT, 'src', 'ffmpeg-mux.js'));

const failures = [];
app.on('window-all-closed', (e) => e.preventDefault());

ipcMain.handle('app:get-state', () => ({
  version: require(path.join(APP_ROOT, 'package.json')).version,
  config: {
    ...DEFAULT_CONFIG,
    recent: [
      { id: '1', type: 'image', filePath: 'C:/tmp/a.png', filename: 'VeroCapture_2026-12-17_16-10-00.png', width: 1920, height: 1080, sizeBytes: 412000 },
      { id: '2', type: 'video', filePath: 'C:/tmp/b.mp4', filename: 'VeroCapture_Video_2026-12-17_16-12-30.mp4', width: 1280, height: 720, durationSec: 18, sizeBytes: 3450000 },
    ],
  },
  shortcutStatus: {
    screenshotArea: { accel: 'Alt+Shift+S', ok: true },
    videoArea: { accel: 'Alt+Shift+R', ok: true },
    videoFullscreen: { accel: 'Alt+Shift+F', ok: true },
    openLastEditor: { accel: 'Alt+Shift+E', ok: true },
  },
  isRecording: false,
}));

async function testWindow(file, width, height, snapName, checkFn) {
  const win = new BrowserWindow({
    width,
    height,
    show: false,
    frame: false,
    transparent: snapName.includes('recorder') || snapName.includes('toast'),
    backgroundColor: '#0b0c0e',
    webPreferences: {
      preload: path.join(APP_ROOT, 'src', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.webContents.on('console-message', (ev, level, msg) => {
    const text = typeof ev === 'object' && ev && ev.message ? ev.message : String(msg || '');
    const lvl = typeof ev === 'object' && ev && typeof ev.level === 'number' ? ev.level : level;
    if (lvl >= 2 && !text.includes('Electron Security Warning')) {
      failures.push(`${snapName}: console error -> ${text}`);
    }
  });
  win.webContents.on('render-process-gone', () => failures.push(`${snapName}: renderer crashed`));

  await win.loadFile(path.join(APP_ROOT, 'src', file));
  if (checkFn) await checkFn(win);
  await new Promise((r) => setTimeout(r, 300));

  const m = await win.webContents.executeJavaScript(`({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
    imgsBroken: Array.from(document.querySelectorAll('img')).filter(i => i.offsetParent !== null && (!i.complete || i.naturalWidth === 0)).map(i => i.src)
  })`);
  if (m.scrollW > m.clientW + 2) failures.push(`${snapName}: overflow orizzontale (${m.scrollW} > ${m.clientW})`);
  if (m.imgsBroken.length > 0) failures.push(`${snapName}: immagini rotte (${m.imgsBroken.join(', ')})`);

  const png = (await win.webContents.capturePage()).toPNG();
  fs.writeFileSync(path.join(OUT_DIR, snapName), png);
  console.log(`  ✓ ${snapName} (${m.clientW}px, brokenImgs=${m.imgsBroken.length})`);
  win.destroy();
}

async function testFfmpegRealPipeline() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-e2e-ff-'));
  const rawWebm = path.join(tmpDir, 'sample.webm');
  const outMp4 = path.join(tmpDir, 'out.mp4');
  const outGif = path.join(tmpDir, 'out.gif');
  try {
    // Genera un clip WebM sintetico reale da 1 secondo 640x360
    await runFfmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=640x360:rate=30', '-c:v', 'libvpx', rawWebm]);

    // Test MP4 H.264 ritagliato (dimensioni dispari intenzionali 321x201 -> deve arrotondare pari!)
    const mp4Args = buildMp4Args({
      inputPath: rawWebm,
      outputPath: outMp4,
      crop: { x: 10, y: 10, w: 321, h: 201 },
      sourceW: 640,
      sourceH: 360,
      fps: 30,
      preset: 'whatsapp',
      hasAudio: false,
    });
    await runFfmpeg(mp4Args);
    const mp4Buf = fs.readFileSync(outMp4);
    if (mp4Buf.length < 2048 || !mp4Buf.subarray(0, 16).toString('ascii').includes('ftyp')) {
      failures.push(`FFmpeg MP4 non valido (${mp4Buf.length} B)`);
    } else {
      console.log(`  ✓ FFmpeg MP4 H.264 reale generato (${mp4Buf.length} B, header ftyp OK)`);
    }

    // Test GIF 2-pass
    const gifArgs = buildGifArgs({
      inputPath: rawWebm,
      outputPath: outGif,
      crop: { x: 0, y: 0, w: 320, h: 200 },
      sourceW: 640,
      sourceH: 360,
      fps: 10,
      maxWidth: 320,
    });
    await runFfmpeg(gifArgs);
    const gifBuf = fs.readFileSync(outGif);
    if (gifBuf.length < 1024 || !gifBuf.subarray(0, 6).toString('ascii').startsWith('GIF89a')) {
      failures.push(`FFmpeg GIF non valida (${gifBuf.length} B)`);
    } else {
      console.log(`  ✓ FFmpeg GIF 2-pass reale generata (${gifBuf.length} B, header GIF89a OK)`);
    }
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

app.whenReady().then(async () => {
  console.log('=== Auto-Tester E2E: VeroCapture ===');
  try {
    await testWindow('settings.html', 920, 680, 'settings.png');

    await testWindow('editor.html', 1120, 720, 'editor.png', async (win) => {
      const demoUrl = await win.webContents.executeJavaScript(`(() => {
        const c = document.createElement('canvas'); c.width = 800; c.height = 480;
        const g = c.getContext('2d');
        g.fillStyle = '#f8fafc'; g.fillRect(0, 0, 800, 480);
        g.fillStyle = '#111827'; g.font = 'bold 26px Segoe UI'; g.fillText('VeroCapture E2E Test', 40, 80);
        g.fillText('Dato GDPR da oscurare: IT60X0542811101', 40, 140);
        return c.toDataURL('image/png');
      })()`);
      win.webContents.send('editor:init', { filePath: 'C:/tmp/e2e.png', filename: 'e2e.png', width: 800, height: 480, dataUrl: demoUrl, version: '1.0.0' });
      await new Promise((r) => setTimeout(r, 200));
      const tbH = await win.webContents.executeJavaScript(`(() => {
        shapes.push({ tool: 'blur', color: '#ef4444', size: 5, x1: 35, y1: 112, x2: 520, y2: 152 });
        shapes.push({ tool: 'arrow', color: '#ef4444', size: 5, x1: 600, y1: 240, x2: 450, y2: 165 });
        redraw();
        return document.querySelector('.toolbar').getBoundingClientRect().height;
      })()`);
      if (tbH > 60) failures.push(`editor.png: toolbar andata su 2 righe (height=${tbH}px > 60px)`);
    });

    await testWindow('recorder.html', 540, 60, 'recorder.png');

    await testWindow('toast.html', 376, 248, 'toast.png', async (win) => {
      win.webContents.send('toast:init', {
        type: 'image',
        filePath: 'C:/tmp/e2e.png',
        filename: 'VeroCapture_E2E.png',
        width: 1920,
        height: 1080,
        sizeBytes: 384000,
        copied: true,
      });
      await new Promise((r) => setTimeout(r, 200));
      const pillH = await win.webContents.executeJavaScript(`document.getElementById('t-copied').getBoundingClientRect().height`);
      if (pillH > 30) failures.push(`toast.png: badge Copiato andato a capo (height=${pillH}px > 30px)`);
    });

    await testFfmpegRealPipeline();
  } catch (err) {
    failures.push(`Eccezione E2E: ${err instanceof Error ? err.stack : String(err)}`);
  }

  if (failures.length > 0) {
    console.error('✗ E2E FALLITO:\n - ' + failures.join('\n - '));
    app.exit(1);
    return;
  }
  console.log('✓ VeroCapture E2E: TUTTI I CONTROLLI VERDI');
  app.exit(0);
});
