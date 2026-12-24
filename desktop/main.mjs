// Vỏ ứng dụng máy tính của CurriPath. Giao diện và API Python (chạy bằng Pyodide) là
// đúng bản của trang web; ở đây chỉ mở cửa sổ và phục vụ tệp đóng kèm, không cần mạng.
import { app, BrowserWindow, dialog, Menu, nativeTheme, protocol, session, shell } from 'electron';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const ORIGIN = 'app://curripath';
const HOME = `${ORIGIN}/index.html`;
const REPO = 'https://github.com/DevK4z/curripath-app';
const ROOT = import.meta.dirname;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

// IndexedDB, Web Worker, navigator.locks và crypto chỉ chạy trên nguồn gốc an toàn.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

/** /engine/... là Pyodide và thư viện; còn lại là bản dựng của frontend. */
function resolveFile(url) {
  const { host, pathname } = new URL(url);
  if (host !== 'curripath') return null;
  const inEngine = pathname.startsWith('/engine/');
  const base = path.join(ROOT, inEngine ? 'engine' : 'web');
  const file = path.resolve(base, `.${decodeURIComponent(inEngine ? pathname.slice('/engine'.length) : pathname)}`);
  return file.startsWith(base + path.sep) ? file : null;
}

/** Trang có một đoạn script nhỏ trong HTML để chọn màu nền; chỉ cho đúng đoạn đó chạy. */
async function contentSecurityPolicy() {
  const html = await readFile(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map(([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`);
  return [
    "default-src 'none'",
    `script-src 'self' 'wasm-unsafe-eval' ${inline.join(' ')}`,
    "worker-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    // Người dùng có thể nhập địa chỉ máy chủ CurriPath riêng.
    "connect-src 'self' https: http://localhost:* http://127.0.0.1:*",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

function serveFiles(csp) {
  protocol.handle('app', async (request) => {
    try {
      const file = resolveFile(request.url);
      if (!file) return new Response('Không có quyền', { status: 403 });
      return new Response(await readFile(file), {
        headers: {
          'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
          'Content-Security-Policy': csp,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch {
      return new Response('Không tìm thấy', { status: 404 });
    }
  });
}

/** Chỉ mở liên kết https, và mở bằng trình duyệt của máy. */
function openOutside(url) {
  if (url.startsWith('https://')) void shell.openExternal(url);
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 400,
    minHeight: 560,
    show: false,
    title: 'CurriPath',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111815' : '#ffffff',
    ...(process.platform === 'linux' && { icon: path.join(ROOT, 'build', 'icon.png') }),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (event) => {
    if (event.url.startsWith(`${ORIGIN}/`)) return;
    event.preventDefault();
    openOutside(event.url);
  });
  void win.loadURL(HOME);
  return win;
}

function buildMenu() {
  const mac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{
      label: 'CurriPath',
      submenu: [
        { role: 'about', label: 'Giới thiệu CurriPath' },
        { type: 'separator' },
        { role: 'hide', label: 'Ẩn CurriPath' },
        { role: 'hideOthers', label: 'Ẩn các ứng dụng khác' },
        { role: 'unhide', label: 'Hiện tất cả' },
        { type: 'separator' },
        { role: 'quit', label: 'Thoát CurriPath' },
      ],
    }] : []),
    {
      label: 'Tệp',
      submenu: [mac ? { role: 'close', label: 'Đóng cửa sổ' } : { role: 'quit', label: 'Thoát' }],
    },
    {
      label: 'Sửa',
      submenu: [
        { role: 'undo', label: 'Hoàn tác' },
        { role: 'redo', label: 'Làm lại' },
        { type: 'separator' },
        { role: 'cut', label: 'Cắt' },
        { role: 'copy', label: 'Sao chép' },
        { role: 'paste', label: 'Dán' },
        { role: 'selectAll', label: 'Chọn tất cả' },
      ],
    },
    {
      label: 'Xem',
      submenu: [
        { role: 'reload', label: 'Tải lại' },
        { type: 'separator' },
        { role: 'zoomIn', label: 'Phóng to' },
        { role: 'zoomOut', label: 'Thu nhỏ' },
        { role: 'resetZoom', label: 'Cỡ gốc' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Toàn màn hình' },
      ],
    },
    {
      role: 'help',
      label: 'Trợ giúp',
      submenu: [
        { label: 'Mã nguồn và hướng dẫn', click: () => openOutside(REPO) },
        ...(mac ? [] : [{ role: 'about', label: 'Giới thiệu CurriPath' }]),
      ],
    },
  ]));
}

// Hai cửa sổ của hai tiến trình sẽ tranh nhau cơ sở dữ liệu, nên chỉ cho chạy một tiến trình.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('activate', () => { if (app.isReady() && BrowserWindow.getAllWindows().length === 0) createWindow(); });

  // Không `await` ở cấp ngoài cùng: Electron chờ tệp này nạp xong rồi mới báo sẵn sàng.
  app.whenReady().then(async () => {
    app.setAboutPanelOptions({ applicationName: 'CurriPath', copyright: 'Đề tài 05, Toán rời rạc. Trường Đại học Việt Nhật, ĐHQGHN' });
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, allow) => allow(false));
    serveFiles(await contentSecurityPolicy());
    buildMenu();
    createWindow();
  }).catch((err) => {
    dialog.showErrorBox('Không mở được CurriPath', String(err?.message ?? err));
    app.exit(1);
  });
}
