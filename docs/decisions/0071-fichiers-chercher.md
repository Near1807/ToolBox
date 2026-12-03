# ADR 0071 — Fichiers : chercher (noms, contenu lu à la demande, Ctrl+K) et aperçu revérifié

- Statut : accepté (v0.52.2, Expérimental)
- Suit : ADR 0070 (le scan en lecture seule)

## Contexte

La v0.52.2 permet de chercher dans les dossiers scannés : par nom, partout à la fois, et dans le contenu des dossiers où Thomas l'a allumé. Les règles de la v0.52.1 restent : **lecture seule** (rien n'est écrit dans ses dossiers), **porte unique vers le contenu** (`contentReadable`, `content.ts`), **jamais de téléchargement OneDrive**. Toute fonction qui agit seule est **éteinte par défaut**.

## Décisions

### 1. Les noms : une colonne normalisée, pas FTS5

- Colonne `name_key` de `fichiers__entries` (migration 3) : le nom décomposé (NFD), sans accents ni majuscules, ligatures dépliées (`nameKey`, `shared/search.ts`). Écrite par le scan à chaque ligne (insertion, mise à jour, déplacement).
- Une recherche = un `instr(name_key, mot) > 0` par mot (tous présents, dans n'importe quel ordre). Tri : le nom qui **commence** par le premier mot d'abord, puis le plus récent.
- **Pourquoi pas FTS5** : `unicode61` ne trouve que des **débuts** de mots (« thermo » ne trouve pas « Synthèse_Thermodynamique » si `_` n'est pas un séparateur, et jamais « modynamique ») ; le tokeniseur `trigram` exige 3 caractères et triple la taille de l'index. Un parcours de 50 000 noms courts reste bien sous la limite : **19,5 ms au pire** pour 50 000 entrées (sur la CI Windows chargée par la suite complète : voir le rapport v0.52.2) (test `search.test.ts`, limite demandée : 100 ms). La condition sur le dossier scanné est écrite `+e.root_id IN (…)` : sans elle, SQLite passe par l'index `(root_id, parent_rel)` et fait une lecture au hasard par ligne, 4 fois plus lent qu'une lecture de la table dans l'ordre (mesuré). Si les dossiers dépassent un jour quelques centaines de milliers d'entrées, un index `trigram` pourra être ajouté par une migration, sans changer l'API.
- Visibles : jamais une ligne supprimée (`deleted_at`), un lien, un dossier masqué par Thomas (`fichiers__hidden`) ni ce qu'il contient. Dossiers recréables, fichiers et dossiers cachés (attribut ou nom en point) : seulement avec « Afficher les dossiers cachés » (le même réglage que la vue du dossier). Filtres : famille de types (`kindFamilies()` de `shared/kinds.ts`), dossier scanné, dates de modification, taille. 200 résultats au plus (« précise la recherche »).

### 2. Le contenu : une tâche de fond, éteinte par défaut, dossier par dossier

- Colonne `read_content` de `fichiers__roots` (migration 3, défaut 0). Interrupteur « Lire aussi le contenu » sur la page et dans Réglages › Fichiers, un clic = `PUT /roots/:id/content`. Éteint = **aucune lecture** (espion `reads[]` du test).
- La lecture est une tâche du socle (`ctx.jobs`, type `read-content`, `resumable`, une seule à la fois). L'extraction passe par le pool existant (`extract-pool.ts` : **un** worker, `MAX_EXTRACT_MS` = 60 s, worker tué et recréé au-delà). Une courte pause entre deux fichiers (25 ms, `TOOLBOX_FICHIERS_READ_PAUSE_MS`) laisse la priorité au reste de l'app. Elle **attend** la fin d'un scan et **s'arrête** pendant « Mettre le suivi en pause » ; elle reprend à la fin du scan, à la fin de la pause, et quand le suivi change l'index. Les plus récemment modifiés d'abord.
- **La porte est vérifiée juste avant la lecture** (`ContentIndex.readOne`) : `contentReadable(chemin)` relit les attributs. Un fichier devenu « en ligne uniquement » depuis sa mise en file n'est pas lu (état `online-only`). Un test vérifie qu'il n'existe qu'**un seul** appel d'extraction dans `text-index.ts`, après `contentReadable`, et un seul `pool.run(` dans `searching.ts` (`tests/content-door.test.ts`).
- Types : ceux de `readable()` (PDF, Word, PowerPoint, Excel, OpenDocument, texte, Markdown, HTML, code). **Pas de reconnaissance de texte** (OCR) : une image ou un scan donne « pas de texte ».
- **Taille maximale : 50 Mo par fichier** (`MAX_READ_BYTES`). Un cours, un rapport ou un manuel en PDF fait rarement plus de 20 Mo ; au-delà, ce sont surtout des scans (sans texte), des exports ou des vidéos renommées. 50 Mo garde la mémoire du worker raisonnable (pdfjs charge le fichier entier) et la tâche courte. Au-delà : « Trop gros », listé, jamais lu.
- Incrémental : un fichier est relu seulement si sa taille ou sa date a changé (`fichiers__text_state.size / mtime_ms`), si un fichier « en ligne uniquement » est revenu sur le PC, ou si un « délai dépassé » date d'avant le démarrage de l'app (une nouvelle chance par démarrage, pas une boucle).
- Non lus, avec leur raison, sans arrêter la lecture : « Seulement sur OneDrive », « Trop gros », « Délai dépassé », « Protégé par mot de passe », « Illisible », « Pas de texte ». Listés sur la page (« Voir les fichiers non lus ») et comme problèmes de la tâche.
- Jauge « X fichiers lus sur Y » par dossier et au total, ce qui reste, et la carte de la tâche (`JobCard`).
- Le serveur répond pendant la lecture : pire réponse de `/api/health` **0,9 ms** pendant la lecture de 304 fichiers (`search-hub.test.ts`, limite demandée : 200 ms).

### 3. Le texte extrait : un index reconstructible, et MODULES.md §6

- Tables `fichiers__text` (FTS5, `unicode61 remove_diacritics 2`, colonnes `entry_id` et `part` non indexées, `body`) et `fichiers__text_state` (une ligne par fichier lu : taille, date, état, raison, plage de lignes `row_from` / `row_to`).
- **Le texte n'est pas une donnée de Thomas** : c'est une copie calculée du contenu de ses fichiers, qui restent la seule source. Comme `fichiers__problems` (v0.52.1), c'est un **cache** que la lecture peut refaire à tout moment à partir des fichiers.
- **Comment ses lignes sont remplacées** : relire un fichier remplace **ses propres lignes**, et seulement elles, en une transaction : `DELETE FROM fichiers__text WHERE rowid BETWEEN row_from AND row_to` (la plage notée dans son état), puis `INSERT` des nouvelles parties avec des `rowid` explicites, puis mise à jour de son état. Une erreur annule tout : l'ancien texte reste.
- **Pourquoi cela respecte §6** : §6 interdit de supprimer des **données de l'utilisateur** hors migration ou demande explicite. Ici, aucune donnée de Thomas n'est supprimée : ni un fichier (jamais touché), ni une ligne de l'index des fichiers (`fichiers__entries` garde `deleted_at`), ni un réglage. Seule la copie calculée d'un fichier est remplacée par une copie plus récente du **même** fichier, exactement comme un cache. Un fichier qui disparaît ou qui est masqué n'est pas effacé de l'index de texte : il sort des résultats, parce qu'une réponse n'est donnée que si l'état du texte correspond à la taille et à la date de la ligne, que la ligne n'est pas supprimée, visible, et que son dossier a la lecture allumée.
- Éteindre « Lire aussi le contenu » n'efface rien : les résultats de ce dossier disparaissent, et rallumer ne relit que ce qui a changé.

### 4. L'écran et Ctrl+K

- Un champ « Chercher » en haut de la page Fichiers (aussi la page `/m/fichiers/chercher?q=`). Les résultats par nom tout de suite, puis ceux du contenu avec leurs extraits (`MarkedText`) et la page d'un PDF. Un clic ouvre l'aperçu à la bonne page, le mot surligné (lecteurs PDF, Markdown, code). « Afficher dans le dossier » sélectionne le fichier dans la vue de son dossier.
- Fournisseur de Ctrl+K (`ctx.search.provide`, MODULES.md §5.18) : les noms, puis le contenu ; un résultat ouvre `/m/fichiers/chercher?q=…&open=<id>&page=N` ; « Tous les résultats » ouvre la page de recherche. Réponse en quelques millisecondes (1,9 ms dans l'app réelle).

### 5. Correction D : une adresse d'aperçu revérifiée à chaque requête

- **Problème (v0.52.1)** : l'adresse signée d'un aperçu (`mediaUrl`, servie par `/api/media`) était valable tant que le dossier était autorisé. Si OneDrive libérait l'espace d'un fichier après l'ouverture de l'aperçu, une nouvelle requête (une vidéo qui demande la suite par `Range`) aurait lu le fichier, donc déclenché son téléchargement.
- **Décision (socle)** : `ctx.files.allowMediaRoot(dir, { check })` accepte une vérification facultative, appelée **à chaque requête** sur un fichier de ce dossier, `Range` compris. Si elle répond non (ou lève une erreur), la route répond 409 « Ce fichier ne peut plus être lu sans le télécharger (OneDrive) », sans ouvrir le fichier. Fichiers la branche sur `contentReadable`. Générique : le socle ne connaît pas OneDrive, il appelle la vérification du module qui a autorisé le dossier. MODULES.md §5 (tableau de `ctx.files`).
- Test : aperçu ouvert (200, puis 206 avec `Range`), le fichier devient « en ligne uniquement », la même adresse répond 409 avec et sans `Range` ; un nouvel aperçu est refusé avec le message de l'écran.

## Limites connues

- **Fenêtre entre la vérification et la lecture** : la porte est vérifiée juste avant l'ouverture, mais OneDrive peut libérer l'espace dans les millisecondes qui suivent. Windows ne permet pas de verrouiller cet état. La fenêtre est réduite au minimum ; elle existait déjà pour l'aperçu.
- Le glisser-déposer d'un fichier depuis l'aperçu n'est pas concerné par la correction D (le fichier est donné à Windows, qui décide).
- Un fichier « en ligne uniquement » renommé dans l'Explorateur devient une nouvelle ligne (son identité n'est pas lue) : noté pour la v0.52.3, non corrigé ici. Son texte, s'il en avait un, sera relu sous le nouveau nom une fois sur le PC.
- Pas d'OCR, pas de recherche floue (fautes de frappe), pas de lecture des archives `.zip`.
