# Fase 2 — Quadra Web locale su Vercel

Questa fase pubblica soltanto il codice statico, non i dati finanziari. La PWA usa IndexedDB sul singolo browser. Non ha ancora un database remoto e non sincronizza con altri dispositivi. Non inserire dati reali prima del collaudo e mantenere backup ZIP esterni. Vercel Hobby è per uso personale non commerciale, soggetto ai limiti del piano.

## Account e progetto
1. Aprire https://vercel.com/signup e scegliere Hobby; collegare il proprio account GitHub.
2. Add New > Project > Import Git Repository > Poppol0/Quadra. Concedere accesso solo a questo repository.
3. Prima di Deploy configurare la production branch feat/web-pwa (Project Settings > Git o Environments > Production, secondo l'interfaccia); se la prima importazione mostra main senza impostazioni, non distribuire main: selezionare il ramo web appena disponibile o importare inizialmente la versione web con il flusso di Vercel per un branch.
4. Framework Other, Root Directory radice del repository, Node.js 22.x. Install Command npm ci --ignore-scripts --prefix online. Build Command node scripts/build_target.mjs web. Output Directory dist/web. vercel.json contiene questi valori. Nessuna variabile o secret richiesti per questa fase.
5. Deploy; aprire l'URL HTTPS assegnato da Vercel. Controllare che manifest.webmanifest e sw.js rispondano con successo. Non utilizzare URL di sottocartella.

## Installare
Chrome Android/Edge/Chrome desktop: menu Installa app/Aggiungi a schermata Home, se disponibile. iPhone: Safari > Condividi > Aggiungi alla schermata Home. Dopo il primo caricamento riuscito e l'installazione del service worker, verificare riapertura offline. I dati restano distinti per origine e profilo del browser; anteprime Vercel con URL diversi non condividono IndexedDB.

## Pipeline
L'integrazione Git nativa di Vercel ricompila il ramo di produzione a ogni push. Il workflow web-pwa.yml verifica la build e pubblica un artefatto CI, non distribuisce siti. Non servono VERCEL_TOKEN o service account se si usa l'integrazione nativa. vercel.json limita la distribuzione automatica ai rami web previsti; verificare il ramo di produzione nelle impostazioni. Non collegare ambienti di produzione a Firebase di test.
L'accesso tramite email e password è consigliato solo con l'archivio remoto nella fase 3: una schermata di login da sola non rende sincronizzato o protetto IndexedDB. Nessun dato viene inviato al server in questa fase.

## Limiti
I documenti sono locali. Gli allegati e le esportazioni vanno provati sui browser reali. I promemoria dipendono dal supporto del browser. La PWA non sostituisce il programma Go Desktop. Backup e ripristino ZIP sono la migrazione prevista.
