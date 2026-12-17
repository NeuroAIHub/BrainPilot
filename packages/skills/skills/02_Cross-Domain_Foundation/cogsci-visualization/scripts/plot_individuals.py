"""Draw paired observations or grouped individual values from a long CSV."""
import argparse
import csv
import math
from collections import Counter
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from textwrap import fill

MISSING = {"", "na", "n/a", "nan", "null"}
COLORS = ("#0072B2", "#D55E00", "#009E73", "#CC79A7", "#6B5CA5", "#947027")


def arguments():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("csv", type=Path)
    p.add_argument("--kind", choices=("paired", "grouped"), required=True)
    for column in ("id", "group", "value"):
        p.add_argument("--" + column, required=True, metavar="COLUMN")
    for option in ("time", "before", "after", "title", "ylabel"):
        p.add_argument("--" + option)
    p.add_argument("--unit", default="")
    p.add_argument("--lang", choices=("en", "zh"), default="en")
    p.add_argument("--slides", action="store_true", help="Larger text for projection")
    p.add_argument("--out", type=Path, required=True, help="Output prefix, without extension")
    p.add_argument("--label-ids", action="store_true", help="Label sparse pairs with short, shareable IDs")
    p.add_argument("--force", action="store_true", help="Replace existing output files")
    a = p.parse_args()
    if a.kind == "paired":
        if not all((a.time, a.before, a.after)) or a.before == a.after:
            p.error("paired requires --time and distinct --before and --after values")
    elif any(v is not None for v in (a.time, a.before, a.after)):
        p.error("grouped expects one row per individual, without time options")
    if a.label_ids and a.kind != "paired":
        p.error("--label-ids is for paired plots")
    return a


def load(a):
    columns = [a.id, a.group, a.value] + ([a.time] if a.time else [])
    if len(set(columns)) != len(columns):
        raise ValueError("ID, group, value and time must use distinct columns")
    groups, owners = {}, {}
    with a.csv.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        names = reader.fieldnames or []
        if len(set(names)) != len(names) or any(not name.strip() for name in names):
            raise ValueError("empty or duplicate column name")
        for column in columns:
            if column not in names:
                raise ValueError(f"column {column!r} not found; available: {names}")
        for row in reader:
            line = reader.line_num
            if None in row or None in row.values():
                raise ValueError(f"line {line}: incorrect field count; leave missing cells empty")
            who, group, raw = (row[c].strip() for c in columns[:3])
            if not who or not group:
                raise ValueError(f"line {line}: missing ID or group")
            if owners.setdefault(who, group) != group:
                raise ValueError(f"line {line}: ID {who!r} occurs in multiple groups")
            time = row[a.time].strip() if a.time else None
            if a.time and time not in (a.before, a.after):
                raise ValueError(f"line {line}: unexpected or missing time {time!r}")
            person = groups.setdefault(group, {}).setdefault(who, {})
            if time in person:
                raise ValueError(f"line {line}: duplicate observation for {who!r} at {time!r}")
            if raw.casefold() in MISSING:
                person[time] = None
                continue
            try:
                value = float(raw)
            except ValueError:
                raise ValueError(f"line {line}: nonnumeric value in {a.value!r}") from None
            if not math.isfinite(value):
                raise ValueError(f"line {line}: non-finite value in {a.value!r}")
            person[time] = value
    if not groups:
        raise ValueError("no data rows")
    return {g: sorted(groups[g].items()) for g in sorted(groups)}


def summarize(a, groups):
    rows = []
    for group, people in groups.items():
        if a.time:
            values = [v[a.after] - v[a.before] for _, v in people
                      if v.get(a.before) is not None and v.get(a.after) is not None]
        else:
            values = [v[None] for _, v in people if v[None] is not None]
        mean = math.fsum(values) / len(values) if values else None
        if mean is not None and not math.isfinite(mean):
            raise ValueError(f"group {group!r}: mean is outside the numeric range")
        row = dict(group=group, n=len(values), total=len(people))
        if a.time:
            row.update(mean_change="" if mean is None else str(mean),
                       missing_before=sum(v.get(a.before) is None for _, v in people),
                       missing_after=sum(v.get(a.after) is None for _, v in people),
                       before=a.before, after=a.after)
        else:
            row.update(mean="" if mean is None else str(mean), missing=len(people) - len(values))
        rows.append(dict(row, measure=a.value, unit=a.unit))
    if not any(r["n"] for r in rows):
        raise ValueError("no complete pairs" if a.time else "no observed values")
    return rows


