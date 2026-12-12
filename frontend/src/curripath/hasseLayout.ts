const COLUMN = 150;
const ROW = 66;
const LAYER_GAP = 70;

/**
 * Vị trí các môn theo tầng, trái sang phải. Tầng đông được chia thành nhiều cột để vừa khung nhìn:
 * môn không nối với môn nào đứng bên trái, môn có cạnh đứng sát tầng sau.
 */
export function hasseLayout(
  codes: string[],
  layerOf: (code: string) => number,
  edges: Array<[string, string]>,
): Map<string, { x: number; y: number }> {
  const connected = new Set(edges.flat());
  const layers = new Map<number, string[]>();
  for (const code of codes) {
    const layer = layerOf(code);
    layers.set(layer, [...(layers.get(layer) ?? []), code]);
  }
  const rows = Math.max(8, Math.ceil(Math.sqrt(1.5 * codes.length)));
  const positions = new Map<string, { x: number; y: number }>();
  let x = 0;
  for (const layer of [...layers.keys()].sort((a, b) => a - b)) {
    const members = layers.get(layer)!;
    for (const part of [members.filter(c => !connected.has(c)), members.filter(c => connected.has(c))]) {
      const columns = Math.ceil(part.length / rows);
      const perColumn = Math.ceil(part.length / Math.max(1, columns));
      part.forEach((code, i) => {
        const column = Math.floor(i / perColumn);
        const height = Math.min(perColumn, part.length - column * perColumn);
        positions.set(code, { x: x + column * COLUMN, y: (i % perColumn - (height - 1) / 2) * ROW });
      });
      x += columns * COLUMN;
    }
    x += LAYER_GAP;
  }
  return positions;
}
