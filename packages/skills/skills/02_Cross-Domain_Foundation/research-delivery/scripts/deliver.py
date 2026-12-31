"""Produce a paired or grouped report with a reviewed copy of plot_individuals.py."""
import argparse
import csv
import hashlib
import io
from pathlib import Path
import re
import shlex
import subprocess
import sys
from tempfile import TemporaryDirectory

PLOT_SHA256 = "e04649fd862067fc3fd1c7442538018732bab9afe94efb717ca02605300eff09"


def arguments():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("csv", type=Path)
    p.add_argument("--out", type=Path, required=True, help="New directory, never an existing one")
    p.add_argument("--kind", choices=("paired", "grouped"), required=True)
    for key in ("id", "group", "value"):
        p.add_argument("--" + key, required=True)
    for key in ("time", "before", "after", "unit"):
        p.add_argument("--" + key)
    p.add_argument("--lang", choices=("zh", "en"), required=True)
    p.add_argument("--synthetic", action="store_true", help="Label the example on the report and figure")
    p.add_argument("--slides", action="store_true")
    p.add_argument("--label-ids", action="store_true", help="Only for short, shareable paired IDs")
    return p.parse_args()


def label(value):
    if not value.isprintable() or "`" in value:
        raise ValueError("Use printable single-line labels without backticks")
    return "`" + value + "`"


def report(a, rows, data, options):
    zh, pairs = a.lang == "zh", a.kind == "paired"
    def tr(cn, en):
        return cn if zh else en
    title = tr("配对变化" if pairs else "分组观测", "Paired changes" if pairs else "Grouped observations")
    if a.synthetic:
        title = tr("合成示例 · ", "Synthetic example · ") + title
    metric = label(a.value)
    unit = label(a.unit) if a.unit else tr("未提供单位", "unit not supplied")
    subject = {"mouse": "小鼠", "participant": "参与者"}.get(a.id, label(a.id)) if zh else label(a.id)
    lines = [f"# {title} · {metric}", "",
             tr("版本", "Revision") + " " + label(a.out.name) + tr(" · 描述性结果，待复核", " · Descriptive draft, not independently reviewed"), ""]
    for row in rows:
        group = label(row["group"])
        group_zh = {"control": "对照组", "treated": "处理组"}.get(row["group"], group + " 组")
        count = f"{row['n']}/{row['total']}"
        number = row["mean_change" if pairs else "mean"]
        estimate = tr("无法计算", "unavailable")
        if number:
            estimate = ("+" if pairs and float(number) > 0 else "") + number.removesuffix(".0")
        if pairs:
            lines.append(tr(f"{group_zh}的完整配对数为 {count}，平均变化量为 {estimate}。",
                            f"{group} had {count} complete pairs. Mean change was {estimate}."))
        else:
            lines.append(tr(f"{group_zh}的有效观测数为 {count}，均值为 {estimate}。",
                            f"{group} had {count} observed values. The mean was {estimate}."))
        lines.append("")
    lines.extend([f"![{title}](figure.png)", ""])
    if pairs:
        first, last = label(a.before), label(a.after)
        legend = tr(f"每条线连接同一{subject}的两次观测。单次观测用空心点标出。变化量按 {last} 减 {first} 计算，只对完整配对取平均。",
                    f"Lines join visits for one {label(a.id)}. Open circles show unpaired observations. Changes are {last} minus {first}, averaged over complete pairs only.")
    else:
        legend = tr(f"每个点对应一个{subject}，横线为组均值。", f"Each point represents one {label(a.id)}. Horizontal lines show group means.")
    lines.append(tr(f"**图 1.** {metric}（{unit}）。{legend}分母为该组在原表中出现过的不同 ID 数。",
                    f"**Figure 1.** {metric} ({unit}). {legend} Denominators count distinct IDs represented per group."))
    if pairs and a.label_ids:
        with io.StringIO(data.decode("utf-8-sig"), newline="") as f:
            seen = {}
            for r in csv.DictReader(f):
                visits = seen.setdefault(r[a.id].strip(), set())
                if r[a.value].strip().casefold() not in {"", "na", "n/a", "nan", "null"}:
                    visits.add(r[a.time].strip())
        for visit in (a.before, a.after):
            absent = [label(i) for i, v in seen.items() if visit not in v]
            if absent:
                when = {"baseline": "基线", "followup": "随访"}.get(visit, label(visit))
                who = ", ".join(absent)
                lines.extend(["", tr(f"{who} 缺少{when}记录。", f"{who} missing at {label(visit)}.")])
    cmd = shlex.join(["python3", "-I", "deliver.py", "INPUT.csv", *options, "--out", "NEW_OUTPUT"])
    lines.extend(["", tr("## 复核与重跑", "## Verify and rerun"), "",
                  tr("[汇总表](figure.csv) · [报告脚本](deliver.py) · [绘图脚本](plot_individuals.py)",
                     "[Summary](figure.csv) · [Report script](deliver.py) · [Plot script](plot_individuals.py)"), "",
                  tr("输入文件", "Input") + f" SHA-256 `{hashlib.sha256(data).hexdigest()}`", "",
                  tr("在本目录用 Python 3.9+ 和 Matplotlib 运行。将 INPUT.csv 换为原表路径，NEW_OUTPUT 换为新目录。",
                     "Run here with Python 3.9+ and Matplotlib. Replace INPUT.csv with the original table path and NEW_OUTPUT with a new directory."), "",
                  "```sh", cmd, "```", ""])
    return "\n".join(lines)


