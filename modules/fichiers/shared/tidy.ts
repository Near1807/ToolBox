// v0.53.1 (ADR 0074): « À ranger » — what the server and the screen share, and
// the proposal for one file (pure, tested). Clues, from the surest: the site
// it was downloaded from, through what Thomas taught (a site → folder rule,
// confirmed twice at least), the words of its name he taught (word → folder),
// a course of the Agenda (its name or its code in the file's name), a folder
// whose own name is in the file's name. No clue: no proposal, never at random.
// A proposal writes nothing.
import type { FileProvenance } from '@hub/sdk/core';
import { deduce, hostOf, type FolderRef } from './deduce';
import { applyRules, type LearnedRule } from './learn';
import type { CourseHint, LabelDto } from './types';

/** The folder proposed for a file, and why (shown on hover). */
export interface TidyFolderDto {
  /** The folder's element (fichiers__entries). */
  entryId: string;
  /** « Documents › Cours › Thermo ». */
  path: string[];
  reason: string;
}

/** A file to put away (a download, or a file sent by Windows). */
export interface TidyItemDto {
  path: string;
  name: string;
  size: number;
  modifiedAt: string;
  /** The site it was downloaded from (Windows' mark), or null. */
  site: string | null;
  folder: TidyFolderDto | null;
  /** The labels proposed (accepted one by one, with a click). */
  labels: LabelDto[];
  /** An identical file (same fingerprint) already in the proposed folder. */
  duplicate: { name: string; where: string } | null;
  /** This file may go to Windows' Recycle Bin from here (a download). */
  canTrash: boolean;
  /** Why nothing can be done with it (another disk, removable disk…), or null. */
  refusal: string | null;
}

export interface TidyListDto {
  /** « Proposer de ranger mes téléchargements » (off by default). */
  watching: boolean;
  /** « Autoriser les actions sur les fichiers » (off by default). */
  actions: boolean;
  /** Windows' Téléchargements, or null. */
  folder: string | null;
  /** Downloads not stable yet. */
  waiting: number;
  items: TidyItemDto[];
  /** A batch sent by Windows (clic droit), or null for the downloads. */
  batch: string | null;
}

/** The sidebar's counter and the switches (light). */
export interface TidyStateDto {
  watching: boolean;
  notify: boolean;
  actions: boolean;
  folder: string | null;
  count: number;
}

/** One file to put away, as the screen sends it (« Ranger », « Pour tous »). */
export interface TidyOrder {
  path: string;
  /** The folder's element. */
  target: { entryId: string };
  /** The labels Thomas accepted (set on the file put away). */
  labels: { family: LabelDto['family']; value: string }[];
}

/** The site of a file's mark (the page first, then the file's own address). */
export const siteOf = (p: FileProvenance | null): string | null =>
  hostOf(p?.referrerUrl) ?? hostOf(p?.hostUrl);

/**
 * What ToolBox proposes for one file (nothing written): a folder that EXISTS
 * (a course without its folder: the course label only), with its reason, and
 * the labels. Learned rules first (they come from Thomas's own choices).
 */
export function tidyProposal(input: {
  name: string;
  provenance: FileProvenance | null;
  fileDate: string | null;
  folders: readonly FolderRef[];
  courses: readonly CourseHint[];
  rules: readonly LearnedRule[];
}): { folder: TidyFolderDto | null; labels: LabelDto[]; site: string | null } {
  const site = siteOf(input.provenance);
  const base = deduce({
    name: input.name,
    isDirectory: false,
    fileDate: input.fileDate,
    provenance: input.provenance,
    folders: input.folders,
    courses: input.courses,
    sites: [],
  });
  const byId = new Map(input.folders.map((f) => [f.id, f.path]));
  const ext = input.name.includes('.') ? input.name.slice(input.name.lastIndexOf('.') + 1) : '';
  const { route, labels } = applyRules(
    base,
    input.rules,
    { name: input.name, site, ext: ext.toLowerCase() },
    (id) => byId.get(id) ?? null,
  );
  const folder =
    route?.kind === 'existing'
      ? { entryId: route.id, path: route.path, reason: route.reason }
      : null;
  return { folder, labels, site };
}
