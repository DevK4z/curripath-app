const SKILL_ACRONYMS: Record<string, string> = {
  ai: 'AI',
  api: 'API',
  aws: 'AWS',
  bi: 'BI',
  cad: 'CAD',
  ci: 'CI',
  cd: 'CD',
  cicd: 'CI/CD',
  cnn: 'CNN',
  cpp: 'C++',
  cpu: 'CPU',
  cs: 'CS',
  css: 'CSS',
  cv: 'Computer Vision',
  db: 'Database',
  dbms: 'DBMS',
  devops: 'DevOps',
  dl: 'Deep Learning',
  dsa: 'DSA',
  eda: 'EDA',
  erp: 'ERP',
  etl: 'ETL',
  fpga: 'FPGA',
  gcp: 'GCP',
  gis: 'GIS',
  git: 'Git',
  gpu: 'GPU',
  hci: 'HCI',
  hpc: 'HPC',
  html: 'HTML',
  http: 'HTTP',
  iot: 'IoT',
  it: 'IT',
  js: 'JavaScript',
  k8s: 'Kubernetes',
  llm: 'LLM',
  ml: 'ML',
  mlops: 'MLOps',
  nlp: 'NLP',
  nosql: 'NoSQL',
  oop: 'OOP',
  os: 'OS',
  pcb: 'PCB',
  php: 'PHP',
  qa: 'QA',
  rest: 'REST',
  rl: 'Reinforcement Learning',
  rnn: 'RNN',
  ros: 'ROS',
  rtos: 'RTOS',
  sdk: 'SDK',
  seo: 'SEO',
  sql: 'SQL',
  tcp: 'TCP/IP',
  ts: 'TypeScript',
  ui: 'UI',
  ux: 'UX',
  uiux: 'UI/UX',
  vhdl: 'VHDL',
  vr: 'VR/AR',
  webgl: 'WebGL',
};

/** Chuyển mã kỹ năng (vd: `deep_learning`, `nlp`) thành nhãn dễ đọc (`Deep Learning`, `NLP`). */
export function formatSkill(raw: string): string {
  const key = raw.trim().toLowerCase();
  if (!key) return raw;
  if (SKILL_ACRONYMS[key]) return SKILL_ACRONYMS[key];
  return raw
    .trim()
    .split(/[_\-\s]+/)
    .filter(Boolean)
    .map((part) => {
      const lower = part.toLowerCase();
      if (SKILL_ACRONYMS[lower]) return SKILL_ACRONYMS[lower];
      return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
    })
    .join(' ');
}

/** Rút gọn tên học phần cho vừa ô trên sơ đồ, giữ số thứ tự ở cuối để không lẫn hai phần của một môn. */
export function truncateLabel(text: string, maxLen = 20): string {
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  const part = clean.match(/ (\d+|[IVX]+)$/)?.[0] ?? '';
  return `${clean.slice(0, maxLen - 1 - part.length).trimEnd()}…${part}`;
}

/** Định dạng ngắn ngày lưu lộ trình. */
export function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** Số thập phân kiểu Việt Nam (dấu phẩy). */
export const formatDecimal = (value: number, digits = 2): string =>
  value.toLocaleString('vi-VN', { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function parityLabel(parity: 'any' | 'odd' | 'even'): string {
  if (parity === 'odd') return 'Chỉ mở kỳ lẻ';
  if (parity === 'even') return 'Chỉ mở kỳ chẵn';
  return 'Mở mọi kỳ';
}

const GROUP_LABELS: Record<string, string> = {
  CHUYEN_SAU: 'chuyên sâu',
  LINH_VUC: 'lĩnh vực',
  THE_KY_21: 'thế kỷ 21',
  NGOAI_NGU_CN: 'ngoại ngữ chuyên ngành',
  KHOI_NGANH: 'khối ngành',
  BO_TRO: 'bổ trợ',
  BO_TRO_XH: 'bổ trợ',
  MODUN_4_5: 'mô-đun 4–5',
  MODUN_1_2_3_2TC: 'mô-đun 1–3 (môn 2 TC)',
  MODUN_1_2_3_3TC: 'mô-đun 1–3 (môn 3 TC)',
};

/** Tên nhóm tự chọn để đọc được; nhóm trong tệp tự tải lên thì chỉ bỏ dấu gạch dưới. */
export const groupLabel = (id: string): string => GROUP_LABELS[id] ?? id.replace(/_/g, ' ');
