import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  Search,
  Trash2,
  Upload,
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
  cycle,
}: CurriculumTabProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const staffFileRef = useRef<HTMLInputElement | null>(null);
  const [search, setSearch] = useState('');
  const [uploadName, setUploadName] = useState('');
  const [uploadInstitution, setUploadInstitution] = useState('');
  const [uploadMsg, setUploadMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [uploading, setUploading] = useState(false);

  const transcriptRef = useRef<HTMLInputElement | null>(null);
  const [readingTranscript, setReadingTranscript] = useState(false);
  const [transcript, setTranscript] = useState<{ file: string; result: TranscriptResponse } | null>(null);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);
  // Kết quả nhập chỉ đúng với CTĐT đang mở lúc đó.
  useEffect(() => { setTranscript(null); setTranscriptError(null); }, [activeCurriculum?.id, activeCurriculum?.csv_content]);

  const passedSet = new Set(passed);

  async function handleTranscript(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeCurriculum) return;
    setReadingTranscript(true);
    setTranscript(null);
    setTranscriptError(null);
    try {
      const result = await apiClient.importTranscript(
        activeCurriculum.id, file, activeCurriculum.id === 'custom' ? activeCurriculum.csv_content : null,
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
        setUploadMsg({ kind: 'ok', text: `Đã lưu CTĐT "${created.name}" vào danh mục chung.` });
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
    // BOM để Excel trên Windows đọc đúng tiếng Việt.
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

  const filteredCourses = (activeCurriculum?.courses ?? []).filter((c) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q);
  });

  const maxTerm = standardPlanTerms(activeCurriculum?.courses ?? []);
  const activeSummary = curricula.find((c) => c.id === activeCurriculum?.id);

  return (
    <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[380px_1fr] gap-3 p-3 overflow-y-auto lg:overflow-hidden">
      {/* Left panel: Catalog, F1 Upload & Transcript checklist */}
      <aside className="workspace-pane flex flex-col min-h-0">
        <div className="editor-toolbar justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <Database size={14} className="text-[var(--accent)]" />
            <span>Chương trình đào tạo & Bảng điểm</span>
          </div>
          {activeSummary && !activeSummary.is_builtin && user?.role === 'staff' && (
            <button
              type="button"
              onClick={() => void handleDeleteCurriculum(activeSummary.id)}
              className="icon-button text-red-400"
              title="Xóa CTĐT tùy chỉnh này"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>

        <div className="p-3 border-b border-[var(--border)] flex flex-col gap-2.5">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)] font-medium">
              Chọn CTĐT thực tế ({curricula.length} chương trình)
            </span>
            <select
              value={activeCurriculum?.id === 'custom' ? '' : (activeCurriculum?.id ?? '')}
              onChange={(e) => e.target.value && onSelectCurriculum(e.target.value)}
              className="h-9 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-2.5 text-xs font-medium"
            >
              {activeCurriculum?.id === 'custom' && (
                <option value="">[Tạm thời] {activeCurriculum.name}</option>
              )}
              {curricula.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} — {item.institution} ({item.course_count} môn, {item.total_credits} TC)
                </option>
              ))}
            </select>
          </label>

          {/* F1 CSV/XLSX Upload */}
          <div className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--bg-secondary)]/60 p-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="inline-flex items-center gap-1.5">
                <Upload size={13} className="text-[var(--accent)]" />
                Tải lên CTĐT (.csv / .xlsx)
              </span>
              <span className="text-[10px] text-[var(--text-secondary)]">F1 · Kiểm tra DAG</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                value={uploadName}
                onChange={(e) => setUploadName(e.target.value)}
                placeholder="Tên CTĐT (tùy chọn)"
                className="h-7 rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-2 text-xs"
              />
              <input
                type="text"
                value={uploadInstitution}
                onChange={(e) => setUploadInstitution(e.target.value)}
                placeholder="Tên trường"
                className="h-7 rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-2 text-xs"
              />
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept=".csv,.xlsx"
                className="hidden"
                onChange={(e) => void handleFileUpload(e, false)}
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
                className="viz-tool flex-1 justify-center"
              >
                {uploading ? 'Đang kiểm tra...' : 'Kiểm tra & xem thử'}
              </button>
              {user?.role === 'staff' && (
                <>
                  <input
                    ref={staffFileRef}
                    type="file"
                    accept=".csv,.xlsx"
                    className="hidden"
                    disabled={uploading}
                    onChange={(e) => void handleFileUpload(e, true)}
                  />
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => staffFileRef.current?.click()}
                    className="run-button h-7 px-2.5 text-xs"
                  >
                    Lưu danh mục
                  </button>
                </>
              )}
            </div>
            <details className="text-[11px] text-[var(--text-secondary)]">
              <summary className="cursor-pointer">Định dạng tệp và tệp mẫu</summary>
              <ul className="list-disc pl-4 mt-1.5 flex flex-col gap-0.5">
                <li>Bắt buộc: <code>code</code>, <code>name</code>, <code>credits</code>.</li>
                <li><code>prereqs</code>, <code>coreqs</code>, <code>skills</code>: nhiều giá trị cách nhau bằng dấu <code>;</code></li>
                <li><code>parity</code>: <code>odd</code> (kỳ lẻ), <code>even</code> (kỳ chẵn) hoặc <code>any</code>.</li>
                <li><code>elective_group</code> và <code>elective_required</code>: nhóm tự chọn và số môn cần học.</li>
                <li><code>recommended_term</code>: học kỳ theo kế hoạch chuẩn.</li>
              </ul>
              <button type="button" onClick={() => downloadCsv(SAMPLE_CSV, 'ctdt-mau.csv')} className="viz-tool mt-1.5">
                <Download size={12} /> Tải tệp mẫu (.csv)
              </button>
            </details>
            {uploadMsg && (
              <div
                className={`text-[11px] rounded-md px-2.5 py-1.5 flex items-start gap-1.5 ${
                  uploadMsg.kind === 'ok'
                    ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                    : 'bg-red-500/10 text-red-400 border border-red-500/30'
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

          {cycle && (
            <div className="rounded-lg border border-red-500/50 bg-red-500/10 p-2.5 text-xs text-red-300">
              <strong className="block mb-1">Phát hiện chu trình tiên quyết!</strong>
              <code className="text-[11px] break-all">{cycle.join(' → ')}</code>
            </div>
          )}
        </div>

        {/* F3: transcript import */}
        <div className="px-3 py-2 border-b border-[var(--border)] flex flex-col gap-1.5 text-[11px]">
          <div className="flex items-center gap-1.5">
            <input ref={transcriptRef} type="file" accept=".csv,.xlsx" className="hidden" aria-label="Tệp bảng điểm" onChange={(e) => void handleTranscript(e)} />
            <button
              type="button"
              disabled={readingTranscript || !activeCurriculum || !!cycle}
              onClick={() => transcriptRef.current?.click()}
              className="viz-tool flex-1 justify-center"
              title="Đánh dấu các môn đã đạt theo tệp bảng điểm (thay cho phần đang tick)"
            >
              <FileSpreadsheet size={13} /> {readingTranscript ? 'Đang đọc…' : 'Nhập bảng điểm (.csv / .xlsx)'}
            </button>
            <button
              type="button"
              disabled={!activeCurriculum}
              onClick={() => activeCurriculum && downloadCsv(transcriptTemplate(activeCurriculum.courses), 'bang-diem-mau.csv')}
              className="viz-tool"
              title="Tệp có sẵn mã và tên môn, chỉ cần điền điểm"
            >
              <Download size={12} /> Tệp mẫu
            </button>
          </div>
          {transcriptError && <div role="alert" className="rounded-md px-2.5 py-1.5 bg-red-500/10 text-red-400 border border-red-500/30">{transcriptError}</div>}
          {transcript && (
            <div role="status" className="rounded-md px-2.5 py-1.5 border border-[var(--border)] bg-[var(--bg-secondary)]/60 flex flex-col gap-0.5">
              <span><b>{transcript.file}</b>: đã đạt {transcript.result.passed.length} môn.</span>
              {!transcript.result.has_grades && <span>Không thấy cột điểm, nên mọi môn trong tệp được coi là đã học xong.</span>}
              {transcript.result.failed.length > 0 && <span className="text-red-400">Chưa đạt, cần học lại: {transcript.result.failed.join(', ')}</span>}
              {transcript.result.pending.length > 0 && <span>Chưa có điểm: {transcript.result.pending.length > 8 ? `${transcript.result.pending.length} môn` : transcript.result.pending.join(', ')}</span>}
              {transcript.result.unknown_codes.length > 0 && <span className="text-[var(--text-secondary)]">Không thuộc chương trình này, đã bỏ qua: {transcript.result.unknown_codes.join(', ')}</span>}
              {transcript.result.issues.map((i) => <span key={`${i.row}-${i.message}`} className="text-red-400">Dòng {i.row}: {i.message}</span>)}
            </div>
          )}
        </div>

        {/* Transcript checklist */}
        <div className="px-3 py-2 border-b border-[var(--border)] flex items-center gap-2">
          <div className="relative flex-1">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm mã hoặc tên học phần..."
              className="w-full h-8 pl-8 pr-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] text-xs"
            />
          </div>
          <select
            value=""
            aria-label="Đánh dấu đã học theo kế hoạch chuẩn"
            title={
              activeCurriculum && maxTerm === 0
                ? 'Chương trình này không công bố kế hoạch học từng kỳ'
                : 'Đánh dấu đã học mọi môn theo kế hoạch chuẩn tới hết kỳ được chọn'
            }
            disabled={!activeCurriculum || maxTerm === 0}
            onChange={(e) =>
              activeCurriculum &&
              onSetPassed(coursesThroughTerm(activeCurriculum.courses, activeCurriculum.elective_groups, Number(e.target.value)))
            }
            className="h-8 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-1.5 text-[11px]"
          >
            <option value="">Đã học hết…</option>
            {Array.from({ length: maxTerm }, (_, i) => (
              <option key={i} value={i + 1}>Kỳ {i + 1}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => onSetPassed([])}
            className="viz-tool text-[11px]"
            title="Xóa toàn bộ bảng điểm"
          >
            Xóa ({passed.length})
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-1">
          {filteredCourses.map((c) => {
            const isPassed = passedSet.has(c.code);
            const st = hasse?.status[c.code] ?? 'locked';
            return (
              <label
                key={c.code}
                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                  isPassed
                    ? 'border-emerald-500/40 bg-emerald-500/10'
                    : 'border-transparent hover:bg-[var(--bg-secondary)]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={isPassed}
                  onChange={() => onTogglePassed(c.code)}
                  className="accent-emerald-500"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-semibold text-[11px]">{c.code}</span>
                    {c.elective_group && (
                      <span className="text-[10px] px-1.5 rounded bg-[var(--bg-secondary)] text-[var(--accent)]">
                        {c.elective_group}
                      </span>
                    )}
                    <span className="ml-auto text-[11px] text-[var(--text-secondary)]">
                      {c.credits} TC
                    </span>
                  </div>
                  <p className="truncate text-[11px] text-[var(--text-secondary)]">{c.name}</p>
                </div>
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    st === 'completed'
                      ? 'bg-emerald-500'
                      : st === 'eligible'
                        ? 'bg-blue-500'
                        : 'bg-slate-500/60'
                  }`}
                  title={st === 'completed' ? 'Đã học' : st === 'eligible' ? 'Đủ điều kiện' : 'Chưa đủ ĐK'}
                />
              </label>
            );
          })}
        </div>
      </aside>

      {/* Right panel: Layered Hasse Diagram (F2) */}
      <section className="workspace-pane min-h-0">
        {activeCurriculum ? (
          <HasseView
            courses={activeCurriculum.courses}
            hasse={hasse}
            cycle={cycle}
            theme={theme}
            onTogglePassed={onTogglePassed}
          />
        ) : (
          <div className="empty-workspace">
            <h3>Đang tải chương trình đào tạo...</h3>
          </div>
        )}
      </section>
    </div>
  );
}
