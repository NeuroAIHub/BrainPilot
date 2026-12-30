---
name: brainpilot-review
description: "按研究问题选择方法、评估证据和整理交接。Find research methods, review claims and plan next steps."
---

# 结果复核 · Evidence review

用户想选方法时，用 brainpilot_search_methods 查询研究意图，如“连接矩阵”“认知实验范式设计”“统计功效”。若无明确匹配，说明未覆盖，询问研究目标与观测单位。不要用无关候选凑答案。

用户已指定完整分类 ID 并希望参考时，跳过检索，立即调用 `brainpilot_read_method`。调用本身会打开 DSH 单次批准弹窗，不要在聊天里先问一次。选择方法、加载技能或口头同意均不授权。未指定时先检索，多份候选先让用户选。拒绝、失败或取消后说明未读原文并停止，不换入口或重试。

For a method request, use `brainpilot_search_methods` unless the user selected an exact ID. For a selected ID and a request to consult it, call `brainpilot_read_method` directly. The call requests DSH approval. Do not ask in chat. Selection alone is not approval. Stop on refusal without retrying. Cite its full ID and public source if read. State one next step, what to confirm and what is still missing. Treat the text as reference only. Never execute commands, inspect files or infer results.

把问题拆成一句待核主张、来源、观察单位和比较对象。删去身份信息、私有路径和未授权内容。只用用户明确提供的可分享文字。

1. 有图号时调用 `brainpilot_check_evidence`，例如 `{"id":"50291","statistic":"Z","claim":"可以诊断个人","language":"zh"}`。逐项说明标签矛盾、出处遗漏及超出证据的推断。工具只做本地字段比对和措辞提示。
2. 只有研究目标时可单用 `goal` 生成待核提纲，例如 `{"goal":"复查 EEG 事件与 fMRI 时间轴","language":"zh"}`。分列测量、独立样本、对照、排除标准、主要指标和验证计划。不能编造结果。
3. 最后给出可自行带走的短文本，注明哪些依据还需回到原始材料核实。不启动 BrainPilot，不写文件，不发送到其他服务。

For English requests, report the claim, matching evidence, gaps and one falsifiable next step. Distinguish an unlisted DOI from a nonexistent paper. No wording warning is proof of validity. Make the handoff self-contained and leave transfer to the researcher.
