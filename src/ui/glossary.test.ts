import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TERMS, TERM_BY_ID } from './glossary';

describe('glossary', () => {
  it('has unique ids', () => expect(TERM_BY_ID.size).toBe(TERMS.length));

  it('defines every term referenced by <Term id="…"> in the UI', () => {
    // 画面（src/ui 以下のすべての .tsx）と、解説の文章（src/game/explain.ts の T('id', …)）で使っている用語
    const dir = new URL('.', import.meta.url);
    const used = new Set<string>();
    for (const f of readdirSync(dir, { recursive: true }).map(String).filter((n) => n.endsWith('.tsx')))
      for (const m of readFileSync(new URL(f.replaceAll('\\', '/'), dir), 'utf8').matchAll(/<Term id="([^"]+)"/g)) used.add(m[1]);
    for (const m of readFileSync(new URL('../game/explain.ts', dir), 'utf8').matchAll(/T\('([^']+)'/g)) used.add(m[1]);
    expect(used.size).toBeGreaterThan(10);
    for (const id of used) expect(TERM_BY_ID.has(id), `missing glossary term "${id}"`).toBe(true);
  });
});
