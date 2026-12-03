# Fichiers (`fichiers`, Expérimental)

ToolBox comme **interface sur les vrais dossiers du PC, là où ils sont** : scan, arbre, carte, recherche, étiquettes, aperçus. **Rien n'est jamais déplacé ni copié dans ToolBox.** Remplace le Coffre (retiré en v0.52.0). ADR 0069.

PC seulement (`PC_ONLY_MODULES`). Pas de synchro : les chemins sont ceux de ce PC (les tables gardent quand même UUID, dates et `deleted_at`).

## v0.52.0 : le socle

- **Réglages › Fichiers › Dossiers scannés** (`settingsPanel`, `backend/places.ts`) : Documents et Bureau par défaut, là où Windows les met (`ctx.files.knownFolder`, redirection OneDrive comprise), semés une seule fois (une liste vidée reste vide). Ajouter… (sélecteur de dossier), Retirer (suppression logique, « Annuler »), Monter / Descendre. Refus, dans cet ordre : dossier réseau, chemin incomplet, inexistant, pas un dossier, **disque amovible** (PowerShell `Get-Volume` / `Get-Disk`, bus USB / SD / MMC / 1394, en lecture seule, 5 s au plus ; C: jamais), déjà dans la liste, inclus dans un dossier listé, contenant un dossier listé. **OneDrive** signalé (variables `OneDrive*`, registre `HKCU\Software\Microsoft\OneDrive\Accounts` en lecture) ; rien n'est téléchargé. **Aucun scan** : la page le dit (v0.52.1).
- **Ce que le Coffre a laissé** (`backend/legacy.ts`) : le dossier des copies, renommé `coffre-ancien-<date>` par le socle (`ctx.files.legacyFolders()`), affiché avec sa taille (mesurée en arrière-plan) ; « Ouvrir le dossier » ; « Supprimer définitivement… » = **Corbeille de Windows** après une confirmation qui dit la taille. Un ancien disque `ToolBox-Coffre` (lignes de `coffre__disks` copiées par la migration 1, retrouvé par son fichier d'identité en lecture seule) : « Renommer en `ToolBox-Coffre-ancien-<date>` », seulement sur clic confirmé, un seul renommage. Un disque sans `ToolBox-Coffre` n'est jamais écrit.
- **Fichiers reçus de Windows** (clic droit « Ranger dans ToolBox », « Envoyer vers ») : page `recus/<lot>`, message clair, rien n'est fait (le rangement revient en v0.53.1).
- Route `POST /probe/text` : lit le texte d'un fichier du **dossier temporaire** seulement (auto-test du build : pdf.js et le worker hors de l'asar). Lecture seule.

## v0.52.1 : scanner et voir (lecture seule, ADR 0070)

Rien n'est écrit, déplacé, renommé ni supprimé dans les dossiers scannés ; aucun fichier caché ni cache n'y est créé. Tout ce que ToolBox sait est dans sa base.

