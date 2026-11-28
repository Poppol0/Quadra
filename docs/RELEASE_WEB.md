# Procedura standard di rilascio Quadra Web

Il branch di produzione web è feat/web-pwa. Il collegamento GitHub/Vercel risulta funzionante sul commit 84826f401f13299294ca47b7056288e51192e16e (stato Vercel success).
Per ogni aggiornamento Web: sviluppare su ramo separato, eseguire test e build, verificare migrazione e cache PWA, quindi integrare su feat/web-pwa; controllare il nuovo stato Vercel e verificare il sito effettivo. Non promuovere beta con configurazione mancante, errori o rischi di perdita dati. Se Vercel non distribuisce automaticamente, verificare Production Branch e integrazione Git. Non modificare main Desktop per effettuare un deploy Web. Nessun piano a pagamento senza autorizzazione.
