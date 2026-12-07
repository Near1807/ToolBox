# ADR 0072 — Fichiers : étiquettes qui suivent le fichier, projets et fins de route

- Statut : accepté (v0.52.4, Expérimental)
- Suit : ADR 0070 (scan en lecture seule, identité Windows §4, porte unique §6), ADR 0071 (chercher)

## Contexte

Thomas veut étiqueter ses vrais fichiers et dossiers (cours, prof, année, nature, langage, étiquettes libres), sans que ToolBox ne touche à ses dossiers, et sans perdre une étiquette quand il renomme ou déplace un fichier dans l'Explorateur. Il veut aussi voir l'intérieur de ses projets (README, Git) et marquer un dossier « Fin de route » (Image-Line : ses packs ne découpent plus la carte).

## Décisions

### 1. Où vit une étiquette

- **Dans la base de ToolBox, jamais dans le fichier** : pas de flux NTFS alternatif, pas de fichier caché, pas de `desktop.ini`. Migration 4 : `fichiers__labels` (UUID, `created_at` / `updated_at` / `deleted_at`, `entry_id`, `family`, `value`, `mode`).
- `mode` : `set` (étiquette de Thomas), `exclude` (il retire pour cet élément une étiquette héritée), `refuse` (il refuse une proposition : elle ne revient plus ici).
- Familles : celles de `shared/types.ts` (Nature, Langage, Année, Cours, Prof, libre ; Origine et Site restent celles des téléchargements de l'ancien Coffre).
- Une suppression est **logique** (`deleted_at`). Aucune ne se fait sans un clic : « Retirer » (avec « Annuler » : la route `POST /labels/apply` rend les changements inverses), ou « Oublier » d'une étiquette en attente (avec confirmation).

### 2. Héritage

- L'étiquette d'un dossier est l'étiquette par défaut de tout ce qu'il contient, **sans copie dans la base** : elle se calcule à la lecture, en descendant du dossier scanné jusqu'à l'élément (`effectiveLabels`, `shared/labels.ts`). Affichée « héritée de Cours › Thermo ».
- `exclude` la retire à partir de cet élément (un fichier : pour lui seul ; un sous-dossier : pour lui et son contenu). Un `set` plus bas la remet.
- Compter les fichiers qui portent une étiquette (page « Étiquettes ») : chaque `set` compte les fichiers sous lui, moins ceux sous ses lignes les plus proches en dessous (`countCarriers`). Filtrer en SQL : un terme par `set` (« sous lui et pas sous ses lignes les plus proches »), exact quelle que soit l'imbrication (`LabelStore.labelClause`).

### 3. Propositions

- Calculées à la demande, **jamais écrites sans un clic** : extension (`deduce.ts`), date du fichier (année), cours de l'Agenda dans le nom et son prof s'il n'y en a qu'un (service facultatif `agenda.courses()`), nature déjà donnée par Thomas à la même extension dans le même dossier au moins deux fois (`natureFromRules` de `learn.ts`, règle construite à la volée depuis ses étiquettes).
- Pas d'indice, pas de proposition. Une famille déjà choisie ou héritée ne reçoit aucune proposition : **un choix n'est jamais remplacé**. Une proposition refusée ne revient pas sur cet élément.
- Affichées en pointillé, avec leur raison au survol ; « Accepter » (devient `set`) ou « Refuser » en un clic.

### 4. Garder l'étiquette accrochée à son fichier

L'étiquette est liée à la ligne `fichiers__entries`. Chaque élément étiqueté a une **ancre** (`fichiers__anchors`) : dossier scanné, chemin, nom, taille (pour un dossier : nombre de fichiers dessous), date, identité Windows, et une **empreinte** du contenu (SHA-256) pour un fichier.

1. **Même dossier scanné** : le scan garde la ligne quand l'identité Windows (`file_id` + `volume`) revient sous un autre nom ou chemin (ADR 0070 §4). L'ancre suit.
2. **Enregistrement « nouveau fichier puis renommage »** (Word, Excel) : même chemin = même ligne (`(root_id, rel)` unique). Testé.
3. Quand une ligne étiquetée disparaît, après chaque scan ou changement suivi, dans l'ordre :
   1. **même identité Windows dans un autre dossier scanné**, et — parce qu'un numéro de fichier supprimé peut être redonné à un nouveau (vu sur Linux pendant les tests) — même taille et même date (un dossier : même nom) ;
   2. **même nom, même taille, même date** (un dossier : même nom et même nombre de fichiers) ;
   3. sinon, si le fichier a une empreinte : les fichiers de **même taille** comparés par empreinte, 20 au plus, chacun lu **par `contentReadable`** (un fichier « en ligne uniquement » n'est jamais lu) ;
   4. sinon, un fichier sans empreinte (« en ligne uniquement » au moment de l'étiquette) : **même taille, même date et même extension**.
   - Candidats : seulement des lignes vivantes, sans étiquettes à elles, **apparues après** le début du suivi de l'ancre (`seen_at`) : une copie qui existait déjà n'est jamais prise.
   - **Exactement un** candidat (et ce candidat n'est visé par aucune autre étiquette perdue) : rattachement automatique, inscrit au journal `fichiers__attach_log` et affiché sur le fichier (« Rattachée après un déplacement (même contenu) : avant, … »). Les étiquettes et la « Fin de route » passent à la nouvelle ligne.
   - Plusieurs ou aucun : **rien d'automatique**, l'étiquette passe « en attente ».
4. **Étiquettes en attente** (page « Étiquettes ») : ancien chemin, étiquettes, candidats. « Rattacher à… » (un candidat, ou un fichier trouvé par son nom) ou « Oublier » (confirmation). Gardées jusqu'à la décision de Thomas, revérifiées à chaque scan.
5. L'empreinte n'est calculée que pour les fichiers étiquetés, au moment de l'étiquette puis quand leur taille ou leur date change, en tâche de fond (une à la fois).

**Ce qui n'est pas couvert** :

- un fichier renommé **et** modifié pendant qu'il était hors des dossiers scannés (ni nom, ni empreinte) : en attente ;
- un fichier « en ligne uniquement » renommé alors qu'un autre fichier a la même taille, la même date et la même extension : en attente ;
- plus de 20 fichiers de la même taille apparus en même temps (gros lot de petits fichiers identiques en taille) : seuls les 20 premiers sont comparés ;
- un dossier déplacé sur un autre disque et dont le nombre de fichiers a changé en route : en attente ;
- un fichier déplacé hors de tous les dossiers scannés : en attente (jamais perdu) ;
- un dépôt Git dont `.git` est un fichier (`worktree`, sous-module) : pas d'informations Git.

### 5. Projets et fins de route

- **Projet** : reconnu par le scan (ses marqueurs, ADR 0070). Badge dans l'arbre, la carte et la vue du dossier. Sa vue montre l'arbre intérieur (dossiers recréables repliés), le README et **Git en lecture seule** (`git.ts` : branche, dernier commit, changements non commités ; **jamais une commande git**, rien n'est écrit dans `.git`). Chaque fichier de `.git` lu passe d'abord par `contentReadable` ; dans OneDrive, un fichier de `.git` « en ligne uniquement » donne « Informations Git indisponibles (OneDrive) » et rien n'est téléchargé. `gitChanges` reçoit `canRead` : un fichier refusé donne « non détecté ».
- **Fin de route** : une marque de Thomas sur un dossier (clic droit), table `fichiers__marks` (`kind = 'end-of-route'`, suppression logique, « Annuler »). Ses sous-dossiers ne sont plus dans l'arbre ni la carte (l'arc n'est pas découpé, comme un projet) ; sa vue montre son arbre intérieur, comme un projet. Liée à la ligne du dossier : elle suit ses renommages.

### 6. Arbre = carte

L'arbre comptait les liens et les jonctions comme des fichiers (rapport v0.52.3 §6) : `link = 0` ajouté à son comptage, comme la carte. Testé (total de l'arbre = total de la carte avec un lien).

## Conséquences

- Aucune écriture dans les dossiers de Thomas ; les seules lectures de contenu nouvelles (empreintes, README, `.git`) passent par `contentReadable`, vérifié par `tests/content-door.test.ts`.
- Les étiquettes ne sont pas encore synchronisées avec le téléphone (Fichiers est un module du PC).
- Les étiquettes du Coffre retiré ne sont pas reprises (ses tables ont été supprimées en v0.52.0, ADR 0069).

## Note v0.53.5 : Favoris et « Discret »

Les favoris (table `fichiers__favorites`, migration 7) et « Discret » (`fichiers__marks`, `kind = 'quiet'`) réutilisent l'ancre de cette décision au lieu d'un second mécanisme : `LabelStore.keep` crée l'ancre, `attachTo` déplace aussi les favoris, « Oublier » les retire avec les étiquettes. Une ancre qui ne garde plus rien n'est plus « en attente ».
