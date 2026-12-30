# BrainPilot Lab

[简体中文](README.zh-CN.md) · [Research guide](docs/brainpilot-guide.md) · [Open-source BrainPilot](https://github.com/NeuroAIHub/BrainPilot) · [BrainPilot online](https://brainpilot.chat/)

**BrainPilot Lab** is an independent community plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). Compare public brain maps, inspect an MRI volume or EEG window, and take a short evidence note into your next research discussion. Start with the included examples. No personal dataset or BrainPilot account is required.

## Install in an existing DSH Web profile

Keep the entire extracted folder in a stable location on the DSH host, including after installation. Open **Start.html**. Check the plugin list first. Stop if the same package is already installed.

- **Install manually.** Copy the package path into **Plugins → Add plugin → Package name or address**. Leave the registry unchanged. Select **Install**, wait until installed and then enable the plugin if prompted.
- **Ask an agent.** Copy the assistant request into DSH chat and review the native approvals. Let the agent check every page of the plugin list before approving the installation. This may share a local path with the model. An external agent with local access can follow `INSTALL.md` in the extracted folder.

Check that the plugin is enabled in the same Web profile. Refresh or restart if prompted. The five-mouse exercise runs locally without a model. See [installation and recovery](docs/installation.md).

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

The npm package ID remains `@brainpilot/dsh-neuro-previewer`. The previous npm release `0.1.0` provided static previews. The earlier source build `0.2.0-alpha.5` added multiple formats. Both targeted DSH `0.1.0-rc.6`. This local adaptation retains the development version and has **not been published**. Verify the archive digest supplied with the build. Installing by package name alone does not select this build.

## What the plugin can check

The local directory covers 121 records. Of these, 51 include evidence notes and 70 provide source pointers. The separate BrainPilot 0.4.1 viewer has surface values for 16 maps. The assistant tools query metadata, not pixels or individual data. The 5 DSH skills are distinct from 76 method texts with 74 unique names. See the [guide](docs/brainpilot-guide.md) for supported formats, tool arguments, approval and limitations.

For development in a clean checkout, use the pinned dependencies, `npm run check` and `npm pack`. The optional [real-data checks](docs/real-datasets.md) require separate downloads and permissions. They are not included in the sample workflow.

For research and teaching only. Do not use the viewer to make a diagnosis. Only use files and workspaces you are authorized to access. DSH conversations may use the model service you configure. Do not paste private paths, recordings, participant details or unreviewed results.

The plugin retains the [MIT licence](LICENSE). Independent BrainPilot documents and methods retain AGPL-3.0-only and the applicable third-party terms. See [notices and corresponding source](NOTICE.md).
