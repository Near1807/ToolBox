# ADR 0073 — Fichiers : agir sur les vrais fichiers (renommer, déplacer, créer, Corbeille, Annuler)

- Statut : accepté (v0.53.0, Expérimental)
- Suit : ADR 0070 (§4 identité, §5 OneDrive, §6 porte unique), ADR 0072 (ancres des étiquettes)

## Contexte

Jusqu'à v0.52.4, Fichiers ne faisait que lire. Thomas veut renommer, déplacer, créer et mettre à la Corbeille depuis ToolBox, sans jamais perdre un fichier, sans télécharger un fichier OneDrive « en ligne uniquement », et en pouvant toujours revenir en arrière.

## Décisions

### 1. Un interrupteur, éteint par défaut

- Réglages › Fichiers › « Autoriser les actions sur les fichiers » (réglage `fichiers.actions`, `false` par défaut, caché de la page générique). L'allumer passe par une fenêtre qui dit ce que ToolBox pourra faire (Corbeille et « Annuler »).
- Éteint : **aucune action à l'écran** (menus, F2, glisser-déposer, « Nouveau », poignée de l'aperçu, lien « Historique ») et **toutes les routes d'action répondent 403** (`describe`, `rename`, `move`, `create`, `trash`, `history`, `undo`, `open-bin`). Tests : `actions.test.ts`, `actions-screen.test.ts`.

### 2. Chaque action part d'un clic

