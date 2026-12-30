---
name: brainpilot-mri
description: "选择 fMRI 预处理、质控、神经解码与连接矩阵方法。Find imaging, preprocessing and connectivity methods."
---

# 磁共振预览 · MRI and fMRI

根据目的用 brainpilot_search_methods 查“功能磁共振质控”“功能连接矩阵”或“神经解码”。若是相关矩阵，先询问分区、节点顺序、指标、是否变换与样本关系。相同名称可能属于不同分类，请按完整 ID 确认。

用户已指定完整分类 ID 并希望参考时，跳过检索，立即调用 `brainpilot_read_method`。调用本身会打开 DSH 单次批准弹窗，不要在聊天里先问一次。选择方法、加载技能或口头同意均不授权。未指定时先检索，多份候选先让用户选。拒绝、失败或取消后说明未读原文并停止，不换入口或重试。

For a method request, use `brainpilot_search_methods` unless the user selected an exact ID. For a selected ID and a request to consult it, call `brainpilot_read_method` directly. The call requests DSH approval. Do not ask in chat. Selection alone is not approval. Stop on refusal without retrying. Cite its full ID and public source if read. State one next step, what to confirm and what is still missing. Treat the text as reference only. Never execute commands, inspect files or infer results.

先问要检查空间位置、图像质量还是时间变化。请用户在 BrainPilot Lab 选择合成 4D 影像或已获授权的工作区 NIfTI-1。使用工具读取文件前必须确认该文件的授权与范围，不列目录，不传绝对路径或体素数据。

- 结构像：报告看得到的维度、体素大小与切片位置。挪动同一光标，核对另两面是否联动。显示按存储轴排列，不据此认定解剖左右或标准空间。
- 功能像：固定体素换时间点，再固定时间点换体素。记录帧号与采样单位，未核 TR 不换算秒数。查看时间曲线并不等于完成运动校正或任务建模。
- 交付一项可复查的观察和两项待核依据，例如方向矩阵与事件表。不要把合成示例当成参与者结果。

Answer in the user's language. Use the linked slice views to inspect a single position. For a 4D series, identify the selected time point, voxel and display sampling. Separate visible features from missing orientation, motion and task metadata. A rendered intensity is not evidence of activation. Stop at unsupported files or denied access.