def choose_font(labels):
    from matplotlib import font_manager as fm
    from matplotlib.ft2font import FT2Font
    chars = {ord(c) for c in labels if not c.isspace()}
    preferred = ["DejaVu Sans", "Noto Sans CJK SC", "Microsoft YaHei", "Hiragino Sans GB",
                 "PingFang SC", "PingFang HK", "SimHei", "Arial Unicode MS"]
    for name in dict.fromkeys(preferred + sorted({f.name for f in fm.fontManager.ttflist})):
        try:
            path = fm.findfont(fm.FontProperties(family=[name]), fallback_to_default=False)
            if chars.issubset(FT2Font(path).get_charmap()):
                return name
        except (OSError, RuntimeError, ValueError):
            continue
    raise ValueError("no installed font covers these labels; use supported labels or a CJK font")


def draw(a, groups, rows, png):
    import matplotlib as mpl
    mpl.use("Agg")
    import matplotlib.pyplot as plt

    zh = a.lang == "zh"
    labels = {"baseline": "基线", "followup": "随访", "before": "前", "after": "后"} if zh else {}
    times = [labels.get(t, t) for t in (a.before, a.after)] if a.time else []
    title = a.title or (("个体配对变化" if zh else "Paired observations") if a.time
                        else ("各组个体观测值" if zh else "Individual observations"))
    ylabel = (a.ylabel or a.value) + (f" ({a.unit})" if a.unit else "")
    size = 17 if a.slides else 12
    paired = bool(a.time)
    ncols = min(3, len(groups)) if paired else 1
    nrows = math.ceil(len(groups) / ncols) if paired else 1
    width = max(6, 4.9 * ncols if paired else 1.9 * len(groups) + 2)
    # Use separate panels for paired data; the y scale is shared across groups.
    notes = []
    for r in rows:
        if paired:
            x, y = r["missing_before"], r["missing_after"]
            if zh:
                first, last = ("基线", "随访") if times == ["基线", "随访"] else ("前测", "后测")
                notes.append(f"{first}缺失 {x} · {last}缺失 {y}")
            else:
                notes.append(f"Missing: before {x} · after {y}")
        else:
            notes.append(("缺失 " if zh else "Missing ") + str(r["missing"]))
    legend = "横线为组均值" if zh else "Horizontal lines indicate group means"
    if paired:
        legend = "连线连接同一个体的两次观测" if zh else "Lines connect paired observations"
        if any(r["missing_before"] + r["missing_after"] for r in rows):
            legend = "空心点为单次观测，连线为完整配对" if zh else "Open circles indicate unpaired observations"
    chars = "".join([title, ylabel, *times, *groups, *notes, legend, "n = 0123456789/.-+"])
    if a.label_ids:
        chars += "".join(who for people in groups.values() for who, _ in people)
    font = choose_font(chars)
    mpl.rcParams.update({"font.family": [font], "font.size": size, "axes.unicode_minus": False,
                         "text.parse_math": False, "text.color": "#273548", "axes.labelcolor": "#273548"})
    fig, axes = plt.subplots(nrows, ncols, squeeze=False, sharey=True, layout="constrained",
                             figsize=(width + (1.2 if a.slides else 0), 4.7 * nrows + 1))
    fig.suptitle(fill(title, 32 if a.slides else 42), fontsize=size + 5)
    fig.supxlabel(legend, fontsize=size - 1, color="#45596F")
    for ax in axes.flat:
        ax.spines[["top", "right", "left"]].set_visible(False)
        ax.spines["bottom"].set_color("#B5C1D0")
        ax.tick_params(length=0, pad=7, colors="#34465A")
        ax.set_axisbelow(True)
        ax.grid(axis="y", color="#DFE6ED", linewidth=0.85)
        ax.margins(y=0.14)
    for index, ((group, people), r) in enumerate(zip(groups.items(), rows)):
        ax = axes.flat[index if paired else 0]
        color = COLORS[index % len(COLORS)]
        label = f"{fill(group, 15)}   n = {r['n']}/{r['total']}"
        dense = len(people) > 24
        marker = 5 if dense else (10 if a.slides else 8)
        if paired:
            ax.set_title(label, color=color, pad=14, fontsize=size + 1)
            ax.set_xticks([0, 1], [fill(t, 10) for t in times])
            ax.set_xlim(-0.32, 1.32)
            ax.set_xlabel(notes[index], fontsize=size - 2, labelpad=10)
            tied = any(c > 1 for t in (a.before, a.after) for c in
                       Counter(v[t] for _, v in people if v.get(t) is not None).values())
            show_ids = a.label_ids and len(people) <= 10 and all(len(who) <= 6 for who, _ in people)
            if a.label_ids and not show_ids:
                print(f"{group}: ID labels omitted for legibility; all observations retained")
        for j, (who, values) in enumerate(people):
            # Keep ties visible without changing measured values or using randomness.
            jitter = ((j * 0.61803398875) % 1 - 0.5) * (0.25 if paired else 0.48)
            if paired:
                if not (dense or tied):
                    jitter = 0
                y = [values.get(a.before), values.get(a.after)]
                if show_ids:
                    k = 0 if y[0] is not None else 1
                    if y[k] is not None:
                        ax.annotate(who, (k + jitter, y[k]), xytext=(-8 if k == 0 else 8, 0),
                                    textcoords="offset points", ha="right" if k == 0 else "left",
                                    va="center", color=color, fontsize=size - 2)
                if None not in y:
                    ax.plot([jitter, 1 + jitter], y, "o-", color=color, ms=marker,
                            lw=1 if dense else 2, alpha=0.48 if dense else 0.87)
                else:
                    for k, value in enumerate(y):
                        if value is not None:
                            ax.plot(k + jitter, value, "o", ms=marker, color=color,
                                    markerfacecolor="white", markeredgewidth=1.8, zorder=3)
            elif values[None] is not None:
                ax.plot(index + jitter, values[None], "o", color=color, ms=marker, alpha=0.8, zorder=3)
        if not paired and r["n"]:
            ax.hlines(float(r["mean"]), index - 0.29, index + 0.29, color="#273548", linewidth=2.5)
    if paired:
        for ax in list(axes.flat)[len(groups):]:
            ax.remove()
    else:
        ax = axes.flat[0]
        ax.set_xlim(-0.55, len(rows) - 0.45)
        ax.set_xticks(range(len(rows)), [f"{fill(r['group'], 9)}\nn = {r['n']}/{r['total']}\n{note}"
                                         for r, note in zip(rows, notes)])
    fig.supylabel(fill(ylabel, 30), fontsize=size)
    if a.label_ids:
        fig.canvas.draw()
        for ax in fig.axes:
            boxes = [text.get_window_extent() for text in ax.texts]
            if any(box.overlaps(other) for i, box in enumerate(boxes) for other in boxes[:i]):
                print("Overlapping ID labels omitted in one group; all observations retained")
                for text in ax.texts:
                    text.set_visible(False)
    fig.savefig(png, dpi=180, bbox_inches="tight", pad_inches=0.2)
    plt.close(fig)


def main():
    a = arguments()
    targets = [Path(str(a.out) + ext) for ext in (".png", ".csv")]
    for p in targets:
        if p.resolve() == a.csv.resolve():
            raise ValueError("output would overwrite the input CSV")
        if p.is_symlink() or (p.exists() and (not a.force or not p.is_file())):
            raise ValueError(f"output exists: {p}; choose another --out prefix")
    groups = load(a)
    rows = summarize(a, groups)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=a.out.parent) as tmp:
        png, table = [Path(tmp) / p.name for p in targets]
        draw(a, groups, rows, png)
        with table.open("w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=rows[0].keys(), lineterminator="\n")
            writer.writeheader()
            writer.writerows(rows)
        if a.force:
            os.replace(png, targets[0])
            os.replace(table, targets[1])
        else:
            os.link(png, targets[0])
            try:
                os.link(table, targets[1])
            except OSError:
                targets[0].unlink()
                raise
    for row in rows:
        print(f"{row['group']}: n={row['n']}/{row['total']}, missing={row['total'] - row['n']}")
    print(*targets, sep="\n")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, OverflowError, csv.Error, ImportError) as exc:
        raise SystemExit(f"plot_individuals: {exc}")
