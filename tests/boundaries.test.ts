import { describe, expect, it } from 'vitest';
// @ts-expect-error — plain ESM verification script
import { checkBoundaries } from '../scripts/check-boundaries.mjs';

describe('architectuur: strikte module-scheiding', () => {
  it('bevat nul verboden imports tussen core/ en de 3 domeinmodules (player, ripper, editor)', () => {
    const result = checkBoundaries() as { filesChecked: number; violations: string[] };
    expect(result.filesChecked).toBeGreaterThanOrEqual(15);
    expect(result.violations).toEqual([]);
  });
});
