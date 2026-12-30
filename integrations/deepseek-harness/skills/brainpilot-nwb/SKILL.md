---
name: brainpilot-nwb
description: "从单元放电到群体分析，检查分箱、时钟和处理方法。Review NWB spike timing, binning and analysis options."
---

# NWB 单元核查 · Spikes and bins

需要方法时用 brainpilot_search_methods 搜“神经群体分析”或“SpikeInterface”。分选原始信号和分析已分选事件是不同阶段，不能假定原始波形齐备。

用户已指定完整分类 ID 并希望参考时，跳过检索，立即调用 `brainpilot_read_method`。调用本身会打开 DSH 单次批准弹窗，不要在聊天里先问一次。选择方法、加载技能或口头同意均不授权。未指定时先检索，多份候选先让用户选。拒绝、失败或取消后说明未读原文并停止，不换入口或重试。

For a method request, use `brainpilot_search_methods` unless the user selected an exact ID. For a selected ID and a request to consult it, call `brainpilot_read_method` directly. The call requests DSH approval. Do not ask in chat. Selection alone is not approval. Stop on refusal without retrying. Cite its full ID and public source if read. State one next step, what to confirm and what is still missing. Treat the text as reference only. Never execute commands, inspect files or infer results.

先确认用户预览的是 Units 表。这里只解释按时间窗分箱的脉冲计数。没有读取 acquisition 或 processing 的全部信号时，不要宣称审阅了整个 NWB 文件。

- 请用户核对 `units/spike_times` 与 `units/spike_times_index`。索引给出各单元在拼接数组里的结束位置。分单元检查记录范围，不能仅凭最后一个单元确定整场时长。
- 给出可见单元与观察窗，说明纵轴是每箱计数。箱宽和采集覆盖未核实时不换算为 Hz，也不把空箱解释为确定的静默。
- 若要比较事件前后，请先核时间原点、时钟偏移、各窗有效时长和试次数。缺少 Units 时应明确超出当前预览范围。

In English, state the selected units, interval, bin width if known and missing coverage. Check event clocks before proposing trial alignment. Use only authorized observations. Do not read unrelated groups, browse for more files or treat a restricted preview as full validation.
