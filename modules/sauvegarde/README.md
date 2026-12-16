# Sauvegarde (`sauvegarde`)

Copier ses fichiers importants sur son disque externe, quand on le décide. PC seulement, section **Outils**, **Expérimental**. ADR 0076 (remplace Fichiers, retiré en v0.54.0).

## Ce qu'il fait

Un seul écran :

- **Ma liste** : « Ajouter des fichiers… », « Ajouter un dossier… », « Retirer » (avec « Annuler »). Retirer n'efface rien, ni sur le PC ni sur le disque. Refusés : un chemin réseau, un élément déjà dans la liste, inclus dans un autre ou qui en contient un.
- Pour chaque élément : **À jour**, **Modifié depuis** (ce qui serait copié), **Jamais sauvegardé**, **Introuvable sur le PC** ; la date de la dernière sauvegarde et sa place sur le disque. La page vérifie à l'ouverture (lecture seule : noms, tailles, dates).
- **Le disque** : choisi une fois (« Choisir le disque… », puis « Confirmer »), reconnu ensuite par son identité, quelle que soit sa lettre ; branché ou non, place libre ; « Ouvrir sur le disque », « Éjecter » (celui de Windows, jamais forcé), « Changer de disque… ».
- **Sauvegarder** : vérification, puis le **résumé** (nouveaux fichiers, fichiers remplacés, taille, place libre, fichiers qui seront sautés), « Lancer la sauvegarde » ou « Pas maintenant », la **progression** (« Annuler »), le **rapport** (copiés, remplacés, déjà à jour, sautés avec la raison de chacun).

## Sur le disque

```
E:\Sauvegarde ToolBox\
  ToolBox-identite.json   (caché : l'identité du disque)
  .toolbox-en-cours\      (caché : fichiers temporaires, vidé à chaque sauvegarde)
  Projet\...              (C:\Users\Thomas\Documents\Projet)
  Projet (Bureau)\...     (C:\Users\Thomas\Bureau\Projet)
  CV.pdf
```

Rien d'autre du disque n'est touché. Rien n'est jamais supprimé du disque : un fichier supprimé du PC y reste.

## Règles de copie

- Un fichier à la fois : copie sous un nom temporaire, synchronisée, **relue et comparée** (SHA-256), date d'origine posée, puis renommée à sa place. Une ancienne copie n'est remplacée qu'après cette vérification.
- Seuls les fichiers nouveaux ou changés (taille ou date) sont copiés ; une copie disparue du disque est refaite.
- Annuler, débrancher, veille, plantage : relancer reprend sans recopier ce qui est bon.
- Un fichier qui n'avance plus pendant 60 s est sauté et signalé. Pas de veille pendant la copie (`keepAwake`).
- Sautés et signalés, jamais forcés : verrouillé, OneDrive « en ligne uniquement » (jamais ouvert, donc jamais téléchargé), illisible, modifié pendant sa copie, nom trop long pour le disque. Liens et jonctions non suivis.
- Dossiers `node_modules` jamais copiés, à toute profondeur (recréables avec `npm install`, très lourds) : le résumé avant la sauvegarde dit combien ont été ignorés. Un fichier qui porte ce nom est copié normalement. Tout le reste est copié (fichiers cachés compris).
- Jamais de sauvegarde automatique.

## Code

- `backend/index.ts` : routes (`/state`, `/items`, `/volumes`, `/disk`, `/check`, `/backup`, `/disk/open`, `/eject`).
- `backend/backup.ts` : tâches `check` (lecture seule) et `backup` (`keepAwake`, non reprenable au redémarrage).
- `backend/copy.ts` : la copie d'un fichier (temporaire, relecture, renommage, délai de 60 s).
- `backend/disk.ts` : volumes, identité, dossier « Sauvegarde ToolBox », dossier temporaire.
- `backend/walk.ts`, `attributes.ts` : parcours d'un élément, attributs OneDrive (PowerShell, `\\?\`).
- `backend/places.ts`, `shared/slots.ts` : refus et places sur le disque. `backend/plan.ts` : quoi copier.
- `backend/eject.ts` : repris de Fichiers (éjection Windows).

## Données

Tables (UUID, `created_at` / `updated_at`, suppression logique ; PC seulement, pas de synchro) : `sauvegarde__items` (la liste), `sauvegarde__disks` (le disque choisi), `sauvegarde__targets` (place et date de la dernière sauvegarde d'un élément sur un disque), `sauvegarde__copies` (taille, date et empreinte de chaque fichier copié).

## Tests

`tests/copy.test.ts` (copie, remplacement après vérification, gel, verrouillé, modifié pendant la copie, annulation, chemin de plus de 260 caractères), `tests/backup.test.ts` (arborescence et mêmes noms, incrémental, rien supprimé, retrait, refus, annulation et reprise, disque retiré et rebranché sous une autre lettre, « en ligne uniquement », dossier étranger refusé, redémarrage), `tests/slots.test.ts`. Variables de test : `TOOLBOX_SAUVEGARDE_VOLUMES`, `TOOLBOX_SAUVEGARDE_FAKE_ONLINE`.
