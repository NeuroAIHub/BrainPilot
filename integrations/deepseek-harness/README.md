# BrainPilot Lab

[简体中文](README.zh-CN.md) · [Research guide](docs/brainpilot-guide.md) · [Open-source BrainPilot](https://github.com/NeuroAIHub/BrainPilot) · [BrainPilot online](https://brainpilot.chat/)

**BrainPilot Lab** is an independent community plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). Compare public brain maps, inspect an MRI volume or EEG window, and take a short evidence note into your next research discussion. Start with the included examples. No personal dataset or BrainPilot account is required.

## Install in an existing DSH Web profile

The new package is **`@brainpilot/dsh-lab`**. Check for it and **`@brainpilot/dsh-neuro-previewer`** first. Stop if either is already installed, even if disabled. Follow the [migration guide](docs/installation.md) before switching names. Do not install both.

**Try it locally.** Build the ZIP below, extract it on the computer running DSH and leave the folder in place. Open **Start.html**. Copy the package path into **Plugins → Add plugin → Package name or address**, then install and enable it. The five-mouse exercise runs locally without a model. Asking an assistant to install the plugin requires a configured model and may disclose your local path.

**After publication.** Once your registry lists the exact release, paste `@brainpilot/dsh-lab@0.2.0` into the same field instead of the local path. Check the name and version before installing. Use one installation method only.

## Delegate a study and review its evidence

Open **Research tasks**, start a task and try the five-mouse example. Review the paired rows before choosing local calculation or explicitly delegating to the selected model. B03 has no follow-up. Two complete pairs in each group give mean changes of +0.5 and +2.5. Use only de-identified values you have permission to process.

![Reviewed synthetic pairs with mean changes of +0.5 and +2.5 and a missing follow-up for B03](design-demos/brainpilot/tasks.png)

*Earlier development build. This example used separate model calls for research and review. Local practice uses rules for both calculations and checks.*

To delegate work, configure a model in DSH and point `BRAINPILOT_RUNTIME_ROOT` to a trusted installation of BrainPilot Runtime 0.4.1 before starting DSH Web. A question alone is enough for a study plan. If you approve a chat proposal, the Lab holds the question for up to ten minutes in the same conversation, or until restart. To start work, review the inputs, select the model and confirm possible charges. The researcher and reviewer use separate child sessions with the same selected model. The reviewer sees the source rows. Local code checks the PNG.

![Reviewed EEG preprocessing plan showing the design, checks and limitations before any data analysis](design-demos/brainpilot/tasks-review.png)

*Earlier development build. This is a planning example, with no measured EEG results.*

Find saved reports, plots and review records in the same DSH profile, 50 tasks per page. Stopping a task prevents further processing. A request already sent can incur charges. Interrupted or flagged drafts remain unapproved. See [Research tasks](docs/research-tasks.md) for trusted runtime setup, transfer scope and offline verification.

## Start with a question

Open **Skills & methods → Find a method**. Try “Should I filter my EEG before dealing with eye movements?” No recording is needed. Check the source and category, then choose **Choose this method**.

- **Ask in DSH** lets you review a question and add or append it to a compatible draft. If unavailable, copy the question yourself. Sending and approving access to a single public method text are separate actions.
- **Continue in BrainPilot** lets you copy an outline or download Markdown. Review it and paste the text into BrainPilot yourself. The outline carries a method ID and public source, without the method text, attachments or session history. Check for sensitive details before sharing.

![Finding an EEG method](design-demos/brainpilot/methods.png)

![Earlier handoff screen for reviewing and downloading an EEG research outline](design-demos/brainpilot/handoff.png)

*The method and handoff images show an earlier layout. Review the text before sharing it. Downloading an outline does not start a study.*

The [research guide](docs/brainpilot-guide.md) covers the five native DSH skills, one-time approval, optional method shortcuts and the limits of keyword search. Neither an AI-generated label nor a missing review status implies expert review.

## Compare two maps

Open **BrainPilot Lab** in the DSH Web sidebar. The example compares [NeuroVault 50291](https://neurovault.org/images/50291/) with [3190](https://neurovault.org/images/3190/). Both concern 2-back minus 0-back. The first reports a group t statistic. The second is labelled zstat1 and belongs to a different collection. Comparing their numerical magnitudes would ignore differences in the statistic and study design.

- Open **Public maps**, search for `50291`, click the cortical surface, then switch to **Parcels**. Check the value and network at that point. The surface projection is approximate. A missing value is not zero. For `3190` only a reference and the [HCP conditions](https://neurovault.org/collections/457/) are available.
- Select **Try 4D MRI** or **Try EEG**. Both use generated data. For your own files, distinguish **Local files** in the isolated browser reader from **Workspace files** on the DSH host.
- Under **Skills & methods**, search **Find a method** for `EEG preprocessing`. Open a single method to review the assumptions before using it. Viewing reference text runs no code.
- Use **Review summary** to inspect text before copying or downloading. You decide what to paste and send. The public atlas is a separate read-only document. A selected vertex does not automatically become a chat attachment.

![Earlier source comparison for NeuroVault 50291 and 3190, showing different statistics](design-demos/brainpilot/sources.png)

![Public cortical map in an earlier BrainPilot Lab viewer](design-demos/brainpilot/atlas.png)

*These images illustrate the records and map. Navigation may differ in the current build.*

## Version

The plugin targets DSH Web `0.4.0-rc.2`. Earlier local checks used Node.js `24.22.3` and pnpm 10 on macOS. Installation may require registry access. The earlier assistant-installation check for this package used a local model fixture. Model behavior and approvals depend on your provider and profile.


## What the plugin can check

The local directory covers 121 records. Of these, 51 include evidence notes and 70 provide source pointers. The separate BrainPilot 0.4.1 viewer has surface values for 16 maps. The assistant tools query metadata, not pixels or individual data. The 5 DSH skills are distinct from 76 method texts with 74 unique names. See the [guide](docs/brainpilot-guide.md) for supported formats, tool arguments, approval and limitations.


For research and teaching only. Do not use the viewer to make a diagnosis. Only use files and workspaces you are authorized to access. DSH conversations may use the model service you configure. Do not paste private paths, recordings, participant details or unreviewed results.

The plugin retains the [MIT licence](LICENSE). Independent BrainPilot documents and methods retain AGPL-3.0-only and the applicable third-party terms. See [notices and corresponding source](NOTICE.md).
## Build from source

The plugin has its own release cycle outside the root npm workspaces. To build the local ZIP from `integrations/deepseek-harness`, use Node 24.22.3, npm and Python 3.10+.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run bundle
```

The command tests, builds and prints the path to BrainPilot-Lab.zip. Extract the ZIP to a permanent folder before installing. To choose a new output directory use `npm run bundle -- --out /path/to/new-directory`. The old `distribution/quickstart`, `distribution/INSTALL.md` and `distribution/pack.py` are legacy regression fixtures. Use only the generated ZIP. Optional [real-data checks](docs/real-datasets.md) need separate downloads and permissions.
