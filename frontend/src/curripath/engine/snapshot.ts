// Danh mục tích hợp sẵn, do chính API trả lời lúc dựng (frontend/scripts/make_catalog.py),
// để trang mở và dùng được ngay trong khi Python còn đang khởi động.
import type { CurriculumDetail, CurriculumSummary, HasseResponse } from '../client';
import catalog from './catalog.json';

export const SNAPSHOT = catalog as unknown as {
  summaries: CurriculumSummary[];
  curricula: Partial<Record<string, { detail: CurriculumDetail; hasse: HasseResponse }>>;
};
