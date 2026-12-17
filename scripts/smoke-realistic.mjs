// v0.53.2: the packaged app started on a REALISTIC base, as Thomas's after
// installing over the version before — not an empty one (the v0.53.1 black
// window passed the empty smoke test).
// v0.54.0 (ADR 0076): Thomas's base holds the module « Fichiers », retired in
// this version. Steps:
// 1. the app (smoke mode) creates a fresh profile;
// 2. the base is made a v0.53.5 one: the real schema of Fichiers
//    (tests/fixtures/fichiers-v0.53.5-schema.sql), its migrations 1 to 7,
//    25 000 scanned entries, labels, a setting; its folders hold a file
//    (userData/fichiers, userData/modules/fichiers), and an old folder of the
//    Coffre (coffre-ancien-…) too;
// 3. the app starts again on it (smoke mode): backup, retirement of Fichiers,
//    then the window must get its page in less than 10 s; afterwards no table
//    of Fichiers is left, its folders are renamed with their file intact, and
//    the Coffre's old folder is untouched.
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
const root = path.resolve(import.meta.dirname, '..');

const work = mkdtempSync(path.join(tmpdir(), 'toolbox-realiste-'));
const profile = path.join(work, 'user-data');
const fail = (message) => {
  console.error(`ÉCHEC : ${message}`);
  process.exit(1);
};

/** Runs the app in smoke mode on the shared profile; returns its result (exits on failure). */
function run(name, limitMs) {
  const resultFile = path.join(work, `${name}.json`);
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(executable, [...extraArgs, `--smoke-test=${resultFile}`], {
      stdio: 'inherit',
      env: { ...process.env, TOOLBOX_USER_DATA_DIR: profile },
    });
    const timer = setTimeout(() => {
      console.error(`${name} : pas fini après ${limitMs / 1000} s`);
      child.kill();
      process.exit(1);
    }, limitMs);
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (!existsSync(resultFile)) fail(`${name} : aucun résultat (code ${code})`);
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

await run('creation', 180_000);

// As Thomas's v0.53.5 base, with Fichiers in it.
const db = new Database(path.join(profile, 'hub.db'));
db.exec(readFileSync(path.join(root, 'tests', 'fixtures', 'fichiers-v0.53.5-schema.sql'), 'utf8'));
const now = new Date().toISOString();
const addMigration = db.prepare(
  "INSERT INTO core__migrations (scope, version, description, applied_at) VALUES ('fichiers', ?, ?, ?)",
);
for (let v = 1; v <= 7; v++) addMigration.run(v, `fichiers ${v}`, now);
db.prepare(
  "INSERT INTO core__settings (scope, key, value, updated_at) VALUES ('fichiers', 'watchDownloads', 'false', ?)",
).run(now);
const insert = db.prepare(
  `INSERT INTO fichiers__entries (id, created_at, updated_at, root_id, rel, parent_rel, name, name_key, is_dir, size)
   VALUES (?, ?, ?, 'racine', ?, ?, ?, ?, 0, 100)`,
);
db.transaction(() => {
  for (let n = 0; n < 25_000; n++) {
    const parent = `Projet ${n % 25}/dossier-${n % 20}`;
    const name = `fichier-${n}.txt`;
    insert.run(`e${n}`, now, now, `${parent}/${name}`, parent, name, name);
  }
})();
const entries = db.prepare('SELECT count(*) AS n FROM fichiers__entries').get().n;
db.close();
console.log(`Base mise en v0.53.5 avec Fichiers : ${entries} entrées`);

// Its folders, and an old folder of the Coffre (v0.52.0), each with a file of Thomas.
const kept = {
  library: path.join(profile, 'fichiers', 'garde-moi.txt'),
  data: path.join(profile, 'modules', 'fichiers', 'garde-moi.txt'),
  coffre: path.join(profile, 'coffre-ancien-2026-11-20', 'Mes documents', 'garde-moi.txt'),
};
for (const [name, file] of Object.entries(kept)) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `garde-moi ${name}`);
}

await run('demarrage', 180_000);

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
  /^Sauvegarde avant le retrait de « fichiers »/,
  /^Dossier de « fichiers » gardé sous /,
  /^Serveur prêt : http:\/\/127\.0\.0\.1:\d+/,
  /^Page principale envoyée à la fenêtre/,
  /^Fenêtre principale chargée en \d+ ms/,
];
const missing = must.filter((re) => !start.some((l) => re.test(l.message)));
if (missing.length) fail(`lignes absentes du journal : ${missing.join(', ')}`);

const after = new Database(path.join(profile, 'hub.db'), { readonly: true });
const left = after
  .prepare("SELECT name FROM sqlite_master WHERE name LIKE 'fichiers\\_\\_%' ESCAPE '\\'")
  .all();
const rows = after
  .prepare("SELECT count(*) AS n FROM core__migrations WHERE scope = 'fichiers'")
  .get().n;
after.close();
if (left.length || rows)
  fail(`Fichiers encore dans la base (${left.length} table(s), ${rows} ligne(s))`);

// Nothing of Thomas's was deleted: the folders are renamed, their file intact.
const renamed = readdirSync(profile).filter((n) => /^fichiers-ancien-/.test(n));
const renamedData = readdirSync(path.join(profile, 'modules')).filter((n) =>
  /^fichiers-ancien-/.test(n),
);
const intact = (file, name) =>
  existsSync(file) && readFileSync(file, 'utf8') === `garde-moi ${name}`;
if (
  renamed.length !== 1 ||
  !intact(path.join(profile, renamed[0], 'garde-moi.txt'), 'library') ||
  renamedData.length !== 1 ||
  !intact(path.join(profile, 'modules', renamedData[0], 'garde-moi.txt'), 'data')
)
  fail('dossiers de Fichiers non retrouvés intacts');
if (!intact(kept.coffre, 'coffre')) fail('ancien dossier du Coffre touché');
const backups = readdirSync(path.join(profile, 'backups')).filter((n) =>
  /avant-retrait-fichiers/.test(n),
);
if (!backups.length) fail('pas de sauvegarde avant le retrait');
console.log(
  `Retrait de Fichiers : OK (${backups[0]}, dossiers ${renamed[0]} et modules/${renamedData[0]} intacts, ancien Coffre intact)`,
);
console.log('Démarrage sur une base réaliste : OK');
