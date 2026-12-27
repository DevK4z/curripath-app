// Mở ứng dụng đã đóng gói khi bị chặn mạng và dùng thử như người dùng:
//   node scripts/smoke.mjs <đường dẫn tới tệp chạy> [thư mục để lưu ảnh chụp và PDF]
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const [executable, outDir] = process.argv.slice(2);
if (!executable) throw new Error('Thiếu đường dẫn tới tệp chạy của ứng dụng.');
if (outDir) await mkdir(outDir, { recursive: true });
const profile = await mkdtemp(path.join(os.tmpdir(), 'curripath-smoke-'));
const PORT = 9339;
// Máy giả lập (Rosetta, máy ảo) chậm hơn nhiều: đặt SMOKE_TIMEOUT_S lớn hơn.
const SLOW = { timeout: Number(process.env.SMOKE_TIMEOUT_S ?? 120) * 1000 };

async function withApp(run) {
  const child = spawn(path.resolve(executable), [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
  ], { stdio: 'inherit' });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  let browser;
  try {
    for (let i = 0; !browser; i++) {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`).catch(async (err) => {
        if (i > 60 || child.exitCode !== null) throw err;
        await new Promise((r) => setTimeout(r, 500));
      });
    }
    const context = browser.contexts()[0];
    const page = context.pages()[0] ?? await context.waitForEvent('page');
    page.setDefaultTimeout(SLOW.timeout);
    const outside = [];
    const errors = [];
    page.on('request', (r) => { if (!/^(app|blob|data):/.test(r.url())) outside.push(r.url()); });
    page.on('pageerror', (e) => errors.push(e.message));
    await run(page);
    assert.deepEqual(errors, [], 'trang báo lỗi JavaScript');
    assert.deepEqual(outside, [], 'ứng dụng gọi ra ngoài');
    // Đóng như khi người dùng thoát, để dữ liệu được ghi xong.
    await (await browser.newBrowserCDPSession()).send('Browser.close').catch(() => {});
    await Promise.race([exited, new Promise((r) => setTimeout(r, 10_000))]);
  } finally {
    if (child.exitCode === null) child.kill();
    await exited;
  }
}

/** Nút chọn tệp bật ngay khi trang mở; Python chưa chạy xong thì tệp được xếp hàng đợi. */
async function openTranscript(page) {
  await button(page, 'Nhập bảng điểm').click(SLOW);
  await button(page, 'Chọn tệp bảng điểm').click({ ...SLOW, trial: true });
}
const button = (page, name) => page.getByRole('button', { name, exact: true });
const shot = async (page, name) => { if (outDir) await page.screenshot({ path: path.join(outDir, `${name}.png`) }); };
const PLAN = 'Lộ trình thử nghiệm';
const TRANSCRIPT = 'code,grade\nPHI1006,8.0\nPEC1008,3.0\nXXX9999,7\n';
const CURRICULUM = 'code,name,credits,prereqs\nA101,Nhập môn,3,\nA102,Cơ sở,3,A101\nA103,Đồ án,4,A102\n';

await withApp(async (page) => {
  await openTranscript(page);
  await shot(page, '1-ctdt');
  await page.getByLabel('Tệp bảng điểm').setInputFiles({ name: 'diem.csv', mimeType: 'text/csv', buffer: Buffer.from(TRANSCRIPT) });
  await page.getByText('XXX9999').waitFor(SLOW);
  await shot(page, '2-bang-diem');

  await button(page, 'Lập lộ trình').click();
  await button(page, 'Tối ưu lộ trình').click(SLOW);
  await page.getByText(/^HK \d/).first().waitFor(SLOW);
  await shot(page, '3-lo-trinh');

  // Giữ lại tệp mà trang tạo ra thay vì mở hộp thoại lưu của hệ điều hành.
  await page.evaluate(() => {
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => { window.lastBlob = blob; return create(blob); };
    HTMLAnchorElement.prototype.click = function () {};
  });
  await button(page, 'Xuất PDF').click();
  await page.getByText('Đã tải xuống tệp PDF').waitFor(SLOW);
  const pdf = Buffer.from(await page.evaluate(async () => Array.from(new Uint8Array(await window.lastBlob.arrayBuffer()))));
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.includes('DejaVuSans'), 'PDF không nhúng phông có dấu tiếng Việt');
  if (outDir) await writeFile(path.join(outDir, 'lo-trinh.pdf'), pdf);

  await button(page, 'Đăng nhập để lưu').click();
  await page.getByRole('dialog').getByRole('button', { name: /sinh viên/i }).click();
  await page.getByLabel('Tên lộ trình để lưu').fill(PLAN);
  await button(page, 'Lưu lộ trình').click();
  await page.getByRole('cell', { name: PLAN, exact: true }).waitFor(SLOW);

  await button(page, 'CTĐT & Hasse').click();
  await button(page, 'Tải CTĐT riêng').click();
  await page.getByLabel('Tệp chương trình đào tạo').setInputFiles({ name: 'rieng.csv', mimeType: 'text/csv', buffer: Buffer.from(CURRICULUM) });
  await page.getByText('Đồ án').first().waitFor(SLOW);
  await shot(page, '4-ctdt-rieng');
});

await withApp(async (page) => {
  await openTranscript(page);
  await button(page, 'Lập lộ trình').click();
  await page.getByRole('cell', { name: PLAN, exact: true }).waitFor(SLOW);
  await shot(page, '5-mo-lai');
});
console.log('Đạt: chạy không cần mạng, nhập bảng điểm và CTĐT, lập lộ trình, xuất PDF, giữ lộ trình đã lưu sau khi mở lại.');
