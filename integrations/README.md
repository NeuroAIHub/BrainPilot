# BrainPilot integrations

[BrainPilot Lab](deepseek-harness/README.md) · [中文说明](deepseek-harness/README.zh-CN.md) · [Installation and migration](deepseek-harness/docs/installation.md)

BrainPilot Lab is an independent community plugin for DeepSeek Harness Web. Its source lives in `integrations/deepseek-harness`, with its own lockfile and package ID, `@brainpilot/dsh-lab`. The planned plugin version is `0.2.0`. Merging source does not publish an npm package or add it to a catalogue. See the [installation guide](deepseek-harness/docs/installation.md) for the local ZIP and the registry path after publication.

如果已装过 `@brainpilot/dsh-neuro-previewer` 或 `@brainpilot/dsh-lab`，请先停下核对。两个名称共享运行时入口，不能同时启用。先留好旧包、配置和研究记录，再决定是否按[迁移说明](deepseek-harness/docs/installation.md)继续。用新生成的 ZIP 和摘要确认构建，不能只看版本号。旧的 V4 页面与脚本仅用于复测旧交付。

## Build just the integration

Use Node.js 24.22.3, npm and Python 3.10 or later. From the repository root:

```sh
cd integrations/deepseek-harness
npm ci --ignore-scripts --no-audit --no-fund
npm run bundle
```

The command runs the local test suite, builds the host and Web client, packs the plugin and prints the path to a new quick-start ZIP. Use the `Start.html` inside that ZIP. Keep the extracted files at a stable location on the DSH host. For a specific output location pass `-- --out /path/to/new-directory` to the bundle command. It must be a new directory outside the checkout. Do not commit generated files or install a different package by its bare name.

This package is outside the root npm workspaces, version synchronization, application Docker build context and public release list. Its CI never publishes, opens a session or calls a model. The [workflow](../.github/workflows/deepseek-harness.yml) uses each lockfile in its own directory.

## Check shared material

The [licence and source notes](deepseek-harness/NOTICE.md) distinguish plugin code, BrainPilot 0.4.1 documents, original method texts and separately licensed scientific material. A normal DSH installation needs no BrainPilot checkout to open these offline viewers. To compare them with the source, install the root development dependencies in a clean checkout, then run:

```sh
npm ci --ignore-scripts --no-audit --no-fund
cd integrations/deepseek-harness
npm ci --ignore-scripts --no-audit --no-fund
node check-shared.mjs
```

The check compares the two-level SKILL.md catalogue with the snapshot by full category/name and digest, verifies the original viewer and method checksums, and rebuilds the isolated reader and public maps using the source in this repository. A change to a pinned upstream input requires review. Preserve the release attribution and licence information, recheck the 16 allowed projections and HCP reference-only entries, and update the approved snapshots, their rebuilders, host and client digest checks and regressions together. Never update hashes merely to suppress a failed check. On a different application version the version-specific atlas launcher is not run. The guard still compares the complete atlas source set, the two style inputs, the reader rebuild, method texts and pinned artifacts. A version change alone does not require a Lab release.

## Origin

The plugin continues [NeuroAIHub/NeuroPreviewer at 2a9c6b34](https://github.com/NeuroAIHub/NeuroPreviewer/tree/2a9c6b345e1e390398b4ac1467e0038991fa5155). The [original history](https://github.com/NeuroAIHub/NeuroPreviewer/commits/2a9c6b345e1e390398b4ac1467e0038991fa5155/) covers 16 commits. The integrated snapshot additionally contains subsequent local development for the T1 research tasks and the V4 installation helpers. Those local changes were not part of the original upstream commit. Historical screenshots remain in the [original repository](https://github.com/NeuroAIHub/NeuroPreviewer/tree/2a9c6b345e1e390398b4ac1467e0038991fa5155/design-demos/screenshots). Original copyright and attribution apply.
