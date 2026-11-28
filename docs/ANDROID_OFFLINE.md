# Quadra Android offline (fase 1)

Build di prova: versione 1.3, package it.quadra.offline. Base: ramo browser online con correzioni 1.2.1. Nessun deploy web, nessun account Google o Firebase. Dati in IndexedDB privato del WebView; ZIP esportabile con condivisione Android. Non usare per dati reali prima del collaudo. Disinstallazione/cancellazione dati elimina l'archivio interno. Le notifiche web sono disattivate: notifiche Android native non implementate. Il contenuto è incluso nell'APK; non è una scorciatoia verso un URL pubblico.

## Compilazione per sviluppatori
Node 22 aggiornato, JDK 21, Android SDK 36 e Android Studio compatibile con Capacitor 8.
Dalla radice: npm ci --ignore-scripts --prefix online; node scripts/build_target.mjs android.
In mobile/: npm install; npx cap add android; npx cap sync android; npx cap open android.
In Android Studio: Build > Generate App Bundles or APKs > Generate APKs, oppure assembleDebug. La CI su GitHub genera un APK debug firmato per prova privata. Non è una release firmata con chiave stabile: installazioni successive possono richiedere disinstallazione (esportare prima i dati).

## Collaudo obbligatorio
Installare APK su Android reale, aprire in modalità aereo, creare/modificare/eliminare movimenti, chiudere/riaprire, provare backup ZIP via condivisione e ripristino, allegati PDF/foto, file CSV/XLSX, interfaccia 320/360/412 px. Verificare esportazioni Android e mantenimento dei dati dopo aggiornamento. Nessun dato reale nel collaudo. La build automatica non sostituisce questi test.

## Note
La build Windows e main rimangono invariati. I plugin Capacitor e la configurazione Gradle vengono generati durante la compilazione; il lock delle dipendenze mobile andrà fissato dopo una build riuscita.
