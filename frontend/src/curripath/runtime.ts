// Bản máy tính (desktop/) dùng chung mã giao diện với trang web, chỉ khác nơi lấy Pyodide.
const env = (import.meta as unknown as { env?: Record<string, string> }).env;

/** Nơi chứa Pyodide và thư viện đóng kèm ứng dụng máy tính; trang web để trống và tải từ CDN. */
export const ENGINE_URL = env?.VITE_ENGINE_URL || '';
export const IS_DESKTOP = ENGINE_URL !== '';
export const RUN_PLACE = IS_DESKTOP ? 'ứng dụng' : 'trình duyệt';
