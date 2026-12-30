# BrainPilot Lab · BrainPilot 研究台

[English](README.md) · [操作与工具说明](docs/brainpilot-guide.md) · [BrainPilot 开源项目](https://github.com/NeuroAIHub/BrainPilot) · [BrainPilot 在线工作台](https://brainpilot.chat/)

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 中核对公开脑图、查看影像或脑电、整理可以带走的选区摘要。BrainPilot Lab 是独立社区插件。首次体验不需要自己的研究数据或 BrainPilot 账号。

## 安装到已有 DSH Web

新包名 **`@brainpilot/dsh-lab`**。在当前配置中先查新名和旧名 **`@brainpilot/dsh-neuro-previewer`**。已装任一项（包括停用）都先停下。更名需要[单独迁移](docs/installation.md)，请勿并装。

解压本次快装 ZIP，保留整个目录并打开 **Start.html**。点「复制安装包路径」，在「插件 → 添加插件」粘贴，核实路径后安装并启用。也可复制给 DSH 助手，逐次核对批准框。本机路径可能发给模型。首次试用不用账号或模型。

## 交给 BrainPilot，回到研究台核对

打开**研究任务 → 新建任务**，填入内置五鼠示例，不需要上传文件。先核对两组配对记录，再选择本机演练或明确委派。看进度、取回报告、配对图和独立复核记录。B03 缺少随访，预期两组各有两条完整配对，平均变化分别为 +0.5 和 +2.5。换成自己的资料时只填写有权使用的去标识化数值。

![研究问题和提交范围](design-demos/brainpilot/tasks.png)

**有模型时**，也可以只提交研究问题。问 DSH 把一句话作为研究提议留给研究台，出现授权框后确认。提议限当前对话、十分钟内有效，重启即失效。它不会提交任务。仍需在研究台核对输入、选择模型并确认可能的费用。委派通过 BrainPilot 0.4.1 的任务台账与子会话完成，研究和审查使用同一所选模型的独立请求。复核者看到图源记录，程序另验 PNG 字节。没有模型时，本机配对演练只做规则计算，研究方案可先手动保存。

![取回复核记录](design-demos/brainpilot/tasks-review.png)

任务在当前 DSH 配置内保存，列表按每页 50 项加载。退出前可停止后续处理，已发出的推理可能仍产生费用。中断和待修结果不能当作已通过报告。打开[研究任务指南](docs/research-tasks.md)查看配套 Runtime 目录与启动方法、数据范围、下载及离线文件校验。请在同一 DSH 配置中重启回访。插件不替你配置模型或上传本机文件。

## 先用一个研究问题找方法

在 DSH 侧栏打开 **BrainPilot Lab → 技能与方法 → 找方法**。不用上传记录。试着输入「我想处理脑电，先去眼动还是先滤波？」。核对推荐方法、分类和来源，点「指定这份方法」。

- **在 DSH 提问**。核对文字，加入当前草稿或追加到已有草稿。若无法安全追加，可手动复制提问。你决定是否发送。助手要读取选定方法的原文时，仍需另行批准一次。
- **带到 BrainPilot**。复制提纲或下载 Markdown。核对后把内容粘贴到 BrainPilot 对话。提纲带有方法编号和公开出处，不附带方法原文、文件或会话记录。分享前请自行移除个人信息。

![根据脑电问题找方法](design-demos/brainpilot/methods.png)

![核对要交接的内容](design-demos/brainpilot/handoff.png)

[操作指南](docs/brainpilot-guide.md)说明 5 个 DSH 技能、单次批准、常用方法快捷入口和检索范围。方法标为 AI 生成或未注明审核状态，都不能视作已经专家审核。

## 再核对两张工作记忆图

在 DSH Web 侧栏打开 **BrainPilot Lab**。先看 [NeuroVault 50291](https://neurovault.org/images/50291/) 和 [3190](https://neurovault.org/images/3190/)。两张图都比较 2-back 与 0-back，前者报告群体 t 统计量，后者标为 zstat1。两项来自不同集合，需核实样本和模型，不能直接比较数值大小。

1. 打开「公开脑图」，搜 `50291`，点击皮层表面查看数值，再切换到「功能分区」看同一位置的网络。投影近似，缺失值不能当成零。`3190` 仅列出处，请查看 [HCP 原集合的使用条件](https://neurovault.org/collections/457/)。
2. 返回研究台，点「试用 4D 影像」或「试用脑电」。这两个示例均由程序生成。查看自己的数据时，「打开本机数据」由浏览器隔离阅读器处理，「工作区文件」由 DSH 宿主读取已授权的文件。
3. 打开「技能与方法 → 找方法」，搜「脑电预处理」。点开一条原文，先看适用范围与限制。阅读原文不会运行代码。
4. 用「核对摘要」查看选区或来源文字，自行选择复制或下载。要问助手时，自己粘贴、核对后再发。独立公开脑图里的选点不会自动进入聊天。

![两份工作记忆题录的对照](design-demos/brainpilot/sources.png)

![研究台中的公开脑图](design-demos/brainpilot/atlas.png)

## 版本说明

面向已有兼容 DSH Web 的用户。已验证 DSH `0.4.0-rc.2`、Node.js `24.22.3` 和 pnpm 10。安装时可能需要访问软件包注册表。


## 范围与来源

目录共 121 条，51 条有详细核对信息，70 条提供出处。独立的 BrainPilot 0.4.1 公开脑图里有 16 张可看表面数值。助手查的是题录，不能读取图中顶点值。5 个 DSH 原生技能和 76 份方法原文分开使用，后者有 74 个不同名称。参见[操作与工具说明](docs/brainpilot-guide.md)。


仅供科研与教学，不能用于临床诊断。请只打开已获授权的数据。DSH 对话可能使用你配置的模型服务，不要把私有路径、原始信号、个人信息或未经复核的内容发到聊天。

插件保留 [MIT 许可](LICENSE)。独立的 BrainPilot 阅读器和方法资料保留 AGPL-3.0-only 及各自适用的第三方声明，详见[署名、许可和对应源码](NOTICE.md)。
## 从源码构建

这是主仓中的独立集成，不在主仓的 npm 工作区或发布包列表中。开发版 `0.2.0-alpha.5` 尚未发布。进入 `integrations/deepseek-harness`，使用 Node 24.22.3、npm 和 Python 3.10+：

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run bundle
```

命令会测试、构建并显示新生成的 BrainPilot-Lab.zip 路径。请将 ZIP 解压到长期保留目录后再安装。也可用 `npm run bundle -- --out /绝对路径/新目录` 指定不存在的输出目录。旧的 `distribution/quickstart`、`distribution/INSTALL.md` 与 `distribution/pack.py` 仅用于旧版回归，不是新包入口。另有[真实数据测试](docs/real-datasets.md)，涉及额外下载和授权。
