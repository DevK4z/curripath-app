import type { RefObject } from 'react';
import type { Core } from 'cytoscape';
import { Maximize, Minus, Plus } from 'lucide-react';

/**
 * Phóng vừa khung nhưng không để vài nút phình to ra khi sơ đồ nhỏ. Lúc mới mở (`readable`), khung
 * hẹp như điện thoại thì giữ cỡ chữ đọc được và bắt đầu từ mép trái, thay vì thu cả sơ đồ lại.
 */
export function fitGraph(cy: Core, { animate = false, readable = false } = {}) {
  const eles = cy.elements();
  if (eles.length === 0) return;
  const box = eles.boundingBox();
  const fit = Math.min(1.15, (cy.width() - 48) / box.w, (cy.height() - 48) / box.h);
  const zoom = readable ? Math.max(0.62, fit) : fit;
  const wide = box.w * zoom > cy.width();
  const view = {
    zoom,
    pan: { x: wide ? 16 - box.x1 * zoom : cy.width() / 2 - ((box.x1 + box.x2) / 2) * zoom, y: cy.height() / 2 - ((box.y1 + box.y2) / 2) * zoom },
  };
  if (animate) cy.animate({ ...view, duration: 220 });
  else cy.viewport(view);
}

/**
 * Căn sơ đồ vừa khung. Nếu khung đang ẩn (trên điện thoại, sơ đồ nằm sau nút chuyển) thì đợi nó
 * hiện ra rồi mới căn. Trả về hàm để thôi đợi.
 */
export function fitWhenShown(cy: Core, el: HTMLElement): () => void {
  if (el.clientWidth > 0) {
    fitGraph(cy, { readable: true });
    return () => {};
  }
  const sizes = new ResizeObserver(() => {
    if (el.clientWidth === 0) return;
    sizes.disconnect();
    cy.resize();
    fitGraph(cy, { readable: true });
  });
  sizes.observe(el);
  return () => sizes.disconnect();
}

export function GraphTools({ cyRef, onReset }: { cyRef: RefObject<Core | null>; onReset?: () => void }) {
  const zoomBy = (factor: number) => {
    const cy = cyRef.current;
    cy?.zoom({ level: cy.zoom() * factor, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  };
  return (
    <div className="graph-tools">
      <button type="button" className="icon-btn" onClick={() => zoomBy(0.8)} title="Thu nhỏ" aria-label="Thu nhỏ">
        <Minus size={16} />
      </button>
      <button type="button" className="icon-btn" onClick={() => zoomBy(1.25)} title="Phóng to" aria-label="Phóng to">
        <Plus size={16} />
      </button>
      <button
        type="button"
        className="icon-btn"
        onClick={() => {
          onReset?.();
          if (cyRef.current) fitGraph(cyRef.current, { animate: true });
        }}
        title="Hiện toàn bộ sơ đồ"
        aria-label="Hiện toàn bộ sơ đồ"
      >
        <Maximize size={15} />
      </button>
    </div>
  );
}
