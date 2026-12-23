import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Circle,
  Crosshair,
  Download,
  FileSpreadsheet,
  Lock,
  Network,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  apiClient,
  formatApiError,
  type CurriculumDetail,
  type CurriculumSummary,
  type HasseResponse,
  type TranscriptResponse,
  type UserInfo,
} from './client';
import { HasseView } from './HasseView';
import { coursesThroughTerm, SAMPLE_CSV, standardPlanTerms, transcriptTemplate } from './workspaceStorage';

type StatusFilter = 'all' | 'completed' | 'eligible' | 'locked';

interface CurriculumTabProps {
  curricula: CurriculumSummary[];
  activeCurriculum: CurriculumDetail | null;
  hasse: HasseResponse | null;
  passed: string[];
  theme: 'dark' | 'light';
  user: UserInfo | null;
  onSelectCurriculum: (id: string) => void;
  onCustomValidated: (cur: CurriculumDetail, hasse: HasseResponse | null, cycle: string[] | null) => void;
  onCatalogChanged: (selectId?: string) => void;
  onTogglePassed: (code: string) => void;
  onSetPassed: (codes: string[]) => void;
  onGoToPlanner?: () => void;
  cycle: string[] | null;
}

export function CurriculumTab({
  curricula,
  activeCurriculum,
  hasse,
  passed,
  theme,
  user,
  onSelectCurriculum,
  onCustomValidated,
  onCatalogChanged,
  onTogglePassed,
  onSetPassed,
  onGoToPlanner,
  cycle,
}: CurriculumTabProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const staffFileRef = useRef<HTMLInputElement | null>(null);
  const transcriptRef = useRef<HTMLInputElement | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [openTool, setOpenTool] = useState<'none' | 'upload' | 'transcript'>('none');
  const [mobilePane, setMobilePane] = useState<'list' | 'graph'>('list');

  const [focused, setFocused] = useState<{ code: string | null; seq: number }>({ code: null, seq: 0 });

  const [uploadName, setUploadName] = useState('');
  const [uploadInstitution, setUploadInstitution] = useState('');
  const [uploadMsg, setUploadMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [uploading, setUploading] = useState(false);

  const [readingTranscript, setReadingTranscript] = useState(false);
  const [transcript, setTranscript] = useState<{ file: string; result: TranscriptResponse } | null>(null);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);

  useEffect(() => {
    setTranscript(null);
    setTranscriptError(null);
    setStatusFilter('all');
    setSearch('');
  }, [activeCurriculum?.id, activeCurriculum?.csv_content]);

  const passedSet = useMemo(() => new Set(passed), [passed]);
  const courses = activeCurriculum?.courses ?? [];

  const stats = useMemo(() => {
    let totalCredits = 0;
    let passedCredits = 0;
    let eligibleCredits = 0;
    let completedCount = 0;
    let eligibleCount = 0;
    let lockedCount = 0;
    for (const c of courses) {
      totalCredits += c.credits;
      const st = hasse?.status[c.code] ?? (passedSet.has(c.code) ? 'completed' : 'locked');
      if (st === 'completed') {
        completedCount += 1;
        passedCredits += c.credits;
      } else if (st === 'eligible') {
        eligibleCount += 1;
        eligibleCredits += c.credits;
      } else {
        lockedCount += 1;
      }
    }
    const pct = totalCredits > 0 ? Math.round((passedCredits / totalCredits) * 100) : 0;
    const eligiblePct = totalCredits > 0 ? Math.round((eligibleCredits / totalCredits) * 100) : 0;
    return {
      totalCredits,
      passedCredits,
      completedCount,
      eligibleCount,
      lockedCount,
      remainingCount: courses.length - completedCount,
      pct,
      eligiblePct,
    };
  }, [courses, hasse?.status, passedSet]);

  async function handleTranscript(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeCurriculum) return;
    setReadingTranscript(true);
    setTranscript(null);
    setTranscriptError(null);
    try {
      const result = await apiClient.importTranscript(
        activeCurriculum.id,
        file,
        activeCurriculum.id === 'custom' ? activeCurriculum.csv_content : null,
      );
      if (result.passed.length + result.failed.length + result.pending.length === 0) {
        setTranscriptError(`Không môn nào trong “${file.name}” thuộc chương trình đang mở. Bảng điểm giữ nguyên.`);
        return;
      }
      onSetPassed(result.passed);
      setTranscript({ file: file.name, result });
    } catch (err) {
      setTranscriptError(formatApiError(err));
    } finally {
      setReadingTranscript(false);
    }
  }

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>, saveToCatalog: boolean) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadMsg(null);
    const name = uploadName.trim() || file.name.replace(/\.(csv|xlsx)$/i, '');
    const inst = uploadInstitution.trim() || 'Tải lên cá nhân';
    try {
      if (saveToCatalog) {
        const created = await apiClient.createCurriculum(file, name, inst);
        setUploadMsg({ kind: 'ok', text: `Đã lưu CTĐT “${created.name}” vào danh mục chung.` });
        onCatalogChanged(created.id);
      } else {
        const res = await apiClient.validateUpload(file, name, inst);
        if (res.curriculum) {
          onCustomValidated(res.curriculum, res.hasse, res.cycle);
        }
        setUploadMsg({
          kind: res.valid ? 'ok' : 'err',
          text: res.message,
        });
      }
    } catch (err) {
      setUploadMsg({ kind: 'err', text: formatApiError(err) });
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  function downloadCsv(text: string, filename: string) {
    const url = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function handleDeleteCurriculum(id: string) {
    if (!window.confirm('Xóa CTĐT này khỏi danh mục?')) return;
    try {
      await apiClient.deleteCurriculum(id);
      setUploadMsg({ kind: 'ok', text: 'Đã xóa CTĐT tùy chỉnh khỏi danh mục.' });
      onCatalogChanged('vju_cse');
    } catch (err) {
      setUploadMsg({ kind: 'err', text: formatApiError(err) });
    }
  }

  const filteredCourses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return courses.filter((c) => {
      const st = hasse?.status[c.code] ?? (passedSet.has(c.code) ? 'completed' : 'locked');
      if (statusFilter !== 'all' && st !== statusFilter) return false;
      if (!q) return true;
      return c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q);
    });
  }, [courses, hasse?.status, passedSet, search, statusFilter]);

  const maxTerm = standardPlanTerms(courses);
  const activeSummary = curricula.find((c) => c.id === activeCurriculum?.id);

  function locateInGraph(code: string) {
    setFocused((prev) => ({ code, seq: prev.seq + 1 }));
    setMobilePane('graph');
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col p-3 gap-2.5 overflow-hidden">
      {/* Mobile switcher */}
      <div className="lg:hidden flex justify-center shrink-0">
        <div className="cp-segment w-full grid grid-cols-2">
          <button
            type="button"
            aria-pressed={mobilePane === 'list'}
            onClick={() => setMobilePane('list')}
          >
            <BookOpen size={14} />
            <span>Học phần ({courses.length})</span>
          </button>
          <button
            type="button"
            aria-pressed={mobilePane === 'graph'}
            onClick={() => setMobilePane('graph')}
          >
            <Network size={14} />
            <span>Biểu đồ Hasse</span>
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[400px_1fr] gap-3 overflow-hidden">
        {/* Left panel: Catalog, Progress, Import tools & Course checklist */}
        <aside
          className={`cp-pane ${mobilePane === 'graph' ? 'hidden lg:flex' : 'flex'}`}
        >
          {/* Curriculum selector + progress */}
          <div className="p-3.5 border-b border-[var(--border)] flex flex-col gap-3 shrink-0">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="cp-curriculum-select"
                  className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5"
                >
                  <BookOpen size={14} className="text-[var(--accent)]" />
                  <span>Chương trình đào tạo</span>
                </label>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-[var(--text-secondary)] cp-num">
                    {curricula.length} CTĐT
                  </span>
                  {activeSummary && !activeSummary.is_builtin && user?.role === 'staff' && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteCurriculum(activeSummary.id)}
                      className="w-6 h-6 rounded-md grid place-items-center text-red-600 dark:text-red-400 hover:bg-red-500/10"
                      title="Xóa CTĐT tùy chỉnh này"
                      aria-label="Xóa CTĐT tùy chỉnh"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
              <select
                id="cp-curriculum-select"
                value={activeCurriculum?.id === 'custom' ? '' : (activeCurriculum?.id ?? '')}
                onChange={(e) => e.target.value && onSelectCurriculum(e.target.value)}
                className="cp-select w-full font-medium text-xs"
              >
                {activeCurriculum?.id === 'custom' && (
                  <option value="">[Tạm thời] {activeCurriculum.name}</option>
                )}
                {curricula.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} — {item.institution} ({item.course_count} môn)
                  </option>
                ))}
              </select>
            </div>

            {/* Progress Card */}
            {activeCurriculum ? (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/55 p-3 flex flex-col gap-2">
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                      Tiến độ bảng điểm
                    </span>
                    <div className="cp-num text-xs font-semibold text-[var(--text-primary)] mt-0.5">
                      {stats.passedCredits} / {stats.totalCredits} tín chỉ
                      <span className="font-normal text-[var(--text-secondary)]">
                        {' '}· {stats.completedCount}/{courses.length} môn
                      </span>
                    </div>
                  </div>
                  <span className="cp-num text-lg font-bold text-emerald-600 dark:text-emerald-400">
                    {stats.pct}%
                  </span>
                </div>
                <div className="cp-progress-track" aria-hidden="true">
                  <div
                    className="cp-progress-fill bg-emerald-500"
                    style={{ width: `${stats.pct}%` }}
                  />
                  <div
                    className="cp-progress-fill bg-blue-500/45"
                    style={{ width: `${Math.min(100 - stats.pct, stats.eligiblePct)}%` }}
                  />
                </div>
                {/* Status filter chips */}
                <div className="grid grid-cols-4 gap-1 pt-0.5">
                  {(
                    [
                      { id: 'all', label: 'Tất cả', count: courses.length, activeCls: 'bg-[var(--bg-panel)] text-[var(--text-primary)] border-[var(--cp-accent-border)] shadow-xs' },
                      { id: 'completed', label: 'Đã học', count: stats.completedCount, activeCls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40' },
                      { id: 'eligible', label: 'Đủ ĐK', count: stats.eligibleCount, activeCls: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/40' },
                      { id: 'locked', label: 'Khóa', count: stats.lockedCount, activeCls: 'bg-[var(--bg-panel)] text-[var(--text-primary)] border-slate-400/50' },
                    ] as const
                  ).map((chip) => {
                    const isActive = statusFilter === chip.id;
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => setStatusFilter(chip.id)}
                        className={`cp-num py-1 px-1 rounded-lg text-[10.5px] font-medium border transition-colors text-center truncate ${
                          isActive
                            ? chip.activeCls
                            : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-panel)]/70'
                        }`}
                      >
                        {chip.label} ({chip.count})
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <div className="cp-skeleton h-16 w-full" />
              </div>
            )}

            {/* Compact collapsible import actions */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-expanded={openTool === 'transcript'}
                onClick={() => setOpenTool((t) => (t === 'transcript' ? 'none' : 'transcript'))}
                className="cp-btn-secondary h-8 text-[11.5px]"
              >
                <FileSpreadsheet size={13} />
                <span>Nhập bảng điểm</span>
              </button>
              <button
                type="button"
                aria-expanded={openTool === 'upload'}
                onClick={() => setOpenTool((t) => (t === 'upload' ? 'none' : 'upload'))}
                className="cp-btn-secondary h-8 text-[11.5px]"
              >
                <Upload size={13} />
                <span>Tải CTĐT riêng</span>
              </button>
            </div>

            {/* Expandable Transcript Panel */}
            {openTool === 'transcript' && (
              <div className="cp-slide-up rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/55 p-3 flex flex-col gap-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--text-primary)]">Nhập từ tệp bảng điểm</span>
                  <button
                    type="button"
                    onClick={() => setOpenTool('none')}
                    className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    aria-label="Đóng"
                  >
                    <X size={14} />
                  </button>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                  Tải tệp <code>.csv</code> hoặc <code>.xlsx</code> để tự động đánh dấu các môn đã đạt (thay thế lựa chọn hiện tại).
                </p>
                <div className="flex items-center gap-2">
                  <input
                    ref={transcriptRef}
                    type="file"
                    accept=".csv,.xlsx"
                    className="hidden"
                    aria-label="Tệp bảng điểm"
                    onChange={(e) => void handleTranscript(e)}
                  />
                  <button
                    type="button"
                    disabled={readingTranscript || !activeCurriculum || !!cycle}
                    onClick={() => transcriptRef.current?.click()}
                    className="cp-btn-primary flex-1 h-8 text-[11.5px]"
                  >
                    <FileSpreadsheet size={13} />
                    <span>{readingTranscript ? 'Đang đọc…' : 'Chọn tệp bảng điểm'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!activeCurriculum}
                    onClick={() =>
                      activeCurriculum &&
                      downloadCsv(transcriptTemplate(activeCurriculum.courses), 'bang-diem-mau.csv')
                    }
                    className="cp-btn-secondary h-8 text-[11.5px]"
                    title="Tệp có sẵn mã và tên môn, chỉ cần điền điểm"
                  >
                    <Download size={12} /> Mẫu
                  </button>
                </div>
                {transcriptError && (
                  <div
                    role="alert"
                    className="rounded-lg px-2.5 py-2 text-[11px] bg-red-500/10 text-red-700 dark:text-red-300 border border-red-500/30"
                  >
                    {transcriptError}
                  </div>
                )}
                {transcript && (
                  <div
                    role="status"
                    className="rounded-lg px-2.5 py-2 text-[11px] border border-emerald-500/30 bg-emerald-500/10 text-[var(--text-primary)] flex flex-col gap-0.5"
                  >
                    <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                      {transcript.file}: đã đạt {transcript.result.passed.length} môn
                    </span>
                    {!transcript.result.has_grades && (
                      <span className="text-[var(--text-secondary)]">
                        Không thấy cột điểm nên mọi môn trong tệp được tính là đã học xong.
                      </span>
                    )}
                    {transcript.result.failed.length > 0 && (
                      <span className="text-red-700 dark:text-red-300">
                        Chưa đạt: {transcript.result.failed.join(', ')}
                      </span>
                    )}
                    {transcript.result.pending.length > 0 && (
                      <span className="text-[var(--text-secondary)]">
                        Chưa có điểm:{' '}
                        {transcript.result.pending.length > 8
                          ? `${transcript.result.pending.length} môn`
                          : transcript.result.pending.join(', ')}
                      </span>
                    )}
                    {transcript.result.unknown_codes.length > 0 && (
                      <span className="text-[var(--text-secondary)]">
                        Bỏ qua (không thuộc CTĐT): {transcript.result.unknown_codes.join(', ')}
                      </span>
                    )}
                    {transcript.result.issues.map((i) => (
                      <span key={`${i.row}-${i.message}`} className="text-red-700 dark:text-red-300">
                        Dòng {i.row}: {i.message}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Expandable Upload Curriculum Panel */}
            {openTool === 'upload' && (
              <div className="cp-slide-up rounded-xl border border-dashed border-[var(--cp-accent-border)] bg-[var(--bg-secondary)]/55 p-3 flex flex-col gap-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--text-primary)]">Tải lên CTĐT (.csv / .xlsx)</span>
                  <button
                    type="button"
                    onClick={() => setOpenTool('none')}
                    className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    aria-label="Đóng"
                  >
                    <X size={14} />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="text"
                    value={uploadName}
                    onChange={(e) => setUploadName(e.target.value)}
                    placeholder="Tên CTĐT (tùy chọn)"
                    className="cp-input h-8 text-xs"
                  />
                  <input
                    type="text"
                    value={uploadInstitution}
                    onChange={(e) => setUploadInstitution(e.target.value)}
                    placeholder="Tên trường"
                    className="cp-input h-8 text-xs"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <input
                    ref={fileRef}
                    type="file"
                    aria-label="Tệp chương trình đào tạo"
                    accept=".csv,.xlsx"
                    className="hidden"
                    onChange={(e) => void handleFileUpload(e, false)}
                  />
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileRef.current?.click()}
                    className="cp-btn-primary flex-1 h-8 text-[11.5px]"
                  >
                    <Upload size={13} />
                    <span>{uploading ? 'Đang kiểm tra...' : 'Kiểm tra & xem thử'}</span>
                  </button>
                  {user?.role === 'staff' && (
                    <>
                      <input
                        ref={staffFileRef}
                        type="file"
                        aria-label="Tệp lưu vào danh mục"
                        accept=".csv,.xlsx"
                        className="hidden"
                        disabled={uploading}
                        onChange={(e) => void handleFileUpload(e, true)}
                      />
                      <button
                        type="button"
                        disabled={uploading}
                        onClick={() => staffFileRef.current?.click()}
                        className="cp-btn-secondary h-8 text-[11.5px]"
                      >
                        Lưu danh mục
                      </button>
                    </>
                  )}
                </div>
                <details className="text-[11px] text-[var(--text-secondary)]">
                  <summary className="cursor-pointer font-medium hover:text-[var(--text-primary)]">
                    Xem định dạng cột &amp; tải tệp mẫu
                  </summary>
                  <ul className="list-disc pl-4 mt-1.5 flex flex-col gap-0.5 leading-relaxed">
                    <li>Bắt buộc: <code>code</code>, <code>name</code>, <code>credits</code>.</li>
                    <li><code>prereqs</code>, <code>coreqs</code>, <code>skills</code>: cách nhau bằng dấu <code>;</code></li>
                    <li><code>parity</code>: <code>odd</code> (kỳ lẻ), <code>even</code> (kỳ chẵn), hoặc <code>any</code>.</li>
                    <li><code>elective_group</code>: nhóm tự chọn, kèm <code>elective_required</code> (số môn cần học) hoặc <code>elective_credits</code> (số tín chỉ cần đạt).</li>
                    <li><code>recommended_term</code>: học kỳ theo kế hoạch chuẩn.</li>
                  </ul>
                  <button
                    type="button"
                    onClick={() => downloadCsv(SAMPLE_CSV, 'ctdt-mau.csv')}
                    className="cp-btn-secondary h-7 mt-2 text-[11px]"
                  >
                    <Download size={12} /> Tải tệp mẫu (.csv)
                  </button>
                </details>
                {uploadMsg && (
                  <div
                    className={`text-[11px] rounded-lg px-2.5 py-2 flex items-start gap-1.5 border ${
                      uploadMsg.kind === 'ok'
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                        : 'bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/30'
                    }`}
                  >
                    {uploadMsg.kind === 'ok' ? (
                      <CheckCircle2 size={13} className="shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle size={13} className="shrink-0 mt-0.5" />
                    )}
                    <span>{uploadMsg.text}</span>
                  </div>
                )}
              </div>
            )}

            {cycle && (
              <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-2.5 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                <AlertCircle size={15} className="shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <strong className="block mb-0.5">Phát hiện chu trình tiên quyết</strong>
                  <code className="text-[11px] break-all">{cycle.join(' → ')}</code>
                </div>
              </div>
            )}
          </div>

          {/* Search & quick mark bar */}
          <div className="px-3 py-2 border-b border-[var(--border)] bg-[var(--bg-secondary)]/30 flex items-center gap-1.5 shrink-0">
            <div className="relative flex-1 min-w-0">
              <Search
                size={13}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] pointer-events-none"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm mã hoặc tên môn..."
                className="cp-input w-full h-8 pl-8 pr-7 text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  aria-label="Xóa từ khóa"
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <select
              value=""
              aria-label="Đánh dấu đã học theo kế hoạch chuẩn"
              title={
                activeCurriculum && maxTerm === 0
                  ? 'Chương trình này không công bố kế hoạch học từng kỳ'
                  : 'Đánh dấu nhanh mọi môn đã học tới hết học kỳ được chọn'
              }
              disabled={!activeCurriculum || maxTerm === 0}
              onChange={(e) =>
                activeCurriculum &&
                e.target.value &&
                onSetPassed(
                  coursesThroughTerm(
                    activeCurriculum.courses,
                    activeCurriculum.elective_groups,
                    Number(e.target.value),
                  ),
                )
              }
              className="cp-select h-8 px-2 text-[11px] max-w-[116px]"
            >
              <option value="">Học hết kỳ…</option>
              {Array.from({ length: maxTerm }, (_, i) => (
                <option key={i} value={i + 1}>
                  Hết Kỳ {i + 1}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={passed.length === 0}
              onClick={() => onSetPassed([])}
              className="cp-btn-secondary h-8 w-8 p-0 shrink-0"
              title={`Bỏ chọn tất cả (${passed.length} môn đã học)`}
              aria-label="Bỏ chọn tất cả môn đã học"
            >
              <RotateCcw size={13} />
            </button>
          </div>

          {/* Course checklist */}
          <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-1">
            {!activeCurriculum ? (
              <div className="p-2 flex flex-col gap-2">
                {Array.from({ length: 8 }, (_, i) => (
                  <div key={i} className="cp-skeleton h-12 w-full" />
                ))}
              </div>
            ) : filteredCourses.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-6 gap-2 text-xs text-[var(--text-secondary)]">
                <Search size={22} className="opacity-40" />
                <p className="font-medium text-[var(--text-primary)]">Không tìm thấy học phần nào</p>
                <p className="text-[11px]">Thử đổi từ khóa hoặc xóa bộ lọc trạng thái.</p>
                {(search || statusFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setStatusFilter('all');
                    }}
                    className="cp-btn-secondary h-7 mt-1 text-[11px]"
                  >
                    Xóa bộ lọc
                  </button>
                )}
              </div>
            ) : (
              filteredCourses.map((c) => {
                const isPassed = passedSet.has(c.code);
                const st = hasse?.status[c.code] ?? (isPassed ? 'completed' : 'locked');
                return (
                  <div
                    key={c.code}
                    className={`group flex items-center gap-1.5 rounded-xl border px-2 py-1.5 transition-colors ${
                      isPassed
                        ? 'border-emerald-500/30 bg-emerald-500/8'
                        : st === 'eligible'
                          ? 'border-transparent hover:border-blue-500/25 hover:bg-blue-500/5'
                          : 'border-transparent hover:bg-[var(--bg-secondary)]/70'
                    }`}
                  >
                    <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isPassed}
                        onChange={() => onTogglePassed(c.code)}
                        className="sr-only"
                      />
                      <span className="shrink-0">
                        {st === 'completed' ? (
                          <CheckCircle2 size={16} className="text-emerald-600 dark:text-emerald-400" />
                        ) : st === 'eligible' ? (
                          <Circle size={16} className="text-blue-600 dark:text-blue-400" />
                        ) : (
                          <Lock size={14} className="text-[var(--text-secondary)] opacity-60 mx-px" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-semibold text-[11.5px] text-[var(--text-primary)]">
                            {c.code}
                          </span>
                          {c.recommended_term != null && (
                            <span className="cp-num text-[10px] px-1.5 py-px rounded bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
                              HK{c.recommended_term}
                            </span>
                          )}
                          {c.elective_group && (
                            <span
                              className="text-[10px] px-1.5 py-px rounded border border-dashed border-[var(--cp-accent-border)] text-[var(--accent)] truncate max-w-[78px]"
                              title={`Nhóm tự chọn: ${c.elective_group}`}
                            >
                              {c.elective_group}
                            </span>
                          )}
                          <span className="cp-num ml-auto text-[11px] font-medium text-[var(--text-secondary)] shrink-0">
                            {c.credits} TC
                          </span>
                        </div>
                        <p
                          className={`truncate text-[11.5px] leading-snug ${
                            isPassed
                              ? 'text-emerald-800/80 dark:text-emerald-200/80'
                              : 'text-[var(--text-secondary)]'
                          }`}
                          title={c.name}
                        >
                          {c.name}
                        </p>
                      </div>
                    </label>
                    <button
                      type="button"
                      onClick={() => locateInGraph(c.code)}
                      className="w-7 h-7 rounded-lg grid place-items-center text-[var(--text-secondary)] opacity-60 lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100 hover:bg-[var(--bg-panel)] hover:text-[var(--accent)] transition-opacity shrink-0"
                      title={`Xem ${c.code} trên biểu đồ Hasse`}
                      aria-label={`Xem ${c.code} trên biểu đồ`}
                    >
                      <Crosshair size={13} />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Sticky footer CTA */}
          {onGoToPlanner && activeCurriculum && !cycle && (
            <div className="p-2.5 border-t border-[var(--border)] bg-[var(--bg-panel)] shrink-0">
              <button
                type="button"
                onClick={onGoToPlanner}
                className="cp-btn-primary w-full h-9 text-xs"
              >
                <span>
                  {stats.remainingCount > 0
                    ? `Lập lộ trình (${stats.remainingCount} môn còn lại)`
                    : 'Xem lộ trình học tập'}
                </span>
                <ArrowRight size={14} />
              </button>
            </div>
          )}
        </aside>

        {/* Right panel: Layered Hasse Diagram */}
        <section
          className={`cp-pane ${mobilePane === 'list' ? 'hidden lg:flex' : 'flex'}`}
        >
          {activeCurriculum ? (
            <HasseView
              courses={activeCurriculum.courses}
              hasse={hasse}
              cycle={cycle}
              theme={theme}
              onTogglePassed={onTogglePassed}
              focusedCode={focused.code}
              focusedSeq={focused.seq}
            />
          ) : (
            <div className="empty-workspace">
              <div className="cp-skeleton w-16 h-16 rounded-2xl" />
              <div className="cp-skeleton h-5 w-52" />
              <div className="cp-skeleton h-3.5 w-72" />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
