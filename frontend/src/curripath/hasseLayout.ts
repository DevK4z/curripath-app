export const NODE_WIDTH = 190;
export const NODE_HEIGHT = 27;
const ROW = 33;
const LOOSE_GAP = 12;
const MIN_LAYER_GAP = 84;
const MAX_LAYER_GAP = 150;

type Point = { x: number; y: number };

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/**
 * Đặt các môn gần độ cao mong muốn nhất mà vẫn cách nhau ít nhất một hàng: lấy trung bình của
 * lần đẩy từ trên xuống và lần đẩy từ dưới lên, rồi giữ trong `rows` hàng.
 */
function spread(wanted: number[], rows: number): number[] {
  const down: number[] = [];
  wanted.forEach((y, i) => down.push(i === 0 ? y : Math.max(y, down[i - 1] + ROW)));
  const up = [...wanted];
  for (let i = up.length - 2; i >= 0; i--) up[i] = Math.min(up[i], up[i + 1] - ROW);
  const edge = ((rows - 1) / 2) * ROW;
  return down.map((y, i) =>
    Math.min(edge - (wanted.length - 1 - i) * ROW, Math.max(i * ROW - edge, (y + up[i]) / 2)),
  );
}

/**
 * Vị trí các môn, học trước đứng bên trái. Mỗi tầng một cột, để không cạnh nào phải chui sau lưng
 * một môn cùng tầng. Trong mỗi cột, môn đứng gần các môn nối với nó để cạnh ít cắt nhau. Môn không
 * nối với môn nào xếp thành lưới ở ngoài cùng bên trái.
 */
export function hasseLayout(
  codes: string[],
  layerOf: (code: string) => number,
  edges: Array<[string, string]>,
  aspect = 1.4,
): Map<string, Point> {
  const neighbours = new Map<string, string[]>();
  for (const [u, v] of edges) {
    neighbours.set(u, [...(neighbours.get(u) ?? []), v]);
    neighbours.set(v, [...(neighbours.get(v) ?? []), u]);
  }
  const loose = codes.filter((c) => !neighbours.has(c));
  const byLayer = new Map<number, string[]>();
  for (const code of codes) {
    if (neighbours.has(code)) byLayer.set(layerOf(code), [...(byLayer.get(layerOf(code)) ?? []), code]);
  }
  const layers = [...byLayer.entries()].sort(([a], [b]) => a - b).map(([, layer]) => layer);

  const longest = Math.max(0, ...layers.map((l) => l.length));
  const y = new Map<string, number>();
  for (const layer of layers) layer.forEach((c, i) => y.set(c, (i - (layer.length - 1) / 2) * ROW));
  for (let sweep = 0; sweep < 12; sweep++) {
    for (const layer of sweep % 2 === 0 ? layers : [...layers].reverse()) {
      const wanted = new Map(
        layer.map((c) => [c, mean(neighbours.get(c)!.map((n) => y.get(n) ?? 0))]),
      );
      layer.sort((a, b) => wanted.get(a)! - wanted.get(b)!);
      const placed = spread(layer.map((c) => wanted.get(c)!), longest);
      layer.forEach((c, i) => y.set(c, placed[i]));
    }
  }

  // Số hàng của lưới môn rời: chọn số cho sơ đồ to nhất khi thu vừa khung.
  const layersWidth = layers.length * (NODE_WIDTH + MIN_LAYER_GAP);
  const scale = (rows: number) =>
    Math.min(aspect / (Math.ceil(loose.length / rows) * (NODE_WIDTH + LOOSE_GAP) + layersWidth), 1 / (rows * ROW));
  let rows = Math.max(1, longest);
  for (let r = rows + 1; r <= loose.length; r++) if (scale(r) > scale(rows)) rows = r;

  // Khung còn thừa chiều ngang thì giãn khoảng cách giữa các tầng cho cạnh bớt dốc.
  const looseWidth = Math.ceil(loose.length / rows) * (NODE_WIDTH + LOOSE_GAP);
  const spare = aspect * (rows + 2) * ROW - looseWidth - layers.length * NODE_WIDTH;
  const gap = Math.min(MAX_LAYER_GAP, Math.max(MIN_LAYER_GAP, spare / Math.max(1, layers.length - 1)));

  const positions = new Map<string, Point>();
  loose.forEach((code, i) => {
    const column = Math.floor(i / rows);
    const height = Math.min(rows, loose.length - column * rows);
    positions.set(code, { x: column * (NODE_WIDTH + LOOSE_GAP), y: ((i % rows) - (height - 1) / 2) * ROW });
  });
  const start = loose.length > 0 ? looseWidth + MIN_LAYER_GAP / 2 : 0;
  layers.forEach((layer, i) => {
    for (const code of layer) positions.set(code, { x: start + i * (NODE_WIDTH + gap), y: y.get(code)! });
  });
  return positions;
}
