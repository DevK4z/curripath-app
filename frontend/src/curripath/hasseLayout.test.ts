import test from 'node:test';
import assert from 'node:assert/strict';
import { hasseLayout } from './hasseLayout.ts';
import { truncateLabel } from './formatters.ts';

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

test('each layer is one column, and courses sit next to what they connect to', () => {
  const codes = ['A', 'B', 'C', 'D', 'A2', 'B2', 'C2', 'D2'];
  const edges: Array<[string, string]> = [['A', 'D2'], ['B', 'C2'], ['C', 'B2'], ['D', 'A2']];
  const at = hasseLayout(codes, c => c.length - 1, edges);

  assert.equal(new Set(codes.map(c => at.get(c)!.x)).size, 2);
  for (const [u, v] of edges) assert.equal(at.get(u)!.y, at.get(v)!.y);
  assert.equal(new Set(codes.slice(0, 4).map(c => at.get(c)!.y)).size, 4);
});

test('a shortened course name keeps its part number', () => {
  assert.equal(truncateLabel('Giải tích 1', 30), 'Giải tích 1');
  assert.equal(truncateLabel('Thí nghiệm trong khoa học và kỹ thuật 2', 30), 'Thí nghiệm trong khoa học v… 2');
  assert.equal(truncateLabel('Kiểm thử và đảm bảo chất lượng phần mềm', 30), 'Kiểm thử và đảm bảo chất lượn…');
});
