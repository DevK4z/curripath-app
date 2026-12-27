import { IS_DESKTOP, RUN_PLACE } from '../runtime.ts';

declare global {
  /** Chrome và Edge: worker dùng chung sống thêm một lúc sau khi trang cuối đóng. Trình duyệt khác bỏ qua. */
  interface WorkerOptions { extendedLifetime?: boolean }
}

export interface EngineRequest {
  id: number;
  method: string;
  path: string;
  headers: Array<[string, string]>;
  body: ArrayBuffer;
}

/** `idle`: chưa cần khởi động; `failed`: khởi động hỏng, yêu cầu tiếp theo sẽ thử lại. */
export type EngineStatus =
  | { phase: 'idle' | 'ready' | 'failed' }
  | { phase: 'starting'; text: string };

export type EngineReply =
  | { status: EngineStatus }
  | { id: number; status: number; headers: Record<string, string>; body: ArrayBuffer }
  | { id: number; error: string };

type Pending = { resolve: (r: Response) => void; reject: (e: Error) => void };
type Channel = Pick<MessagePort, 'postMessage'>;

/** Worker dùng chung trả lời ngay khi rảnh; quá hạn này là nó đang bận tính hoặc không chạy được. */
const SHARED_REPLY_MS = 3000;

let channel: Promise<Channel> | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();
const listeners = new Set<(status: EngineStatus) => void>();

/** Theo dõi trạng thái của bộ máy trong trình duyệt. */
export function onEngineStatus(listener: (status: EngineStatus) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function receive(event: MessageEvent<EngineReply>) {
  const reply = event.data;
  if (!('id' in reply)) { listeners.forEach(l => l(reply.status)); return; }
  const waiting = pending.get(reply.id);
  pending.delete(reply.id);
  if (!waiting) return;
  if ('error' in reply) waiting.reject(new Error(`Không chạy được CurriPath trong ${RUN_PLACE}: ${reply.error}`));
  else waiting.resolve(new Response(reply.body, { status: reply.status, headers: reply.headers }));
}

function openOwnWorker(): Channel {
  const created = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  created.onmessage = receive;
  created.onerror = () => {
    pending.forEach(p => p.reject(new Error(`Bộ máy CurriPath trong ${RUN_PLACE} đã dừng. Hãy thử lại.`)));
    pending.clear();
    created.terminate();
    channel = null;
    listeners.forEach(l => l({ phase: 'failed' }));
  };
  return created;
}

/**
 * Worker dùng chung giữ Python đã khởi động cho mọi thẻ. Với `extendedLifetime` (Chrome, Edge) nó còn sống
 * thêm một lúc sau khi thẻ cuối đóng, nên tải lại trang không phải khởi động lại. Trả về null nếu không dùng được.
 */
function openSharedWorker(): Promise<Channel | null> {
  return new Promise(resolve => {
    let port: MessagePort;
    const giveUp = () => { clearTimeout(timer); if (port) { port.onmessage = null; port.close(); } resolve(null); };
    const timer = setTimeout(giveUp, SHARED_REPLY_MS);
    try {
      const shared = new SharedWorker(new URL('./worker.ts', import.meta.url), { type: 'module', extendedLifetime: true });
      shared.onerror = giveUp;
      port = shared.port;
      port.onmessage = event => { // worker chào bằng trạng thái hiện tại
        clearTimeout(timer);
        shared.onerror = null;
        port.onmessage = receive;
        receive(event);
        resolve(port);
      };
    } catch {
      giveUp();
    }
  });
}

const openChannel = async (): Promise<Channel> =>
  (!IS_DESKTOP && typeof SharedWorker !== 'undefined' && await openSharedWorker()) || openOwnWorker();

/** Cùng cách gọi với fetch, nhưng yêu cầu do Python trong worker trả lời. Gọi trước khi Python sẵn sàng thì được xếp hàng. */
export const localFetch: typeof fetch = async (input, init) => {
  const url = new URL(String(input), 'http://curripath.local');
  const request = new Request(url, init); // trình duyệt tự mã hóa FormData và đặt boundary
  const body = await request.arrayBuffer();
  const message: EngineRequest = {
    id: nextId++,
    method: request.method,
    path: url.pathname + url.search,
    headers: [...request.headers],
    body,
  };
  channel ??= openChannel();
  const target = await channel;
  return new Promise<Response>((resolve, reject) => {
    pending.set(message.id, { resolve, reject });
    target.postMessage(message, [body]);
  });
};
