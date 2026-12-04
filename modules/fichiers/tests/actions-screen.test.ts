// v0.53.0 (ADR 0073): the switch off, the screen offers no action. The
// server refuses every action route (actions.test.ts); here, every place of
// the explorer that offers one (menus, F2, drops, « Nouveau », the preview's
// drag handle) sits behind `acting.enabled` — a check of the source, as the
// explorer is not rendered in the tests.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { actionItems } from '../frontend/Actions';

const source = readFileSync(path.join(__dirname, '../frontend/Explorer.tsx'), 'utf8');

describe('actions à l’écran', () => {
  it('chaque endroit qui propose une action est derrière l’interrupteur', () => {
    const lines = source.split('\n');
    const offers = lines.flatMap((l, i) =>
      /actionItems\(|actions\.(rename|move|moveTo|create|trash)\(|draggable[\s>]/.test(l)
        ? [i]
        : [],
    );
    expect(offers.length).toBeGreaterThan(8);
    for (const i of offers) {
      const before = lines.slice(Math.max(0, i - 30), i + 1).join('\n');
      expect(before, `ligne ${i + 1} : ${lines[i]!.trim()}`).toMatch(/acting\.enabled/);
    }
  });

  it('rien à proposer : aucun élément de menu', () => {
    expect(actionItems({})).toEqual([]);
    const all = actionItems({
      rename: () => undefined,
      moveTo: () => undefined,
      trash: () => undefined,
      create: () => undefined,
      count: 3,
    });
    const labels = all.flatMap((i) => ('label' in i ? [i.label] : []));
    expect(labels).toEqual([
      'Nouveau dossier',
      'Nouveau fichier',
      'Renommer',
      'Déplacer vers… (3)',
      'Mettre à la Corbeille (3)',
    ]);
  });
});
