import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import cytoscape, { type Core } from 'cytoscape';
import {
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  Lock,
  Maximize2,
  AlertOctagon,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { CourseItem, HasseResponse } from './client';
import { formatSkill, parityLabel, truncateLabel } from './formatters';
import { hasseLayout } from './hasseLayout';

interface HasseViewProps {
  courses: CourseItem[];
  hasse: HasseResponse | null;
  cycle: string[] | null;
  theme: 'dark' | 'light';
  onTogglePassed: (code: string) => void;
  focusedCode?: string | null;
  focusedSeq?: number;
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

  const courseMap = useMemo(() => {
    const m = new Map<string, CourseItem>();
    for (const c of courses) m.set(c.code, c);
    return m;
  }, [courses]);

  const rawPrereqCount = useMemo(
    () => courses.reduce((acc, c) => acc + c.prereqs.length, 0),
    [courses],
  );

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
    if (!node || node.empty()) return;
    setSelectedCode(code);
    cy.elements().removeClass('faded hl-pre hl-post hl-self');
    const preds = node.predecessors();
    const succs = node.successors();
    cy.elements().not(node).not(preds).not(succs).addClass('faded');
    preds.addClass('hl-pre');
    succs.addClass('hl-post');
    node.addClass('hl-self');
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

    const isDark = theme === 'dark';
    const edgesToRender: Array<[string, string]> = hasse
      ? hasse.hasse_edges
      : courses.flatMap((c) => c.prereqs.map((p): [string, string] => [p, c.code]));
    const positions = hasseLayout(
      courses.map((c) => c.code),
      (code) => hasse?.layers[code] ?? Math.max(0, (courseMap.get(code)?.recommended_term ?? 1) - 1),
      edgesToRender,
    );

    const elements: cytoscape.ElementDefinition[] = courses.map((c) => ({
      data: {
        id: c.code,
        label: `${c.code} · ${c.credits} TC\n${truncateLabel(c.name, 18)}`,
        status: cycleNodeSet.has(c.code) ? 'cycle' : (hasse?.status[c.code] ?? 'locked'),
        elective: c.elective_group ? 'yes' : 'no',
      },
      position: positions.get(c.code),
    }));

    edgesToRender.forEach(([u, v], idx) => {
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

    const cy = cytoscape({
      container: el,
      elements,
      layout: { name: 'preset', fit: true, padding: 36 },
      minZoom: 0.22,
      maxZoom: 2.5,
      wheelSensitivity: 0.25,
      style: [
        {
          selector: 'node',
          style: {
            shape: 'round-rectangle',
            width: 134,
            height: 48,
            label: 'data(label)',
            'text-wrap': 'wrap',
            'text-max-width': '122px',
            'text-valign': 'center',
            'text-halign': 'center',
            'font-family': '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            'font-size': 10,
            'font-weight': 600,
            'line-height': 1.32,
            'border-width': 1.8,
            color: isDark ? '#edf1fc' : '#1a1a2e',
            'transition-property': 'opacity, border-color, border-width, background-color',
            'transition-duration': 140,
          },
        },
        {
          selector: 'node[status = "completed"]',
          style: {
            'background-color': isDark ? '#0f3d24' : '#dcfce7',
            'border-color': isDark ? '#22c55e' : '#16a34a',
            color: isDark ? '#bbf7d0' : '#14532d',
          },
        },
        {
          selector: 'node[status = "eligible"]',
          style: {
            'background-color': isDark ? '#172554' : '#dbeafe',
            'border-color': isDark ? '#60a5fa' : '#2563eb',
            color: isDark ? '#dbeafe' : '#1e3a8a',
          },
        },
        {
          selector: 'node[status = "locked"]',
          style: {
            'background-color': isDark ? '#162036' : '#ffffff',
            'border-color': isDark ? '#334155' : '#cbd5e1',
            color: isDark ? '#94a3b8' : '#475569',
          },
        },
        {
          selector: 'node[status = "cycle"]',
          style: {
            'background-color': isDark ? '#7f1d1d' : '#fee2e2',
            'border-color': '#ef4444',
            color: isDark ? '#fecaca' : '#991b1b',
            'border-width': 2.8,
          },
        },
        {
          selector: 'node[elective = "yes"]',
          style: {
            'border-style': 'dashed',
          },
        },
        {
          selector: 'edge',
          style: {
            width: 1.5,
            'curve-style': 'bezier',
            'target-arrow-shape': 'triangle',
            'arrow-scale': 0.8,
            'line-color': isDark ? '#3f4f6b' : '#94a3b8',
            'target-arrow-color': isDark ? '#3f4f6b' : '#94a3b8',
            opacity: 0.78,
            'transition-property': 'opacity, line-color, target-arrow-color, width',
            'transition-duration': 140,
          },
        },
        {
          selector: 'edge[edgeKind = "cycle"]',
          style: {
            width: 2.8,
            'line-color': '#ef4444',
            'target-arrow-color': '#ef4444',
            opacity: 1,
          },
        },
        {
          selector: '.dim-done',
          style: {
            opacity: 0.24,
          },
        },
        {
          selector: '.faded',
          style: {
            opacity: 0.16,
          },
        },
        {
          selector: 'node.hl-pre',
          style: {
            'border-color': isDark ? '#fbbf24' : '#d97706',
            'border-width': 2.4,
            opacity: 1,
          },
        },
        {
          selector: 'edge.hl-pre',
          style: {
            'line-color': isDark ? '#fbbf24' : '#d97706',
            'target-arrow-color': isDark ? '#fbbf24' : '#d97706',
            width: 2.4,
            opacity: 1,
            'z-index': 10,
          },
        },
        {
          selector: 'node.hl-post',
          style: {
            'border-color': isDark ? '#a398ff' : '#6557d9',
            'border-width': 2.4,
            opacity: 1,
          },
        },
        {
          selector: 'edge.hl-post',
          style: {
            'line-color': isDark ? '#a398ff' : '#6557d9',
            'target-arrow-color': isDark ? '#a398ff' : '#6557d9',
            width: 2.4,
            opacity: 1,
            'z-index': 10,
          },
        },
        {
          selector: 'node.hl-self',
          style: {
            'border-width': 3.2,
            'border-color': isDark ? '#c4b5fd' : '#4f46e5',
            opacity: 1,
            'z-index': 20,
          },
        },
      ],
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
      const node = evt.target;
      setSelectedCode(String(node.id()));
      const preds = node.predecessors();
      const succs = node.successors();
      cy.batch(() => {
        clearHighlight();
        cy.elements().not(node).not(preds).not(succs).addClass('faded');
        preds.addClass('hl-pre');
        succs.addClass('hl-post');
        node.addClass('hl-self');
      });
    });

    cy.on('mouseout', 'node', () => {
      el.style.cursor = '';
      clearHighlight();
    });

    cyRef.current = cy;
    return () => {
      cy.destroy();
      cyRef.current = null;
    };
    // Intentionally rebuild Cytoscape only on topology or theme changes to preserve pan/zoom on status clicks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topologyKey, theme]);

  // Patch node completed/eligible/locked states and dimCompleted in-place without resetting pan & zoom.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.batch(() => {
      cy.nodes().forEach((node) => {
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

  return (
    <div className="flex flex-col h-full min-h-0 relative">
      {/* Top toolbar */}
      <div className="px-3.5 py-2.5 border-b border-[var(--border)] bg-[var(--bg-panel)] flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-2.5 text-xs flex-wrap">
          <span className="font-semibold text-[var(--text-primary)] text-[13px]">
            Biểu đồ tiên quyết (Hasse)
          </span>
          {hasse && (
            <span className="cp-num inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-[var(--cp-accent-soft)] text-[var(--accent)]">
              {hasse.hasse_edges.length}/{rawPrereqCount} cạnh · {layerCount} tầng
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2.5 text-[11px] text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> Đã học
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-blue-500 inline-block" /> Đủ ĐK
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm border border-slate-400 bg-slate-200 dark:bg-slate-700 inline-block" /> Khóa
            </span>
            <span className="hidden xl:inline-flex items-center gap-1.5">
              <span className="w-3 h-2.5 rounded-sm border border-dashed border-slate-400 inline-block" /> Tự chọn
            </span>
          </div>

          <button
            type="button"
            aria-pressed={dimCompleted}
            onClick={() => setDimCompleted((v) => !v)}
            className="cp-btn-secondary h-7 px-2.5 text-[11px]"
            title="Làm mờ các môn đã hoàn thành để tập trung vào môn còn lại"
          >
            {dimCompleted ? <Eye size={13} /> : <EyeOff size={13} />}
            <span>{dimCompleted ? 'Hiện rõ đã học' : 'Làm mờ đã học'}</span>
          </button>
        </div>
      </div>

      {/* Graph Canvas */}
      <div className="relative flex-1 min-h-[380px] w-full overflow-hidden">
        <div ref={containerRef} className="cp-canvas h-full w-full" />

        {/* Subtle interactive hint when inspector is closed */}
        {!selectedCourse && (
          <div className="pointer-events-none absolute left-3 bottom-3 cp-float-bar rounded-full px-3 py-1.5 text-[11px] text-[var(--text-secondary)] hidden sm:flex items-center gap-2">
            <span>Di chuột lên môn để xem chuỗi tiên quyết</span>
            <span className="opacity-40">·</span>
            <span>Bấm để đánh dấu đã học</span>
          </div>
        )}

        {/* Floating Zoom Controls */}
        <div className="absolute right-3 bottom-3 cp-float-bar rounded-xl p-1 flex items-center gap-0.5 z-10">
          <button
            type="button"
            className="w-7 h-7 rounded-lg grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition-colors"
            onClick={() => cyRef.current?.zoom({ level: cyRef.current.zoom() * 1.22, renderedPosition: { x: (containerRef.current?.clientWidth ?? 0) / 2, y: (containerRef.current?.clientHeight ?? 0) / 2 } })}
            title="Phóng to"
            aria-label="Phóng to"
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            className="w-7 h-7 rounded-lg grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition-colors"
            onClick={() => cyRef.current?.zoom({ level: cyRef.current.zoom() * 0.82, renderedPosition: { x: (containerRef.current?.clientWidth ?? 0) / 2, y: (containerRef.current?.clientHeight ?? 0) / 2 } })}
            title="Thu nhỏ"
            aria-label="Thu nhỏ"
          >
            <ZoomOut size={14} />
          </button>
          <span className="w-px h-4 bg-[var(--border)] mx-0.5" aria-hidden="true" />
          <button
            type="button"
            className="h-7 px-2 rounded-lg inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition-colors"
            onClick={() => {
              cyRef.current?.elements().removeClass('faded hl-pre hl-post hl-self');
              cyRef.current?.animate({ fit: { eles: cyRef.current.elements(), padding: 36 }, duration: 220 });
            }}
            title="Vừa khung nhìn"
          >
            <Maximize2 size={12} />
            <span>Vừa khung</span>
          </button>
        </div>
      </div>

      {/* Course Inspector Dock */}
      {selectedCourse && (
        <div className="cp-slide-up border-t border-[var(--border)] bg-[var(--bg-panel)] px-4 py-3 text-xs shrink-0">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="min-w-0 flex-1 flex flex-col gap-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                {selectedStatus === 'completed' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                    <CheckCircle2 size={11} /> Đã học
                  </span>
                )}
                {selectedStatus === 'eligible' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-500/30">
                    <Circle size={11} /> Đủ điều kiện
                  </span>
                )}
                {selectedStatus === 'locked' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[var(--bg-secondary)] text-[var(--text-secondary)] border border-[var(--border)]">
                    <Lock size={11} /> Chưa đủ điều kiện
                  </span>
                )}
                {selectedStatus === 'cycle' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-red-500/15 text-red-700 dark:text-red-300 border border-red-500/35">
                    <AlertOctagon size={11} /> Nằm trong chu trình
                  </span>
                )}
                <span className="font-mono font-bold text-[var(--accent)]">{selectedCourse.code}</span>
                <span className="font-semibold text-[var(--text-primary)]">{selectedCourse.name}</span>
                <span className="cp-num text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
                  {selectedCourse.credits} TC
                </span>
                {selectedCourse.recommended_term != null && (
                  <span className="cp-num text-[11px] text-[var(--text-secondary)]">
                    · Gợi ý HK {selectedCourse.recommended_term}
                  </span>
                )}
                <span className="text-[11px] text-[var(--text-secondary)]">
                  · {parityLabel(selectedCourse.parity)}
                </span>
                {selectedCourse.elective_group && (
                  <span className="text-[10.5px] px-1.5 py-0.5 rounded border border-dashed border-[var(--cp-accent-border)] text-[var(--accent)] bg-[var(--cp-accent-soft)]">
                    Tự chọn: {selectedCourse.elective_group}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-x-4 gap-y-1.5 flex-wrap text-[11.5px]">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[var(--text-secondary)] font-medium">Tiên quyết:</span>
                  {selectedCourse.prereqs.length === 0 ? (
                    <span className="text-[var(--text-secondary)]">Không có</span>
                  ) : (
                    selectedCourse.prereqs.map((p) => {
                      const done = hasse?.status[p] === 'completed';
                      return (
                        <button
                          key={p}
                          type="button"
                          onClick={() => focusNode(p)}
                          title={`Xem ${p} trên biểu đồ${done ? ' (đã học)' : ''}`}
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[10.5px] border transition-colors ${
                            done
                              ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                              : 'bg-amber-500/10 border-amber-500/35 text-amber-800 dark:text-amber-300 hover:border-amber-500'
                          }`}
                        >
                          {done && <CheckCircle2 size={10} />}
                          {p}
                        </button>
                      );
                    })
                  )}
                </div>

                {selectedCourse.coreqs.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[var(--text-secondary)] font-medium">Song hành:</span>
                    {selectedCourse.coreqs.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => focusNode(q)}
                        className="px-1.5 py-0.5 rounded font-mono text-[10.5px] border border-[var(--border)] bg-[var(--bg-secondary)] hover:border-[var(--accent)]"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                )}

                {selectedCourse.skills.length > 0 && (
                  <div className="flex items-center gap-1 flex-wrap">
                    <span className="text-[var(--text-secondary)] font-medium">Kỹ năng:</span>
                    {selectedCourse.skills.slice(0, 5).map((sk) => (
                      <span
                        key={sk}
                        className="px-1.5 py-0.5 rounded text-[10.5px] bg-[var(--bg-secondary)] text-[var(--text-secondary)]"
                      >
                        {formatSkill(sk)}
                      </span>
                    ))}
                    {selectedCourse.skills.length > 5 && (
                      <span className="text-[10.5px] text-[var(--text-secondary)]">
                        +{selectedCourse.skills.length - 5}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {!cycle && (
                <button
                  type="button"
                  onClick={() => onTogglePassed(selectedCourse.code)}
                  className={
                    selectedStatus === 'completed'
                      ? 'cp-btn-secondary h-8 text-emerald-700 dark:text-emerald-300 border-emerald-500/40 bg-emerald-500/10'
                      : 'cp-btn-primary h-8'
                  }
                >
                  <CheckCircle2 size={14} />
                  <span>{selectedStatus === 'completed' ? 'Bỏ đánh dấu đã học' : 'Đánh dấu đã học'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  cyRef.current?.elements().removeClass('faded hl-pre hl-post hl-self');
                  setSelectedCode(null);
                }}
                className="cp-btn-secondary w-8 h-8 p-0"
                aria-label="Đóng chi tiết học phần"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