- **Scan** (`backend/scan.ts`, tâche `scan` dans `backend/scanning.ts`) : `readdir` + `lstat` (bigint, jamais `stat`), règles de `walk.ts` sur les noms (dossiers recréables et cachés notés, jamais parcourus ; projets reconnus), liens et jonctions jamais suivis. Reprise par `listed_scan` (= identifiant du scan) ; écriture seulement de ce qui a changé ; disparus → `deleted_at` (descendants compris) ; identité `file_id` + `volume` (un renommage reprend la ligne). Modes « rapide » (dossier dont la date n'a pas changé sauté) et « complet ». `.gitignore` non lu (ce serait lire un contenu).
- **OneDrive** (`backend/attributes.ts`) : pour un dossier dans OneDrive, un PowerShell persistant liste le dossier (`EnumerateFileSystemInfos`, données de `FindFirstFile`, aucun fichier ouvert). « En ligne uniquement » (`RECALL_ON_DATA_ACCESS`, `RECALL_ON_OPEN`, `OFFLINE`) → jamais `lstat`é.
- **Porte unique vers le contenu** (`backend/content.ts`, `ContentGuard.contentReadable`) : dans un dossier scanné, pas masqué, attributs relus en direct, pas un lien, un fichier. Seule à signer l'URL d'un aperçu, à ouvrir un fichier, à lire du texte. `tests/content-door.test.ts` vérifie qu'aucun autre fichier du backend ne lit de contenu.
- **Suivi** (`backend/watch.ts`) : `fs.watch` récursif par dossier, 1,5 s de regroupement, dossiers concernés relus ; signal perdu → scan rapide. Scan rapide au démarrage, complet si le dernier a plus de 24 h (vérifié chaque heure). Réglage `paused` « Mettre le suivi en pause » : arrête le suivi et ces scans automatiques ; « Scanner maintenant » reste.
- **Écran** (`frontend/ScanPanel.tsx`, `Explorer.tsx`) : état du scan (jauge, Annuler, Problèmes), arbre, carte (arrêtée aux projets), vue d'un dossier virtualisée et triable, fil d'Ariane, aperçus (`ReaderView`), Ouvrir (`open-rules.ts` : code dans VS Code, programme après confirmation, fichier seulement sur OneDrive : « Ouvrir quand même »), Afficher dans l'Explorateur. Menu contextuel sans action qui modifie un fichier ; « Ne pas afficher ni scanner » (Annuler) ; case « Afficher les dossiers cachés ». Réglages › Fichiers › Dossiers masqués.

Routes (préfixe `/api/m/fichiers`) : `GET/POST /scan`, `GET /problems`, `GET /tree`, `GET /folder?root&rel&hidden`, `GET /entries/:id/preview`, `POST /entries/:id/open` (`runnable`, `download`, `vscode`), `POST /entries/:id/reveal`, `GET/POST /hidden`, `DELETE /hidden/:id`, `GET /tools`.

Variables d'environnement de test : `TOOLBOX_FICHIERS_NO_AUTO=1` (aucun scan ni suivi automatique), `TOOLBOX_FICHIERS_FAKE_ONLINE` (expression : fichiers simulés « en ligne uniquement »), `TOOLBOX_FICHIERS_DIR_TIMEOUT_MS`, `TOOLBOX_FICHIERS_DEBOUNCE_MS`.

## Tables

| Table                    | Contenu                                                                                                                                              |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fichiers__roots`        | Dossiers scannés : chemin, position, source (`documents`, `desktop`, `chosen`), `deleted_at`                                                         |
| `fichiers__legacy_disks` | Disques connus de l'ancien Coffre : identité, chemin relatif, dernier chemin, renommé où/quand                                                       |
| `fichiers__entries`      | Entrées scannées : dossier scanné, chemin relatif, taille, date, attributs, en ligne uniquement, lien, identité, projet, `listed_scan`, `deleted_at` |
| `fichiers__problems`     | Problèmes du dernier passage sur chaque dossier (recalculés : un cache)                                                                              |
| `fichiers__scans`        | Par dossier scanné : dernier scan, dernier complet, introuvable, erreur                                                                              |
| `fichiers__hidden`       | « Ne pas afficher ni scanner » (suppression logique)                                                                                                 |

## Code déplacé du Coffre (branché en v0.52.1 : `walk.ts` (règles des noms), `open.ts`, `open-rules.ts`, lecteurs, carte, arbre, `extract-pool` pour la sonde ; le reste pas encore)

Renommé `coffre` → `fichiers` sans changer son comportement ; compile et ses tests passent. Variables d'environnement de test : `TOOLBOX_FICHIERS_*` (anciennement `TOOLBOX_COFFRE_*`).

| Fichier (dans `modules/fichiers/`)                                                                                         | Ce qu'il fait                                                                                                                       | Pour quand           |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `backend/walk.ts`                                                                                                          | Parcours d'un dossier : dépendances et caches écartés avant de compter, budget de temps, projets reconnus                           | scan (v0.52.1)       |
| `backend/exclusions.ts`                                                                                                    | Liste par défaut + `.gitignore` (bibliothèque `ignore`) + choix ; `.git` jamais exclu                                               | scan, sauvegarde     |
| `backend/git.ts`                                                                                                           | Branche, dernier commit, verrou, modifications non commitées : lus dans `.git`, aucune commande                                     | projets (v0.53.0)    |
| `backend/inner.ts`                                                                                                         | Index des fichiers d'une racine (généralisé : plus lié aux éléments du Coffre), relu seulement pour ce qui a changé                 | scan                 |
| `backend/extract.ts`, `extract-pool.ts`, `extract.worker.ts`                                                               | Texte des PDF (par page), Office, HTML, code ; dans un worker, durée maximale par fichier                                           | recherche            |
| `backend/copy.ts`, `hash.ts`                                                                                               | Copie vers un nom temporaire, forcée sur le support, relue et comparée par empreinte ; `place` sans jamais remplacer ; `renameHeld` | sauvegarde (v0.54)   |
| `backend/volumes.ts`, `disk-layout.ts`, `eject.ts`                                                                         | Identité d'un disque (jamais la lettre), volumes, chemins de l'historique et quota, éjection                                        | sauvegarde           |
| `backend/relocate.ts`                                                                                                      | Comparaison « Le retrouver » (un dossier déplacé reconnu par ses fichiers)                                                          | scan                 |
| `backend/downloads.ts`                                                                                                     | Surveillance du dossier Téléchargements (désactivée par défaut, ADR 0060)                                                           | rangement (v0.53.1)  |
| `backend/open.ts`, `frontend/open-rules.ts`                                                                                | VS Code trouvé et lancé à la ligne ; règles d'ouverture (code dans VS Code, programme jamais sans confirmation)                     | écran (v0.52.1)      |
| `backend/tasks.ts`                                                                                                         | Route d'une tâche de fond                                                                                                           | scan                 |
| `shared/*`                                                                                                                 | Familles d'étiquettes, déductions, règles apprises (pures), noms, routes, couleurs, facettes, types                                 | étiquettes (v0.53.0) |
| `frontend/readers/*`, `ReaderView.tsx`                                                                                     | Lecteurs (PDF, image, média, Markdown, HTML, code, texte) et lecture plein écran                                                    | écran                |
| `frontend/FolderMap.tsx`, `map-layout.ts`, `FolderTree.tsx`, `Tasks.tsx`, `TaskGauge.tsx`, `Downloads.tsx`, `fichiers.css` | Carte, arbre, panneau des tâches, jauge, panneau des téléchargements, styles                                                        | écran                |

Supprimé avec le Coffre (ne servait que le modèle des copies) : dépôt, bibliothèque des copies (`library`, `rows`), archivage, réinitialisation, plan / mise à jour / vérification / restauration / historique du disque liés aux éléments, mise à jour des projets par manifeste (`project-update`), index du texte et recherche liés aux éléments, suivi en place (routes de conversion), règles apprises en base, arbre des contextes, migrations, toutes les pages du Coffre et ses tests d'intégration. Détail : rapport v0.52.0.

## Tests

`tests/roots.test.ts` (dossiers scannés), `tests/scan.test.ts` (arbre de test : lecture seule prouvée par instantané, noms, accès refusé, délai, OneDrive simulé avec espion, reprise, incrémental, renommage), `tests/scan-hub.test.ts` (dans le hub : routes, aperçus, OneDrive, masqués, reprise après redémarrage, suivi, 50 000 fichiers), `tests/content-door.test.ts`, `tests/attributes-windows.test.ts` (Windows seulement : PowerShell, identité stable), `tests/explorer-logic.test.ts`, `tests/legacy.test.ts` (ancien dossier et ancien disque sur une vraie base v0.51 : `tests/fixtures/coffre-v0.51/hub.db`), plus les tests du code déplacé. Le retrait lui-même est testé par le socle : `tests/retired-modules.test.ts`.
