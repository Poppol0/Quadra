# Fase 2 — Quadra Web locale su Vercel

Questa fase pubblica soltanto il codice statico, non i dati finanziari. La PWA usa IndexedDB sul singolo browser. Non ha ancora un database remoto e non sincronizza con altri dispositivi. Non inserire dati reali prima del collaudo e mantenere backup ZIP esterni. Vercel Hobby è per uso personale non commerciale, soggetto ai limiti del piano.

## Account e progetto
1. Aprire https://vercel.com/signup e scegliere Hobby; collegare il proprio account GitHub.
2. In **Add New → Project → Import Git Repository**, selezionare `Poppol0/Quadra`. Se viene chiesto un URL, usare `https://github.com/Poppol0/Quadra`. Se il repository non compare, concedere all'integrazione Vercel per GitHub accesso a `Poppol0/Quadra`.
3. Impostare **Framework Preset** su `Other` e **Root Directory** sulla radice (`./`, valore predefinito). Usare Node.js `22.x`. I comandi sono già definiti in `vercel.json` sul ramo web. Se l'importazione richiede di inserirli manualmente, usare `npm ci --ignore-scripts --prefix online` per **Install Command**, `node scripts/build_target.mjs web` per **Build Command** e `dist/web` per **Output Directory**. Questa fase non richiede variabili di ambiente o secret.
4. In **Settings → Environments → Production → Branch Tracking** salvare `feat/web-pwa`. Se l'importazione di un nuovo progetto propone soltanto `main`, si può creare prima un progetto vuoto con `vercel project create quadra-web` dopo `vercel login`, quindi collegare il repository da **Settings → Git** e impostare il ramo di produzione.
5. Per avviare subito il primo deploy del ramo, aprire **Deployments → Create Deployment**, inserire `feat/web-pwa` nel campo **Git Reference** e confermare. Aprire il dominio HTTPS di produzione e verificare che `/`, `/manifest.webmanifest` e `/sw.js` rispondano con successo.

[Documentazione Vercel per importazione, riferimenti Git e ramo di produzione](https://vercel.com/docs/git)

## Installare
Chrome Android/Edge/Chrome desktop: menu Installa app/Aggiungi a schermata Home, se disponibile. iPhone: Safari > Condividi > Aggiungi alla schermata Home. Dopo il primo caricamento riuscito e l'installazione del service worker, verificare riapertura offline. I dati restano distinti per origine e profilo del browser; anteprime Vercel con URL diversi non condividono IndexedDB.

## Pipeline
L'integrazione Git nativa di Vercel ricompila il ramo di produzione a ogni push. Il workflow web-pwa.yml verifica la build e pubblica un artefatto CI, non distribuisce siti. Non servono VERCEL_TOKEN o service account se si usa l'integrazione nativa. vercel.json limita la distribuzione automatica ai rami web previsti; verificare il ramo di produzione nelle impostazioni. Non collegare ambienti di produzione a Firebase di test.
L'accesso tramite email e password è consigliato solo con l'archivio remoto nella fase 3: una schermata di login da sola non rende sincronizzato o protetto IndexedDB. Nessun dato viene inviato al server in questa fase.

## Limiti
I documenti sono locali. Gli allegati e le esportazioni vanno provati sui browser reali. I promemoria dipendono dal supporto del browser. La PWA non sostituisce il programma Go Desktop. Backup e ripristino ZIP sono la migrazione prevista.
