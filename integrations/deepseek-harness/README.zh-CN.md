# BrainPilot Lab · BrainPilot 研究台

[English](README.md) · [操作与工具说明](docs/brainpilot-guide.md) · [BrainPilot 开源项目](https://github.com/NeuroAIHub/BrainPilot) · [BrainPilot 在线工作台](https://brainpilot.chat/)

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 中核对公开脑图、查看影像或脑电、整理可以带走的选区摘要。BrainPilot Lab 是独立社区插件。首次体验不需要自己的研究数据或 BrainPilot 账号。

## 安装到已有 DSH Web

新包名 **`@brainpilot/dsh-lab`**。在当前配置中先查新名和旧名 **`@brainpilot/dsh-neuro-previewer`**。已装任一项（包括停用）都先停下。更名需要[单独迁移](docs/installation.md)，请勿并装。

**本机试用。** 按下方源码说明生成快装 ZIP，在运行 DSH 的电脑上解压并保留整个目录。打开 **Start.html**，点「复制安装包路径」，粘贴到「插件 → 添加插件 → 包名或地址」。核实路径后点「安装」，等到「已安装」再点「立即启用」。五鼠示例的本机演练无需模型。通过助手安装则需配置模型，消息可能把本机路径发给模型服务。

**正式发布后。** 先确认当前安装源能查到对应版本，再将 `@brainpilot/dsh-lab@0.2.0` 粘到同一栏。核对包名和版本，安装后启用。本机包和注册表安装任选其一。

## 交给 BrainPilot，回到研究台核对

打开 **研究任务 → 新建任务**，填入五鼠合成示例。先核对两组记录，再选本机演练或模型委派。B03 缺少随访。对照组有 2/2 条完整配对，平均变化为 +0.5。处理组有 2/3 条完整配对，平均变化为 +2.5。换成自己的数据时，只填写有权处理的去标识化数值。

![合成五鼠的配对图和复核结果，两组平均变化分别为 +0.5、+2.5，B03 缺少随访](design-demos/brainpilot/tasks.png)

*早期开发版示例。图中研究助手和复核助手分别调用模型。本机演练只用规则计算和核对。*

**正式委派。** 请先在 DSH 配置模型，并在启动 DSH Web 前用 `BRAINPILOT_RUNTIME_ROOT` 指向可信的 BrainPilot Runtime 0.4.1 安装目录。没有数据时也能只提交研究问题，生成方案。聊天里批准的研究提议只在当前对话保留十分钟，重启即失效。要启动任务，还需在研究台核对输入、选定模型并确认可能的费用。研究和复核使用同一模型的两个独立子会话。复核者核对图源记录，程序另验 PNG 字节。

![脑电预处理方案复核完成，显示研究目标、设计、验证步骤和局限，尚未分析数据](design-demos/brainpilot/tasks-review.png)

*早期开发版的无数据方案示例，不含脑电实测结果。*

任务在当前 DSH 配置内保存，列表按每页 50 项加载。退出前可停止后续处理，已发出的推理可能仍产生费用。中断和待修结果不能当作已通过报告。打开[研究任务指南](docs/research-tasks.md)查看配套 Runtime 目录与启动方法、数据范围、下载及离线文件校验。请在同一 DSH 配置中重启回访。插件不替你配置模型或上传本机文件。

## 先用一个研究问题找方法

在 DSH 侧栏打开 **BrainPilot Lab → 技能与方法 → 找方法**。不用上传记录。试着输入「我想处理脑电，先去眼动还是先滤波？」。核对推荐方法、分类和来源，点「指定这份方法」。

- **在 DSH 提问**。核对文字，加入当前草稿或追加到已有草稿。若无法安全追加，可手动复制提问。你决定是否发送。助手要读取选定方法的原文时，仍需另行批准一次。
- **带到 BrainPilot**。复制提纲或下载 Markdown。核对后把内容粘贴到 BrainPilot 对话。提纲带有方法编号和公开出处，不附带方法原文、文件或会话记录。分享前请自行移除个人信息。

![根据脑电问题找方法](design-demos/brainpilot/methods.png)

![早期交接页展示脑电研究提纲，可核对后复制或下载](design-demos/brainpilot/handoff.png)

*上面两张图来自早期开发版，当前导航可能不同。请在分享前核对内容。下载提纲不会启动研究任务。*

[操作指南](docs/brainpilot-guide.md)说明 5 个 DSH 技能、单次批准、常用方法快捷入口和检索范围。方法标为 AI 生成或未注明审核状态，都不能视作已经专家审核。

## 再核对两张工作记忆图

在 DSH Web 侧栏打开 **BrainPilot Lab**。先看 [NeuroVault 50291](https://neurovault.org/images/50291/) 和 [3190](https://neurovault.org/images/3190/)。两张图都比较 2-back 与 0-back，前者报告群体 t 统计量，后者标为 zstat1。两项来自不同集合，需核实样本和模型，不能直接比较数值大小。

1. 打开「公开脑图」，搜 `50291`，点击皮层表面查看数值，再切换到「功能分区」看同一位置的网络。投影近似，缺失值不能当成零。`3190` 仅列出处，请查看 [HCP 原集合的使用条件](https://neurovault.org/collections/457/)。
2. 返回研究台，点「试用 4D 影像」或「试用脑电」。这两个示例均由程序生成。查看自己的数据时，「打开本机数据」由浏览器隔离阅读器处理，「工作区文件」由 DSH 宿主读取已授权的文件。
3. 打开「技能与方法 → 找方法」，搜「脑电预处理」。点开一条原文，先看适用范围与限制。阅读原文不会运行代码。
4. 用「核对摘要」查看选区或来源文字，自行选择复制或下载。要问助手时，自己粘贴、核对后再发。独立公开脑图里的选点不会自动进入聊天。

![早期题录页对照 NeuroVault 50291 和 3190 的来源与不同统计量](design-demos/brainpilot/sources.png)

![早期开发版的公开皮层脑图查看器](design-demos/brainpilot/atlas.png)

*上面两张图用于说明题录和可视化，当前导航可能不同。*

## 版本说明

目标宿主为 DSH Web `0.4.0-rc.2`。此前开发版在 macOS 上以 Node.js `24.22.3` 和 pnpm 10 验证，安装时可能需要访问软件包注册表。新包的助手安装路径曾使用本地模拟模型核对。实际回答和审批次数取决于你的模型和配置。


## 范围与来源

目录共 121 条，51 条有详细核对信息，70 条提供出处。独立的 BrainPilot 0.4.1 公开脑图里有 16 张可看表面数值。助手查的是题录，不能读取图中顶点值。5 个 DSH 原生技能和 76 份方法原文分开使用，后者有 74 个不同名称。参见[操作与工具说明](docs/brainpilot-guide.md)。


仅供科研与教学，不能用于临床诊断。请只打开已获授权的数据。DSH 对话可能使用你配置的模型服务，不要把私有路径、原始信号、个人信息或未经复核的内容发到聊天。

插件保留 [MIT 许可](LICENSE)。独立的 BrainPilot 阅读器和方法资料保留 AGPL-3.0-only 及各自适用的第三方声明，详见[署名、许可和对应源码](NOTICE.md)。
## 从源码构建

本插件使用独立的发布流程，不加入主仓的 npm 工作区或发布包列表。进入 `integrations/deepseek-harness`，使用 Node 24.22.3、npm 和 Python 3.10+。

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run bundle
```

命令会测试、构建并显示新生成的 BrainPilot-Lab.zip 路径。请将 ZIP 解压到长期保留目录后再安装。也可用 `npm run bundle -- --out /绝对路径/新目录` 指定不存在的输出目录。旧的 `distribution/quickstart`、`distribution/INSTALL.md` 与 `distribution/pack.py` 仅用于旧版回归，不是新包入口。另有[真实数据测试](docs/real-datasets.md)，涉及额外下载和授权。
