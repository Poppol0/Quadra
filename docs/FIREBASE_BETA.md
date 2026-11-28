# Fase 3 — Firebase Auth + Firestore Spark + Vercel
Stato: beta tecnica da collaudare, non integra automaticamente Desktop Go o l'APK offline. Nessun deploy e nessun progetto cloud creati. Le prove devono usare dati fittizi. Nessuna chiave privata nel repository.

## Configurazione Firebase (senza fatturazione)
1. Apri https://console.firebase.google.com/ e aggiungi un progetto: puoi scegliere il tuo progetto Google Cloud Quadra già esistente. Mantieni Spark, non attivare Blaze. Disabilita Analytics se non necessario.
2. Authentication > Get started > Sign-in method > Email/Password > Enable; Users > Add user, crea solo gli utenti di prova. L'app consente accesso, invio verifica email e reset password, non registrazione pubblica.
3. Firestore Database > Create database > Standard edition > production mode > regione europea a scelta (per esempio europe-west1), verifica la località prima di confermare.
4. Firestore > Rules: sostituisci le regole con firestore.rules di questo ramo e pubblicale. Non usare regole aperte.
5. Per ogni utente di test copia UID da Authentication > Users. In Firestore > Data crea raccolta allowedUsers, documento con ID esatto UID, campo enabled di tipo boolean true. Solo il proprietario del progetto lo crea in console; nessun client può autoabilitarsi.
6. Project settings > General > Your apps > Web (icona </>) > Register app Quadra Web. Non attivare Firebase Hosting. Copia i valori apiKey, authDomain, projectId e appId. Non scaricare una chiave service account.

## Vercel
Configura la production branch feat/cloud-firebase soltanto dopo i test. Root Directory radice; framework Other; Node.js 22; Install Command npm ci --ignore-scripts --prefix online && npm install --prefix cloud --no-audit --no-fund; Build Command node scripts/build_cloud.mjs; Output Directory dist/cloud. Il file vercel.json del ramo contiene questi valori.
Settings > Environment Variables (Production, oppure Preview con un progetto Firebase separato):
- QUADRA_FIREBASE_API_KEY = apiKey
- QUADRA_FIREBASE_AUTH_DOMAIN = authDomain
- QUADRA_FIREBASE_PROJECT_ID = projectId
- QUADRA_FIREBASE_APP_ID = appId
Sono parametri pubblici dell'SDK web, non password o segreti. Nessun Firebase Admin SDK, service account, VERCEL_TOKEN o client secret richiesto.
In Firebase Authentication > Settings > Authorized domains aggiungi il dominio Vercel effettivo. Non autorizzare domini estranei. Redeploy. Accesso email/password: prima verifica email, poi UID presente in allowedUsers.
L'integrazione Git Vercel gestisce la compilazione ad ogni push autorizzato. GitHub Actions verifica separatamente la build con config fittizia; non distribuisce applicazioni e non pubblica il database. Controlla i risultati CI prima di promuovere il ramo. Non collegare anteprime alla produzione.

## Dati e CRUD
Namespace per UID; metadati e revisione in users/{uid}/archive/meta, un documento per record in users/{uid}/records/{collection~id}. Creazione, modifica e cancellazione sono differenze tra snapshot, non riscrittura dell'intero ZIP. Transazione con revisione confrontata prima del commit. Quando la revisione non cambia, la base locale evita riletture dell'intero archivio. Modifiche locali dopo salvataggio vengono accodate per la sincronizzazione; se fallisce, rimangono in IndexedDB e lo stato segnala il problema. Non c'è fusione automatica: in caso di divergenza scegliere esplicitamente copia cloud o locale, con checkpoint. Il modello non supporta migrazione iniziale oltre 450 modifiche atomiche: nessuna scrittura parziale; serve un importatore dedicato. Gli account separati hanno archivi separati, non ancora condivisione familiare fra UID. Sessione browser, login online richiesto all'avvio; cache locale per UID non cifrata a livello applicativo. Le regole isolano gli UID verificati e autorizzati ma non sostituiscono la validazione contabile completa sul server. 
Firebase Storage non è disponibile su Spark: niente foto/PDF nella beta cloud. Le API rifiutano il salvataggio di riferimenti ad allegati e l'importazione di ZIP con documenti. Conservare originali e backup completi nell'edizione locale. Non convertire binari in documenti Firestore.

## Collaudo obbligatorio
Due account di prova, uno non autorizzato; verificare email, autorizzazione, isolamento incrociato con regole reali (anche richieste dirette), login/reset/logout, nuovo movimento/modifica/eliminazione su due dispositivi, aggiornamenti simultanei e revisione, perdita rete e ripresa, ZIP, installazione PWA. Verificare quote, risorse e CSP nel browser reale. Non usare dati reali prima di avere eseguito tali prove. Non attivare fatturazione senza esplicita decisione.
