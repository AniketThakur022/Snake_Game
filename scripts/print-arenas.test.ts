// Dev helper: prints every arena as ASCII. Run with: npx vitest run scripts/print-arenas.test.ts
import { test } from 'vitest';
import { ARENA_DEFS } from '../src/core/levels';

test('print arenas', () => {
  for (const d of ARENA_DEFS) {
    console.log(`\n${d.id} (${d.wrap ? 'wrap' : 'walled'})\n` + d.map.join('\n'));
  }
});
