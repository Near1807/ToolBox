// « Importer / exporter »: JSON, a preview before anything is written.
import { useState } from 'react';
import { Button, Card, useApi, useModule, onPhone } from '@hub/sdk/frontend';
import type { Preview } from '../shared/exchange';
import type { Run } from './common';

/** Import (preview first, then only what is confirmed) and export, in the documented JSON format. */
export function Exchange(props: { run: Run }) {
  const module = useModule();
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [overwrite, setOverwrite] = useState<Set<string>>(new Set());
  const [replace, setReplace] = useState<Set<string>>(new Set());
  const [overwritePreps, setOverwritePreps] = useState<Set<string>>(new Set());
  const [create, setCreate] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const example = useApi<unknown>(showHelp ? module.url('/example-json') : null);
  const toggle = (set: Set<string>, setter: (s: Set<string>) => void, name: string) => {
    const next = new Set(set);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    setter(next);
  };
  const look = (value: string) =>
    void props.run(async () => {
      setNotice(null);
      const p = await module.api.post<Preview>('/import/preview', { text: value });
      setPreview(p);
      setOverwrite(new Set());
      setReplace(new Set());
      setOverwritePreps(new Set());
      // Creating a missing ingredient adds, it overwrites nothing: offered ticked.
      setCreate(new Set(p.toCreate.map((c) => c.name)));
    });
  const count = (status: string) =>
    preview?.ingredients.filter((i) => i.status === status).length ?? 0;
  const recipes = (status: string) =>
    preview?.recipes.filter((r) => r.status === status).length ?? 0;
  const preps = (status: string) =>
    preview?.preparations.filter((r) => r.status === status).length ?? 0;
  const skipped = [...(preview?.preparations ?? []), ...(preview?.recipes ?? [])].filter((r) =>
    r.unknown.some((u) => !create.has(u)),
  );
  return (
    <>
      {onPhone() ? (
        <Card title="Importer">
          <p>
            L’import d’un fichier JSON se fait sur le PC (il y fait d’abord une sauvegarde de la
            base). Sur le téléphone, tu peux exporter.
          </p>
        </Card>
      ) : (
        <>
          <Card title="Importer des ingrédients et des recettes (JSON)">
            <p className="small muted">
              Rien n’est écrit avant « Importer » : d’abord un aperçu. Les éléments déjà là ne sont
              changés que si tu les coches. Une sauvegarde de la base est faite juste avant.
            </p>
            <div className="cs-row">
              <label className="button button--secondary button--small">
                Choisir un fichier…
                <input
                  type="file"
                  accept=".json,application/json"
                  className="cs-file"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setFileName(file.name);
                    void file.text().then((t) => {
                      setText(t);
                      look(t);
                    });
                    e.target.value = '';
                  }}
                />
              </label>
              {fileName && <span className="small muted">{fileName}</span>}
              <Button small variant="secondary" onClick={() => setShowHelp(!showHelp)}>
                {showHelp ? 'Masquer le format' : 'Format du fichier (aide)'}
              </Button>
              <Button
                small
                variant="secondary"
                onClick={() =>
                  void props.run(async () => {
                    const r = await module.api.post<{ path?: string }>('/example-json');
                    setNotice(r.path ? `Exemple enregistré : ${r.path}` : 'Enregistrement annulé.');
                  })
                }
              >
                Télécharger l’exemple…
              </Button>
            </div>
            <textarea
              className="input"
              rows={4}
              value={text}
              placeholder="…ou colle ici le contenu JSON"
              aria-label="Contenu JSON"
              onChange={(e) => {
                setText(e.target.value);
                setPreview(null);
              }}
            />
            <div className="ui-actions">
              <Button small variant="secondary" disabled={!text.trim()} onClick={() => look(text)}>
                Voir l’aperçu
              </Button>
            </div>
            {notice && <p className="small">{notice}</p>}
            {preview && (
              <div className="cs-preview">
                <p className="small">
                  <strong>Aperçu</strong> · ingrédients : {count('new')} à ajouter, {count('same')}{' '}
                  déjà là (identiques), {count('differs')} à fusionner · recettes : {recipes('new')}{' '}
                  à ajouter, {recipes('same')} identiques, {recipes('differs')} différentes ·{' '}
                  {preview.preparations.length > 0 &&
                    `préparations : ${preps('new')} à ajouter, ${preps('same')} identiques, ${preps('differs')} à fusionner · `}
                  {preview.errors.length} erreur{preview.errors.length > 1 ? 's' : ''}
                </p>
                {preview.errors.length > 0 && (
                  <ul className="cs-errors small">
                    {preview.errors.map((e, i) => (
                      <li key={i}>
                        {e.line !== null ? `Ligne ${e.line} — ` : ''}
                        {e.where} : {e.message} <span className="muted">(ignoré)</span>
                      </li>
                    ))}
                  </ul>
                )}
                {preview.warnings.length > 0 && (
                  <ul className="cs-warnings small">
                    {preview.warnings.map((e, k) => (
                      <li key={k}>
                        {e.line !== null ? `Ligne ${e.line} — ` : ''}
                        {e.where} : {e.message}
                      </li>
                    ))}
                  </ul>
                )}
                {count('differs') > 0 && (
                  <fieldset className="cs-choices">
                    <legend className="small">
                      Ingrédients déjà là avec d’autres valeurs : cocher pour remplacer par celles
                      du fichier (sinon gardés tels quels)
                    </legend>
                    {preview.ingredients
                      .filter((i) => i.status === 'differs')
                      .map((i) => (
                        <label key={i.name} className="small">
                          <input
                            type="checkbox"
                            checked={overwrite.has(i.name)}
                            onChange={() => toggle(overwrite, setOverwrite, i.name)}
                          />{' '}
                          <strong>{i.name}</strong>{' '}
                          <span className="muted">({i.changes.join(' ; ')})</span>
                        </label>
                      ))}
                  </fieldset>
                )}
                {preps('differs') > 0 && (
                  <fieldset className="cs-choices">
                    <legend className="small">
                      Préparations déjà là, différentes : cocher pour remplacer par celles du
                      fichier
                    </legend>
                    {preview.preparations
                      .filter((r) => r.status === 'differs')
                      .map((r) => (
                        <label key={r.name} className="small">
                          <input
                            type="checkbox"
                            checked={overwritePreps.has(r.name)}
                            onChange={() => toggle(overwritePreps, setOverwritePreps, r.name)}
                          />{' '}
                          <strong>{r.name}</strong>{' '}
                          <span className="muted">({r.changes.join(' ; ')})</span>
                          {r.usedBy.length > 0 && (
                            <span className="cs-batch-warning">
                              {' '}
                              — utilisée par {r.usedBy.join(', ')} : leurs apports et listes de
                              courses vont changer
                            </span>
                          )}
                        </label>
                      ))}
                  </fieldset>
                )}
                {recipes('differs') > 0 && (
                  <fieldset className="cs-choices">
                    <legend className="small">
                      Recettes déjà là, différentes : cocher pour remplacer
                    </legend>
                    {preview.recipes
                      .filter((r) => r.status === 'differs')
                      .map((r) => (
                        <label key={r.name} className="small">
                          <input
                            type="checkbox"
                            checked={replace.has(r.name)}
                            onChange={() => toggle(replace, setReplace, r.name)}
                          />{' '}
                          <strong>{r.name}</strong>{' '}
                          <span className="muted">({r.changes.join(' ; ')})</span>
                        </label>
                      ))}
                  </fieldset>
                )}
                {preview.toCreate.length > 0 && (
                  <fieldset className="cs-choices">
                    <legend className="small">
                      Ingrédients des recettes absents du catalogue : à créer ? (décoché = la
                      recette qui l’utilise n’est pas importée)
                    </legend>
                    {preview.toCreate.map((c) => (
                      <label key={c.name} className="small">
                        <input
                          type="checkbox"
                          checked={create.has(c.name)}
                          onChange={() => toggle(create, setCreate, c.name)}
                        />{' '}
                        {c.name} <span className="muted">({c.unit})</span>
                      </label>
                    ))}
                  </fieldset>
                )}
                {skipped.length > 0 && (
                  <p className="small muted">
                    Non importées : {skipped.map((r) => r.name).join(', ')}.
                  </p>
                )}
                <div className="ui-actions">
                  <Button
                    disabled={
                      count('new') +
                        count('differs') +
                        recipes('new') +
                        recipes('differs') +
                        preps('new') +
                        preps('differs') ===
                      0
                    }
                    onClick={() => {
                      const changes = overwrite.size + replace.size + overwritePreps.size;
                      const affected = [
                        ...new Set(
                          preview.preparations
                            .filter((r) => overwritePreps.has(r.name))
                            .flatMap((r) => r.usedBy),
                        ),
                      ];
                      if (
                        changes > 0 &&
                        !window.confirm(
                          `Remplacer ${changes} élément${changes > 1 ? 's' : ''} déjà là par les valeurs du fichier ?${affected.length ? `\n\nPréparations utilisées : les apports et listes de courses de ${affected.join(', ')} vont changer.` : ''}\n\nUne sauvegarde de la base est faite avant.`,
                        )
                      )
                        return;
                      void props.run(async () => {
                        const r = await module.api.post<{
                          ingredientsAdded: number;
                          ingredientsUpdated: number;
                          ingredientsCreated: number;
                          recipesAdded: number;
                          recipesReplaced: number;
                          recipesSkipped: string[];
                          prepsAdded: number;
                          prepsReplaced: number;
                          prepsSkipped: string[];
                          backup: string;
                          imagesAdded: number;
                          imageWarnings: string[];
                        }>('/import/apply', {
                          text,
                          overwrite: [...overwrite],
                          replaceRecipes: [...replace],
                          overwritePreps: [...overwritePreps],
                          create: [...create],
                        });
                        setPreview(null);
                        setNotice(
                          `Importé : ${r.ingredientsAdded + r.ingredientsCreated} ingrédient(s) ajouté(s), ${r.ingredientsUpdated} remplacé(s), ${r.recipesAdded} recette(s) ajoutée(s), ${r.recipesReplaced} remplacée(s), ${r.prepsAdded} préparation(s) ajoutée(s), ${r.prepsReplaced} remplacée(s)${r.prepsSkipped.length ? `, préparations non importées : ${r.prepsSkipped.join(', ')}` : ''}${r.recipesSkipped.length ? `, non importées : ${r.recipesSkipped.join(', ')}` : ''}. ${r.imagesAdded ? ` ${r.imagesAdded} image(s).` : ''}${r.imageWarnings.length ? ` Images ignorées : ${r.imageWarnings.join(' ; ')}.` : ''} Sauvegarde avant import : ${r.backup}.`,
                        );
                      });
                    }}
                  >
                    Importer
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </>
      )}
      <Card title="Exporter">
        <p className="small muted">
          Tous les ingrédients (avec poids d’une pièce, nutrition, prix) et toutes les recettes,
          dans le même format : réimportable sans perte.
        </p>
        <Button
          variant="secondary"
          onClick={() =>
            void props.run(async () => {
              const r = await module.api.post<{ path?: string }>('/export-json');
              setNotice(r.path ? `Exporté : ${r.path}` : 'Export annulé.');
            })
          }
        >
          Exporter (JSON)…
        </Button>
      </Card>
      {showHelp && (
        <Card title="Format du fichier">
          <div className="cs-help small">
            <p>
              Un objet JSON avec les listes <code>ingredients</code>, <code>recipes</code> et,
              facultative, <code>preparations</code> (chacune peut manquer). Un élément en erreur
              est ignoré, les autres sont importés ; les noms se comparent sans accents ni
              majuscules.
            </p>
            <p>
              <strong>Ingrédient</strong> : <code>name</code> (obligatoire), <code>unit</code> (g,
              kg, ml, cl, l, pièce, boîte…, défaut g), <code>aisle</code> (rayon),{' '}
              <code>pieceWeightG</code> (poids moyen d’une pièce en g), <code>nutritionPer</code> («
              100g » ou « 100ml »), <code>nutrition</code> : <code>kcal</code>, <code>protein</code>
              , <code>carbs</code>, <code>sugars</code>, <code>fat</code>, <code>saturated</code>,{' '}
              <code>fiber</code>, <code>salt</code> (toutes facultatives, en g sauf kcal),{' '}
              <code>price</code> : <code>{'{ "amount": 3.2, "per": "kg" }'}</code> (per = kg, l ou
              pièce).
            </p>
            <p>
              <strong>Recette</strong> : <code>name</code>, <code>servings</code> (portions, entier
              de 1 à 50), <code>tags</code> (liste), <code>note</code>, <code>ingredients</code> :
              liste de <code>{'{ "name", "qty", "unit" }'}</code> (par nom ; un nom inconnu est
              proposé à la création), <code>image</code> (facultatif :{' '}
              <code>data:image/jpeg;base64,…</code>, aussi PNG ou WebP ; l’export complet y met
              l’image de chaque recette ; une image illisible est ignorée, la recette importée), et,
              facultatifs aussi, la conservation une fois cuisiné : <code>fridgeDays</code> (jours
              au frigo), <code>freezable</code> (<code>true</code> / <code>false</code>),{' '}
              <code>freezerDays</code> (jours au congélateur). Absents, rien ne change (un ancien
              fichier s’importe comme avant).
            </p>
            <p>
              <strong>Préparation</strong> (facultatif) : <code>name</code>,{' '}
              <code>ingredients</code> : la composition pour <strong>une portion</strong> (
              <code>{'{ "name", "qty", "unit" }'}</code>), <code>fridgeDays</code>,{' '}
              <code>freezable</code>, <code>freezerDays</code>, <code>note</code>. Dans une recette,
              une ligne <code>{'{ "prep": "Sauce bolognaise", "qty": 4 }'}</code> utilise 4 portions
              de la préparation pour toute la recette. Une préparation absente du fichier et de
              ToolBox est une erreur (la recette n’est pas importée). L’export n’écrit{' '}
              <code>preparations</code> que s’il y en a.
            </p>
            {example.data != null && (
              <pre className="cs-code">{JSON.stringify(example.data, null, 2)}</pre>
            )}
          </div>
        </Card>
      )}
    </>
  );
}
