import test from 'node:test';
import assert from 'node:assert/strict';
import { hasseLayout } from './hasseLayout.ts';

test('a large curriculum is laid out in a block without overlaps, and edges go left to right', () => {
  const codes = Array.from({ length: 100 }, (_, i) => `C${i}`);
  const edges: Array<[string, string]> = Array.from({ length: 20 }, (_, i) => [`C${i}`, `C${80 + i}`]);
  const at = hasseLayout(codes, c => (Number(c.slice(1)) < 80 ? 0 : 1), edges);

  assert.equal(at.size, 100);
  assert.equal(new Set([...at.values()].map(p => `${p.x},${p.y}`)).size, 100);
  for (const [u, v] of edges) assert.ok(at.get(u)!.x < at.get(v)!.x);
  const xs = [...at.values()].map(p => p.x);
  const ys = [...at.values()].map(p => p.y);
  const ratio = (Math.max(...xs) - Math.min(...xs)) / (Math.max(...ys) - Math.min(...ys));
  assert.ok(ratio > 0.8 && ratio < 3, `ratio ${ratio}`);
});
