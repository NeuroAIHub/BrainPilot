# BrainPilot Lab · 操作与工具 / Research guide

[中文上手](../README.zh-CN.md) · [English quick start](../README.md) · [来源与许可 / Source and terms](../NOTICE.md)

## 先选方法 / Choose a method

**不用上传数据。** 打开「技能与方法 → 找方法 → 试试脑电示例」，或输入自己的问题，例如「我想处理脑电，先去眼动还是先滤波？」。在左边选择「脑电预处理」，查看适用范围、作者和评审标记，确认编号为 `05_EEG_ERP/eeg-preprocessing-pipeline-guide`。点「查看原文」可在本机阅读，不会发给模型。点「指定这份方法」再核对要交给助手的文字。

**No upload is needed.** Open **Skills & methods → Find a method → Try EEG example**. Or enter “I plan to preprocess EEG. What should I check first?” Review the scope, credit and status. **Read reference** opens the local text. **Choose this method** previews a separate request.

### 在 DSH 提问 / Ask in DSH

- 在「在 DSH 提问」中选「加入当前草稿」或「追加到草稿」。先核对原有文字，再自行发送。如果不能安全追加，请使用「复制提问」，检查粘贴位置。取消不会向对话提交内容。
- 在已配好助手的 DSH 对话中也可直接提问。助手可先检索目录。若要把一篇公开方法原文交给助手，需在宿主提示中仅批准本次读取。拒绝后本轮不得改用另一种方式重试。未读到原文时，只能给出题录范围内的建议。
- 查看回复时核对它是否给出完整分类编号、依据、第一步、待确认条件和局限。未知采样率、参考方式、已有滤波或眼电通道时，请先补充条件。没有记录不能声称已去除伪迹。
- Use **Add to draft** or **Append to draft** only after reviewing the request. Otherwise copy it manually. You still decide whether to send. A configured assistant may first search metadata. Sharing one method body needs separate, one-time approval. Decline to keep the text out of that exchange. Check that the answer distinguishes planning from observed results.

### 带到 BrainPilot / Continue in BrainPilot

