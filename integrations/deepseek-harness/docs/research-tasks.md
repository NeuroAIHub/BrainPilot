# BrainPilot Lab · 研究任务 / Research tasks

## 在 DSH 中开始

打开 **BrainPilot Lab → 研究任务 → 新建任务**。在确认前检查研究问题、表格、数据来源、所用模型与发送范围。关闭面板不等于停止。提交后可在同一 DSH 配置的任务列表回看。状态不明时先刷新，避免重复提交。

**配对分析。** 每个样本一行，粘贴四列时不带表头。次序为匿名编号、组别、基线、随访。支持 2–64 行、2–4 组，每组至少一个完整配对。编号唯一，组名和编号均限 1–24 个 ASCII 字母、数字、短横线或下划线，首位为字母或数字。数值绝对值不超过 100 万，最多 4 位小数。缺失留空。不要填写姓名、私有路径、账号或其他身份标记。

点「填入五鼠示例」可试用以下合成数据。你也可改写或提供有权处理的匿名数值。系统记录表格来源，不核实样本真实性。

| 编号 | 组别 | 基线 | 随访 |
|---|---|---:|---:|
| A01 | control | 5 | 6 |
| A02 | control | 7 | 7 |
| B01 | treated | 4 | 7 |
| B02 | treated | 6 | 8 |
| B03 | treated | 5 | 缺失 |

逐行计算随访减基线，再按组对完整配对取平均。对照组 2/2，均值 +0.5。处理组 2/3，均值 +2.5。B03 保留基线点，缺失的随访没有补零，也不产生变化线。图中空心圆为基线，方块为随访。相同读数的标记上下错开，横坐标相同。只报告描述统计，不能据此推断处理效果。

**研究方案。** 没有数据时，只提交研究问题，例如「准备做脑电预处理，应先确认哪些条件？」。可以从「技能与方法」的提问接着填写。研究助手给出目的、设计、验证步骤与局限，复核者单独检查。不会读取手册全文、既有对话或数据文件，不生成实测结果或配对图。需要提供额外材料时可改用[手动研究提纲](brainpilot-guide.md)。

## 何时会调用模型

- **核对本机演练 → 开始本机演练**。仅提供配对分析。计算、制图和按列独立复算都在本机完成。没有语言模型或人工审核。
- **核对委派 → 确认**。仅在宿主已配置受支持的模型和本机运行时后显示。确认前须同意使用列出的模型，确认有权交付相应信息。请求可能产生费用。研究者收到问题和已提交的表格。独立复核者另收到草稿、图源表与校验信息，不接收 PNG 像素。方案只发问题及之后的方案草稿。两个角色各自使用新的上下文，可能使用同一个模型服务。模型在本机还是远端由你的 DSH 配置决定。
- 两个角色由本机 BrainPilot 0.4.1 的 TaskLedger 和 SubagentManager 分派。受限会话适配器只允许本次文字问答，通过独立进程的专用通信管道交给 DSH。研究者使用 evidence-extractor，复核者使用 method-reviewer。版本核查沿用 review-evidence 的文本检查。模型无权自行选择路径、读取其他会话、运行脚本、修改报告或选取另一个模型。
- 输入与输出保存在本机当前 DSH 配置的任务记录中。主动停止会取消后续处理，不能保证已送出的请求被撤销、退费或删除。宿主重启时，中断的工作应先核对已有记录，不会自行续费重跑。

## 看结果和复核

有草稿且正在复核时，先等待复核结束。出现「待修订」请看复核意见并核原始输入，不要把结果当成已通过。缺文件、连接失败、输出格式不符、超时或中断均不能算通过。「已完成」也不代表通过专家评审。

复核通过后，**下载报告**和**下载复核记录**。配对分析另有**下载配对图**。为了能逐字复验，报告保留送审时的草稿字节，复核结论与它分开存放。若有改动，请把新文件作为不同版本处理。

用 Node.js 24 在插件目录运行下列命令。文件名按本次实际保存位置替换。每次只核一项任务，不要把不同批次的文件混放。

```sh
node scripts/brainpilot-tasks/verify.mjs review.md paired-report.md paired-changes.png
node scripts/brainpilot-tasks/verify.mjs review.md study-plan.md
```

`matches:true` 表示文件与这份复核记录绑定的 SHA-256 摘要一致。另核 `status` 和 `mode`。只有 `complete` 表示相应流程通过，`local` 表示本机演练。脚本不会联系网络或重新调用模型。摘要不是电子签名，不能证明文件由谁制作。它也不验证原始样本真实性、统计假设、外部文献或模型自由文本中的每一句话。

## 已有本机 BrainPilot 0.4.1 时如何接入

在你自己的 DSH Web 配置中选好可用的模型，核对服务商的数据政策。仅使用可信、独立安装、依赖齐全的 [@brainpilot/runtime 0.4.1](https://www.npmjs.com/package/@brainpilot/runtime/v/0.4.1)。使用安装包的真实绝对目录（内含 package.json 和 dist），不要填写工作区、用户数据目录或服务 URL。目录不能允许组或其他用户写入。无需提供 BrainPilot 账号或导出密钥。以下是启动示意，不会自动安装任何依赖。

```sh
export BRAINPILOT_RUNTIME_ROOT="/absolute/trusted/node_modules/@brainpilot/runtime"
dsh --profile web --no-open --host 127.0.0.1 --port 0
```

实际环境必须能从所指定目录加载完整运行时。目录缺失、版本不同或未配置模型时，优先用本机演练或手动带走研究提纲。不要修改访问权限来强制开启。正常流程也要求模型能返回约定的结构化文字。插件没有连入已运行的 BrainPilot 账号、服务器或旧工作区。此集成只支持上述两种任务，不会启动文献检索、预处理或自由工具执行。

## English quick guide

Open **Research tasks** and choose **Paired changes** or **Study plan**. Check the question, input and provider before confirming. The local exercise handles paired changes without a model. Delegation requires the exact BrainPilot 0.4.1 runtime and a configured DSH model. It can incur charges. Use the startup example above with a trusted installation and the intended profile.

For paired analysis, enter one unique anonymous ID, group, baseline and follow-up per row. Use 2–64 rows, 2–4 groups and at least one complete pair per group. A blank is missing. Only complete pairs contribute to the mean of follow-up minus baseline. The synthetic example yields +0.5 for controls (2/2) and +2.5 for treated (2/3). No inferential test is performed. For a study plan, only the question is needed. The output is a proposal with open questions and limitations, without a graph or experimental findings.

The researcher and reviewer run in separate BrainPilot child sessions with a restricted DSH text adapter. They may share the same model provider. The reviewer receives the draft, data and plot source, without image pixels. Closing the panel leaves ongoing work active. Stopping cannot undo provider requests already sent. Check for existing tasks before resubmitting.

Keep the original report, detached review and any PNG together. Run the offline verification commands above. A successful digest check confirms consistency only. Look for the status and mode, and distinguish local calculations from independent model review. Read the results yourself before using them.
