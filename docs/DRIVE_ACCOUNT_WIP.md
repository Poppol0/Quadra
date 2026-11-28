# Quadra Account + Drive — configurazione beta
Non è ancora una release. I dati contabili, PDF e scontrini sono conservati in IndexedDB e nelle cartelle Drive dell'utente, non in Firestore. Firebase è usato solo per autenticazione. Non attivare Blaze.
 
## Firebase
1. Apri https://console.firebase.google.com/ e aggiungi Firebase al progetto Google Cloud Quadra (oppure usa un progetto di test distinto). Piano Spark, Analytics facoltativo.
2. Authentication > Sign-in method: abilita Email/Password (non link email) e Google; scegli l'email di supporto. Imposta una password policy di almeno 8 caratteri. Authentication > Settings > Authorized domains: aggiungi il dominio HTTPS effettivo Vercel, senza https://.
3. Project settings > General > Your apps > Web: registra Quadra Web. Copia apiKey, authDomain, projectId, appId dal blocco firebaseConfig. Non scaricare un service account e non condividere password o chiavi private.
4. Per il collaudo usa account fittizi, email verificate. La registrazione è aperta agli utenti; i dati sono isolati per UID e cartella. Firebase Auth non è la cifratura della cache locale: evitare browser condivisi non fidati.
 
## Google Cloud
1. Nello stesso progetto del client OAuth Drive: abilita Google Drive API e Google Picker API dalla libreria API. https://console.cloud.google.com/apis/library/drive.googleapis.com e https://console.cloud.google.com/apis/library/picker.googleapis.com .
2. Google Auth Platform > Clients: usa il client Web creato per Quadra, aggiungendo l'origine HTTPS esatta del sito di test/Vercel (solo schema+host). Non cambiare gli altri origin necessari al Desktop. Se il consenso è in Testing, aggiungi gli account Google utilizzati ai Test users. Usa scope drive.file, non accesso completo a Drive.
3. APIs & Services > Credentials: crea una chiave API per Picker, limita a Websites (referrer HTTPS effettivi) e all'API Google Picker. Il numero del progetto Cloud va in QUADRA_GOOGLE_PROJECT_NUMBER; deve coincidere con il prefisso numerico del client OAuth. Tutti questi sono parametri pubblici web, non secret.
4. Con drive.file, scegliere una cartella non concede automaticamente visibilità a ogni file preesistente: se necessario autorizza esplicitamente i file Quadra tramite Picker; non inizializzare una cartella contenente revisioni invisibili. Non usare la cartella di produzione per il collaudo. Non modificare a mano revisioni immutabili.
 
## Vercel
Il branch di sviluppo feat/drive-account non distribuisce automaticamente. Configura preferibilmente un progetto di test gratuito separato, con dominio stabile autorizzato da Firebase e Google, prima di promuovere. Se usi un progetto separato, abilita esplicitamente il deploy del ramo beta nella sua configurazione e non nel progetto di produzione. In Settings > Environment Variables:
- QUADRA_FIREBASE_API_KEY = apiKey Firebase
- QUADRA_FIREBASE_AUTH_DOMAIN = authDomain Firebase
- QUADRA_FIREBASE_PROJECT_ID = projectId Firebase
- QUADRA_FIREBASE_APP_ID = appId Firebase
- QUADRA_DRIVE_CLIENT_ID = OAuth Client ID Web già creato (non client secret)
- QUADRA_PICKER_API_KEY = chiave API Google Picker limitata
- QUADRA_GOOGLE_PROJECT_NUMBER = numero del progetto Google Cloud (non ID testuale)
 
Build: radice repository, Other, Node 22, Install Command `npm ci --ignore-scripts --prefix online && npm install --prefix drive-web --no-audit --no-fund`, Build Command `node scripts/build_drive_account.mjs`, Output Directory `dist/web`. I sette parametri sono obbligatori: una build senza configurazione fallisce, non sostituisce il sito funzionante.
GitHub Actions testa il codice e compila con parametri fittizi. L'artefatto CI NON è utilizzabile online. Le dipendenze Firebase/esbuild sono a versione diretta fissata; il package-lock del nuovo modulo deve essere generato/verificato in ambiente con accesso a npm prima della release.
 
## Migrazione e test obbligatori
Prima di aggiornare una PWA precedente, scarica un backup completo ZIP dalle Impostazioni della versione attuale. La nuova versione usa un namespace separato e non importa automaticamente l'archivio non autenticato. Il database locale precedente resta intatto. In beta apri l'account, scegli una cartella nuova, ripristina il ZIP e sincronizza. Non promuovere finché la migrazione non è provata.
Test su due browser/dispositivi: registrazione email e verifica, accesso Google, reset, uscita, isolamento tra due UID, selezione cartelle nuove/esistenti, scelta account Drive errato, token scaduto, riconoscimento archivio esistente, modifiche e allegati, recupero ZIP, riavvio offline, due modifiche concorrenti, backup giornaliero, aggiornamento PWA con finestre aperte. Verifica anche CSP e popup su iOS/Android. Sincronizzazione auto con app aperta, token valido e connessione: invia dopo 10 s, rileva aggiornamenti remoti; scaricamento della nuova versione remota richiede conferma per non cancellare modifiche non salvate. Non c'è sincronizzazione a browser chiuso. I conflitti multipli richiedono risoluzione manuale; nessuna cancellazione automatica delle revisioni, quindi consumo di quota Drive crescente.
 
APK Android e Desktop non sono ancora collegati a questo nuovo protocollo: non usare in contemporanea il vecchio client Drive con le cartelle beta. L'integrazione nativa richiede autenticazione nel browser di sistema.
 
Dopo build e test reali: integra su feat/web-pwa e verifica esito deploy Vercel e URL, seguendo docs/RELEASE_WEB.md.
