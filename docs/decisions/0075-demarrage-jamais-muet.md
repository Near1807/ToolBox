# ADR 0075 — Démarrage : la page d'abord, jamais d'écran noir muet

- Statut : accepté (v0.53.2)
- Suit : la fenêtre noire de la v0.53.1 (rapport `docs/rapports/2026-12-06-v0.53.2.md`)

## Contexte

Après l'installation de la v0.53.1, la fenêtre de Thomas est restée noire : document vide (`<html><head></head><body></body></html>`), alors que le moteur tournait (tâches planifiées chaque minute). Rien dans le journal ne disait si le serveur écoutait, si la page avait été demandée ou servie. Le mécanisme le plus probable (reproduit, voir le rapport) : le pool de threads de Node (4 par défaut ; lectures de fichiers, `stat`) rempli d'appels qui ne reviennent pas. La boucle d'événements tourne encore (journal synchrone, SQLite), mais `@fastify/static` lit `index.html` par ce pool : la page n'arrive jamais. Le scan de Fichiers lançait jusqu'à 16 `lstat` à la fois, sans limite de temps par fichier, et démarrait pendant le chargement des modules, avant même que le serveur écoute.

## Décisions

1. **La page ne dépend plus du pool** : l'interface (`build/renderer`, environ 5 Mo) est lue une fois, de façon synchrone, à la construction du serveur, et servie depuis la mémoire (`backend/core/renderer-files.ts`). `@fastify/static` ne sert plus que les médias (`reply.sendFile`). Un fichier inconnu répond 404, jamais `index.html`.
2. **Ordre du démarrage** (`startServer`) : base, sauvegarde, migrations, `register()` de chaque module ; le serveur écoute ; « Serveur prêt : http://127.0.0.1:<port> » dans le journal ; **ensuite seulement** les tâches planifiées et le nouveau `ctx.onStarted` de chaque module (MODULES.md §5.12 bis). Tout ce qui peut être long ou attendre le système au démarrage (scan, suivi `fs.watch`, PowerShell, empreintes) va dans `onStarted`, jamais dans `register()`. `buildServer` (tests) démarre tout de suite, comme avant.
3. **Fichiers ne prend jamais tout le pool** : au plus 3 appels du scan à la fois dans le pool (`gatedScanFs`), comptés jusqu'à leur vrai retour, même après leur délai ; chaque `lstat` a maintenant sa limite de temps (un fichier qui ne répond pas devient un problème « ne répond pas », le scan continue).
4. **Pool de 16 threads** (`UV_THREADPOOL_SIZE`, premier import de `electron/main.ts`) : de la marge pour le reste de ToolBox.
5. **La fenêtre parle** (`electron/main.ts`, `electron/startup-pages.ts`) :
   - elle s'ouvre tout de suite sur une page locale « ToolBox démarre… » (data: URL, sans serveur) ;
   - la page principale a 20 s pour arriver ; sinon, ou si son chargement échoue (`did-fail-load`), ou si son processus s'arrête (`render-process-gone`) : **page d'erreur locale** en français (ce qui se passe, chemin du dossier des journaux, « Réessayer », « Ouvrir le dossier des journaux ») ;
   - moteur pas prêt après 60 s : la même page le dit (il continue ; la page arrive dès qu'il est prêt).
6. **Le journal dit tout du démarrage** : taille de la base et durée d'ouverture, durée de la copie avant migration, durée de chaque migration et du chargement de chaque module, « Moteur prêt en … », « Serveur prêt », « Page principale envoyée à la fenêtre », « Fenêtre principale chargée en … ms » (source `fenetre`), chaque `did-fail-load` (code, description), `render-process-gone`, `unresponsive` / `responsive`, un processus auxiliaire arrêté (GPU, service réseau : `child-process-gone`), et un **témoin du pool** (`backend/core/pool-watch.ts` : un `stat` toutes les 30 s ; pas revenu après 5 s = « Pool de fichiers de Node saturé »).
7. **Auto-test du build sur une base réaliste** (`scripts/smoke-realistic.mjs`, CI Windows) : 25 000 fichiers scannés, étiquettes, actions au journal, Téléchargements suivis, base remise en v0.53.0 (Fichiers migration 5), redémarrage : sauvegarde, migration 6, et la fenêtre doit recevoir sa page en moins de 10 s (`ui-under-10s`).

## Conséquences

- Une nouvelle version de l'interface est servie telle qu'elle était au démarrage de l'app (elle ne change qu'à une mise à jour, qui redémarre l'app) : aucun effet pour Thomas.
- La sauvegarde avant migration (`VACUUM INTO`, synchrone) bloque toujours le fil principal pendant sa copie (20 s chez Thomas pour la migration 6) : la fenêtre affiche « ToolBox démarre… » pendant ce temps, figée. La rendre asynchrone toucherait au cœur des migrations : proposé, pas fait.
- Le contrat de module gagne `ctx.onStarted` (téléphone : appelé juste après le chargement).
