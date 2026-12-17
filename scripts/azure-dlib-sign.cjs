/**
 * azure-dlib-sign.cjs — Custom sign hook per electron-builder v26
 * che firma ogni eseguibile Windows con Microsoft signtool.exe + Azure.CodeSigning.Dlib.dll
 * (Microsoft.Trusted.Signing.Client ufficiale da NuGet, zero dipendenze da PSGallery).
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function findSigntool() {
  if (process.env.VEROLED_SIGNTOOL && fs.existsSync(process.env.VEROLED_SIGNTOOL)) {
    return process.env.VEROLED_SIGNTOOL;
  }
  const kitsBin = 'C:\\Program Files (x86)\\Windows Kits\\10\\bin';
  if (fs.existsSync(kitsBin)) {
    const dirs = fs.readdirSync(kitsBin)
      .filter((d) => /^\d+\.\d+\.\d+\.\d+$/.test(d))
      .sort()
      .reverse();
    for (const d of dirs) {
      const candidate = path.join(kitsBin, d, 'x64', 'signtool.exe');
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  throw new Error('signtool.exe (x64) non trovato in Windows Kits 10\\bin');
}

function findDlib() {
  const candidate = process.env.VEROLED_AZURE_DLIB
    || path.join(os.homedir(), '.config', 'veroled', 'azure-signing-dlib', 'bin', 'x64', 'Azure.CodeSigning.Dlib.dll');
  if (!fs.existsSync(candidate)) {
    throw new Error(`Azure.CodeSigning.Dlib.dll non trovata: ${candidate}`);
  }
  return candidate;
}

exports.default = async function sign(configuration) {
  const filePath = configuration && configuration.path;
  if (!filePath || !fs.existsSync(filePath)) return;

  // Firma solo eseguibili/librerie Windows (salta file non PE se presenti)
  if (!/\.(exe|dll|msi|appx|msix)$/i.test(filePath)) return;

  const signtool = findSigntool();
  const dlib = findDlib();
  const metadataPath = process.env.VEROLED_AZURE_METADATA_FILE;
  if (!metadataPath || !fs.existsSync(metadataPath)) {
    throw new Error('VEROLED_AZURE_METADATA_FILE mancante');
  }

  const args = [
    'sign',
    '/v',
    '/fd', 'SHA256',
    '/tr', 'http://timestamp.acs.microsoft.com',
    '/td', 'SHA256',
    '/dlib', dlib,
    '/dmdf', metadataPath,
    filePath,
  ];

  execFileSync(signtool, args, {
    stdio: 'inherit',
    env: process.env,
  });
};
