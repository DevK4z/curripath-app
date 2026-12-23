import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import cytoscape, { type Core, type NodeSingular } from 'cytoscape';
import { X } from 'lucide-react';
import { fitWhenShown, GraphTools } from '../components/GraphTools';
import { Toggle } from '../components/Note';
import type { CourseItem, HasseResponse } from './client';
import { formatSkill, groupLabel, parityLabel, truncateLabel } from './formatters';
import { GRAPH_COLORS, GRAPH_FONT } from './graphTheme';
import { hasseLayout, NODE_HEIGHT, NODE_WIDTH } from './hasseLayout';

interface HasseViewProps {
  courses: CourseItem[];
  hasse: HasseResponse | null;
  cycle: string[] | null;
  theme: 'dark' | 'light';
  onTogglePassed: (code: string) => void;
  focusedCode?: string | null;
  focusedSeq?: number;
}

/** Làm nổi một môn cùng mọi môn trước và sau nó; môn rời thì để nguyên sơ đồ. */
function highlight(cy: Core, node: NodeSingular) {
  const preds = node.predecessors();
  const succs = node.successors();
  cy.batch(() => {
    cy.elements().removeClass('faded hl-pre hl-post hl-self');
    node.addClass('hl-self');
    if (preds.empty() && succs.empty()) return;
    cy.elements().not('.layer').not(node).not(preds).not(succs).addClass('faded');
    preds.addClass('hl-pre');
    succs.addClass('hl-post');
  });
}

