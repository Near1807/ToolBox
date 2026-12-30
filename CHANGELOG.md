# Journal des modifications

Format inspiré de [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/), versionnage [sémantique](https://semver.org/lang/fr/).

## [Non publié]

## [0.56.2] — 2026-12-30

### Corrigé

- **App lente, page qui ne se met à jour qu'après l'avoir quittée** : les flux en direct (Timer, Assistant, tâches, synchro, fenêtre flottante) prenaient les 6 connexions que le navigateur garde vers ToolBox, et toute autre requête attendait. Ils passent maintenant par **une seule connexion par fenêtre** (`/api/core/streams`, ADR 0080).

## [0.56.1] — 2026-12-30

**Répartition : vue du total, « +1 », rythme global** (maquette `docs/maquettes/repartition-v0.56.1.html`, ADR 0079 § v0.56.1).

### Modifié

- **Page d'une répartition** refaite : en haut « Aujourd'hui » (unités faites sur la capacité du jour, barre en segments de la couleur de chaque coche) et « Sur toute la répartition » (fait / total, jauge du rythme nécessaire, verte ou orange) ; une carte par poste avec **toutes ses unités** (un clic sur la grille coche la suivante), plus de « proposé aujourd'hui » ni de rythme par cours ; sections du bas repliables (état retenu).
- **Agenda** (« Optimisation ») : jours passés, ce qui a été coché par poste ; jours à venir, une seule ligne « Répartition : N unités ».

### Ajouté

- **« +1 » / « −1 »** : ajouter (ou retirer) une unité de travail à un poste, même règle qu'une durée donnée (recalcul : prise sur les autres postes à poids ; expansion : temps ajouté aux jours suivants, plafond respecté). Dans l'historique.
- **Couleur par poste** : 8 teintes du thème, un clic sur la pastille pour changer.
- **« ▶ »** par poste : Timer d'une unité en un clic, clic droit pour 2, 3 ou 4 (prop `play` de `timer.launch`).

## [0.56.0] — 2026-12-29

**Nouveau module « Répartition »** (Outils, Expérimental, PC) : répartir un temps limité entre des postes, cocher des unités jour après jour, recalcul. Relié au Timer, à l'Agenda et à l'Assistant (tous facultatifs). ADR 0079.

### Ajouté

- **Répartition** : plusieurs répartitions indépendantes (un fichier JSON chacune, écriture sûre), créées à la main (aperçu du calcul de départ), par **import JSON** ou en rouvrant un fichier complet ; aujourd'hui (proposition et unités à cocher en un clic, « Annuler »), état global et alertes, budgets, jours à venir, historique ; rattrapage **recalcul** ou **expansion** (plafond facultatif, « ça ne rentre plus » avec deux choix, rien d'appliqué seul) ; poste terminé ; correction d'un jour passé ; dupliquer, renommer, archiver, supprimer (récupérable), exporter.
- **Format d'import documenté** : `docs/formats/repartition.md`, schéma JSON `repartition.schema.json`, deux exemples ; dans l'app, « Copier le format d'import » et « Voir le format ».
- **Timer** : « Lancer un timer » depuis un poste (sujet `repartition:<id>:<poste>`) ; nouvel événement `timer:session.ended` ; à la fin, les unités se cochent (réglage allumé par défaut), notifiées et annulables.
- **Agenda** : catégorie « Optimisation » (lecture seule), les postes de chaque jour.
- **Assistant** : « qu'est-ce que je dois faire aujourd'hui », « où j'en suis » ; « coche une unité de … » derrière un droit désactivé par défaut.
- Socle : `ctx.files.list` et `ctx.files.rename` (PC, dans le dossier de données du module).

### Corrigé

- Agenda : les événements « sur la journée » de jours différents ne se placent plus en escalier dans la rangée « Journée ».

## [0.55.2] — 2026-12-20

**Barre de commande et fenêtre flottante.**

### Corrigé

- **Barre écrite bloquée** quand ToolBox était caché dans la zone de notification : Windows refusait le clavier à la fenêtre flottante, et le panneau restait à l'écran sans durée de vie ni moyen de le fermer. La barre se ferme maintenant seule (8 s sans clavier, 1,5 s si elle le perd, 6 s après une réponse ou une erreur), a une croix, se ferme avec Échap et se cache tout de suite à la fermeture ; une réponse qui ne vient pas en 2 min donne « Pas de réponse : réessaie. ».
- L'indicateur de l'Assistant ne reste plus affiché plus de 2 min en attente.

### Ajouté

- Assistant : **« Seulement quand la fenêtre de ToolBox est ouverte »** (coché par défaut) : ToolBox caché dans la zone de notification, la touche de la barre n'est plus écoutée. La touche du micro est inchangée.
- Fenêtre flottante : **un clic sur un panneau ouvre ToolBox sur sa page** (mini-timer et questions → Timer, indicateur → Assistant) ; les boutons gardent leur action, un glisser n'ouvre rien.
- SDK : `FloatingPanel` gagne `onClose` (croix + Échap) et `openRoute` ; `ctx.ui.windowOpen()` / `onWindowChange()` ; `HostAdapter.mainWindowOpen` / `onMainWindowChange` (ADR 0078).

## [0.55.1] — 2026-12-19

**Urgence : suppressions YouTube et versions perdues.** ToolBox ne supprime plus jamais rien sur YouTube (ADR 0077), et aide à retrouver ce qui a été perdu.

### Corrigé

- **Planning des sorties** : « Retirer » ne propose plus « Supprimer aussi sur YouTube », qui supprimait aussi des vidéos **déjà publiées**. Retirer ne fait que retirer du planning. Plus aucun chemin de l'app ne peut supprimer une vidéo sur YouTube (test).
- **Analyse du master** : supprimer un morceau de la Bibliothèque avec ses fichiers générés effaçait aussi les versions du master (copies à la Corbeille, lignes effacées). Les copies de tes fichiers (masters importés, vidéos importées) n'en font plus jamais partie ; la case est décochée par défaut. « Retirer de la liste » garde la version.

### Ajouté

- Planning : **« Annuler la sortie »** pour une vidéo programmée (elle reste en privé sur YouTube, sans date) ; une vidéo déjà publiée n'est jamais touchée. Écrans séparés « Déjà publiées (N) » / « Programmées, pas encore sorties (N) ».
- Planning : page **« Vidéos supprimées de YouTube »** (journaux + sauvegardes de la base lues sur une copie) avec **« Renvoyer »** (nouvel envoi en privé, sur clic).
- Analyse du master : **« Versions retrouvées »** et **« Rattacher les versions retrouvées »** (base + sauvegardes, sur clic, après sauvegarde) ; **fusion** du projet d'un morceau supprimé avec celui du morceau recréé.
- Socle : `ctx.db.readBackups` (sauvegardes lues sur une copie, jamais ouvertes), `ctx.logger.history` ; journaux gardés **90 jours** (au lieu de 14) ; sauvegardes présentes à l'installation gardées hors rotation (`backups/garder.txt`).

## [0.55.0] — 2026-12-16

**Nettoyage complet du code**, sans changement de ce que fait l'application, sauf un point de Sauvegarde.

### Modifié

- **Sauvegarde** : les dossiers `node_modules` ne sont plus copiés (recréables avec `npm install`, très lourds) ; le résumé avant la sauvegarde dit combien ont été ignorés.
- Ctrl+K : le pied de la palette n'affiche plus le temps de recherche (« · N ms »), qui mesurait la recherche des modules retirée.

### Retiré (code sans utilisateur depuis le retrait de Fichiers)

- Socle : `ctx.files.allowMediaRoot` et son contrôle, `ctx.db.snapshotTo`, `libraryDir` (fichiers et migrations), `legacyFolders`, l'option `runnable` de `ctx.files.open`, `ctx.ui.openWindow` et les fenêtres de lecture, `ctx.search` et `/api/core/search`, la construction des workers.
- SDK : composants « atelier » (`Gauge`, `Counter`, `ReliefCard`, `FilterPill`, `ContextTile`), `MarkedText`, types de la recherche des modules ; 372 exports inutiles, quelques fonctions mortes.

### Interne

