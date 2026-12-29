import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import type { ModuleFiles } from '../../packages/sdk/backend';
import { isRunnable, mountsDisk } from '../../packages/sdk/core';
import type { HostAdapter } from './host';

/** Resolves `segments` inside `root`, refusing any path that escapes it. */
function safeJoin(root: string, ...segments: string[]): string {
  const resolvedRoot = path.resolve(root);
  const target = path.resolve(resolvedRoot, ...segments);
  if (target !== resolvedRoot && !target.startsWith(resolvedRoot + path.sep)) {
    throw new Error(`Chemin hors du dossier autorisé : ${segments.join('/')}`);
  }
  return target;
}

export function createModuleFiles(options: {
  moduleId: string;
  modulesDataDir: string;
  assetsDir: string;
  getOutputRoot: () => string;
  host: HostAdapter;
  mediaUrl: (filePath: string) => string;
}): ModuleFiles {
  const dataDir = path.join(options.modulesDataDir, options.moduleId);
  mkdirSync(dataDir, { recursive: true });
  const outputDir = () => {
    const dir = path.join(options.getOutputRoot(), options.moduleId);
    mkdirSync(dir, { recursive: true });
    return dir;
  };
  return {
    assetsDir: options.assetsDir,
    assetPath: (...segments) => safeJoin(options.assetsDir, ...segments),
    mediaUrl: options.mediaUrl,
    mediaUrlIfExists: (filePath) => {
      if (!filePath || !existsSync(filePath)) return null;
      try {
        return options.mediaUrl(filePath);
      } catch {
        return null; // Moved outside the allowed folders.
      }
    },
    dataDir,
    dataPath: (...segments) => safeJoin(dataDir, ...segments),
    outputDir,
    outputPath: (...segments) => safeJoin(outputDir(), ...segments),
    saveAs: async ({ title, defaultName, filters, data }) => {
      // Characters Windows refuses in a file name (control characters included).
      const safeName = [...defaultName]
        .map((c) => (c.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(c) ? '_' : c))
        .join('')
        .slice(0, 150);
      const target = await options.host.selectSaveFile({
        title,
        defaultPath: path.join(options.getOutputRoot(), safeName),
        filters,
      });
      if (!target) return null;
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, data);
      return target;
    },
    trash: async (target) => {
      // Only a file of this module's own data folder, never the folder itself.
      const inside = safeJoin(dataDir, path.relative(dataDir, path.resolve(target)));
      if (inside === path.resolve(dataDir))
        throw new Error('Refus : le dossier du module lui-même');
      if (existsSync(inside)) await options.host.trashItem(inside);
    },
    readFile: (target) => readFileSync(target),
    fileSize: (target) => {
      try {
        return statSync(target).size;
      } catch {
        return null;
      }
    },
    writeFile: (target, data) => {
      // A file of the module's data, or a generated file of its output folder.
      const root = path.resolve(target).startsWith(path.resolve(outputDir()) + path.sep)
        ? outputDir()
        : dataDir;
      const inside = safeJoin(root, path.relative(root, path.resolve(target)));
      mkdirSync(path.dirname(inside), { recursive: true });
      writeFileSync(inside, data);
    },
    removeFile: (target) => {
      unlinkSync(safeJoin(dataDir, path.relative(dataDir, path.resolve(target))));
    },
    list: (folder) => {
      const inside = safeJoin(dataDir, path.relative(dataDir, path.resolve(folder)));
      if (!existsSync(inside)) return [];
      return readdirSync(inside, { withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => e.name)
        .sort();
    },
    rename: (from, to, renameOptions) => {
      const source = safeJoin(dataDir, path.relative(dataDir, path.resolve(from)));
      const target = safeJoin(dataDir, path.relative(dataDir, path.resolve(to)));
      if (source === path.resolve(dataDir) || target === path.resolve(dataDir))
        throw new Error('Refus : le dossier du module lui-même');
      if (!renameOptions?.replace && existsSync(target))
        throw new Error(`Refus : « ${path.basename(target)} » existe déjà`);
      mkdirSync(path.dirname(target), { recursive: true });
      renameSync(source, target);
    },
    open: async (target) => {
      // Never run a program, a script, a shortcut or mount a disk image.
      if (isRunnable(target))
        throw new Error(
          `Refus : « ${path.basename(target)} » ${mountsDisk(target) ? 'monte une image de disque' : 'lance un programme'}`,
        );
      await options.host.openPath(target);
    },
    reveal: (target) => options.host.showItemInFolder(target),
  };
}
