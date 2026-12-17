#!/usr/bin/env node
/**
 * build-signed-win.mjs — Build Windows firmata con Microsoft Azure Artifact Signing
 * per VeroCapture (VEROLED S.R.L., signtool.exe + Azure.CodeSigning.Dlib.dll).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');
const CONFIG_FILE = path.join(os.homedir(), '.config', 'veroled', 'azure-signing.json');
const CHECK_ONLY = process.argv.includes('--check');

function loadConfig() {
  let fileCfg = {};
  if (fs.existsSync(CONFIG_FILE)) {
    const raw = fs.readFileSync(CONFIG_FILE, 'utf8').replace(/^\uFEFF/, '');
    fileCfg = JSON.parse(raw);
  }
  return {
    tenantId: process.env.AZURE_TENANT_ID || fileCfg.tenantId || '',
    clientId: process.env.AZURE_CLIENT_ID || fileCfg.clientId || '',
    clientSecret: process.env.AZURE_CLIENT_SECRET || fileCfg.clientSecret || '',
    endpoint: process.env.AZURE_SIGN_ENDPOINT || fileCfg.endpoint || '',
    codeSigningAccountName: process.env.AZURE_SIGN_ACCOUNT || fileCfg.codeSigningAccountName || '',
    certificateProfileName: process.env.AZURE_SIGN_PROFILE || fileCfg.certificateProfileName || '',
    publisherName: process.env.AZURE_SIGN_PUBLISHER || fileCfg.publisherName || 'VEROLED S.R.L.',
  };
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

const cfg = loadConfig();
const required = [
  ['tenantId', 'AZURE_TENANT_ID'],
  ['clientId', 'AZURE_CLIENT_ID'],
  ['clientSecret', 'AZURE_CLIENT_SECRET'],
  ['endpoint', 'AZURE_SIGN_ENDPOINT'],
  ['codeSigningAccountName', 'AZURE_SIGN_ACCOUNT'],
  ['certificateProfileName', 'AZURE_SIGN_PROFILE'],
];
const missing = required.filter(([k]) => !String(cfg[k] || '').trim());
if (missing.length > 0) {
  console.error('Configurazione Azure Artifact Signing incompleta:', missing.map(([k]) => k).join(', '));
  process.exit(CHECK_ONLY ? 0 : 1);
}

console.log('Configurazione Azure Artifact Signing pronta:');
console.log(' - Endpoint:', cfg.endpoint);
console.log(' - Account :', cfg.codeSigningAccountName);
console.log(' - Profilo :', cfg.certificateProfileName);
console.log(' - Autore  :', cfg.publisherName);
console.log(' - Segreti : caricati in memoria (non stampati)');
if (CHECK_ONLY) process.exit(0);

if (!process.argv.includes('--skip-tests')) {
  console.log('\nCancello pre-firma: test unitari + Auto-Tester E2E...');
  for (const args of [['--test', 'test/verocapture.test.mjs'], ['scripts/run-e2e.mjs']]) {
    const t = spawnSync(process.execPath, args, { cwd: APP_DIR, stdio: 'inherit' });
    if (t.status !== 0) {
      console.error(`Build firmata bloccata: test fallito (${args.join(' ')})`);
      process.exit(t.status || 1);
    }
  }
}

const pkg = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8'));
const dlibPath = path.join(os.homedir(), '.config', 'veroled', 'azure-signing-dlib', 'bin', 'x64', 'Azure.CodeSigning.Dlib.dll');
if (!fs.existsSync(dlibPath)) {
  console.error(`Azure.CodeSigning.Dlib.dll non trovata in: ${dlibPath}`);
  process.exit(1);
}

const signHookPath = path.join(__dirname, 'azure-dlib-sign.cjs');
const tmpMetaPath = path.join(os.tmpdir(), `verocapture-azure-meta-${process.pid}.json`);
fs.writeFileSync(tmpMetaPath, JSON.stringify({
  Endpoint: cfg.endpoint,
  CodeSigningAccountName: cfg.codeSigningAccountName,
  CertificateProfileName: cfg.certificateProfileName,
}, null, 2), 'utf8');

const buildCfg = {
  ...(pkg.build || {}),
  win: {
    ...((pkg.build && pkg.build.win) || {}),
    signtoolOptions: {
      sign: signHookPath,
      signingHashAlgorithms: ['sha256'],
      publisherName: [cfg.publisherName],
    },
  },
};
const tmpCfgPath = path.join(os.tmpdir(), `verocapture-eb-signed-${process.pid}.json`);
fs.writeFileSync(tmpCfgPath, JSON.stringify(buildCfg, null, 2), 'utf8');

const ebCli = path.join(APP_DIR, 'node_modules', 'electron-builder', 'cli.js');
const env = {
  ...process.env,
  AZURE_TENANT_ID: cfg.tenantId,
  AZURE_CLIENT_ID: cfg.clientId,
  AZURE_CLIENT_SECRET: cfg.clientSecret,
  VEROLED_AZURE_DLIB: dlibPath,
  VEROLED_AZURE_METADATA_FILE: tmpMetaPath,
};

console.log(`\nAvvio build firmata VeroCapture v${pkg.version} (signtool + Azure.CodeSigning.Dlib)...`);
let res;
try {
  res = spawnSync(process.execPath, [ebCli, '--win', 'portable', 'nsis', '--x64', '--config', tmpCfgPath], {
    cwd: APP_DIR,
    env,
    stdio: 'inherit',
  });
} finally {
  try { fs.unlinkSync(tmpCfgPath); } catch {}
  try { fs.unlinkSync(tmpMetaPath); } catch {}
}

if (res.status !== 0) {
  console.error(`Build firmata fallita con codice ${res.status}`);
  process.exit(res.status || 1);
}

const outputs = [
  path.join(APP_DIR, 'dist', `VeroCapture-${pkg.version}-Portable.exe`),
  path.join(APP_DIR, 'dist', `VeroCapture-${pkg.version}-Setup.exe`),
];

console.log('\nVerifica firma Authenticode e SHA-256:');
for (const file of outputs) {
  if (!fs.existsSync(file)) {
    console.error('File mancante:', file);
    process.exit(1);
  }
  const size = fs.statSync(file).size;
  const sha = sha256File(file);
  const sig = spawnSync('powershell.exe', [
    '-NoProfile',
    '-Command',
    `$s = Get-AuthenticodeSignature '${file.replace(/'/g, "''")}'; Write-Output "$($s.Status) | $($s.SignerCertificate.Subject) | TS=$($s.TimeStamperCertificate -ne $null)"`,
  ], { encoding: 'utf8' });
  console.log(`\n• ${path.basename(file)}`);
  console.log(`  Dimensione : ${size} byte (${(size / 1048576).toFixed(1)} MB)`);
  console.log(`  SHA-256    : ${sha}`);
  console.log(`  Firma      : ${(sig.stdout || '').trim() || 'n/d'}`);
}
