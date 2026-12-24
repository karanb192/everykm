import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = join(__dirname, '..', 'src', 'engine');

describe('engine purity', () => {
  it('imports nothing from React, the DOM renderer or the app', () => {
    for (const file of readdirSync(dir)) {
      const source = readFileSync(join(dir, file), 'utf8');
      const imports = [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
      for (const spec of imports) {
        expect(spec.startsWith('./') || spec === 'lz-string', `${file} imports ${spec}`).toBe(true);
      }
      expect(/\b(document|window|navigator|HTMLElement|localStorage)\b/.test(source), `${file} touches the DOM`).toBe(false);
    }
  });
});
