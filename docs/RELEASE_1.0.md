# Quadra 1.0

Data preparazione: 5 dicembre 2026.

Prima versione per uso familiare: Firestore con sincronizzazione incrementale, inviti/revoche e riattivazione; Drive per allegati cifrati e backup JSON privati. Compressione foto; PDF originali. Quote gratuite Spark, nessuna fatturazione aggiunta. Nessuna migrazione o cancellazione automatica dei dati Beta. Identificatori e struttura Firestore invariati per recuperare lo stesso spazio con il medesimo account. I backup JSON contengono riferimenti e chiavi, non i binari: esportare periodicamente lo ZIP completo. Il ripristino automatico nel cloud non è abilitato. Backup automatico solo con Quadra aperto e token Drive valido. Ricollegare Drive se l'autorizzazione scade. Le copie già scaricate da un collaboratore non sono revocabili.

Build: `node scripts/build_drive_account.mjs --release`. Collaudo browser usa build alla radice ed emulatori Firebase con Drive simulato. Il ramo feat/family-access resta disponibile come riferimento del collaudo reale; non modificare regole Firestore già pubblicate (identiche al ramo collaudato). Prima pubblicazione di produzione solo dopo successo dei controlli; usare commit esatto. Al nuovo dominio accedere con lo stesso account, selezionare Archivio familiare cloud e lo spazio esistente; non creare un nuovo spazio. Ricollegare le cartelle Drive già configurate.
