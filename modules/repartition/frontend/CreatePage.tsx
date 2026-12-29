// « Nouvelle répartition »: by hand (a form with an always-visible preview of
// the starting calculation), by import (a JSON file or a pasted text in the
// documented format, docs/formats/repartition.md) or « Rouvrir un fichier »
// (a full file written by ToolBox). Nothing is created before « Créer »,
// and a creation never replaces an existing répartition.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  Button,
  Card,
  CopyButton,
  ErrorMessage,
  errorMessage,
  Icon,
  Page,
  Tabs,
  useModule,
} from '@hub/sdk/frontend';
import { localToday, addDays } from '@hub/sdk/dates';
import { unitsLabel } from '../shared/engine';
import type { CatchUpMode, Definition } from '../shared/types';
import FORMAT_DOC from './format.md?raw';

/** What /preview answers. */
export interface Preview {
  ok: boolean;
  /** An answer to an older text: shown while the new one comes. */
  stale?: boolean;
  erreurs?: string[];
  avertissements?: string[];
  definition?: Definition;
  start?: { budgets: Record<string, number>; total: number; libre: number; erreur: string | null };
}

/** One row of the form's list of posts. */
interface PostRow {
  key: string;
  id?: string;
  nom: string;
  kind: 'poids' | 'duree';
  value: string;
  note?: string;
}

/** The form, as text fields (converted to the input format for the preview). */
export interface FormState {
  nom: string;
  debut: string;
  fin: string;
  uniteMinutes: string;
  minutesParJour: string;
  jours: { key: string; date: string; minutes: string }[];
  plafond: string;
  rattrapage: CatchUpMode;
  postes: PostRow[];
}

let keys = 0;
const key = () => `k${++keys}`;

export function emptyForm(): FormState {
  const start = localToday();
  return {
    nom: '',
    debut: start,
    fin: addDays(start, 13),
    uniteMinutes: '30',
    minutesParJour: '360',
    jours: [],
    plafond: '',
    rattrapage: 'recalcul',
    postes: [{ key: key(), nom: '', kind: 'poids', value: '1' }],
  };
}

export function formOf(def: Definition): FormState {
  return {
    nom: def.nom,
    debut: def.debut,
    fin: def.fin,
    uniteMinutes: String(def.uniteMinutes),
    minutesParJour: String(def.minutesParJour),
    jours: def.jours.map((j) => ({ key: key(), date: j.date, minutes: String(j.minutes) })),
    plafond: def.plafondMinutesParJour === null ? '' : String(def.plafondMinutesParJour),
    rattrapage: def.rattrapage,
    postes: def.postes.map((p) => ({
      key: key(),
      id: p.id,
      nom: p.nom,
      kind: p.poids !== undefined ? 'poids' : 'duree',
      value: String(p.poids ?? p.dureeMinutes ?? ''),
      ...(p.note ? { note: p.note } : {}),
    })),
  };
}

/** Numbers as numbers when they read as such; anything else is passed on for the server to refuse. */
const num = (text: string): unknown =>
  text.trim() !== '' && Number.isFinite(Number(text)) ? Number(text) : text;

/** The form in the input format (version 1). */
export function inputOf(form: FormState): Record<string, unknown> {
  return {
    format: 'toolbox-repartition',
    version: 1,
    nom: form.nom,
    debut: form.debut,
    fin: form.fin,
    uniteMinutes: num(form.uniteMinutes),
    minutesParJour: num(form.minutesParJour),
    jours: form.jours.map((j) => ({ date: j.date, minutes: num(j.minutes) })),
    plafondMinutesParJour: form.plafond.trim() === '' ? null : num(form.plafond),
    rattrapage: form.rattrapage,
    postes: form.postes.map((p) => ({
      ...(p.id ? { id: p.id } : {}),
      nom: p.nom,
      [p.kind === 'poids' ? 'poids' : 'dureeMinutes']: num(p.value),
      ...(p.note ? { note: p.note } : {}),
    })),
  };
}

