# Architecture

## Vue d'ensemble

ToolBox est une application Electron dont le process principal héberge un **backend HTTP local** (Fastify). L'interface React ne communique **qu'avec ce backend, via une API REST** : elle n'a aucun accès direct à Node, au disque ou à Electron. C'est ce qui permet de développer l'interface dans un navigateur classique.

```mermaid
flowchart LR
  subgraph Electron["Process principal Electron"]
    main["electron/main.ts<br/>fenêtre, cycle de vie"]
    host["HostAdapter<br/>(safeStorage, shell)"]
    subgraph Backend["Backend Fastify (127.0.0.1)"]
      sec["Sécurité<br/>Host · Origin · jeton · tickets SSE"]
      core["Socle<br/>chargeur de modules, ctx"]
      mods["Modules (backend)<br/>/api/modules/&lt;id&gt;/…"]
    end
  end
  ui["Interface React<br/>(fenêtre Electron ou navigateur en dev)"]
  db[("SQLite<br/>userData/hub.db")]
  ff["FFmpeg / FFprobe<br/>(process enfants)"]
  files[("userData/modules/&lt;id&gt;/")]

  ui -- "REST + SSE (même origine)" --> sec --> core --> mods
  main --> Backend
  core --> host
  core --> db
  mods --> ff
  core --> files
```

| Couche         | Dossier         | Rôle                                                                                                                                         |
| -------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Coquille       | `electron/`     | Crée la fenêtre, démarre le backend, fournit le `HostAdapter` (chiffrement, dialogues, ouverture de dossiers, redémarrage), preload minimal. |
| Socle backend  | `backend/`      | Serveur Fastify, sécurité, `Hub` (chargeur de modules, services `ctx`, migrations, sauvegardes), API `/api/core/*`.                          |
| Socle frontend | `frontend/`     | Shell : accueil par sections, navigation, pages Fichiers générés, Tâches, Journaux, Réglages ; héberge les pages des modules.                |
| SDK            | `packages/sdk/` | Le contrat vu par les modules : types, `ctx`, client API, hooks, composants. Seul import autorisé aux modules.                               |
| Modules        | `modules/<id>/` | Outils métier, branchés sur le socle par le contrat de [MODULES.md](MODULES.md).                                                             |

Le socle (`electron/`, `backend/`, `frontend/`, `packages/sdk/`) est **générique** : il ne connaît aucun module en particulier. Une règle ESLint interdit au socle d'importer un module, et aux modules d'importer autre chose que le SDK.

Le SDK serveur a une **partie portable** (`@hub/sdk/core` : le contrat, sans Node, Electron ni Fastify) et une **partie PC** (`@hub/sdk/backend` = `core` + types Fastify). Les modules qui tourneront aussi sur le téléphone (Courses, Sport, To-do, Timer, Boîte à idées) n'importent que `core` (règle ESLint) ; ce qui touche au système (fichiers, réencodage des images, Recycle Bin) passe par `ctx`, implémenté sur le PC par le socle (`backend/core/files.ts`, `backend/core/images.ts`). Côté pages, le client d'API choisit son transport (`httpTransport` sur le PC). ADR 0044.

## Le socle backend

