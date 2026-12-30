# 0079 — Module « Répartition » : fichiers JSON, format d'import v1, recalcul et expansion, liens Timer / Agenda / Assistant

- Date : 2026-12-29 (v0.56.0)
- Statut : accepté

## Contexte

Thomas veut répartir un temps limité (son blocus : deux semaines avant une session d'examens, mais aussi une semaine ordinaire) entre des postes, cocher chaque jour ce qu'il fait, et que l'outil recalcule. Ce n'est pas un horaire : l'outil ne connaît que le nombre de minutes de chaque jour. Une répartition doit pouvoir être produite par un autre outil (une IA), copiée, sauvegardée, rouverte.

## Décisions

### Stockage : un fichier JSON par répartition (et non la base)

- `<userData>/modules/repartition/<id>.json` : définition (le format d'entrée) + `id` + `suivi` (coches, postes terminés, jours clos avec leur proposition gelée, historique, réglages, archivée). Demande explicite de Thomas : une répartition est un document indépendant, comme une feuille d'un classeur.
- **Écart assumé** à « Prêt pour la synchro » (§6 bis) : pas de table, pas de journal de changements. Le module est **PC seulement** dans cette version. Le cocher depuis le téléphone demanderait soit de synchroniser les coches (table `repartition__checks` + `SyncStore`, le fichier restant la définition), soit de synchroniser le fichier entier (règle de fusion par coche) : à décider.
- **Écriture sûre** : fichier temporaire `<id>.json.tmp-…` puis `ctx.files.rename(…, { replace: true })`. Deux membres génériques ajoutés au socle : `ctx.files.list(folder)` et `ctx.files.rename(from, to, { replace })`, limités au dossier de données du module (PC ; le téléphone lève « indisponible »).
- **Supprimer** = déplacer dans `supprimees/` (récupérable depuis la liste). Rien n'est jamais effacé. Un fichier illisible est listé avec sa raison et laissé tel quel.
- Inclus dans « Exporter une sauvegarde » comme tout le dossier de données.

### Format d'import, version 1

- Documenté dans `docs/formats/repartition.md` (champ par champ, messages d'erreur, deux exemples), schéma `docs/formats/repartition.schema.json` (JSON Schema 2020-12), exemples `docs/formats/exemples/*.json`. Des tests vérifient que les exemples passent le schéma et l'import, et que la copie embarquée dans l'app (`modules/repartition/frontend/format.md`, à cause des frontières de modules) est identique à la doc.
- Noms de champs de la demande gardés tels quels. **Ajouts** : `id` et `suivi` au premier niveau, **seulement** dans le fichier écrit par ToolBox (« Rouvrir un fichier ») ; refusés dans un import simple (un import ne peut pas inventer un suivi).
- Validation stricte, tous les problèmes en même temps avec leur chemin, jamais d'import partiel. Seule souplesse : un temps qui n'est pas un multiple de l'unité est arrondi à l'unité la plus proche (jamais à 0 pour une durée), avec un avertissement.
- Bornes ajoutées : période de 366 jours au plus, 100 postes au plus, `id` de poste `[A-Za-z0-9_.-]{1,64}`.
- Évolution : toute version future lit la version 1 ; une version inconnue est refusée (« version N inconnue »).

### Calcul (fonctions pures, `shared/engine.ts`)

- **Départ** : temps total en unités, moins les durées données, le reste aux poids, arrondi par **plus grand reste** ; égalité : le plus grand poids, puis l'ordre de la liste.
- **Le plan n'est jamais stocké** : il se recalcule à partir de la définition et des coches. Les jours passés gardent leurs coches et la proposition gelée au moment de leur clôture (`suivi.jours`) ; chaque clôture inscrit une entrée « recalcul » (budgets et capacité avant / après). La clôture se fait au démarrage, à minuit (planificateur) et à l'ouverture d'une répartition, jour par jour dans l'ordre.
- **Recalcul** : durées non faites dues d'abord ; cibles des poids = poids / somme × (fait des poids + temps restant pour les poids) ; un poste qui a atteint sa cible est mis de côté et on recommence entre les autres ; arrondi par plus grand reste. Exemple de référence (80 unités, A 2 / B 1 / C 1 / Sport 600 min, A a fait 2 au jour 1) : A 27, **B 14, C 13** (égalité de reste et de poids : l'ordre de la liste donne l'unité à B), Sport 20.
- **Expansion** : budgets = calcul de départ avec la définition actuelle (repasser de recalcul à expansion redonne donc les budgets de départ) ; le surplus est ajouté aux jours restants le plus également possible, en commençant par les plus proches ; jamais sur un jour dont la base est 0. Le **plafond** ne limite que les ajouts (une base au-dessus du plafond est gardée) ; un ajout impossible est décalé, et s'il ne rentre plus nulle part : alerte « Ça ne rentre plus : il manque N unités » avec deux choix, rien d'appliqué seul.
- **Poste terminé** : budget = fait ; son reste est libéré.
- **Proposition du jour** : reste de chaque poste réparti sur les jours restants au prorata de leur capacité, plus grand reste pour que la somme du jour égale sa capacité.

### Liens (tous facultatifs)

- **Timer** : bouton prêté `timer.launch` (titre « Répartition : <poste> », sujet `repartition:<id>:<poste>`, une unité par défaut). Le Timer gagne l'événement **`timer:session.ended`** `{ sessionId, subject, workSeconds, completed, endedAt }` (ajout compatible, MODULES.md §5.7), gardé jusqu'à `ctx.onStarted` pour qu'une séance finie app fermée soit annoncée. La Répartition coche `floor(minutes de travail / unité)` unités au jour de la fin de séance, l'écrit dans l'historique, notifie, et propose « Annuler ». Réglage « Cocher les unités à la fin d'un timer lancé depuis la Répartition » **allumé par défaut** (choix de Thomas : la coche découle de son clic). Une séance sans ce sujet ne coche jamais rien ; une même séance ne coche qu'une fois.
- **Agenda** : source `ctx.calendar.provide`, catégorie « Optimisation », un événement « sur la journée » par poste proposé (ou fait) chaque jour, `status` « fait x/y », lecture seule (rien n'est écrit, même la clôture des jours n'est faite qu'en mémoire). Réglage « Montrer dans l'Agenda », allumé. Placer les blocs à des heures précises : pas dans cette version (il faudrait `unscheduled` avec un `itemId` par poste et par jour, et une durée = unités × unité).
- **Assistant** : `today` et `status` en lecture ; `check-unit` / `uncheck-unit` (risque `change`) derrière le droit propre `repartition.check-units`, **désactivé par défaut**, avec Annuler.

## Conséquences

- Un nouveau module portable (seulement `@hub/sdk/core`), mais qui utilise `list` / `rename` (PC) : il reste hors de l'appli téléphone.
- Le socle gagne `ctx.files.list` et `ctx.files.rename` (génériques).
- L'Agenda : correction de la rangée « Journée » (`grid-auto-flow: row dense`), qui mettait en escalier les événements « sur la journée » de jours différents.

## v0.56.1 : vue du total, rythme global, « +1 », couleurs

Maquette validée : `docs/maquettes/repartition-v0.56.1.html` (disposition, cases, états, textes ; ses calculs et ses couleurs ne sont que des exemples).

- **Vue du total** : chaque poste montre toutes ses unités (une case par unité de son budget : faite, faite aujourd'hui avec un anneau, à faire, ajoutée en pointillé). Un clic sur la grille coche l'unité suivante. Plus de « proposé aujourd'hui » par poste : Thomas veut pouvoir faire 15 unités d'un même cours en un ou deux jours ; la proposition reste calculée (passage de jour, jours clos) mais n'est plus affichée.
- **Rythme global seulement** : en haut, « Aujourd'hui » (unités faites sur la capacité du jour, une barre en segments de la couleur de chaque coche) et « Sur toute la répartition » (fait / total, jauge du rythme nécessaire avec un trait pour le temps disponible par jour, `PlanView.rythme` tel quel). Aucun repère de rythme par cours : un cours en retard un jour peut être rattrapé en un bloc ; seul le total dit si ça rentre.
- **« +1 » / « −1 »** (`suivi.ajouts`, une entrée par clic, négative pour « −1 » ; historique `ajout`) : même règle qu'une durée donnée. Expansion : le budget du poste augmente, le temps manquant va aux jours suivants (plafond respecté, sinon « ça ne rentre plus »). Recalcul : les unités ajoutées sont dues en priorité, prises sur le temps restant avant le partage entre les poids (les autres postes à poids reçoivent moins) ; ce qu'un poste à poids a fait compte d'abord pour ses unités ajoutées. Poste à durée : l'ajout s'additionne à la durée. La somme d'un poste ne passe jamais sous 0 ; « −1 » est refusé, avec un message, sans unité ajoutée ou si le total passerait sous ce qui est fait. « +1 » puis « −1 » redonne exactement l'état de départ (testé dans les deux modes).
- **Couleurs** (`suivi.couleurs`, id du poste → 0–7) : les 8 séries du thème (`--series-1…8`, lisibles en clair et en sombre, `--rpt-c0…7`). Un poste sans couleur reçoit, à l'affichage seulement, la première libre dans l'ordre de la liste ; elle n'est écrite qu'à la prochaine sauvegarde déclenchée par Thomas (un clic). Ouvrir un ancien fichier n'écrit rien.
- **Agenda** : jours passés (aujourd'hui compris), un événement par poste avec ce qui a été coché ; jours à venir, un seul événement « Répartition : N unités (h) » (capacité du jour, rattrapage compris). `CalendarEvent` n'a pas de couleur par événement : la couleur reste celle de la catégorie.
- **Timer** : `timer.launch` gagne la prop facultative `play` (un seul bouton « ▶ » : un clic lance 1 unité, clic droit 2, 3 ou 4 ; ajout compatible).