/** The preview: every problem, or the budgets of the start, with the warnings. */
export function PreviewBox(props: { preview: Preview | null }) {
  const p = props.preview;
  if (!p) return null;
  if (!p.ok)
    return (
      <div className="rpt-preview rpt-preview--bad" role="alert">
        <strong>À corriger avant de créer :</strong>
        <ul>
          {p.erreurs?.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      </div>
    );
  const def = p.definition!;
  const start = p.start!;
  return (
    <div className="rpt-preview">
      {p.avertissements?.length ? (
        <ul className="rpt-warnings">
          {p.avertissements.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : null}
      {start.erreur ? (
        <ErrorMessage>{start.erreur}</ErrorMessage>
      ) : (
        <>
          <p className="small muted">
            {def.nom} : {start.total} unités de {def.uniteMinutes} min du {def.debut} au {def.fin}
            {start.libre > 0 ? `, dont ${unitsLabel(start.libre, def.uniteMinutes)} libres` : ''}.
          </p>
          <table className="rpt-table">
            <thead>
              <tr>
                <th>Poste</th>
                <th>Poids ou durée</th>
                <th>Budget</th>
              </tr>
            </thead>
            <tbody>
              {def.postes.map((post) => (
                <tr key={post.id}>
                  <td>{post.nom}</td>
                  <td>
                    {post.poids !== undefined
                      ? `poids ${post.poids}`
                      : `${post.dureeMinutes} min données`}
                  </td>
                  <td>{unitsLabel(start.budgets[post.id] ?? 0, def.uniteMinutes)}</td>
                </tr>
              ))}
              {start.libre > 0 && (
                <tr>
                  <td>libre</td>
                  <td />
                  <td>{unitsLabel(start.libre, def.uniteMinutes)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

/** The form itself (also used to change a répartition). */
export function DefinitionForm(props: { form: FormState; onChange: (form: FormState) => void }) {
  const { form, onChange } = props;
  const set = (patch: Partial<FormState>) => onChange({ ...form, ...patch });
  const setPost = (k: string, patch: Partial<PostRow>) =>
    set({ postes: form.postes.map((p) => (p.key === k ? { ...p, ...patch } : p)) });
  const move = (index: number, step: number) => {
    const next = [...form.postes];
    const [item] = next.splice(index, 1);
    next.splice(index + step, 0, item!);
    set({ postes: next });
  };
  return (
    <div className="rpt-form">
      <div className="rpt-grid">
        <label>
          Nom
          <input
            className="input"
            value={form.nom}
            onChange={(e) => set({ nom: e.target.value })}
            placeholder="Blocus janvier 2027"
          />
        </label>
        <label>
          Début
          <input
            className="input"
            type="date"
            value={form.debut}
            onChange={(e) => set({ debut: e.target.value })}
          />
        </label>
        <label>
          Fin (incluse)
          <input
            className="input"
            type="date"
            value={form.fin}
            onChange={(e) => set({ fin: e.target.value })}
          />
        </label>
        <label>
          Unité (min)
          <input
            className="input"
            type="number"
            min={5}
            max={240}
            value={form.uniteMinutes}
            onChange={(e) => set({ uniteMinutes: e.target.value })}
          />
        </label>
        <label>
          Temps par jour (min)
          <input
            className="input"
            type="number"
            min={0}
            value={form.minutesParJour}
            onChange={(e) => set({ minutesParJour: e.target.value })}
          />
        </label>
        <label>
          Plafond par jour (min, vide = aucun)
          <input
            className="input"
            type="number"
            min={1}
            value={form.plafond}
            onChange={(e) => set({ plafond: e.target.value })}
          />
        </label>
        <label>
          Rattrapage
          <select
            className="input"
            value={form.rattrapage}
            onChange={(e) => set({ rattrapage: e.target.value as CatchUpMode })}
          >
            <option value="recalcul">Recalcul (le temps reste, les budgets changent)</option>
            <option value="expansion">Expansion (les budgets restent, le temps s’allonge)</option>
          </select>
        </label>
      </div>

      <h3>Jours corrigés</h3>
      {form.jours.map((j) => (
        <div className="rpt-row" key={j.key}>
          <input
            className="input"
            type="date"
            value={j.date}
            min={form.debut}
            max={form.fin}
            onChange={(e) =>
              set({
                jours: form.jours.map((x) =>
                  x.key === j.key ? { ...x, date: e.target.value } : x,
                ),
              })
            }
          />
          <input
            className="input rpt-num"
            type="number"
            min={0}
            value={j.minutes}
            aria-label="Minutes ce jour-là"
            onChange={(e) =>
              set({
                jours: form.jours.map((x) =>
                  x.key === j.key ? { ...x, minutes: e.target.value } : x,
                ),
              })
            }
          />
          <span className="small muted">min</span>
          <button
            type="button"
            className="icon-button"
            aria-label="Retirer ce jour"
            onClick={() => set({ jours: form.jours.filter((x) => x.key !== j.key) })}
          >
            <Icon name="close" />
          </button>
        </div>
      ))}
      <Button
        small
        variant="secondary"
        onClick={() =>
          set({ jours: [...form.jours, { key: key(), date: form.debut, minutes: '0' }] })
        }
      >
        <Icon name="plus" /> Corriger un jour
      </Button>

      <h3>Postes</h3>
      {form.postes.map((p, i) => (
        <div className="rpt-row" key={p.key}>
          <input
            className="input rpt-grow"
            value={p.nom}
            placeholder="Nom du poste"
            aria-label="Nom du poste"
            onChange={(e) => setPost(p.key, { nom: e.target.value })}
          />
          <select
            className="input"
            value={p.kind}
            aria-label="Poids ou durée"
            onChange={(e) => setPost(p.key, { kind: e.target.value as PostRow['kind'] })}
          >
            <option value="poids">Poids</option>
            <option value="duree">Durée donnée (min)</option>
          </select>
          <input
            className="input rpt-num"
            type="number"
            min={0}
            step="any"
            value={p.value}
            aria-label={p.kind === 'poids' ? 'Poids' : 'Minutes'}
            onChange={(e) => setPost(p.key, { value: e.target.value })}
          />
          <button
            type="button"
            className="icon-button"
            aria-label="Monter"
            disabled={i === 0}
            onClick={() => move(i, -1)}
          >
            <Icon name="arrow-up" />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Descendre"
            disabled={i === form.postes.length - 1}
            onClick={() => move(i, 1)}
          >
            <Icon name="arrow-down" />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Retirer ce poste"
            onClick={() => set({ postes: form.postes.filter((x) => x.key !== p.key) })}
          >
            <Icon name="close" />
          </button>
        </div>
      ))}
      <Button
        small
        variant="secondary"
        onClick={() =>
          set({ postes: [...form.postes, { key: key(), nom: '', kind: 'poids', value: '1' }] })
        }
      >
        <Icon name="plus" /> Ajouter un poste
      </Button>
    </div>
  );
}

/** Asks /preview for what `body` would create, a moment after the last change. */
export function usePreview(body: object | null) {
  const module = useModule();
  // The answer is kept with the text it answers: an older one is never shown.
  const [preview, setPreview] = useState<{ text: string; value: Preview } | null>(null);
  const text = body ? JSON.stringify(body) : null;
  useEffect(() => {
    if (!text) return;
    const timer = setTimeout(() => {
      void module.api
        .post<Preview>('/preview', JSON.parse(text))
        .then((value) => setPreview({ text, value }))
        .catch((e) => setPreview({ text, value: { ok: false, erreurs: [errorMessage(e)] } }));
    }, 250);
    return () => clearTimeout(timer);
  }, [text, module.api]);
  // While a newer one is asked, the last one stays shown, marked stale (« Créer » waits).
  if (!text || !preview) return null;
  return preview.text === text ? preview.value : { ...preview.value, stale: true };
}

/** « Copier le format d'import » and « Voir le format ». */
export function FormatLinks() {
  const [open, setOpen] = useState(false);
  return (
    <div className="rpt-format">
      <CopyButton text={FORMAT_DOC} label="Copier le format d’import" />
      <Button small variant="secondary" onClick={() => setOpen(!open)}>
        <Icon name="file" /> {open ? 'Cacher le format' : 'Voir le format'}
      </Button>
      {open && <pre className="rpt-doc">{FORMAT_DOC}</pre>}
    </div>
  );
}

type Way = 'main' | 'import' | 'rouvrir';

export function CreatePage() {
  const module = useModule();
  const navigate = useNavigate();
  const [way, setWay] = useState<Way>('main');
  const [form, setForm] = useState(emptyForm);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const body =
    way === 'main'
      ? { definition: inputOf(form) }
      : text.trim()
        ? { text, reopen: way === 'rouvrir' }
        : null;
  const preview = usePreview(body);

  const readFile = (file: File | undefined) => {
    if (file) void file.text().then(setText);
  };
  const create = async () => {
    setError(null);
    try {
      const created = await module.api.post<{ id: string }>('/create', body);
      navigate(module.path(`r/${created.id}`));
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <Page
      title="Nouvelle répartition"
      subtitle="Rien n’est créé avant « Créer » : l’aperçu montre le calcul de départ."
    >
      <Tabs
        label="Façon de créer"
        value={way}
        onChange={(w) => {
          setWay(w);
          setText('');
        }}
        tabs={[
          { id: 'main', label: 'À la main' },
          { id: 'import', label: 'Importer un JSON' },
          { id: 'rouvrir', label: 'Rouvrir un fichier' },
        ]}
      />
      <div className="rpt-two">
        <Card
          title={
            way === 'main'
              ? 'Définition'
              : way === 'import'
                ? 'Fichier ou texte au format d’import'
                : 'Fichier complet écrit par ToolBox'
          }
        >
          {way === 'main' ? (
            <DefinitionForm form={form} onChange={setForm} />
          ) : (
            <div className="rpt-form">
              <FormatLinks />
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => readFile(e.target.files?.[0])}
                aria-label="Choisir un fichier JSON"
              />
              <textarea
                className="input rpt-paste"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={
                  way === 'import'
                    ? 'Colle ici le JSON (par exemple produit par une IA à partir du format)…'
                    : 'Ou colle ici le contenu du fichier…'
                }
                spellCheck={false}
              />
              {way === 'rouvrir' && (
                <p className="small muted">
                  Le suivi (coches, postes terminés, historique) est repris tel quel, dans une
                  nouvelle répartition : aucune répartition existante n’est remplacée.
                </p>
              )}
            </div>
          )}
        </Card>
        <Card title="Aperçu">
          {body ? (
            <PreviewBox preview={preview} />
          ) : (
            <p className="muted">Choisis un fichier ou colle un texte.</p>
          )}
          {error && <ErrorMessage>{error}</ErrorMessage>}
          <div className="rpt-actions">
            <Button
              disabled={!preview?.ok || preview.stale || Boolean(preview.start?.erreur)}
              onClick={() => void create()}
            >
              Créer
            </Button>
            <Button variant="secondary" onClick={() => navigate(module.path())}>
              Annuler
            </Button>
          </div>
        </Card>
      </div>
    </Page>
  );
}
