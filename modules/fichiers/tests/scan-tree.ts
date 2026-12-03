// v0.52.1: the test tree of the scan — everything that makes a real PC's
// folders difficult: recreatable folders, a project, accents and emoji, a
// path longer than 260 characters, a junction pointing to its parent (a loop
// if it were followed), names Windows refuses, system files.
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export interface TestTree {
  root: string;
  /** The long path's file (relative, « / »). */
  longRel: string;
}

const put = (root: string, rel: string, content = 'x') => {
  const full = path.join(root, ...rel.split('/'));
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content);
};

export function testTree(): TestTree {
  const root = mkdtempSync(path.join(tmpdir(), 'fichiers-scan-'));
  put(root, 'Cours/Thermo/cours.pdf', '%PDF-1.4 cours');
  put(root, 'Cours/Thermo/exercices.txt', 'exercices de thermo');
  put(root, 'Cours/notes été.txt', 'notes accentuées');
  put(root, 'Photos 🎉/plage 🌊.jpg', 'jpg');
  put(root, 'Photos 🎉/Thumbs.db', 'système');
  put(root, 'Photos 🎉/~$brouillon.docx', 'temporaire');
  // A project: its marker, its code, its recreatable folders (never entered).
  put(root, 'Projets/site/package.json', '{"name":"site"}');
  put(root, 'Projets/site/index.js', 'console.log(1)');
  put(root, 'Projets/site/src/app.js', 'export {}');
  put(root, 'Projets/site/node_modules/lib/index.js', 'module.exports = 1');
  put(root, 'Projets/site/.git/HEAD', 'ref: refs/heads/main');
  put(root, 'Projets/site/dist/bundle.js', 'bundle');
  put(root, 'Divers/.cache/x.bin', 'cache');
  // A folder named « build » outside a project: Thomas's, kept.
  put(root, 'Divers/build/plan.txt', 'plan');
  // Names Windows refuses (made on a Mac, a Linux, a zip).
  if (process.platform !== 'win32') {
    put(root, 'Divers/fin.', 'point final');
    put(root, 'Divers/a:b.txt', 'deux-points');
  }
  // A path longer than 260 characters.
  const segment = 'dossier-au-nom-assez-long-pour-depasser-la-limite-0123456789';
  const longDir = ['Long', segment, segment, segment, segment, segment].join('/');
  const longRel = `${longDir}/fichier-au-bout-du-long-chemin.txt`;
  put(root, longRel, 'au bout');
  // A junction pointing to its parent: following it would loop for ever.
  mkdirSync(path.join(root, 'Liens'));
  symlinkSync(root, path.join(root, 'Liens', 'boucle'), 'junction');
  return { root, longRel };
}

export const rel = (...parts: string[]) => parts.join('/');
