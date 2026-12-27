/** Trang phải dùng được ngay khi Python chưa sẵn sàng. Worker được thay bằng một worker giả do từng bài thử điều khiển. */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { EngineReply, EngineRequest, EngineStatus } from '../src/curripath/engine/localFetch';
import catalog from '../src/curripath/engine/catalog.json';
import { WORKSPACE_KEY, withPassed } from '../src/curripath/workspaceStorage';
import type { CourseItem, HasseResponse } from '../src/curripath/client';
import fixtures from './fixtures.json';

vi.mock('cytoscape', () => {
  const chain: unknown = new Proxy(() => chain, {
    get: (_target, key) => (key === 'length' ? 0 : key === Symbol.iterator ? undefined : key === Symbol.toPrimitive ? () => 1 : chain),
    apply: () => chain,
  });
  return { default: () => chain };
});
vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });

class FakeWorker {
  static last: FakeWorker;
  onmessage: ((e: MessageEvent<EngineReply>) => void) | null = null;
  onerror: (() => void) | null = null;
  waiting: EngineRequest[] = [];
  constructor() { FakeWorker.last = this; }
  postMessage(request: EngineRequest) { this.waiting.push(request); }
  terminate() {}
  send(reply: EngineReply) { this.onmessage?.({ data: reply } as MessageEvent<EngineReply>); }
  report(status: EngineStatus) { this.send({ status }); }
  /** Trả lời mọi yêu cầu đang đợi, theo đúng thứ tự như worker thật. */
  answer(reply: (request: EngineRequest) => unknown) {
    for (const request of this.waiting.splice(0)) {
      const body = new TextEncoder().encode(JSON.stringify(reply(request))).buffer as ArrayBuffer;
      this.send({ id: request.id, status: 200, headers: { 'content-type': 'application/json' }, body });
    }
  }
  fail(error: string) { for (const { id } of this.waiting.splice(0)) this.send({ id, error }); }
}

const first = catalog.curricula.vju_cse;
const STARTING: EngineStatus = { phase: 'starting', text: 'Đang chuẩn bị phần tính toán…' };
const plan = { ...fixtures.schedule, semesters: [[first.detail.courses[0].code]] };
const python = (request: EngineRequest): unknown => {
  if (request.path === '/api/v1/curricula') return catalog.summaries;
  if (request.path.endsWith('/schedule')) return plan;
  if (request.path.endsWith('/hasse')) {
    const { passed } = JSON.parse(new TextDecoder().decode(request.body)) as { passed: string[] };
    return withPassed(first.hasse as unknown as HasseResponse, first.detail.courses as CourseItem[], passed);
  }
  throw new Error(`Không ngờ tới ${request.path}`);
};

let user: UserEvent;

/** Mỗi bài thử nạp lại mã, vì kết nối tới worker được giữ ở cấp module. */
async function openPage() {
  vi.resetModules();
  const { apiClient } = await import('../src/curripath/client');
  apiClient.useBrowserEngine();
  const { default: Workspace } = await import('../src/curripath/CurriPathWorkspace');
  render(<Workspace theme="light" toggleTheme={() => {}} />);
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const openTab = (name: string) =>
  user.click(within(screen.getByRole('navigation')).getByRole('button', { name: new RegExp(`^${name}`) }));
const checkbox = (code: string) => screen.getByRole('checkbox', { name: new RegExp(code) }) as HTMLInputElement;

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('SharedWorker', undefined);
  user = userEvent.setup();
});
afterEach(cleanup);

test('Python chưa trả lời: đã xem, đánh dấu và đổi chương trình được; lệnh tính được xếp hàng', async () => {
  await openPage();
  const code = first.detail.courses[0].code;
  expect(checkbox(code)).toBeTruthy(); // có ngay ở lần vẽ đầu, không chờ gì
  expect(screen.queryByText('Đang mở chương trình…')).toBeNull();

  await waitFor(() => expect(FakeWorker.last.waiting.length).toBeGreaterThan(0));
  FakeWorker.last.report(STARTING);
  expect((await screen.findByRole('status')).textContent).toContain('sẽ tự chạy khi xong');

  const picker = screen.getByRole('combobox', { name: /Chương trình/ });
  await user.selectOptions(picker, 'uet_cs');
  expect(checkbox(catalog.curricula.uet_cs.detail.courses[0].code)).toBeTruthy();
  await user.selectOptions(picker, 'vju_cse');
  await user.click(checkbox(code));
  expect(button('Đã học (1)')).toBeTruthy();

  await openTab('Lập lộ trình');
  await user.click(button('Tối ưu lộ trình'));
  for (const running of screen.getAllByRole('button', { name: 'Đang tính…' })) expect((running as HTMLButtonElement).disabled).toBe(true);
  await waitFor(() => expect(FakeWorker.last.waiting.some((r) => r.path.endsWith('/schedule'))).toBe(true));

  FakeWorker.last.report({ phase: 'ready' });
  FakeWorker.last.answer(python);
  expect(await screen.findByRole('heading', { name: /^Tốt nghiệp sau/ })).toBeTruthy();
  expect(screen.queryByText(/sẽ tự chạy khi xong/)).toBeNull();
  await openTab('CTĐT & Hasse');
  expect(checkbox(code).checked).toBe(true); // danh mục tới sau không xóa việc đã làm
});

