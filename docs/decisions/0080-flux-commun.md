# 0080 — Un seul flux en direct par fenêtre

- Date : 2026-12-30 (v0.56.2)
- Statut : accepté

## Contexte

Un navigateur garde au plus **6 connexions** ouvertes vers un même serveur (HTTP/1.1, partagées par toutes les fenêtres d'Electron). Chaque flux en direct (SSE) en occupe une tant que la page est ouverte. La fenêtre principale en tenait 4 en permanence (tâches, témoin de synchro, Timer, Assistant), 5 sur l'accueil et la page Timer ; la fenêtre flottante (panneau du Timer, barre écrite) en ajoutait. Une fois les 6 prises, chaque requête attendait : l'app paraissait lente, et une page ne montrait un changement qu'après l'avoir quittée (ce qui fermait un flux). Reproduit : avec les deux flux de la fenêtre flottante, un clic sur une case de la Répartition n'arrivait jamais au serveur.

## Décision

- **Une seule connexion par fenêtre** pour tous ses flux : `GET /api/core/streams?p=<chemin>&p=<chemin>` (ticket, comme tout flux). Le serveur exécute chaque route de flux demandée avec une requête et une réponse virtuelles, et renvoie ce qu'elle envoie sur la connexion commune, en `event: m`, `data: {"p": chemin, "e": événement, "d": données}`. Les battements (« : ping ») ne sont pas relayés : la connexion commune a le sien.
- Les routes de flux sont repérées **automatiquement** (crochet `onRoute` de Fastify, toute route `GET` déclarée `streamTicket: true`, module ou socle) : aucun module ne change, et chaque route reste joignable seule. Un chemin qui n'est pas une route de flux reçoit `_error` (« Flux inconnu ») : rien d'autre n'est ouvert par là.
- Côté interface, `openEventStream` du SDK (transport du PC) passe par ce flux commun : un nouvel abonné reconnecte la connexion (regroupé sur 20 ms) pour que chaque flux renvoie son état courant ; un abonné qui part ne reconnecte rien ; le dernier qui part la ferme. Reconnexion après erreur : 2 s, avec un nouveau ticket.
- Le téléphone (autre transport) n'est pas concerné.

## Conséquences

- 1 connexion par fenêtre au lieu de 4 à 6 : il en reste toujours au moins 4 pour les requêtes.
- À chaque nouvel abonné, tous les flux de la fenêtre renvoient leur état d'ouverture (Timer « session », synchro « witness », Assistant « state ») : ces messages décrivent un état, les recevoir deux fois ne change rien. Un événement ponctuel qui tomberait pendant la reconnexion (quelques millisecondes) serait perdu, comme lors d'une coupure auparavant.
- Pour revenir à l'ancien comportement : rétablir l'ancien `openEventStream` de `httpTransport` (une connexion par flux) ; la route commune peut rester.
