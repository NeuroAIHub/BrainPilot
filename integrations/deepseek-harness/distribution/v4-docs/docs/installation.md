# BrainPilot Lab · 从本地试用包装入 DSH

## 在 DSH 中安装或交给助手

先解压，把整个文件夹放到准备长期保留的位置。DSH 可能继续引用本地包，装好后也请保留。在运行 DSH 的这台电脑上打开 **Start.html**。当前试用包面向已安装兼容 DSH Web 的电脑。页面只根据自己的地址生成同目录安装路径，不会读取你的配置或自动安装。只从可信来源打开插件。安装插件会让代码在 DSH 宿主进程内运行，可能需要由宿主取得依赖。

如果可能安装过，请先到当前 Web 的「插件」里查 `@brainpilot/dsh-neuro-previewer`。已经有同名包就停下，勿重复添加。旧开发包可能与本次同为 `0.2.0-alpha.5`。如需确认是不是这份，按 `INSTALL.md` 核对包摘要和文件。升级、清除记录或覆盖旧包不在本步骤中。

- **自己安装**。点「复制安装包路径」。在 DSH 打开「插件 → 添加插件」，粘贴到「包名或地址」。不要把路径填进「安装源」，那是镜像设置。保留中文和空格，不加引号、不编码。点「安装」，等显示「已安装」后点「立即启用」。不算打开开始页与首次引导，上述步骤共点 5 次、粘贴 1 次。最后另点 1 次侧栏的 BrainPilot Lab 进入工作台。
- **请 DSH 助手安装**。点「复制给助手」，把整段文字粘到 DSH 对话，自己检查并发送。助手需要可调用内置插件管理器，先让它查完所有插件包，列表不全时不要批准安装。列举可能要分多次确认，安装另需一次确认。逐次核对目标，不要放宽权限。请求包含本机绝对路径，可能发送到所选模型服务。不希望分享路径时选上一条。如果助手无权限或没有调用工具，先去插件页查当前状态。
- **由其他本机助手代办**。让助手打开解压目录，只按这里的 `INSTALL.md` 办理。它不需要预先装过本插件。

安装后在插件列表核对是否启用。安装助手若只完成了安装，请自行点「立即启用」。按 DSH 提示刷新或重启同一个 Web 配置。打开侧栏 **BrainPilot Lab**，选择「研究任务 → 新建任务 → 填入五鼠示例 → 核对本机演练」，再确认开始。看到对照组 2/2、平均变化 +0.5，处理组 2/3、平均变化 +2.5，就完成了第一项检查。输入是合成数据，不是实验结论。调用研究助手和复核助手还需要[另行配置](research-tasks.md)并明确确认。

**如果助手询问本地包**，先确认列表查全、未安装同名包且尚未提交安装。回到 Start.html 下方的折叠帮助，点「复制补充说明」，粘贴到**原对话**。只批准同一路径下这份包的安装。无需重发第一问。一次实测中，用户输入两次，分别批准两次列表检查和一次安装。不同模型可能需要不同步骤。

## 安装没有完成时

- 网页不能复制时，手动选中文字复制。安装前移动文件夹后，请重新打开 Start.html。安装后若文件夹丢失，先从可信备份恢复到原位置，再核对包摘要和插件列表。不要把本地页放在网站上生成路径。
- 取消或连接失败后，先检查插件列表和当前配置。明确确认没有安装且原因已排除时，才重新发起。不要根据助手一句“完成”判断成功。
- 如果已安装但侧栏没出现，先查启用状态和重启提示，不要重新安装。无法通过兼容性检查时停止，不要放宽限制。
- 已装的本机包会保留文件引用。请勿更名或移动安装目录和 .tgz。只想停用可在当前配置的插件页查找相应开关。明确要卸载时先结束本轮任务，保留原包和必要资料；请本人另行确认卸载，不清理工作区、历史记录或整个配置目录。

## English

Keep the extracted folder in a stable location on the DSH host. Open **Start.html**. Check the Web profile's plugin list for `@brainpilot/dsh-neuro-previewer` first. An identical version number may identify an older build. Stop if already installed.

Use **Copy package path** and paste into the package name or address field in **Plugins → Add plugin**. Leave the registry setting alone. Choose **Install**. Wait for **Installed**, then enable the plugin if prompted. Alternatively, copy the assistant request into DSH chat and review the approval prompts. Require a complete list check before installation. Stop if a page is incomplete or a duplicate is found. This can disclose a local path to the selected model. An external local agent can follow `INSTALL.md`. After installation keep the archive at its original path. If lost, restore the verified backup there first. If cancelled or interrupted, check actual state before another attempt.

If the assistant asks about a local archive after checking the entire list, first verify there is no duplicate and installation has not started. Open the help section in Start.html and copy the clarification into the **same chat**. Do not resend the original request. Review the exact target before approving. One trial took two user messages, two list approvals and one install approval.

Check that the plugin is enabled. Follow DSH's restart prompt if shown. In the same Web profile, open BrainPilot Lab and run the local five-mouse exercise. Expect +0.5 and +2.5. Model-backed research requires separate setup and consent.
