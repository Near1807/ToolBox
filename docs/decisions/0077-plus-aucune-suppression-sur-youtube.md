# ADR 0077 — ToolBox ne supprime plus rien sur YouTube

- Statut : accepté (v0.55.1)
- Remplace : le choix « Supprimer aussi sur YouTube » du Planning des sorties (point 10 du README du module)
- Contexte : le 2026-12-19, Thomas a perdu un pack entier de vidéos **déjà publiées** (vues, commentaires, liens) en voulant retirer les vidéos à venir d'un morceau.

## Contexte

« Retirer » un morceau proposait « Supprimer aussi sur YouTube », qui supprimait (`videos.delete`) toutes les vidéos « en ligne ». « En ligne » comptait ensemble les vidéos programmées, à programmer **et publiées**, et la confirmation ne disait pas combien étaient déjà publiques. Une suppression sur YouTube est irréversible. C'est un défaut de conception, pas une erreur de Thomas.

## Décisions

1. **Aucune suppression sur YouTube, nulle part.** `deleteVideo` est retiré du client YouTube et son coût du quota. Un test vérifie qu'aucun fichier de module ne contient d'appel `DELETE` vers YouTube et qu'aucune route n'en envoie (espion sur les requêtes).
2. **« Retirer »** (un élément ou un morceau) retire seulement du planning. La vidéo reste telle quelle sur YouTube ; le journal le dit.
3. **« Annuler la sortie »** (nouveau, sur clic, confirmation qui liste les titres) : pour une vidéo programmée, pas encore sortie. Elle reste en **privé** sur YouTube, sans date (`videos.update` : `privacyStatus: private`, sans `publishAt`). C'est réversible ; Thomas la supprime lui-même dans YouTube Studio s'il le veut.
4. **Une vidéo déjà publiée n'est jamais touchée** par ToolBox (ni supprimée, ni passée en privé) : « Déjà publiée : à gérer dans YouTube Studio. » L'état est relu sur YouTube avant chaque « Annuler la sortie ».
5. Les écrans et confirmations séparent **« Déjà publiées (N) »**, **« Programmées, pas encore sorties (N) »** et « En privé sans date (N) », avec les titres.
6. **Récupération** : page « Vidéos supprimées de YouTube » du Planning. Les vidéos supprimées par une ancienne version sont retrouvées dans les journaux (gardés 90 jours au lieu de 14) et les sauvegardes automatiques de la base, lues sur une copie (`ctx.db.readBackups`), jamais ouvertes. « Renvoyer » fait un nouvel envoi en **privé**, avec le titre et la description d'origine, sur clic. Les sauvegardes présentes à l'installation de la v0.55.1 sont gardées hors rotation (`backups/garder.txt`).

## Conséquences

- Pour supprimer une vidéo de YouTube, Thomas passe par YouTube Studio. ToolBox n'en a plus le moyen.
- Une vidéo renvoyée est une nouvelle vidéo : nouveau lien, vues et commentaires de l'ancienne perdus.
- Toute future capacité de suppression en ligne (YouTube, Instagram ou autre) demande un nouvel ADR et une décision explicite de Thomas.
