/**
 * Which of the cells around the player are worth asking for: a region's one
 * short answer (packages/shared cells.ts) says which of its cells hold trees.
 * The nine cells around a player lie in one region, or at most four at its
 * edges, so an empty area costs one or a few cached answers instead of nine.
 * A region that did not answer keeps all its cells: better to ask than to miss.
 */
import { regionOf } from '@vw/shared';
import { RemoteRepo } from '../data/remoteRepo';

export async function cellsToAsk(cells: string[]): Promise<string[]> {
  const regions = [...new Set(cells.map(regionOf))];
  const answers = await Promise.all(
    regions.map(async (r) => {
      try {
        return [r, new Set(await RemoteRepo.regionCells(r))] as const;
      } catch {
        return [r, null] as const;
      }
    }),
  );
  const full = new Map(answers);
  return cells.filter((c) => {
    const has = full.get(regionOf(c));
    return !has || has.has(c);
  });
}
