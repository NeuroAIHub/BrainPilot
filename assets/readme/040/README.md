# BrainPilot 0.4.0 · Brain data walkthroughs / 脑数据操作演示

[English](#english) · [中文](#中文) · [CSV samples / 示例下载](#samples) · [Data sources / 数据来源](#sources)

## English

[Overview GIF](../../../packages/docs/public/images/guide/040/en/overview.gif) · [Replay the EEG questions and replies (in Chinese)](https://brainpilot-brainpilot-demo.static.hf.space/index.html?lang=en#replies) · [Back to the README](../../../README.md)

### Two questions on the homepage

Choose **试一试** (Try it) without signing in. Compare seconds 2–10 on channel O1 in two recordings from one participant. In the 8–12 Hz band, the peak was 11 Hz with eyes closed and 8 Hz with eyes open. Mean power spectral density was 350.11 and 26.92 µV²/Hz, respectively.

![Two questions and the model’s replies on the BrainPilot Cloud homepage, with measurements for eyes closed and eyes open](../../../packages/docs/public/images/guide/040/en/live-eeg.gif)

Recorded on the BrainPilot Cloud 0.4.0 preview. The English captions accompany the original Chinese replies. Waiting times are shorter in the clip.

### Ten walkthroughs

The next five clips use public recordings in the signed-in Cloud example assistant. The other five use **Open local data** with OpenNeuro recordings and [synthetic tables](#samples). Expand an example to see a selection, draft, or summary review. The viewer controls appear in Chinese.

### fMRI

Select a peak on the frame difference plot to compare matching slices from two adjacent volumes.

<details>
<summary>Watch the walkthrough</summary>

![BrainPilot walkthrough · fMRI](../../../packages/docs/public/images/guide/040/en/fmri.gif)

</details>

### Scalp EEG

Draw a box around 8–12 Hz in the O1 spectrogram. Check the interval in the draft before asking about the peak frequency.

<details>
<summary>Watch the walkthrough</summary>

![BrainPilot walkthrough · Scalp EEG](../../../packages/docs/public/images/guide/040/en/eeg.gif)

</details>

### Sleep

Choose **对照第 2 晚** (compare night 2). Pick a 10-second window on the overview. The traces align by elapsed recording time, so check the sleep stage for each night.

<details>
<summary>Watch the walkthrough</summary>

![BrainPilot walkthrough · Sleep](../../../packages/docs/public/images/guide/040/en/sleep.gif)

</details>

### ECoG

Rotate the cortical reference and switch between contacts 7 and 11. Waveforms match by contact number. Surface alignment is unverified.

<details>
<summary>Watch the walkthrough</summary>

![BrainPilot walkthrough · ECoG](../../../packages/docs/public/images/guide/040/en/ecog.gif)

</details>

### iEEG

Select the 34.0–34.5 s window in the ECoG recording. Choose **对齐 16 道** (align 16 channels) to compare all traces at that time.

<details>
<summary>Watch the walkthrough</summary>

![BrainPilot walkthrough · iEEG](../../../packages/docs/public/images/guide/040/en/ieeg.gif)

</details>

### EEG and MRI

Choose **查看同场次 MRI** (view the MRI from this session). Switch EEG channels to locate each scalp electrode on the participant’s MRI.

<details>
<summary>Watch the walkthrough</summary>

![Locating scalp electrodes in three views of the participant’s MRI](../../../packages/docs/public/images/guide/040/en/mri.gif)

</details>

### MEG

Open a compressed FIF recording. Compare the magnetometer signal in the half-second windows before and after an event.

<details>
<summary>Watch the walkthrough</summary>

![MEG waveforms in two windows around an event](../../../packages/docs/public/images/guide/040/en/meg.gif)

</details>

### Calcium fluorescence

Drag across frames 104–165 of ROI-37 to inspect the mean and peak fluorescence.

<details>
<summary>Watch the walkthrough</summary>

![BrainPilot walkthrough · Calcium fluorescence](../../../packages/docs/public/images/guide/040/en/calcium.gif)

</details>

### Spike counts

Select unit 6 in the raster and drag to count spikes within a shorter time window.

<details>
<summary>Watch the walkthrough</summary>

![BrainPilot walkthrough · Spike counts](../../../packages/docs/public/images/guide/040/en/spike.gif)

</details>

### Connectivity matrices

Check that the measures and parcellations are comparable. Align the matrices by name and compare the values for the left hippocampus and left amygdala.

<details>
<summary>Watch the walkthrough</summary>

![BrainPilot walkthrough · Connectivity matrices](../../../packages/docs/public/images/guide/040/en/matrix.gif)

</details>

## 中文

[总览动图](../../../packages/docs/public/images/guide/040/zh/overview.gif) · [查看脑电问答回放](https://brainpilot-brainpilot-demo.static.hf.space/index.html?lang=zh#replies) · [返回中文首页](../../../README-zh.md)

### 首页两轮真实问答

在首页点 **试一试**，免登录对照同一位参与者的两份脑电记录。取 O1 通道第 2–10 秒，在 8–12 Hz 频带内，闭眼时的峰值频率为 11 Hz，睁眼时为 8 Hz。两段的平均功率谱密度分别为 350.11 和 26.92 µV²/Hz。

![BrainPilot Cloud 首页两次提问与模型回复，展示闭眼和睁眼时的实测读数](../../../packages/docs/public/images/guide/040/zh/live-eeg.gif)

录自 BrainPilot Cloud 0.4.0 预览版，保留原始回复，缩短了等待时间。

### 十组操作演示

前五组在登录后的 **脑数据** 示例助手里查看公开记录，后五组通过 **打开本机数据** 读取 OpenNeuro 的公开记录和[合成表格](#samples)。展开任一项，查看选段、起草问题或核对摘要的过程。

### fMRI

点选帧差曲线上的峰，对照相邻两帧同一位置的三个切面。

<details>
<summary>播放动图</summary>

![BrainPilot 中的fMRI操作演示](../../../packages/docs/public/images/guide/040/zh/fmri.gif)

</details>

### 头皮脑电

在 O1 通道的时频图上框选 8–12 Hz，核对带入草稿的时间范围，再问这段的峰值频率。

<details>
<summary>播放动图</summary>

![BrainPilot 中的头皮脑电操作演示](../../../packages/docs/public/images/guide/040/zh/eeg.gif)

</details>

### 两晚脑电

点 **对照第 2 晚**，再从整夜概览里选取 10 秒。两晚按记录起点对齐，对比波形时也看一看各自的睡眠分期。

<details>
<summary>播放动图</summary>

![BrainPilot 中的两晚脑电操作演示](../../../packages/docs/public/images/guide/040/zh/sleep.gif)

</details>

### 皮层脑电

旋转皮层参考图，在 7 号和 11 号触点间切换。波形按触点编号对应，皮层配准仍待核实。

<details>
<summary>播放动图</summary>

![BrainPilot 中的皮层脑电操作演示](../../../packages/docs/public/images/guide/040/zh/ecog.gif)

</details>

### 颅内脑电

在皮层脑电记录中选中 34.0–34.5 秒，点 **对齐 16 道**，对照这半秒内各通道的波形。

<details>
<summary>播放动图</summary>

![BrainPilot 中的颅内脑电操作演示](../../../packages/docs/public/images/guide/040/zh/ieeg.gif)

</details>

### 脑电与个体 MRI

点 **查看同场次 MRI**，切换脑电通道，在同一位参与者的三个 MRI 切面上查看头皮电极位置。

<details>
<summary>播放动图</summary>

![切换脑电通道，三个 MRI 切面的十字标记随电极位置移动](../../../packages/docs/public/images/guide/040/zh/mri.gif)

</details>

### 脑磁图

打开压缩的 FIF 记录，比较事件前后各半秒内的磁强计信号。

<details>
<summary>播放动图</summary>

![比较事件前后两个时间窗的 MEG 波形](../../../packages/docs/public/images/guide/040/zh/meg.gif)

</details>

### 钙成像荧光曲线

拖选 ROI-37 的第 104–165 帧，核对这段的平均荧光和峰值。

<details>
<summary>播放动图</summary>

![BrainPilot 中的钙成像荧光曲线操作演示](../../../packages/docs/public/images/guide/040/zh/calcium.gif)

</details>

### 单元放电

在栅格图里选中 6 号单元，横向拖动缩小时间范围，核对放电次数。

<details>
<summary>播放动图</summary>

![BrainPilot 中的单元放电操作演示](../../../packages/docs/public/images/guide/040/zh/spike.gif)

</details>

### 脑连接矩阵

确认指标和分区可比，按名称对齐两张矩阵，核对左海马与左杏仁核之间的两个连接值。

<details>
<summary>播放动图</summary>

![BrainPilot 中的脑连接矩阵操作演示](../../../packages/docs/public/images/guide/040/zh/matrix.gif)

</details>

## Samples

Save the four CSV files in one folder. Choose **Open local data** and select that folder to compare both matrices.

把四份 CSV 保存到同一个文件夹。点 **打开本机数据**，再点 **选择实验目录**，选取这个文件夹即可对照两份矩阵。

[Calcium / 钙荧光](samples/calcium.csv) · [Spikes / 放电](samples/spikes.csv) · [Matrix A / 矩阵 A](samples/matrix-a.csv) · [Matrix B / 矩阵 B](samples/matrix-b.csv)

## Sources

The homepage comparison and the five Cloud walkthroughs use data from the [BrainPilot 0.4.0 release](https://github.com/NeuroAIHub/BrainPilot/releases/tag/v0.4.0). See the [data and software notices](https://github.com/NeuroAIHub/BrainPilot/releases/download/v0.4.0/NOTICE.md) for full attribution and processing details. The local EEG, MRI, and MEG clips use separate OpenNeuro excerpts. The three CSV demonstrations use synthetic data.

- **fMRI** · Gorgolewski et al., [OpenNeuro ds000114 v1.0.2](https://doi.org/10.18112/openneuro.ds000114.v1.0.2), [CC0](https://creativecommons.org/publicdomain/zero/1.0/). This data was obtained from the OpenfMRI database. Its accession number is ds000114. The clip shows the fingerfootlips task from the test session of sub-01. [Gorgolewski et al., 2013](https://pmc.ncbi.nlm.nih.gov/articles/PMC3641991/).
- **Local EEG, MRI, and MEG** · Alexandre Gramfort and Matti S. Hämäläinen, [OpenNeuro ds000248 v1.2.4](https://doi.org/10.18112/openneuro.ds000248.v1.2.4), [CC0](https://s3.amazonaws.com/openneuro.org/ds000248/dataset_description.json). The clips use excerpts of the audiovisual recording and a skull-stripped MRI from the same participant. The crosshairs mark scalp electrode positions. [Gramfort et al., 2014](https://doi.org/10.1016/j.neuroimage.2013.10.027) and [Gramfort et al., 2013](https://doi.org/10.3389/fnins.2013.00267).
- **Scalp EEG** · Contains information from G. Schalk, [EEG Motor Movement/Imagery Dataset 1.0.0](https://doi.org/10.13026/C28G6P), made available by PhysioNet under the [Open Data Commons Attribution License 1.0](https://physionet.org/content/eegmmidb/view-license/1.0.0/). The homepage comparison uses S001R02 (eyes closed) and S001R01 (eyes open). The spectrogram walkthrough uses S001R02. [Schalk et al., 2004](https://pubmed.ncbi.nlm.nih.gov/15188875/) and [Pollard et al., 2026](https://doi.org/10.1038/s44360-026-00096-z).
- **Sleep EEG** · Contains information from Bob Kemp, [Sleep-EDF Database Expanded 1.0.0](https://physionet.org/content/sleep-edfx/1.0.0/), made available by PhysioNet under the [Open Data Commons Attribution License 1.0](https://physionet.org/content/sleep-edfx/view-license/1.0.0/). The example compares Fpz–Cz on two nights for SC400. [Kemp et al., 2000](https://ieeexplore.ieee.org/document/867928/).
- **ECoG and iEEG** · Both clips use the same visual task recording from Jonathan Winawer and Dora Hermes, [iEEG_visual, OpenNeuro ds005953 v1.0.0](https://doi.org/10.18112/openneuro.ds005953.v1.0.0). The dataset description lists [CC0](https://creativecommons.org/publicdomain/zero/1.0/) and the README lists [PDDL 1.0](https://opendatacommons.org/licenses/pddl/1-0/). The viewer shows the first 16 channels from sub-01, ses-01. [Hermes et al., 2015](https://doi.org/10.1093/cercor/bhu091) and [Hermes et al., 2017](https://doi.org/10.1371/journal.pbio.2001461).
