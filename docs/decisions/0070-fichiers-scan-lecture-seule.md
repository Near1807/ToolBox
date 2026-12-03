# ADR 0070 — Fichiers : le scan en lecture seule (OneDrive, identité Windows, suivi des changements)

- Statut : accepté (v0.52.1, Expérimental)
- Suit : ADR 0069 (Fichiers remplace le Coffre)

## Contexte

La v0.52.1 parcourt les dossiers scannés (Documents et Bureau par défaut) et les montre : arbre, carte, vue d'un dossier, aperçus, ouvrir. Deux exigences de Thomas encadrent tout :

- **Lecture seule** : rien n'est écrit, déplacé, renommé ni supprimé dans ses dossiers ; aucun fichier caché, cache ou `desktop.ini`. Tout ce que ToolBox sait est dans sa base.
- **OneDrive** : ne jamais déclencher le téléchargement d'un fichier « en ligne uniquement ». Documents ou Bureau redirigés dans OneDrive sont le cas normal. Le scan lit les noms, tailles, dates et attributs, jamais le contenu.

## Décisions

1. **Le scan est une tâche de fond du socle** (`ctx.jobs`, type `scan`, `resumable`). Progression en dossiers, « Annuler », point de reprise : l'identifiant du scan (`scanId`). Chaque dossier lu par ce scan est marqué (`listed_scan`). Une reprise après un redémarrage saute les dossiers déjà lus. Les lignes sont rangées par chemin (index unique `root_id, rel`), donc jamais en double. Écritures par transactions de 500 lignes au plus, `setImmediate` entre deux. `lstat` en parallèle (16) sur le pool de libuv : le serveur répond pendant le scan (50 000 fichiers : pire réponse de `/api/health` 8 ms, mesurée par le test).
2. **Rien n'est lu du contenu.** Le scan applique les règles de `walk.ts` sur les **noms** : dossiers recréables et cachés (`node_modules`, `.git`, `build` dans un projet…) notés mais jamais parcourus ; fichiers système ignorés ; projets reconnus à leurs marqueurs. Les `.gitignore` (`exclusions.ts`) **ne sont pas lus par le scan** : ce serait lire un contenu (et, dans OneDrive, peut-être télécharger). Ils serviront à la sauvegarde (v0.54), à travers la porte unique.
3. **Liens et jonctions jamais suivis** (`lstat`, jamais `stat`). Ils sont notés dans le dossier et listés dans « Problèmes ». Pas de boucle, pas de sortie du dossier scanné.
4. **Identité Windows** : `lstat(…, { bigint: true })` donne `ino` = numéro de fichier NTFS (64 bits, numéro de séquence compris) et `dev` = numéro de série du volume, gardés en texte (`file_id`, `volume`).
   - **Stable** quand on renomme ou déplace un fichier dans le même volume (vérifié sur Windows par la CI : `tests/attributes-windows.test.ts`).
   - **Change** pour une copie, un déplacement vers un autre volume, et un programme qui enregistre en écrivant un nouveau fichier puis en le renommant. Dans ce cas, le chemin l'emporte : même chemin = même ligne.
   - Sous NTFS, un numéro libéré revient avec un autre numéro de séquence, donc un autre identifiant. Sous Linux (tests), un inode peut être réutilisé tout de suite.
   - Un nom nouveau dont l'identité est celle d'une ligne disparue (ou dont l'ancien chemin n'existe plus) **reprend cette ligne** : même `id`, descendants compris pour un dossier. Les étiquettes de la v0.52.3 suivront ainsi un renommage fait dans l'Explorateur.
   - ReFS (identifiants de 128 bits) est tronqué par Node. Ce n'est pas le cas de Thomas (NTFS).