- Doublons remontés dans le SDK : `foldText`, `pickByName` (11 actions de l'assistant), `cleanTag` / `cleanTags`, `LibraryTrackList` (3 générateurs).
- Gros fichiers découpés : page Courses (par onglet), page Sport, page de l'Assistant, styles du shell (un fichier par zone, CSS construite identique).
- `knip.json` pour l'inventaire du code mort ; CLAUDE.md réécrit court.

## [0.54.0] — 2026-12-15

**« Sauvegarde » remplace « Fichiers »** (décision de Thomas, ADR 0076). Aucun de tes fichiers n'est supprimé, ni sur le PC ni sur un disque.

### Ajouté

- **Module « Sauvegarde »** (Outils, PC, Expérimental) : ta liste de fichiers et dossiers importants, l'état de chacun (à jour, modifié depuis, jamais sauvegardé) et la date de sa dernière sauvegarde ; le disque externe choisi une fois, reconnu ensuite quelle que soit sa lettre ; « Sauvegarder » montre d'abord le résumé (nouveaux, remplacés, taille), demande ta confirmation, puis copie avec la progression et un rapport ; « Éjecter ».
- Tout va dans un seul dossier à la racine du disque, « Sauvegarde ToolBox », lisible dans l'explorateur ; rien d'autre du disque n'est touché et rien n'y est jamais supprimé.
- Copie sûre : un fichier à la fois, sous un nom temporaire, relu et comparé avant d'être mis à sa place ; seuls les fichiers nouveaux ou changés ; reprise sans recopier après une annulation, un débranchement ou un plantage ; pas de mise en veille pendant la copie ; fichiers verrouillés, « en ligne uniquement » ou illisibles signalés, jamais forcés.
- Tâches de fond : option `keepAwake` (pas de mise en veille pendant qu'une tâche tourne).

### Retiré

- **Module « Fichiers »** (scan, recherche, étiquettes, carte, actions, « À ranger », Favoris), par le mécanisme des modules retirés : sauvegarde de la base d'abord (`avant-retrait-fichiers`), ses tables retirées, ses dossiers de ToolBox renommés `fichiers-ancien-<date>` (jamais supprimés). Les anciens dossiers du Coffre restent tels quels.
- **Clic droit « Ranger dans ToolBox » et « Envoyer vers »** : les entrées déjà installées sont retirées par l'installateur et au démarrage de ToolBox ; la carte « Clic droit de Windows » des Réglages disparaît.
- Socle : `ctx.ui.receiveFiles`, `ctx.files.trashUnderMediaRoot`, `knownFolder`, `provenance` ; dépendances pdfjs-dist, highlight.js, markdown-it, ignore.

## [0.53.5] — 2026-12-07

**Fichiers : Favoris et « Discret ».** Rien n'est écrit dans tes dossiers : ces marques vivent dans la base de ToolBox. Migration 7 de Fichiers (une table ajoutée, aucune donnée touchée).

### Ajouté

- **Favoris** (dossier ou fichier) : étoile sur la ligne de la liste, clic droit « Mettre en favori » / « Retirer des favoris » (liste, arbre, arcs de la carte), « Annuler ». Rangée « Favoris » en haut de la page : un clic ouvre le dossier, ou le fichier dans son dossier avec son aperçu ; la rangée défile de côté quand elle est trop longue, jamais de « +N ». Réglages › Fichiers › Favoris : Monter, Descendre, Retirer (l'ordre de la rangée).
- Un favori suit son élément : renommé ou déplacé par ToolBox (même ligne), déplacé hors de ToolBox (la même ancre que les étiquettes le retrouve). Perdu : grisé « Introuvable » avec « Retirer », jamais retiré sans clic.
- **Carte** : un dossier favori n'est jamais regroupé dans « +N autres », ni le chemin qui y mène (ni un projet qui en contient un). Arc minimal de 12° (« Nombre de fichiers », « Taille ») ou de 32 px (« Équilibré »), marqué d'une étoile.
- **« Discret »** (clic droit, « Annuler », Réglages › Fichiers › Discrets) : toujours scanné, trouvé par la recherche et compté dans les totaux, mais grisé et placé après les autres dans l'arbre et la liste, et sans arc sur la carte (ni dans « +N autres »). « Afficher les dossiers cachés » le remet sur la carte. Un élément ne peut pas être favori et discret : mettre l'un retire l'autre, et le message le dit.

### Corrigé

- **Carte « Équilibré » lente sur un grand dossier** (v0.53.3) : la route envoyait à la page l'arborescence entière des niveaux affichés (10 Mo et 4,5 s pour Documents avec 51 645 dossiers). Elle n'envoie plus les sous-dossiers qui ne peuvent jamais être dessinés : même dessin, 60 Ko, 0,65 s.

## [0.53.4] — 2026-12-06

**Fichiers : page allégée et fluide.** Aucune migration, rien ne change dans ce que Fichiers lit ou écrit.

### Corrigé

- **Lenteur de la page Fichiers** (plusieurs secondes par clic sur une grande arborescence). L'arbre des dossiers était chargé en entier (tous les dossiers, avec leurs totaux) et rechargé toutes les 3 s tant qu'une tâche de Fichiers tournait (scan, suivi OneDrive), ce qui bloquait le serveur. Désormais l'arbre ne charge que les dossiers dépliés et le chemin du dossier affiché ; plus aucun rechargement périodique de l'arbre. Mesure sur 401 480 fichiers et 51 645 dossiers : arbre 1,5 s → moins de 0,25 s, pire attente du serveur 1,4 s → 0,17 s.
- « Supprimer définitivement… » de l'ancien Coffre restait grisé tant que la page n'était pas rouverte (la taille mesurée en arrière-plan n'était jamais redemandée).

### Modifié

- La page Fichiers ne montre plus que l'outil : recherche, arbre, dossier, carte. Les dossiers scannés, l'état du scan, « Lire aussi le contenu » et l'« Ancien Coffre gardé ici » sont dans **Réglages › Fichiers** (roue dentée en haut de la page). Pendant un scan, une seule ligne discrète l'indique, avec un lien « Détails ».
- L'arbre n'affiche plus le nombre de fichiers de chaque dossier (la carte « Nombre de fichiers » le donne).

## [0.53.3] — 2026-12-06

**Fichiers : carte en anneaux équilibrée.** Affichage seulement : rien ne change dans ce que Fichiers lit ou écrit.

### Ajouté

- Carte en anneaux, découpage **« Équilibré »** (par défaut). L'angle d'un arc ne dépend plus du nombre de fichiers ni de la taille : chaque dossier reçoit un angle où il est cliquable (24 px) et où son nom est lisible, et le reste va aux dossiers qui ont des sous-dossiers dessinés. Ordre alphabétique, comme l'arbre. Quand tout ne tient pas, des anneaux sont retirés dans la branche chargée (ses sous-dossiers apparaissent en y entrant) ; « +N autres » n'arrive qu'en dernier recours et ouvre la liste cliquable des dossiers regroupés.
- Noms écrits le long de l'arc ou dans le sens du rayon, en taille fixe, raccourcis par « … », nom complet au survol. Le centre indique les fichiers rangés directement dans le dossier (« 12 fichiers ici »).

### Modifié

- Sélecteur « Équilibré » / « Nombre de fichiers » / « Taille », retenu sur ce PC. Les deux derniers modes gardent leur comportement.

## [0.53.2] — 2026-12-06

**Dépannage : fenêtre noire au démarrage (v0.53.1).** ADR 0075.

### Corrigé

- La fenêtre pouvait rester noire, sans rien dire, alors que le moteur tournait. Cause la plus probable, reproduite : le pool de threads de Node rempli d'appels qui ne revenaient pas (un dossier qui ne répond pas), la page étant lue par ce pool. L'interface est maintenant servie depuis la mémoire, et les modules ne commencent leur travail long (scan, suivi des dossiers, PowerShell) qu'après que le serveur répond (`ctx.onStarted`).
- Fichiers : le scan n'occupe jamais plus de 3 threads du pool, et un fichier qui ne répond pas devient un problème « ne répond pas » au lieu de bloquer le scan.

### Ajouté

- Fenêtre ouverte tout de suite sur « ToolBox démarre… ». Si la page principale n'arrive pas en 20 s, échoue ou s'arrête : page d'erreur en français (ce qui se passe, chemin des journaux, « Réessayer », « Ouvrir le dossier des journaux »).
- Journal du démarrage : taille et ouverture de la base, durée de la copie avant migration, de chaque migration et de chaque module, « Serveur prêt », page envoyée, fenêtre chargée, chaque échec de chargement, arrêt d'un processus de la page ou d'un processus auxiliaire, fenêtre qui ne répond plus, témoin du pool de Node.
- Auto-test du build sur une base réaliste (25 000 fichiers, étiquettes, actions, mise à jour depuis v0.53.0) : la page doit arriver en moins de 10 s.

## [0.53.1] — 2026-12-05

**Fichiers : ranger les Téléchargements, sans écrasement possible.** Expérimental. ADR 0074.

### Ajouté

- Page **« À ranger »** : nouveaux téléchargements (Réglages › Fichiers › **« Proposer de ranger mes téléchargements »**, éteint par défaut) avec un dossier proposé et sa raison (site appris, règles apprises, cours de l'Agenda ; aucun indice = aucune proposition), étiquettes proposées acceptées d'un clic, doublon signalé (« Mettre ce téléchargement à la Corbeille », sur clic). « Ranger », « Ranger dans… », « Ignorer », sélection et « Pour tous » (tout ou rien, confirmation). Compteur dans la barre latérale. Notification Windows seulement si son réglage est allumé (éteint par défaut).
- « Annuler » d'un rangement : le fichier revient dans Téléchargements sous son nom ; nom pris : refus avec la raison, ou « nom (2) » après confirmation.
- Clic droit Windows **« Ranger dans ToolBox » / « Envoyer vers »** : ouvre la même fenêtre pour le lot ; un fichier d'un autre volume ou d'un disque amovible est refusé avec l'explication.

### Corrigé

- Un renommage ou un déplacement ne peut plus jamais écraser un fichier, même créé par un autre programme au même moment (Windows : `MoveFileExW` sans remplacement). Changer seulement les majuscules d'un nom fonctionne.

## [0.53.0] — 2026-12-04

**Fichiers : agir.** Première version qui modifie les vrais fichiers de Thomas : toujours sur un clic, avec « Annuler », désactivée par défaut. Expérimental. ADR 0073.

### Ajouté

- Réglages › Fichiers › **« Autoriser les actions sur les fichiers »** (éteint par défaut ; éteint, aucune action à l'écran, routes en 403).
- **Renommer** (F2, clic droit, second clic lent sur le nom ; extension changée seulement après confirmation), **Déplacer** (glisser-déposer dans la liste, l'arbre, sur un arc de la carte ; « Déplacer vers… » ; plusieurs éléments avec confirmation), **Nouveau dossier / fichier** (Office : documents vides valides), **Mettre à la Corbeille** (Corbeille de Windows seulement, confirmation qui nomme l'élément).
- **« Annuler »** juste après l'action et page **« Historique des actions »** ; une action à plusieurs éléments s'annule en bloc.
- Jamais d'écrasement (« nom (2) » proposé), même volume seulement, rien de « en ligne uniquement » téléchargé, fichier ouvert ailleurs : échec propre. Les étiquettes suivent (même ligne d'index).
- Socle : `ctx.files.trashUnderMediaRoot` (Corbeille du système, sous un dossier autorisé du module), `HostAdapter.recycleBin`.

## [0.52.4] — 2026-12-03

**Fichiers : étiquettes et projets.** Tout est marqué « Expérimental ». **Lecture seule** : les étiquettes vivent dans la base de ToolBox, jamais dans les fichiers. ADR 0072.

### Ajouté

- **Étiquettes** sur les fichiers et les dossiers (Nature, Langage, Année, Cours, Prof, libres) : ajouter, retirer avec « Annuler », plusieurs éléments à la fois (Ctrl + clic, Maj + clic), copier / coller. L'étiquette d'un dossier vaut pour son contenu (« héritée de … »), un fichier peut la retirer pour lui seul.
- **Propositions** en pointillé, avec leur raison (extension, date, cours et prof de l'Agenda, nature apprise de tes choix) : acceptées ou refusées en un clic, jamais écrites sans clic, jamais à la place d'un choix.
- **L'étiquette suit son fichier** renommé ou déplacé dans l'Explorateur : identité Windows, puis nom + taille + date, puis empreinte du contenu (par la porte unique ; un fichier « en ligne uniquement » n'est jamais lu), seulement quand un seul fichier correspond ; le rattachement est affiché sur le fichier. Sinon, **« Étiquettes en attente »** : ancien chemin, candidats, « Rattacher à… » ou « Oublier » (confirmation).
- **Voir et chercher par étiquette** : étiquettes sur chaque ligne, pastilles de filtre (ET entre familles, OU dans une famille, avec les nombres), page « Étiquettes » (familles, valeurs, fichiers de tous les dossiers scannés), filtre « Étiquette » de la recherche, étiquettes dans Ctrl+K.
- **Projets** : vue « Intérieur du projet » (arbre intérieur, README, Git en lecture seule : branche, dernier commit, changements non commités ; OneDrive en ligne uniquement : « Informations Git indisponibles »).
- **Fin de route** (clic droit sur un dossier, « Annuler ») : ses sous-dossiers quittent l'arbre et la carte ; sa vue montre son intérieur.

### Corrigé

- L'arbre ne compte plus les liens et les jonctions comme des fichiers (mêmes nombres que la carte).

### Données

- Migration 4 de Fichiers : tables `fichiers__labels`, `fichiers__anchors`, `fichiers__attach_log`, `fichiers__marks` (ajout seulement ; aucune donnée existante modifiée).

## [0.52.3] — 2026-12-03

**Fichiers : la carte en anneaux.** Tout est marqué « Expérimental ». **Lecture seule** : rien n'est écrit dans les dossiers scannés.

### Ajouté

- **Carte en anneaux** à la place de l'ancienne carte : le dossier affiché au centre (synchronisé avec l'arbre et la vue du dossier), 2 à 4 anneaux (3 par défaut, retenu sur ce PC), arcs proportionnels au nombre de fichiers ou à leur taille, une teinte par grand dossier et ses nuances, fichiers directs en gris, petits dossiers réunis en « +N autres », projets hachurés et jamais découpés, noms sur les arcs ou au survol. Clic : entrer ; centre : remonter ; double-clic ou « Ouvrir le dossier » : vue du dossier ; clic droit ; clavier.
- **Problèmes triés** par type puis par dossier, dépliables (« 12 chemins trop longs dans …\Stickz »), avec une note sous les chemins trop longs.

### Corrigé

- Les jonctions de compatibilité de Windows (Ma musique, Mes images, Mes vidéos, Application Data, Local Settings…) ne sont plus listées en problème ; une jonction ordinaire l'est toujours.
- Fermer ToolBox pendant la lecture des emplacements OneDrive ne provoque plus d'erreur (« The database connection is not open »).

### Données

- Aucune migration. Les anciens problèmes de jonctions disparaissent au prochain passage du scan sur leur dossier.

## [0.52.2] — 2026-12-03

**Fichiers : chercher.** Tout est marqué « Expérimental ». **Lecture seule** : rien n'est écrit dans les dossiers scannés ; le texte lu va dans la base de ToolBox. ADR 0071.

### Ajouté

- **Chercher par nom**, dans tous les dossiers scannés à la fois : sans accents ni majuscules, morceau de mot (« thermo » trouve « Synthèse_Thermodynamique.pdf »), plusieurs mots = tous présents. Filtres : type, dossier scanné, dates de modification, taille. Jamais les dossiers masqués ni les fichiers supprimés ; recréables et cachés seulement avec « Afficher les dossiers cachés ».
- **Chercher dans le contenu** : « Lire aussi le contenu », dossier scanné par dossier scanné, **éteint par défaut** (sur la page et dans Réglages › Fichiers). Lecture en tâche de fond (PDF page par page, Word, PowerPoint, Excel, texte, code ; 50 Mo au plus par fichier ; pas d'OCR), en attente pendant un scan, arrêtée pendant « Mettre le suivi en pause » ; relu seulement si le fichier change. Jauge « X fichiers lus sur Y » ; fichiers non lus listés avec leur raison. Un fichier « seulement sur OneDrive » n'est jamais lu.
- **Écran** : champ de recherche en haut de la page, résultats par nom puis par contenu (extrait, mots marqués, page d'un PDF) ; l'aperçu s'ouvre à la bonne page, le mot surligné ; « Afficher dans le dossier ».
- **Ctrl+K** : les fichiers (noms puis contenu) ; « Tous les résultats » ouvre la recherche de Fichiers.

### Corrigé

- Une adresse d'aperçu ne sert plus un fichier devenu « en ligne uniquement » après l'ouverture de l'aperçu : vérifié à chaque requête, `Range` compris (socle : `allowMediaRoot(dir, { check })`).

### Données

- Migration 3 de Fichiers : colonnes `name_key` (entrées, remplie pour les lignes existantes) et `read_content` (dossiers scannés, 0), tables `fichiers__text` (FTS5) et `fichiers__text_state`. Aucune donnée existante supprimée.

## [0.52.1] — 2026-12-03

**Fichiers : scanner et voir.** Tout est marqué « Expérimental ». **Lecture seule** : rien n'est écrit, déplacé, renommé ni supprimé dans les dossiers scannés, aucun fichier caché ni cache n'y est créé. ADR 0070.

### Ajouté

- **Scan des dossiers scannés** en tâche de fond (jauge, Annuler, reprise après redémarrage sans doublon) : noms, tailles, dates et attributs, jamais le contenu. Dossiers recréables et cachés (`node_modules`, `.git`…) notés sans être parcourus ; liens et jonctions jamais suivis.
- **OneDrive** : les attributs viennent de l'énumération du dossier (PowerShell, aucune nouvelle dépendance) ; un fichier « en ligne uniquement » n'est jamais ouvert, ni par le scan ni par les aperçus.
- **Identité Windows** (numéro de fichier NTFS + volume) : un fichier renommé ou déplacé dans l'Explorateur garde sa ligne.
- **Problèmes** : chemin de plus de 260 caractères, nom refusé, accès refusé, lien ou jonction, dossier qui ne répond pas, erreur de lecture.
- **Incrémental et suivi** : suivi des changements en direct (vus en 1 à 2 s), scan rapide au démarrage, scan complet chaque jour ; une entrée disparue est marquée supprimée, jamais oubliée ; un dossier scanné introuvable est signalé et ses données gardées. Réglage **« Mettre le suivi en pause »**.
- **Écran** : carte « Dossiers scannés » (Scanner maintenant, compteurs, dernier scan, Problèmes), arbre, carte des dossiers (arrêtée aux projets), vue d'un dossier triable (nom, date, taille, type), fil d'Ariane, liste virtualisée (10 000 fichiers et plus).
- **Aperçus et ouverture** par une seule porte (`contentReadable`) : PDF, image, média, Markdown, code, texte ; « Ouvrir » (code dans VS Code, programme seulement après confirmation), « Afficher dans l'Explorateur » ; fichier seulement sur OneDrive : message et « Ouvrir quand même ».
- **« Ne pas afficher ni scanner »** sur un dossier (clic droit, Annuler) et Réglages › Fichiers › Dossiers masqués ; case « Afficher les dossiers cachés ».

### Données

- Migration 2 de Fichiers : `fichiers__entries`, `fichiers__problems`, `fichiers__scans`, `fichiers__hidden` (nouvelles tables, aucune donnée existante touchée).

## [0.52.0] — 2026-12-02

**Fichiers : le socle** (remplace le Coffre). Tout est marqué « Expérimental ». ADR 0069.

### Ajouté

- Module **Fichiers** (section Outils, PC) : ToolBox comme interface sur les vrais dossiers du PC, là où ils sont ; rien n'est jamais déplacé ni copié dans ToolBox. Cette version ne scanne rien encore (v0.52.1).
- **Réglages › Fichiers › Dossiers scannés** : Documents et Bureau par défaut, là où Windows les met (OneDrive compris) ; Ajouter…, Retirer (avec Annuler), Monter / Descendre. Refusés avec un message clair : dossier inexistant, réseau, sur un disque amovible (le disque externe servira à la sauvegarde), déjà inclus dans un autre ou en contenant un. Un dossier géré par OneDrive est signalé ; rien n'est téléchargé.
- Carte **« Ancien Coffre gardé ici »** : taille, « Ouvrir le dossier », « Supprimer définitivement… » (Corbeille de Windows, confirmation qui dit la taille).
- **Ancien disque du Coffre** branché : « Renommer en ToolBox-Coffre-ancien-<date> », seulement après un clic et une confirmation. Un disque sans `ToolBox-Coffre` (le nouveau SSD) n'est jamais écrit ; l'absence de l'ancien disque n'est pas une erreur.
- Socle : **modules retirés** (`RETIRED_MODULES`, MODULES.md §6) — sauvegarde, puis tables et lignes du socle supprimées en une transaction, sauvegarde restaurée en cas d'échec, dossiers renommés jamais supprimés ; `ctx.files.legacyFolders()`, `ctx.files.knownFolder(name)`.

### Changé

- Clic droit « Ranger dans ToolBox » et « Envoyer vers » : ouvrent la page « Fichiers reçus de Windows », qui dit que le rangement revient en v0.53.1 ; rien n'est fait.
- Code utile du Coffre déplacé dans Fichiers sans changer son comportement (parcours, exclusions, Git en lecture, copie vérifiée, volumes, extraction du texte, index des fichiers intérieurs, lecteurs, carte, arbre, tâches) ; pas encore branché.
- L'auto-test du build vérifie la lecture des PDF par Fichiers (au lieu du dépôt dans le Coffre).

### Retiré

- **Le Coffre** (module `coffre`) : dépôt, bibliothèque de copies, disque, archivage, réinitialisation, recherche et écrans. L'étape CI « Coffre sur un vrai volume NTFS » part avec ses tests.

### Données

- Au premier démarrage : sauvegarde `hub-…-avant-retrait-coffre-v0.db`, puis suppression des tables `coffre__*` et des lignes du Coffre dans les tables du socle (exception datée, décidée par Thomas, ADR 0069). Le dossier `%APPDATA%\ToolBox\coffre` (les copies) est **renommé** `coffre-ancien-<date>`, jamais supprimé.
- Migration 1 de Fichiers : `fichiers__roots` (dossiers scannés), `fichiers__legacy_disks` (disques connus du Coffre, copiés de `coffre__disks` avant le retrait).

## [0.51.0] — 2026-11-27

Coffre : **projets avancés**. Tout est marqué « Expérimental ». Migration 9 du Coffre (ajouts seulement, sauvegarde de la base avant) ; ADR 0068.

### Ajouté

- **Fichiers intérieurs d'un projet** trouvables et ouvrables un par un : dans la recherche (Coffre et Ctrl+K), chaque fichier d'un projet est un résultat, par son nom et par son contenu (« main.py — Cours › GPU › Labos (projet) », extrait, ligne ou page) ; il s'ouvre seul dans la vue de son projet (arborescence positionnée, lecteur à la ligne), en plein écran, ou dans VS Code sur le projet à la ligne. Vues par étiquette : les fichiers intérieurs groupés par projet (langage et année déduits, le reste du projet ; pas de fiche par fichier, dit). Index construit en tâche de fond, seuls les fichiers changés relus ; mesuré sur 10 000 fichiers et 50 projets.
- **Mise à jour du disque fichier par fichier** pour un projet : seuls les fichiers ajoutés ou modifiés sont copiés ; supprimés ou renommés vers l'historique ; un projet « à jour » seulement quand tous ses fichiers correspondent ; interrompue, elle se termine à la suivante. Le plan dit « n fichiers à copier ». Manifeste lisible de chaque projet sur le disque (`_ToolBox/Base/projets/`).
- **Versions d'un fichier** d'un projet et « Restaurer cette version » (l'actuelle gardée d'abord, confirmation, Annuler).
- **Exclusions par projet** : liste par défaut + `.gitignore` (racine et sous-dossiers, syntaxe complète) + « Ne pas sauvegarder ce dossier » / « Le sauvegarder quand même », avec la place gagnée ; `.git` jamais exclu ; exclu = ni sauvegardé, ni indexé, ni cherché, grisé avec sa raison. Ce qu'une copie du disque contient et qui n'est plus sauvegardé : proposé (un clic, vers l'historique), jamais retiré seul.
- **Git sans risque** : jamais de copie pendant que Git écrit (`.lock`) — reporté, sinon « pas encore sur le disque » avec la raison ; modifications non commitées affichées (lues dans l'index de git) ; aucune commande git.
- **Projet suivi en place** : « Laisser en place et le suivre » au rangement ; badge et chemin réel ; jamais déplacé, archivé ni supprimé sur le PC par le Coffre ; « Retirer du Coffre » ; introuvable → « Le retrouver… » ; conversions copié ↔ suivi.

### Changé

- Les projets copiés entiers en v0.50 passent au manifeste à la première mise à jour **sans recopie** (empreintes comparées).
- Vérifier, archiver et réactiver un projet relisent d'après son manifeste ; archiver un projet qui a des fichiers non sauvegardés (hors liste par défaut) est refusé, avec la raison.
- Le texte d'un projet est lu fichier par fichier (l'ancien texte « projet entier » est relu, index dérivé).

### Données

- Migration 9 du Coffre (ajouts) : colonnes `tracked_path`, `missing_at`, `exclusions_json` sur `coffre__items`, `inner_rel` sur `coffre__versions` ; tables `coffre__inner_files` (index dérivé de ce PC) et `coffre__inner_copies` (manifeste du disque).
- Dépendance bundlée : `ignore` 7.0.14.

## [0.50.0] — 2026-11-26

Coffre : **le modèle « tout est dossier »**, qui **remplace** l'ancien (contextes, attributs, « aussi utilisé », Arrivée, import d'arborescence, liens). Tout est marqué « Expérimental ». Migration 8 du Coffre, **seulement sur un Coffre vide** ; ADR 0067.

### Ajouté

- **Dossiers et routes** : un fichier est à un seul endroit ; « Nouveau dossier » (un nom ou une route « Réseaux/Slides », les dossiers manquants créés, Annuler) et « Nouveau fichier… » (créé vide, proposé à l'ouverture : code → VS Code, un script jamais lancé sans confirmation).
- **Étiquettes** par famille (Nature, Langage, Année, Origine + site, Cours, Prof, libres) : « deviné » avec sa raison ou « choisi » (jamais remplacé) ; **étiquettes par défaut** d'un dossier (proposées aux fichiers qui y arrivent, la plus proche l'emporte, « Appliquer aux fichiers déjà présents » avec aperçu et Annuler) ; **ensembles** nommés (créer, réutiliser, renommer, supprimer) ; **copier / coller** les étiquettes (Ctrl+Maj+C / Ctrl+Maj+V, Ajouter ou Remplacer, Annuler) ; vues par étiquette.
- **Fin de route** : son intérieur se lit dans ToolBox — arbre à gauche, lecteur à droite, README par défaut, ↑ ↓ → ← Entrée, Ctrl+P ; dossiers cachés derrière une case.
- **Projet** : une Fin de route indivisible (une seule entrée : le disque le copie, l'archive et le vérifie entier), proposé à l'arrivée d'un dossier avec sa raison (`.git`, `package.json`, code…), jamais posé seul ; branche et dernier commit lus dans `.git` (sans commande git) ; « Ouvrir dans VS Code ». Badges posés ou enlevés sans bouger de fichier.
- **À ranger** en haut de la carte avec son compteur ; la carte et l'arbre ne montrent que les dossiers et s'arrêtent aux fins de route.
- Socle : une migration peut **refuser** de s'exécuter (`MigrationRefusal`) : rien n'est touché, le module n'est pas chargé mais reste activé, la migration est retentée au démarrage suivant.
- SDK : `useTaskFollow`, `runJob`, `announceJobs` (MODULES.md §5.5 bis).

### Changé

- Déposer un dossier : il arrive **tel quel** (plus de choix « Un projet / un par un / arborescence ») ; un dossier gardé « pour plus tard » est refusé (un dossier se range).
- Recherche : noms, **étiquettes** et contenu.
- Un fichier Markdown s'ouvre dans son application (ou l'aperçu), un script (`.bat`…) dans VS Code ou l'aperçu, jamais lancé.

### Retiré

- L'ancien modèle du Coffre : contextes, attributs, « aussi utilisé », liens externes, Arrivée, import d'arborescence et adoption de dossiers ajoutés à la main ; leurs routes (`/items`, `/contexts`, `/import`…) et leurs tables (migration 8). Les règles apprises (elles visaient d'anciens contextes).

### Corrigé

- **Page qui semblait figée** (déjà possible en v0.49, selon le moment) : chaque écoute des tâches ouvrait son propre flux d'événements ; avec la synchro, le Timer et l'assistant, la page atteignait les 6 connexions que le navigateur garde vers ToolBox et toute autre requête attendait sans fin. Désormais un seul flux des tâches pour toute la page (`subscribeJobs`).
- Ranger un dossier : plus de « Ranger plus tard » ni de route « À ranger » proposés pour un dossier (sans route, il va en haut du Coffre).
- **Fenêtre de mise à jour du disque** : un clic sur « Mettre à jour » ne montrait rien (la tâche pas encore reçue était lue comme finie). Désormais « Démarrage… » dès le clic, puis la jauge ; jamais deux lancements ; une tâche introuvable n'est jamais lue comme terminée. Même correction pour la vérification et la restauration du disque, et liste des tâches relue tout de suite pour archiver, réactiver, réinitialiser, déposer.

### Données

- Migration 8 du Coffre : exige un Coffre vide (sinon refus, rien n'est touché ; message : réinstaller la v0.49.0, « Réinitialiser le Coffre », revenir) ; supprime les tables de l'ancien modèle (**exception datée** à la règle, décidée par Thomas) ; crée `coffre__folders`, `coffre__items`, `coffre__labels`, `coffre__label_sets` (et recrée copies, versions, texte, Téléchargements) ; garde le disque, le journal et les réglages ; vide `coffre__rules`. Base sauvegardée avant (socle).

## [0.49.0] — 2026-11-26

Coffre : **fiabilité**. Plus jamais de page figée : toute opération longue est une tâche de fond suivie. Tout est marqué « Expérimental ». Migration 8 du socle (ajouts seulement, sauvegarde de la base avant) ; aucune migration du Coffre ; ADR 0066.

### Ajouté

- **Tâches de fond du socle** (règle MODULES.md §5.5 bis : toute opération pouvant dépasser 1 s) :
  - la requête répond tout de suite par un numéro de tâche ; l'interface suit ;
  - progression « 1 234 / 5 000 fichiers », fichier en cours, temps restant, Annuler, rang dans la file ;
  - erreurs gardées une à une avec leur raison, « Réessayer ceux-là » ;
  - une tâche qui le permet reprend seule au redémarrage, sinon elle est signalée ; fermer ToolBox pendant une tâche demande confirmation ;
  - carte de tâche partagée du SDK (`JobCard`), témoin dans la barre latérale.
- **Coffre, panneau des tâches** dans les deux onglets : dépôt (fichiers, dossier en projet, un par un), analyse et import d'une arborescence, adoption, déplacer / fusionner des contextes, archiver / réactiver, mise à jour et vérification du disque, lecture des textes, restauration depuis le disque.
- **Écarter avant de compter** : `node_modules`, `.venv`, `venv`, `__pycache__`, `.pytest_cache`, `.mypy_cache`, `.pio`, `.gradle`, `.next`, `.nuxt`, `.cache` (et dans un projet : `build`, `dist`, `bin`, `obj`, `out`, `target`) sont mis de côté avant tout comptage, empreinte ou copie ; montrés dans l'aperçu avec leur taille, décochés par défaut.
- **Seuil** : au-delà de 20 000 fichiers (après exclusions) ou 20 Go, avertissement chiffré avant de commencer : « Continuer » / « Choisir ce qu'on garde ».
- **Réinitialiser le Coffre** (Gestion › Zone sensible) :
  - aperçu de ce qui est vidé et avertissements pour ce qui n'existe que dans le Coffre (original absent ou différent, archivé, sans original), « Exporter ces éléments d'abord » ;
  - inventaire CSV + JSON toujours écrit avant ; confirmation en tapant « vider » ;
  - base sauvegardée avant ; fichiers du Coffre dans la corbeille de Windows ; seules les tables du Coffre sont vidées (règles apprises seulement si coché) ;
  - disque : rien supprimé, dossier renommé « ToolBox-Coffre-ancien-<date> » ; disque absent : renommage proposé au prochain branchement, jamais seul.

### Changé

- Déposer des fichiers : un fichier en erreur ne fait plus échouer tout le lot ; il reste à sa place d'origine, rien n'est à moitié écrit (nom temporaire, relu, puis mis en place).
- La mise à jour du disque est refusée pendant un dépôt ou un import (« Import en cours : la mise à jour sera possible à la fin ») et proposée à la fin.
- Parcours des dossiers, empreintes et copies en flux, sans bloquer le processus principal.

### Corrigé

- Reprise d'un import de projet arrêté entre le dossier mis en place et sa fiche : plus de doublon « (2) ».
- Déposer un gros projet en « un par un » figeait la page plusieurs secondes (52 902 propositions) : les dépendances sont maintenant écartées avant.

## [0.48.0] — 2026-11-24

Coffre : **organisation**. Tout est marqué « Expérimental ». Migration 7 du Coffre (ajouts seulement, sauvegarde de la base avant) ; ADR 0064 et 0065.

### Ajouté

- **Deux pages** : « Contenu » (par défaut : tes fichiers sans défiler, « Maintenant », En cours, récents, témoins Arrivée / À compléter / disque, carte et arbre, tuiles) et « Gestion » (disque, santé, corbeilles, Téléchargements, ce que le Coffre a appris, imports, réglages). Onglet retenu, Alt+1 / Alt+2. Le bandeau du disque reste visible dans les deux.
- **Gérer l'arbre des contextes** depuis ToolBox (arbre, carte, page d'un contexte : boutons, clic droit, glisser-déposer) :
  - nouveau contexte ou sous-contexte, renommer ;
  - déplacer (refusé dans lui-même ou un descendant) ;
  - fusionner (sous-contextes de même nom fusionnés, fichiers jamais écrasés « (2) », liens, cours et règles apprises qui suivent) ;
  - supprimer seulement un contexte vide (sinon « Déplacer son contenu vers… ») ;
  - réordonner les frères.

  Les fichiers sont déplacés d'un bloc, avec retour arrière en cas d'échec, et chaque action a son « Annuler ». Le disque suit par **déplacements** à la prochaine mise à jour, sans rien recopier.
- **Carte des contextes** :
  - disposition radiale calculée, stable ;
  - taille selon les éléments, couleur du contexte, pastilles « nouveau » / « pas encore sur le disque » ;
  - zoom et déplacement à la souris, à la molette et au clavier, « Tout voir » ;
  - recherche qui allume le chemin, Entrée y va ;
  - glisser un nœud sur un autre = déplacer (confirmé, Annuler) ;
  - en grand sur sa propre page, avec l'**arbre compact** à côté (clavier complet). Mesuré : 315 contextes affichés en 117 ms, 60 images/s en déplacement.
- **Sélecteur de route** unique :
  - « Cours/Thermo/Labos » (« / », « › », « \ ») ;
  - complétion tolérante par segment, insensible aux accents et à la casse (« cou/the » → « Cours/Thermo »), Tab accepte ;
  - segments « nouveau » créés seulement à la validation ; noms refusés par Windows signalés ;
  - routes récentes, route proposée, petit arbre avec « + sous-contexte ici ».
- **« Pour tous »** dans la fenêtre de rangement :
  - route, nature, origine, année, tags ajoutés / retirés ;
  - renommage par modèle `{nom}` `{n}` `{date}` `{contexte}` avec aperçu ;
  - cases par fichier (un décoché va dans Arrivée avec ses propres valeurs), valeurs « mixte », exceptions par fichier gardées ;
  - Entrée = Ranger les cochés, un seul « Annuler » pour le lot.

  Le même bloc sert à « Modifier la sélection » d'éléments rangés (Ctrl / Maj + clic ou cases, dans un contexte, une vue ou la recherche). Le **nom d'origine** est gardé, montré dans la fiche et cherchable.
- **Importer une arborescence** (Gestion, dossier glissé, clic droit Windows sur un dossier) :
  - aperçu sans écriture : contextes sous une route, fichiers et taille par dossier, doublons, fichiers système ignorés, fusions ;
  - projets de code = **un seul élément**, repérés par `.git`, `package.json`, `requirements.txt`… ou par leurs fichiers ; `node_modules`, `.venv`, `__pycache__`, `build`… décochés par défaut ;
  - copie en arrière-plan (original intact), progression, annulation, **reprise après redémarrage** ;
  - un dossier copié à la main dans le Coffre est **proposé** à l'adoption (jamais adopté seul ; adoption sans copie) ;
  - éléments « **à compléter** » (vue, « Fiche vérifiée », Modifier la sélection) ; un seul « Annuler ».

### Changé

- Renommer un contexte se fait par le même journal d'opérations (annulable ; un changement de casse seul passe par un nom temporaire). Un nouveau nom de contexte doit être un nom de dossier Windows valide tel quel.
- Créer un contexte, ou le ranger dans une route nouvelle, se défait avec « Annuler » (les contextes créés pour l'occasion partent s'ils sont vides).

### Corrigé

- Renommer un contexte filtrait les chemins avec `LIKE` (où `_` est un joker) : il compare maintenant le début exact du chemin.

## [0.47.1] — 2026-11-24

Correctifs issus de l'audit v0.45–v0.47. Aucune migration.

### Sécurité

- **Fichiers qui exécutent du code** : la liste des extensions jamais ouvertes sans la question qui nomme le fichier est complétée d'après les pièces jointes bloquées par Outlook et les types dangereux de Windows (Python `.py`, `.pyw`, `.pyz`…, `.ahk`, `.chm`, `.appref-ms`, `.settingcontent-ms`, `.ws`, `.vb`, `.psd1`, `.ps1xml`, `.mst`…). Les images de disque (`.iso`, `.img`, `.vhd`, `.vhdx`) demandent aussi confirmation : les ouvrir monte un lecteur.
- **Coffre** : un double-clic sur un fichier de code (`.py`, `.js`, `.ps1`, `.sh`, `.bat`…) ouvre VS Code s'il est installé, sinon l'aperçu de ToolBox ; jamais l'application associée de Windows (qui pourrait le lancer).
- **Fichiers Office** : décompression bornée (100 Mo par partie et en tout, 10 000 parties) ; au-delà, « illisible : trop gros ».
- **PDF** : pdf.js 6 n'exécute aucun code construit depuis le fichier (plus d'option `isEvalSupported` ni de chemin `eval`) ; un test le vérifie pour l'aperçu et l'extraction.

### Changé

- **Coffre** : la lecture des textes se fait hors du fil du serveur (un worker) ; 60 s au plus par fichier (« illisible : trop long », relu au démarrage suivant) ; un worker qui s'arrête est remplacé. ToolBox reste fluide pendant la première lecture.

### Corrigé

- Test de synchro instable (« Facultatif changé des deux côtés ») : le moteur était déterministe, le test supposait un ordre d'horloge ; rendu déterministe, et un test vérifie le même gagnant sur les deux appareils à horloge égale.

## [0.47.0] — 2026-11-24

Coffre : **retrouver et ranger plus vite** ; socle : **recherche partout**, **fenêtres de lecture**, **fichiers envoyés par Windows**, **restaurer ToolBox depuis une sauvegarde**. Tout est marqué « Expérimental ». Migrations 3 à 6 du Coffre (ajouts seulement, sauvegarde de la base avant).

### Ajouté

- **Recherche dans le contenu** (Coffre) : texte des PDF (par page), Markdown, texte, HTML (sans script ni style), code, Word / PowerPoint (par diapositive) / Excel, et des fichiers texte d'un projet ; extrait en arrière-plan (priorité basse, interrompu à la fermeture, repris au démarrage, progression dans la Santé) dans un index gardé sur le PC (les archivés restent cherchables disque débranché). Insensible aux accents et à la casse. PDF scanné : « pas de texte » (pas d'OCR). Résultats groupés par élément, extraits surlignés, page ; un clic ouvre l'aperçu à la bonne page, le mot surligné ; pastilles. Mesure : 3000 éléments, 5 à 19 ms côté serveur.
- **Recherche partout** (Ctrl+K, toutes les pages) : les outils et les résultats des modules qui la fournissent (`ctx.search`, le Coffre d'abord) ; « Tous les résultats ». Le champ de la barre latérale reste un filtre des outils.
- **Lecteurs** : PDF (pages à la demande, zoom, aller à la page, chercher dans le document, texte sélectionnable), code avec numéros de ligne, sommaire d'un Markdown, zoom d'une image.
- **Lire en plein écran** (aperçu, carte, clic droit) : une **fenêtre à part** (Alt+Tab, plusieurs à la fois), sans l'interface de ToolBox, les mêmes lecteurs ; F11 ; place et taille retenues ; « Ouvrir dans VS Code » pour du code ; un archivé lu depuis le disque.
- **« Ranger dans ToolBox »** dans le clic droit de l'explorateur et dans « Envoyer vers » (pour ton compte, sans administrateur) : ajoutés par l'installateur, retirés par la désinstallation (vérifié par la CI), à retirer / remettre dans Réglages › Général. Plusieurs fichiers : une seule fenêtre de rangement ; ToolBox fermé : il démarre et l'ouvre.
- **Proposer de ranger mes nouveaux téléchargements** (Réglages › Coffre, **désactivé par défaut**) : seulement les fichiers arrivés après l'activation, téléchargements en cours attendus, ceux déjà dans le Coffre écartés ; un compteur (accueil, barre latérale), « Ranger » / « Ignorer » ; « Proposer aussi les fichiers déjà présents ». Notification Windows à part, désactivée aussi. L'original n'est jamais déplacé ni supprimé.
- **Apprentissage des corrections** : site → contexte, mot du nom → contexte, extension dans un contexte → nature ; confiance qui monte (confirmée) ou baisse (corrigée) ; raison au survol ; « Ce que le Coffre a appris » dans Réglages › Coffre (modifier, supprimer, « Tout oublier »). Une valeur choisie n'est jamais remplacée.
- **« Maintenant »** : pendant un cours de l'Agenda (ou 15 min avant), son contexte et ses éléments récents en haut de l'accueil du Coffre ; « Lié au cours … » sur la page d'un contexte. Agenda : `coursesNow` (lecture seule).
- **Restaurer ToolBox depuis une sauvegarde** (Réglages › Sauvegardes) : aperçu (date, version, modules, éléments), base plus récente refusée, base actuelle sauvegardée d'abord, remplacement au redémarrage, retour automatique si échec ; le téléphone refait une première synchro (Fusionner). Le Coffre propose ensuite de récupérer ses fichiers depuis le disque.
- Smoke test : pdf.js dans l'app empaquetée, fenêtre de lecture. ADR 0056 à 0063.

### Changé

- Ctrl+K ouvre la recherche du socle partout (avant : le champ de la barre latérale, ou la recherche du Coffre dans le Coffre).
- La base garde la version de ToolBox qui l'a ouverte en dernier (`core__meta.app_version`).

## [0.46.0] — 2026-11-23

Coffre : **le disque externe**. Le PC garde les éléments actifs, le disque garde tout. Tout est marqué « Expérimental ». Migration 2 du Coffre (ajouts seulement, sauvegarde de la base avant).

### Ajouté

- **Disque du coffre** (Réglages › Coffre) : un dossier choisi sur n'importe quel volume ; ToolBox y crée `ToolBox-Coffre` et un fichier d'identité. Le disque est reconnu par cette identité, jamais par sa lettre (E: aujourd'hui, F: demain), et cherché en lecture seule. « Oublier ce disque » ne touche à rien sur le disque. Témoin dans les pages du Coffre (« Disque branché », « Disque absent · dernière mise à jour il y a 3 jours », « 12 éléments seulement sur ce PC ») et point dans la barre latérale.
- **Trois états** : « pas encore sur le disque » (le seul fragile : marque sur la carte, compteur, filtre, page), « actif », « archivé ». Un fichier modifié sur le PC, même par une autre application, est vu (taille et date, puis empreinte ; fichier par fichier pour un projet).
- **Mettre à jour, par un clic** (jamais automatique) :
  - bandeau « 12 à copier, 3 à mettre à jour, 2 à déplacer, 1 vers la corbeille » ;
  - plan détaillé, place nécessaire et place libre ; refus clair **avant** d'écrire s'il en manque ;
  - chaque copie : écrite sous un nom temporaire, relue, comparée, puis mise en place sans rien remplacer ; en flux (gros fichiers), avec progression et « Annuler » ;
  - une annulation ou un débranchement laisse le disque cohérent ;
  - changements de contexte et renommages reproduits, suppressions vers la corbeille du disque ;
  - à la fin : copie cohérente de la base, fiches (JSON), manifeste ;
  - compte rendu et « Éjecter le disque ».
- **Historique des versions** : une version modifiée envoie l'ancienne dans l'historique du disque, avec une place réservée en Go (20 par défaut). Les plus anciennes partent d'abord ; jamais les fichiers actuels, les archives ni la corbeille. Une version plus grosse que la place réservée est gardée et signalée. « Versions sur le disque » dans l'aperçu, « Restaurer cette version » (confirmation, « Annuler »).
- **Corbeille du disque** : ce qui est supprimé du Coffre y reste. Rien n'y est effacé seul ; après 30 jours, ToolBox propose de l'effacer (liste, confirmation). « Récupérer » tant qu'il y est, avec sa fiche.
- **Archiver** (carte, clic droit, sélection multiple) : disque branché et élément actif ; les deux copies sont relues, puis celle du PC est retirée. La confirmation dit la place libérée. Un archivé reste visible (grisé, « sur le disque dur ») et trouvable. Il se lit depuis le disque ; il s'ouvre en « Réactiver pour le modifier » ou « Ouvrir une copie en lecture ». **Réactiver** : place du PC vérifiée, copie relue. Suggestions « pas ouverts depuis 6 mois », jamais appliquées seules.
- **Restaurer depuis un disque** (Réglages › Coffre, ou l'accueil d'un Coffre vide) : aperçu, puis confirmation explicite. Les fiches sont reprises et les actifs recopiés, empreintes vérifiées ; les archivés restent sur le disque. Un PC qui a déjà des données : la base est sauvegardée avant, et aucun de ses fichiers n'est remplacé.
- **Santé** : jauge du PC (Coffre / reste / libre), jauge du disque (actuels / historique / corbeille / libre), dernière mise à jour. « Vérifier le disque » relit chaque fichier et compare son empreinte ; rien n'est corrigé seul, « Recopier depuis le PC » est proposé.
- « Aussi utilisé dans… » dans la fiche ; « Retirer la couverture » d'un contexte.
- **Socle** : `ctx.files.allowMediaRoot` (lire un dossier externe choisi par l'utilisateur), `ctx.db.snapshotTo` (copie cohérente de la base vers un chemin), `nav.badge` (indicateur d'un module dans la barre latérale). **SDK** : `Gauge` en plusieurs segments. ADR 0054 et 0055.
- **CI Windows** : le disque du coffre sur un vrai volume NTFS (disque virtuel, lettre changée, chemin long, vérification).

### Changé

- Un contexte ne peut pas prendre le nom `_ToolBox` (dossier de ToolBox sur le disque) ; comparaison sans casse pour `_Arrivée` et `_Corbeille`.
- Effacer définitivement depuis la corbeille du Coffre garde la fiche d'un élément déjà sur le disque (récupérable depuis la corbeille du disque).

## [0.45.0] — 2026-11-23

Nouveau module **Coffre** (PC, marqué « Expérimental ») : garder, ranger, retrouver et ouvrir ses fichiers. Cahier des charges complet dans `docs/coffre/CAHIER-DES-CHARGES.md`. Migration 1 du Coffre (création de ses tables) ; aucune autre migration.

### Ajouté

- **Coffre — déposer et ranger** : glisser des fichiers ou des dossiers n'importe où sur une page du Coffre ouvre la fenêtre de rangement : aperçu à gauche, fiche pré-remplie à droite (contexte, nature, origine, langage, application, prof, année, site, tags), chaque valeur devinée marquée « deviné » avec sa raison au survol, modifiable en un clic (liste avec recherche, création d'un contexte ou d'un tag sur place). Entrée = Ranger ; « Ranger plus tard » (Arrivée) ; plusieurs fichiers : une proposition chacun et « Tout valider ». Sur une tuile ou la page d'un contexte : ce contexte. Un dossier : « Un projet » ou « Les fichiers un par un ». « Ajouter un lien externe… » (laissé à sa place, non sauvegardé, marqué partout). Doublon : « Déjà dans le coffre : … », « Ouvrir l'existant » / « Garder quand même ». Animation vers la tuile (réglage « Animations », respecte « réduire les animations » du système), message avec « Annuler ».
- **Coffre — déductions** : extension (nature, langage, application), marque Windows « téléchargé depuis Internet » lue sur l'original (site d'origine, même contexte qu'un fichier déjà rangé du même site), mots du nom ↔ contextes existants et cours de l'Agenda (codes, noms, profs ; service `agenda.courses()` facultatif), année ; sans indice : rien. Une valeur choisie n'est jamais remplacée par une déduction.
- **Coffre — retrouver et voir** : accueil tableau de bord (recherche Ctrl+K, « En cours », récents, Arrivée, tuiles des contextes par famille, santé du coffre : jauge du disque, éléments, place, corbeille) ; page de contexte (couleur, couverture, cours de l'Agenda : code, profs, prochain créneau ; filtres en pastilles combinables ; cartes ou liste triable, choix retenu) ; vues par attribut (« Python », « Prof … ») ; Arrivée ; corbeille du Coffre (Récupérer, Effacer définitivement après confirmation).
- **Coffre — aperçu grand format** (Espace ou clic sur l'aperçu) : lecteur au centre, fiche modifiable à côté, ← → suivant / précédent, Échap. Lecteurs par un registre générique : PDF (pdf.js local), images, texte, code coloré, Markdown (sans HTML brut ni image), vidéo et son, page HTML isolée (aucun script, aucune requête).
- **Coffre — ouvrir** : double-clic = son application ; « Ouvrir dans… » ; projet de code : « Ouvrir dans VS Code » s'il est installé, sinon l'explorateur ; un programme ou un script n'est jamais lancé sans une question qui le nomme (refusé aussi par le socle sans cette confirmation).
- **Socle** : `ctx.files.libraryDir` / `libraryPath` (fichiers de l'utilisateur gardés par un module, `userData/<module>`, jamais effacés à la désinstallation), `ctx.files.provenance` (Mark of the Web), `ctx.files.open(path, { runnable })` (exécutable refusé sans confirmation) ; `isRunnable`, `parseZoneIdentifier` dans `@hub/sdk/core` ; palette des catégories partagée `@hub/sdk/palette`. ADR 0051, 0052, 0053.
- **SDK — composants « atelier »** : `Gauge` (jauge circulaire), `Counter`, `ReliefCard` (carte en relief avec aperçu), `FilterPill`, `ContextTile` ; jetons du thème seulement, une seule couleur vive (l'accent).
- **Agenda** : service en lecture seule `agenda.courses()` (cours importés : nom, code, profs, prochain créneau).
- **CI Windows** : installation silencieuse, fichier témoin dans le dossier du Coffre, désinstallation, le fichier doit rester (`scripts/uninstall-keeps-data.ps1`).

### Dépendances

- `pdfjs-dist` 6.5.438, `highlight.js` 11.12.0, `markdown-it` 15.0.3 (bundlées, en `devDependencies`) ; aucune alerte `npm audit` les concernant.

## [0.44.0] — 2026-11-20

Agenda : copier une image du calendrier (la vue affichée) pour partager ses dispos. Aucune migration. Marqué « Expérimental ».

### Ajouté

- **Agenda — « Copier l'image »** (bouton de la barre et clic droit sur le fond de la grille) : une image dédiée de la vue affichée — semaine (passée ou future), mois, jour sur le téléphone — avec toute la plage d'heures, les catégories allumées et leurs couleurs, les journées, les deadlines, les facultatifs hachurés et la légende ; rien de l'interface. PC : dans le presse-papiers (Ctrl+V dans une discussion) ; téléphone : menu de partage d'Android.
- Menu de l'image : « Détails » / « Dispos seulement » (chaque bloc dit « Occupé », sans titre, lieu ni note ; sans deadlines ni légende), « Thème clair » / « Thème de l'app » (retenus sur l'appareil), « Enregistrer l'image… ».
- SDK : `copyImage` (presse-papiers), `useContextMenu().openAt` (menu d'un bouton), icône `share`.

### Changé

- Téléphone : une copie mise dans le cache pour un partage (« Enregistrer sous ») est supprimée ensuite (au retour sur l'app, 5 min au plus, tout de suite si le partage est annulé ; balayage au démarrage).

## [0.43.0] — 2026-11-18

Agenda : les catégories deviennent de vrais objets (identifiant, réglages qui agissent) et le type (Rendez-vous, Deadline) est porté par chaque élément ; correctif prévu en v0.41.1 (Rendez-vous par défaut, jamais de tâche par la destination Rendez-vous, « Convertir »). Migration 7 de l'Agenda (ajouts seulement, sauvegarde avant). Tout est marqué « Expérimental ».

### Ajouté

- **Agenda — Convertir** : « Convertir en tâche » (fiche et clic droit d'un rendez-vous) et « Convertir en rendez-vous » (fiche et clic droit d'une tâche prévue ou avec échéance) ; une action, « Annuler » remet exactement l'état d'avant, le timer associé suit.
- **Agenda — réglages de catégorie qui agissent** : « Chevauchements signalés », type par défaut, durée et lieu par défaut (pré-remplis dans la fiche et dans un créneau vide).
- **Agenda — catégorie d'une tâche** : « Catégorie dans l'Agenda » dans la fiche de tâche (table de l'Agenda ; la To-do ne change pas).
- **Agenda — type** : « Type » dans la fiche (Rendez-vous / Deadline), « En faire une deadline / un rendez-vous » au clic droit (« Annuler ») ; une deadline peut être dans n'importe quelle catégorie (couleur de la catégorie) ; « deadline rendu rapport jeudi 23h59 » (ou « échéance : … ») dans la barre et dans la destination Rendez-vous de la barre « Ajouter ».

### Changé

- **Créneau vide** : « Rendez-vous » est le bouton principal et le choix de la touche Entrée ; « Tâche » seulement par son propre clic.
- **Destination « Rendez-vous »** de la barre « Ajouter » : ne crée jamais de tâche (sans date ni heure, ou « ~1h » sans heure : rien n'est écrit, message clair).
- **Renommer une catégorie** ne touche que la catégorie (les éléments la désignent par son identifiant) ; un réimport suit le renommage.
- **Changer de catégorie ne change plus le type** d'un élément (en v0.42, la forme de la catégorie le décidait).

### Données

- Migration 7 de l'Agenda (ajouts) : colonnes de réglage des catégories, `category_id` et `kind` des événements, `category_id` de la semaine type, `mapping_ids` et `default_category_id` des sources, table `agenda__task_categories`, colonne `found` (catégorie seulement trouvée dans les données : pas d'interrupteur hors de sa période, comme en v0.42) ; une ligne par catégorie connue (identifiant tiré du nom, le même sur le PC et le téléphone ; les lignes de la v0.42 gardent les leurs). Sauvegarde automatique avant ; aucune colonne existante réécrite (md5 vérifié), semaine et charge identiques au pixel.
- To-do : `restoreTask` et `timerPref` dans le service (pour « Convertir »), sans migration.

## [0.42.0] — 2026-11-17

Agenda : catégories gérées par Thomas et forme « Deadline » ; menu contextuel commun (clic droit, clavier, appui long) ; deux retouches de Courses sur le téléphone. Migration 6 de l'Agenda (ajouts seulement, sauvegarde avant). Tout est marqué « Expérimental ».

### Ajouté

- **Agenda — catégories** (Réglages › Agenda › Catégories) : la liste de toutes les catégories (pastille, forme, nombre d'éléments) ; « Nouvelle catégorie » (aussi depuis la fiche, la barre de saisie, un créneau vide et la semaine type : « Nouvelle catégorie… », sans quitter) ; **couleur** parmi 16 teintes définies pour les thèmes clairs et sombres (contraste vérifié dans tous les thèmes) ou couleur libre (encre lisible calculée, avertissement si le contraste reste faible), « Revenir à la couleur d'origine » ; comptée dans la charge ; allumée par défaut ; ordre. Tes catégories : renommer (événements, semaine type, correspondances d'import et réimport suivent ; sauvegarde ; « Annuler ») et supprimer (éléments déplacés, jamais supprimés ; sauvegarde ; « Annuler »). Fixes et autres outils : la couleur seulement. Sans action de Thomas, tout reste comme avant (grille identique au pixel).
- **Agenda — Deadline** : un moment (date, heure facultative, pas de fin) ; trait rouge en travers du jour avec icône, titre et heure (au-dessus des blocs sans les cacher), bande dans « Journée » sans heure ; téléphone : la même logique dans la liste du jour ; jamais dans la charge ni les chevauchements ; « Faite » (atténuée, barrée, « Annuler ») ; ligne « Deadlines » (semaine + 7 jours, en retard comprises, temps restant, masquable) ; temps restant dans l'aperçu et la fiche.
- **Menu contextuel commun** (`@hub/sdk`, ADR 0048, MODULES.md §7.7) : clic droit, touche Menu / Maj+F10, appui long (500 ms) sur le téléphone ; flèches, Entrée, Échap, sous-menu ; action désactivée avec sa raison ; action dangereuse toujours confirmée.
- **Clic droit sur l'Agenda** : Ouvrir la fiche, Facultatif / Obligatoire, Faite / À refaire, Lancer le timer…, Changer de catégorie, Couleur de cette catégorie…, Supprimer (question, « Annuler ») ; un élément d'un autre outil : « Ouvrir dans son outil ».
- **Clic droit sur la barre des outils** : Ouvrir, Monter / Descendre, Déplacer vers, **Masquer de la barre** (« Annuler » ; « Afficher les outils masqués » dans Réglages › Modules), Réglages de l'outil.

### Changé

- La barre des outils utilise le menu commun (l'ancien menu du shell est retiré ; « Déplacer vers » est un sous-menu).
- **Courses (téléphone)** : la barre d'onglets se fond au bord quand elle défile ; « ‹ Semaine · Cette semaine · Semaine › » sur une seule ligne à 412 px.

### Données

- Migration 6 de l'Agenda (ajouts) : table `agenda__categories` (seulement les changements et les catégories de Thomas, synchronisée) et colonne `done_at` des événements. Sauvegarde automatique avant ; aucune donnée existante réécrite.
- Disposition de la barre : champ facultatif `hidden` (outils masqués), propre au PC.

## [0.41.0] — 2026-11-17

Agenda : « Nom · lieu », aperçu au survol, fiche à portée de vue, titres d'école recalculés ; témoin de synchro sur le PC et « Réseaux et adresses » ; check-up de l'app. Aucune migration.

### Ajouté

- **Agenda — « Titre · Lieu »** dans les blocs (semaine PC, vue jour téléphone) ; le lieu est coupé avant le titre, les lieux multiples d'un import en abrégé (« 2F51, 2E51… »). Affichage seul.
- **Agenda — « Recalculer les titres »** d'une source importée (Réglages › Agenda › Sources), sans le fichier : même aperçu que l'import, écriture sur « Appliquer » (sauvegarde avant, « Annuler »). Bandeau discret quand de meilleurs titres sont disponibles.
- **Agenda — aperçu au survol** (PC) : une carte de lecture après 400 ms sur un bloc ou une tâche « À caser » (titre, heures, lieu complet, catégorie, note, code et source d'un import, état d'une tâche…). Remplace l'info-bulle.
- **Agenda — la fiche s'ouvre à droite** (PC, fenêtre de 900 px ou plus), visible quel que soit le défilement ; fenêtre étroite : la page défile jusqu'à elle et revient au bloc.
- **Témoin de synchro sur le PC** (barre latérale) : arrêtée, en attente, synchronisé il y a …, bloquée et pourquoi.
- **« Réseaux et adresses »** (PC et téléphone) : profil Windows du réseau (Privé / Public, lecture seule), réseaux / adresses connus et nommés, dernier échec, « Oublier » avec « Annuler », 50 derniers essais.

### Changé

- **Badges « Expérimental »** retirés de ce que Thomas a validé (Agenda, import ICS et Sources, « Facultatif », synchro, Timer et sa notification) ; ajoutés aux nouveautés.
- **Boutons-icônes** : le « + » de la barre latérale est centré ; mêmes tailles partout (30 × 30, icône de 16 px).
- Le téléphone envoie ses versions dès « hello » : une différence est aussi refusée par le PC, qui le montre dans son témoin.

## [0.40.1] — 2026-11-16

Synchro : horloge correcte des champs restés à leur valeur par défaut. Aucune migration.

### Corrigé

- **Synchro PC ↔ téléphone** : un champ jamais modifié depuis sa création (« Facultatif » de l'Agenda, timer associé d'une tâche ou d'un événement, colonnes de source d'un import, et toute colonne ajoutée plus tard) pouvait perdre un vrai changement fait sur l'autre appareil quand un autre champ du même élément avait été modifié ici entre deux synchros : un appareil gardait le changement, l'autre non. Les deux changements sont maintenant gardés sur les deux appareils ; si le même champ est changé des deux côtés, le plus récent gagne et l'autre va dans « Conflits », comme pour les autres champs.

### Changé

- **Versions** : le PC et le téléphone doivent être tous deux en 0.40.1 pour se synchroniser (version des règles du moteur comparée avec celles des migrations). En attendant, l'appareil en retard demande la mise à jour et ses changements attendent, intacts.

## [0.40.0] — 2026-11-15

Agenda : correctif du glisser / étirer / créer, événements « facultatifs ». Migration 5 de l'Agenda (ajout seul). Il n'y a pas de version 0.39.

### Corrigé

- **Glisser, étirer, créer dans la semaine** (régression v0.38) : le fantôme était une bande d'environ 14 px collée à gauche de la colonne, sans heure lisible. Il reprend toute la largeur de la colonne et montre toujours « 08:15 – 09:00 · 45 min », dedans ou juste dessous quand il est court.

### Ajouté

- **Facultatif** (Expérimental) : case dans la fiche d'un événement de l'Agenda (PC et téléphone). L'événement reste affiché, atténué et hachuré, mais ne compte plus ni dans les conflits (pas de ⚠ ni de contour) ni dans la charge et le temps libre. Par élément, avec « Annuler » ; jamais touché par un réimport.

## [0.38.0] — 2026-11-15

Agenda : lisibilité des blocs, « Cuisine » séparée des « Repas », titres de l'import d'école. Aucune migration.

### Changé

- **Blocs de la semaine** (PC et téléphone) : plus de case à cocher sur les blocs ni sur les lignes de la vue jour. On coche dans la fiche de la tâche, case « Faite » en haut (« À refaire » quand elle est faite), avec « Annuler ». Le **titre d'abord** : un bloc de 45 min ou moins tient sur une ligne (titre, puis l'heure s'il reste de la place) ; marges réduites, police inchangée ; « … » quand ça déborde. Le ⚠ « prévue après son échéance » n'apparaît plus sur une tâche faite.
- **Cuisine** : les séances de batch cooking (Courses) sont dans une nouvelle catégorie « Cuisine », allumée par défaut et comptée dans la charge ; les repas restent dans « Repas » (éteint par défaut).
- **Import d'un horaire d'école** : le titre d'un cours vient de la ligne « Act: » de la description (le SUMMARY devient le code) ; le type d'examen (« · Écrit », « · Oral ») est trouvé dans la description ; note sans la ligne de titre, sans « Ens: » vide, « Rem » → « Remarque ». Un réimport propose les nouveaux titres en « modifiés », sans doublon.

## [0.37.0] — 2026-11-15

Agenda : importer un calendrier (ICS, puis CSV et Excel) dans une source liée à des catégories. Nouveautés marquées « Expérimental ». Migration 4 de l'Agenda (ajouts seulement).

### Ajouté

- **Agenda › Importer** (PC) :
  - `.ics` lu sur le PC : fuseaux (TZID, VTIMEZONE, UTC), journées entières, répétitions hebdomadaires et quotidiennes dépliées en séances (COUNT, UNTIL, plusieurs jours, INTERVAL, EXDATE, RECURRENCE-ID) ; règle non prise en charge = erreur listée avec sa ligne ;
  - `.csv` et `.xlsx` : modèle à télécharger, écran des colonnes, dates `JJ/MM/AAAA`, `AAAA-MM-JJ`, heures `8h30`, `08:30`, dates d'Excel ;
  - correspondance des catégories du fichier (« H » → Cours, « X » → Examens), période (à partir d'aujourd'hui ou tout), titre court ou avec le code ;
  - **aperçu sans écriture** : à ajouter, identiques, modifiés (avec les différences), disparus, ignorés, erreurs ; « modifié par toi » et disparus décochés ;
  - sauvegarde avant, une transaction, « Annuler l'import » ; réimporter le même fichier n'écrit rien.
- **Sources** (Réglages › Agenda) : renommer, changer les catégories (appliqué aux événements), réimporter, supprimer (restaurable).
- Détail d'un événement importé : sa source et son texte d'origine. Le téléphone reçoit les événements importés par la synchro.
- Contrat de module : `settingsPanel` (un panneau à soi dans Réglages, MODULES.md §7.6, ADR 0047).
- Dépendance de build : `fflate` 0.8.3 (lecture et écriture des `.xlsx`).

## [0.36.2] — 2026-11-15

Suites de l'audit v0.36.1, décidées par Thomas (B1, B2, B3, B7, B8). Aucune migration.

### Corrigé

- **Date du jour en heure locale** (et non UTC) :
  - Courses, « Cette semaine » : le lundi entre minuit et 1 h (2 h en été), la bonne semaine ;
  - Boîte à idées, export : nom du fichier, « exportées le », « créée le » / « modifiée le » ;
  - nom proposé pour l'export d'une sauvegarde ;
  - noms des exports de l'assistant.

### Ajouté

- Badge « Expérimental » sur la barre « Ajouter » (PC et téléphone) et sur « Lancer un timer » du Sport.
- Téléphone : `dataExtractionRules` : rien ne part ni vers le cloud ni vers un autre téléphone par la sauvegarde Android. Au changement de téléphone, les données passent par la synchro avec le PC. La CI le vérifie dans l'APK.

### Retiré

- Routes jamais appelées : assistant `POST /bar/open`, `POST /ollama/open-download` ; Analyse du master `POST /quick-check`.
- Appli d'essai `mobile/probe/` et son workflow (essai validé le 05/11/2026).

## [0.36.1] — 2026-11-14

Passe de nettoyage et d'audit : aucun changement visible, sauf le petit défaut demandé (un seul message après un lancement de timer). Aucune migration.

### Corrigé

- Fiche de tâche, rendez-vous, séance de Sport : après « Lancer un timer », un seul message (« Son timer tourne · ouvrir le Timer »).
- `ws` 8.22.0 : faille haute corrigée (GHSA-96hv-2xvq-fx4p) sur le canal direct de la synchro.
- Tests : le même fuseau horaire partout (UTC). Les références du Timer échouaient sur un PC réglé sur Bruxelles.

### Retiré (code mort, rien de visible)

- Classes CSS jamais utilisées (Agenda, Courses, Analyse du master, Stats YouTube) ; fonctions `sameHotkey`, `cookKey`, `totalPortions`, type `VersionInfo`.

### Ajouté (tests)

- Chaque module du téléphone démarre seul, sur le PC et sur le téléphone (`tests/modules-alone.test.ts`).
- Composants prêtés : rendu chez le prêteur, repli quand il est absent (`tests/lent.test.ts`).
- Un lot de synchro forgé est refusé en entier (`tests/sync/forged-batch.test.ts`).
- Un test sans assertion échoue (`expect.requireAssertions`).

### Modifié

- CI Android : `android-actions/setup-android` v4 (Node 24).
- Docs alignées sur le code (ARCHITECTURE, MODULES, CLAUDE.md, README du Timer, note datée dans l'ADR 0046).

## [0.36.0] — 2026-11-13

Session « Interconnexions : agir sur place depuis l'Agenda, Timer depuis l'Agenda, barre « Ajouter » partout ». Nouveautés marquées **Expérimental**.

### Ajouté

- **Composants prêtés entre modules** (ADR 0046, MODULES.md §7.5) : un module prête un composant (`provides`). Les autres l'affichent avec `<Lent name="…">`, rendu dans le contexte de son propriétaire : il écrit par sa propre API. Module absent = rien d'affiché.
- **Agenda, fiche de tâche complète** : la To-do prête sa fiche (`todo.taskEditor`). On y trouve tous les champs avec les validations de la To-do (le même formulaire que le crayon de la liste), plus « Faite », « Retirer de l'agenda », « Supprimer » (confirmation, puis « Annuler ») et « Ouvrir dans la To-do ». Elle s'ouvre depuis la semaine, le jour, le mois et « À caser ».
- **Agenda, cocher** une tâche sur son bloc ou dans la fiche, avec « Annuler ».
- **Agenda, créer dans un créneau vide** :
  - un clic donne 30 min au quart d'heure ; un glissé donne la durée couverte ;
  - choix « Tâche » (Entrée) ou « Rendez-vous » ; Échap annule ; rien n'est créé avant la validation ;
  - sur le téléphone, la vue jour liste les trous libres (30 min au moins), et un toucher ouvre la même saisie.
- **Agenda, rendez-vous modifiable sur place**, avec « Annuler » qui remet les valeurs d'avant.
- **« Lancer un timer »**, un bouton prêté par le Timer (`timer.launch`) :
  - dans la fiche d'une tâche, dans le détail d'un rendez-vous et dans le détail d'une séance de Sport ;
  - choix : durée du bloc, pomodoro 25/5 ou un préréglage ;
  - sur une tâche, le timer y est lié (« Tâche terminée ? » la coche) ;
  - sur un rendez-vous ou une séance, il porte son titre et une référence générique (`subject`).
- **Timer associé** (« Associer ce choix ») à une tâche, un rendez-vous ou une entrée de la semaine type. Il est synchronisé, et le bouton devient « Lancer : pomodoro 25/5 » en un clic.
- **Timer déjà en cours** : le bouton le dit, puis l'arrête après confirmation. Un bloc dont le timer tourne porte une petite icône.
- **Barre « Ajouter »** :
  - accès par « + » en haut de la barre latérale, par **Ctrl+N** (réglable dans Réglages › Apparence, désactivable) ou par « + » flottant sur le téléphone ;
  - une saisie avec aperçu, trois destinations déclarées par les modules (`quickAdd`) : Tâche (par défaut), Rendez-vous, Idée ; Tab pour changer ;
  - après l'ajout : « Annuler » et « Ouvrir ».

### Modifié

- Migrations, ajouts seuls, colonnes vides par défaut :
  - To-do v6 (`timer_pref`) ;
  - Timer v4 (`subject`) ;
  - Agenda v3 (`timer_pref` sur les événements et la semaine type).
- Service `todo` : `deleteTask`. Le service `timer.current()` donne `subject`.
- Références To-do, Timer, Idées, Agenda : seuls des champs ajoutés (vides).

## [0.35.0] — 2026-11-12

Session « Agenda : tâches prévues à une heure, glisser-déposer, catégories du quotidien masquées par défaut ». Nouveautés marquées **Expérimental**.

### Ajouté

- **To-do : heure prévue** (« prévu le … à … ») d'une tâche, distincte de l'échéance ; 30 min par défaut si la tâche n'a pas de durée estimée au moment où elle est placée. Détail : « Prévu le », « à », « Retirer de l'agenda » ; liste : « mer. 18 nov. 14:00 » ; prévue après son échéance : signalée.
- **Saisie rapide** : une heure qui finit la phrase est l'heure prévue (« appeler Paul 14h », « réviser ~2h mercredi 14h », « … jeudi 9h avant vendredi ») ; dans la barre de l'Agenda, seulement dans une phrase « ~ ».
- **Agenda : tâches prévues** dans la semaine (la même donnée que la To-do, modifiée par son service, dans les deux sens et sur les deux appareils) ; cochées : barrées ; détail avec jour, heure, durée, « Retirer de l'agenda ».
- **Glisser-déposer (PC)** : une tâche de « À caser » vers la grille, un bloc vers une autre heure ou un autre jour, son bas pour la durée ; magnétisme au quart d'heure, 15 min au moins ; occurrence de la semaine type : cette fois-ci seulement ; aperçu, Échap, une seule écriture au dépôt, « Annuler ».
- **Interrupteurs de catégorie** : allumée = affichée et comptée (charge, libre, chevauchements) ; éteinte = ni l'un ni l'autre. Sport, Repas et Timer éteints par défaut (réglage « Catégories éteintes par défaut »), choix propre à chaque appareil ; bilan « hors Sport, Repas ».

### Modifié

- **Sens d'une phrase de la To-do (choisi par Thomas)** : « appeler Paul 14h » donnait le titre « appeler Paul 14h » ; c'est maintenant « appeler Paul » prévue à 14:00 (« ce n'est pas une heure » garde l'ancien sens).
- Migration To-do v5 (colonne `planned_at`, ajout seul) ; contrat du calendrier : `CalendarEvent.itemId` (ADR 0045, complément) ; service `todo` : `planTask`.
- Références To-do, Timer, Idées, Agenda : seuls des champs ajoutés (vides ; pour l'Agenda, `tasks` vide et `categoriesOff` = la liste du réglage).

## [0.34.0] — 2026-11-12

Session « Agenda + durée estimée dans la To-do ». Les nouveautés sont marquées **Expérimental**.

### Ajouté

- **Module Agenda** (Outils, PC et téléphone, synchronisé) : événements à heure fixe, sur la journée ou sur plusieurs jours (lieu, note, catégorie) ; **semaine type** avec annulation ou déplacement d'une seule occurrence ; **barre de saisie** en français avec aperçu (« dentiste jeudi 14h 1h », « week-end scout 13-15 février », « badminton tous les jeudis 19h 2h », « préparer la réunion ~1h avant vendredi » → tâche de la To-do) ; formulaire détaillé facultatif.
- **Semaine (PC)** : colonnes par jour (plage 7 h – 23 h réglable), bandes journée / plusieurs jours, « À caser » (tâches de la To-do, jamais recopiées), barre de charge par catégorie (léger / chargé / saturé), « X h de libre · Y h à caser · + N tâches sans durée », chevauchements signalés, calques par catégorie (réglage local), vue mois. **Téléphone** : vue jour par jour, glisser pour changer de jour. Guide court, carte d'accueil.
- **To-do : durée estimée** (« ~2h », « ~30min » dans l'ajout rapide, champ dans le détail, « ~2 h » affiché) ; exposée par le service `todo` et le calendrier.
- **Contrat du calendrier** (ajouts seulement, ADR 0045) : catégorie lisible par source ou événement, `endDate` pour plusieurs jours, éléments « à caser » (`unscheduled`), `ctx.calendar.query`.

### Modifié

- Les dates en français de la To-do sont partagées dans le SDK (`@hub/sdk/dates`), lues aussi par l'Agenda.
- Migration To-do v4 (colonne `duration_min`, ajout seul) ; références de non-régression To-do, Timer et Boîte à idées : seul le champ ajouté (`durationMin: null`) change.
- CLAUDE.md : lint, typecheck et tests verts avant chaque commit.

## [0.33.0] — 2026-11-09

Session « Version téléphone, étape 5b ». **Synchro non activée : le PC se comporte comme avant** (aucun port ouvert, rien d'annoncé, références des 5 modules identiques).

### Ajouté

- **Le téléphone retrouve le PC sur n'importe quel réseau** : il garde toutes les adresses où il l'a joint (et celles que le PC lui envoie), le cherche sur le Wi-Fi (annonce mDNS du PC seulement quand la synchro est activée, Expérimental), et « QR de l'adresse » / « Nouvelle adresse du PC » en secours, sans réappairer ni refaire de première synchro.
- **Photos des recettes** synchronisées dans les deux sens (une fois par empreinte, par morceaux ; une photo manquante ne bloque jamais les données).
- **Timer sur les deux appareils** : une session lancée sur l'un apparaît sur l'autre ; un seul timer à la fois (le plus récemment lancé gagne, l'autre est arrêté, listé dans « Conflits », et l'appareil concerné le dit).
- **Synchro automatique** sur le téléphone (désactivée par défaut, Expérimental) : à l'ouverture, au retour sur l'appli, après les modifications, et en direct depuis le PC (WebSocket) tant que l'appli est ouverte.
- **Notification permanente du Timer** sur le téléphone (volet et écran de verrouillage, compte à rebours de la phase, boutons ; Expérimental, activée par défaut).

### Modifié

- Migration du socle v7 (adresses connues du PC, sur le téléphone).
- Contrat de module : `sync.files` (fichiers nommés par les lignes) et `syncClock.onReceived` (prévenu après une synchro).
- « Expérimental » retiré de l'appairage, de la première synchro, de la synchro à la main et des Conflits (validés à l'usage).

## [0.32.0] — 2026-11-06

Session « Version téléphone, étape 5a : moteur de synchro PC ↔ téléphone ». **Sans appairage, le PC se comporte comme avant** (aucun port ouvert, références des 5 modules identiques).

### Ajouté

- **Synchro avec le téléphone** (Réglages › Synchro avec le téléphone, désactivée par défaut) : écouteur HTTPS sur le réseau local, QR code d'appairage, appareils appairés et « Oublier cet appareil », conflits.
- **Téléphone** : Réglages › Synchro avec le PC (appairage par photo du QR code ou code tapé, première synchro avec aperçu, « Partir des données du PC » ou « Fusionner », « Synchroniser » aussi sur l'Accueil, Conflits).
- Moteur d'échange : horloge hybride, champ par champ, conflits gardés, noms en double jamais fusionnés seuls, tout ou rien.

### Modifié

- Migrations : socle v6, une migration par module synchronisé (colonnes ajoutées au journal, horloge par champ).
- Boîte à idées vide sur le téléphone : plus de renvoi vers l'assistant.

## [0.31.0] — 2026-11-06

Session « Version téléphone, étape 4 : Idées, Sport, Timer et Courses sur le téléphone ». **Côté PC, rien ne change à l'écran ni dans les données** (références des 5 modules vertes).

### Ajouté (téléphone)

- **Boîte à idées et Sport** : « Transformer en tâche », exports Markdown / CSV par la feuille de partage d'Android ; séance du jour à gros boutons, amenée à l'écran.
- **Timer** : suivi des phases en direct, son dans l'appli ouverte, notifications des fins de phase programmées à l'avance (annulées à la pause et à l'arrêt), permission demandée avec une phrase, alarmes exactes vérifiées, guide Samsung.
- **Courses** : images de recette (galerie ou photo, réduites dans le téléphone), exports JSON et Markdown par partage, liste de courses pour le magasin, planning en cartes ; import JSON réservé au PC.
- **Navigation** : Accueil, Courses, To-do, Sport, Plus (Boîte à idées, Timer, Réglages) ; Accueil = une carte par module.
- **Réglages des modules** sur le téléphone ; guide Samsung du Timer.
- **Filet de sauvegarde** : copie « avant-migration » avant toute migration d'une base non vide ; fiches avec les éléments par module.

### Modifié

- To-do : sur le téléphone seulement, le champ « Nouvelle tâche » ne prend plus le focus à l'ouverture (`onPhone()` du SDK, toujours faux sur le PC).
- Timer : textes des notifications regroupés dans `shared/notices.ts` (mêmes textes, référence verte).
- Références de non-régression d'Idées, Sport, Timer et Courses découpées en scénarios partagés PC / téléphone.

## [0.30.0] — 2026-11-05

Session « Version téléphone, étape 3b : la vraie appli Android + To-do ». **Aucun changement visible dans l'app PC.**

### Ajouté

- **ToolBox sur Android** (`mobile/app/`, `be.toolbox.app`) :
  - Accueil, To-do et Réglages, navigation en bas ;
  - les écrans To-do du PC avec une mise en page mobile ;
  - les thèmes ;
  - un démarrage à vide.
- **Hôte téléphone** (`packages/phone/`) : le code serveur des modules tourne tel quel dans un Worker. Il s'appuie sur :
  - une base SQLite WebAssembly sur OPFS ;
  - un mini routeur aux réponses de Fastify ;
  - un transport Worker pour le client d'API.
- **Filet de sauvegarde du téléphone** :
  - une copie par jour, 7 gardées ;
  - restauration proposée quand la base est vide, jamais automatique ;
  - dans Réglages : date de la dernière copie et « Restaurer une copie ».
- **APK release signé** par la CI (`.github/workflows/android.yml`), versionCode dérivé de la version.

### Modifié (interne)

- Exécuteur de migrations, validation des réglages et format des identifiants hérités en parties portables, sans changement pour le PC.
- La référence de la To-do est rejouée sur le téléphone (sqlite-wasm) : mêmes réponses, mêmes lignes.

## [0.29.2] — 2026-11-05

Session « Version téléphone, étape 3a : appli d'essai OPFS + chaîne Android ». **Aucun changement visible dans l'app PC.**

### Modifié (interne)

- Les modules sont **portables par défaut** : le modèle `_template` n'importe plus que `@hub/sdk/core` ; ESLint refuse aussi les globaux de Node (`Buffer`, `process`, `global`, `__dirname`, `__filename`, `require`) dans tout module hors musique et assistant (`PC_ONLY_MODULES`).
- `ctx.files.outputPath(...)` ; `ctx.files.writeFile` accepte aussi le dossier de sortie du module.

### Ajouté (hors de l'app PC)

- `mobile/probe/` : appli d'essai Android (`be.toolbox.probe`) qui vérifie que SQLite WebAssembly + OPFS (VFS opfs-sahpool) garde les données dans le WebView de Capacitor 8.
- `.github/workflows/android-probe.yml` (APK d'essai, versionCode 1 et 2) et `android-keystore.yml` (clé de signature de la future appli, archive chiffrée, à lancer une seule fois par Thomas).

## [0.29.1] — 2026-11-05

Session « Version téléphone, étape 2 : cœur partagé sur le PC ». **Réorganisation interne, aucun changement visible** : mêmes écrans, mêmes résultats, mêmes fichiers, mêmes données, aucune migration.

### Modifié (interne)

- SDK serveur en deux parties : `@hub/sdk/core` (portable : contrat, routes, `HttpError`, `SyncStore`…) et `@hub/sdk/backend` (PC : `core` + types Fastify). Courses, Sport, To-do, Timer et Boîte à idées n'importent plus que `core` ; une règle ESLint le garantit.
- Images des recettes : le réencodage passe par le socle (`ctx.images.normalise`, même code, même JPEG, même empreinte) ; fichiers par `ctx.files` (`readFile`, `fileSize`, `writeFile`, `removeFile`).
- Identifiants : `crypto.randomUUID` global au lieu de `node:crypto`.
- Client d'API des pages : transport injectable (`ApiTransport`), HTTP par défaut à l'identique (jeton, erreurs, tickets SSE).
- ADR 0044 acceptée, avec les décisions validées.

### Ajouté (tests)

- Références de non-régression écrites par la v0.29.0 : Sport, To-do, Timer, Boîte à idées (toutes les routes, services, assistant, calendrier, lignes stockées, sur une horloge figée) et images des recettes (tailles, sha256, octets JPEG).

## [0.29.0] — 2026-11-02

Session « Courses, batch en deux temps : éléments de base + doubles doses ».

### Ajouté

- Batch, **temps 2 — doubles doses** : cuisiner plus au moment d'un repas pour les repas suivants du même élément (moins de cuissons possible), moments de cuisine mémorisés, case « inclure », « déjà préparé » quand la session couvre une autre préparation du repas. Validées avec le plan ; dans le planning, « Double dose : … (aussi …) » sur le repas de cuisson.

### Modifié

- Batch, **temps 1 — éléments de base** : l'étape 1 liste les éléments (préparations, recettes non découpées) par nombre de repas, repas excluables, pré-cochés depuis le dernier plan validé ; le tag « batch » ne pré-coche plus rien.
- Lisibilité : « pour » groupé par recette, « Ce que tu utilises » par session, ingrédients dans l'ordre de la recette.
- Sans créneau coché, le temps 1 ne propose rien (ce n'est plus une erreur).

### Retiré

- Les suggestions « Pourrait aussi servir » (v0.28) : cocher un élément couvre déjà tous ses repas.

### Corrigé

- Le test de non-régression dépendait du jour d'exécution (carte d'accueil).

## [0.28.0] — 2026-11-01

Session « Courses, batch : suggestions « tant que la casserole est sur le feu » ».

### Ajouté

- Batch : **« Pourrait aussi servir »** sous chaque cuisson de la proposition : les repas planifiés non cochés qui utilisent la même préparation (ou la même recette entière) et que cette cuisson peut couvrir avec les mêmes règles. Gain pur : jamais de session, de cuisson ou de créneau en plus ; jamais par ingrédient brut. « Ajouter » (ou « Tout ajouter ») met à jour la quantité et la ligne « pour : » sans recalcul ; « Retirer » revient exactement à l'état d'avant ; rien n'est écrit avant « Valider ce plan ».
- Étape 1 : inclusion d'un repas **par préparation** (« Riz cuit seulement »), partie déjà couverte par un plan signalée ; repas des jours avant la période listés quand des sessions peuvent y être (N > 0).

### Modifié

- Sous chaque cuisson, ligne « pour : mar. soir (Chili) · ven. soir (Bolognaise) — congélateur, sortir la veille » (à la place de « Utilisée dans » replié).
- La couverture d'un plan validé est par préparation : les autres préparations d'un repas restent cochables.

## [0.27.0] — 2026-11-01

Session « Courses : préparations (fiches techniques) et batch par préparation ».

### Ajouté

- Courses, **préparations** (Repas › Préparations) : une fiche technique définie une fois (composition pour une portion, conservation, note) et utilisée par plusieurs recettes. Lignes « préparation × portions » dans les recettes (avec ce qu'elles représentent en aliments), « Extraire en préparation » (aperçu, dépliage identique vérifié), « Remplacer par ses ingrédients » (confirmé), avertissement avant de changer la composition d'une préparation utilisée, suppression refusée tant qu'elle est utilisée. Aide intégrée.
- JSON : tableau `preparations` et lignes `{ "prep", "qty" }`, facultatifs (un ancien fichier s'importe comme avant) ; aperçu des préparations, structure différente signalée (« même dépliage » ou non).

### Modifié

- Batch cooking **par préparation** : la sauce de la bolognaise en batch, les pâtes au moment du repas ; une préparation partagée cuite une fois par session ; chaque préparation avec sa propre conservation. Résultat par session sans détail par repas (« Utilisée dans » replié). Une recette sans préparation garde le comportement v0.26.
- Rappel de décongélation : une ligne par jour, « À décongeler : riz cuit, sauce bolognaise ».
- Bandeau d'un plan validé aussi quand une recette couverte est découpée ou qu'une préparation utilisée change.

### Corrigé

- Recherche : « oeuf » trouve « Œuf » (ligatures œ et æ dans toutes les comparaisons de noms du module, import et assistant compris).

## [0.26.0] — 2026-11-01

Session « Courses : corrections du planning et batch cooking ».

### Ajouté

- Courses, onglet **Batch** (facultatif ; il propose, ne modifie rien) : formulaire en trois étapes (repas à couvrir pré-cochés par le tag « batch », grille jours × moments des créneaux de cuisine avec modèle habituel, options congélation et « sessions jusqu'à N jours avant »), calcul exact au clic, proposition détaillée (frigo, congélateur, quantités à préparer, à cuisiner le jour même avec la raison), plans validés (plusieurs par période, jamais sur les mêmes repas, annulables, bandeau si le planning change). Après validation seulement : rappel « sortir du congélateur » la veille dans le planning et sessions dans le calendrier. Guide intégré.
- Recettes : conservation une fois cuisiné (jours au frigo, congelable, jours au congélateur), vide par défaut, éditable, affichée, filtrable ; trois champs facultatifs dans le JSON (un ancien fichier s'importe comme avant).
- Réglages du module : « Sessions jusqu'à N jours avant la période » (0 par défaut), modèle de créneaux (caché, changé par « Retenir comme habituels »).

### Modifié

- Planning des repas : sélecteur de repas avec recherche (focus à l'ouverture), les mêmes filtres que l'onglet Repas (composant et logique communs), liste qui défile, clavier, portions ; plus d'images dans le planning.
- Suggestions qui défilent à la place des listes natives (ingrédients d'une recette, rayons).

### Corrigé

- La liste de choix des repas du planning ne défilait pas (recettes de fin de liste inaccessibles).

## [0.25.0] — 2026-10-31

Session « Solidification, finitions et audit » : plus rien d'expérimental, une base solide pour la version Android synchronisée et le calendrier général.

### Ajouté

- Courses : image facultative par recette (glisser-déposer ou choix, réduite à 1200 px, JPEG ; remplacée ou retirée vers la Corbeille), miniatures en grille / liste, dans le planning et l'aperçu d'un repas ; champ `image` du JSON (export complet, import avec avertissement si illisible). Prix facultatif des extras (habituels et ajoutés), compté dans le coût de la liste. Assistant, lecture seule : « combien de protéines cette semaine », « combien coûte ma liste ». Coches affichées tout de suite et annulées si l'enregistrement échoue.
- Calendrier général (`ctx.calendar`, lecture seule) : Planning de sortie (publications), To-do (tâches à échéance), Timer (sessions passées et en cours).
- SDK : jeu d'icônes unique (`<Icon />`, lucide-react) ; `ctx.files.trash` ; `uuidParam` ; `MigrationDatabase.legacyId` ; `migrationDatabaseFor` (tests).
- Socle : table `core__meta` (identifiant de l'installation, graine des UUID des anciennes lignes numérotées).
- `npm run lint` : vérification « pas d'emoji dans l'interface » et icônes de manifest connues (`check:ui-emoji`).

### Modifié

- Sport et Courses validés (plus « Expérimental ») ; granularité synchro : lignes d'exercices, valeurs nutritionnelles et prix stockés ligne par ligne (migration 3, sans perte).
- To-do, Boîte à idées, Timer « Prêts pour la synchro » (migration 2) : UUID, dates, suppression logique, journal ; anciennes tables gardées en `_v1` ; liens tâche ↔ idée ↔ session conservés. « Annuler » une suppression marche aussi après un redémarrage.
- Barre de commande écrite : prend le clavier même quand une autre application est au premier plan (étapes vérifiées, Alt simulé sous Windows si besoin, sinon message « Clique dans le champ ») — ADR 0039.
- Fenêtre flottante entièrement transparente (plus d'ombre coupée en voile sombre autour des panneaux).
- Plus d'emoji dans l'interface : icônes lucide partout (barre latérale, accueil, réglages, boutons, badges, humeurs du Sport…) ; les manifests nomment leur icône.
- Cinq thèmes, Thème du soir et raccourci validés (plus « Expérimental »).
- Dates et heures en français partout (Electron en `fr-FR`).
- Dépendances (correctifs, mineures) : Electron 44.10, @fastify/static, react-router, eslint, typescript-eslint, lucide-react, electron-builder.

### Corrigé

- Aperçu d'un repas : fermer l'aperçu faisait planter la page Courses (promesse de `scrollIntoView` prise pour un nettoyage React).
- Planning des repas : noms coupés en plein mot ; champs prix trop larges dans la liste.
- Test de synchro audio instable (bruit aléatoire) : graine fixe.

## [0.24.0] — 2026-10-30

Session « Thèmes » : purement visuel, aucune donnée ni aucun calcul ne change.

### Ajouté

- Système de thèmes enrichi : tokens facultatifs de relief (niveaux d'élévation, surface enfoncée, état pressé), texture de surface, lueur de l'élément actif, dégradés des graphes, anneau de focus, contrôles dessinés par le thème (cases, curseurs, onglets) ; les composants du shell et du SDK les utilisent (`useChartGradient` pour les graphes SVG). Les thèmes qui ne les donnent pas restent identiques (captures avant / après comparées au pixel).
- Cinq thèmes (expérimentaux) : Argile (neumorphisme clair), Lilas, Lilas de nuit, Supervision (salle de contrôle), Cuivre (néo-skeuomorphisme). Polices libres embarquées : Nunito, Plus Jakarta Sans, Oswald, Chakra Petch.
- Réglages › Apparence : galerie de miniatures dessinées avec les tokens de chaque thème ; « Thème du soir » (désactivé par défaut) ; raccourci « thème suivant » (aucun par défaut). La fenêtre flottante suit le thème.
- Test de lisibilité de chaque thème sur ses tokens (WCAG AA, séries distinctes y compris en deutéranopie, bord des contrôles).

### Modifié

- Contrastes revus dans les anciens thèmes (WCAG AA) : badges et liens du thème Clair, texte sur le dégradé des boutons (Nebula, Minuit : texte foncé sur les boutons de Minuit), texte discret de Console, Studio et Nebula ; ligne d'objectif du résumé des Courses plus visible.

## [0.23.0] — 2026-10-29

Session bêta : Sport et Courses améliorés d'après les essais réels (toujours expérimentaux), la fenêtre flottante glissée par le système, et les petits points en attente.

### Ajouté

- Sport (expérimental) : bibliothèque d'exercices (autocomplétion, fusion des doublons) ; liste ordonnée d'exercices par séance de la semaine type (séries × répétitions, charge, repos, note), copiée dans chaque séance et modifiable pour elle seule ; affichage rapide au clic (semaine, mois, accueil) ; une séance ajoutée à la main se supprime (confirmation, « Annuler ») ; export CSV / Markdown avec commentaire et exercices ; assistant « c'est quoi les exos de ma séance d'aujourd'hui » (lecture).
- Courses (expérimental) : démarre vide ; import / export JSON documenté (aperçu avant écriture, rien d'écrasé sans confirmation, ingrédients inconnus proposés à la création, sauvegarde avant import, aller-retour sans perte, exemple téléchargeable) ; nutrition facultative par ingrédient (pour 100 g / 100 ml) et calcul par portion, par jour et par période (incomplet signalé) ; prix de référence et coût estimé (par portion, tri et filtre « moins chers », période, liste) ; onglet « Résumé de la semaine » (moyennes, graphes, objectifs facultatifs, aucun conseil) ; une liste par période avec historique réutilisable ; pièces ↔ poids avec le poids d'une pièce. Migration 2 du module.

- To-do : service `uncompleteTask` (décocher, sur un clic dans le module appelant). Timer : « Annuler » juste après « Oui, la cocher », dans la fenêtre flottante et sur la page.
- Analyse du master : réglage « Export des données : virgule décimale (Excel en français) » pour `courbes.csv` (désactivé par défaut ; séparateur « ; »).

### Corrigé

- Fenêtre flottante : la poignée utilise le déplacement natif du système (précis, sans dérive, correct à 125 / 150 %) au lieu du suivi du curseur (ADR 0036, révision v0.23).

## [0.22.0] — 2026-10-29

Session prototype : deux règles pour la suite (synchro Android, calendrier général), la fenêtre flottante déplaçable, les Réglages en sections, et deux outils « Vie perso » à tester : Sport et Courses.

### Ajouté

- Règles « Prêt pour la synchro » et « Prêt pour le calendrier » : socle `ctx.calendar` et `GET /api/core/calendar` ; SDK `SyncStore` (UUID, dates, suppression logique, journal). Badge « Expérimental » (manifest `experimental`).
- Fenêtre flottante **déplaçable** (poignée ⠿) ou placée au choix (4 coins, bas centre, haut centre), position retenue et ramenée dans l'écran, « Verrouiller la position ». *Expérimental.*
- **Réglages** en sections : « Général » (général, apparence, fenêtre flottante, droits de l'assistant, comptes, modules, sauvegardes, à propos) puis une section par outil, groupées comme la barre latérale ; recherche dans tous les réglages (accents ignorés) qui mène au réglage ; bouton ⚙ sur la page de chaque outil ; dernière section retenue.

- **Sport** (nouveau module, catégorie Vie perso, *expérimental*) : semaine type appliquée aux semaines à venir (une modification vaut à partir de demain), séances « Fait » / « Pas fait », humeur, commentaire, heure et durée par séance, déplacement dans la semaine (glisser-déposer), séances ponctuelles, annulation ; vues semaine et mois, séances passées à valider en évidence ; bilan (semaine, mois, série de semaines complètes, humeur moyenne) ; export CSV / Markdown ; carte d'accueil ; assistant (lecture ; validation, humeur, commentaire, déplacement derrière « L'assistant peut valider et modifier les séances », désactivé). Prêt pour la synchro et pour le calendrier.

- **Courses** (nouveau module, catégorie Vie perso, *expérimental*) : ingrédients (unité, rayon, sans doublon, fusion), bibliothèque de repas (portions, ingrédients, tags, note, recherche), planning des repas d'une période par jour et moment (moments configurables), liste générée (quantités ajustées aux portions, additionnées, g ↔ kg et ml ↔ cl ↔ l, par rayon) + extras habituels ou à la main, cochable, copier / exporter ; carte d'accueil ; assistant (lecture ; « ajoute café aux extras », « mets risotto mardi soir » derrière « L'assistant peut modifier les repas et la liste de courses », désactivé). Prêt pour la synchro et pour le calendrier.
- To-do : laisse « … aux extras / à la liste de courses » aux Courses.

### Corrigé

- Fenêtre flottante : la dernière réponse de l'assistant restait affichée en permanence au-dessus du mini-timer. Chaque panneau a maintenant sa durée de vie (6 s pour une réponse, sauf une question).

## [0.21.0] — 2026-10-24

Quatre chantiers : les exports de l'Analyse du master (et le bouton « Exporter en HTML » qui ne donnait rien), la barre de commande écrite de l'assistant, la Boîte à idées, et le Timer qui pose « Tâche terminée ? » sans ouvrir l'app. Un seul système de fenêtre flottante pour tout.

### Ajouté

- **Analyse du master, exports** (ligne « Exporter » sous les chiffres clés, version comparée et profil de références au choix ; aucune mesure ne change) :
  - « Exporter le rapport (HTML)… » : un seul fichier, ouvrable partout, imprimable en PDF ; tous les chiffres en texte et tableaux (mesures, plateformes, sections et contrastes, repères regroupés en zones et liste complète en annexe, écarts entre versions et avec les références) ; graphes en images PNG intégrées (ligne de temps, spectrogramme, équilibre tonal, stéréo/mono, contrastes, versions) ; aucune interprétation ;
  - « Copier le résumé » : Markdown compact avec tous les chiffres clés ;
  - « Exporter les données complètes… » : zip `courbes.csv` (une ligne par 100 ms) + `analyse.json` ;
  - via « Enregistrer sous », dans le dossier de ton choix (socle : `ctx.files.saveAs`).
- **Assistant, barre de commande écrite** (désactivée tant qu'aucune touche n'est choisie) : par-dessus l'application en cours, sans afficher ToolBox ; Entrée envoie, Échap ferme ; même chemin que la voix (corrections, commandes, IA si activée, mêmes droits et confirmations, « Tu voulais dire … ? » et « Annuler » dans la barre) ; réponse affichée, lue à voix haute seulement avec le réglage (désactivé) ; déclencheur « Double appui » (délai réglable) ou « Appui simple », touche ou combinaison au choix, la même que le micro possible (avertissement en appui simple). ADR 0037.
- **Boîte à idées** (nouveau module, section Outils) : titre, texte en mise en forme simple, tags (suggestions, filtre multi-tags, couleurs, renommer, fusionner), morceau facultatif ; recherche sans accents, tri, « Une idée au hasard », archives, suppression avec « Annuler » ; « Transformer en tâche » si la To-do est là ; export Markdown ; carte d'accueil ; assistant : « idée : … #tag », « montre mes idées », « une idée au hasard » (ajout derrière le droit « L'assistant peut ajouter des idées », désactivé). ADR 0038.
- **Timer dans la fenêtre flottante** : « Tâche terminée : [titre] ? » avec « Oui, la cocher » / « Non » puis « Relancer (même programme) » / « Plus tard », sans ouvrir l'app (la question reste aussi sur la page) ; « Pause — 5 min » / « Au travail — 8 min » quelques secondes ; chaque élément désactivable.
- **Socle** : une seule fenêtre flottante partagée, panneaux empilés sans chevauchement (`FloatingPanel` : clics, clavier seulement pour un champ de texte) (ADR 0036) ; `ctx.hotkeys` : combinaisons de touches et plusieurs touches par module ; `ctx.files.saveAs` ; service `todo` : `createTask`.

### Modifié

- Reconnaissance des commandes : un tag écrit « #tag » est traité comme « avec le tag … » (« ajoute une tâche finir le mix #studio vendredi » est mieux reconnue).
- La To-do ne prend plus « note une idée … » pour une tâche.

### Corrigé

- **Analyse du master** : « Exporter (HTML) » écrivait le rapport dans le dossier de sortie sans rien montrer (ni boîte, ni message, ni fichier ouvert). Il passe maintenant par « Enregistrer sous » et affiche le chemin.
- **Timer** : le mini-timer plantait quand l'horloge passait la fin d'une session un instant avant le backend, et restait vide ensuite (aussi sur la carte d'accueil).

## [0.20.0] — 2026-10-24

L'Analyse du master devient lisible d'un coup d'œil (mêmes mesures, au chiffre près), et un nouvel outil : le Timer, avec le pomodoro incrémental pour briser la barrière du démarrage.

### Ajouté

- **Timer** (nouveau module, section Outils) :
  - timer simple (un clic sur une durée), sessions avec pauses (pomodoro : cycles ou durée totale, pause longue facultative), **pomodoro incrémental** (départ court, +X min ou +X % par cycle, plafond, pauses constantes) ;
  - aperçu avant de lancer (frise des cycles, durées, heure de fin estimée) ; préréglages enregistrables (« Pomodoro classique 25/5 » et « Démarrage doux 2 h » livrés) ;
  - temps calculé depuis l'heure réelle : continue si tu changes de page, reprend correctement après une fermeture de l'app ;
  - notification et son (cloche, bips ou aucun, volume réglable) à chaque changement de phase ; « Passer la pause », « +5 min » ;
  - tâche de la To-do facultative : à la fin, « Tâche terminée ? » → « Oui » la coche (ton clic), « Non » propose de relancer ou « Plus tard » ;
  - mini-timer flottant (indicateur toujours visible, désactivable), widget d'accueil, historique et temps passé par tâche ;
  - assistant : « combien de temps il reste » (lecture) ; lancer, préréglage, pause, reprendre, arrêter, passer la pause derrière le droit « L'assistant peut piloter le timer », désactivé par défaut. ADR 0035.
- **To-do** : bouton ⏱ « Lancer un timer » sur chaque tâche et temps de travail passé dessus (si le Timer est là) ; service `todo` pour les autres modules.

### Modifié

- **Analyse du master, présentation** (aucune mesure ne change : identiques octet par octet) :
  - l'analyse passe sous la liste des projets, en pleine largeur ;
  - en haut, les chiffres clés en grand (sonie intégrée, crête vraie, LRA, PLR, perte au mono, dépassements) ;
  - vues rangées par question (Volume et dynamique, Crêtes et saturation, Fréquences, Stéréo et mono, Structure et sections, Fichier), détail replié (« Voir le détail ») ;
  - ligne de temps : 4 pistes par défaut (forme d'onde, sonie, bandes, repères), les autres d'un clic, choix retenu ; pistes plus hautes, unités dans les titres, légendes complètes ;
  - tableaux : colonnes secondaires au choix (retenues), unités dans les en-têtes, écarts de 3 ou plus en gras, de moins de 1 en gris (sans texte) ;
  - Sections lisible sur un écran de portable (noms entiers ; une carte par section sur un écran étroit), contrastes en tableau (les barres en détail) ;
  - guide intégré et ses captures mis à jour (nouvelle partie « Lire la page : résumé, détail, écarts »).

### Corrigé

- Analyse du master : à 1 280 px de large, les noms des sections étaient tronqués (« Int », « Pa ») et le tableau débordait.

## [0.19.0] — 2026-10-24

Passe de nettoyage et d'audit (aucun changement visible), trois corrections demandées et le guide intégré de l'Analyse du master.

### Ajouté

- **Guide intégré de l'Analyse du master** : page séparée, ouverte seulement à la demande (bouton « Guide », ou un petit « ? » à côté de chaque graphe et de chaque mesure, qui ouvre la bonne section ; les « ? » se masquent dans les réglages du module). Prise en main en 5 minutes, chaque vue et ses gestes, chaque mesure et graphe (ce que c'est, unité, lecture), flux de travail (boucle de production, drop qui décolle, références et A/B, dossier surveillé), réglages, limites et pièges ; recherche (accents ignorés) ; six captures annotées de la vraie interface, refaites par `scripts/guide-captures.mjs`.
- Règle du contrat : un module complexe fournit un guide intégré, mis à jour à chaque changement d'interface (`docs/MODULES.md` §7.4, CLAUDE.md).

### Modifié

- **Écoute A/B** (Analyse du master › Références) : la plus forte des deux est baissée pour les entendre à la même sonie ; le volume n'est jamais monté (avant : la référence pouvait être montée, avec un risque d'écrêtage à la lecture).
- **Sauvegardes automatiques** : celles d'avant migration et celles d'avant suppression (`ctx.db.backup`) ont chacune leur rotation de 10 ; une série de suppressions ne pousse plus dehors les sauvegardes d'avant migration. Réglages › Sauvegardes les affiche à part, avec le nombre gardé.
- **Reels perso** : la vérification rapide du master suit le mode de son. En « Son de la vidéo », le master n'est pas vérifié (il n'est pas entendu) et c'est dit ; avec des Reels mêlés, la note indique ceux qui ne sont pas concernés.

### Corrigé

- Analyse du master : une durée arrondie pouvait s'afficher « 0:60 » au lieu de « 1:00 » (axe de la sonie superposée des versions, repères, rapports).
- Analyse du master : les analyses calculées restaient toutes en mémoire (le plafond de 6 ne valait que pour celles relues sur le disque) ; un ffprobe bloqué ne bloque plus l'analyse (délai de 30 s) ; deux passages du dossier surveillé ne peuvent plus se chevaucher et les fichiers disparus sont oubliés.
- Test `findTrackInVideo` instable sous charge (délai porté à 180 s).

### Retiré

- Code mort : aides dB inutilisées et `durationOf` (Analyse du master), `ageDays` (Stats YouTube), un paramètre superflu (Pack Insta).

### Sécurité

- `npm audit fix` : `fast-uri` (correctif) ; `npm audit` : 0 vulnérabilité.

## [0.18.0] — 2026-10-24

Un nouvel outil pour mesurer les masters, des Stats YouTube qui disent d'où vient chaque chiffre, un assistant qui comprend mieux les noms et les mots de Thomas, des sauvegardes plus légères.

### Ajouté

- **Analyse du master** (nouveau module, section Musique), sans jamais modifier l'audio :
  - projets (morceau de la Bibliothèque ou analyse libre), versions v1, v2… copiées dans l'app (supprimables vers la Corbeille), analyse en tâche de fond, cache par contenu ;
  - ligne de temps zoomable synchronisée à la lecture (forme d'onde, sonie momentanée et court terme, 7 bandes superposées ou empilées, spectrogramme, facteur de crête et PLR, largeur globale ou par bande, corrélation, mono, repères : crête vraie au-dessus d'un seuil réglable, écrêtages, phase, silences), clic = lecture, survol = valeurs exactes ;
  - sections automatiques (Intro, Montée, Drop, Pause, Outro…) modifiables à la main, mesures et contrastes par section ;
  - mesures globales (sonie intégrée, LRA, crête vraie, PLR, dépassements et écrêtages datés, normalisation Spotify / YouTube / Apple Music / SoundCloud / Deezer réglable, stéréo, mono par bande, équilibre tonal au tiers d'octave, hygiène technique) ;
  - versions alignées automatiquement (décalage réglable), écarts globaux, par section, par bande, carte des différences ;
  - profils de références, comparaison à sonie égale, écoute A/B à volume égal (seul le volume de lecture change) ;
  - export HTML ; dossier surveillé (désactivé par défaut, lecture seule) avec notification ;
  - mesures vérifiées contre `ebur128` de FFmpeg (±0,1) et sur signaux connus.
- **Intégrations facultatives** : carte « Analyse du master » sur la page d'un morceau (« Analyser », badge) ; vérification rapide non bloquante avant « Générer » dans Vidéo YouTube, Pack Insta, Reels perso (« Générer quand même » / « Voir l'analyse ») ; trois commandes de l'assistant en lecture (« comment est le master d'Obsidian », « où sont les crêtes », « compare les deux dernières versions »).
- **Stats YouTube** : bouton « Diagnostic » (chaque cause possible, avec l'action à faire), résumé après chaque synchronisation (demandé, reçu, modifié, dernière date, durée), deux sources affichées (« en direct (estimé) » et « données consolidées jusqu'au JJ/MM »), source de chaque nombre au survol, liste des imports CSV avec « Supprimer cet import » et « Supprimer toutes les données CSV » (confirmation détaillée, sauvegarde de la base avant).
- **Assistant** : mots attendus transmis à la reconnaissance vocale (liste modifiable), corrections « entendu → compris » avec la transcription brute et corrigée dans l'historique, page « Mots », surnoms des outils et des morceaux, noms reconnus au son (« obsidienne » → Obsidian) avec « Tu voulais dire … ? », choix entre deux commandes proches, signal « micro prêt », « ouvre l'application ».
- SDK : `ctx.db.backup(reason)`, `precheckTrack` et `usePrecheck`, `NotFoundError`, noms au son dans `matchByName`, `backup.exclude` dans le manifeste.

### Modifié

- **Planning** : « cette semaine » = semaine du calendrier (lundi → dimanche), en bilan (fait / en retard / à venir) ; « semaine prochaine », « 7 prochains jours », « aujourd'hui » distincts.
- **Stats YouTube** : les statistiques par vidéo sont demandées 4 à la fois (mesuré : 275 s → 74 s pour 100 vidéos à 300 ms par requête) ; la page se recharge à la fin d'une synchronisation ; la date limite des données consolidées est le dernier jour donné par YouTube.
- **Exporter une sauvegarde** : moteurs, modèles, voix, embeddings et téléchargements de l'assistant exclus (ils se retéléchargent en un clic), comme les analyses recalculables du master.
- Bibliothèque : la page projet range à part les masters importés et les rapports d'analyse.

### Corrigé

- **Stats YouTube figées après un import CSV** : les lignes créées par un CSV comptaient comme des jours déjà synchronisés, la synchronisation sautait les jours manquants (restés à 0 vue). Réparé par la migration 2 (prochaine synchro : tout l'historique une fois).
- Stats YouTube : un export CSV « totaux » (figé à sa date) passait avant les impressions de l'API ; un CSV importé après coup écrasait celles de l'API.

### Retiré

- Réglage caché `directReads` de l'assistant (remplacé depuis la v0.17 par le choix automatique).

### Données

- Migrations : `youtube_stats` 2 (provenance des nombres, imports d'avant repérés), `music_library` 3 (surnoms), `assistant` 2 (mots, corrections, surnoms), `master_analysis` 1 (nouveau). Aucune donnée supprimée.

## [0.17.0] — 2026-10-23

L'assistant vocal devient rapide et contrôlé : les demandes courantes sont des **commandes reconnues sans IA**, l'IA est facultative (désactivée par défaut) et l'assistant est **en lecture seule** tant que Thomas n'active pas ses droits un par un.

### Ajouté

- **Commandes standardisées** (contrat des modules, MODULES.md §5.15) :
  - chaque action peut déclarer des phrases d'exemple en français (`examples`) et un extracteur de paramètres en code (`extract`) ; aides partagées dans le SDK (`cleanUtterance`, `stripCommand`, `extractTags`, `extractTrailing`, `extractAfter`, `extractName`, `extractNumber`) ;
  - To-do (ajouter avec titre, tags, date et morceau ; lister aujourd'hui, semaine, en retard, par tag ; cocher ; supprimer), Planning (à publier aujourd'hui, cette semaine, en retard ; sortie d'un morceau), Stats YouTube (résumé, morceau, faits marquants), Bibliothèque (état d'un morceau, ouvrir sa fiche), Tâches (rendus en cours), navigation (« ouvre … »), « quelles sont les commandes ? » ;
  - reconnaissance stricte : par le sens (modèle d'embeddings multilingue local, ~120 Mo, téléchargé sur un clic) et par les mots ; exécutée seulement si le score est haut, nettement devant la 2e commande et les paramètres obligatoires trouvés ; seuil et écart réglables.
- **Interrupteur « IA »** (désactivé par défaut), sur la page et dans l'indicateur flottant : commande reconnue → exécutée sans IA ; sinon le modèle choisi (IA activée) ou « Je n'ai pas compris ta demande. » avec « Tu voulais dire : … ? » (jamais exécuté). IA désactivée : Ollama n'est ni appelé ni nécessaire.
- **Page « Commandes »** : par module, phrases, paramètres, risque, état ; recherche ; ajouter, modifier, supprimer ses phrases, masquer celles du module, rétablir ; avertissement de conflit ; « Tester une phrase » ; export / import du dictionnaire.
- **« C'était… »** dans l'historique sur une demande non comprise.
- **Droits de l'assistant**, désactivés par défaut : « ajouter et cocher des tâches », « supprimer des tâches » (le « oui » reste obligatoire), « lancer la synchronisation des stats YouTube » (nouvelle action). Sans le droit, rien n'est exécuté et l'assistant propose d'ouvrir les droits.
- Historique : mode (commande standardisée, IA, pas compris), commande et score, nombre de questions, temps des commandes et du modèle.
- **Instructions du modèle modifiables** (réglages avancés) : rétablir l'original, longueur affichée, parties ajoutées par l'app en lecture seule.
- **Quota YouTube : le Planning passe avant les Stats** : synchro reportée pendant les envois, minimale si des envois sont prévus dans les 24 h, réserve réglable jamais consommée, messages qui disent qui a consommé le quota.

### Modifié

- **L'assistant est en lecture seule par défaut** : ajouter, cocher et supprimer une tâche demandent d'activer le droit correspondant (avant : actifs d'office).
- **IA simplifiée** : instructions plus courtes et stables (le modèle ne demande jamais de confirmation ni de paramètre facultatif, au plus une question, une phrase courte), réponse coupée à 120 jetons (400 avant), outils présélectionnés, modèle gardé en mémoire (réglable), « Réponses directes » automatiques sans carte graphique dédiée, message clair quand le modèle est trop lent.
- Contrat : toute action `change` ou `destructive` déclare son propre droit (`right`).

### Données

- Migration 1 du module `assistant` (dictionnaire des commandes : phrases de Thomas, phrases masquées).
- Migration 4 du module `release-planner` (quota consommé par les autres modules).

## [0.16.1] — 2026-10-23

### Ajouté

- Règle permanente **« Contrôle et sécurité »** (CLAUDE.md, MODULES.md §1 bis, AJOUTER-UN-MODULE) :
  - le contrôle de Thomas avant l'autonomie ;
  - jamais de suppression, publication, modification en ligne, écrasement ou mise à jour sans confirmation ;
  - tout changement visible et, si possible, annulable ;
  - droits de l'assistant et des automatisations ajoutés un par un ;
  - nouvelles fonctions qui agissent seules livrées désactivées ;
  - section « Actions sans clic de Thomas » dans chaque rapport.

### Modifié

- Planning : déplacer un élément **déjà sur YouTube** (glisser dans le calendrier ou modifier sa date) demande maintenant confirmation, car la date change aussi en ligne.

## [0.16.0] — 2026-10-23

Deux nouveaux modules dans la section **Outils** : To-do et Assistant vocal (V1), 100 % gratuits et locaux.

### Ajouté

- **To-do** (`todo`) :
  - tâches avec tags (suggestions des tags existants) et échéance en langage naturel (« demain », « vendredi prochain », « dans 3 jours », « le 12 novembre »), case « Fait », date de création ;
  - rattachement facultatif à un morceau, visible sur la fiche du morceau ;
  - ajout rapide au clavier (« finir le mix #mix vendredi » + Entrée, avec aperçu), modification sur place, suppression confirmée, « Annuler » ;
  - vues à faire / faites, filtre par tag, retards bien visibles ;
  - widget « à faire aujourd'hui ».
- **Assistant vocal** (`assistant`) :
  - chaîne 100 % locale : whisper.cpp, Ollama (appel d'outils), Piper ; voix dès la première phrase ;
  - talkie-walkie : touche maintenue, touche Copilot par défaut, configurable ; ou appui / appui ;
  - bouton micro et saisie au clavier ;
  - indicateur flottant toujours visible ;
  - historique avec « Annuler » et Oui / Non, latence de chaque maillon ;
  - matériel détecté et modèle recommandé, installation guidée avec progression ;
  - il agit sur la To-do, lit le Planning, les Stats YouTube, la Bibliothèque, le Pack Insta, les Reels perso et les tâches en cours, et ouvre les pages ; il refuse les actions sensibles en proposant la page.
- **Socle** :
  - `ctx.assistant` : chaque module expose ses actions ; niveaux de risque appliqués par le socle (lecture, modification annulable, suppression confirmée, sensible jamais exécutée) ;
  - `ctx.hotkeys` : touche globale maintenue (uiohook-napi) ;
  - `ctx.ui` : ouvrir une page, indicateur flottant ;
  - composants `Background` et `Overlay` des modules ;
  - réglages cachés ;
  - permissions de l'interface limitées au micro.
- SDK : `matchByName` (noms approximatifs, ambiguïté signalée), `UndoToast`, `ELEMENT_STATES`, `listPhrase`.
- Actions de lecture pour l'assistant dans la Bibliothèque, le Planning, Stats YouTube, le Pack Insta et les Reels perso.
- ADR 0028, 0029.

## [0.15.0] — 2026-10-23

Nouveau module **Stats YouTube** (`youtube-stats`, section Musique).

### Ajouté

- **Stats YouTube** : toutes les statistiques de la chaîne, stockées en local et croisées avec les morceaux, Shorts, extraits, effets et dates de publication.
  - Synchro au démarrage puis toutes les X heures (réglage), avec rattrapage de l'historique et relevé quotidien ; « Synchroniser maintenant » ; quota et jeton expiré gérés.
  - Autorisations en lecture seule ajoutées au compte Google existant (sans tout reconnecter).
  - Impressions et taux de clics : via l'API si Google les fournit, sinon import de l'export CSV de YouTube Studio (colonnes reconnues automatiquement, FR/EN, .csv ou .zip).
  - Liaison vidéo ↔ morceau automatique par le Planning ; manuelle avec suggestion par titre.
  - Quatre niveaux : Vue d'ensemble, Morceaux, Vidéos (fiche complète), Labo (rétention × musique, J+1/3/7/30, effet des Shorts sur la vidéo, extraits, styles, jour × heure, conversion, cycle de vie, anomalies).
  - Théories : hypothèses avec effectif, test et niveau de confiance (Intuition / Piste / Solide), suggestions d'expérience, journal confirmé / infirmé / en attente.
  - Mode démo clairement signalé « DONNÉES DE DÉMO ».
- Planning de sortie : service `releasePlanner` (`listYouTubeItems`) ; Pack Insta : `startSec` des Reels ; Reels perso : `intensity` et `audioMode` dans le service.
- ADR 0027.

## [0.14.2] — 2026-10-22

Suite de l'audit : décisions de Thomas sur les propositions de la v0.14.1.

### Modifié

- **Liste des morceaux** de Vidéo YouTube, Pack Insta et Reels perso : un seul composant partagé du SDK (`TrackList`). Petites harmonisations : « ♪ » centré dans la vignette sans cover, la vignette vide des Reels perso affiche aussi « ♪ », arrondi des lignes pris dans le thème.
- **Tests en deux niveaux** : `npm test` (rapides, ~17 s) pendant le travail, `npm run test:full` (avec les rendus complets, ~100 s), toujours lancée par la CI Windows.
- ROADMAP : maintenance décidée (electron-builder, versions majeures) et propositions écartées.

## [0.14.1] — 2026-10-22

Session de nettoyage et d'audit du code : aucun changement visible (mêmes fonctions, mêmes rendus, mêmes données).

### Modifié

- SDK : aides `idParam` et `requestBody` pour les routes, `ctx.files.mediaUrlIfExists` (remplacent du code recopié dans quatre modules).
- Dépendances : Electron 44.9.3, Vite 8.3.5, @fastify/static 10.1.7, typescript-eslint 8.72.0 (correctifs et mineures).
- CLAUDE.md : section « Hygiène du code » (passe de nettoyage toutes les 3 à 4 sessions).

### Retiré

- Code mort : classes CSS, symboles et trois routes jamais appelés par l'interface (`music-library` `/outputs/:id/open|reveal`, `custom-reels` `GET /storage`).

### Corrigé

- Test du Planning « coupure réseau » instable sous charge (il lisait les appels Google avant la fin des envois).
- L'attente entre deux essais d'envoi YouTube ne laisse plus d'écouteur d'annulation derrière elle ; avertissement de dépréciation Fastify supprimé.

### Données

- Aucune migration. Les colonnes `sync_*` des vidéos de « Reels depuis mes vidéos » (prototype v0.13) restent en base, plus lues par le code.

## [0.14.0] — 2026-10-22

Reels depuis mes vidéos en version finale : passage choisi par son départ, grand lecteur, son au choix, Caméra embarquée.

### Ajouté

- **Son au choix par Reel perso** : extrait du morceau, son de la vidéo (normalisé à -14 LUFS), ou « Morceau synchronisé » (le master calé là où le morceau joue dans la vidéo, cherché sur le passage choisi, au millième près ; repli « Son de la vidéo » si la confiance est faible). Toujours limité à -1,1 dBTP.
- **Effet « Caméra embarquée »** (l'écran filmé au téléphone en dansant) et **Intensité** Léger / Moyen / À fond pour Rythme et Caméra embarquée ; tout mouvement piloté par le son final, cadre toujours rempli.
- **Texte à l'écran** par Reel, discret, dans la zone de sécurité.
- **Passage vidéo par son départ** : sa durée est toujours celle du Reel ; fenêtre de largeur fixe sur la pellicule (glisser ou cliquer), « de 1:12 à 1:40 », première et dernière image ; passages enchaînés en option avancée (somme = durée du Reel).
- **Grand lecteur**, pellicule zoomable (×1 à ×8) avec tête de lecture, **« Lire le passage »** avec le son du mode, sans rendu.
- SDK : composant partagé `FilmstripWindow`.

### Corrigé

- Reels perso : la vidéo dure exactement la durée du Reel (il pouvait manquer la dernière image).
- Rattachement d'un élément du Pack Insta : « Inclure dans la sortie » est conservé, et un seul élément rattaché vers un morceau sans pack ne déplace plus tout le pack.

### Données

- Migrations de « Reels depuis mes vidéos » : 3 (son, intensité, texte à l'écran ; prototype) et 4 (synchro par passage) — ajouts de colonnes seulement, sauvegarde automatique avant chacune. Les passages enregistrés avant (début, fin) sont relus sans migration.

## [0.13.0] — 2026-10-22

Modules indépendants, rattachement « Sans projet » complet, Reel perso ajouté à une sortie planifiée, place disque des vidéos importées.

### Ajouté

- **Services facultatifs** (socle) : `dependsOn.optionalServices` et `ctx.services.optional()`. Règle du contrat : un module n'exige que ce sans quoi il n'a aucun sens (ADR 0024).
- **Rattachement complet** : rattacher un élément « Sans projet » met aussi à jour la ligne du module (vidéo, pack, Reel perso, miniature), par le nouveau crochet obligatoire `ctx.outputs.onReattach`, tout ou rien ; un refus (place déjà prise) est expliqué (ADR 0025). Service `musicLibrary.trackIdOf`.
- **Planning : « Ajouter un Reel perso »** sur une sortie déjà planifiée : Reel, Reel Insta et/ou Short, date proposée sur un jour autorisé (un jour non autorisé est refusé).
- **Reels perso : libérer la place** : place occupée par les vidéos importées (morceau, total, déjà libéré) ; après génération, « Supprimer la copie » (Corbeille) ou « Garder » ; « Réimporter » pour modifier un Reel dont la copie a été supprimée. Réglage « Proposer de supprimer la copie des vidéos importées ».
- SDK : `formatBytes`. Vue projet : groupe « Vidéos importées » (`kind: 'source'`).

### Modifié

- Le Planning de sortie n'exige plus que la Bibliothèque : Vidéo YouTube, Pack Instagram, Reels perso et moteur vidéo sont facultatifs (désactiver « Reels depuis mes vidéos » ne désactive plus le Planning).
- Les copies des vidéos importées passent par `ctx.outputs` : « Retirer » une vidéo l'envoie à la Corbeille.

### Données

- Migration 2 de « Reels depuis mes vidéos » : colonnes `size_bytes`, `removed_at`, `keep_copy` (ajouts seulement, sauvegarde automatique avant).

## [0.12.0] — 2026-10-21

Nouveau look et thèmes, barre latérale à catégories, textes modifiables sur place, projets par morceau, Reels depuis mes vidéos, Planning amélioré.

### Ajouté

- **Thèmes de l'interface** (Réglages › Apparence, changement immédiat, retenu) : Nebula (repris de GameLife, par défaut), Console, Studio, Minuit, Clair. Tout passe par des variables CSS (un fichier par thème, `docs/THEMES.md`) ; polices et icônes embarquées ; barre de titre Windows claire ou sombre selon le thème.
- **Composants partagés** du SDK (carte d'élément généré, miniature à glisser, état, case « Publié », actions, forme d'onde des extraits, champs de texte) utilisés par tous les modules.
- **Barre latérale à catégories** : repliables, créées, renommées, supprimées, réordonnées ; outils déplacés par glisser-déposer ou clic droit ; recherche (Ctrl+K) ; « Tout replier » ; l'accueil suit les mêmes catégories.
- **Textes modifiables sous l'élément** (titre, description, légende, tags) : vidéo YouTube, pack Insta (légende du pack + légende de chaque Reel), Reels perso, panneau du Planning. Les modèles ne font que pré-remplir ; « Enregistrer comme modèle par défaut ».
- **Projets** : chaque élément généré appartient à un morceau ; la page du morceau montre tout ce qui a été généré, groupé par type, avec son état (généré / planifié / programmé / publié) et la case « Inclure dans la sortie ». Section « Sans projet » (rattacher ou supprimer).
- **Module « Reels depuis mes vidéos »** (`custom-reels`) : tes vidéos (glisser-déposer), 1 à 4 Reels, extrait 15–60 s, passages sur une timeline ou enchaînés, cadrage 9:16 sans recadrage automatique (vidéo entière + fond flou, ou « remplir » autour d'un point), effets Brut / Calme / Rythme / Ciné avec aperçu, seul le son du morceau.
- **Planning de sortie** : alertes J-3 / J-1 pour les vidéos YouTube pas encore envoyées ; notification immédiate « À programmer dans Studio » avec le lien ; « Vérifier sur YouTube maintenant » ; envoi automatique (désactivé par défaut) ; jours de publication autorisés et « J tombe toujours un lundi » ; Reels perso ajoutables ; seuls les éléments inclus sont proposés.
- Fermer la fenêtre pendant un envoi (ou un rendu) demande confirmation.
- Socle : réglage de type `weekdays` ; préférences d'interface (`GET/PUT /api/core/ui`) ; `ctx.outputs.orphans` / `attach`.

### Modifié

- Nouveau modèle de plan par défaut : J vidéo YouTube + post ; J+1 à J+4 Reel n + Short n.
- `subject` est désormais **obligatoire** dans `ctx.outputs.register` (le projet de l'élément).
- Aucune couleur écrite en dur dans l'interface (contrôle ajouté à `npm run lint`).

### Corrigé

- Planning : déplacer la date d'une vidéo envoyée en « Privée » ne change plus rien sur YouTube (seulement le calendrier).

### Données

- Migrations (sauvegarde automatique avant chacune, aucune donnée supprimée) : socle 4 (projet choisi à la main), Bibliothèque 2 (inclusion dans la sortie), Vidéo YouTube 2 (textes par morceau), Planning 2 et 3 (textes qui suivent les modèles, Reels perso, alertes, envoi automatique), Reels perso 1.

## [0.11.1] — 2026-10-20

### Ajouté

- **Site public** (GitHub Pages, dossier `site/`, déployé depuis `hub-v1`) : page d'accueil et politique de confidentialité FR/EN de ToolBox, exigées par Google pour passer l'écran de consentement OAuth en Production. <https://near1807.github.io/ToolBox/>.
- Aide « Compte Google » et README du Planning de sortie : marche à suivre complète dans la console Google (Branding avec ces URL, passage en Production sans validation, écran « application non validée »).

### Modifié

- **Autorisation Google expirée ou retirée** (ex. 7 jours en mode « Test ») :
  - bandeau « Compte Google à reconnecter » avec bouton **Reconnecter**, et alerte sur le widget de l'accueil ;
  - une notification Windows par expiration ;
  - les envois restent **en attente** (au lieu d'échouer) et repartent après la reconnexion. L'expiration est détectée aussi sans vidéo à vérifier (contrôle toutes les 30 min).
- Google injoignable après les nouvelles tentatives : l'envoi est retenté 15 min plus tard au lieu d'échouer.

## [0.11.0] — 2026-10-20

Planning de sortie : YouTube programmé à l'avance, Instagram avec rappels.

### Ajouté

- **Module « Planning de sortie »** (`release-planner`, section Musique) :
  - **calendrier** mois / semaine de tout ce qui est planifié, tous morceaux confondus : icône par plateforme (vidéo YouTube, Short, post Insta, Reel), couleur par morceau, **glisser-déposer** pour déplacer ;
  - **« Planifier un morceau »** : jour J et heure ; plan proposé par un modèle réglable (J : vidéo + post ; J+2 Reel 1 ; J+3 Short 1 … J+14 Short 4), chaque date modifiable ;
  - **anti-embouteillage** : N publications max par jour et par plateforme, décalage automatique signalé.
  - **Publication YouTube** :
    - vidéo 16:9 et les 4 Reels en **Shorts** envoyés à l'avance et **programmés sur YouTube** (`publishAt`, heure de Bruxelles convertie, changements d'heure compris) ;
    - upload résumable avec progression, **reprise après coupure** (même après redémarrage), nouvelles tentatives, annulation ;
    - métadonnées préremplies par des modèles et modifiables avant l'envoi ; catégorie Musique, « conçue pour les enfants » : non ;
    - miniature personnalisée faite depuis la cover (avertissement si la chaîne n'y a pas droit) ; playlist facultative ;
    - statut relu sur YouTube toutes les 30 min ; date d'une vidéo déjà programmée déplaçable (`videos.update`).
  - **Quota YouTube** : envois et unités comptés par jour (minuit, heure du Pacifique), limites réglables (6 envois/jour par défaut), file d'attente étalée sur plusieurs jours avec message clair.
  - **Projet Google non audité** : si YouTube garde une vidéo privée sans date, elle passe en « À programmer dans Studio » avec lien direct et rappel.
  - **Instagram** :
    - vue **« Aujourd'hui »** et **widget d'accueil** : fichier à glisser, « Copier la légende », case « Publié » synchronisée avec le pack Insta ;
    - « en retard » quand la date passe ;
    - **notifications Windows** à l'heure prévue et au démarrage.
  - Éléments liés aux fichiers par `ctx.outputs` : fichier supprimé ou introuvable signalé, « Régénérer » ou « Retirer ». Une vidéo déjà en ligne n'est jamais supprimée sans choix explicite.
  - Écran d'aide **Compte Google** pas à pas : projet Google Cloud, API YouTube Data v3, identifiants « Application de bureau », écran de consentement en Production (sinon expiration au bout de 7 jours).
- **Socle** :
  - **`ctx.accounts`** : comptes OAuth (Google) en flux pour application installée (navigateur + boucle locale 127.0.0.1 + PKCE). Jetons chiffrés (safeStorage) dans `core__accounts` (migration 3 du socle, additive). Client OAuth saisi dans Réglages › Comptes connectés. Réutilisable par `youtube-stats`. ADR 0018.
  - **`ctx.notifications`** : notifications Windows qui ouvrent une page du module.
  - Réglage **« Lancer ToolBox au démarrage de Windows »** (désactivé par défaut) : démarrage réduit dans la zone de notification, fermer la fenêtre l'y garde. ADR 0019.
- Services : `youtubeVideo` (Vidéo YouTube), `instagramPack` (Pack Instagram), `videoEngine.renderThumbnail` (miniature 1280×720).

### Modifié

- Vidéo YouTube : le bouton grisé « Publier sur YouTube » est remplacé par le lien « Sur YouTube » d'une vidéo envoyée par le Planning de sortie ; `backend/upload.ts` (emplacement jamais implémenté) est retiré. ADR 0020.

## [0.10.0] — 2026-10-20

### Ajouté

- **Plein écran** : F11 ou bouton « Plein écran » en bas de la barre latérale. En plein écran, l'app affiche ses propres boutons en haut à droite (réduire, quitter le plein écran, fermer) ; le choix est retenu au prochain lancement.

### Modifié

- La barre de titre Windows est sombre, assortie à l'app (elle était blanche).

## [0.9.0] — 2026-10-20

Reels en rythme : un mouvement hors rythme est pire que pas de mouvement.

### Modifié

- **Respiration des Reels pilotée directement par le son** : pour chaque image, énergie des basses (40–150 Hz), normalisée sur l'extrait, enveloppe à attaque instantanée (la cover est au plus grand sur l'image même du coup, jamais après) et retour doux de 160 ms, 1,8 % d'échelle au plus. Un passage calme ne bouge presque pas ; sans basses marquées, la cover reste immobile. Synchronisation mesurée : écart attaque → maximum ≤ 1 image (33 ms) sur des coups connus et sur de vrais morceaux (tableau dans le README du moteur vidéo, test automatique).
- **Rendu des Reels image par image** : dessin sur un canvas Skia (`@napi-rs/canvas`), images envoyées à FFmpeg ; fond, titre et artiste préparés une fois. Un Reel de 28 s se rend en ~30 s (4 cœurs). ADR 0017.
- Mise en page des Reels : cover dans une boîte de 660 px (y 800), zoom lent de 2 %.
- Les Reels faits avec la v0.8 sont marqués « À régénérer » ; les posts et la vidéo YouTube ne changent pas.
- Charte : « tout mouvement doit être piloté directement par le son, jamais par des événements détectés », avec mesure de synchronisation obligatoire.

### Ajouté

- **Visualisation sur le contour de la cover** (Reels) : fines barres vers l'extérieur le long du rectangle arrondi, basses en bas et aigus en haut, en miroir, teinte claire tirée de la cover, 5 % de la largeur de la cover au plus ; elles suivent la respiration. Le spectre horizontal reste sur YouTube.
- `npm run check:native` et le smoke test du `.exe` vérifient que le canvas charge et dessine.

### Supprimé

- La détection de temps forts (`beats.ts`) et la respiration en expression FFmpeg de la v0.8.

## [0.8.0] — 2026-10-20

Retour au sobre : un rendu solide avec n'importe quelle cover, sans faute de goût possible.

### Ajouté

- **Charte de direction artistique** `docs/DIRECTION-ARTISTIQUE.md`, obligatoire pour tout visuel généré : le son est le produit ; cover toujours entière (jamais de recadrage, de zoom sur un détail ni de détection de zones) ; seuls mouvements lents de l'image entière ; couleurs de la cover ; typographie discrète ; en cas de doute, faire moins. ADR 0016.
- Reels : **respiration** de la cover entière sur les temps forts de l'extrait (+1 à +1,5 %, montée douce, retour lent, sans à-coups).

### Modifié

- **Vidéo YouTube** revenue au design de base (cover arrondie avec ombre, titre et artiste dessous, visualisation en bas, zoom lent, fondus) : fond = cover agrandie juste assez puis très floutée et uniforme, adoucie, dégradé sombre en bas ; spectre logarithmique sur toute la largeur, lissé et plus discret. Aucun autre mouvement que le zoom lent.
- **Reels** : un seul style sobre, commun aux 4 Reels du pack, déclinaison verticale de la vidéo YouTube (cover entière ~70 % de la largeur, titre et artiste dessous, visualisation fine, fondus de 0,5 s, zones de sécurité). Les Reels faits avant sont marqués « À régénérer ».
- **Post** : fond, cover entière, titre et artiste ; la mention « Nouveau son » est retirée.
- True peak : marge de 0,1 dB (ebur128 n'affiche qu'une décimale), la bande-son est garantie ≤ -1 dBTP.

### Supprimé

- Les styles de Reels de la v0.7 (Révélation, Coupes sur le rythme, Phrase d'accroche, Ambiance) et leur code (carte des détails, recadrages, gros plans, particules, phrases d'accroche, menu de style), les réglages « Phrases d'accroche » et « Mention sur l'image du post ». Migration 4 d'`instagram-video` : suppression explicite des colonnes de style, ajout de `render_version`.

## [0.7.0] — 2026-10-20

Trois chantiers : vidéos déformées, Reels en quatre styles, suppression et synchronisation des fichiers générés.

### Corrigé

- **Vidéos déformées (étirées en largeur)** : les Reels sortaient avec un rapport de pixel de 16:9 (SAR) que les lecteurs appliquaient. Toutes les chaînes de filtres finissent désormais par `setsar=1` (Reels 1080×1920, YouTube 1920×1080, post 1080×1350) et la cover garde toujours son ratio d'origine (jamais étirée, jamais recadrée dans la carte). Test automatique au ffprobe : dimensions, SAR 1:1, DAR.
- **Son des masters très forts** : le codeur AAC par défaut dépassait le plafond de jusqu'à +5 dB, que la boucle true peak compensait en baissant le volume (jusqu'à -7 LU). Codeur « fast » : -1 dBTP tenu sans perte de volume.

### Ajouté

- **Reels en quatre styles**, un par Reel du pack, sans visualisation audio : **Révélation** (gros plan sur un détail, dézoom jusqu'à l'image entière), **Coupes sur le rythme** (4 à 6 cadrages, changements sur les attaques détectées), **Phrase d'accroche** (grand texte dès la 1re seconde, liste de phrases dans les réglages, modifiable par Reel), **Ambiance** (plein écran recadré sur les éléments importants, poussières, grain, barre de progression). Menu déroulant par Reel puis « Régénérer ». Titre et artiste discrets à contraste automatique, zones de sécurité Instagram, fondu de sortie 0,5 s.
- **Socle — `ctx.outputs`** : registre des fichiers générés par tous les modules. Suppression avec confirmation vers la **Corbeille**, sélection multiple, fichier effacé à la main signalé « Fichier introuvable » (« Retirer de la liste » ou « Régénérer »), « Nettoyer les éléments introuvables », nouvelle page **« Fichiers générés »**. Règle du contrat : tout fichier généré passe par `ctx.outputs` (MODULES.md §5.13, ADR 0014). Composants SDK : `OutputList`, `SelectionBar`, `MissingFile`, `useSelection`, `confirmDelete`.
- **Pack Instagram** : « Supprimer » sur chaque fichier, « Supprimer le pack », suppression des anciens Reels.
- **Vidéo YouTube** : « Supprimer », sélection multiple, vidéos introuvables.
- **Bibliothèque** : la fiche liste les fichiers générés par tous les modules ; supprimer un morceau propose de supprimer aussi ses fichiers.
- Module modèle : export d'une note en .txt enregistré dans `ctx.outputs`.

### Modifié

- Fichiers déjà générés : enregistrés dans le registre au démarrage, sans rien supprimer. Migration de la base : `core__outputs` (socle v2), styles des Reels (`instagram-video` v3).
- `recordOutput` de la Bibliothèque est déprécié (conservé pour compatibilité).

## [0.6.0] — 2026-10-19

Changement de périmètre de la phase 4 : le Reel unique devient un **pack Insta** par morceau.

### Ajouté

- **Pack Instagram** (`instagram-video`, remplace « Reel Instagram ») : « Générer le pack Insta » prépare, pour un morceau, **4 Reels** 9:16 de 28 s (réglable) sur 4 extraits différents, choisis parmi les passages les plus énergiques en évitant l'intro et l'outro, une **image de post 4:5** (1080×1350, JPEG) et une **légende**. Morceau trop court : avertissement et choix entre moins de Reels ou un léger chevauchement.
- Avant le rendu : les extraits en couleur sur la forme d'onde, déplaçables (glisser, clic, ±1 s), écoute et aperçu vidéo de chacun, nouvelle proposition automatique.
- Reels avec fondu image et son de 0,5 s ; fichiers « `<titre> - Reel 1.mp4` »… et « `<titre> - Post.jpg` » dans un dossier par morceau ; « Régénérer » un seul fichier ; « Ouvrir le dossier » du pack.
- **Légende** depuis un modèle réglable (`{titre}`, `{artiste}`, `{hashtags}`), modifiable, enregistrée, « Copier » ; option d'une légende par Reel.
- **Suivi de publication** : case « Publié » datée (modifiable) sur le post et chaque Reel, page **« À publier »** (tous morceaux), état « x/5 publiés » dans la liste et sur la fiche du morceau de la Bibliothèque.
- **Glisser un fichier hors de l'app** vers une autre fenêtre (Instagram dans le navigateur, l'Explorateur…) : `startFileDrag` dans le SDK (ADR 0013).
- Moteur vidéo : durée des fondus réglable (`fadeSeconds`) et image de post 4:5 (`renderPost`) dans le même style que les vidéos.
- Bibliothèque : lignes d'information fournies par d'autres modules sur la fiche d'un morceau (`registerTrackInfo`).

### Modifié

- Les Reels faits avec la v0.5 restent en base et sont listés sous « Anciens Reels ». Réglages du module renommés (durée d'un Reel, modèle de légende, mention du post).

## [0.5.1] — 2026-10-19

Retours sur la première vidéo YouTube (moteur vidéo : YouTube et Instagram en profitent).

### Modifié

- **Fond** : dégradé doux aux couleurs de la cover au lieu d'un agrandissement flouté (plus de grosses taches), assombri vers le bas pour la lisibilité de la visualisation.
- **Spectre** : mouvement réparti sur toute la largeur (échelle logarithmique 45 Hz–8 kHz, aigus relevés et amplitude compressée sur la seule visualisation), barres plus hautes.
- **Nom d'artiste** : plus grand, blanc opaque, ombre plus marquée.

### Corrigé

- **Niveau crête du son** : limiteur sur signal suréchantillonné avant l'encodage AAC, puis mesure du true peak de l'AAC encodé et ré-encodage si besoin : la bande-son ne dépasse jamais -1 dBTP (elle pouvait atteindre +0,4 dBFS).

## [0.5.0] — 2026-10-19

Phase 4 : le Reel Instagram.

### Ajouté

- **Reel Instagram** (`instagram-video`) : extrait vertical 1080×1920 d'un morceau (sert aussi de YouTube Short). Durée de 15 à 90 s (30 s par défaut, réglable), point de départ choisi sur une forme d'onde cliquable, **« Suggérer un passage »** (section la plus énergique, analyse RMS), écoute de l'extrait, aperçu de 6 s, rendu en tâche de fond, légende prête à copier (phrase d'appel et hashtags réglables).

### Corrigé

- Les rangées de boutons passent à la ligne au lieu de déborder sur les écrans étroits.

## [0.4.0] — 2026-10-19

Phases 2 et 3 : la section Musique prend vie.

### Ajouté

- **Bibliothèque** (`music-library`) : ajout de morceaux par glisser-déposer (son WAV/MP3/FLAC + cover JPG/PNG) ou par sélecteur, fichiers copiés dans ToolBox, métadonnées lues avec ffprobe (dont titre/artiste intégrés au fichier), grille avec recherche et mini-lecteur, fiche morceau (édition, cover, lecteur, vidéos générées, suppression), artiste par défaut réglable. Service `musicLibrary` pour les autres outils.
- **Moteur vidéo** (`video-engine`) : rendu unique partagé par les générateurs. Fond flouté, cover nette arrondie avec ombre et zoom lent, barres de spectre audio-réactives, titre et artiste en Montserrat (embarquée), grain, fondus image et son. H.264 + AAC, yuv420p, 30 i/s, débits recommandés YouTube/Instagram. Progression réelle, annulation, un rendu à la fois, aperçu rapide en basse résolution.
- **Vidéo YouTube** (`youtube-video`) : vidéo 16:9 du morceau entier, aperçu de 6 s, rendu en tâche de fond, titre et description prêts à copier (liens et hashtags réglables), « Ouvrir le dossier ». Publication directe préparée (pas encore active).
- Socle : URL signées pour afficher images, sons et vidéos ; assets propres aux modules (polices…) ; accès aux binaires FFmpeg/FFprobe ; sélecteurs de fichiers natifs et chemin des fichiers glissés-déposés.
- L'auto-test du `.exe` vérifie que tous les modules se chargent dans l'app empaquetée.
- Documentation : contrat de module complété, ADR 0012, README de chaque module.

### Modifié

- Les modules de service (sans page) n'apparaissent plus sur l'accueil (ils restent visibles dans Réglages › Modules).

## [0.2.0] — 2026-10-19

Phase 1 : le socle et le système de modules.

### Ajouté

- **Système de modules** : découverte automatique des dossiers `modules/*` au build, validation des manifests, dépendances entre modules et services (ordre de chargement, blocage en cascade, message clair), activation/désactivation dans les Réglages.
- **Contexte `ctx`** fourni aux modules : base SQLite avec migrations et tables préfixées, fichiers, réglages (dont secrets chiffrés), routes HTTP, tâches longues (progression, annulation, file d'attente), tâches planifiées avec rattrapage, bus d'événements, registre de services, journaux.
- **SDK `@hub/sdk`** (seul import autorisé aux modules) et règle ESLint qui fait respecter les frontières entre socle et modules.
- **Sécurité des données** : sauvegarde horodatée de `hub.db` avant toute migration (10 dernières conservées), restauration automatique et désactivation du module en cas d'échec de migration.
- **Réglages** : réglages généraux (dossier de sortie), liste des modules avec leur état, formulaires générés pour chaque module, **« Exporter une sauvegarde »** (.zip de la base et des fichiers des outils), liste des sauvegardes automatiques.
- Pages **Tâches** (suivi en temps réel) et **Journaux** (filtres par source et niveau).
- Accueil regroupé par sections, avec widgets des modules ; navigation latérale par section.
- Module modèle `modules/_template` (notes, réglage, tâche longue, tâche planifiée) et helper de test `@hub/sdk/testing`.
- Smoke test de la CI étendu : chargement d'un module, migration et route dans l'app empaquetée.
- Documentation : contrat de module complet (`docs/MODULES.md`), guide `docs/AJOUTER-UN-MODULE.md` avec « Intégrer une app existante », architecture du socle, ADR 0009 à 0011, procédure de restauration (`docs/WINDOWS.md`).

### Corrigé

- L'application ne se fermait pas complètement à la fermeture de la fenêtre (le process restait en arrière-plan).

## [0.1.0] — 2026-10-19

Phase 0 : squelette de l'application.

### Ajouté

- Coquille Electron (fenêtre unique, instance unique, liens externes ouverts dans le navigateur).
- Backend Fastify local lancé par le process principal, sécurisé : vérification `Host`/`Origin`, jeton de session, tickets à usage unique pour les flux SSE.
- Base SQLite (`hub.db` dans le dossier de données utilisateur) et FFmpeg/FFprobe embarqués (6.1 sous Windows).
- Interface React en mode sombre : accueil, navigation latérale, page Réglages (version, dossier de données, versions de SQLite/FFmpeg).
- Scripts `dev` (UI aussi utilisable dans un navigateur), `build`, `test`, `lint`, `typecheck`, `check:native`, `dist:win`.
- Packaging Windows : installateur NSIS et version portable (x64), non signés.
- Workflow GitHub Actions `build-windows.yml` : tests, build, smoke test du `.exe` empaqueté, artefacts, GitHub Release sur les tags `v*`.
- Documentation : `CLAUDE.md`, architecture, brouillon du contrat de module, feuille de route, guide Windows, ADR 0001 à 0008.
