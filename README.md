# VeroCapture — Screenshot, Sfocatura GDPR e Screen Recorder MP4/GIF (VEROLED S.R.L.)

Utility desktop Windows 100% offline, senza account e senza filigrana, firmata digitalmente **VEROLED S.R.L.** tramite Microsoft Azure Artifact Signing.

## Funzionalità (v1.0.0)
- **Screenshot Area (`Alt+Shift+S`, personalizzabile):** selezione area DPI-aware multi-monitor con cattura istantanea, copia automatica negli appunti (`Ctrl+V` pronto) e notifica anteprima stile macOS.
- **Editor Annotazioni + Sfocatura GDPR (`Alt+Shift+E`):** frecce, riquadri, evidenziatore, testo e **Sfocatura GDPR irreversibile** (pixelatura a blocchi sul canvas finale per targhe, volti, IBAN, nomi e prezzi).
- **Screen Recorder Video MP4 / GIF (`Alt+Shift+R` area · `Alt+Shift+F` schermo intero):** barra compatta sempre in primo piano ma **esclusa dalla cattura** (`setContentProtection`), audio sistema + microfono attivabile al volo, pausa/ripresa, esportazione **MP4 H.264** (`yuv420p`, `+faststart`, compatibile con WhatsApp, Telegram, iOS, email) o **GIF 2-pass**, con copia automatica del file negli appunti Windows.

## Comandi locali
```powershell
npm test                  # test unitari (config + ffmpeg-mux + asset)
npm start                 # avvio locale Electron
npm run build:signed      # compila e firma Setup NSIS + Portable con Azure Artifact Signing
```
