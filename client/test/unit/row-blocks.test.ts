// GitHub#889: a table group's rows cut into blocks — an item and the rows nested under it. Expected blocks are
// written out by hand here, row by row, from the rule: a block starts at every top-level row (and at the group's
// first row, whatever its depth); every second block is shaded; `more` = the next row belongs to the same block.

import { describe, expect, it } from 'vitest';
import { rowBlocks } from '../../src/data/table';

const of = (depths: number[]) => rowBlocks(depths.map((depth) => ({ depth }))).map((b) => [b.block, b.start, b.alt, b.more]);

describe('rowBlocks', () => {
  it('an issue with its PR, then one alone, then one with a sub-issue and its sub-issue', () => {
    expect(of([0, 1, 0, 0, 1, 2])).toEqual([
      [0, true, false, true],
      [0, false, false, false],
      [1, true, true, false],
      [2, true, false, true],
      [2, false, false, true],
      [2, false, false, false],
    ]);
  });
  it('a group that opens on a nested row (its parent sits in another group) still opens a block', () => {
    expect(of([1, 2, 0])).toEqual([
      [0, true, false, true],
      [0, false, false, false],
      [1, true, true, false],
    ]);
  });
  it('an empty group has no blocks; flat rows alternate one by one', () => {
    expect(of([])).toEqual([]);
    expect(of([0, 0, 0, 0]).map(([, , alt]) => alt)).toEqual([false, true, false, true]);
  });
});
