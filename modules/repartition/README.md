# Répartition (`repartition`)

Répartit un temps limité entre des **postes** (un cours, une tâche, du sport), puis suit ce que tu fais jour après jour et recalcule. Conçu pour le blocus, mais rien n'y est propre : la même mécanique sert pour une semaine ordinaire. **Ce n'est pas un horaire** : l'outil ne connaît que le temps de chaque jour ; tu choisis chaque jour ce que tu fais et tu coches des **unités**, comme une to-do. Section **Outils**, à côté du Timer et de la To-do. Expérimental. PC seulement. ADR 0079.

**Format d'import et fichier enregistré : [`docs/formats/repartition.md`](../../docs/formats/repartition.md)** (schéma `repartition.schema.json`, exemples dans `docs/formats/exemples/`). Vocabulaire, règles de calcul et messages d'erreur y sont décrits.

## Ce qu'il fait

- **Plusieurs répartitions**, indépendantes : créer, consulter une ancienne, dupliquer (définition seule ou avec le suivi), renommer, archiver, supprimer (confirmation ; récupérable), « Ouvrir le dossier ». Une répartition qui commence plus tard se calcule tout de suite (aperçu).
- **Créer** : à la main (formulaire + aperçu du calcul de départ), **importer un JSON** (fichier ou texte collé, par exemple produit par une IA à partir du format : bouton « Copier le format d'import »), ou **rouvrir un fichier** complet. Toujours une NOUVELLE répartition, jamais d'écrasement. Aperçu avant création, avec tous les problèmes listés.
- **La page** (v0.56.1, maquette `docs/maquettes/repartition-v0.56.1.html`) : en haut, **Aujourd'hui** (« 4 / 10 », une barre en segments de la couleur de chaque coche, « 3 h restantes aujourd'hui » / « Journée bouclée. ») et **Sur toute la répartition** (fait / total, jauge du rythme nécessaire, verte sous le trait du temps disponible par jour, orange au-delà). Puis une **carte par poste** (2 colonnes) : pastille de couleur (un clic : 8 teintes du thème), « +1 » (ajoute une unité de travail), « −1 » (seulement s'il y a des ajouts), annuler (décoche la dernière unité du jour), « ▶ » (Timer d'une unité ; clic droit : 2, 3 ou 4). Une case par unité du total : pleine = faite, avec un anneau = faite aujourd'hui, contour = à faire, pointillé = ajoutée. Un clic sur la grille (ou Entrée / Espace) coche l'unité suivante. Un poste terminé reste, grisé, en fin de grille. Pas de rythme par cours. En bas, repliables (état retenu par répartition) : alertes (ouvertes), budgets, jours à venir, historique, réglages.
- Un jour passé se corrige (champ « Jour ») : les jours à venir sont recalculés, le passé garde ce qui a été fait.
- **Rattrapage** au passage au jour suivant (démarrage, minuit, ouverture) : **recalcul** (le temps reste, les budgets changent) ou **expansion** (les budgets restent, le temps par jour s'allonge, plafond facultatif). Marquer un poste terminé libère son reste (« Reprendre » l'annule).
- **État et alertes** (bandeau, rien ne bloque) : il manque N unités ; ça ne rentre plus (plafond, avec « Passer en recalcul » et « Retirer quelque chose », rien d'appliqué seul) ; avance.
- **Historique** : chaque passage de jour (proposé / fait de la veille, budgets avant → après), chaque coche automatique (Timer, Assistant, avec « Annuler »), chaque correction et modification.
- **Export** : « Exporter la définition » (format d'entrée seul) et « Exporter le fichier complet » (Enregistrer sous).

## Liens (tous facultatifs)

| Module    | Lien                                                                                                                                                                                                                                                                                                                               |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Timer     | « ▶ » par poste (1 unité ; clic droit : 2 à 4), sujet `repartition:<id>:<poste>`. À la fin (`timer:session.ended`), `floor(minutes de travail / unité)` unités cochées au jour de la séance, notifiées, annulables. Réglage par répartition, **allumé par défaut**. Sans Timer : bouton caché                                      |
| Agenda    | Source « Optimisation », lecture seule. Jours passés (aujourd'hui compris) : un événement « sur la journée » par poste coché, « Algorithmique : 3 unités (1 h 30) ». Jours à venir : un seul, « Répartition : 10 unités (5 h) » (capacité du jour). Réglage « Montrer dans l'Agenda », allumé ; rien pour une répartition archivée |
| Assistant | `today` (« qu'est-ce que je dois faire aujourd'hui »), `status` (« où j'en suis ») en lecture ; `check-unit` / `uncheck-unit` (« coche une unité d'algorithmique ») derrière le droit `repartition.check-units`, **désactivé par défaut**, avec Annuler                                                                            |

## Données

| Quoi       | Où                                                                                                                                                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fichiers   | `<userData>/modules/repartition/<id>.json` (un par répartition : définition + `suivi`), écrits par fichier temporaire puis renommage. Supprimées : `supprimees/<id>.json` (jamais effacées). Inclus dans la sauvegarde               |
| Base       | Aucune table, aucune migration                                                                                                                                                                                                       |
| Réglages   | Par répartition, dans son fichier : rattrapage, « Cocher à la fin d'un timer », « Montrer dans l'Agenda », archivée, couleurs (`suivi.couleurs`), unités ajoutées (`suivi.ajouts`). Sections repliées : `localStorage` du navigateur |
| Événements | Écoute `timer:session.ended`                                                                                                                                                                                                         |

## Code

- `shared/engine.ts` : calcul pur (départ, proposition, recalcul, expansion, plafond, alertes, passage de jour), testé à part (`tests/engine.test.ts`).
- `shared/format.ts` : lecture et validation du format (`tests/format.test.ts`, avec le schéma).
- `backend/store.ts` : fichiers (écriture sûre, supprimées) ; `backend/index.ts` : routes, Timer, Agenda, Assistant (`tests/module.test.ts`).
- `frontend/format.md` : copie de `docs/formats/repartition.md` embarquée pour « Copier le format d'import » (un test vérifie qu'elle est identique : recopier après chaque changement de la doc).
