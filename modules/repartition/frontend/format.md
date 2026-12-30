# Format d'import d'une Répartition (ToolBox, version 1)

> Ce document suffit pour écrire un fichier valide sans aide. Il est copié tel quel par le bouton « Copier le format d'import » du module Répartition. Schéma JSON (draft 2020-12) : `repartition.schema.json` ; exemples : `exemples/*.json`.

## À quoi sert une répartition

Une **répartition** partage un temps limité (par exemple deux semaines d'étude) entre des **postes** (des cours, des tâches, du sport). Ce n'est **pas un horaire** : ToolBox ne connaît que le nombre de minutes disponibles chaque jour. L'utilisateur coche chaque jour des **unités** (de petites parts de temps, 30 minutes par défaut), et ToolBox recalcule la suite.

Vocabulaire (le même dans l'app, ce document et le fichier) :

| Mot                | Sens                                                                     |
| ------------------ | ------------------------------------------------------------------------ |
| Répartition        | une instance, avec son nom ; indépendante des autres                     |
| Poste              | une chose à laquelle on consacre du temps                                |
| Unité              | la plus petite part de temps qu'on coche (`uniteMinutes`)                |
| Poids              | nombre libre > 0 qui exprime la difficulté ; seuls les rapports comptent |
| Durée donnée       | temps fixé à la main pour un poste (`dureeMinutes`), au lieu d'un poids  |
| Budget d'un poste  | son nombre total d'unités sur la répartition                             |
| Capacité d'un jour | son temps disponible, en unités                                          |

## Le fichier

Un seul objet JSON, encodé en UTF-8. Tous les noms de champs sont en français, sans accent, exactement comme ci-dessous. **Tout champ inconnu est refusé.**

| Champ                   | Type                       | Obligatoire | Défaut       | Contraintes                                                                                                    |
| ----------------------- | -------------------------- | ----------- | ------------ | -------------------------------------------------------------------------------------------------------------- |
| `format`                | texte                      | oui         | —            | exactement `"toolbox-repartition"`                                                                             |
| `version`               | entier                     | oui         | —            | `1`                                                                                                            |
| `nom`                   | texte                      | oui         | —            | non vide, 120 caractères au plus                                                                               |
| `debut`                 | texte `AAAA-MM-JJ`         | oui         | —            | une vraie date ; premier jour, **inclus**                                                                      |
| `fin`                   | texte `AAAA-MM-JJ`         | oui         | —            | une vraie date, `fin` ≥ `debut` ; dernier jour, **inclus** ; la période dure 366 jours au plus                 |
| `uniteMinutes`          | entier (minutes)           | non         | `30`         | entre 5 et 240                                                                                                 |
| `minutesParJour`        | entier (minutes)           | oui         | —            | ≥ 0 et ≤ 1440 : le temps de **chaque** jour, sauf ceux de `jours`                                              |
| `jours`                 | liste                      | non         | `[]`         | des corrections pour des jours précis (voir ci-dessous)                                                        |
| `plafondMinutesParJour` | entier (minutes) ou `null` | non         | `null`       | `null` = pas de plafond ; sinon entre 1 et 1440 : le maximum qu'un jour peut recevoir en plus en « expansion » |
| `rattrapage`            | texte                      | non         | `"recalcul"` | `"recalcul"` ou `"expansion"` (voir « Rattrapage »)                                                            |
| `postes`                | liste                      | oui         | —            | entre 1 et 100 postes (voir ci-dessous)                                                                        |

Une correction de `jours` : `{ "date": "AAAA-MM-JJ", "minutes": entier }`.

- `date` : un jour **de la période**, jamais deux fois le même.
- `minutes` : entre 0 et 1440 (`0` = jour sans travail).
- Aucun autre champ.

Un poste : `{ "nom": …, "poids": … }` ou `{ "nom": …, "dureeMinutes": … }`.

| Champ          | Type             | Obligatoire   | Contraintes                                                                                     |
| -------------- | ---------------- | ------------- | ----------------------------------------------------------------------------------------------- |
| `nom`          | texte            | oui           | non vide, 80 caractères au plus, **unique** dans la répartition (majuscules et accents ignorés) |
| `poids`        | nombre           | l'un des deux | > 0 (décimales permises) ; seuls les rapports comptent : 3 et 1 = 6 et 2                        |
| `dureeMinutes` | nombre (minutes) | l'un des deux | > 0 ; temps total du poste sur toute la période                                                 |
| `id`           | texte            | non           | 1 à 64 lettres, chiffres, `-`, `_` ou `.` ; unique ; créé par ToolBox s'il manque               |
| `note`         | texte            | non           | 500 caractères au plus                                                                          |

**Règles :**

1. Chaque poste a **soit** `poids`, **soit** `dureeMinutes`, **jamais les deux**, jamais aucun des deux. Les deux sortes de postes peuvent être mélangées.
2. Les dates `debut` et `fin` sont **incluses** : du 4 au 17 janvier = 14 jours.
3. Temps total = somme des temps des jours (`minutesParJour`, ou la correction de `jours` pour ce jour-là).
4. **Seul point souple** : une durée (`dureeMinutes`, `minutesParJour`, `jours[].minutes`, `plafondMinutesParJour`) qui n'est pas un multiple de `uniteMinutes` est **arrondie à l'unité la plus proche**, avec un avertissement dans l'aperçu (une durée de poste n'est jamais arrondie à 0 : au moins une unité).
5. Tout le reste est **strict** : un problème = refus de tout le fichier, jamais d'import partiel. Tous les problèmes sont listés en même temps.
6. L'import crée toujours une **nouvelle** répartition ; il n'écrase jamais une répartition existante.

## Ce que ToolBox calcule

1. Le temps total est converti en unités.
2. On retire les durées données (en unités).
3. Le reste est réparti **entièrement** entre les postes à poids : part = poids / somme des poids.
4. Arrondi en unités entières par la méthode du **plus grand reste** (le total tombe toujours juste). Restes égaux : le plus grand poids d'abord, puis l'ordre de la liste.

Conséquences : seulement des poids = tout le temps est réparti ; seulement des durées = du temps reste « libre » ; durées données > temps total = ToolBox le dit et ne calcule pas le reste.

Chaque jour, ToolBox **propose** (sans obliger à rien) combien d'unités faire pour chaque poste : ce qui reste à chaque poste, étalé sur les jours restants au prorata de leur capacité.

## Rattrapage

Au passage au jour suivant, ToolBox recalcule **seulement les jours à venir** (les jours passés gardent ce qui a été fait et ce qui avait été proposé) :

- `"recalcul"` : le **temps** reste constant, les **budgets** changent. Les durées données non faites restent dues (prises d'abord) ; le reste va aux postes à poids, en tenant compte de ce qui est déjà fait. Le temps non travaillé est perdu.
- `"expansion"` : les **budgets** restent constants, le **temps** change. Ce qui reste à faire au-delà du temps des jours à venir y est ajouté, unité par unité, le plus également possible en commençant par les plus proches, sans dépasser `plafondMinutesParJour`. Si plus rien ne rentre, ToolBox prévient (« ça ne rentre plus : il manque N unités ») et propose de passer en recalcul ou de retirer quelque chose, sans rien appliquer seul. Un jour à 0 minute ne reçoit jamais rien.

Le mode se change à tout moment dans l'app.

## Messages d'erreur possibles

Chaque message commence par le chemin du champ (`postes[2]` = le 3ᵉ poste, on compte à partir de 0).

| Message                                                                                           | Cause                                         |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `Le texte n’est pas du JSON valide : …`                                                           | virgule en trop, guillemets, commentaire `//` |
| `Le contenu doit être un objet JSON { … }.`                                                       | une liste ou une valeur seule                 |
| `format : obligatoire, doit valoir "toolbox-repartition"`                                         | absent ou autre valeur                        |
| `version : obligatoire (1)` / `version : doit être un nombre entier (1)`                          | absente, ou `"1"` (texte)                     |
| `version : version 2 inconnue (cette version de ToolBox lit la version 1).`                       | version future                                |
| `<champ> : champ inconnu`                                                                         | faute de frappe, champ inventé                |
| `id : écrit par ToolBox : à n’utiliser que pour « Rouvrir un fichier »`                           | `id` ou `suivi` dans un import                |
| `nom : obligatoire, un texte non vide` / `nom : 120 caractères au plus`                           |                                               |
| `debut : obligatoire (AAAA-MM-JJ)` / `debut : une date AAAA-MM-JJ valide`                         | ex. `2027-02-30`                              |
| `fin : doit être le même jour que debut ou après` / `fin : la période dure 366 jours au plus`     |                                               |
| `uniteMinutes : un nombre entier de minutes entre 5 et 240`                                       |                                               |
| `minutesParJour : obligatoire, un nombre entier ≥ 0` / `… : 24 h (1440 minutes) au plus par jour` |                                               |
| `jours[1].date : 2027-02-01 est hors de la période (2027-01-04 → 2027-01-17)`                     |                                               |
| `jours[3].date : 2027-01-06 est déjà donnée plus haut`                                            | doublon                                       |
| `plafondMinutesParJour : null (pas de plafond) ou un nombre entier de minutes > 0`                |                                               |
| `rattrapage : "recalcul" ou "expansion"`                                                          |                                               |
| `postes : obligatoire, une liste d’au moins un poste` / `postes : au moins un poste`              |                                               |
| `postes[2] : poids et dureeMinutes ne peuvent pas être donnés ensemble`                           |                                               |
| `postes[2] : il faut poids ou dureeMinutes (l’un des deux)`                                       |                                               |
| `postes[1].nom : « Analyse » est déjà le nom de postes[0]`                                        | nom en double                                 |
| `postes[0].poids : un nombre > 0` / `postes[0].dureeMinutes : un nombre de minutes > 0`           |                                               |
| `postes[0].id : « a » est déjà l’id de postes[…]`                                                 |                                               |

Avertissement (le fichier est accepté) : `postes[3].dureeMinutes : 100 min n’est pas un multiple de l’unité (30 min), arrondi à 90 min.`

## Exemple 1 : un blocus, des poids seulement

Deux semaines, 8 h par jour (16 unités de 30 min), cinq cours de difficulté différente. Fichier : `exemples/blocus-poids.json`.

```json
{
  "format": "toolbox-repartition",
  "version": 1,
  "nom": "Blocus janvier 2027",
  "debut": "2027-01-04",
  "fin": "2027-01-17",
  "uniteMinutes": 30,
  "minutesParJour": 480,
  "rattrapage": "recalcul",
  "postes": [
    { "nom": "Algorithmique", "poids": 3, "note": "Le plus long : examen écrit" },
    { "nom": "Analyse", "poids": 2.5 },
    { "nom": "Physique", "poids": 2 },
    { "nom": "Anglais", "poids": 1 },
    { "nom": "Économie", "poids": 1.5 }
  ]
}
```

- 14 jours × 16 unités = 224 unités, toutes réparties (somme des poids : 10).
- Budgets : Algorithmique 67, Analyse 56, Physique 45, Anglais 22, Économie 34.
- `jours` et `plafondMinutesParJour` absents : chaque jour vaut 480 min, pas de plafond.
- Pas d'`id` : ToolBox les crée.

## Exemple 2 : une semaine mixte (poids, durées, jours corrigés, plafond)

Fichier : `exemples/semaine-mixte.json`.

```json
{
  "format": "toolbox-repartition",
  "version": 1,
  "nom": "Semaine du 11 janvier",
  "debut": "2027-01-11",
  "fin": "2027-01-17",
  "uniteMinutes": 30,
  "minutesParJour": 240,
  "jours": [
    { "date": "2027-01-13", "minutes": 120 },
    { "date": "2027-01-16", "minutes": 300 },
    { "date": "2027-01-17", "minutes": 0 }
  ],
  "plafondMinutesParJour": 300,
  "rattrapage": "expansion",
  "postes": [
    { "id": "mix", "nom": "Finir le mix", "poids": 3 },
    { "id": "site", "nom": "Site web", "poids": 1 },
    { "id": "sport", "nom": "Sport", "dureeMinutes": 210 },
    { "id": "admin", "nom": "Administration", "dureeMinutes": 60, "note": "Factures et mails" }
  ]
}
```

- 4 h par jour (8 unités), sauf le mercredi 13 (2 h), le samedi 16 (5 h) et le dimanche 17 (repos) : 46 unités.
- Sport 7 unités et Administration 2 unités sont retirées d'abord ; les 37 restantes vont 3 pour 1 : Finir le mix 28, Site web 9.
- En « expansion », un retard est ajouté aux jours suivants, jamais plus de 5 h (10 unités) par jour, jamais le dimanche (0 minute).

## Fichier enregistré par ToolBox (écrit par ToolBox)

> Cette partie n'est **pas** à produire pour un import : ToolBox l'écrit. Elle est documentée pour « Rouvrir un fichier » et pour lire un fichier sauvegardé.

ToolBox enregistre chaque répartition dans un fichier `<id>.json` du dossier de données du module (`<données de ToolBox>/modules/repartition/`). Ce fichier contient le format d'entrée ci-dessus, normalisé (durées arrondies à l'unité, chaque poste avec son `id`), plus deux champs :

| Champ   | Contenu                                        |
| ------- | ---------------------------------------------- |
| `id`    | identifiant de la répartition (nom du fichier) |
| `suivi` | le suivi, ci-dessous                           |

`suivi` :

| Champ             | Type           | Contenu                                                                                                                                                                                                                    |
| ----------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `coches`          | liste          | une entrée par unité cochée : `{ "id", "poste" (id du poste), "date" (le jour où elle compte), "le" (date ISO), "source" ("clic", "timer" ou "assistant"), "seance" (séance du Timer, facultatif) }`                       |
| `termines`        | liste          | postes marqués terminés : `{ "poste", "le" }`                                                                                                                                                                              |
| `jours`           | liste          | jours clos : `{ "date", "capacite" (unités), "propose" ({ id du poste: unités }) }` — ce qui avait été proposé, figé à minuit                                                                                              |
| `historique`      | liste          | `{ "type", "le", … }` : `recalcul` (date, mode, budgets `avant` / `apres`, `capaciteAvant` / `capaciteApres`), `timer` et `assistant` (coches automatiques, `annule` si annulées), `correction`, `termine`, `modification` |
| `cloture`         | date ou `null` | le dernier jour clos                                                                                                                                                                                                       |
| `reglages`        | objet          | `cocherTimer` (cocher à la fin d'un timer lancé depuis la répartition, `true` par défaut), `agenda` (montrer dans l'Agenda, `true` par défaut)                                                                             |
| `archivee`        | booléen        | archivée (n'apparaît plus dans l'Agenda)                                                                                                                                                                                   |
| `cree`, `modifie` | dates ISO      | création et dernière modification                                                                                                                                                                                          |

Depuis la v0.56.1, `suivi` contient aussi `ajouts` (unités ajoutées avec « +1 » / « −1 ») et `couleurs` (couleur de chaque poste), écrits par ToolBox : un fichier d'import ne doit pas les fournir.

« Rouvrir un fichier » accepte ce fichier complet et restaure exactement son état, dans une **nouvelle** répartition si une répartition porte déjà cet `id`.

## Évolution du format

Toute version future de ToolBox saura lire la version 1. Un fichier d'une version inconnue est refusé avec un message clair (`version : version 2 inconnue …`), sans rien créer.
