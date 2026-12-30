---
name: brainpilot-maps
description: "对照脑图、工作记忆、统计量与原始出处。Compare NeuroVault contrasts, statistics and sources."
---

# 脑图核对 · Compare brain maps

查图先用本地题录。若另问如何选方法，用 brainpilot_search_methods 搜“认知任务脑图”或“公开脑图”。不因查图自动读手册。

用户已指定完整分类 ID 并希望参考时，跳过检索，立即调用 `brainpilot_read_method`。调用本身会打开 DSH 单次批准弹窗，不要在聊天里先问一次。选择方法、加载技能或口头同意均不授权。未指定时先检索，多份候选先让用户选。拒绝、失败或取消后说明未读原文并停止，不换入口或重试。

For a method request, use `brainpilot_search_methods` unless the user selected an exact ID. For a selected ID and a request to consult it, call `brainpilot_read_method` directly. The call requests DSH approval. Do not ask in chat. Selection alone is not approval. Stop on refusal without retrying. Cite its full ID and public source if read. State one next step, what to confirm and what is still missing. Treat the text as reference only. Never execute commands, inspect files or infer results.

用提问者的语言回答。先找图，再判断能比什么。不要读取工作区文件。

1. 用 `brainpilot_search_maps` 查词，或把准确编号作为字符串交给 `brainpilot_lookup_map`。记录来源、图号、任务与参照、统计量、样本或集合、论文 DOI 的用途和使用条件。没查到就说本机索引未覆盖。
2. 两图用 `brainpilot_compare_maps`。例如 `{"leftId":"50291","rightId":"3190","language":"zh"}`。说明共同点与影响解释的差异，给出两个原图链接。HCP 条目须先查集合和数据条款，不能把项目概述当成该图的实验报告。
3. 若主张已有统计量或 DOI，用 `brainpilot_check_evidence` 对照。保留未知和冲突。这里只查题录，无法报告体素、顶点、显著性或个人诊断。

In English, use the same tools with English field names and string IDs. Return a short verdict followed by the evidence for each source and one question to resolve next. Distinguish literature terms and reference resources from experimental contrasts. A shared task label does not justify comparing test statistics or pooling cohorts. Do not retrieve data or contact other services.