| Fichier                                    | Rôle                                                                                                                                                                                                                            |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/server.ts`                        | Construit Fastify : sécurité, routes du socle, routes des modules, interface statique                                                                                                                                           |
| `backend/core/hub.ts`                      | **Hub** : ouvre la base, applique les migrations, charge les modules, construit leur `ctx`                                                                                                                                      |
| `backend/core/modules/`                    | Validation des manifests (zod), plan de dépendances, montage isolé des routes                                                                                                                                                   |
| `backend/core/migrations.ts`, `backups.ts` | Migrations préfixées et transactionnelles ; sauvegarde, rotation, restauration de `hub.db`                                                                                                                                      |
| `backend/core/settings.ts`                 | Réglages du socle et des modules (`core__settings`), secrets chiffrés via `HostAdapter`                                                                                                                                         |
| `backend/core/jobs.ts`, `scheduler.ts`     | Tâches longues (file, progression, annulation) ; tâches périodiques avec rattrapage                                                                                                                                             |
| `backend/core/events.ts`, `services.ts`    | Bus d'événements et registre de services entre modules                                                                                                                                                                          |
| `backend/core/logger.ts`                   | Journaux JSON lines dans `userData/logs/` (fichiers : ils survivent à une restauration de la base)                                                                                                                              |
| `backend/core/export.ts`                   | Export d'une sauvegarde complète en `.zip`                                                                                                                                                                                      |
| `backend/core/restore.ts`                  | v0.47.0 : restaurer depuis une copie de `hub.db` (aperçu, refus d'une base plus récente, remplacement au démarrage avant l'ouverture de la base, retour automatique si échec, synchro remise en « première synchro »), ADR 0063 |
| `backend/core/accounts.ts`                 | Comptes connectés (`ctx.accounts`) : OAuth installé (boucle locale + PKCE), jetons chiffrés                                                                                                                                     |
| `backend/core/notifications.ts`            | Notifications Windows des modules (`ctx.notifications`)                                                                                                                                                                         |
| `backend/routes/core.ts`                   | API générique `/api/core/*`                                                                                                                                                                                                     |

### Séquence de démarrage

```mermaid
sequenceDiagram
  participant M as electron/main.ts
  participant S as server.ts
  participant H as Hub
  participant DB as hub.db
  M->>M: fenêtre tout de suite, page locale « ToolBox démarre… »
  M->>S: startServer(modules découverts au build)
  S->>H: Hub.create()
  H->>DB: migrations du socle (sauvegarde avant si besoin)
  H->>H: valider les manifests, plan de dépendances
  loop chaque module retenu (fournisseurs d'abord)
    H->>DB: sauvegarde puis migrations du module
    Note over H,DB: échec → restauration + module désactivé
  end
  loop chaque module retenu
    H->>H: register(ctx) — échec → tout annulé, module en erreur
  end
  S->>S: routes /api/core/* et /api/modules/<id>/*, interface en mémoire
  S->>S: listen 127.0.0.1 — « Serveur prêt » dans le journal
  M->>M: fenêtre → interface (20 s au plus, sinon page d'erreur locale)
  S->>H: start() — planificateur (rattrapage), ctx.onStarted de chaque module
```

v0.53.2 (ADR 0075) : l'interface est servie **depuis la mémoire** (jamais par le pool de threads de Node, qu'un dossier bloqué peut remplir), les modules ne font rien de long avant que le serveur réponde (`ctx.onStarted`), et la fenêtre ne reste jamais noire sans rien dire : page locale de démarrage, puis page d'erreur (« Réessayer », « Ouvrir le dossier des journaux ») si la page principale n'arrive pas en 20 s, échoue ou s'arrête. Chaque étape et sa durée sont dans le journal.

Les migrations de **tous** les modules passent avant le premier `register()` : restaurer une sauvegarde rouvre la base, ce qui ne doit jamais arriver sous des modules déjà actifs.

### API du socle

| Route                                                                                                                                                                                                                              | Rôle                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/health`                                                                                                                                                                                                                  | Vivacité (sans jeton)                                                                                                                                                                              |
| `GET /api/core/system`                                                                                                                                                                                                             | Versions (app, SQLite, FFmpeg), dossier de données                                                                                                                                                 |
| `GET /api/core/modules` · `PUT /api/core/modules/:id/enabled`                                                                                                                                                                      | État des modules ; activer/désactiver (au redémarrage)                                                                                                                                             |
| `POST /api/core/restart`                                                                                                                                                                                                           | Redémarre l'app                                                                                                                                                                                    |
| `GET /api/core/settings` · `PUT /api/core/settings/:scope`                                                                                                                                                                         | Réglages (schéma + valeurs, secrets masqués) ; enregistrement validé                                                                                                                               |
| `GET /api/core/ui` · `PUT /api/core/ui`                                                                                                                                                                                            | Préférences d'interface (thème, thème du soir, raccourci du thème suivant, raccourci de la barre « Ajouter », disposition de la barre latérale), réglage caché `ui`                                |
| `POST /api/core/dialogs/select-folder` · `POST /api/core/dialogs/select-files`                                                                                                                                                     | Sélecteurs natifs de dossier et de fichiers                                                                                                                                                        |
| `GET /api/media/:jeton/:nom`                                                                                                                                                                                                       | Fichier multimédia par URL signée (sans jeton de session)                                                                                                                                          |
| `GET /api/core/jobs` (`?module=`) · `POST /api/core/jobs/:id/cancel` · `GET /api/core/jobs/stream` (SSE)                                                                                                                           | Tâches longues                                                                                                                                                                                     |
| `GET /api/core/logs`                                                                                                                                                                                                               | Journaux filtrés                                                                                                                                                                                   |
| `GET /api/core/outputs` (`?module=`, `?subject=`, `?missing=1`)                                                                                                                                                                    | Fichiers générés de tous les modules (chacun rattaché à un projet : `subject`, ADR 0022), vérifiés sur le disque                                                                                   |
| `POST /api/core/outputs/delete` · `/forget` (`{ ids }`) · `/clean-missing`                                                                                                                                                         | Corbeille / retirer de la liste / oublier les introuvables                                                                                                                                         |
| `POST /api/core/outputs/:id/open` · `/:id/reveal`                                                                                                                                                                                  | Ouvrir un fichier généré / le montrer dans l'Explorateur                                                                                                                                           |
| `GET /api/core/backups` · `POST /api/core/backups/export` · `POST /api/core/backups/open-folder`                                                                                                                                   | Sauvegardes (automatiques : `kind` = `migration` ou `module`, `kept` = nombre gardé par rotation)                                                                                                  |
| `POST /api/core/stream-tickets`                                                                                                                                                                                                    | Ticket à usage unique pour un flux SSE                                                                                                                                                             |
| `POST /api/core/open-data-dir`                                                                                                                                                                                                     | Ouvre le dossier de données                                                                                                                                                                        |
| `GET /api/core/accounts` · `POST /api/core/accounts/:provider/reconnect` · `DELETE …/:provider`                                                                                                                                    | Comptes connectés : état, reconnexion (mêmes autorisations), déconnexion (révocation)                                                                                                              |
| `GET /api/core/calendar?from&to`                                                                                                                                                                                                   | Calendrier général : les éléments datés de toutes les sources `ctx.calendar` (MODULES.md §5.17, ADR 0045)                                                                                          |
| `GET /api/core/assistant/rights` · `PUT /api/core/assistant/rights/:id`                                                                                                                                                            | Droits de l'assistant (désactivés par défaut) : liste, accorder ou retirer                                                                                                                         |
| `GET /api/core/sync` · `PUT /api/core/sync` · `POST /api/core/sync/pairing` · `POST /api/core/sync/address-code` · `DELETE /api/core/sync/peers/:id` · `GET /api/core/sync/conflicts` · `POST …/conflicts/:id/dismiss` · `…/merge` | Synchro avec le téléphone : état, activer l'écoute (confirmation), code d'appairage, QR de l'adresse, « Oublier cet appareil », conflits (voir ci-dessous)                                         |
| `GET /api/core/sync/witness` · `GET /api/core/sync/stream` (SSE, ticket) · `GET /api/core/sync/networks` · `PUT`/`DELETE /api/core/sync/networks/:key` · `POST /api/core/sync/networks/restore`                                    | v0.41.0 : témoin de synchro, « Réseaux et adresses » (profil Windows lu, réseaux connus nommés, « Oublier » et « Annuler », 50 derniers essais) ; lecture seule sauf le nom et l'oubli d'une ligne |

## Pourquoi le backend tourne dans le process principal

- `safeStorage` (chiffrement des jetons) n'existe que dans le process principal.
- Le backend ne fait pas de calcul lourd en continu : les rendus vidéo et le décodage audio sont des process FFmpeg enfants. Seul le dessin des Reels (ci-dessous) calcule dans le process, par paquets asynchrones, pendant une tâche.
- Un seul process à gérer, un seul runtime Node (celui d'Electron).

Voir `docs/decisions/0001-electron-backend-dans-le-main.md`.

## Rendu vidéo

Le module `video-engine` rend tout par FFmpeg (enfant), selon trois chemins :

- **YouTube** : un seul graphe FFmpeg (`buildRenderArgs`) : fond, carte de la cover, texte libass, spectre `showcqt`.
- **Reels, image par image** (`renderReel`, ADR 0017) :
  1. FFmpeg décode l'extrait (mono 22 050 Hz, `f32le`).
  2. `audio-analysis.ts` calcule pour chaque image l'énergie des basses et l'enveloppe de respiration (attaque instantanée, retour 160 ms), ainsi qu'un spectre logarithmique (FFT de 2048 points, 24 bandes, lissé).
  3. Les éléments fixes sont préparés une fois : le fond flouté et la carte de la cover (PNG faits par FFmpeg), puis le titre et l'artiste dessinés sur le fond.
  4. `reel-frames.ts` dessine chaque image sur un canvas Skia (`@napi-rs/canvas`) : fond, cover à son échelle du moment, barres sur le contour.
  5. Les pixels RGBA bruts partent dans l'entrée standard d'un FFmpeg (`buildFramesEncodeArgs`), avec contre-pression (`drain`). FFmpeg ajoute le grain, les fondus, `setsar=1`, et copie la bande-son déjà vérifiée (≤ -1 dBTP).

  Un Reel de 28 s (840 images) prend ~30 s sur 4 cœurs ; l'annulation tue FFmpeg et arrête le dessin.

- **Reels perso** (`renderVideoReel`) : les vidéos de l'utilisateur décodées et cadrées par FFmpeg, mouvement image par image en JS, banque d'effets, son au choix ; voir le README du module.

## Même origine, partout

| Mode             | Qui sert l'interface                             | URL chargée                          | Accès à l'API                  |
| ---------------- | ------------------------------------------------ | ------------------------------------ | ------------------------------ |
| Production       | le backend (`@fastify/static`, `build/renderer`) | `http://127.0.0.1:<port aléatoire>/` | relatif (`/api/...`)           |
| Dev (Electron)   | Vite (rechargement à chaud)                      | `http://localhost:5173/`             | proxy Vite → `127.0.0.1:47321` |
| Dev (navigateur) | Vite                                             | `http://localhost:5173/`             | idem, le proxy ajoute le jeton |

L'interface et l'API étant toujours servies depuis la même origine, **aucun en-tête CORS n'est jamais émis**.

## Sécurité de l'API locale

Une API sur `localhost` est joignable par tout process local et par toute page web ouverte dans le navigateur de l'utilisateur. Protections (`backend/core/security.ts`) :

1. **En-tête `Host`** : seuls `127.0.0.1:<port>` et `localhost:<port>` sont acceptés (protection contre le _DNS rebinding_).
2. **`Origin` et `Sec-Fetch-Site`** : une requête portant une origine étrangère ou marquée `cross-site` est refusée (protection CSRF). Les origines autorisées sont celle du backend, plus celle de Vite en dev.
3. **Jeton de session** : chaque route `/api/*` (sauf `/api/health`) exige l'en-tête `x-toolbox-token`. Le jeton est aléatoire (32 octets), régénéré à chaque lancement, et transmis à l'interface par le preload (`window.toolbox.token`). En dev navigateur, c'est le proxy Vite qui l'ajoute (`scripts/dev.mjs` le génère et le partage avec Electron).

### Synchro avec le téléphone (réseau local, ADR 0044)

- **Écouteur HTTPS séparé, désactivé par défaut** (`backend/core/sync/server.ts`) : le PC n'ouvre aucun port tant que Thomas n'a pas activé la synchro dans Réglages (confirmation qui explique le pare-feu Windows). Port fixe, 47400 par défaut. Il ne sert que les routes `/sync/*` (aucune route du socle ni des modules).
- **Certificat auto-signé** ECDSA P-256 fait une fois et gardé dans `core__meta` (clé privée chiffrée par `safeStorage` quand c'est possible). Le téléphone l'épingle : il ne parle qu'au certificat dont l'empreinte est dans le QR code (greffon Android `PinnedHttp`).
- **Appairage** : code à usage unique (10 minutes, 5 essais) échangé contre un jeton par appareil ; le PC n'en garde que le SHA-256 (`core__sync_peers`). « Oublier cet appareil » le révoque tout de suite.
- **Chaque échange** : jeton, puis versions de base (le PC est le maître : différentes → refus, rien n'est appliqué), puis le moteur (`backend/core/sync/engine.ts`, une transaction). Sauvegarde de `hub.db` avant la première synchro.
- **Retrouver le PC sur un autre réseau** (v0.33.0) : le téléphone garde les adresses où il a joint le PC et celles que le PC lui envoie (`core__sync_addresses`) ; annonce mDNS `_toolbox-sync._tcp` (bibliothèque `bonjour-service`, `backend/core/sync/announce.ts`) **seulement pendant l'écoute** ; « QR de l'adresse » (`TBXA-…`, adresse + port + empreinte, sans jeton). Une adresse n'est jamais crue : seul le certificat épinglé compte.
- **Fichiers** (photos des recettes, `backend/core/sync/files.ts`) : `/sync/files/*`, après les données, par empreinte, nom et sha256 lus dans la ligne locale (jamais un chemin envoyé), fichier écrit seulement si le sha256 correspond.
- **Canal direct** (synchro automatique, v0.33.0) : WebSocket `wss://…/sync/live` sur le même écouteur (bibliothèque `ws`), même certificat épinglé (greffon Android `LiveChannel`, OkHttp), même jeton ; refusé avant la première synchro et coupé à « Oublier cet appareil ». Le PC n'y envoie que « changed » (aucune donnée) : le téléphone fait alors un échange normal. Ouvert seulement quand l'appli est à l'écran.
- **Témoin et « Réseaux et adresses »** (v0.41.0, `backend/core/sync/diagnostics.ts` portable, `network.ts` PC) : lecture et affichage seulement, rien n'est connecté, écouté ni réglé par eux. Le témoin du PC (barre latérale) dit « Synchro arrêtée », « En attente du téléphone », « Synchronisé · il y a … » ou « Synchro bloquée » et pourquoi (versions, réseau Public, port pris, certificat refusé, appareil inconnu) ; il suit le flux `GET /api/core/sync/stream` (événement `core:sync.changed` : échange, écoute, réseau). Le profil Windows du réseau (Privé / Public / Domaine) est lu par `Get-NetConnectionProfile` (lecture seule) à l'ouverture de la page et au changement de réseau (adresses regardées toutes les 60 s pendant l'écoute) ; jamais changé. Chaque appareil garde ses 50 derniers essais et ses réseaux / adresses connus (noms donnés par Thomas) dans `core__meta` (local, jamais synchronisé, ajout seul). Le téléphone envoie ses versions dès `/sync/hello` : une différence est refusée là aussi, et le PC le sait.
- Les routes de l'interface (`/api/core/sync/*`) restent derrière le jeton de session, comme le reste du socle.

### Flux SSE et tickets à usage unique

`EventSource` (Server-Sent Events, utilisé pour la progression des tâches) **ne peut pas envoyer d'en-têtes personnalisés**. Le jeton ne passe donc pas tel quel :

1. L'interface demande un ticket : `POST /api/core/stream-tickets` (avec le jeton en en-tête) → `{ "ticket": "…" }`.
2. Elle ouvre `new EventSource('/api/…?ticket=…')`.
3. Le backend accepte le ticket **une seule fois**, s'il a moins de **30 secondes**, et **uniquement** sur une route `GET` déclarée avec `config: { streamTicket: true }`.

Un ticket ne vaut donc que pour ouvrir un flux, et ne peut être ni rejoué ni utilisé sur une autre route. Pour se reconnecter après une coupure, l'interface redemande un ticket (la reconnexion automatique d'`EventSource` réutiliserait un ticket consommé : le client gère la reconnexion lui-même).

### Ce que le preload expose

L'interface n'a accès qu'à six choses hors de l'API REST (`electron/preload.ts`) :

- le jeton de session ;
- le chemin réel d'un fichier glissé **dans** la fenêtre (`webUtils.getPathForFile`) ;
- le glisser d'un fichier **hors** de la fenêtre (`startDrag`) ;
- une image mise dans le **presse-papiers** (`copyImage`, v0.44.0 : un PNG fait par la page, l'image du calendrier de l'Agenda) ;
- les boutons de la fenêtre (`window` : plein écran, réduire, fermer, thème clair/sombre de la barre de titre) ;
- la page à ouvrir quand on clique une notification (`onNavigate`, une route de l'interface uniquement).

`copyImage` n'accepte que la fenêtre principale, un vrai PNG (signature vérifiée) de 40 Mo au plus ; le process principal le met dans le presse-papiers (`clipboard.write`), rien n'est écrit sur le disque. Côté module : `copyImage(png)` de `@hub/sdk/frontend` (dans un navigateur : le presse-papiers du navigateur).

Le glisser hors de la fenêtre ne reçoit qu'une URL de média signée : le process principal en vérifie la signature (`hub.media.resolve`) avant d'appeler `webContents.startDrag`, si bien qu'une page ne peut pas faire glisser un fichier arbitraire.

### Fenêtre et plein écran

La barre de titre native suit le mode clair ou sombre du thème choisi (`nativeTheme.themeSource`, message `toolbox:color-scheme` du preload, retenu dans `window-state.json` pour le démarrage suivant). Thèmes de l'interface : `docs/THEMES.md` (tokens CSS, préférences dans le réglage caché `ui`, routes `GET/PUT /api/core/ui`).

On passe en plein écran avec **F11** (géré par le process principal) ou avec le bouton « Plein écran » en bas de la barre latérale. En plein écran, il n'y a plus de barre de titre : l'interface dessine en haut à droite ses propres boutons (réduire, quitter le plein écran, fermer).

Le choix est retenu d'un lancement à l'autre (`<userData>/window-state.json`). Le code est dans `electron/window-controls.ts` (process principal) et `frontend/src/shell/WindowControls.tsx` (interface). Dans un navigateur (dev), ces boutons n'apparaissent pas.

### Navigation : catégories de la barre latérale

La barre latérale range les outils dans des **catégories** repliables. Par défaut, un outil est dans la catégorie de sa `section` (manifest) ; ensuite, le choix de l'utilisateur prime : créer, renommer, supprimer et réordonner les catégories, déplacer et réordonner les outils, par glisser-déposer ou clic droit (double-clic sur une catégorie : renommer). Un module ajouté plus tard arrive dans sa section par défaut ; un module désactivé garde sa place pour son retour ; supprimer une catégorie renvoie ses outils dans leur section d'origine. Recherche rapide (Ctrl+K, accents ignorés), « Tout replier / Tout déplier ». v0.36.0 : le **« + »** en haut de la barre latérale (ou **Ctrl+N**, réglable dans Réglages › Apparence, refusé s'il est déjà pris) ouvre la barre **« Ajouter »** (`@hub/sdk/quick-add`, ADR 0046). Elle a une saisie avec aperçu et les destinations déclarées par les modules présents (`quickAdd` : Tâche par défaut, Rendez-vous, Idée ; Tab pour changer). Le shell ne connaît aucun module. Après l'ajout : « Annuler » et « Ouvrir ». L'accueil suit les mêmes catégories (toujours dépliées). Accueil, Fichiers générés, Tâches, Journaux et Réglages restent fixes.

La disposition est un JSON dans le réglage caché `ui.navigation` (`{ categories: [{ id, name, collapsed, tools: [ids] }], hidden?: [ids] }` ; `hidden`, v0.42.0 : outils masqués de la barre par son clic droit, toujours sur l'accueil, réaffichés dans Réglages › Modules ; propre au PC, jamais synchronisé), lu et écrit par `GET/PUT /api/core/ui`. Toute la logique est dans des fonctions pures (`frontend/src/shell/navigation.ts`, testées dans `tests/navigation.test.ts`) ; l'interface est `Sidebar.tsx`. Le socle ne connaît aucun module en particulier : il stocke le JSON tel quel.

### Zone de notification, démarrage avec Windows, notifications

`electron/desktop.ts` (ADR 0019) :

- **Réglage du socle « Lancer ToolBox au démarrage de Windows »** (Général, désactivé par défaut).
  - Il inscrit l'app au démarrage de la session (`app.setLoginItemSettings`, argument `--hidden`), uniquement dans l'app installée.
  - L'app démarre alors sans fenêtre, avec une **icône dans la zone de notification** (Ouvrir / Quitter).
  - Tant que l'option est active, fermer la fenêtre (croix Windows ou celle de l'app) la **réduit dans la zone** : les rappels et les tâches planifiées continuent. « Quitter » dans le menu de l'icône ferme vraiment l'app.
  - Le backend applique le réglage via `HostAdapter.setLaunchAtStartup`, au démarrage et à chaque modification.
- **`ctx.notifications.notify({ title, body, path })`** passe par `HostAdapter.notify`, une notification Windows (`Notification` d'Electron).
  - Un clic remet la fenêtre au premier plan et ouvre `/m/<module>/<path>` (IPC `toolbox:navigate`).
  - Chaque notification est aussi consignée dans les journaux du module.

Fermer la fenêtre alors que des tâches tournent (envoi YouTube, rendu) — zone de notification désactivée — ouvre une confirmation qui les liste (`electron/desktop.ts`) : elles s'arrêtent avec l'app ; un envoi YouTube reprend au lancement suivant là où il s'était arrêté, les autres tâches (rendus) sont marquées « interrompues » et sont à relancer.

### Workers des modules (v0.47.1)

Un module PC peut faire tourner un travail lourd hors du fil du serveur : un fichier `modules/<dossier>/backend/<nom>.worker.ts` est construit par `scripts/esbuild-config.mjs` dans `build/main/workers/<dossier>/<nom>.worker.cjs` (dépaqueté de l'asar), que le module lance avec `worker_threads`. En développement et dans les tests, le module le construit lui-même à la volée (esbuild). Premier usage : la lecture des textes du Coffre, déplacée dans Fichiers en v0.52.0 (ADR 0069) ; aucun worker depuis le retrait de Fichiers (v0.54.0), le mécanisme est gardé.

### Fenêtres de lecture (v0.47.0, ADR 0058)

`HostAdapter.openWindow(route, { title })` (facultatif, présent dans l'app de bureau) : `electron/reader-windows.ts` ouvre une `BrowserWindow` par appel sur `#/w<route>` (une page de module seule, `WindowLayout`, sans barre latérale), avec le même preload, `sandbox`, `contextIsolation`, le même refus des navigations hors de l'app et des fenêtres ouvertes par la page. F11 bascule le plein écran de cette fenêtre (le choix de la fenêtre principale n'est pas touché) ; Échap ne ferme rien. La dernière place donnée par Thomas (déplacée, redimensionnée, agrandie) est retenue dans `<userData>/reader-window.json` ; une nouvelle fenêtre se décale de 32 px par fenêtre ouverte. Elles se ferment avec la fenêtre principale. Le smoke test en ouvre une.

### « Ranger dans ToolBox » retiré (v0.54.0, ADR 0076)

Le clic droit « Ranger dans ToolBox » et « Envoyer vers » (v0.47.0 à v0.53.x, ADR 0059, pour Fichiers) n'existent plus : `ctx.ui.receiveFiles`, `received-files.ts`, `--ranger` et la carte de Réglages › Général sont retirés. Ce que les anciennes versions avaient mis dans Windows est retiré par l'installateur (aussi lors d'une mise à jour), la désinstallation (`resources/build/installer.nsh`) et à chaque démarrage (`electron/shell-integration.ts`) : seulement les clés `HKCU\Software\Classes\*\shell\ToolBox.Ranger`, `…\Directory\shell\ToolBox.Ranger`, la valeur `HKCU\Software\ToolBox` `ShellMenu` et le raccourci « Ranger dans ToolBox.lnk » d'« Envoyer vers ». La CI Windows pose ces entrées avant l'installation et vérifie qu'elles disparaissent, et qu'une clé voisine reste.

### Assistant : actions des modules, touche globale, fenêtre flottante

ADR 0028. Trois briques génériques du socle, utilisées par le module `assistant` (le socle ne connaît pas l'assistant) :

- **Registre d'actions** (`backend/core/assistant.ts`, `ctx.assistant`, MODULES.md §5.15). Chaque module déclare ses actions (nom, description, paramètres, niveau de risque). Le socle vérifie les paramètres et applique les règles : `destructive` jamais sans `confirmed`, `sensitive` jamais exécutée. Il garde les « Annuler » en mémoire. Le catalogue n'est lisible qu'avec `permissions.assistant`. Actions du socle : `core.list-jobs`, `core.list-modules`, `core.open`, `core.show-app` (`backend/core/assistant-core.ts`).
- **Touche globale** (`backend/core/hotkeys.ts`, `ctx.hotkeys`, `permissions.globalKeys`). `HostAdapter.globalKeys` est implémenté dans `electron/global-keys.ts` avec `uiohook-napi` (libuiohook, N-API précompilé, dépaqueté de l'asar). Il voit l'appui **et le relâchement** même sans le focus, ce que `globalShortcut` d'Electron ne sait pas faire. Le crochet ne tourne que pendant qu'un module écoute ; seul le code de la touche choisie est regardé.
- **Fenêtre et indicateur** (`ctx.ui`). `HostAdapter.showWindow(route)` montre la fenêtre sur une page. `HostAdapter.setOverlayVisible` montre `electron/overlay.ts` : **la** fenêtre flottante du hub (une seule, ADR 0036), transparente, toujours au premier plan, en bas au centre ; elle affiche la route `#/overlay` (composants `Overlay` des modules, en `FloatingPanel` empilés). La page mesure son contenu et envoie par IPC (`toolbox:overlay-layout`, accepté seulement de cette fenêtre, valeurs bornées par `electron/overlay-layout.ts`) sa taille et ce qu'elle doit prendre : rien (clics traversants), la souris (panneau à boutons, sans activation) ou le clavier (champ de texte, rendu à sa disparition). Le clavier se prend par étapes vérifiées (`electron/overlay-focus.ts`, ADR 0039) : focus direct, puis Alt simulé sous Windows si le verrou du premier plan refuse ; sinon la barre le montre et demande un clic. Les panneaux n'ont pas d'ombre extérieure dans cette fenêtre (coupée à son bord, elle faisait un voile sombre). Les composants `Background` des modules sont montés une fois dans la fenêtre principale (`frontend/src/modules/ModuleExtras.tsx`), qui ne ralentit pas en arrière-plan (`backgroundThrottling: false`).
- **Permissions de l'interface** (`electron/main.ts`) : seulement pour les pages de l'app ; parmi les périphériques, le **micro** uniquement (ni caméra ni écran).
- **Le module `assistant`** s'appuie dessus (ADR 0029). Il garde lancés `whisper-server` (whisper.cpp) et Piper, en processus enfants de l'app. Il parle à Ollama, installé à part, sur `127.0.0.1:11434`. Le micro et la lecture se font dans son composant `Background` ; l'état passe par un flux SSE du module. Les outils qu'il donne au modèle sont `ctx.assistant.actions()`, exécutés par `ctx.assistant.run()`. Tout reste sur le PC.

### Comptes connectés (`ctx.accounts`)

`backend/core/accounts.ts` (ADR 0018). Le socle gère des **fournisseurs OAuth** (aujourd'hui `google`), jamais ce qu'un module en fait.

```mermaid
sequenceDiagram
  participant UI as Interface (module)
  participant B as Backend (socle)
  participant N as Navigateur
  participant G as Google
  UI->>B: POST /api/modules/<id>/account/connect
  B->>B: serveur d'écoute 127.0.0.1:<port libre>, PKCE (S256), state aléatoire
  B->>N: HostAdapter.openExternal(page de consentement)
  N->>G: l'utilisateur choisit son compte et autorise
  G->>N: redirection vers http://127.0.0.1:<port>/?code&state
  N->>B: code (state vérifié)
  B->>G: échange code + code_verifier (+ ID/secret client)
  G->>B: jeton d'accès + jeton de longue durée
  B->>B: chiffrés (safeStorage) dans core__accounts
```

- **Client OAuth** : l'ID client et le code secret du projet Google Cloud de l'utilisateur se saisissent dans **Réglages › Comptes connectés** (portée de réglages `accounts`, le secret chiffré). Rien n'est livré avec l'app.
- **Jetons** : chiffrés par `safeStorage` (DPAPI), jamais renvoyés à l'interface. Le jeton d'accès est rafraîchi automatiquement (une minute avant expiration, un seul rafraîchissement à la fois).
  - Autorisation révoquée ou expirée (`invalid_grant`) : compte « À reconnecter », message clair aux modules (`AccountError`, réponse 409 avec `account: "reauth-required"`).
- **`ctx.accounts.fetch(provider, url, init)`** : requête authentifiée (`/chemin` résolu sur l'API du fournisseur). Un 401 rafraîchit le jeton et renvoie la requête une fois.
- **Périmètre** : un module n'accède qu'aux fournisseurs déclarés dans `permissions.accounts`. Les autorisations (scopes) sont demandées par le module et cumulées (`include_granted_scopes`) : `youtube-stats` réutilise le compte du Planning en ajoutant seulement la lecture des statistiques (`yt-analytics.readonly`, `youtube.readonly`), sans reconnexion complète. Une URL absolue est envoyée telle quelle, avec le jeton (ex. `https://youtubeanalytics.googleapis.com/v2/reports`).
- **Déconnexion** : révocation chez le fournisseur, puis oubli des jetons.

### Fichiers multimédias : URL signées

`<img>`, `<audio>` et `<video>` ne peuvent pas non plus envoyer le jeton. Le backend leur fournit des URL `/api/media/<jeton>/<nom>` (`backend/core/media.ts`, `ctx.files.mediaUrl()`) : le jeton contient le chemin du fichier et une signature HMAC dont la clé est tirée au hasard à chaque lancement. Ces URL ne peuvent pas être fabriquées, expirent au redémarrage et ne couvrent que les dossiers du hub (données des modules, dossier de sortie, assets des modules). Elles gèrent la lecture par morceaux (en-tête `Range`), nécessaire pour se déplacer dans un morceau ou une vidéo.

## Données

| Donnée                                         | Emplacement (Windows)                                                                                                                                                                                               |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base SQLite                                    | `%APPDATA%\ToolBox\hub.db` (tables `core__*` du socle, `<module>__*` des modules)                                                                                                                                   |
| Fichiers des modules                           | `%APPDATA%\ToolBox\modules\<id>\`                                                                                                                                                                                   |
| Fichiers de l'utilisateur gardés par un module | `%APPDATA%\ToolBox\<id>\` (`ctx.files.libraryDir`, v0.45 : le Coffre, ADR 0051 ; v0.52.0 : Coffre retiré, ses copies gardées dans `%APPDATA%\ToolBox\coffre-ancien-<date>\`, jamais supprimées sans clic, ADR 0069) |
| Sauvegardes automatiques                       | `%APPDATA%\ToolBox\backups\` (deux rotations séparées : 10 dernières avant migration, 10 dernières avant suppression via `ctx.db.backup`)                                                                           |
| Journaux                                       | `%APPDATA%\ToolBox\logs\` (14 jours)                                                                                                                                                                                |
| Comptes connectés                              | table `core__accounts` (jetons OAuth chiffrés par safeStorage) ; client OAuth dans `core__settings` (portée `accounts`, secret chiffré)                                                                             |
| Fichiers générés (vidéos…)                     | dossier de sortie réglable (par défaut `Vidéos\ToolBox\<id>\`), registre `core__outputs` (vérifié au démarrage et à chaque affichage ; suppression vers la Corbeille)                                               |
| Application                                    | dossier d'installation, en lecture seule                                                                                                                                                                            |

Rien n'est jamais écrit dans le dossier d'installation. La désinstallation ne supprime pas `%APPDATA%\ToolBox` (`deleteAppDataOnUninstall: false`, vérifié par la CI Windows : `scripts/uninstall-keeps-data.ps1`). La variable `TOOLBOX_USER_DATA_DIR` permet d'utiliser un profil isolé (tests, CI).

**Prêt pour la synchro** (future version Android, MODULES.md §6 bis) : UUID, `created_at` / `updated_at`, suppression logique et journal `<module>__changes` dans Sport, Courses, To-do, Boîte à idées et Timer (ces trois derniers depuis la migration 2 de v0.25, anciennes tables gardées en `<table>_v1`, paires ancien → nouvel id dans `<module>__legacy_ids`). Le socle garde l'identifiant de l'installation dans `core__meta` : graine des UUID donnés aux anciennes lignes numérotées (`MigrationDatabase.legacyId`), les mêmes dans tous les modules. Les modules de musique et l'assistant ne le sont pas encore (raisons et liste : MODULES.md §6 bis).

## Build et packaging

```
frontend/ + modules/*/frontend ──vite build──▶ build/renderer/
electron/ + backend/ + modules/*/backend ──esbuild──▶ build/main/main.cjs, preload.cjs
build/ + node_modules (dependencies) ──electron-builder──▶ dist/ToolBox-Setup-x.y.z.exe, ToolBox-Portable-x.y.z.exe
```

- **Découverte des modules au build** : côté backend, le plugin esbuild `virtual:toolbox-modules` (`scripts/esbuild-config.mjs`) génère la liste des dossiers `modules/*/module.json` avec leur `backend/index.ts` ; côté interface, `import.meta.glob` (`frontend/src/modules/registry.ts`). Un nouveau dossier demande de relancer `npm run dev`.
- esbuild bundle le main, le backend et les modules ; les `dependencies` du `package.json` restent externes et sont livrées dans `node_modules`.
- `ffmpeg-static`, `@derhuerst/ffprobe-static`, `better-sqlite3` et `@napi-rs/canvas` (Skia, binaire N-API précompilé par plateforme) sont dépaquetés de l'archive asar (`asarUnpack`). `toUnpackedPath()` corrige le chemin renvoyé par les paquets.
- **Site public** : `site/` (accueil et politique de confidentialité, exigés par l'écran de consentement OAuth de Google) est publié par GitHub Pages via `.github/workflows/pages.yml`, à chaque push de `site/` sur `hub-v1` (<https://near1807.github.io/ToolBox/>). Activation unique : Pages › Source « GitHub Actions », et l'environnement `github-pages` autorisé pour `hub-v1`.
- La CI (`.github/workflows/build-windows.yml`) lance lint, typecheck, tests, vérification native, build, puis un **smoke test du `.exe` empaqueté** (`ToolBox.exe --smoke-test=<fichier>`) qui vérifie l'API, SQLite, FFmpeg, FFprobe, le canvas (dessin d'un pixel), le chargement du module modèle (migration + route) et de l'interface.

## Gestion des erreurs

- Échec au démarrage du socle (ex. migration du socle) : boîte de dialogue explicite, puis sortie.
- Un module en erreur (manifest, dépendance, migration, `register()`, route, tâche, affichage) n'affecte que lui : détail dans [MODULES.md §9](MODULES.md#9-gestion-des-erreurs--ce-qui-ne-fait-pas-tomber-le-hub).
- Exceptions non gérées du process principal : consignées dans les journaux, l'app continue.
- Une seule instance de l'app à la fois (la seconde remet la première au premier plan).
- Fermeture : le hub s'arrête proprement (tâches interrompues, connexions SSE fermées) en 5 s maximum, puis l'app quitte.