打开「带到 BrainPilot」，选「复制提纲」或「下载 Markdown」。检查 `brainpilot-plan.md` 里的问题、方法编号、公开来源和评审状态。在 [BrainPilot](https://brainpilot.chat/) 或[本机开源工作台](https://github.com/NeuroAIHub/BrainPilot) 新建对话，把核过的提纲文字粘贴到空草稿，检查后再决定是否发送。提纲不含方法全文、附件、模型答复或 DSH 会话。它不会打开另一个应用、同步对话或自动运行分析。文字检查不能代替人工脱敏。

Choose **Continue in BrainPilot** and copy the outline or download its Markdown file. Paste the reviewed text into an empty BrainPilot conversation. Check the exact category and method name before continuing. No automatic import, account link or transfer of files is involved. Remove personal details yourself.

### 检索边界 / What the index covers

- 本地目录含 21 类、76 条、74 个不同名称。53 条标为 AI 生成，23 条未说明评审状态，均不能视作专家审核。按标题、别名和常见研究用词查找。没匹配时改用具体方法名或分类。搜索候选不表示该方法一定适用。
- 试问「fMRI 的 design matrix 怎么检查」「我有一篇论文，能帮我整理成下次能用的技能吗」。检索到方法不表示已完成模型拟合或生成新技能。找「连接矩阵」或「神经解码」时，两个分类可能包含同一原文。请核对完整编号。
- The 0.4.1 catalogue has 76 entries across 21 categories, with 74 distinct names. Of these entries, 53 are marked AI-generated and 23 have unspecified review status. Neither label means expert review. Matching uses names, aliases and common research terms. The connectivity and decoding entries are each listed under two categories with identical texts. Source documents may refer to tools, files and dependencies that are unavailable here.

### 常用方法快捷入口 / Optional shortcut

**迁移旧配置 / Migrating old settings.** 新版的宿主条目标识是 `brainpilot-lab`。原 `neuro-previewer` 条目下的 `methodSkillIds`、自定义大小限制等设置不会自动迁移。先备份旧配置并按[迁移说明](installation.md)移除旧包，再把仍需使用的选项逐项核实后写到新条目。完整方法编号保持原样，重启后确认快捷入口。若要恢复旧版，先移除新版，恢复原来的条目与包。不要改写历史记录、把两个包同时启用或全局替换其他同名字段。

The host entry ID is now `brainpilot-lab`. Settings under the former `neuro-previewer` ID do not carry over automatically. Back up the profile and [migrate the package](installation.md) before reapplying only the intended options under the new ID. Method IDs stay the same. Restart and verify access. For rollback, remove the new package first, then restore the old entry and package.

默认 5 个 DSH 技能不需要配置。若经常使用同一本手册，可在独立试用配置中为它增加一个原生入口。先停止这个 DSH 实例并备份对应的 `$DSH_HOME/profiles/web/cordis.patch.yml`。以下是一个最小示例。如已有相同 ID 的配置，请把 `methodSkillIds` 合并到该项的 `config`，不要新建重复项或覆盖原设置。若还没有该项，在已有补丁列表末尾添加示例所示条目。

```yaml
- id: brainpilot-lab
  config:
    methodSkillIds:
      - 05_EEG_ERP/eeg-preprocessing-pipeline-guide
```

重启同一个 Web 配置，在 DSH 技能中核对 `brainpilot-05-eeg-erp-eeg-preprocessing-pipeline-guide`。快捷入口只指定资料，读取原文仍需单次批准。最多添加 5 个不同的完整 ID。若该项是本次新加的，移除新增项后重启；若合并进原有配置，只恢复本次所改字段。不要移除其他技能或项目设置。

The example registers one optional pointer. Stop the host and back up the same Web profile before editing. Merge into an existing matching entry rather than duplicating it. Restart to check discovery. Restore only the added field or entry to undo. Up to five distinct full IDs are accepted. Shortcuts never grant access to the method text.

## 查证出处 / Check sources

[50291](https://neurovault.org/images/50291/) 对应 [Egli 等人的论文](https://doi.org/10.1523/ENEURO.0222-17.2018)。[3190](https://neurovault.org/images/3190/) 的 DOI 对应 [HCP 项目介绍](https://doi.org/10.1016/j.neuroimage.2013.05.041)，不能把它当作该图的单独实验报告。原图人数待核，使用数据前请先注册并[接受 HCP 条款](https://www.humanconnectome.org/study/hcp-young-adult/data-use-terms)。

Try asking “Can I compare NeuroVault 50291 and 3190 directly? Which statistic, study and collection does each refer to?” Ask for the direction of the contrast and the evidence still missing. Search `790833` for an example with no paper DOI in the record. Search `787866` for conflicting labels. Brain Atlas IDs and NeuroVault IDs are separate namespaces. An unknown ID means no local match.

## 三种查看路径 / Choosing a viewer

| 入口 / Entry | 处理位置与能力 / Processing and scope |
| --- | --- |
| 公开脑图 / Public maps | The packaged 0.4.1 atlas supports point selection, rotation, zoom, parcels and attribution. Only 16 records provide cortical values. HCP 3190 and 3142 are references only. The isolated frame may restrict external links or clipboard access. Use the research workspace source cards to open links deliberately. |
| 打开本机数据 / Local files | Browser-only 0.4.1 reader, with Chinese controls. 选择文件或实验目录后，再选「看波形」「体素与时间序列」「看矩阵」「荧光轨迹」或「放电事件」。仅选文件不会把内容发给助手。Select the tool matching the file, then review a supported selection before sharing. |
| 工作区文件 / Workspace files | The DSH host reads from an authorized workspace. It can inspect NIfTI-1, EDF/EDF+, BrainVision, external-data EEGLAB and part of NWB. Use a workspace containing only approved files. |

**影像 / MRI.** 工作区 NIfTI-1 支持 .nii 和 .nii.gz。点一个切片，核对其余两面。固定位置换 4D 时间点，查看该体素的采样曲线。按存储轴显示，未按 qform/sform 重定向，不能直接判断解剖左右。The separate local reader supports a 3D MRI orientation view when required header transforms are valid. Use its voxel/time-series view for 4D. The latter accepts up to 128 MiB each before and after decompression.

**信号 / Signals.** 工作区 EDF 可查看通道与时窗。BrainVision 从 .vhdr 开始并保留配套 .eeg。EEGLAB 支持 MATLAB v5 .set 和外部 .fdt。The workspace preview does not render EDF+ annotations, BrainVision markers or embedded EEGLAB arrays. Its NWB path reads Units spike times with per-unit indices. It counts in half-open 100 ms bins through the last occupied bin, merging bins to fit the display when needed. This does not establish acquisition duration. Negative timestamps and malformed unit indices are unsupported. The browser reader accepts spike event tables rather than NWB files.

**选对 CSV 的打开方式 / Choose the CSV action.** 文件名所在的主按钮默认「看矩阵」。荧光表或放电事件表要点文件名下方的「荧光轨迹」或「放电事件」。如果出现方阵或表头错误，点「返回目录」，再选对应按钮。The main filename button opens a matrix. For fluorescence or spike data, use the separate action below the filename. If the reader reports a non-square table, return to the list and choose the correct action.

**表格 / Tables.** 荧光表从 `frame` 开始，可选第二列 `time_s`，后接每条轨迹。放电事件表可用 `unit_id,time_s`。矩阵需带行列名。同一次选入两份矩阵，打开第一份后展开「比较另一份矩阵」，选第二份。核实指标和节点定义后勾选「指标和分区可比」，点「按名称对齐」。Missing values and zeros are different. Use synthetic data to check boundaries before reviewing research files.

## 工具与技能 / DSH tools and skills

The following examples use local public metadata. DSH tool availability depends on the active profile and agent permissions. A chat request can use the configured model. The plugin does not start a second model.

| Tool | Example arguments | Scope |
| --- | --- | --- |
| `brainpilot_search_maps` | `{"query":"工作记忆","language":"zh"}` | Topic, complete identifier or source. Up to eight hits per call. |
| `brainpilot_lookup_map` | `{"id":"790833"}` | One unambiguous local entry. |
| `brainpilot_compare_maps` | `{"leftId":"50291","rightId":"3190"}` | Compare labelled tasks, statistics and sources. No value conversion. |
| `brainpilot_check_evidence` | `{"id":"50291","statistic":"Z","claim":"proves causality"}` | Flag label mismatch and possible overstatement. No independent paper verification. |
| `brainpilot_search_methods` | `{"query":"EEG preprocessing"}` | Find exact category/name IDs in the reference library. |
| `brainpilot_read_method` | `{"id":"05_EEG_ERP/eeg-preprocessing-pipeline-guide"}` | One public method after explicit approval. If unavailable, read in the UI. |
| `neuro_preview` | `{"path":"example.nii","axis":"axial","index":12,"volume":0}` | An authorized workspace NIfTI file. Use a relative path to an approved synthetic example only. |

Native DSH skills are `brainpilot-maps`, `brainpilot-mri`, `brainpilot-eeg`, `brainpilot-nwb` and `brainpilot-review`. Select the skill appropriate to the question. The separate `@brainpilot/skills` library contains reference texts. It does not install 76 workflows into DSH. Choose by full category and name if two titles match. Check dependencies, author notes and review status before adapting a method.

## 本人确认后再交接 / Review before handoff

可以请助手用 `brainpilot_check_evidence` 的 `goal` 字段整理一份不含身份信息的研究提纲，例如「核对 EEG 的事件起点与 fMRI 时序」。核对出处、测量单位和缺失信息后，按需自行复制到 [BrainPilot](https://brainpilot.chat/) 或带回[开源工作台](https://github.com/NeuroAIHub/BrainPilot)。不要把完整方法原文当成命令自动执行。

The workbench does not send selections into chat automatically. Before manually transferring text, remove identifiers, file paths and private labels. Distinguish a synthetic demonstration from an observation on a research file. Treat external links and third-party services as separate actions. Follow your institution’s data policy.