- Renommer (F2, clic droit, second clic lent sur le nom), Déplacer (glisser sur un dossier de la liste, de l'arbre, sur un arc de la carte, ou « Déplacer vers… » ; plusieurs éléments avec Ctrl / Maj), Nouveau dossier / fichier, Mettre à la Corbeille.
- Déplacer et Corbeille demandent toujours une confirmation qui nomme les éléments, leur nombre, le dossier d'arrivée ou le nombre de fichiers d'un dossier (`POST /actions/describe`). Renommer change l'extension seulement après une confirmation qui le dit.
- Aucune tâche de fond, aucun minuteur, aucune réaction à un événement ne fait d'action.

### 3. Où une action est permise (`FileActions.forbidden` et suivants)

- Seulement **à l'intérieur d'un dossier scanné**, désigné par l'identifiant de sa ligne d'index (jamais un chemin envoyé par l'écran) ; chemin recalculé depuis la base, vérifié sous la racine, aucun lien ou jonction sur le chemin (`realpath` comparé).
- Refusé : la racine elle-même ; un lien ou une jonction ; un dossier masqué (« Ne pas afficher ni scanner ») ou recréable / caché (`node_modules`, `.git`…, tout ce qui est « non parcouru ») et ce qu'il contient ; tout ce qui est sous un segment `.git` ; un fichier système (attribut SYSTEM) ; un disque amovible ; un dossier dans lui-même.
- Noms : `nameRefusal` (`shared/names.ts`) refuse vide, `.` / `..`, caractères interdits, caractères de contrôle, espace ou point final, espace initial, noms réservés (CON, NUL.txt…), plus de 255 caractères.
- L'élément doit être celui de l'index : même identité Windows (`file_id` + `volume`), sinon « a changé depuis le scan ».

### 4. Jamais d'écrasement, jamais de suppression définitive

- Avant chaque `rename` du système, le nom d'arrivée est vérifié libre (sans tenir compte de la casse ; la même identité est permise : changer la casse). Pris : rien n'est fait, ToolBox propose « nom (2) » (renommer : la proposition à prendre ; déplacer : « Déplacer avec un numéro »). Création : toujours un nom libre (`copyFile` en `COPYFILE_EXCL`, `writeFile` en `wx`).
- **Limite connue** : entre la vérification et le `rename`, un autre programme pourrait créer le même nom (quelques millisecondes). `rename` de Node remplacerait alors ce fichier. Accepté : fenêtre minuscule, sur un clic de Thomas, journalisé ; à reprendre avec la copie résiliente (v0.53.1).
- Corbeille : **uniquement celle de Windows**, par `ctx.files.trashUnderMediaRoot` (socle, Electron `shell.trashItem`, chemin strictement sous une racine autorisée du module). Sans Corbeille du système (hôte sans `recycleBin`), refus : rien n'est supprimé. Si Windows refuse (fichier ouvert, élément trop gros pour la Corbeille), `trashItem` échoue sans supprimer : ToolBox arrête et explique.

### 5. Même volume seulement ; OneDrive

- Déplacer vers un autre volume est refusé (la copie résiliente arrive en v0.53.1 / v0.54.0). Volume = `lstat(dossier).dev`.
- Un fichier « en ligne uniquement » n'est jamais `lstat` ni ouvert : son état vient de l'énumération du dossier (`liveEntry`). Renommer / déplacer dans le même dossier OneDrive = métadonnées seulement. **Sortir** de OneDrive un fichier « en ligne uniquement » (ou un dossier qui en contient) est refusé : il faudrait le télécharger.
- Aucune lecture de contenu : `actions.ts` et `acting.ts` sont dans la liste « ne lit aucun contenu » du test de la porte unique.

### 6. Fichier verrouillé, échec propre

- Un `rename` refusé par Windows (EBUSY / EPERM / EACCES) donne « ouvert dans un autre programme : ferme-le puis réessaie ». Plusieurs éléments : tout ou rien, ceux déjà déplacés sont remis à leur place. Un échec ne change rien dans la base (le journal note l'échec, état `failed`).

### 7. Journal et « Annuler »

- Migration 5 : `fichiers__actions` (UUID, `SYNC_COLUMNS`, `group_id` = un clic, `kind`, `entry_id`, `is_dir`, `name`, `from_root` / `from_rel`, `to_root` / `to_rel`, `file_id`, `volume`, `size`, `mtime_ms`, `gone_at`, `state` `done` / `undone` / `failed`, `reason`, `undone_at`). Jamais effacé.
- « Annuler » : la barre en bas juste après, et la page « Historique des actions ». Un groupe s'annule en bloc.
- Renommer / déplacer : annulé seulement si chaque élément est toujours le même (identité, sinon taille + date) et si son ancien chemin est libre ; sinon refus avec la raison, rien n'est touché.
- Création : « Annuler » met l'élément créé à la Corbeille (jamais supprimé).
- Corbeille : Windows le remet à sa place par le verbe « Restaurer » du Shell sur cet élément (`recycle.ts`, PowerShell, trouvé par son chemin d'origine dans l'enregistrement `$I` de la Corbeille, le plus récent depuis l'action). Si Windows ne le fait pas : « Annuler » le dit et propose « Ouvrir la Corbeille » (`explorer.exe shell:RecycleBinFolder`). Ce que la CI Windows a vu est noté dans le rapport de la version.

### 8. Index et étiquettes

- Après succès, dans **la même transaction** que le journal : la même ligne de `fichiers__entries` (même id) et ses descendants prennent le nouveau chemin (`rel`, `parent_rel`, `name`, `name_key`, `ext`, `in_project`), les ancres des étiquettes aussi. Les étiquettes suivent sans le rattachement de v0.52.4 ; rien en attente, rien au journal des rattachements.
- Une ligne supprimée (logiquement) qui occupait déjà le chemin d'arrivée est « garée » (`rel = char(0) || id`), jamais effacée.
- Corbeille : lignes marquées supprimées (`deleted_at`, `gone_at`), ancres à l'état `trashed` (non cherchées par `follow`) ; « Annuler » les fait revivre (mêmes ids).
- L'écho de `fs.watch` ne crée aucun doublon : l'index est déjà à jour quand le suivi relit le dossier. Les actions passent par `scan.exclusive` (pas en même temps qu'une mise à jour de l'index) et sont refusées pendant un scan.

### 9. Création de fichiers Office

- `.docx`, `.xlsx`, `.pptx` : copie d'un document vide **valide** livré avec ToolBox (`modules/fichiers/assets/modeles/`), jamais 0 octet ; test : `officeText` les ouvre.

### 10. Projet Git

- Dans un projet Git, l'action ajoute la note « le changement apparaîtra dans git status ». Aucune commande Git.

## Conséquences

- Première version qui écrit dans les dossiers de Thomas. Tout reste à un clic, visible, annulable, et désactivé par défaut.
- Le socle gagne `ctx.files.trashUnderMediaRoot` (facultatif dans le contrat) et `HostAdapter.recycleBin`.
