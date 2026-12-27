/** Mỗi thẻ được dùng như người dùng thật; apiClient được thay bằng câu trả lời ghi lại từ API (fixtures.json). */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import CurriPathWorkspace from '../src/curripath/CurriPathWorkspace';
import type * as Client from '../src/curripath/client';
import fixtures from './fixtures.json';

const { api, graph } = vi.hoisted(() => ({
  api: {
    runsInBrowser: false,
    token: null as string | null,
    getToken: () => api.token,
    setToken: (token: string | null) => { api.token = token; },
    getBaseUrl: () => '',
    listCurricula: vi.fn(),
    getCurriculum: vi.fn(),
    hasse: vi.fn(),
    validateUpload: vi.fn(),
    schedule: vi.fn(),
    pareto: vi.fn(),
    electives: vi.fn(),
    impact: vi.fn(),
    rankFailureRisks: vi.fn(),
    uncertainty: vi.fn(),
    exportPdf: vi.fn(),
    login: vi.fn(),
    me: vi.fn(),
    listPlans: vi.fn(),
  },
  graph: vi.fn(),
}));

vi.mock('../src/curripath/client', async (original) => ({ ...(await original<typeof Client>()), apiClient: api }));

// jsdom không vẽ canvas: thay cytoscape bằng một đối tượng nhận mọi lời gọi, chỉ nhớ dữ liệu được vẽ.
vi.mock('cytoscape', () => {
  const chain: unknown = new Proxy(() => chain, {
    get: (_target, key) => (key === 'length' ? 0 : key === Symbol.iterator ? undefined : key === Symbol.toPrimitive ? () => 1 : chain),
    apply: () => chain,
  });
  return { default: (options: unknown) => { graph(options); return chain; } };
});
// jsdom cũng không có ResizeObserver; ở đó mọi khung rộng 0 nên sơ đồ luôn đợi được hiện ra.
vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });

type CurriculumId = keyof typeof fixtures.details;

let user: UserEvent;

beforeEach(async () => {
  localStorage.clear();
  vi.resetAllMocks();
  api.token = null;
  api.listCurricula.mockResolvedValue(fixtures.summaries);
  api.getCurriculum.mockImplementation(async (id: CurriculumId) => fixtures.details[id]);
  api.hasse.mockImplementation(async (id: CurriculumId, { passed }: { passed: string[] }) =>
    passed.length > 0 ? fixtures.hasseAfterProg1 : fixtures.hasse[id],
  );
  api.validateUpload.mockResolvedValue(fixtures.cycleUpload);
  api.schedule.mockResolvedValue(fixtures.schedule);
  api.pareto.mockResolvedValue(fixtures.pareto);
  api.electives.mockResolvedValue(fixtures.electives);
  api.impact.mockResolvedValue(fixtures.impact);
  api.uncertainty.mockResolvedValue(fixtures.uncertainty);
  api.login.mockImplementation(async (name: 'student' | 'staff') => fixtures.logins[name]);
  api.listPlans.mockResolvedValue([]);
  user = userEvent.setup();
  render(<CurriPathWorkspace theme="light" toggleTheme={() => {}} />);
  await screen.findByText('MATH1');
});

afterEach(cleanup);

const button = (name: string | RegExp) => screen.getByRole('button', { name });
// Nhãn thẻ có cả bản dài và bản ngắn (cho màn hình hẹp), vì jsdom không áp dụng CSS.
const openTab = (name: string) =>
  user.click(within(screen.getByRole('navigation')).getByRole('button', { name: new RegExp(`^${name}`) }));

async function openPlannerWithSchedule() {
  await openTab('Lập lộ trình');
  await user.click(button('Tối ưu lộ trình'));
  await screen.findByRole('heading', { name: 'Tốt nghiệp sau 3 kỳ' });
}

test('CTĐT & Hasse: đổi chương trình, lọc môn, đánh dấu đã học', async () => {
  await waitFor(() => expect(graph).toHaveBeenCalled()); // sơ đồ được vẽ sau khi danh sách môn hiện ra

  await user.type(screen.getByLabelText('Tìm mã hoặc tên môn'), 'học máy');
  expect(screen.getByText('MLEA1')).toBeTruthy();
  expect(screen.queryByText('MATH1')).toBeNull();
  await user.click(button('Xóa từ khóa'));

  expect(button('Đã học (0)')).toBeTruthy();
  await user.click(screen.getByRole('checkbox', { name: /PROG1/ }));
  await waitFor(() => expect(button('Đã học (1)')).toBeTruthy());
  expect(api.hasse).toHaveBeenLastCalledWith('mini_a', expect.objectContaining({ passed: ['PROG1'] }));
  await user.click(button(/^Học được/));
  expect(screen.getByText('ALGO1')).toBeTruthy(); // PROG1 đã học nên ALGO1 mở khóa
  expect(screen.queryByText('THES1')).toBeNull();

  await user.selectOptions(screen.getByRole('combobox', { name: /Chương trình/ }), 'mini_b');
  expect(await screen.findByText('CHEM1')).toBeTruthy();
  expect(screen.queryByText('MATH1')).toBeNull();
  expect(button('Đã học (0)')).toBeTruthy(); // bảng điểm riêng của từng chương trình
});

