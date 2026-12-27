import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { ArrowRight, Crosshair, Lock, RotateCcw, Search, X } from 'lucide-react';
import { Note, Tick } from '../components/Note';
import {
  apiClient,
  formatApiError,
  type CurriculumDetail,
  type CurriculumSummary,
  type HasseResponse,
  type TranscriptResponse,
  type UserInfo,
} from './client';
import { groupLabel } from './formatters';
import { HasseView } from './HasseView';
import { coursesThroughTerm, DEFAULT_CONFIG, degreeProgress, SAMPLE_CSV, standardPlanTerms, transcriptTemplate } from './workspaceStorage';

type StatusFilter = 'all' | 'completed' | 'eligible' | 'locked';

interface CurriculumTabProps {
  curricula: CurriculumSummary[];
  activeCurriculum: CurriculumDetail | null;
  hasse: HasseResponse | null;
  passed: string[];
  theme: 'dark' | 'light';
  user: UserInfo | null;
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
  /** Lịch do CurriPath xếp, thay cho kế hoạch từng kỳ khi trường không công bố. */
  const [suggested, setSuggested] = useState<{ of: CurriculumDetail; semesters: string[][] } | null>(null);

  useEffect(() => {
    setTranscript(null);
    setTranscriptError(null);
    setStatusFilter('all');
    setSearch('');
  }, [activeCurriculum?.id, activeCurriculum?.csv_content]);

  useEffect(() => {
    if (!activeCurriculum || cycle || activeCurriculum.courses.length === 0 || standardPlanTerms(activeCurriculum.courses) > 0) return;
    let current = true;
    const custom = activeCurriculum.id === 'custom';
    apiClient
      .schedule(activeCurriculum.id, {
        algorithm: DEFAULT_CONFIG.algorithm,
        max_courses: DEFAULT_CONFIG.maxCourses,
        max_credits: DEFAULT_CONFIG.maxCredits,
        start_term_parity: DEFAULT_CONFIG.startParity,
        use_parity: DEFAULT_CONFIG.useParity,
        use_coreqs: DEFAULT_CONFIG.useCoreqs,
        forced_courses: [],
        passed: [],
        time_limit_s: 5.0,
        custom_csv: custom ? activeCurriculum.csv_content : null,
        custom_name: activeCurriculum.name,
        custom_institution: activeCurriculum.institution,
      })
      .then((res) => { if (current) setSuggested({ of: activeCurriculum, semesters: res.semesters }); })
      .catch(() => {}); // không xếp được thì chỉ thiếu mục chọn nhanh, vẫn đánh dấu từng môn được
    return () => { current = false; };
  }, [activeCurriculum, cycle]);

  const passedSet = useMemo(() => new Set(passed), [passed]);
  const courses = activeCurriculum?.courses ?? [];

  const statusOf = (code: string) => hasse?.status[code] ?? (passedSet.has(code) ? 'completed' : 'locked');
  const countOf = (status: StatusFilter) => courses.filter((c) => statusOf(c.code) === status).length;
  const progress = useMemo(
    () => degreeProgress(activeCurriculum?.courses ?? [], activeCurriculum?.elective_groups ?? [], passedSet),
    [activeCurriculum, passedSet],
  );
  const percent = progress.required > 0 ? Math.round((progress.earned / progress.required) * 100) : 0;
  const creditsLeft = progress.required - progress.earned;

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

  const publishedTerms = standardPlanTerms(courses);
  const suggestedTerms = publishedTerms === 0 && suggested?.of === activeCurriculum ? suggested?.semesters ?? [] : [];
  const maxTerm = publishedTerms || suggestedTerms.length;
  const activeSummary = curricula.find((c) => c.id === activeCurriculum?.id);

  function locateInGraph(code: string) {
    setFocused((prev) => ({ code, seq: prev.seq + 1 }));
    setMobilePane('graph');
  }

