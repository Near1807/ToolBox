# ADR 0074 — Fichiers : déplacer sans écrasement possible, ranger les Téléchargements

- Statut : accepté (v0.53.1, Expérimental)
- Suit : ADR 0073 (agir), ADR 0060 (surveillance des Téléchargements, désactivée par défaut), ADR 0059 (fichiers envoyés par Windows), ADR 0070 §6 (porte unique vers le contenu)

## Contexte

Le rapport v0.53.0 (§9) signalait une course : ToolBox vérifiait que le nom d'arrivée était libre, puis appelait `fs.rename`. Sous Windows, `fs.rename` appelle `MoveFileExW` **avec** `MOVEFILE_REPLACE_EXISTING` : si un autre programme créait ce nom entre la vérification et le déplacement, son fichier était remplacé. Thomas veut aussi ranger ses nouveaux téléchargements d'un clic, avec un dossier proposé, et que le clic droit « Ranger dans ToolBox » ouvre la même fenêtre.

## Décisions

### 1. Le déplacement refuse lui-même d'écraser (`backend/move.ts`)

- **Windows** : `MoveFileExW(from, to, 0)`, **sans aucun drapeau**. Sans `MOVEFILE_REPLACE_EXISTING`, le système refuse si la destination existe (`ERROR_ALREADY_EXISTS` / `ERROR_FILE_EXISTS`), pour un fichier comme pour un dossier, de façon atomique. Sans `MOVEFILE_COPY_ALLOWED`, il ne copie jamais : un autre volume échoue (`ERROR_NOT_SAME_DEVICE`).
- Appelé par **P/Invoke depuis un PowerShell gardé ouvert** (`Add-Type`, une ligne `de\tvers` par déplacement, réponse = numéro d'erreur Win32), comme la lecture des attributs (`attributes.ts`). Aucune dépendance native ajoutée : un module N-API pour un seul appel système aurait demandé un binaire précompilé de plus à empaqueter et à vérifier (`check:native`). Le processus s'arrête après 60 s sans demande ; le premier appel compile le P/Invoke (quelques secondes).
- Chemins passés avec le préfixe `\\?\` (et `\\?\UNC\`) : chemins longs acceptés.
- **Identité gardée** : un renommage sur le même volume ne change que l'entrée du dossier ; le `file_id` reste le même (vérifié par le test) et un fichier OneDrive « en ligne uniquement » n'est pas téléchargé (rien n'est lu).
- **Majuscules seules** (« cours.pdf » → « Cours.pdf ») : c'est la même entrée pour Windows ; fait directement, ou, si Windows répond « existe », par un nom temporaire libre `.toolbox-renommage-…` puis le nom voulu (retour au nom d'origine si la seconde étape échoue).
- **Ailleurs** (Linux : tests, développement) : un fichier par `link()` puis `unlink()` (`link` refuse une destination existante, de façon atomique) ; un dossier après une vérification (limite documentée : ToolBox tourne sous Windows).
- La vérification préalable (« le nom est-il libre ? ») reste, pour le message clair et « nom (2) » ; la garantie, c'est l'opération elle-même. Toutes les actions de la v0.53.0 (renommer, déplacer, remettre en place, Annuler) et le rangement passent par `FileActions.mover`.
- Code d'erreur → message : `codeOfWin32` (EEXIST → « déjà pris », EXDEV, EBUSY, EPERM, ENOENT).

### 2. Téléchargements : surveillance éteinte par défaut (`backend/downloads.ts`)

- Réglage caché `watchDownloads` (`false`), allumé par Réglages › Fichiers › « Proposer de ranger mes téléchargements ». Éteint, **le dossier n'est jamais lu** (espion `downloadReads`, testé).
- Dossier : `ctx.files.knownFolder('downloads')` (redirection comprise) ; le choix libre de l'ancien Coffre est retiré.
- Inchangé depuis l'ADR 0060 : seuls les fichiers arrivés après l'activation, téléchargements en cours ignorés, fichier compté une fois stable (taille et date inchangées 3 s).
- Empreinte et marque « Mark of the Web » (flux `:Zone.Identifier`, métadonnée) lues **seulement par la porte `looseReadable`** de `content.ts`, équivalente à `contentReadable` pour un fichier hors des dossiers scannés : un vrai fichier (jamais un lien), jamais « en ligne uniquement » (attributs lus en direct dans l'énumération du dossier). `downloads.ts` et `tidy.ts` sont ajoutés au test de la porte unique.
- Pendant la surveillance, le dossier Téléchargements est autorisé par `allowMediaRoot` (vérification `looseReadable` à chaque requête), pour que la Corbeille d'un doublon passe par `trashUnderMediaRoot`.
- Notification Windows seulement si `notifyDownloads` est allumé (éteint par défaut).
- Migration 6 : `fichiers__downloads` (état de chaque fichier suivi) et `fichiers__rules` (règles apprises, une ligne par type + clé + valeur, avec confirmations et corrections).

### 3. Propositions (`shared/tidy.ts`, pures) : rien n'est écrit

- Ordre : règles apprises (site → dossier, puis mot du nom → dossier, `shared/learn.ts`) ; puis `deduce.ts` (cours de l'Agenda : nom ou code dans le nom du fichier ; dossier dont le nom est dans le nom du fichier). Un site seul ne propose rien tant qu'une règle n'est pas sûre (confirmée 2 fois, juste au moins 2 fois sur 3) : « après deux rangements du même site vers le même dossier, le troisième est proposé ».
- Seulement un dossier **qui existe** ; un cours sans dossier donne l'étiquette « Cours », pas de dossier. Aucun indice : aucune proposition.
- Étiquettes proposées (`deduce.ts`, nature apprise) affichées en pointillé, acceptées une par une ; seules les acceptées sont posées sur le fichier rangé.
- Doublon : si un fichier de même taille du dossier proposé a la même empreinte (lue par `contentReadable`), l'écran le dit et propose « Mettre ce téléchargement à la Corbeille » (clic + confirmation, Corbeille de Windows, « Annuler »). Jamais de suppression seule.

### 4. Ranger = une action de `actions.ts` (`tidyIn`, type `tidy`)

- Même interrupteur que la v0.53.0 (éteint : 403, la page l'explique et mène aux Réglages).
- Source : seulement un chemin que l'écran montre dans « À ranger » (téléchargement en attente, ou fichier du lot reçu) ; un autre chemin est refusé. Un fichier seulement (un dossier : « Déplacer vers… » une fois dans un dossier scanné). Refusés : déjà dans un dossier scanné, disque amovible, lien, **autre volume que l'arrivée** (« la copie vérifiée arrivera avec la version 0.54.0 »).
- Arrivée : un dossier scanné, mêmes refus qu'en v0.53.0 (racine permise comme arrivée, masqué, recréable, `.git`, lien, système, amovible).
- Tout ou rien : un échec remet ceux déjà rangés. Nom pris : « nom (2) » seulement après confirmation.
- Index : une nouvelle ligne (identité Windows) dans la même transaction que le journal ; `from_root` vide, `from_rel` = chemin d'origine.
- **Annuler** : retour à l'endroit d'origine sous le nom d'origine ; nom pris : refus avec la raison, ou « nom (2) » après confirmation (`POST /actions/:id/undo { numbered: true }`). La ligne d'index et les étiquettes posées au rangement sont marquées supprimées (logiquement) ; le téléchargement réapparaît dans « À ranger ».
- Apprentissage : chaque rangement confirme la règle (site, mots, nature) du dossier choisi et corrige les autres valeurs de la même clé.

### 5. Clic droit Windows (`ctx.ui.receiveFiles`)

- Le lot ouvre `a-ranger?batch=<id>` : la même fenêtre, les mêmes propositions et refus. Le lot est gardé 24 h en mémoire (rien n'est écrit). Un fichier d'un disque amovible ou d'un autre volume que les dossiers scannés est affiché avec la raison ; rien n'est fait.

## Conséquences

- Plus aucune course possible entre la vérification et le déplacement sous Windows (CI Windows : fichier et dossier réels créés juste avant le déplacement).
- Un PowerShell de plus, lancé seulement au premier déplacement.
- Le rangement entre deux volumes attend la copie résiliente (v0.54.0).
