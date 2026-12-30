# BrainPilot Lab

[简体中文](README.zh-CN.md) · [Research guide](docs/brainpilot-guide.md) · [Open-source BrainPilot](https://github.com/NeuroAIHub/BrainPilot) · [BrainPilot online](https://brainpilot.chat/)

**BrainPilot Lab** is an independent community plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). Compare public brain maps, inspect an MRI volume or EEG window, and take a short evidence note into your next research discussion. Start with the included examples. No personal dataset or BrainPilot account is required.

## Install in an existing DSH Web profile

The new package is **`@brainpilot/dsh-lab`**. Check for it and **`@brainpilot/dsh-neuro-previewer`** first. Stop if either is already installed, even if disabled. Follow the [migration guide](docs/installation.md) before switching names. Do not install both.

Keep the extracted ZIP folder in place and open **Start.html**. Copy the package path, paste it in **Plugins → Add plugin**, then install and enable. Or copy the assistant request and review each approval. This may disclose the local path to your model provider. The local example needs no model.

## Delegate a study and review its evidence

Open **Research tasks**, start a task and try the five-mouse example. Review the paired rows before choosing local calculation or explicitly delegating to the selected model. B03 has no follow-up. Two complete pairs in each group give mean changes of +0.5 and +2.5. Use only de-identified values you have permission to process.

![Review a task before submitting it](design-demos/brainpilot/tasks.png)

A connected assistant can also draft a plan from a question alone. Ask DSH to hold a plain question for review in the Lab. A confirmed proposal stays in the same conversation for ten minutes or until restart. It never starts a task. Review the inputs, model and potential costs yourself. BrainPilot Runtime 0.4.1 delegates research and review to separate child sessions using the same selected DSH model. The reviewer checks source data, while local code checks the PNG. Local practice uses deterministic calculations and no model.

![Check the independent review](design-demos/brainpilot/tasks-review.png)

Find saved reports, plots and review records in the same DSH profile, 50 tasks per page. Stopping a task prevents further processing. A request already sent can incur charges. Interrupted or flagged drafts remain unapproved. See [Research tasks](docs/research-tasks.md) for trusted runtime setup, transfer scope and offline verification.

## Start with a question

Open **Skills & methods → Find a method**. Try “Should I filter my EEG before dealing with eye movements?” No recording is needed. Check the source and category, then choose **Choose this method**.

- **Ask in DSH** lets you review a question and add or append it to a compatible draft. If unavailable, copy the question yourself. Sending and approving access to a single public method text are separate actions.
- **Continue in BrainPilot** lets you copy an outline or download Markdown. Review it and paste the text into BrainPilot yourself. The outline carries a method ID and public source, without the method text, attachments or session history. Check for sensitive details before sharing.

![Finding an EEG method](design-demos/brainpilot/methods.png)

![Reviewing the handoff](design-demos/brainpilot/handoff.png)

The [research guide](docs/brainpilot-guide.md) covers the five native DSH skills, one-time approval, optional method shortcuts and the limits of keyword search. Neither an AI-generated label nor a missing review status implies expert review.

## Compare two maps

Open **BrainPilot Lab** in the DSH Web sidebar. The example compares [NeuroVault 50291](https://neurovault.org/images/50291/) with [3190](https://neurovault.org/images/3190/). Both concern 2-back minus 0-back. The first reports a group t statistic. The second is labelled zstat1 and belongs to a different collection. Comparing their numerical magnitudes would ignore differences in the statistic and study design.

- Open **Public maps**, search for `50291`, click the cortical surface, then switch to **Parcels**. Check the value and network at that point. The surface projection is approximate. A missing value is not zero. For `3190` only a reference and the [HCP conditions](https://neurovault.org/collections/457/) are available.
- Select **Try 4D MRI** or **Try EEG**. Both use generated data. For your own files, distinguish **Local files** in the isolated browser reader from **Workspace files** on the DSH host.
- Under **Skills & methods**, search **Find a method** for `EEG preprocessing`. Open a single method to review the assumptions before using it. Viewing reference text runs no code.
- Use **Review summary** to inspect text before copying or downloading. You decide what to paste and send. The public atlas is a separate read-only document. A selected vertex does not automatically become a chat attachment.

![Comparing two working memory sources](design-demos/brainpilot/sources.png)

![Public maps in BrainPilot Lab](design-demos/brainpilot/atlas.png)

## Version

This build targets an existing DSH Web installation. The tested combination uses DSH `0.4.0-rc.2`, Node.js `24.22.3` and pnpm 10. Installation may require registry access.


## What the plugin can check

The local directory covers 121 records. Of these, 51 include evidence notes and 70 provide source pointers. The separate BrainPilot 0.4.1 viewer has surface values for 16 maps. The assistant tools query metadata, not pixels or individual data. The 5 DSH skills are distinct from 76 method texts with 74 unique names. See the [guide](docs/brainpilot-guide.md) for supported formats, tool arguments, approval and limitations.


For research and teaching only. Do not use the viewer to make a diagnosis. Only use files and workspaces you are authorized to access. DSH conversations may use the model service you configure. Do not paste private paths, recordings, participant details or unreviewed results.

The plugin retains the [MIT licence](LICENSE). Independent BrainPilot documents and methods retain AGPL-3.0-only and the applicable third-party terms. See [notices and corresponding source](NOTICE.md).
## Build from source

This integration lives outside the root npm workspaces and release set. The local `0.2.0-alpha.5` build is unpublished. In `integrations/deepseek-harness`, use Node 24.22.3, npm and Python 3.10+:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run bundle
```

The command tests, builds and prints the path to BrainPilot-Lab.zip. Extract the ZIP to a permanent folder before installing. To choose a new output directory use `npm run bundle -- --out /path/to/new-directory`. The old `distribution/quickstart`, `distribution/INSTALL.md` and `distribution/pack.py` are legacy regression fixtures. Use only the generated ZIP. Optional [real-data checks](docs/real-datasets.md) need separate downloads and permissions.
