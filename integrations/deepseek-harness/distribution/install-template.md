# 在这台电脑上安装 BrainPilot Lab

请把整个文件夹放到长期保留的位置，再打开 **Start.html**。需要已安装的兼容 DSH Web。推荐使用「插件 → 添加插件」，粘贴开始页复制的本机来源。请勿改安装源。选择「安装」并在需要时点「立即启用」。使用聊天助手时，你的本地路径可能进入模型请求。

**先确认两个包名都不在当前 Web 配置里，包括已停用的项。** 新名是 `@brainpilot/dsh-lab`，旧名是 `@brainpilot/dsh-neuro-previewer`。请勿同时安装。任一已存在时请停下，先查看[迁移与恢复](指南/docs/installation.md)。

## 给本机助手

> 仅在我明确要求的当前 DSH Web 配置中安装这一份本地包。先确认新旧包都不存在，逐步报告；不要替我移除、覆盖、升级、重启或处理模型与账号。

1. 只使用本目录的普通文件 `__LAB_TARBALL__`，期望 SHA-256 为 `__LAB_SHA256__`。核对下载来源和摘要，在本目录运行 `shasum -a 256 -c SHA256SUMS`。路径异常、指向其他目录、缺少文件或摘要不符就停止。
2. 保持当前 DSH_HOME，在 Web 配置中运行 `dsh plugin --profile web list`，检查上面两个包名。首次查看可能初始化配置。已存在、无法确认或有同名旧件就停止。不探测系统，不打开认证、会话或配置文件，不安装其他依赖。
3. 仅在收到授权及确认两者都不存在后，向官方管理器传一个独立的绝对路径参数，不拼接命令，不添加兼容豁免。当前目录应为这个解压目录。

```sh
dsh plugin --profile web add "$PWD/__LAB_TARBALL__"
```

4. 用 `dsh plugin --profile web list` 回读。如已获准查验安装目录，可在新包根中按 `指南/包内文件.sha256` 的绝对路径逐个比对 __LAB_COUNT__ 个文件。不读其他包或用户资料。只列出名称不代表内容相同。异常先回查，不盲重试。
5. 请用户在同一 Web 配置中确认启用、打开侧栏，选择「研究任务」中的五鼠示例做本机演练。不能代用户提交研究或选择付费模型。保留原目录与 .tgz，重建依赖时仍可能用到它。

## Local agent checklist

Use the existing Web profile on this computer only with explicit permission. Verify the archive against the digest above and check SHA256SUMS. Run the official list command and stop if either package name is present, disabled or uncertain. Do not remove or replace anything. If both names are absent, run the local add command above once and verify the installed files against the receipt. Do not change other settings or start a model call. Ask the user to confirm activation. Keep the extracted folder at its original location. See [installation and migration](指南/docs/installation.md).