test('CTĐT & Hasse: đánh dấu đã xong kỳ, kể cả khi trường không công bố kế hoạch từng kỳ', async () => {
  // mini_a có kế hoạch: theo kỳ ghi trong chương trình, không cần xếp lịch.
  await user.selectOptions(screen.getByLabelText('Đánh dấu đã học theo kế hoạch chuẩn'), 'Hết kỳ 1');
  await waitFor(() => expect(api.hasse).toHaveBeenLastCalledWith('mini_a', expect.objectContaining({ passed: ['MATH1', 'PROG1'] })));
  expect(api.schedule).not.toHaveBeenCalled();

  // mini_b không ghi kỳ nào: theo lịch CurriPath xếp, và nhãn nói rõ điều đó.
  const b = fixtures.details.mini_b;
  api.getCurriculum.mockResolvedValue({ ...b, courses: b.courses.map((c) => ({ ...c, recommended_term: null })) });
  api.schedule.mockResolvedValue({ ...fixtures.schedule, semesters: [['CHEM1'], ['CHEM2']] });
  await user.selectOptions(screen.getByRole('combobox', { name: /Chương trình/ }), 'mini_b');
  const menu = await screen.findByLabelText('Đánh dấu đã học theo lịch gợi ý');
  expect(within(menu).getAllByRole('option', { name: /^Hết kỳ/ })).toHaveLength(2);
  await user.selectOptions(menu, 'Hết kỳ 1');
  await waitFor(() => expect(api.hasse).toHaveBeenLastCalledWith('mini_b', expect.objectContaining({ passed: ['CHEM1'] })));
});

test('CTĐT & Hasse: môn rời chỉ được vẽ khi bật lên', async () => {
  const drawn = () => {
    const { elements } = graph.mock.lastCall![0] as { elements: Array<{ data: { id: string; source?: string }; classes?: string }> };
    return elements.filter((e) => !e.data.source && !e.classes).map((e) => e.data.id);
  };
  await waitFor(() => expect(graph).toHaveBeenCalled());
  const linked = new Set(fixtures.hasse.mini_a.hasse_edges.flat());
  const all = fixtures.details.mini_a.courses.map((c) => c.code);
  expect(new Set(drawn())).toEqual(linked);

  await user.click(button(`Cả ${all.length - linked.size} môn không ràng buộc`));
  expect(new Set(drawn())).toEqual(new Set(all));
});

test('CTĐT & Hasse: tệp CSV có chu trình báo lỗi mà trang vẫn dùng được', async () => {
  await user.click(button(/Tải CTĐT/));
  const file = new File(['code,name,credits,prereqs\nA1,Môn A,3,B1\nB1,Môn B,3,A1\n'], 'vong.csv', { type: 'text/csv' });
  await user.upload(screen.getByLabelText('Tệp chương trình đào tạo'), file);

  expect(await screen.findByText('Phát hiện chu trình tiên quyết')).toBeTruthy();
  expect(screen.getByText('B1 → A1 → B1')).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: /A1/ })).toBeTruthy();
  await openTab('Lập lộ trình');
  expect((button('Tối ưu lộ trình') as HTMLButtonElement).disabled).toBe(true);

  await openTab('CTĐT & Hasse');
  await user.selectOptions(screen.getByRole('combobox', { name: /Chương trình/ }), 'mini_a');
  expect(await screen.findByText('MATH1')).toBeTruthy();
  expect(screen.queryByText('Phát hiện chu trình tiên quyết')).toBeNull();
});

test('Lập lộ trình: xóa trống ô "Tối đa môn" rồi gõ 6 thì chạy với 6, không phải 16', async () => {
  await openTab('Lập lộ trình');
  const limit = screen.getByRole('spinbutton', { name: 'Tối đa môn' }) as HTMLInputElement;
  await user.clear(limit);
  expect(limit.value).toBe('');
  await user.type(limit, '6');
  expect(limit.value).toBe('6');

  expect((button('Xuất PDF') as HTMLButtonElement).disabled).toBe(true);
  await user.click(button('Tối ưu lộ trình'));
  await screen.findByRole('heading', { name: 'Tốt nghiệp sau 3 kỳ' });
  expect(api.schedule).toHaveBeenCalledWith('mini_a', expect.objectContaining({ max_courses: 6, max_credits: 22 }));
  expect((button('Xuất PDF') as HTMLButtonElement).disabled).toBe(false);

  await user.click(button('Chi tiết'));
  expect(screen.getByText('LB: 3')).toBeTruthy();
  expect(screen.getByText('UB: 3')).toBeTruthy();
  expect(screen.getByText('Gap: 0.0%')).toBeTruthy();
});