test('Python không khởi động được: báo lỗi, trang vẫn dùng được, chạy lại thành công thì hết lỗi', async () => {
  await openPage();
  await waitFor(() => expect(FakeWorker.last.waiting.length).toBeGreaterThan(0));
  FakeWorker.last.report(STARTING);
  FakeWorker.last.report({ phase: 'failed' });
  FakeWorker.last.fail('mất mạng');
  expect(await screen.findByText(/Chưa chạy được phần tính toán/)).toBeTruthy();
  expect(screen.getByText(/mất mạng/)).toBeTruthy();
  expect(screen.queryByText(/sẽ tự chạy khi xong/)).toBeNull();
  await user.click(checkbox(first.detail.courses[0].code));
  expect(button('Đã học (1)')).toBeTruthy();

  await openTab('Lập lộ trình');
  await user.click(button('Tối ưu lộ trình'));
  await waitFor(() => expect(FakeWorker.last.waiting.length).toBeGreaterThan(0));
  FakeWorker.last.report({ phase: 'ready' });
  FakeWorker.last.answer(python);
  expect(await screen.findByRole('heading', { name: /^Tốt nghiệp sau/ })).toBeTruthy();
  await waitFor(() => expect(screen.queryByText(/Chưa chạy được phần tính toán/)).toBeNull());
});

test('CTĐT tự tải lên lần trước hiện lại ngay, kèm bảng điểm', async () => {
  const detail = { ...fixtures.details.mini_b, id: 'custom', csv_content: 'code,name,credits' };
  localStorage.setItem(WORKSPACE_KEY, JSON.stringify({
    version: 1, tab: 'curriculum', activeId: 'custom',
    custom: { csv: detail.csv_content, name: detail.name, institution: detail.institution },
    view: { detail, hasse: fixtures.hasse.mini_b, cycle: null, summary: null },
    drafts: { custom: { passed: ['CHEM1'], forced: [], schedule: null, scheduledWith: null, scheduledFor: '' } },
  }));
  await openPage();
  expect(checkbox('CHEM1').checked).toBe(true);
  expect(button('Học được (1)')).toBeTruthy(); // CHEM2 mở khóa nhờ CHEM1
});

test('worker dùng chung đang bận thì chuyển sang worker riêng, không treo', async () => {
  const close = vi.fn();
  vi.stubGlobal('SharedWorker', class { port = { onmessage: null, close, postMessage() {} }; onerror = null; });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    vi.resetModules();
    const { localFetch } = await import('../src/curripath/engine/localFetch');
    const own = vi.fn();
    vi.stubGlobal('Worker', class extends FakeWorker { constructor() { super(); own(); } });
    const answer = localFetch('/api/v1/curricula');
    await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0), { interval: 1 }).catch(() => {});
    expect(own).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);
    expect(own).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    FakeWorker.last.answer(python);
    expect(await (await answer).json()).toHaveLength(4);
  } finally {
    vi.useRealTimers();
  }
});

test('trạng thái môn tính ở giao diện giống hệt câu trả lời của API', () => {
  const { courses } = fixtures.details.mini_a;
  const start = fixtures.hasse.mini_a as unknown as HasseResponse;
  expect(withPassed(start, courses as CourseItem[], ['PROG1'])).toEqual(fixtures.hasseAfterProg1);
  for (const { detail, hasse } of Object.values(catalog.curricula)) {
    expect(withPassed(hasse as unknown as HasseResponse, detail.courses as CourseItem[], [])).toEqual(hasse);
  }
});
