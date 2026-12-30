// The import format (docs/formats/repartition.md): the examples pass the
// schema and the import; every rule refuses with its message; nothing is
// ever imported in part; the copy embedded in the app is the documentation.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import { startPlan } from '../shared/engine';
import { readRepartition, readText } from '../shared/format';

const DOCS = path.resolve(__dirname, '..', '..', '..', 'docs', 'formats');
const schema = JSON.parse(readFileSync(path.join(DOCS, 'repartition.schema.json'), 'utf8'));
const validate = new Ajv2020({ allErrors: true, strict: true, strictRequired: false }).compile(
  schema,
);
const examples = readdirSync(path.join(DOCS, 'exemples')).filter((f) => f.endsWith('.json'));

const base = () => ({
  format: 'toolbox-repartition',
  version: 1,
  nom: 'Test',
  debut: '2027-01-04',
  fin: '2027-01-17',
  minutesParJour: 480,
  postes: [{ nom: 'A', poids: 1 }] as Record<string, unknown>[],
});
const errorsOf = (data: unknown) => {
  const r = readRepartition(data);
  return r.ok ? [] : r.erreurs;
};

describe('the documented examples', () => {
  it('there are two, and both pass the schema and the import', () => {
    expect(examples).toEqual(['blocus-poids.json', 'semaine-mixte.json']);
    for (const name of examples) {
      const data = JSON.parse(readFileSync(path.join(DOCS, 'exemples', name), 'utf8'));
      expect(validate(data), `${name}: ${JSON.stringify(validate.errors)}`).toBe(true);
      const r = readRepartition(data);
      expect(r.ok, name).toBe(true);
    }
  });

  it('their numbers are the ones of the documentation', () => {
    const budgets = (name: string) => {
      const r = readText(readFileSync(path.join(DOCS, 'exemples', name), 'utf8'));
      if (!r.ok) throw new Error(r.erreurs.join());
      r.definition.postes.forEach((p, i) => (p.id ||= `p${i}`));
      const start = startPlan(r.definition);
      return {
        total: start.total,
        budgets: Object.fromEntries(r.definition.postes.map((p) => [p.nom, start.budgets[p.id]])),
      };
    };
    expect(budgets('blocus-poids.json')).toEqual({
      total: 224,
      budgets: { Algorithmique: 67, Analyse: 56, Physique: 45, Anglais: 22, Économie: 34 },
    });
    expect(budgets('semaine-mixte.json')).toEqual({
      total: 46,
      budgets: { 'Finir le mix': 28, 'Site web': 9, Sport: 7, Administration: 2 },
    });
  });

  it('the schema refuses what the import refuses (the main cases)', () => {
    const both = { ...base(), postes: [{ nom: 'A', poids: 1, dureeMinutes: 60 }] };
    const none = { ...base(), postes: [{ nom: 'A' }] };
    const unknown = { ...base(), couleur: 'bleu' };
    for (const data of [
      both,
      none,
      unknown,
      { ...base(), version: 2 },
      { ...base(), postes: [] },
    ]) {
      expect(validate(data)).toBe(false);
      expect(readRepartition(data).ok).toBe(false);
    }
  });

  it('the copy embedded in the app is exactly docs/formats/repartition.md', () => {
    const embedded = readFileSync(path.resolve(__dirname, '..', 'frontend', 'format.md'), 'utf8');
    expect(
      embedded,
      'copier docs/formats/repartition.md dans modules/repartition/frontend/format.md',
    ).toBe(readFileSync(path.join(DOCS, 'repartition.md'), 'utf8'));
  });
});

