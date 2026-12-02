// v0.47.0 E: what ToolBox learns — site → folder, a word of the name →
// folder, an extension in a folder → nature; the confidence rises when a
// rule is confirmed and falls when it is corrected; deleted, « Tout oublier »
// (confirmed); a value Thomas chose is never replaced.
import { describe, expect, it } from 'vitest';
import { applyRules, folderFromRules, placeWords, type LearnedRule } from '../shared/learn';
import type { ProposalDto } from '../shared/types';

const rule = (o: Partial<LearnedRule>): LearnedRule => ({
  id: 'r',
  kind: 'site',
  key: 'moodle.ecam.be',
  value: 'ctx-res',
  hits: 3,
  misses: 0,
  ...o,
});
const label = (id: string) =>
  id === 'ctx-res' ? 'Cours › Réseaux' : id === 'ctx-th' ? 'Cours › Thermo' : null;

describe('règles apprises (pures)', () => {
  it('mots du nom : ni années, ni nombres, ni mots vides', () => {
    expect(placeWords('TD3 Réseaux labo VLAN copie 2026 final.pdf')).toEqual([
      'td3',
      'reseaux',
      'labo',
      'vlan',
    ]);
  });

  it('propose seulement une règle sûre (2 confirmations, 2 sur 3 justes), avec sa raison', () => {
    expect(
      folderFromRules([rule({ hits: 1 })], { name: 'x.pdf', site: 'moodle.ecam.be' }, label),
    ).toBeNull();
    expect(
      folderFromRules(
        [rule({ hits: 2, misses: 2 })],
        { name: 'x.pdf', site: 'moodle.ecam.be' },
        label,
      ),
    ).toBeNull();
    expect(folderFromRules([rule({})], { name: 'x.pdf', site: 'moodle.ecam.be' }, label)).toEqual({
      folderId: 'ctx-res',
      reason: '3 fichiers de ce site rangés dans « Cours › Réseaux » (appris)',
    });
    // A rule towards a folder that no longer exists: nothing.
    expect(
      folderFromRules([rule({ value: 'gone' })], { name: 'x', site: 'moodle.ecam.be' }, label),
    ).toBeNull();
  });

  it('une valeur choisie n’est jamais remplacée', () => {
    const proposal: Pick<ProposalDto, 'route' | 'labels'> = {
      route: null,
      labels: [{ family: 'nature', value: 'rapport', origin: 'chosen', reason: null }],
    };
    const out = applyRules(
      proposal,
      [rule({}), rule({ id: 'n', kind: 'ext', key: 'ctx-res:pdf', value: 'synthèse' })],
      { name: 'x.pdf', site: 'moodle.ecam.be', ext: 'pdf' },
      (id) => label(id)?.split(' › ') ?? null,
    );
    expect(out.route).toMatchObject({ kind: 'existing', id: 'ctx-res' });
    expect(out.labels).toEqual(proposal.labels);
  });
});
