# VeroCapture — Decisioni Architetturali e di Prodotto

> Utility desktop gratuita, leggera e 100% offline di **VEROLED S.R.L.** per catturare screenshot annotati (con sfocatura GDPR irreversibile) e registrare video dello schermo in MP4 H.264 / GIF con scorciatoie da tastiera.

## 1. Principi Non Negoziabili
- **100% Offline & Privacy-first:** nessun account, nessun cloud, nessuna telemetria invasiva, zero watermark sui video e sulle immagini. Tutto rimane sul PC dell'utente.
- **Immediato da tastiera:** una scorciatoia globale per screenshot area (`Alt+Shift+S`), una per registrazione video area (`Alt+Shift+R`), una per schermo intero (`Alt+Shift+F`), tutte personalizzabili dalle Impostazioni.
- **Compatibilità reale (WhatsApp / Telegram / iOS / Email):** i video vengono codificati in MP4 H.264 (`yuv420p`, `+faststart`) o GIF 2-pass tramite `ffmpeg-static` integrato (nessun requisito esterno per l'utente) e copiati subito negli appunti Windows come file (`CF_HDROP`) per incollarli direttamente con `Ctrl+V`.
- **Sfocatura GDPR irreversibile:** lo strumento Censura/Sfocatura nell'editor applica una pixelatura a blocchi direttamente sul canvas finale, senza livelli recuperabili, ideale per oscurare targhe, volti, nomi, prezzi e IBAN.
- **Design System VeroLED UI 2.1 / Apple Liquid Glass:** superfici scure pulite (`#0b0c0e`, `#14161a`), Google Sans Flex, zero emoji, zero corsivi, contrasto `>= 4.5:1`, logo vettoriale ufficiale `VEROLED` (senza `®`), icona `V` bianca su nero gradient lucido.
- **Firma digitale ufficiale Windows:** ogni build rilasciata (Setup NSIS + Portable `.exe`) è firmata con **Microsoft Azure Artifact Signing** (`CN=VEROLED S.R.L., O=VEROLED S.R.L., L=Napoli, S=Napoli, C=IT`) + marca temporale RFC 3161 tramite `npm run build:signed`.

## 2. Roadmap a Mattoni
- **Mattone 1 (corrente):** Screenshot area/schermo intero DPI-aware multi-monitor + copia automatica appunti + toast anteprima stile macOS + Editor annotazioni (freccia, rettangolo, evidenziatore, testo, sfocatura GDPR irreversibile, undo/redo) + Screen Recorder MP4 H.264 / GIF con barra flottante esclusa dalla cattura (`setContentProtection`), audio microfono e audio sistema, copia file negli appunti + Impostazioni/Cronologia + build firmata `VEROLED S.R.L.` (Portable + Setup NSIS).
- **Mattone 2:** Cattura scorrimento pagina lunga (scrolling capture), OCR testo italiano/inglese offline, pubblicazione su `veroled.com` con OTA verificato SHA-256 e versione macOS notarizzata.