describe('strict validation: every problem, with its path, never a partial import', () => {
  it.each([
    ['unknown field', { couleur: 'bleu' }, 'couleur : champ inconnu'],
    [
      'wrong format',
      { format: 'autre' },
      'format : obligatoire, doit valoir "toolbox-repartition"',
    ],
    ['version as text', { version: '1' }, 'version : doit être un nombre entier (1)'],
    ['empty name', { nom: ' ' }, 'nom : obligatoire, un texte non vide'],
    ['bad date', { debut: '2027-02-30' }, 'debut : une date AAAA-MM-JJ valide'],
    ['end before start', { fin: '2027-01-01' }, 'fin : doit être le même jour que debut ou après'],
    ['too long', { fin: '2028-02-01' }, 'fin : la période dure 366 jours au plus'],
    ['unit', { uniteMinutes: 3 }, 'uniteMinutes : un nombre entier de minutes entre 5 et 240'],
    ['minutes per day', { minutesParJour: -5 }, 'minutesParJour : un nombre entier de minutes ≥ 0'],
    [
      'minutes per day text',
      { minutesParJour: '480' },
      'minutesParJour : un nombre entier de minutes ≥ 0',
    ],
    [
      'day out of the period',
      { jours: [{ date: '2027-02-01', minutes: 0 }] },
      'jours[0].date : 2027-02-01 est hors de la période (2027-01-04 → 2027-01-17)',
    ],
    [
      'day twice',
      {
        jours: [
          { date: '2027-01-06', minutes: 0 },
          { date: '2027-01-06', minutes: 60 },
        ],
      },
      'jours[1].date : 2027-01-06 est déjà donnée plus haut',
    ],
    [
      'day unknown field',
      { jours: [{ date: '2027-01-06', minutes: 0, note: 'x' }] },
      'jours[0].note : champ inconnu',
    ],
    [
      'ceiling',
      { plafondMinutesParJour: 0 },
      'plafondMinutesParJour : null (pas de plafond) ou un nombre entier de minutes > 0',
    ],
    ['mode', { rattrapage: 'auto' }, 'rattrapage : "recalcul" ou "expansion"'],
    ['no posts', { postes: [] }, 'postes : au moins un poste'],
    ['posts missing', { postes: undefined }, 'postes : obligatoire, une liste d’au moins un poste'],
    [
      'weight and duration',
      {
        postes: [
          { nom: 'A', poids: 1 },
          { nom: 'B', poids: 1 },
          { nom: 'C', poids: 2, dureeMinutes: 60 },
        ],
      },
      'postes[2] : poids et dureeMinutes ne peuvent pas être donnés ensemble',
    ],
    [
      'neither',
      { postes: [{ nom: 'A' }] },
      'postes[0] : il faut poids ou dureeMinutes (l’un des deux)',
    ],
    [
      'name twice',
      {
        postes: [
          { nom: 'Analyse', poids: 1 },
          { nom: 'analyse ', poids: 2 },
        ],
      },
      'postes[1].nom : « analyse » est déjà le nom de postes[0]',
    ],
    ['weight 0', { postes: [{ nom: 'A', poids: 0 }] }, 'postes[0].poids : un nombre > 0'],
    [
      'duration ≤ 0',
      { postes: [{ nom: 'A', dureeMinutes: -30 }] },
      'postes[0].dureeMinutes : un nombre de minutes > 0',
    ],
    [
      'id twice',
      {
        postes: [
          { id: 'a', nom: 'A', poids: 1 },
          { id: 'a', nom: 'B', poids: 1 },
        ],
      },
      'postes[1].id : « a » est déjà l’id de postes[0]',
    ],
    [
      'post unknown field',
      { postes: [{ nom: 'A', poids: 1, couleur: 'x' }] },
      'postes[0].couleur : champ inconnu',
    ],
    [
      'tracking in an import',
      { suivi: {} },
      'suivi : écrit par ToolBox : à n’utiliser que pour « Rouvrir un fichier »',
    ],
  ])('%s', (_name, change, message) => {
    expect(errorsOf({ ...base(), ...change })).toContain(message);
  });

  it('lists all the problems at once', () => {
    const errors = errorsOf({
      ...base(),
      nom: '',
      uniteMinutes: 1,
      postes: [{ nom: 'A' }, { nom: 'B', poids: -1 }],
    });
    expect(errors).toEqual([
      'nom : obligatoire, un texte non vide',
      'uniteMinutes : un nombre entier de minutes entre 5 et 240',
      'postes[0] : il faut poids ou dureeMinutes (l’un des deux)',
      'postes[1].poids : un nombre > 0',
    ]);
  });

  it('an unknown version is refused clearly; JSON errors are said', () => {
    expect(errorsOf({ ...base(), version: 2 })).toEqual([
      'version : version 2 inconnue (cette version de ToolBox lit la version 1).',
    ]);
    const r = readText('{ "format": "toolbox-repartition", }');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.erreurs[0]).toMatch(/^Le texte n’est pas du JSON valide/);
    expect(errorsOf([1, 2])).toEqual(['Le contenu doit être un objet JSON { … }.']);
  });

  it('lenient on one point: a time not a multiple of the unit is rounded, with a warning', () => {
    const r = readRepartition({
      ...base(),
      minutesParJour: 470,
      postes: [
        { nom: 'A', poids: 1 },
        { nom: 'Sport', dureeMinutes: 100 },
        { nom: 'Court', dureeMinutes: 5 },
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.definition.minutesParJour).toBe(480);
    expect(r.definition.postes[1]!.dureeMinutes).toBe(90);
    expect(r.definition.postes[2]!.dureeMinutes).toBe(30);
    expect(r.avertissements).toEqual([
      'minutesParJour : 470 min n’est pas un multiple de l’unité (30 min), arrondi à 480 min.',
      'postes[1].dureeMinutes : 100 min n’est pas un multiple de l’unité (30 min), arrondi à 90 min.',
      'postes[2].dureeMinutes : 5 min n’est pas un multiple de l’unité (30 min), arrondi à 30 min.',
    ]);
  });

  it('defaults: unit 30, no day corrections, no ceiling, « recalcul »', () => {
    const r = readRepartition(base());
    expect(r.ok && r.definition).toMatchObject({
      uniteMinutes: 30,
      jours: [],
      plafondMinutesParJour: null,
      rattrapage: 'recalcul',
    });
  });
});
