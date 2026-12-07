// v0.53.2: the packaged app started on a REALISTIC base, as Thomas's after
// installing over v0.53.0 — not an empty one (the v0.53.1 black window passed
// the empty smoke test). Steps:
// 1. a folder of 25 000 files; the app (smoke mode) fills a fresh profile
//    through its API: folder scanned, labels, actions in the journal,
//    downloads followed (electron/smoke-seed.ts);
// 2. the base is put back as a v0.53.0 one (Fichiers migration 5);
// 3. the app starts again on it (smoke mode): backup, migration 6, then the
//    window must get its page in less than 10 s (check « ui-under-10s »).
// Usage: node scripts/smoke-realistic.mjs <ToolBox.exe or electron binary> [args...]
import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

const [executable, ...extraArgs] = process.argv.slice(2);
if (!executable) {
  console.error('Usage: node scripts/smoke-realistic.mjs <executable> [args...]');
  process.exit(2);
}
const Database = createRequire(import.meta.url)('better-sqlite3');

const work = mkdtempSync(path.join(tmpdir(), 'toolbox-realiste-'));
const profile = path.join(work, 'user-data');
const docs = path.join(work, 'Documents de test');

let files = 0;
for (let a = 0; a < 25; a++)
  for (let b = 0; b < 20; b++) {
    const dir = path.join(docs, `Projet ${a}`, `dossier-${b}`);
    mkdirSync(dir, { recursive: true });
    for (let c = 0; c < 50; c++) {
      writeFileSync(path.join(dir, `fichier-${c}.txt`), `contenu ${a}-${b}-${c}`);
      files++;
    }
  }
console.log(`${files} fichiers créés dans ${docs}`);

/** Runs the app in smoke mode on the shared profile; returns its result (exits on failure). */
function run(name, env, limitMs) {
  const resultFile = path.join(work, `${name}.json`);
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(executable, [...extraArgs, `--smoke-test=${resultFile}`], {
      stdio: 'inherit',
      env: { ...process.env, TOOLBOX_USER_DATA_DIR: profile, ...env },
    });
    const timer = setTimeout(() => {
      console.error(`${name} : pas fini après ${limitMs / 1000} s`);
      child.kill();
      process.exit(1);
    }, limitMs);
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (!existsSync(resultFile)) {
        console.error(`${name} : aucun résultat (code ${code})`);
        process.exit(1);
      }
      const result = JSON.parse(readFileSync(resultFile, 'utf8'));
      for (const [check, c] of Object.entries(result.checks))
        console.log(
          `${name} ${c.ok ? 'OK  ' : 'FAIL'} ${check}${c.detail ? ` — ${c.detail}` : ''}`,
        );
      console.log(`${name} : ${Math.round((Date.now() - started) / 1000)} s`);
      if (!result.ok || code !== 0) process.exit(1);
      resolve(result);
    });
  });
}

await run('remplissage', { TOOLBOX_SMOKE_SEED_DIR: docs }, 420_000);

// As a v0.53.0 base: without what migrations 6 and 7 of Fichiers add.
const db = new Database(path.join(profile, 'hub.db'));
const counts = Object.fromEntries(
  ['fichiers__entries', 'fichiers__labels', 'fichiers__actions'].map((t) => [
    t,
    db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n,
  ]),
);
db.exec(
  'DROP TABLE fichiers__downloads; DROP TABLE fichiers__rules; DROP TABLE fichiers__favorites;',
);
db.prepare("DELETE FROM core__migrations WHERE scope = 'fichiers' AND version >= 6").run();
db.prepare(
  "DELETE FROM core__settings WHERE scope = 'fichiers' AND key IN ('watchDownloads', 'notifyDownloads')",
).run();
db.close();
console.log(`Base remise en v0.53.0 (Fichiers migration 5) : ${JSON.stringify(counts)}`);
if (counts.fichiers__entries < files) {
  console.error('Le scan n’a pas tout listé');
  process.exit(1);
}

await run('demarrage', {}, 180_000);

// The log says each step of the start, with its time.
const logs = path.join(profile, 'logs');
const lines = readdirSync(logs)
  .sort()
  .flatMap((f) => readFileSync(path.join(logs, f), 'utf8').trim().split('\n'))
  .map((l) => JSON.parse(l));
const last = lines.findLastIndex((l) => /^Démarrage de ToolBox/.test(l.message));
const start = lines.slice(last);
for (const l of start)
  if (!/Tâche planifiée|Module chargé/.test(l.message))
    console.log(`  ${l.ts.slice(11, 23)} ${l.source} ${l.message}`);
const must = [
  /^Sauvegarde avant migration de « fichiers »/,
  /^Migrations de « fichiers » appliquées jusqu'à la version 7/,
  /^Serveur prêt : http:\/\/127\.0\.0\.1:\d+/,
  /^Page principale envoyée à la fenêtre/,
  /^Fenêtre principale chargée en \d+ ms/,
];
const missing = must.filter((re) => !start.some((l) => re.test(l.message)));
if (missing.length) {
  console.error(`Lignes absentes du journal : ${missing.join(', ')}`);
  process.exit(1);
}
console.log('Démarrage sur une base réaliste : OK');