export function HasseView({
  courses,
  hasse,
  cycle,
  theme,
  onTogglePassed,
  focusedCode = null,
  focusedSeq = 0,
}: HasseViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<Core | null>(null);
  const onToggleRef = useRef(onTogglePassed);
  onToggleRef.current = onTogglePassed;

  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [dimCompleted, setDimCompleted] = useState(false);
  const [showLoose, setShowLoose] = useState(false);
  const pendingFocus = useRef<string | null>(null);
  const stopFit = useRef(() => {});

  const courseMap = useMemo(() => {
    const m = new Map<string, CourseItem>();
    for (const c of courses) m.set(c.code, c);
    return m;
  }, [courses]);

  const rawPrereqCount = useMemo(
    () => courses.reduce((acc, c) => acc + c.prereqs.length, 0),
    [courses],
  );

  const edges = useMemo(
    () => hasse?.hasse_edges ?? courses.flatMap((c) => c.prereqs.map((p): [string, string] => [p, c.code])),
    [courses, hasse?.hasse_edges],
  );
  const connected = useMemo(() => new Set(edges.flat()), [edges]);
  const looseCount = courses.filter((c) => !connected.has(c.code)).length;
  // Môn rời không có cạnh nào nên chỉ làm sơ đồ nhỏ lại; danh sách bên trái vẫn có đủ.
  const hideLoose = !showLoose && looseCount < courses.length;

  const cycleEdgeSet = useMemo(() => {
    const set = new Set<string>();
    if (cycle && cycle.length >= 2) {
      for (let i = 0; i < cycle.length - 1; i++) {
        set.add(`${cycle[i]}->${cycle[i + 1]}`);
      }
    }
    return set;
  }, [cycle]);

  const cycleNodeSet = useMemo(() => new Set(cycle ?? []), [cycle]);
  const topologyKey = useMemo(() => {
    const cKey = courses.map((c) => `${c.code}:${c.credits}:${c.elective_group ?? ''}`).join('|');
    const eKey = hasse
      ? hasse.hasse_edges.map(([u, v]) => `${u}->${v}`).join(',')
      : courses.flatMap((c) => c.prereqs.map((p) => `${p}->${c.code}`)).join(',');
    const lKey = hasse
      ? Object.entries(hasse.layers)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => `${k}=${v}`)
          .join(',')
      : '';
    const cycKey = (cycle ?? []).join('>');
    return `${cKey}::${eKey}::${lKey}::${cycKey}`;
  }, [courses, hasse?.hasse_edges, hasse?.layers, cycle]);

  // Reset inspector if the selected course disappeared (e.g., curriculum switched)
  useEffect(() => {
    if (selectedCode && !courseMap.has(selectedCode)) {
      setSelectedCode(null);
    }
  }, [courseMap, selectedCode]);

  const focusNode = useCallback((code: string) => {
    const cy = cyRef.current;
    if (!cy) return;
    const node = cy.getElementById(code);
    if (node.empty()) {
      // Môn rời đang ẩn: hiện ra, rồi tìm lại khi sơ đồ dựng xong.
      pendingFocus.current = code;
      setShowLoose(true);
      return;
    }
    setSelectedCode(code);
    highlight(cy, node);
    cy.resize();
    stopFit.current();
    cy.animate({
      center: { eles: node },
      zoom: Math.max(cy.zoom(), 0.95),
      duration: 240,
      easing: 'ease-out-cubic',
    });
  }, []);

  useEffect(() => {
    if (focusedCode && focusedSeq > 0) {
      focusNode(focusedCode);
    }
  }, [focusedCode, focusedSeq, focusNode]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const color = GRAPH_COLORS[theme];
    const shown = hideLoose ? courses.filter((c) => connected.has(c.code)) : courses;
    const positions = hasseLayout(
      shown.map((c) => c.code),
      (code) => hasse?.layers[code] ?? Math.max(0, (courseMap.get(code)?.recommended_term ?? 1) - 1),
      edges,
      Math.min(2.2, Math.max(0.6, el.clientWidth / Math.max(1, el.clientHeight))),
    );

    const elements: cytoscape.ElementDefinition[] = shown.map((c) => ({
      data: {
        id: c.code,
        label: truncateLabel(c.name, 30),
        status: cycleNodeSet.has(c.code) ? 'cycle' : (hasse?.status[c.code] ?? 'locked'),
        elective: c.elective_group ? 'yes' : 'no',
      },
      position: positions.get(c.code),
    }));

    edges.forEach(([u, v], idx) => {
      if (!courseMap.has(u) || !courseMap.has(v)) return;
      const inCycle = cycleEdgeSet.has(`${u}->${v}`);
      elements.push({
        data: {
          id: `e_${idx}_${u}_${v}`,
          source: u,
          target: v,
          edgeKind: inCycle ? 'cycle' : 'hasse',
        },
      });
    });

    // Tên tầng đứng trên các cột của tầng đó.
    const columns = new Map<string, { layer: number; xs: number[] }>();
    for (const c of shown) {
      const layer = hasse?.layers[c.code] ?? 0;
      const name = connected.has(c.code) ? `Tầng ${layer + 1}` : 'Không ràng buộc';
      const column = columns.get(name) ?? { layer, xs: [] };
      column.xs.push(positions.get(c.code)!.x);
      columns.set(name, column);
    }
    const topY = Math.min(0, ...[...positions.values()].map((p) => p.y));
    if (hasse && !cycle) {
      for (const [name, { xs }] of columns) {
        elements.push({
          data: { id: `layer:${name}`, label: name },
          classes: 'layer',
          position: { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: topY - 38 },
          selectable: false,
          grabbable: false,
        });
      }
    }

    const cy = cytoscape({
      container: el,
      elements,
      autoungrabify: true,
      layout: { name: 'preset', fit: false },
      minZoom: 0.22,
      maxZoom: 2.5,
      wheelSensitivity: 0.25,
      style: [
        {
          selector: 'node',
          style: {
            shape: 'round-rectangle',
            'corner-radius': '4',
            width: NODE_WIDTH,
            height: NODE_HEIGHT,
            label: 'data(label)',
            'text-valign': 'center',
            'text-halign': 'center',
            'font-family': GRAPH_FONT,
            'font-size': 12.5,
            'font-weight': 500,
            'border-width': 1.5,
            'background-color': color.paper,
            'border-color': color.faint,
            color: color.soft,
            'transition-property': 'opacity, border-color, background-color',
            'transition-duration': 120,
          },
        },
        {
          selector: 'node[status = "completed"]',
          style: { 'background-color': color.done, 'border-color': color.done, color: color.onDone },
        },
        {
          selector: 'node[status = "eligible"]',
          style: { 'border-color': color.open, color: color.ink },
        },
        {
          selector: 'node[elective = "yes"]',
          style: { 'border-style': 'dashed' },
        },
        {
          selector: 'node[status = "cycle"]',
          style: { 'background-color': color.redTint, 'border-color': color.red, color: color.ink, 'border-width': 2.5 },
        },
        {
          selector: 'node.layer',
          style: {
            width: 1,
            height: 1,
            'background-opacity': 0,
            'border-width': 0,
            'font-size': 14,
            'font-weight': 700,
            color: color.ink,
            events: 'no',
          },
        },
        {
          selector: 'edge',
          style: {
            width: 1.3,
            // Sơ đồ có chu trình thì cạnh có thể đi ngược, nên để Cytoscape tự chọn đầu cạnh.
            ...(cycle
              ? { 'curve-style': 'bezier' as const }
              : { 'curve-style': 'straight' as const, 'source-endpoint': '50% 0', 'target-endpoint': '-50% 0' }),
            'target-arrow-shape': 'triangle',
            'arrow-scale': 0.75,
            'line-color': color.line,
            'target-arrow-color': color.line,
            'transition-property': 'opacity, line-color, target-arrow-color',
            'transition-duration': 120,
          },
        },
        {
          selector: 'edge[edgeKind = "cycle"]',
          style: { width: 2.8, 'line-color': color.red, 'target-arrow-color': color.red },
        },
        { selector: '.dim-done', style: { opacity: 0.22 } },
        { selector: '.faded', style: { opacity: 0.2 } },
        {
          selector: 'node.hl-pre',
          style: { 'background-color': color.preTint, 'border-color': color.pre, 'border-width': 2, color: color.ink, opacity: 1 },
        },
        {
          selector: 'edge.hl-pre',
          style: { 'line-color': color.pre, 'target-arrow-color': color.pre, width: 2.2, opacity: 1, 'z-index': 10 },
        },
        {
          selector: 'node.hl-post',
          style: { 'background-color': color.postTint, 'border-color': color.post, 'border-width': 2, color: color.ink, opacity: 1 },
        },
        {
          selector: 'edge.hl-post',
          style: { 'line-color': color.post, 'target-arrow-color': color.post, width: 2.2, opacity: 1, 'z-index': 10 },
        },
        {
          selector: 'node.hl-self',
          style: { 'border-width': 3.5, 'border-color': color.ink, 'border-style': 'solid', opacity: 1, 'z-index': 20 },
        },
      ],
    });
    stopFit.current = fitWhenShown(cy, el);
    // Canvas không tự vẽ lại khi phông chữ tải xong.
    let disposed = false;
    void document.fonts?.load(`500 12px ${GRAPH_FONT}`, 'Tiếng Việt').then(() => {
      if (!disposed) cy.style().update();
    });

    const clearHighlight = () => {
      cy.elements().removeClass('faded hl-pre hl-post hl-self');
    };

    cy.on('tap', 'node', (evt) => {
      const id = String(evt.target.id());
      setSelectedCode(id);
      if (!cycle) {
        onToggleRef.current(id);
      }
    });

    cy.on('tap', (evt) => {
      if (evt.target === cy) {
        clearHighlight();
        setSelectedCode(null);
      }
    });

    cy.on('mouseover', 'node', (evt) => {
      el.style.cursor = 'pointer';
      setSelectedCode(String(evt.target.id()));
      highlight(cy, evt.target);
    });

    cy.on('mouseout', 'node', () => {
      el.style.cursor = '';
      clearHighlight();
    });

    cyRef.current = cy;
    if (pendingFocus.current) {
      focusNode(pendingFocus.current);
      pendingFocus.current = null;
    }
    return () => {
      disposed = true;
      stopFit.current();
      cy.destroy();
      cyRef.current = null;
    };
    // Intentionally rebuild Cytoscape only on topology or theme changes to preserve pan/zoom on status clicks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topologyKey, theme, hideLoose]);

  // Patch node completed/eligible/locked states and dimCompleted in-place without resetting pan & zoom.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.batch(() => {
      cy.nodes().not('.layer').forEach((node) => {
        const id = String(node.id());
        const nextStatus = cycleNodeSet.has(id) ? 'cycle' : (hasse?.status[id] ?? 'locked');
        if (node.data('status') !== nextStatus) {
          node.data('status', nextStatus);
        }
        node.toggleClass('dim-done', dimCompleted && nextStatus === 'completed');
      });
      cy.edges().forEach((edge) => {
        const srcDone = edge.source().data('status') === 'completed';
        const tgtDone = edge.target().data('status') === 'completed';
        edge.toggleClass('dim-done', dimCompleted && (srcDone || tgtDone));
      });
    });
  }, [hasse?.status, cycleNodeSet, dimCompleted]);

  const selectedCourse = selectedCode ? (courseMap.get(selectedCode) ?? null) : null;
  const selectedStatus = selectedCode
    ? cycleNodeSet.has(selectedCode)
      ? 'cycle'
      : (hasse?.status[selectedCode] ?? 'locked')
    : 'locked';

  const layerCount = hasse ? Math.max(0, ...Object.values(hasse.layers)) + 1 : 0;

  const removedCount = hasse ? rawPrereqCount - hasse.hasse_edges.length : 0;
  const courseButton = (code: string, known: boolean) => (
    <button
      key={code}
      type="button"
      onClick={() => focusNode(code)}
      disabled={!known}
      title={courseMap.get(code)?.name}
      className="link code text-[var(--ink)]"
    >
      {code}
      {hasse?.status[code] === 'completed' && ' (đã học)'}
    </button>
  );

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-2 border-b border-[var(--rule)]">
        <h2 className="title">
          Sơ đồ Hasse{' '}
          {hasse && (
            <span className="small muted font-normal num">
              {hasse.hasse_edges.length} quan hệ tiên quyết, {layerCount} tầng
              {removedCount > 0 && `, đã lược ${removedCount} quan hệ bắc cầu`}
            </span>
          )}
        </h2>
        <div className="legend">
          <span><i className="key key-done" /> Đã học</span>
          <span><i className="key key-open" /> Học được</span>
          <span><i className="key" /> Còn khóa</span>
          <span><i className="key key-elective" /> Tự chọn</span>
          {looseCount > 0 && looseCount < courses.length && (
            <Toggle pressed={showLoose} onToggle={() => setShowLoose((v) => !v)}>
              Cả {looseCount} môn không ràng buộc
            </Toggle>
          )}
          <Toggle pressed={dimCompleted} onToggle={() => setDimCompleted((v) => !v)}>Làm mờ môn đã học</Toggle>
        </div>
      </div>

      <div className="relative flex-1 min-h-0 overflow-hidden">
        <div ref={containerRef} className="sheet h-full w-full" />
        <GraphTools cyRef={cyRef} onReset={() => cyRef.current?.elements().removeClass('faded hl-pre hl-post hl-self')} />
      </div>

      {/* Chiều cao cố định, để sơ đồ không bị xô khi rê qua các môn. */}
      <div className="shrink-0 min-h-[88px] px-4 py-3 border-t border-[var(--rule)] flex items-center gap-4">
        {!selectedCourse ? (
          <p className="legend">
            <span className="max-lg:hidden">
              Rê chuột vào một môn để thấy <i className="key key-pre" /> môn phải học trước và{' '}
              <i className="key key-post" /> môn nó mở ra.
            </span>
            {!cycle && <span>Bấm vào môn để đánh dấu đã học.</span>}
          </p>
        ) : (
          <>
            <div className="flex-1 min-w-0">
              <p className="flex flex-wrap items-baseline gap-x-3">
                <span className="title">{selectedCourse.name}</span>
                <span className="code">{selectedCourse.code}</span>
                {selectedStatus === 'cycle' && <span className="small text-[var(--red)] font-semibold">Nằm trong chu trình</span>}
              </p>
              <p className="small muted">
                {[
                  `${selectedCourse.credits} tín chỉ`,
                  parityLabel(selectedCourse.parity).toLowerCase(),
                  selectedCourse.recommended_term != null && `kế hoạch chuẩn xếp ở kỳ ${selectedCourse.recommended_term}`,
                  selectedCourse.elective_group && `tự chọn ${groupLabel(selectedCourse.elective_group)}`,
                  selectedCourse.skills.length > 0 && `kỹ năng: ${selectedCourse.skills.slice(0, 4).map(formatSkill).join(', ')}`,
                ].filter(Boolean).join('; ')}
              </p>
              <p className="small flex flex-wrap gap-x-3">
                <span className="muted">{selectedCourse.prereqs.length > 0 ? 'Phải học trước:' : 'Không cần học trước môn nào'}</span>
                {selectedCourse.prereqs.map((p) => courseButton(p, courseMap.has(p)))}
                {selectedCourse.coreqs.length > 0 && <span className="muted">Song hành:</span>}
                {selectedCourse.coreqs.map((q) => courseButton(q, courseMap.has(q)))}
              </p>
            </div>
            {!cycle && (
              <button
                type="button"
                onClick={() => onTogglePassed(selectedCourse.code)}
                className={`btn max-sm:hidden ${selectedStatus === 'completed' ? '' : 'btn-main'}`}
              >
                {selectedStatus === 'completed' ? 'Bỏ đánh dấu' : 'Đánh dấu đã học'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                cyRef.current?.elements().removeClass('faded hl-pre hl-post hl-self');
                setSelectedCode(null);
              }}
              className="icon-btn"
              aria-label="Đóng chi tiết học phần"
            >
              <X size={17} />
            </button>
          </>
        )}
      </div>
    </>
  );
}