test('Lập lộ trình: xuất PDF gửi đúng lộ trình đang hiện', async () => {
  api.exportPdf.mockResolvedValue(new Blob(['%PDF-']));
  URL.createObjectURL = vi.fn(() => 'blob:pdf');
  URL.revokeObjectURL = vi.fn();
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  await openPlannerWithSchedule();
  await user.click(button('Xuất PDF'));
  expect(await screen.findByText(/Đã tải xuống tệp PDF/)).toBeTruthy();
  expect(download).toHaveBeenCalledOnce();
  expect(api.exportPdf).toHaveBeenCalledWith(
    expect.objectContaining({ curriculum_id: 'mini_a', semesters: fixtures.schedule.semesters }),
  );
});

test('Lập lộ trình: bấm một điểm trên biên Pareto thì dùng lộ trình đó', async () => {
  await openPlannerWithSchedule();
  await user.click(button('Tính biên Pareto'));
  const chart = await screen.findByRole('group', { name: 'Biểu đồ biên Pareto' });
  const front = within(chart).getAllByRole('button');
  expect(front.map((p) => p.getAttribute('aria-label'))).toEqual([
    'Chọn lộ trình 3 kỳ, độ lệch chuẩn 1,70 tín chỉ',
    'Chọn lộ trình 4 kỳ, độ lệch chuẩn 0,83 tín chỉ',
  ]);
  expect(within(chart).getAllByRole('img', { name: /^Bị trội/ })).toHaveLength(2);

  await user.click(front[1]);
  expect(await screen.findByRole('heading', { name: 'Tốt nghiệp sau 4 kỳ' })).toBeTruthy();
  expect(front[1].getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByText(/là bản tính trước đó/)).toBeNull();

  // Đổi ràng buộc thì biên cũ không còn đúng nên bị ẩn.
  await user.click(button('Song hành'));
  expect(screen.queryByRole('group', { name: 'Biểu đồ biên Pareto' })).toBeNull();
  expect(screen.getByText(/là bản tính trước đó/)).toBeTruthy();
});

test('Lập lộ trình: lỗi từ máy chủ được hiện ra và có thể đóng', async () => {
  api.schedule.mockRejectedValueOnce(new Error('Máy chủ bận'));
  await openTab('Lập lộ trình');
  await user.click(button('Tối ưu lộ trình'));
  expect(await screen.findByText('Máy chủ bận')).toBeTruthy();
  await user.click(button('Đóng lỗi'));
  expect(screen.queryByText('Máy chủ bận')).toBeNull();
});

test('Gợi ý nghề nghiệp: chọn hướng, tìm tập môn, đưa sang lộ trình', async () => {
  await openTab('Gợi ý nghề nghiệp');
  await user.click(button(/^AI \/ Machine Learning/));
  await user.click(await screen.findByRole('button', { name: 'Tìm tập môn tối ưu' })); // chọn hướng đã tự tìm một lần
  await user.click(await screen.findByRole('button', { name: 'Đưa 3 môn vào Lập lộ trình' }));
  expect(api.electives).toHaveBeenCalledWith(
    'mini_a',
    expect.objectContaining({ target_skills: ['deep_learning', 'nlp', 'computer_vision', 'ml'], electives_only: true }),
  );

  expect(screen.getByText('Môn ưu tiên từ Gợi ý nghề nghiệp:')).toBeTruthy();
  await user.click(button('Bỏ VISI1'));
  await user.click(button('Tối ưu lộ trình'));
  expect(api.schedule).toHaveBeenCalledWith(
    'mini_a',
    expect.objectContaining({ forced_courses: ['MLEA1', 'NLPR1'] }),
  );
});

