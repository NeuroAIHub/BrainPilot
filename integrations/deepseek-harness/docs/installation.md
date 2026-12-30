# 安装、迁移和恢复 · Install, migrate and recover

本插件包名为 **`@brainpilot/dsh-lab`**，目标版本为 `0.2.0`。请先检查当前 Web 配置里是否已有新旧任一包，再按来源选择下方一种安装方式。本机 ZIP 适用于可直接访问解压目录的 DSH 宿主。

## 先看插件列表

在目标 Web 配置中检查 **`@brainpilot/dsh-lab`** 与旧包 **`@brainpilot/dsh-neuro-previewer`**。名称相近、技术包名不同。两者共用内部入口和本地研究记录。任一已存在，即使没有启用，也先停下。请勿让两个包同时加载，不能假设 DSH 会把更名视为升级或自动拦截。

- **已有新包**。先核安装清单和作者提供的归档摘要。只有版本号不能确认二进制相同。重复操作之前先检查真实状态。
- **已有旧包**。先结束或停止在运行的任务，下载报告、图和复核记录。保留原包，备份该 Web 配置和工作区。仅在本人明确决定迁移后停用旧包，停止 Web，在同一 DSH_HOME 中只移除旧插件，再核对插件列表。不要清空配置、聊天、任务数据库或个人目录。停用本身不代表已经卸载。若曾配置自选方法，先保存原配置。新包的 Cordis 条目标识为 `brainpilot-lab`，原 `neuro-previewer` 条目不能直接用于新包。请按[方法指南](brainpilot-guide.md)单独配置。
- **两者都没有**。将解压后的整个文件夹放到长期保留的位置。安装后仍需保留，重建依赖可能再次用到原路径。只使用来源可信的包。

## 正式发布后从注册表安装

仅在你的安装源已经提供 `0.2.0` 后使用。进入「插件 → 添加插件」，将 `@brainpilot/dsh-lab@0.2.0` 粘贴到「包名或地址」。保持现有安装源，核对插件名、版本和发布来源，点「安装」，按提示启用。查不到时先停下，不要改装旧包、跳过兼容性检查或盲目重试。

## 使用本机快装 ZIP

1. 首选「复制安装包路径」，在「插件 → 添加插件 → 包名或地址」粘贴，保持原有安装源。核对路径后点「安装」，等到「已安装」，按提示点「立即启用」。如需重启，完成正在进行的操作后按 DSH 提示重启。
2. 或复制给已配置的 DSH 助手。消息包含本机路径，可能将用户名发送到模型服务。介意时请用上面的手动方式。逐次检查批准框，查到末页且没有两个包名才可批准安装。聊天中的口头同意不能代替 DSH 审批。助手可能先询问本地文件的用法，可读开始页的补充提示。不要盲目重试。
3. 在同一 Web 配置中从侧栏打开 **BrainPilot Lab**。进入研究任务，填入五鼠示例并核对本机演练。预期两组均值分别为 +0.5 和 +2.5，B03 保留缺失。若在迁移，请先尝试打开以前的任务并比较下载件，不能把新跑的结果当作旧记录恢复。

## 命令行备选

以下命令仅用于同一批次的本地 ZIP。在解压目录中核对来源和文件，再确认当前 Web 配置。首次列出项目可能初始化该配置。遇到任何错误请停止。已装任一包时跳过安装。

```sh
shasum -a 256 -c SHA256SUMS
dsh plugin --profile web list
```

确认两个包均不存在且已同意安装后执行一次。

```sh
dsh plugin --profile web add "$PWD/brainpilot-dsh-lab-0.2.0.tgz"
dsh plugin --profile web list
```

在同一配置中检查启用状态。发生超时、拒绝或中断时先核实际状态。需要回退时，停止新任务、保存新增产物和当前配置。经本人确认后只移除新包，按保留的原归档恢复旧包。不要覆盖刚写入的资料或用旧备份直接替换当前工作区。其他旧版本的任务或不完整记录不能保证可恢复。

## English

Check both package names in the intended Web profile, including disabled entries. Stop if either exists. They share tool names and local task storage. The new Cordis configuration entry is `brainpilot-lab`. Preserve custom settings before following the [method guide](brainpilot-guide.md). Do not load both. For an intentional migration, finish work, export reports, charts and reviews, and keep the old archive and a backup. Remove only the old package with explicit permission. Keep the same DSH_HOME and do not reset the profile.

After your registry offers version `0.2.0`, paste `@brainpilot/dsh-lab@0.2.0` into **Plugins → Add plugin → Package name or address**. Check the package name, version and source. Install and enable it when prompted. Stop if the version is unavailable or the host rejects it.

Alternatively, open **Start.html** in the extracted local ZIP on the DSH host. Keep that folder in place. Copy the package path into the same field and follow the prompts. A configured chat model can also request installation, which can expose the local path to its provider. Inspect every page of the listing and approve only the intended package. Stop if the list is incomplete or either name is present. On uncertainty, inspect actual state before retrying.

Open BrainPilot Lab in the same Web profile. Compare earlier reports before running the local five-mouse example. Expect +0.5 and +2.5 with B03 missing. For rollback, preserve new records, remove only the new plugin after approval, then reinstall the retained original archive. Earlier or incomplete records may require their original version.
