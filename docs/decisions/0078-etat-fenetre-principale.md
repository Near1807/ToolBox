# 0078 — État de la fenêtre principale dans le HostAdapter ; barre écrite seulement fenêtre ouverte

- Date : 2026-12-20 (v0.55.2)
- Statut : accepté

## Contexte

ToolBox caché dans la zone de notification, la touche de la barre écrite (² chez Thomas) ouvrait la barre par-dessus une autre application. Windows refuse souvent le clavier à la fenêtre flottante dans ce cas : la barre restait figée. Thomas a aussi besoin de ² dans ses autres applications.

## Décision

- Le `HostAdapter` gagne deux membres facultatifs : `mainWindowOpen(): boolean` (ouverte = visible **ou** réduite dans la barre des tâches) et `onMainWindowChange(listener)` (afficher, cacher, réduire, restaurer). Les modules les lisent par `ctx.ui.windowOpen()` / `ctx.ui.onWindowChange()`.
- Sans ces membres (tests, téléphone), la fenêtre est **toujours ouverte** et aucun changement n'est signalé : rien ne change pour un hôte qui ne les fournit pas.
- L'Assistant n'écoute la touche de la barre que fenêtre ouverte (réglage `barOnlyWhenOpen`, coché par défaut). Le micro n'est pas concerné.
- Règle de la fenêtre flottante : un panneau d'erreur ou d'attente a toujours une durée de vie, une croix et Échap ; `openRoute` ouvre ToolBox sur la page du panneau.

## Conséquences

- Fenêtre cachée, la touche n'est pas écoutée du tout ; si aucune autre touche ne l'est, le crochet clavier s'arrête. `uiohook-napi` n'avale de toute façon jamais les touches.
- Pour revenir à l'ancien comportement : décocher le réglage sur la page Assistant.
