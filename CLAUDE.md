# ToolBox — guide pour les sessions Claude Code

> À lire en premier. Court, exact, à jour : l'état actuel seulement (l'historique est dans `CHANGELOG.md`, `docs/ROADMAP.md` et `docs/rapports/`). Si tu changes quelque chose de décrit ici, mets ce fichier à jour dans le même commit.

## Le projet

Application de bureau Windows personnelle de Thomas : un **hub** (accueil + barre latérale à catégories) qui donne accès à des **modules** (outils), avec une appli Android synchronisée sur le réseau local pour une partie d'entre eux. Thomas pilote, Claude code. État d'avancement : `docs/ROADMAP.md`.

**Règle d'or : le socle reste générique, les modules s'adaptent au socle.** Le socle ne connaît aucun module en particulier. Une app intégrée plus tard s'adapte au contrat de module ; on ne modifie jamais le socle pour elle.

**Pour ajouter ou modifier un module : lire `docs/MODULES.md` (le contrat) puis `docs/AJOUTER-UN-MODULE.md`.** Point de départ : copier `modules/_template/`. Chaque module a son `README.md` (ce qu'il fait, ses données, ses réglages).

Modules :

- **Musique** (PC) : `music-library` (bibliothèque, vue projet d'un morceau), `master-analysis` (analyse du master, jamais modifié), `video-engine` (moteur FFmpeg et canvas partagé, sans page), `youtube-video` (vidéo 16:9), `instagram-video` (pack Insta), `custom-reels` (Reels avec les vidéos de l'utilisateur), `release-planner` (planning de sortie, upload YouTube), `youtube-stats` (statistiques YouTube en local).
- **Outils** : `agenda`, `todo`, `ideas` (Boîte à idées), `timer` (synchronisés avec le téléphone), `repartition` (répartir un temps limité entre des postes, un fichier JSON par répartition, format `docs/formats/repartition.md`, PC), `sauvegarde` (copie vérifiée vers un disque externe, PC, jamais rien supprimé du disque, ignore les dossiers `node_modules`), `assistant` (assistant vocal 100 % local, PC).
- **Vie perso** : `sport`, `courses` (synchronisés).

Socle, en plus du chargeur de modules : tâches de fond (`ctx.jobs`, `JobCard`), recherche des outils (Ctrl+K), barre « Ajouter » (`quickAdd`), menu contextuel commun (`useContextMenu`), fenêtre flottante partagée (`FloatingPanel`), fichiers générés (`ctx.outputs`), comptes connectés (`ctx.accounts`), notifications, flux en direct partagés (une seule connexion par fenêtre, `/api/core/streams`, ADR 0080), calendrier commun (`ctx.calendar`), synchro avec le téléphone, sauvegardes de la base et restauration, retrait des anciens modules (`RETIRED_MODULES` : Coffre, Fichiers). Détail : `docs/MODULES.md` et `docs/ARCHITECTURE.md`.

## Contrôle et sécurité (prioritaire sur toute autre considération)

- **La solidité et le contrôle de Thomas passent AVANT l'autonomie et le côté spectaculaire.** En cas de doute : demander, ou ne pas faire.
- **Jamais sans confirmation explicite de Thomas** :
  - supprimer des données ou des fichiers ;
  - publier ou envoyer quoi que ce soit en ligne ;
  - modifier quelque chose déjà en ligne ou programmé ;
  - écraser une donnée existante ;
  - lancer une mise à jour de l'app ou d'un modèle.
- **ToolBox ne supprime jamais rien en ligne** (YouTube ni autre) : retirer du planning, ou laisser en privé (« Annuler la sortie »). Une vidéo publiée n'est jamais touchée (ADR 0077).
- **Toute action qui modifie quelque chose est visible** (confirmation à l'écran ou à voix haute) et, quand c'est possible, **annulable**.
- **Droits ajoutés un par un.** L'assistant vocal et toute automatisation future (envoi automatique, tâches planifiées…) n'obtiennent de nouveaux droits qu'un par un, sur décision explicite de Thomas, après une période de test. Par défaut, toute nouvelle capacité est **désactivée ou en lecture seule**.
- **Livré désactivé.** Toute nouvelle fonctionnalité qui agit seule est d'abord livrée **désactivée par défaut**, avec un réglage clair pour l'activer.
- **Vue d'ensemble dans chaque rapport.** Chaque rapport de fin de session a une section qui liste toute action pouvant modifier, supprimer ou publier sans clic de Thomas (même avec confirmation vocale).

Détail pour les modules : `docs/MODULES.md` §1 bis.

## Stack

- Electron 44 (coquille) → backend **Fastify** dans le process principal, sur `127.0.0.1` (port aléatoire en prod, 47321 en dev).
- Frontend **React 19 + Vite 8 + TypeScript**, `react-router` (HashRouter). Il ne parle au backend **que via l'API REST** (client de `@hub/sdk/frontend`).
- **SQLite** via `better-sqlite3`, base unique `hub.db` dans `userData`. Téléphone : sqlite-wasm + OPFS (Capacitor).
- **FFmpeg/FFprobe** embarqués (`ffmpeg-static`, `@derhuerst/ffprobe-static` ; 6.1 sous Windows : rester compatible 6.1), **canvas** `@napi-rs/canvas`, touche globale `uiohook-napi` (N-API précompilés, dépaquetés de l'asar).
- Synchro : `selfsigned`, `bonjour-service`, `ws` (bundlés) ; Android : OkHttp épinglé.
- Assistant : `onnxruntime-web` (WebAssembly) + `@huggingface/tokenizers`, whisper.cpp, Piper, Ollama facultatif.
- Secrets chiffrés par `safeStorage` via `HostAdapter` (`backend/core/host.ts`) ; OAuth Google installé (boucle locale + PKCE).
- Qualité : ESLint 10 + Prettier, Vitest 5, TypeScript 6 (pas 7 : non supporté par typescript-eslint). zod, yazl, fflate.

## Commandes

| Commande                                   | Rôle                                                                                                                                                 |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                              | Vite + backend + Electron avec rechargement. UI aussi ouvrable sur http://localhost:5173. **À relancer après l'ajout d'un dossier de module**        |
| `TOOLBOX_LOAD_EXAMPLES=1 npm run dev`      | Idem, en chargeant aussi les modules d'exemple (`modules/_*`)                                                                                        |
| `npm run build` / `npm start`              | Build (`build/renderer`, `build/main`) / lance Electron sur le build                                                                                 |
| `npm test` / `npm run test:watch`          | Tests rapides Vitest (socle dans `tests/`, modules dans `modules/*/tests/`), sans les rendus complets (~25 s)                                        |
| `npm run test:full`                        | Suite complète, dont les rendus complets (`fullRenderTests`) ; toujours lancée par la CI Windows                                                     |
| `npm run test:perf`                        | Mesures de temps seules (`*.perf.test.ts`, un fichier à la fois, temps affichés) ; CI Windows : étape séparée après la suite complète                |
| `npm run lint` / `npm run format`          | ESLint (dont la règle des frontières de modules) + Prettier + aucune couleur en dur (`check:ui-colors`) ni emoji (`check:ui-emoji`) dans l'interface |
| `npm run typecheck`                        | `tsc --noEmit`                                                                                                                                       |
| `npm run check:native`                     | Vérifie que better-sqlite3, @napi-rs/canvas et uiohook-napi se chargent dans le Node d'Electron (sous Linux : `xvfb-run -a`)                         |
| `npm run dist:win`                         | Installateur NSIS + portable dans `dist/` (sous Windows, ou via la CI)                                                                               |
| `node scripts/smoke-test.mjs <exe> [args]` | Auto-test d'un build (API, SQLite, FFmpeg, canvas, module modèle, UI)                                                                                |

Sous Linux en root (conteneur) : ajouter `--no-sandbox` à Electron, et `xvfb-run -a` pour un écran virtuel. Pour voir l'interface : Playwright (`_electron.launch`). Inventaire du code mort : `npx knip` (configuration `knip.json`).

## Structure

```
electron/        process principal : fenêtre, fenêtre flottante, zone de notification, preload, HostAdapter Electron, retrait des anciennes entrées de Windows
backend/         server.ts (Fastify) · core/ (hub.ts = chargeur de modules et ctx, migrations, sauvegardes, réglages, tâches, planificateur,
                 événements, services, fichiers générés, comptes, notifications, journaux ; sync/ = synchro avec le téléphone) · routes/
frontend/src/    shell React : modules/ (découverte, hôte des pages), shell/ (barre latérale, accueil, tâches, journaux, réglages), themes/, styles/ (importés dans l'ordre par styles.css)
packages/sdk/    @hub/sdk : core.ts (contrat portable), backend.ts (PC), frontend.tsx (client d'API, composants), components.tsx (composants partagés), manifest.ts, testing.ts — seul import autorisé aux modules
packages/phone/  hôte du téléphone : base sqlite-wasm, mini routeur, ctx (OPFS, images), client de synchro
modules/         un dossier par module ; _template/ = module modèle
mobile/app/      appli Android (be.toolbox.app) : coquille, Worker sqlite-wasm, greffons natifs ; APK signé par .github/workflows/android.yml
scripts/         dev, build (esbuild + découverte des modules), smoke tests, vérification native, contrôles de l'interface, captures du guide
tests/           tests Vitest du socle
docs/            ARCHITECTURE, MODULES (contrat), AJOUTER-UN-MODULE, DIRECTION-ARTISTIQUE, THEMES, ROADMAP, WINDOWS, decisions/ (ADR), rapports/
site/            site public statique (accueil + confidentialité, exigés par Google OAuth)
```

## Documentation de référence

- `docs/MODULES.md` — **le contrat de module** (la pièce la plus importante).
- `docs/AJOUTER-UN-MODULE.md` — guide pas à pas, dont « Intégrer une app existante ».
- `docs/ARCHITECTURE.md` — vue d'ensemble, démarrage, API du socle, sécurité, données.
- `docs/DIRECTION-ARTISTIQUE.md` — **règles obligatoires pour tout visuel généré**.
- `docs/THEMES.md` — thèmes de l'interface (sans rapport avec les visuels générés).
- `docs/ROADMAP.md` — fait / prévu. `CHANGELOG.md` — versions. `docs/decisions/` — ADR.

## Conventions

- Code, identifiants et commentaires **en anglais** ; interface et documentation **en français**.
- TypeScript strict. Imports sans extension. Alias `@hub/sdk/*` → `packages/sdk/*`. Un module n'importe d'un autre module que son `contract.ts` ; il passe par les services (`ctx.services`).
- `dependencies` = uniquement ce que le process principal charge sans bundler (natif, binaires, Fastify) ; tout le reste en `devDependencies`.
- Tout appel API passe par `/api/...` avec l'en-tête `x-toolbox-token`. Les routes SSE utilisent un ticket à usage unique (`POST /api/core/stream-tickets`, puis `?ticket=`) et déclarent `streamTicket: true`.
- Le backend n'importe jamais `electron` : il passe par `HostAdapter`.
- **Modules portables** (téléphone et tout nouveau module, comme `_template`) : n'importent que `@hub/sdk/core`, aucun global de Node ; fichiers et images par `ctx.files` / `ctx.images`, identifiants par `newId()`. ESLint le vérifie. Exceptions : `PC_ONLY_MODULES` (musique, assistant, Sauvegarde). Référence de non-régression rejouée sur le téléphone (`modules/<id>/tests/regression-phone.test.ts`) ; mise en page mobile dans `<id>.mobile.css`, écart d'écran par `onPhone()`. `docs/MODULES.md` §4.
- Données utilisateur uniquement sous `userData`, jamais dans le dossier d'installation.
- **Tout fichier généré passe par `ctx.outputs`**, est supprimable depuis l'interface et est lié à un projet (`subject` obligatoire ; en Musique, le morceau). Un module qui enregistre des fichiers déclare `ctx.outputs.onReattach`. `docs/MODULES.md` §5.13.
- **Guide intégré** pour un module complexe, mis à jour à chaque changement d'interface (`docs/MODULES.md` §7.4).
- **Cohérence de l'interface** : éléments générés, listes de morceaux, champs de texte… passent par les composants partagés du SDK (`packages/sdk/components.tsx`, `docs/MODULES.md` §7.1), jamais par une copie dans un module. Un outil qui sert à plusieurs modules va dans le SDK (`foldText`, `pickByName`, `cleanTags`…).
- **Thèmes** : couleurs, arrondis, ombres et polices = variables CSS des thèmes (`docs/THEMES.md`). Aucune couleur en dur ni emoji dans l'interface (`npm run lint` le vérifie).
- **Visuels générés** : `docs/DIRECTION-ARTISTIQUE.md` (sobre, cover toujours entière, mouvements lents, couleurs de la cover ; banque d'effets permise pour les vidéos de l'utilisateur). Pixels carrés (`setsar=1`), son ≤ -1 dBTP (≤ -1,1 dBTP pour les Reels perso). **Tout mouvement est piloté directement par le son, jamais par des événements détectés** (synchro ≤ 1 image).
- **Données** : une migration publiée ne se modifie jamais ; aucune suppression de données hors migration explicite ou demande de l'utilisateur dans l'interface, avec confirmation. Le socle sauvegarde `hub.db` avant chaque migration et restaure en cas d'échec. Un module retiré passe par `RETIRED_MODULES` (sauvegarde, tables supprimées en une transaction, dossiers renommés `<id>-ancien-<date>`, jamais supprimés ; ADR 0069). `docs/MODULES.md` §6.
- **Assistant** : chaque module expose ses actions (`ctx.assistant.define`, risque `read` / `change` / `destructive` / `sensitive`). Une action qui modifie n'est ajoutée que sur décision de Thomas et déclare **son propre droit**, désactivé par défaut. Phrases d'exemple (`examples`) et extracteur en code (`extract`) : commandes sans IA. `docs/MODULES.md` §5.15.
- **Synchro** : tout nouveau module stocke ses données avec des UUID, `created_at` / `updated_at`, suppressions logiques (`deleted_at`) et un journal `<module>__changes` (`SYNC_COLUMNS`, `changesTableSql`, `SyncStore`). Les modules synchronisés (Sport, Courses, To-do, Boîte à idées, Timer, Agenda) déclarent `sync` : ne jamais écrire une de leurs tables sans `SyncStore` ; un réglage de données porte `sync: true` ; une règle de fusion changée relève `SYNC_RULES` (`backend/core/sync/engine.ts`). Synchro automatique du téléphone : désactivée par défaut. `docs/MODULES.md` §6 bis, ADR 0044.
- **Calendrier** : tout module avec des éléments datés déclare `ctx.calendar.provide` (`docs/MODULES.md` §5.17).
- **Expérimental** : toute nouveauté non encore validée par Thomas à l'usage est marquée « Expérimental » dans l'interface, jusqu'à sa validation.
- **Démarrage** : rien de long ni rien qui attende le système dans `register()` ; scans, `fs.watch`, PowerShell, empreintes vont dans `ctx.onStarted` (ADR 0075).
- **Dépendances** : `dependsOn` seulement pour ce sans quoi le module n'a aucun sens ; le reste en `optionalServices` + `ctx.services.optional()` (ADR 0024).
- Toute modification du contrat de module ou de l'architecture met à jour la doc **dans le même commit**. Nouvelle décision structurante → nouvel ADR.
- **Ne jamais commiter sans avoir vérifié que lint, typecheck et tests sont verts** : lire le résultat de `npm run lint && npm run typecheck && (cd mobile/app && npm run typecheck) && npm test` avant chaque `git commit`.
- **Tests** : `npm test` pendant la session ; `npm run test:full` tourne en CI à chaque push, en local seulement si un rendu a été modifié. Un nouveau test de rendu complet se marque `describe.runIf(fullRenderTests)` (`docs/MODULES.md` §8).
- Fin de phase : `docs/ROADMAP.md`, `CHANGELOG.md`, version sémantique (`package.json`, et `mobile/app` quand l'appli change).

## Hygiène du code

- Une **passe de nettoyage** toutes les 3 à 4 sessions de fonctionnalités, ou avant un gros module. Modèle : `docs/rapports/2026-12-16-v0.55.0.md`.
- **Corrections sûres directement, risquées seulement proposées** (problème, bénéfice, risque, effort). Sûr = aucun changement visible : mêmes fonctions, rendus et données.
- À vérifier : contrat de module, code mort (`npx knip`), doublons à remonter dans le SDK, sécurité (jeton, Host/Origin, tickets, chemins), tests lents ou instables, documentation contredite par le code, `npm audit` / `npm outdated`, processus FFmpeg et écouteurs non libérés.
- Colonnes de base inutilisées : jamais supprimées ; on retire le code qui les lit et on les documente dans le README du module.
- Preuve de non-régression : suite complète, lint, typecheck, CI Windows verte ; rendus de référence avant / après quand un rendu est touché (son identique au md5 du PCM, images au PSNR habituel).

## Fin de session (obligatoire)

À la fin de **chaque** session de travail : rapport complet, enregistré dans `docs/rapports/AAAA-MM-JJ-vX.Y.Z.md` (commité avec le reste) **et affiché en entier** dans le résumé final. En français, clair et factuel : pas de formule creuse, pas de « tout est parfait » sans vérification ; tout ce qui n'a pas été testé en réel est marqué **« non testé en réel »**. Structure obligatoire, dans cet ordre :

1. **Résumé** : 3 à 5 lignes, ce qui a été fait et l'état général (tout fonctionne / points bloquants).
2. **Ce qui a été fait** : par chantier, ce qui est livré, avec les fichiers / modules principaux touchés.
3. **Ce qui n'a pas été fait ou seulement en partie**, et pourquoi.
4. **Décisions prises sans Thomas** : chaque choix fait en autonomie, avec la raison et comment le changer.
5. **Écarts par rapport à la demande** : tout ce qui diffère de ce qui a été demandé.
6. **Bugs trouvés** : corrigés ou non, avec leur impact.
7. **Vérifications** : tests (nombre, résultats), lint, typecheck, CI Windows (lien du run), mesures (ffprobe, ebur128, synchro, temps de rendu), captures et planches contact.
8. **À tester sur le PC de Thomas** : liste numérotée, pas à pas, avec le résultat attendu.
9. **Risques et points à surveiller** : limites connues, dette technique, choses fragiles.
10. **Actions sans clic de Thomas** : liste complète et à jour de tout ce qui peut modifier, supprimer ou publier sans un clic de Thomas (même avec une confirmation vocale), avec son état (activé ou non par défaut) et ce qui a changé dans la session.
11. **Données et migrations** : migrations exécutées, impact sur les données existantes, sauvegardes créées.
12. **Commits** : commits poussés (hash + message) et version de l'app.
13. **Prochaines étapes suggérées** : 3 au maximum, par ordre de priorité.

Modèle : le dernier rapport de `docs/rapports/`.

## Git

- Travail sur la branche `hub-v1`. **Jamais** de push, merge ou rebase sur `main` : Thomas décide des fusions.
- Un commit par étape logique, messages clairs. Push à la fin de chaque phase au minimum. La CI construit le `.exe` à chaque push sur `hub-v1`.
- Aucun secret dans le dépôt (`.env` ignoré, `.env.example` documenté). Les identifiants OAuth se saisissent dans les réglages de l'app.
