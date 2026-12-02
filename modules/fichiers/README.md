# Fichiers (`fichiers`, Expérimental)

ToolBox comme **interface sur les vrais dossiers du PC, là où ils sont** : scan, arbre, carte, recherche, étiquettes, aperçus. **Rien n'est jamais déplacé ni copié dans ToolBox.** Remplace le Coffre (retiré en v0.52.0). ADR 0069.

PC seulement (`PC_ONLY_MODULES`). Pas de synchro : les chemins sont ceux de ce PC (les tables gardent quand même UUID, dates et `deleted_at`).

## v0.52.0 : le socle

- **Réglages › Fichiers › Dossiers scannés** (`settingsPanel`, `backend/places.ts`) : Documents et Bureau par défaut, là où Windows les met (`ctx.files.knownFolder`, redirection OneDrive comprise), semés une seule fois (une liste vidée reste vide). Ajouter… (sélecteur de dossier), Retirer (suppression logique, « Annuler »), Monter / Descendre. Refus, dans cet ordre : dossier réseau, chemin incomplet, inexistant, pas un dossier, **disque amovible** (PowerShell `Get-Volume` / `Get-Disk`, bus USB / SD / MMC / 1394, en lecture seule, 5 s au plus ; C: jamais), déjà dans la liste, inclus dans un dossier listé, contenant un dossier listé. **OneDrive** signalé (variables `OneDrive*`, registre `HKCU\Software\Microsoft\OneDrive\Accounts` en lecture) ; rien n'est téléchargé. **Aucun scan** : la page le dit (v0.52.1).
- **Ce que le Coffre a laissé** (`backend/legacy.ts`) : le dossier des copies, renommé `coffre-ancien-<date>` par le socle (`ctx.files.legacyFolders()`), affiché avec sa taille (mesurée en arrière-plan) ; « Ouvrir le dossier » ; « Supprimer définitivement… » = **Corbeille de Windows** après une confirmation qui dit la taille. Un ancien disque `ToolBox-Coffre` (lignes de `coffre__disks` copiées par la migration 1, retrouvé par son fichier d'identité en lecture seule) : « Renommer en `ToolBox-Coffre-ancien-<date>` », seulement sur clic confirmé, un seul renommage. Un disque sans `ToolBox-Coffre` n'est jamais écrit.
- **Fichiers reçus de Windows** (clic droit « Ranger dans ToolBox », « Envoyer vers ») : page `recus/<lot>`, message clair, rien n'est fait (le rangement revient en v0.53.1).
- Route `POST /probe/text` : lit le texte d'un fichier du **dossier temporaire** seulement (auto-test du build : pdf.js et le worker hors de l'asar). Lecture seule.

## Tables

| Table                    | Contenu                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------- |
| `fichiers__roots`        | Dossiers scannés : chemin, position, source (`documents`, `desktop`, `chosen`), `deleted_at`   |
| `fichiers__legacy_disks` | Disques connus de l'ancien Coffre : identité, chemin relatif, dernier chemin, renommé où/quand |

## Code déplacé du Coffre (pas encore branché)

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

`tests/roots.test.ts` (dossiers scannés), `tests/legacy.test.ts` (ancien dossier et ancien disque sur une vraie base v0.51 : `tests/fixtures/coffre-v0.51/hub.db`), plus les tests du code déplacé. Le retrait lui-même est testé par le socle : `tests/retired-modules.test.ts`.
