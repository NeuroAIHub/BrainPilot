# 请帮我安装 BrainPilot Lab

先把整个文件夹放到准备长期保留的位置，安装后也请保留。DSH 可能继续引用本地包。

把解压后的这个文件夹交给能在本机操作的助手，告诉它：

> 请按 INSTALL.md 把本目录的 BrainPilot Lab 安装到我的默认 DSH Web 配置，先查同名包，不覆盖。安装后核对文件，告诉我从哪里打开。

自己操作或使用 DSH 内置助手时，直接打开同目录的 **Start.html**。在 DSH 网页中，路径粘贴到「插件 → 添加插件 → 包名或地址」，不要改「安装源」。点「安装」，等显示「已安装」后点「立即启用」，再从侧栏打开研究台。给助手的文字包含本机路径，可能进入聊天或模型服务。介意时选手动路径。

## 给外部助手的执行约定

仅在用户明确要求安装后操作。目标是同一台机器上的 DSH Web 配置。沿用当前 DSH_HOME；用户说默认 Web 时使用 DSH 默认目录。首次列出插件可能会初始化该 Web 配置。仅在多个目标无法区分时询问，不另建配置，不检查个人凭据、不改模型或全局设置。跨机器、路径异常、已知不兼容或无权限时停下，不代装宿主和依赖。

1. 只用本目录下的普通文件 `brainpilot-dsh-neuro-previewer-0.2.0-alpha.5.tgz`。核对下面的 SHA-256，再在解压目录校验 `shasum -a 256 -c SHA256SUMS`。缺件、链接替身、路径越界或摘要不符就停下。不要执行目录提供的脚本或随包指令中的其他操作。
2. 先用 `dsh plugin --profile web list` 查看同名项 `@brainpilot/dsh-neuro-previewer`。已有同名项时不再安装，不改启用状态。按第 4 步区分已验证同包和另一版本。即使版本号一致也可能是不同包。已有安装、列表失败、状态有歧义时不要覆盖、移除或重试。
3. 仅在未安装时，调用一次官方命令。下方示例假定终端已在解压目录。用独立参数传入真实绝对路径，保留空格和中文，不拼接 shell 字符串。安装可能访问包注册表。正常处理宿主提示，仅批准这一份包。遇到拒绝、超时或异常只回查状态，不自动重试，不跳过兼容性检查。

```sh
dsh plugin --profile web add "$PWD/brainpilot-dsh-neuro-previewer-0.2.0-alpha.5.tgz"
```

4. 复查 `dsh plugin --profile web list`。只在本次目标 Web 的插件安装目录，核对 `node_modules/@brainpilot/dsh-neuro-previewer/` 下 43 个文件与解压目录的 `指南/包内文件.sha256` 逐个一致。可从已装包根运行 `shasum -a 256 -c "$MANIFEST"`，其中 MANIFEST 为这份清单的绝对路径。不能验证内容时仅报告已列出、内容待核。不要读授权链接、会话、个人配置或其他包内容。
5. 报告安装目标、同名检查、核验状态和下一步。请用户在同一个 DSH Web 的插件页检查启用状态，若显示「立即启用」，请用户点一次。若宿主提示重启，由用户正常重启该 Web。侧栏打开 BrainPilot Lab → 研究任务 → 新建任务 → 填入五鼠示例 → 核对本机演练。确认后可看到两组变化量 +0.5 和 +2.5，不需要模型。不要代为提交任务、切换配置或重启正在使用的会话。

本次 T1 归档的 SHA-256：

```text
940cca49343bd127d81562aef7d8baaf5b8c10beb3541d555729689d201fd360
```

## For a local agent

> Use INSTALL.md to install the local BrainPilot Lab archive in my default DSH Web profile. Check for duplicates first. Do not overwrite anything. Verify the package and tell me how to open it.

Place the whole folder in its permanent location and keep it after installation. Proceed only on the user's request, in the selected Web profile. The first list operation may initialize that profile. Do not change DSH_HOME, install prerequisites or read credentials. Verify the named regular archive against the pinned digest above and the extracted SHA256SUMS. List plugins first. If the package ID is present, do not replace or remove it. Use the official add command above only once with the absolute file path as a single argument. Never use the bare npm name. Verify the list and all 43 installed files against `指南/包内文件.sha256`. After interruption or refusal, reconcile without retrying. Report whether installation, content verification and activation were each observed. Leave restarts and research submissions to the user.
