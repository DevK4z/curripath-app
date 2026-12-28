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
# Thời gian theo cỡ dữ liệu: bảng số mũ và các điểm của biểu đồ log-log
def vi(x: float, digits: int) -> str:
    return f"{x:.{digits}f}".replace(".", "{,}")


def ms(x: float) -> str:
    return size(round(x)) if x >= 100 else vi(x, 3 if x < 1 else 2)


def size(n: int) -> str:
    return f"{n:,}".replace(",", ".") if n >= 1000 else str(n)


BOUND = {
    "kahn": ("$O(n+m)$", "1"), "dfs": ("$O(n+m)$", "1"),
    "reduction": ("$O((n+m)n/\\omega+m\\log n)$", "từ 1 lên 2"),
    "hu": ("$O((n^2/k+n)\\log n+m)$", "2, kèm $\\log n$"),
    "warshall_bitset": ("$O(n^3/\\omega)$", "từ 2 lên 3"),
    "warshall_matrix": ("$O(n^3)$", "3"),
}
STYLE = {"kahn": "blue,mark=o", "dfs": "red,dashed,mark=x", "reduction": "brown,mark=square*",
         "hu": "black,mark=triangle*", "warshall_bitset": "teal,mark=diamond*", "warshall_matrix": "violet,mark=*"}
scaling = json.loads((RES / "scaling.json").read_text(encoding="utf-8"))["algorithms"]
table, plot = "", ""
for a in scaling:
    pts, (bound, expected) = a["points"], BOUND[a["key"]]
    label = a["label"].replace("k = 5", "$k=5$")
    table += " & ".join([
        label, bound, f'{size(pts[0]["n"])}–{size(pts[-1]["n"])}',
        f'{ms(pts[0]["median_ms"])} $\\to$ {ms(pts[-1]["median_ms"])}', expected,
        vi(a["slope_first3"], 2), vi(a["slope_last3"], 2),
    ]) + " \\\\\n"
    coords = " ".join(f'({p["n"]},{p["median_ms"]})' for p in pts)
    plot += f'\\addplot[{STYLE[a["key"]]},mark size=1.8pt,mark options=solid] coordinates {{{coords}}};\n\\addlegendentry{{{label}}}\n'
(OUT / "scaling.tex").write_text(table, encoding="utf-8")
(OUT / "scaling_plot.tex").write_text(plot, encoding="utf-8")

print({p.name: len(p.read_text().splitlines()) for p in sorted(OUT.glob("*.tex"))})
