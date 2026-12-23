"""Sinh bảng và biểu đồ LaTeX từ benchmarks/results. Chạy: python3 gen_tables.py"""
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
RES = HERE.parents[1] / "benchmarks" / "results"
OUT = HERE / "generated"
OUT.mkdir(exist_ok=True)


def md_table(name: str, title: str) -> list[list[str]]:
    """Các dòng dữ liệu của bảng đầu tiên sau tiêu đề '## title'."""
    text = (RES / name).read_text(encoding="utf-8")
    part = text.split(f"## {title}", 1)[1].split("\n## ", 1)[0]
    rows = [r for r in part.splitlines() if r.startswith("|")]
    return [[c.strip() for c in r.strip("|").split("|")] for r in rows[2:]]


def tex(cell: str) -> str:
    cell = cell.replace("\\", "").replace("%", "\\%").replace("—", "–").replace("**", "")
    cell = cell.replace("2 − 1/k", "$2-1/k$").replace("−", "$-$")
    cell = re.sub(r"(\d)\.(\d)", r"\1{,}\2", cell) if "$" not in cell else cell
    return cell


def write(name: str, rows: list[list[str]]) -> None:
    body = "".join(" & ".join(tex(c) for c in r) + " \\\\\n" for r in rows)
    (OUT / f"{name}.tex").write_text(body, encoding="utf-8")


write("n1_graph", md_table("n1_curricula.md", "Đồ thị"))
write("n1_full", md_table("n1_curricula.md", "Số kỳ tối thiểu, dữ liệu đầy đủ"))
write("n1_doc", md_table("n1_curricula.md", "Số kỳ tối thiểu, chỉ dùng"))
write("n2_bnb", md_table("n2_scheduling.md", "Nhánh cận so với"))
heur = md_table("n2_scheduling.md", "Từng heuristic")
short = {"Ngẫu nhiên, p = 0,10–0,35": "Ngẫu nhiên", "Thưa, khoảng 1 cạnh mỗi môn": "Thưa",
         "Phân tầng": "Phân tầng", "Lịch kín cho trước": "Lịch kín"}
algo = {"Danh sách (đường dài nhất)": "Danh sách", "Coffman–Graham": "Coffman–Graham"}
write("n2_heur", [[short[r[0]], r[1], algo[r[2]], r[3], r[4], r[5], r[6], r[8]] for r in heur])
adv = md_table("n2_scheduling.md", "Tìm trường hợp xấu")
write("n2_adv", [[r[0], algo[r[1]], r[2], r[3], r[4], r[5]] for r in adv])
write("n2_wsc", md_table("n2_scheduling.md", "Phủ kỹ năng"))

write("pareto", md_table("pareto.md", "Bốn chương trình"))

# Bảng M4 và thời gian chạy nhánh cận từ JSON
n1 = json.loads((RES / "n1_curricula.json").read_text(encoding="utf-8"))
rows = []
for cur in n1["curricula"]:
    for full, doc in zip(cur["schedules"], cur["schedules_document_only"]):
        rows.append([
            cur["label"], f'{full["max_courses"]}/{full["max_credits"]}',
            str(full["bnb_lb"]), str(full["bnb_ub"]), f'{full["bnb_gap"]:.1f}', full["bnb_status"],
            f'{full["bnb_runtime_ms"]:.3f}', f'{doc["bnb_runtime_ms"]:.3f}',
        ])
write("n1_m4", rows)
print({p.name: len(p.read_text().splitlines()) for p in sorted(OUT.glob("*.tex"))})