  return (
    <>
      <div className="pane-switch">
        <button type="button" aria-pressed={mobilePane === 'list'} onClick={() => setMobilePane('list')}>
          Danh sách môn
        </button>
        <button type="button" aria-pressed={mobilePane === 'graph'} onClick={() => setMobilePane('graph')}>
          Sơ đồ Hasse
        </button>
      </div>

      <div className="split" data-pane={mobilePane === 'list' ? 'side' : 'main'}>
        <aside className="split-side">
          <div className="px-5 pt-4 pb-3 flex flex-col gap-3 shrink-0">
            {activeCurriculum ? (
              <div className="flex flex-col gap-2">
                <p className="flex items-baseline justify-between gap-3 num">
                  <span>
                    <b className="headline">{progress.earned}</b>
                    <span className="muted"> trên {progress.required} tín chỉ để tốt nghiệp</span>
                  </span>
                  <span className="font-semibold">{percent}%</span>
                </p>
                <div className="bar" aria-hidden="true"><i style={{ width: `${percent}%` }} /></div>
              </div>
            ) : (
              <div className="skeleton h-12" />
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-expanded={openTool === 'transcript'}
                onClick={() => setOpenTool((t) => (t === 'transcript' ? 'none' : 'transcript'))}
                className="btn btn-small"
              >
                Nhập bảng điểm
              </button>
              <button
                type="button"
                aria-expanded={openTool === 'upload'}
                onClick={() => setOpenTool((t) => (t === 'upload' ? 'none' : 'upload'))}
                className="btn btn-small"
              >
                Tải CTĐT riêng
              </button>
              {activeSummary && !activeSummary.is_builtin && user?.role === 'staff' && (
                <button
                  type="button"
                  onClick={() => void handleDeleteCurriculum(activeSummary.id)}
                  className="link text-[var(--red)]"
                >
                  Xóa CTĐT này
                </button>
              )}
            </div>

            {openTool === 'transcript' && (
              <div className="flex flex-col gap-3 rounded-[5px] bg-[var(--desk)] p-3">
                <p className="small muted">
                  Tệp .csv hoặc .xlsx có mã môn và điểm. Các môn đã đạt sẽ thay cho những môn đang đánh dấu.
                </p>
                <div className="flex flex-wrap items-center gap-3">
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
                    className="btn btn-main btn-small"
                  >
                    {readingTranscript ? 'Đang đọc…' : 'Chọn tệp bảng điểm'}
                  </button>
                  <button
                    type="button"
                    disabled={!activeCurriculum}
                    onClick={() =>
                      activeCurriculum &&
                      downloadCsv(transcriptTemplate(activeCurriculum.courses), 'bang-diem-mau.csv')
                    }
                    className="link"
                    title="Tệp có sẵn mã và tên môn, chỉ cần điền điểm"
                  >
                    Tải tệp mẫu
                  </button>
                </div>
                {transcriptError && <Note kind="error">{transcriptError}</Note>}
                {transcript && (
                  <div role="status" className="small flex flex-col gap-0.5">
                    <b>{transcript.file}: đã đạt {transcript.result.passed.length} môn</b>
                    {!transcript.result.has_grades && (
                      <span className="muted">Không thấy cột điểm nên mọi môn trong tệp được tính là đã học xong.</span>
                    )}
                    {transcript.result.failed.length > 0 && (
                      <span className="text-[var(--red)]">Chưa đạt: {transcript.result.failed.join(', ')}</span>
                    )}
                    {transcript.result.pending.length > 0 && (
                      <span className="muted">
                        Chưa có điểm:{' '}
                        {transcript.result.pending.length > 8
                          ? `${transcript.result.pending.length} môn`
                          : transcript.result.pending.join(', ')}
                      </span>
                    )}
                    {transcript.result.unknown_codes.length > 0 && (
                      <span className="muted">Bỏ qua (không thuộc CTĐT): {transcript.result.unknown_codes.join(', ')}</span>
                    )}
                    {transcript.result.issues.map((i) => (
                      <span key={`${i.row}-${i.message}`} className="text-[var(--red)]">Dòng {i.row}: {i.message}</span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {openTool === 'upload' && (
              <div className="flex flex-col gap-3 rounded-[5px] bg-[var(--desk)] p-3">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={uploadName}
                    onChange={(e) => setUploadName(e.target.value)}
                    placeholder="Tên CTĐT"
                    aria-label="Tên chương trình (không bắt buộc)"
                    className="field"
                  />
                  <input
                    type="text"
                    value={uploadInstitution}
                    onChange={(e) => setUploadInstitution(e.target.value)}
                    placeholder="Tên trường"
                    aria-label="Tên trường (không bắt buộc)"
                    className="field"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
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
                    className="btn btn-main btn-small"
                  >
                    {uploading ? 'Đang kiểm tra…' : 'Chọn tệp để xem thử'}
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
                        className="btn btn-small"
                      >
                        Lưu danh mục
                      </button>
                    </>
                  )}
                </div>
                <details className="small muted">
                  <summary className="hover:text-[var(--ink)]">Các cột cần có trong tệp</summary>
                  <ul className="list-disc pl-5 mt-2 flex flex-col gap-1">
                    <li>Bắt buộc: <b>code</b>, <b>name</b>, <b>credits</b>.</li>
                    <li><b>prereqs</b>, <b>coreqs</b>, <b>skills</b>: cách nhau bằng dấu chấm phẩy.</li>
                    <li><b>parity</b>: odd (kỳ lẻ), even (kỳ chẵn) hoặc any.</li>
                    <li>
                      <b>elective_group</b>: nhóm tự chọn, kèm <b>elective_required</b> (số môn cần học) hoặc{' '}
                      <b>elective_credits</b> (số tín chỉ cần đạt).
                    </li>
                    <li><b>recommended_term</b>: học kỳ theo kế hoạch chuẩn.</li>
                  </ul>
                  <button type="button" onClick={() => downloadCsv(SAMPLE_CSV, 'ctdt-mau.csv')} className="link mt-2">
                    Tải tệp mẫu
                  </button>
                </details>
                {uploadMsg && <Note kind={uploadMsg.kind === 'ok' ? 'info' : 'error'}>{uploadMsg.text}</Note>}
              </div>
            )}

            {cycle && (
              <Note kind="error">
                <strong className="block">Phát hiện chu trình tiên quyết</strong>
                <span className="code break-words">{cycle.join(' → ')}</span>
              </Note>
            )}
          </div>

          <div className="px-5 flex flex-col gap-1 shrink-0">
            <div className="flex items-center gap-2">
              <div className="search flex-1 min-w-0">
                <Search size={15} aria-hidden="true" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm môn"
                  aria-label="Tìm mã hoặc tên môn"
                  className="field"
                />
                {search && (
                  <button type="button" onClick={() => setSearch('')} className="icon-btn" aria-label="Xóa từ khóa">
                    <X size={15} />
                  </button>
                )}
              </div>
              {maxTerm > 0 && activeCurriculum && (
                <select
                  value=""
                  aria-label={publishedTerms ? 'Đánh dấu đã học theo kế hoạch chuẩn' : 'Đánh dấu đã học theo lịch gợi ý'}
                  title={
                    publishedTerms
                      ? 'Đánh dấu nhanh mọi môn đã học tới hết học kỳ được chọn'
                      : `Trường không công bố kế hoạch từng kỳ. Mục này theo lịch do CurriPath xếp (tối đa ${DEFAULT_CONFIG.maxCourses} môn, ${DEFAULT_CONFIG.maxCredits} tín chỉ mỗi kỳ); hãy sửa lại cho đúng môn bạn đã học.`
                  }
                  onChange={(e) =>
                    e.target.value &&
                    onSetPassed(
                      publishedTerms
                        ? coursesThroughTerm(activeCurriculum.courses, activeCurriculum.elective_groups, Number(e.target.value))
                        : suggestedTerms.slice(0, Number(e.target.value)).flat(),
                    )
                  }
                  className="field w-[8.6em]"
                >
                  <option value="">Đã xong kỳ…</option>
                  <optgroup label={publishedTerms ? 'Theo kế hoạch chuẩn' : 'Theo lịch gợi ý (trường không công bố)'}>
                    {Array.from({ length: maxTerm }, (_, i) => (
                      <option key={i} value={i + 1}>Hết kỳ {i + 1}</option>
                    ))}
                  </optgroup>
                </select>
              )}
              <button
                type="button"
                disabled={passed.length === 0}
                onClick={() => onSetPassed([])}
                className="icon-btn"
                title={`Bỏ đánh dấu cả ${passed.length} môn đã học`}
                aria-label="Bỏ chọn tất cả môn đã học"
              >
                <RotateCcw size={16} />
              </button>
            </div>
          </div>
          <div className="filters px-5 shrink-0" role="group" aria-label="Lọc theo trạng thái">
            {(
              [
                ['all', 'Tất cả'],
                ['completed', `Đã học (${countOf('completed')})`],
                ['eligible', `Học được (${countOf('eligible')})`],
                ['locked', `Còn khóa (${countOf('locked')})`],
              ] as const
            ).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={statusFilter === id} onClick={() => setStatusFilter(id)}>
                {label}
              </button>
            ))}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto">
            {!activeCurriculum ? (
              <div className="p-5 flex flex-col gap-3">
                {Array.from({ length: 8 }, (_, i) => <div key={i} className="skeleton h-9" />)}
              </div>
            ) : filteredCourses.length === 0 ? (
              <div className="px-5 py-8">
                <p className="title">Không có môn nào khớp</p>
                <p className="muted small mb-3">Thử từ khóa khác hoặc bỏ bộ lọc.</p>
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setStatusFilter('all');
                  }}
                  className="btn btn-small"
                >
                  Hiện mọi môn
                </button>
              </div>
            ) : (
              filteredCourses.map((c) => {
                const status = statusOf(c.code);
                return (
                  <div key={c.code} className={`course-row is-${status}`}>
                    <label title={status === 'locked' ? 'Chưa học đủ môn tiên quyết' : undefined}>
                      <input
                        type="checkbox"
                        checked={passedSet.has(c.code)}
                        onChange={() => onTogglePassed(c.code)}
                        className="sr-only"
                      />
                      <Tick on={passedSet.has(c.code)} open={status === 'eligible'} />
                      <span className="min-w-0 flex-1 leading-snug">
                        <span className="name block">{c.name}</span>
                        <span className="small muted">
                          <span className="code">{c.code}</span>
                          {c.recommended_term != null && `, kỳ ${c.recommended_term}`}
                          {c.elective_group && `, tự chọn ${groupLabel(c.elective_group)}`}
                        </span>
                      </span>
                      <span className="small muted num whitespace-nowrap flex items-center gap-1.5 self-start pt-px">
                        {status === 'locked' && <Lock size={12} aria-label="Còn khóa" />}
                        {c.credits} TC
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={() => locateInGraph(c.code)}
                      className="icon-btn"
                      title="Xem trên sơ đồ"
                      aria-label={`Xem ${c.code} trên sơ đồ`}
                    >
                      <Crosshair size={15} />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {onGoToPlanner && activeCurriculum && !cycle && (
            <div className="px-5 py-3 border-t border-[var(--rule)] shrink-0">
              <button type="button" onClick={onGoToPlanner} className="btn btn-main w-full h-10">
                {creditsLeft > 0 ? `Xếp lịch cho ${creditsLeft} tín chỉ còn lại` : 'Xem lộ trình học tập'}
                <ArrowRight size={16} />
              </button>
            </div>
          )}
        </aside>

        <section className="split-main" aria-label="Sơ đồ Hasse">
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
            <div className="sheet flex-1" />
          )}
        </section>
      </div>
    </>
  );
}
