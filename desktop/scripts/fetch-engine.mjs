// Gom Pyodide và các gói Python vào desktop/engine để ứng dụng chạy không cần mạng.
// Lõi Pyodide lấy từ gói npm `pyodide` (package-lock.json giữ mã băm); gói Python tải về
// được so với mã băm trong pyodide-lock.json hoặc packages.json trước khi ghi.
import { createHash } from 'node:crypto';
import { access, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const desktop = path.join(import.meta.dirname, '..');
const npmPyodide = path.join(desktop, 'node_modules', 'pyodide');
const out = path.join(desktop, 'engine');
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

const wanted = await readJson(path.join(desktop, '..', 'frontend', 'src', 'curripath', 'engine', 'packages.json'));
const { version } = await readJson(path.join(npmPyodide, 'package.json'));
if (version !== wanted.pyodide) {
  throw new Error(`Trang web dùng Pyodide ${wanted.pyodide} nhưng desktop/package.json ghi ${version}. Hãy sửa cho khớp.`);
}

async function save(url, file, sha256) {
  const matches = (data) => createHash('sha256').update(data).digest('hex') === sha256;
  const old = await readFile(file).catch(() => null);
  if (old && matches(old)) return;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Không tải được ${url} (HTTP ${res.status})`);
  const data = Buffer.from(await res.arrayBuffer());
  if (!matches(data)) throw new Error(`Sai mã băm: ${url}`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
  console.log(`${path.basename(file)}  ${(data.length / 1024).toFixed(0)} kB`);
}

const core = path.join(out, 'pyodide');
await mkdir(core, { recursive: true });
for (const name of ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']) {
  await access(path.join(npmPyodide, name));
  await copyFile(path.join(npmPyodide, name), path.join(core, name));
}

const { packages } = await readJson(path.join(npmPyodide, 'pyodide-lock.json'));
const needed = new Set();
const add = (raw) => {
  const name = raw.toLowerCase().replace(/[-_.]+/g, '-'); // lock ghi lẫn pydantic_core và pydantic-core
  const pkg = packages[name];
  if (!pkg) throw new Error(`Pyodide ${version} không có gói ${name}`);
  if (needed.has(name)) return;
  needed.add(name);
  pkg.depends.forEach(add);
};
[...wanted.base.packages, ...wanted.pdf.packages].forEach(add);
for (const name of needed) {
  const { file_name: file, sha256 } = packages[name];
  await save(`https://cdn.jsdelivr.net/pyodide/v${version}/full/${file}`, path.join(core, file), sha256);
}
for (const [file, sha256] of [...wanted.base.wheels, ...wanted.pdf.wheels]) {
  await save(`https://files.pythonhosted.org/packages/${file}`, path.join(out, 'wheels', file), sha256);
}
console.log(`Đủ Pyodide ${version}, ${needed.size} gói Pyodide và ${wanted.base.wheels.length + wanted.pdf.wheels.length} gói PyPI.`);
