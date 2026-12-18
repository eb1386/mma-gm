import type { Provenance } from '../types/common';
import type { SaveGame } from '../types/save';

/**
 * Makes identical source citations on a fighter one shared object.
 *
 * Every sourced field on a real fighter carries where it came from, and for nearly all of them that
 * is the same profile page read at the same moment: the same seven values, written out some twenty
 * times per fighter. That was over half of every fighter record and about a third of a new career.
 *
 * Storage copies a career by walking it, and an object it has already seen is written as a short
 * reference rather than again. So pointing the identical citations at one object makes every write
 * of the career smaller and faster without changing a single value, and nothing that reads a
 * citation can tell the difference. Nothing in the game edits a citation in place (a repair replaces
 * the whole map), which is what makes sharing safe.
 *
 * Returns how many duplicate objects were removed. Safe to call any number of times.
 */
export function internProvenance(save: SaveGame): number {
  let removed = 0;
  for (const fighter of Object.values(save.fighters)) {
    const map = fighter.provenance as Record<string, Provenance> | undefined;
    if (!map) continue;
    const seen = new Map<string, Provenance>();
    for (const field of Object.keys(map)) {
      const entry = map[field];
      if (!entry || typeof entry !== 'object') continue;
      const key = JSON.stringify(entry);
      const first = seen.get(key);
      if (first === undefined) seen.set(key, entry);
      else if (first !== entry) {
        map[field] = first;
        removed++;
      }
    }
  }
  return removed;
}
