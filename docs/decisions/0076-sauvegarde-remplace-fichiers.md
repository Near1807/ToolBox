# ADR 0076 — « Sauvegarde » remplace « Fichiers »

- Statut : accepté (v0.54.0)
- Remplace : la feuille de route de Fichiers (v0.54.x) ; ADR 0059 (« Ranger dans ToolBox »), 0069 à 0074 pour ce qui touche Fichiers
- Décision de Thomas : « J'abandonne le module Fichiers à 100 %. La seule chose que je veux : sauvegarder facilement mes fichiers importants sur mon disque externe. »

## Contexte

Fichiers (v0.52 à v0.53.5) était devenu une interface complète sur les dossiers du PC (scan, recherche, étiquettes, carte, actions, « À ranger », clic droit de Windows). Thomas n'en garde qu'un besoin : copier ses fichiers importants sur son disque externe, simplement et sans risque.

## Décisions

1. **Nouveau module `sauvegarde`** (PC seulement, section Outils, Expérimental). Un seul écran : « Ma liste », le disque, « Sauvegarder » (vérification, résumé, confirmation, progression, rapport), « Éjecter ». Pas d'historique de versions, de quota, d'étiquettes, de recherche, d'aperçu ni de carte. Jamais de sauvegarde automatique.
2. **Un seul dossier sur le disque** : `<racine>\Sauvegarde ToolBox\`. Rien d'autre du disque n'est lu, écrit ni supprimé (un dossier `D:\ToolBox` manuel reste intact). Un dossier « Sauvegarde ToolBox » qui n'est pas celui de ToolBox (sans le fichier d'identité) est refusé.
3. **Le disque est reconnu par son identité**, jamais par sa lettre : un fichier caché `ToolBox-identite.json` (UUID) dans ce dossier ; ToolBox cherche cet UUID sur les volumes (D: à Z:, sans le disque système), chaque lecture bornée à 1,5 s (un disque qui ne répond pas ne fige rien).
4. **Arborescence lisible** : chaque élément de la liste a sa place, son nom (`Projet`, `CV.pdf`). Deux éléments du même nom ne se mélangent jamais : le second prend le nom de son dossier parent (`Projet (Bureau)`), puis un numéro (`Projet (2)`). Une place est **réservée pour toujours** (même si l'élément est retiré de la liste). Un élément inclus dans un autre, ou qui en contient un, est refusé (il serait copié deux fois).
5. **Copie sûre, un fichier à la fois** : écrit sous un nom temporaire dans `Sauvegarde ToolBox\.toolbox-en-cours\` (caché, vidé au début de chaque sauvegarde : seuls les fichiers temporaires de ToolBox), empreinte SHA-256 calculée pendant la lecture, synchronisé sur le disque, **relu en entier et comparé**, date d'origine posée, puis **renommé** à sa place. Une copie plus ancienne n'est remplacée qu'à ce moment. Un fichier modifié pendant sa copie est sauté.
6. **Seulement le nouveau ou le changé** : la base garde, par fichier copié, taille, date et empreinte ; un fichier de même taille et même date n'est pas recopié ; une copie disparue du disque est recopiée. **Rien n'est jamais supprimé du disque** (un fichier supprimé du PC y reste).
7. **Reprise** : annulation, disque retiré, veille ou plantage : chaque fichier fini est enregistré au fur et à mesure ; « Sauvegarder » repart sans recopier ce qui est bon. La tâche n'est pas « reprenable » au redémarrage (jamais de copie sans clic).
8. **Pas de gel** : chaque lecture ou écriture a 60 s pour avancer ; sinon le fichier est sauté et signalé. Disque qui ne répond plus : arrêt, message « Rebranche-le et relance ».
9. **Pas de veille pendant la copie** : nouvelle option générique des tâches de fond `keepAwake: true` (`HostAdapter.keepAwake`, Electron `powerSaveBlocker` « prevent-app-suspension »).
10. **Signalés, jamais forcés** : fichier verrouillé, OneDrive « en ligne uniquement » (attributs lus par l'énumération du dossier en PowerShell, le fichier n'est jamais ouvert, donc jamais téléchargé), illisible, nom trop long pour le disque. Liens symboliques et jonctions jamais suivis. Chemins de plus de 260 caractères : gérés (Node et le préfixe `\\?\` côté PowerShell).
11. **Retrait de Fichiers** par le mécanisme des modules retirés (MODULES.md §6, `RETIRED_MODULES`, sans successeur) : sauvegarde de la base, puis ses tables (`fichiers__*`) et ses lignes du socle en une transaction ; ses dossiers `userData/fichiers` et `userData/modules/fichiers` renommés `fichiers-ancien-<date>`, jamais supprimés. Ses données (étiquettes, favoris, journal des actions) restent dans la sauvegarde `avant-retrait-fichiers`. Aucun fichier de Thomas n'est touché, ni sur le PC ni sur un disque ; les anciens dossiers du Coffre (`coffre-ancien-…`, disque `ToolBox-Coffre`) restent tels quels.
12. **Retirés du socle avec Fichiers** (utilisés par lui seul) : `ctx.ui.receiveFiles`, `received-files.ts`, `--ranger`, `HostAdapter.shellIntegration` et la carte de Réglages › Général ; `ctx.files.trashUnderMediaRoot`, `HostAdapter.recycleBin`, `ctx.files.knownFolder`, `HostAdapter.knownFolder`, `ctx.files.provenance` et `parseZoneIdentifier` ; les dépendances pdfjs-dist, highlight.js, markdown-it, ignore et la copie de pdf.js au build. Les anciennes entrées de Windows sont retirées par l'installateur, la désinstallation et à chaque démarrage.
13. **Gardés** (génériques, sans risque, à revoir dans le nettoyage v0.55) : `ctx.files.allowMediaRoot` (et son `check`), `snapshotTo`, `libraryDir`, `legacyFolders`, `ctx.ui.openWindow` et les fenêtres de lecture, la recherche Ctrl+K des modules (`ctx.search`), les composants « atelier » du SDK, la construction des workers, le pool de 16 threads.

## Conséquences

- Le code de Fichiers (et ce qu'il gardait du Coffre) n'est plus dans le dépôt ; l'historique Git le garde.
- La CI Windows démarre l'app sur une base v0.53.5 avec Fichiers (25 000 entrées) et vérifie le retrait, puis pose les anciennes entrées de Windows avant l'installation et vérifie qu'elles disparaissent.
