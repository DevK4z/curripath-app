import { RUN_PLACE } from '../runtime.ts';

export interface EngineRequest {
  id: number;
  method: string;
  path: string;
  headers: Array<[string, string]>;
  body: ArrayBuffer;
}

export type EngineReply =
  | { status: string | null } // tiến độ khởi động; null là đã sẵn sàng
  | { id: number; status: number; headers: Record<string, string>; body: ArrayBuffer }
  | { id: number; error: string };

type Pending = { resolve: (r: Response) => void; reject: (e: Error) => void };

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();
const listeners = new Set<(status: string | null) => void>();

/** Theo dõi tiến độ khởi động bộ máy trong trình duyệt. */
export function onEngineStatus(listener: (status: string | null) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function getWorker(): Worker {
  if (worker) return worker;
  const created = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  created.onmessage = (event: MessageEvent<EngineReply>) => {
    const reply = event.data;
    if (!('id' in reply)) { listeners.forEach(l => l(reply.status)); return; }
    const waiting = pending.get(reply.id);
    pending.delete(reply.id);
    if (!waiting) return;
    if ('error' in reply) waiting.reject(new Error(`Không chạy được CurriPath trong ${RUN_PLACE}: ${reply.error}`));
    else waiting.resolve(new Response(reply.body, { status: reply.status, headers: reply.headers }));
  };
  created.onerror = () => {
    pending.forEach(p => p.reject(new Error(`Bộ máy CurriPath trong ${RUN_PLACE} đã dừng. Hãy thử lại.`)));
    pending.clear();
    created.terminate();
    worker = null;
  };
  worker = created;
  return created;
}

/** Cùng cách gọi với fetch, nhưng yêu cầu do Python trong Web Worker trả lời. */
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
  return new Promise<Response>((resolve, reject) => {
    pending.set(message.id, { resolve, reject });
    getWorker().postMessage(message, [body]);
  });
};
