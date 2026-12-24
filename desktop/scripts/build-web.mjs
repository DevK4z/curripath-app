// Dựng frontend cho ứng dụng máy tính: Pyodide lấy từ tệp đóng kèm thay vì CDN.
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const desktop = path.join(import.meta.dirname, '..');
execFileSync('npm', ['run', 'build', '--', '--outDir', path.join(desktop, 'web'), '--emptyOutDir'], {
  cwd: path.join(desktop, '..', 'frontend'),
  stdio: 'inherit',
  shell: process.platform === 'win32', // npm trên Windows là npm.cmd
  env: { ...process.env, VITE_ENGINE_URL: 'app://curripath/engine/', VITE_CURRIPATH_API_URL: '' },
});