test('F5 quét theo tùy chọn và mở kết quả từ cả dòng mà không mô phỏng lại', async () => {
  api.rankFailureRisks.mockResolvedValue({
    total_courses: 1, delayed_courses: 1, max_delay: 1,
    items: [{ code: 'ALGO1', earliest_term: 2, delay_semesters: 1, shifted_count: 2, impact: fixtures.impact }],
  });
  await openPlannerWithSchedule();
  await openTab('Phân tích trượt môn');
  const scan = button('Quét toàn bộ môn găng (F5)');
  const swap = button('Cho đổi môn tự chọn');
  await user.click(swap);
  await user.click(scan);
  expect(await screen.findByText('1/1 môn gây trễ, nhiều nhất 1 kỳ')).toBeTruthy();
  expect(api.rankFailureRisks).toHaveBeenCalledWith('mini_a', expect.objectContaining({
    baseline_semesters: fixtures.schedule.semesters, allow_elective_substitution: true,
    algorithm: 'branch_and_bound', time_limit_per_course_s: 1,
  }));
  const table = screen.getByRole('table', { name: 'Bảng xếp hạng môn găng' });
  expect(within(table).getByText('2')).toBeTruthy();
  await user.click(within(table).getByText('HK 2'));
  expect(await screen.findByText('+1 học kỳ')).toBeTruthy();
  expect(swap.getAttribute('aria-pressed')).toBe('true');
  const details = screen.getByRole('region', { name: 'Mô phỏng trượt ALGO1' });
  await waitFor(() => expect(document.activeElement).toBe(details));
  expect(api.impact).not.toHaveBeenCalled();

  await user.selectOptions(screen.getByLabelText('Thuật toán xếp lại'), 'list_heuristic');
  expect(table.isConnected).toBe(false);
  expect(details.isConnected).toBe(false);
  await user.click(scan);
  expect(api.rankFailureRisks).toHaveBeenLastCalledWith('mini_a', expect.objectContaining({
    algorithm: 'list_heuristic',
  }));
  button('Xem mô phỏng trượt ALGO1').focus();
  await user.keyboard('{Enter}');
  expect(await screen.findByText('+1 học kỳ')).toBeTruthy();
  expect(api.impact).not.toHaveBeenCalled();
});

test('Phân tích trượt môn: tác động dây chuyền và mô phỏng MDP', async () => {
  await openTab('Phân tích trượt môn');
  expect(screen.getByText('Chưa có lộ trình gốc để mô phỏng')).toBeTruthy();
  await openPlannerWithSchedule();
  await openTab('Phân tích trượt môn');

  await user.click(button(/^ALGO1/));
  await user.click(button('Phân tích tác động'));
  expect(await screen.findByText('+1 học kỳ')).toBeTruthy();
  expect(api.impact).toHaveBeenCalledWith(
    'mini_a',
    expect.objectContaining({ failed_courses: ['ALGO1'], baseline_semesters: fixtures.schedule.semesters }),
  );
  const table = screen.getByRole('table');
  expect(within(table).getAllByRole('row')).toHaveLength(1 + fixtures.impact.affected_courses.length);
  expect(within(table).getByText('Học lại')).toBeTruthy();

  await user.selectOptions(screen.getByRole('combobox', { name: 'Thêm môn khó' }), 'ALGO1');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Số kịch bản mô phỏng' }), '2000');
  await user.click(button('Chạy mô phỏng'));
  expect(await screen.findByText('Phân bố số học kỳ đến khi tốt nghiệp')).toBeTruthy();
  expect(api.uncertainty).toHaveBeenCalledWith(
    'mini_a',
    expect.objectContaining({ fail_probs: { ALGO1: 0.3 }, default_fail_prob: 0.05, runs: 2000, seed: 2026 }),
  );
  expect(screen.getByText('MDP chính xác: E[H*] = 3,69')).toBeTruthy();
  expect(screen.getByText('Không trượt: 3 kỳ. P90: 5 kỳ.')).toBeTruthy();
});

test.each([
  ['Sinh viên', 'student'],
  ['Cán bộ đào tạo', 'staff'],
])('Đăng nhập nhanh: %s', async (label, account) => {
  await user.click(button(/Đăng nhập/));
  const dialog = screen.getByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: label }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.login).toHaveBeenCalledWith(account, `${account}123`);
  expect(api.token).toBe(`token-of-${account}`);
  expect(screen.getByText(account)).toBeTruthy();

  // Chỉ cán bộ đào tạo được lưu tệp vào danh mục chung.
  await user.click(button(/Tải CTĐT/));
  expect(screen.queryByRole('button', { name: 'Lưu danh mục' }) !== null).toBe(account === 'staff');
});

test('Đăng nhập sai: lỗi hiện trong hộp thoại, hộp thoại không đóng', async () => {
  api.login.mockRejectedValueOnce(new Error('Sai tên đăng nhập hoặc mật khẩu.'));
  await user.click(button(/Đăng nhập/));
  const dialog = screen.getByRole('dialog');
  await user.type(within(dialog).getByLabelText('Tên đăng nhập'), 'student');
  await user.type(within(dialog).getByPlaceholderText('Tối thiểu 6 ký tự'), 'khong-dung');
  await user.click(within(dialog).getByRole('button', { name: 'Đăng nhập' }));
  expect(await within(dialog).findByText('Sai tên đăng nhập hoặc mật khẩu.')).toBeTruthy();
  expect(api.token).toBeNull();
});
