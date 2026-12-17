#!/usr/bin/env node
/**
 * run-e2e.mjs — Lancia l'Auto-Tester E2E di VeroCapture in vera modalità Electron
 * (rimuovendo ELECTRON_RUN_AS_NODE eventualmente ereditato dall'IDE) + verifica reale FFmpeg MP4/GIF.
 */
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');
const electronBin = path.join(APP_ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const scriptPath = path.join(__dirname, 'e2e-autotest.cjs');

const cleanEnv = { ...process.env };
delete cleanEnv.ELECTRON_RUN_AS_NODE;

const res = spawnSync(electronBin, [scriptPath], {
  cwd: APP_ROOT,
  env: cleanEnv,
  stdio: 'inherit',
  timeout: 120000,
});

process.exit(res.status === null ? 1 : res.status);
