import { useEffect, useMemo, useRef, useState } from 'react';
import cytoscape, { type Core } from 'cytoscape';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import type { CourseItem, HasseResponse } from './client';
import { hasseLayout } from './hasseLayout';

interface HasseViewProps {
  courses: CourseItem[];
  hasse: HasseResponse | null;
  cycle: string[] | null;
  theme: 'dark' | 'light';
  onTogglePassed: (code: string) => void;
}

export function HasseView({
  courses,
  hasse,
  cycle,
  theme,
  onTogglePassed,
}: HasseViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<Core | null>(null);
  const onToggleRef = useRef(onTogglePassed);
  onToggleRef.current = onTogglePassed;
  const [selectedCode, setSelectedCode] = useState<string | null>(null);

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

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const isDark = theme === 'dark';
    // Use Hasse reduced edges when valid, or raw prereq edges when visualizing a cycle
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
        label: `${c.code}\n${c.credits} TC`,
        status: cycleNodeSet.has(c.code) ? 'cycle' : hasse?.status[c.code] ?? 'locked',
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
      layout: { name: 'preset', fit: true, padding: 28 },
      minZoom: 0.25,
      maxZoom: 2.5,
      wheelSensitivity: 0.25,
      style: [
        {
          selector: 'node',
          style: {
            shape: 'round-rectangle',
            width: 112,
            height: 44,
            label: 'data(label)',
            'text-wrap': 'wrap',
            'text-valign': 'center',
            'text-halign': 'center',
            'font-size': 11,
            'font-weight': 600,
            'border-width': 2,
            color: isDark ? '#edf1fc' : '#1a1a2e',
          },
        },
        {
          selector: 'node[status = "completed"]',
          style: {
            'background-color': isDark ? '#14532d' : '#dcfce7',
            'border-color': '#22c55e',
            color: isDark ? '#bbf7d0' : '#14532d',
          },
        },
        {
          selector: 'node[status = "eligible"]',
          style: {
            'background-color': isDark ? '#1e3a8a' : '#dbeafe',
            'border-color': '#3b82f6',
            color: isDark ? '#bfdbfe' : '#1e3a8a',
          },
        },
        {
          selector: 'node[status = "locked"]',
          style: {
            'background-color': isDark ? '#19233a' : '#f1f5f9',
            'border-color': isDark ? '#334155' : '#94a3b8',
            color: isDark ? '#a5b2cb' : '#475569',
          },
        },
        {
          selector: 'node[status = "cycle"]',
          style: {
            'background-color': isDark ? '#7f1d1d' : '#fee2e2',
            'border-color': '#ef4444',
            color: isDark ? '#fecaca' : '#991b1b',
            'border-width': 3,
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
            width: 1.7,
            'curve-style': 'bezier',
            'target-arrow-shape': 'triangle',
            'arrow-scale': 0.85,
            'line-color': isDark ? '#475569' : '#94a3b8',
            'target-arrow-color': isDark ? '#475569' : '#94a3b8',
          },
        },
        {
          selector: 'edge[edgeKind = "cycle"]',
          style: {
            width: 3,
            'line-color': '#ef4444',
            'target-arrow-color': '#ef4444',
          },
        },
      ],
    });

    cy.on('tap', 'node', (evt) => {
      const id = String(evt.target.id());
      setSelectedCode(id);
      if (!cycle) {
        onToggleRef.current(id);
      }
    });

    cy.on('mouseover', 'node', (evt) => {
      setSelectedCode(String(evt.target.id()));
    });

    cyRef.current = cy;
    return () => {
      cy.destroy();
      cyRef.current = null;
    };
    // Intentionally rebuild Cytoscape only on topology or theme changes to preserve pan/zoom on status clicks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topologyKey, theme]);

  // Patch node completed/eligible/locked states in-place without resetting pan & zoom!
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || !hasse) return;
    cy.batch(() => {
      cy.nodes().forEach((node) => {
        const id = String(node.id());
        const nextStatus = cycleNodeSet.has(id) ? 'cycle' : (hasse.status[id] ?? 'locked');
        if (node.data('status') !== nextStatus) {
          node.data('status', nextStatus);
        }
      });
    });
  }, [hasse?.status, cycleNodeSet]);

  const selectedCourse = selectedCode ? courseMap.get(selectedCode) ?? null : null;

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="editor-toolbar justify-between flex-wrap">
        <div className="flex items-center gap-3 text-xs flex-wrap">
          <span className="font-semibold text-[var(--text-primary)]">
            Biểu đồ Hasse (Rút gọn bắc cầu)
          </span>
          {hasse && (
            <span className="exercise-chip">
              {hasse.hasse_edges.length}/{rawPrereqCount} cạnh tối giản ·{' '}
              {Math.max(0, ...Object.values(hasse.layers)) + 1} tầng
            </span>
          )}
          <div className="flex items-center gap-2.5 text-[11px] text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" /> Đã học
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-xs bg-blue-500 inline-block" /> Đủ ĐK
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-xs bg-slate-500 inline-block" /> Chưa đủ ĐK
            </span>
            <span className="opacity-75 hidden sm:inline">· Bấm nút môn để bật/tắt Đã học</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="viz-tool"
            onClick={() => cyRef.current?.zoom(cyRef.current.zoom() * 1.2)}
            title="Phóng to"
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            className="viz-tool"
            onClick={() => cyRef.current?.zoom(cyRef.current.zoom() * 0.82)}
            title="Thu nhỏ"
          >
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            className="viz-tool"
            onClick={() => cyRef.current?.fit(undefined, 28)}
            title="Vừa khung nhìn"
          >
            <Maximize2 size={14} />
            <span>Vừa khung</span>
          </button>
        </div>
      </div>

      <div ref={containerRef} className="flex-1 min-h-[360px] w-full bg-[var(--bg-primary)]" />

      {selectedCourse && (
        <div className="px-3.5 py-2 border-t border-[var(--border)] bg-[var(--bg-secondary)] text-xs flex flex-wrap items-center gap-x-4 gap-y-1">
          <strong className="text-[var(--accent)]">
            {selectedCourse.code} — {selectedCourse.name}
          </strong>
          <span>{selectedCourse.credits} TC</span>
          <span>
            Tiên quyết:{' '}
            {selectedCourse.prereqs.length > 0 ? selectedCourse.prereqs.join(', ') : 'Không'}
          </span>
          {selectedCourse.coreqs.length > 0 && (
            <span>Song hành: {selectedCourse.coreqs.join(', ')}</span>
          )}
          {selectedCourse.elective_group && (
            <span className="exercise-chip">Tự chọn: {selectedCourse.elective_group}</span>
          )}
          {selectedCourse.skills.length > 0 && (
            <span className="text-[var(--text-secondary)]">
              Kỹ năng: {selectedCourse.skills.join(', ')}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
