# Individual observations from a CSV

Run from this directory with Python 3 and Matplotlib. The examples are synthetic. Choose your own column names and a fresh output prefix. The first command writes `theta_v1.png` and `theta_v1.csv`.

```sh
python plot_individuals.py paired-example.csv --kind paired --id mouse --group group --value theta --time time --before baseline --after followup --lang zh --title 每只小鼠的基线与随访 --label-ids --out theta_v1
python plot_individuals.py grouped-example.csv --kind grouped --id participant --group condition --value amplitude --ylabel Amplitude --unit µV --out amplitude_v1
```

For projection, repeat with `--slides` and a new `--out`. Specify units only if known. Short IDs are optional for sparse paired plots. Use `--label-ids` only for IDs that are safe to share. The script omits crowded labels and reports the omission. For Chinese labels, use an environment with a Chinese font. Existing results require a new prefix or explicit `--force`.

Use one independent ID per individual across all groups. For paired data provide at most one row per ID and visit. For grouped data provide one row per ID. Blank values, NA, N/A, NaN, null and omitted visits remain missing. The denominator includes every represented ID, even one with no measured value. A completely absent individual cannot be counted. Duplicate observations, unknown visits, conflicting groups and invalid measurements stop the run.

- Paired plots connect complete pairs. An open point shows a single observed visit. `n` counts complete pairs out of `total`. `mean_change` averages each complete pair’s after value minus its before value. Missing counts refer to visits, so one individual may contribute to both.
- Grouped plots show observed points and a horizontal mean. `n` counts observed individuals out of `total`. A group with no usable value has a blank mean. Horizontal spread separates points and carries no numerical meaning.

For subsequent edits keep the script and inputs together. Compare the two CSV files after a style edit. After a data edit read the newly generated CSV before revising the caption and results.
