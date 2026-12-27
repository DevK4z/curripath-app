/// <reference types="vite/client" />
// Chạy nguyên API CurriPath (FastAPI + curripath_core) trong trình duyệt bằng Pyodide,
// nên trang dùng được đầy đủ mà không cần triển khai máy chủ.
import fontBoldUrl from 'dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf?url';
import fontUrl from 'dejavu-fonts-ttf/ttf/DejaVuSans.ttf?url';
import { ENGINE_URL, IS_DESKTOP } from '../runtime';
import type { EngineReply, EngineRequest, EngineStatus } from './localFetch';
import packages from './packages.json';

const PYODIDE = IS_DESKTOP ? `${ENGINE_URL}pyodide/` : `https://cdn.jsdelivr.net/pyodide/v${packages.pyodide}/full/`;
const PYPI = IS_DESKTOP ? `${ENGINE_URL}wheels/` : 'https://files.pythonhosted.org/packages/';
// packages.json còn kê các gói thuần Python không có sẵn trong Pyodide; trình duyệt tự kiểm tra mã băm.

const ROOT = '/curripath';
const DB_PATH = `${ROOT}/curripath.db`;
const sources = {
  ...import.meta.glob<string>('../../../../core/src/curripath_core/*.py', { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob<string>('../../../../api/src/curripath_api/*.py', { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob<string>('../../../../data/*.csv', { query: '?raw', import: 'default', eager: true }),
};

interface PyProxy { toJs(options: object): unknown; destroy(): void }
interface Pyodide {
  FS: {
    mkdirTree(path: string): void;
    writeFile(path: string, data: string | Uint8Array): void;
    readFile(path: string): Uint8Array;
  };
  loadPackage(names: string[], options?: object): Promise<unknown>;
  unpackArchive(data: ArrayBuffer, format: string): void;
  runPython(code: string): unknown;
  toPy(value: unknown): unknown;
  globals: { get(name: string): (...args: unknown[]) => Promise<PyProxy> };
}

/** Một trang đang nối vào: chính worker này, hoặc một cổng của worker dùng chung. */
interface Client {
  postMessage(reply: EngineReply, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<EngineRequest>) => void) | null;
}
const clients = new Set<Client>();
let status: EngineStatus = { phase: 'idle' };
function report(next: EngineStatus) {
  status = next;
  clients.forEach(c => c.postMessage({ status }));
}
const starting = (text: string) => report({ phase: 'starting', text });

// --- Cơ sở dữ liệu (tài khoản, lộ trình đã lưu) nằm trong IndexedDB của trình duyệt ---
interface Saved { db: Uint8Array | null; secret: string }

async function store<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const idb = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('curripath', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('files');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = idb.transaction('files', mode);
      const request = run(tx.objectStore('files'));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    idb.close();
  }
}

const randomSecret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');

async function readSaved(): Promise<Saved | null> {
  try { return (await store<Saved | undefined>('readonly', s => s.get('db'))) ?? null; } catch { return null; }
}

let secret = '';
const writeSaved = (db: Uint8Array) => store('readwrite', s => s.put({ db, secret } satisfies Saved, 'db'));

/** Hai thẻ cùng mở thì lần lượt đọc rồi ghi, để không xóa lộ trình của nhau. */
const exclusive = <T,>(run: () => Promise<T>): Promise<T> =>
  navigator.locks ? navigator.locks.request('curripath-db', run) as Promise<T> : run();

async function addWheels(py: Pyodide, wheels: string[][]) {
  const files = await Promise.all(wheels.map(async ([path, sha256]) => {
    const digest = btoa(String.fromCharCode(...(sha256.match(/../g) ?? []).map(h => parseInt(h, 16))));
    const res = await fetch(PYPI + path, { integrity: `sha256-${digest}` });
    if (!res.ok) throw new Error(`Không tải được thư viện (HTTP ${res.status})`);
    return res.arrayBuffer();
  }));
  for (const file of files) py.unpackArchive(file, 'wheel');
}

async function boot(): Promise<Pyodide> {
  if (Object.keys(sources).length === 0) throw new Error('Bản dựng này không kèm mã CurriPath.');
  starting(IS_DESKTOP ? 'Đang chuẩn bị phần tính toán…' : 'Đang chuẩn bị phần tính toán (lần đầu tải khoảng 10 MB)…');
  const { loadPyodide } = await import(/* @vite-ignore */ `${PYODIDE}pyodide.mjs`) as { loadPyodide(o: object): Promise<Pyodide> };
  const py = await loadPyodide({ indexURL: PYODIDE });
  starting('Đang chuẩn bị phần tính toán: tải thư viện…');
  await Promise.all([py.loadPackage(packages.base.packages, { messageCallback: () => {} }), addWheels(py, packages.base.wheels)]);
  starting('Đang chuẩn bị phần tính toán: nạp thuật toán và dữ liệu…');
  // Giữ đúng cây thư mục của kho mã, vì API tìm dữ liệu theo vị trí tệp của nó.
  for (const [path, text] of Object.entries(sources)) {
    const target = `${ROOT}/${path.replace(/^(\.\.\/)+/, '')}`;
    py.FS.mkdirTree(target.slice(0, target.lastIndexOf('/')));
    py.FS.writeFile(target, text);
  }
  await exclusive(async () => {
    const saved = await readSaved();
    secret = saved?.secret || randomSecret();
    if (saved?.db) py.FS.writeFile(DB_PATH, saved.db);
    py.runPython(`import sys\nsys.path[:0] = [${JSON.stringify(`${ROOT}/core/src`)}, ${JSON.stringify(`${ROOT}/api/src`)}]\nfrom curripath_api import browser\nbrowser.start(${JSON.stringify(DB_PATH)}, ${JSON.stringify(`${ROOT}/data`)}, ${JSON.stringify(secret)})\ncurripath_handle = browser.handle`);
    // Lưu ngay để khóa phiên đăng nhập giữ nguyên ở lần mở sau. Trình duyệt cấm lưu thì vẫn chạy được.
    await writeSaved(py.FS.readFile(DB_PATH)).catch(() => {});
  });
  report({ phase: 'ready' });
  return py;
}

let pdfReady: Promise<void> | null = null;
async function preparePdf(py: Pyodide) {
  await Promise.all([
    py.loadPackage(packages.pdf.packages, { messageCallback: () => {} }),
    addWheels(py, packages.pdf.wheels),
    ...([['DejaVuSans.ttf', fontUrl], ['DejaVuSans-Bold.ttf', fontBoldUrl]].map(async ([name, url]) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error('Không tải được phông chữ cho PDF.');
      const font = new Uint8Array(await res.arrayBuffer());
      py.FS.mkdirTree(`${ROOT}/api/src/curripath_api/fonts`);
      py.FS.writeFile(`${ROOT}/api/src/curripath_api/fonts/${name}`, font);
    })),
  ]);
}

/** Pyodide đã sập (thường do hết bộ nhớ) thì không dùng lại được: bỏ đi để yêu cầu sau khởi động bản mới. */
function dropIfDead(py: Pyodide) {
  try { py.runPython('1'); } catch { engine = null; pdfReady = null; report({ phase: 'failed' }); }
}

async function call(py: Pyodide, { method, path, headers, body }: EngineRequest) {
  const result = await (async () => py.globals.get('curripath_handle')(method, path, py.toPy(headers), py.toPy(new Uint8Array(body))))()
    .catch(err => { dropIfDead(py); throw err; });
  const [status, outHeaders, bytes] = result.toJs({ dict_converter: Object.fromEntries }) as [number, Record<string, string>, Uint8Array];
  result.destroy();
  return { status, headers: outHeaders, body: bytes.slice().buffer as ArrayBuffer };
}

let engine: Promise<Pyodide> | null = null;

async function serve(request: EngineRequest) {
  engine ??= boot();
  const py = await engine.catch(err => { // mất mạng lúc tải thì lần sau thử lại
    engine = null;
    report({ phase: 'failed' });
    throw err;
  });
  if (request.path.startsWith('/api/v1/export/pdf')) {
    pdfReady ??= preparePdf(py);
    await pdfReady.catch(err => { pdfReady = null; throw err; });
  }
  const touchesDb = /^\/api\/v1\/(auth|plans)\b/.test(request.path) ||
    (request.method !== 'GET' && /^\/api\/v1\/curricula(\/[^/]+)?$/.test(request.path) && !request.path.endsWith('/validate'));
  if (!touchesDb) return call(py, request);
  return exclusive(async () => {
    const saved = await readSaved();
    if (saved?.db) py.FS.writeFile(DB_PATH, saved.db);
    const reply = await call(py, request);
    const changed = reply.status < 300 && request.method !== 'GET' && !request.path.endsWith('/auth/login');
    if (changed) {
      await writeSaved(py.FS.readFile(DB_PATH)).catch(() => {
        throw new Error(IS_DESKTOP
          ? 'Không lưu được dữ liệu trên máy này. Hãy kiểm tra dung lượng ổ đĩa.'
          : 'Trình duyệt không cho lưu dữ liệu (chế độ ẩn danh hoặc hết dung lượng).');
      });
    }
    return reply;
  });
}

// Python chỉ có một luồng: xử lý từng yêu cầu một, theo đúng thứ tự.
let queue: Promise<unknown> = Promise.resolve();
function listen(client: Client) {
  clients.add(client);
  client.onmessage = ({ data: request }) => {
    queue = queue.then(async () => {
      try {
        const reply = await serve(request);
        client.postMessage({ id: request.id, ...reply }, [reply.body]);
      } catch (err) {
        client.postMessage({ id: request.id, error: err instanceof Error ? err.message : String(err) });
      }
    });
  };
  client.postMessage({ status });
}

if ('onconnect' in self) {
  self.onconnect = (event: MessageEvent) => listen(event.ports[0] as Client);
} else {
  listen(self as unknown as Client);
}
