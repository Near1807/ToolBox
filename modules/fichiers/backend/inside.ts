// v0.52.4 (ADR 0072): the view of a project (its marker: .git, package.json…)
// or of a « Fin de route » — its inner tree (the recreatable folders
// collapsed), its README, and Git READ ONLY (git.ts: never a git command,
// nothing written in .git). Every file read here goes through contentReadable
// first: in OneDrive, a .git file « en ligne uniquement » means « Informations
// Git indisponibles (OneDrive) », and nothing is downloaded.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ModuleContext } from '@hub/sdk/core';
import type { InsideDto } from '../shared/scan-types';
import type { ContentGuard } from './content';
import { gitChanges, readGit } from './git';

/** At most this many folders in the inner tree. */
export const MAX_INSIDE_FOLDERS = 400;
/** A README is shown up to this size. */
const MAX_README = 200_000;

const README = /^readme(\.(md|markdown|txt|rst))?$/i;

export async function insideOf(
  ctx: ModuleContext,
  guard: ContentGuard,
  where: { rootId: string; rootPath: string; rel: string; project: boolean },
): Promise<InsideDto> {
  const entries = ctx.db.table('entries');
  const { rootId, rel } = where;
  const abs = rel ? path.join(where.rootPath, ...rel.split('/')) : where.rootPath;
  const under = rel === '' ? '' : `${rel}/`;
  const inSql =
    rel === ''
      ? { sql: 'root_id = ?', params: [rootId] }
      : { sql: 'root_id = ? AND substr(rel, 1, ?) = ?', params: [rootId, under.length, under] };

  // The inner tree: its folders (links never), the files directly in each.
  const dirs = ctx.db
    .prepare(
      `SELECT rel, name, set_aside FROM ${entries} WHERE ${inSql.sql} AND is_dir = 1 AND link = 0 AND deleted_at IS NULL ORDER BY rel`,
    )
    .all(...inSql.params) as { rel: string; name: string; set_aside: number }[];
  const counts = new Map(
    (
      ctx.db
        .prepare(
          `SELECT parent_rel AS p, COUNT(*) AS n FROM ${entries} WHERE (${inSql.sql} OR root_id = ? AND rel = ?) AND is_dir = 0 AND link = 0 AND deleted_at IS NULL GROUP BY parent_rel`,
        )
        .all(...inSql.params, rootId, rel) as { p: string; n: number }[]
    ).map((c) => [c.p, c.n]),
  );
  const depthOf = (r: string) => r.split('/').length - (rel ? rel.split('/').length : 0);
  const tree = [
    {
      rel,
      name: path.basename(abs) || abs,
      depth: 0,
      files: counts.get(rel) ?? 0,
      setAside: false,
    },
  ];
  for (const d of dirs) {
    if (tree.length >= MAX_INSIDE_FOLDERS) break;
    // Under a recreatable folder: never listed (it is collapsed, and never scanned inside).
    if (dirs.some((s) => s.set_aside && d.rel.startsWith(`${s.rel}/`))) continue;
    tree.push({
      rel: d.rel,
      name: d.name,
      depth: depthOf(d.rel),
      files: counts.get(d.rel) ?? 0,
      setAside: d.set_aside === 1,
    });
  }

  // The README of its top folder.
  const readmeRow = (
    ctx.db
      .prepare(
        `SELECT name FROM ${entries} WHERE root_id = ? AND parent_rel = ? AND is_dir = 0 AND link = 0 AND deleted_at IS NULL`,
      )
      .all(rootId, rel) as { name: string }[]
  )
    .filter((r) => README.test(r.name))
    .sort((a, b) => Number(/\.md$/i.test(b.name)) - Number(/\.md$/i.test(a.name)))[0];
  let readme: InsideDto['readme'] = null;
  if (readmeRow) {
    const file = path.join(abs, readmeRow.name);
    const check = await guard.contentReadable(file);
    if (!check.ok) readme = { name: readmeRow.name, unavailable: check.message };
    else {
      const buf = await readFile(file).catch(() => null);
      readme = buf
        ? { name: readmeRow.name, text: buf.subarray(0, MAX_README).toString('utf8') }
        : { name: readmeRow.name, unavailable: 'Fichier introuvable' };
    }
  }

  // Git, read only: its files through contentReadable (an online-only one: nothing).
  let git: InsideDto['git'] = null;
  if (where.project) {
    const dot = path.join(abs, '.git');
    const needed = ['HEAD', path.join('logs', 'HEAD')].map((f) => path.join(dot, f));
    const refusals = await Promise.all(needed.map((f) => guard.contentReadable(f)));
    const exists = refusals.some((r) => r.ok || r.reason !== 'missing');
    if (refusals.some((r) => !r.ok && r.reason === 'online-only'))
      git = { unavailable: 'Informations Git indisponibles (OneDrive) : rien n’est téléchargé.' };
    else if (exists && refusals.every((r) => r.ok || r.reason === 'missing')) {
      const info = readGit(abs);
      if (info) {
        const saved = (
          ctx.db
            .prepare(
              `SELECT rel FROM ${entries} WHERE ${inSql.sql} AND is_dir = 0 AND link = 0 AND deleted_at IS NULL LIMIT 20000`,
            )
            .all(...inSql.params) as { rel: string }[]
        ).map((r) => r.rel.slice(under.length));
        const changes = await gitChanges(
          abs,
          saved,
          async (f) => (await guard.contentReadable(f)).ok,
        ).catch(() => null);
        git = { branch: info.branch, commit: info.commit, changes };
      }
    }
  }
  return { tree, readme, git };
}