5. **OneDrive : les attributs viennent de l'énumération du dossier, jamais du fichier.**
   - Méthode : **un processus PowerShell** (5.1, livré avec Windows 10 et 11), gardé ouvert pendant le scan (fermé 30 s après la dernière question). On lui donne un dossier à la fois sur son entrée standard. Il le liste avec `DirectoryInfo.EnumerateFileSystemInfos()`. .NET remplit `Name`, `Attributes`, `Length` et `LastWriteTime` à partir des données de `FindFirstFile` / `FindNextFile`, **sans ouvrir aucune entrée**. Ces propriétés ne sont pas relues ensuite (pas de `Refresh`). Il répond une ligne par entrée, séparée par des tabulations : Windows interdit les caractères de contrôle dans un nom. Chemins longs : préfixe `\\?\`. Délai maximal par dossier.
   - Utilisée **seulement pour les dossiers dans OneDrive** (`oneDriveOf` de `places.ts`). Ailleurs, aucun fichier n'est un espace réservé, et `readdir` + `lstat` suffisent.
   - « En ligne uniquement » = `RECALL_ON_DATA_ACCESS` (0x400000), `RECALL_ON_OPEN` (0x40000) ou `OFFLINE` (0x1000). Un tel fichier n'est **jamais `lstat`é**. Sa taille et sa date sont celles de l'énumération ; son identité n'est pas lue (elle le sera quand il sera sur le PC).
   - Un fichier de OneDrive présent sur le PC (aucun de ces bits) est `lstat`é : ouverture sans accès aux données, qui ne rappelle rien. OneDrive rappelle à la lecture des données ; `RECALL_ON_OPEN` est écarté.
   - Un dossier de OneDrive pas encore « peuplé » est quand même listé. OneDrive peut alors aller chercher **la liste** (des noms), jamais le contenu d'un fichier, comme l'Explorateur.
   - Écartés :
     - `fs.stat` par fichier : il ouvre un descripteur, et libuv rouvre un point d'analyse non-lien sans `FILE_FLAG_OPEN_REPARSE_POINT` ; avec `RECALL_ON_OPEN`, cela rappellerait le fichier.
     - `attrib` : un processus par fichier.
     - `cmd /c dir` : pas d'attributs numériques.
     - Un module natif (`NtQueryDirectoryFile`) : nouvelle dépendance native à compiler et à signer, refusée sans nécessité.
     - `Get-ChildItem` : même source, plus lent.
   - **Aucune nouvelle dépendance.**
   - Les tests utilisent un lecteur injecté (`TOOLBOX_FICHIERS_FAKE_ONLINE`) qui marque des fichiers « en ligne uniquement ». Un espion vérifie que le scan ne demande rien sur eux.
   - **Non testé en réel sur un vrai OneDrive** : à vérifier sur le PC de Thomas (le nuage doit rester après le scan et les aperçus).
6. **Une seule porte vers le contenu : `contentReadable(path)`** (`backend/content.ts`).
   - Elle vérifie qu'on est dans un dossier scanné et pas masqué, puis relit **en direct** les attributs de l'entrée dans l'énumération de son dossier (OneDrive), puis `lstat` (pas un lien, un fichier).
   - Tout ce qui lit un fichier ou le donne à un programme passe par elle : l'URL d'un aperçu (signée pour ce seul fichier, après le oui), « Ouvrir » (application de Windows, VS Code), la lecture du texte.
   - Un test vérifie que le code du scan et des routes n'appelle aucune lecture lui-même (`tests/content-door.test.ts`).
   - Un fichier « en ligne uniquement » n'a pas d'aperçu : « Ce fichier est seulement sur OneDrive. L'ouvrir le téléchargera ». « Ouvrir quand même » le **donne à Windows**, qui le télécharge ; ToolBox ne le lit jamais.
   - Un fichier de code ne va jamais à l'application de Windows (il pourrait s'exécuter) : VS Code ou l'aperçu. Un programme n'est ouvert qu'après la question qui le nomme.
7. **Incrémental.**
   - « Rapide » : un dossier dont la date n'a pas changé n'est pas relu. Sous NTFS, la date d'un dossier change quand une entrée y est ajoutée, supprimée ou renommée, pas quand le contenu d'un fichier change.
   - « Complet » : tout est relu et comparé. On n'écrit que ce qui a changé.
   - Une entrée disparue reçoit `deleted_at` (descendants compris), jamais oubliée d'un coup ; si elle revient, c'est la même ligne.
   - Un dossier qu'on ne peut pas lire garde ses entrées.
   - Un dossier scanné introuvable est signalé « Introuvable », ses données gardées.
   - Au démarrage : scan rapide, ou complet si le dernier complet a plus de 24 h. Chaque heure, un complet pour un dossier dont le dernier date de plus de 24 h.
8. **Suivi des changements** : `fs.watch` récursif par dossier scanné (ReadDirectoryChangesW).
   - Événements regroupés 1,5 s ; seuls les dossiers concernés sont relus (un seul niveau). Un nouveau sous-dossier est scanné dans une tâche.
   - Changements dans un dossier recréable ou caché (`.git`, `node_modules`) ignorés.
   - Événement sans nom (tampon de Windows débordé) ou erreur du suivi : scan rapide du dossier entier. Après une erreur, le suivi redémarre 5 s plus tard.
   - Réglage **« Mettre le suivi en pause »** (Réglages › Fichiers) : arrête le suivi, le scan au démarrage et le scan quotidien. « Scanner maintenant » reste.
   - Le suivi fait partie du modèle validé par Thomas ; il est **actif par défaut**, visible sur la page (« Suivi des changements : actif » / « Suivi en pause ») et à arrêter d'un clic.
9. **Problèmes** (`fichiers__problems`, recalculés à chaque lecture d'un dossier, comme un cache) : chemin de plus de 260 caractères (indexé quand même), nom refusé par Windows, accès refusé, lien ou jonction, dossier qui ne répond pas (15 s), erreur de lecture. Aucun n'arrête le scan.
10. **« Ne pas afficher ni scanner »** (`fichiers__hidden`, suppression logique) : sur un dossier (clic droit, avec « Annuler ») ou dans Réglages › Fichiers › Dossiers masqués. Le dossier est masqué partout et n'est plus scanné. « Afficher les dossiers cachés » sur la page montre les dossiers masqués, recréables et cachés.

## Conséquences

- Migration 2 de Fichiers : `fichiers__entries`, `fichiers__problems`, `fichiers__scans`, `fichiers__hidden`. Aucune donnée existante touchée.
- Aucune API du socle ajoutée. `ctx.files.allowMediaRoot` sert aux dossiers scannés ; l'URL d'un aperçu reste signée fichier par fichier, et seulement après `contentReadable`.
- PowerShell est requis pour les dossiers dans OneDrive. Sans lui, les dossiers OneDrive sont signalés en erreur dans « Problèmes » ; rien n'est lu.
- Limite : en mode rapide, la taille d'un fichier modifié sans que son dossier change n'est vue que par le suivi des changements ou le scan complet quotidien.
