# Procedura standard di rilascio Quadra Web

Il branch di produzione web è feat/web-pwa. Il collegamento GitHub/Vercel risulta funzionante sul commit 84826f401f13299294ca47b7056288e51192e16e (stato Vercel success).
Per ogni aggiornamento Web: sviluppare su ramo separato, eseguire test e build, verificare migrazione e cache PWA, quindi integrare su feat/web-pwa; controllare il nuovo stato Vercel e verificare il sito effettivo. Non promuovere beta con configurazione mancante, errori o rischi di perdita dati. Se Vercel non distribuisce automaticamente, verificare Production Branch e integrazione Git. Non modificare main Desktop per effettuare un deploy Web. Nessun piano a pagamento senza autorizzazione.

## Rilascio di collaudo (Account + Drive)
La produzione ospita temporaneamente due build: `/` conserva la PWA locale esistente; `/beta/index.html` apre la PWA Account + Drive separata, con manifest, asset, service worker e cache dedicati. La beta usa le stesse sette variabili Production e lo stesso dominio OAuth autorizzato. Usare esclusivamente dati fittizi, due cartelle Drive nuove, account di prova; non importare dati reali finché il collaudo non è superato. Nessun accesso ai vecchi IndexedDB senza autenticazione. Non promuovere la beta alla radice senza test reali e migrazione verificata.
