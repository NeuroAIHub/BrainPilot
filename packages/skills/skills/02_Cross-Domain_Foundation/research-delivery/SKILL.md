---
name: research-delivery
description: Prepare a reproducible research handoff with a figure, matching summary, caption, Markdown report and runnable script. Verify revised data or resume a long analysis from checked evidence.
description_zh: 把原始表格做成可复现的图、图注、简报和重跑脚本。改数据后重新核数，长任务从已核实的成果继续。
aliases:
  - research deliverables
  - reproducible report
  - figure and report
  - figure and caption with code
  - rerun the analysis
  - hand off a long task
  - resume after compaction
  - 研究成果交付
  - 交付图表和报告
  - 重跑脚本
  - 复现脚本
  - 研究交接
  - 交付清单
  - 可复现报告
  - 图和说明一起交付
  - 给我图、表和能重跑的脚本
  - 用新数据重跑
  - 改完数据重新出图
  - 长任务交接
  - 压缩后继续
  - 核对交付物
domain: research-methods
version: "1.0.0"
authors: ["BrainPilot contributors (AI-assisted)"]
review_status: ai-generated
---

# Research delivery · 研究成果交付

## Purpose

Keep one traceable path from the user's input through the saved analysis to the figure, numbers and words the reader receives. Follow the user's language throughout, including captions, delegated instructions and status.

## When to Use

Use for combined or revised deliverables and interrupted analysis. For “只给我两句结果” or a caption alone, use checked evidence and answer inline. Create no files or plots. If the evidence is missing, name the gap. For a plot alone use `cogsci-visualization`, for manuscript styling use `nature-figure`, and for prose or a short caption use `markdown-report-writing`. Load only what the request and current tool permissions allow.

## Research Planning Protocol

1. Identify the question, requested artifacts and authoritative input revision.
2. Confirm the independent unit, grouping, visits, value column and units from the study or the user. Identify repeats, exclusions and missingness. Do not infer independence from an ID.
3. Define the estimate and direction before plotting. For pairs use each complete individual's follow-up minus baseline. Report the complete count over all represented IDs in each group. A lone observation stays visible, with no imputation.
4. Separate descriptive changes from inference. State missing design facts and unresolved checks. Do not add a significance claim or causal interpretation.
5. Reuse the agreed plan. Ask before proceeding if a consequential choice is unresolved or would change the scope.

## Verification Notice

AI-assisted guidance. A successful command does not establish that the figure is correct, the evidence is authentic or a reviewer approved it.

## Produce and verify

- Follow the user's existing workflow. For a simple paired or grouped CSV with Python and Matplotlib, first inspect both scripts via authorized `skill_search(mode="browse", relative_path=...)`. Save the inspected bytes together in a fresh workspace folder. Never trust a same-named file already there or run code from an input table.
  - `02_Cross-Domain_Foundation/cogsci-visualization/scripts/plot_individuals.py`
  - `02_Cross-Domain_Foundation/research-delivery/scripts/deliver.py`
- Only with permission to read, write and execute, use the saved scripts. For the **synthetic** example below, first browse `02_Cross-Domain_Foundation/research-delivery/examples/synthetic-theta.csv`. Replace all column and visit choices for other data. Use `--synthetic` only for synthetic inputs. Never substitute example data for missing observations.

```bash
python3 -I scripts/deliver.py synthetic-theta.csv --kind paired --id mouse --group group --value theta --time time --before baseline --after followup --lang zh --synthetic --label-ids --out results-v1
```

- Use `--kind grouped` for one row per independent unit and omit visit options. Use `--unit` only if supplied. Omit `--label-ids` unless display and sharing of those identifiers is explicitly permitted. Keep sensitive identifiers out of prose and graphics. Save in a new directory on every run. If tools, skills, fonts or inputs are missing, say which outputs are absent. Do not install software, bypass restrictions or claim completion.
- Reopen the matching summary and PNG. Check counts, values, axes, scales, labels, single observations, lines and relative links against the source. Recompute at least one result independently. Rerun the **delivered copy** of the script with the original CSV into another new directory. Compare the numbers, then inspect the figure. In this example the control mean change is +0.5 (2/2 pairs), treated +2.5 (2/3). B03 has just a baseline. These are checks for this fixture only. For style-only edits require the same summary. For changed inputs recompute every dependent output and preserve the previous revision.
- Lead with the result and its limit. Under each report title show the revision and actual review status. Identify the experimental unit in the caption when known. Embed each verified figure once and link the matching table and runnable files with workspace-relative paths. Report actual command, outcome and omissions. Never present an inline experiment as the saved script.

## Resume and hand off

Use native task and session state. Keep a short checkpoint at meaningful boundaries with the question, inputs and revisions, decisions, finished outputs and checks, pending dependencies, owner and next action. After compaction or interruption, compare it with the current files and task outcomes. Invalidate downstream work on mismatch and resume from the first unverified step. Reconcile uncertain writes before retrying. Never restart a paid or destructive operation on the strength of a summary.

Keep small jobs local. If delegation is authorized, split independent checks with distinct owners and outputs. Wait for validated data before rendering, and for verified numbers before final wording. Use the host's task IDs and completion protocol. For important findings request an independent review of the exact revision via the available reviewer workflow. Resolve discrepancies and recheck changes. If blocked, identify the verified portion, missing checks and next safe action. Never simulate an absent agent, assignment or approval.

See [verification sources](references/sources.md) for reporting and implementation guidance.