def main():
    a = arguments()
    if a.out.exists() or a.out.is_symlink():
        raise ValueError("Output already exists. Choose a new directory.")
    here = Path(__file__).resolve()
    plot = here.with_name("plot_individuals.py")
    if plot.is_symlink() or not plot.is_file():
        raise ValueError("Save the reviewed plot_individuals.py beside this script first.")
    renderer = plot.read_bytes()
    if hashlib.sha256(renderer).hexdigest() != PLOT_SHA256:
        raise ValueError("Unrecognized plotting script. Stop and review the bundled version.")
    data = a.csv.read_bytes()
    options = []
    for key in ("kind", "id", "group", "value", "time", "before", "after", "unit", "lang"):
        val = getattr(a, key)
        if val is not None:
            label(val)
            options.extend(["--" + key, val])
    if a.slides:
        options.append("--slides")
    if a.label_ids:
        options.append("--label-ids")
    with TemporaryDirectory(dir=a.out.parent) as tmp:
        folder = Path(tmp)
        (folder / "plot_individuals.py").write_bytes(renderer)
        (folder / "deliver.py").write_bytes(here.read_bytes())
        (folder / "input.csv").write_bytes(data)
        title = []
        if a.synthetic:
            title = ["--title", ("合成示例 · " if a.lang == "zh" else "Synthetic example · ") + a.value]
        subprocess.run([sys.executable, "-I", "plot_individuals.py", "input.csv", *options,
                        *title, "--out", "figure"], cwd=folder, check=True)
        if a.synthetic:
            options.append("--synthetic")
        with (folder / "figure.csv").open(encoding="utf-8", newline="") as f:
            text = report(a, list(csv.DictReader(f)), data, options)
        (folder / "report.md").write_text(text, encoding="utf-8")
        if data != a.csv.read_bytes():
            raise ValueError("Input changed during analysis. Review the new version and run again.")
        a.out.mkdir(mode=0o700)
        for name in ("deliver.py", "plot_individuals.py", "figure.csv", "figure.png", "report.md"):
            with (a.out / name).open("xb") as output:
                output.write((folder / name).read_bytes())
    print(a.out / "report.md")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, csv.Error, subprocess.CalledProcessError) as exc:
        raise SystemExit(f"deliver: {exc}")
