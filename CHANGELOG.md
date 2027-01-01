# Changelog

This file records notable changes to the public BrainPilot release. For the complete commit
history, follow the comparison links for each version.

<a id="release-0-4-2"></a>

## [0.4.2] - 2027-01-01

[Release notes · 中文 / English](release-notes/v0.4.2.md)

- Make a paired figure from one CSV, keep single observations visible and save a corrected draft alongside the original. Open the figure, summary and scripts from each report.
- Submit a specific version’s report, summary and scripts for independent review. Check the original data and image separately.
- Consult five new method guides. Upgrades refresh two unedited references for ClinicalTrials.gov and openFDA while preserving local edits.
- If you used the retired GPT-4o OCR preset, choose a provider and save its key or skip text recognition when rebuilding a local knowledge base.

<a id="release-0-4-1"></a>

## [0.4.1] - 2026-12-29

[Release notes · 中文 / English](release-notes/v0.4.1.md)

- Explore 16 maps from a catalog of 121 records. Select a point to check the group statistic, reference network and original paper. Thanks to Gustavo Marcelino (MedHub) for contributing the [Brain Atlas guide](https://github.com/NeuroAIHub/BrainPilot/pull/606).
- Browse maps and copy citations locally or in a read-only hosted workspace. In a hosted workspace with Brain data access, review a citation before adding it to your draft. Choose **Locate** in the same tab to revisit a recently confirmed point from a draft or sent message.
- Check methods and references in the skills available to your conversation. Local keyword searches now omit papers with no match in the title or abstract.
- If the assistant starts writing a file and requests a formal review in the same turn, it must resubmit the file for review once it finishes writing.
- Resource categories keep your selections while loading. Settings show connection test results separately for each model provider.
- Attachments with the same name stay with their respective drafts. If the client cannot confirm a draft handoff, it pauses so you can check the draft. Deploy the matching client and runtime together for draft handoff.

<a id="release-0-4-0"></a>

## [0.4.0] - 2026-12-26

[Release notes · 中文 / English](release-notes/v0.4.0.md)

- Inspect a recording with **Open local data**. Compare two windows around an event and revisit either one on the waveform. **Confirm and send** sends your question, summaries, and any comparison note to the selected model. The conversation saves these details. The file stays on your device.
- Choose **Adjust current task** to change an active request. Press Enter for a later follow-up. When delivery is unconfirmed, check the history before resending.
- Expand the progress row to see which data, methods, and sources were checked for the file you are reading. Check the review status again after a revision.
- On supported hosted deployments, try two questions about public EEG, explore examples in a separate conversation or compare ECoG event windows in the original chat.
- The four bundled plugins target `>=0.4.0 <0.5.0`. If you use Monitor, the NIfTI viewer, Superpowers, or Playwright MCP as optional plugins, check the Plugins page for versions compatible with 0.4.0 before enabling them.

<a id="release-0-3-3"></a>

## [0.3.3] - 2026-12-17

[Release notes · 中文 / English](release-notes/v0.3.3.md)

Version 0.3.3 includes the changes planned for 0.3.2. There was no separate 0.3.2 release.

- Check a paired plot against the [synthetic CSV](assets/readme/033/paired-example.csv) and [example figure](assets/readme/033/theta-example.png). Three mice in group B contribute baseline values and two contribute paired changes. The follow-up for B03 is missing.
- Hover over the message-box icons to identify an action. **Attach file** uploads a local file. **Reference** includes an existing workspace path with a question. Removing a reference keeps the original file. Search for a step or filename, fit the graph to the view and zoom in to read the selected step.
- In **Resources**, leaving a category empty keeps its available scope. A selection narrows only that category for this conversation. It cannot enable an unconfigured service. Datasets are listed for reference and cannot be selected per conversation. For local paper searches, check that retrieval is enabled and the index is ready.
- Conversations created in this version keep the model service and model chosen when they were created, even after you change the default.
- Expand one activity row per turn to inspect each assistant’s actions. Questions and errors stay visible. From the conversation, open **Research process** to see the assistants and a zoomable graph together. Select an assistant to locate a matching step if one is visible. Select a step to see who handled it and check the available files and evidence.
- Compare automated review records with the current plan. Open linked reports or read the original replies. Report numbers and draft numbers are independent. An earlier pass does not establish that a revision has been reviewed.
- If a model rejects a tool name, **Switch model** carries the question into a new draft for you to send. Long or incompatible external tool names get short aliases. Calls still reach the original tools, and existing records stay intact. Support varies by provider.
- Returning to a conversation refreshes its history. A timeout preserves the draft when delivery is uncertain. Check the queue before retrying. Duplicate protection for an unchanged retry on the same page does not extend to retyping after refresh or sending from another tab.
- Re-enter a service key after changing its address or protocol. Administrators specify private model endpoints. File links respect access restrictions.

## [0.3.1] - 2026-12-15

- Choose knowledge bases, analysis skills, and external tools for each conversation in **Resources**. External tools show their connection state and failure reason.
- While an expert is working, use **Deliver now** to see what is done, what is still missing, and a suggested next step. Select **Continue** to resume with the same expert, and completed results stay in a collapsed card.
- Open **Process** to see the steps taken and **Open files** to inspect saved scripts and outputs. Graph of Trace connects steps with evidence and decisions.
- Long analyses are bounded by idle time rather than total elapsed time, and a 32K context preset is available. Failed steps and provider rejections show a reason, and repeated work is skipped.
- The local CLI service accepts connections only from this machine. This restricts the local listener and does not keep model or external tool requests on the local machine.

### Packaging and upgrade

- Install or upgrade directly with `npm install -g @brainpilot/app@0.3.1`, then restart with the same data and knowledge-base roots. You do not need to install 0.3.0 first. Ordinary users install only `@brainpilot/app`.
- This release includes 13 public npm packages and matching CPU and GPU sandbox images. Docker sandbox images are runtime sandboxes for the BrainPilot main process or a hosted cloud layer, not standalone web applications. Use matching 0.3.1 images. Cloud is released separately.
- Plugin manifests declare compatibility with BrainPilot `>=0.3.1 <0.4.0`.

### Preview note

The first time a hosted sandbox starts, **Resources** may show no skills. Once the workspace is ready, refresh the page and open **Resources** again. See the [verification notes](release-notes/v0.3.1.md#release-verification) for the tested setup.

### Maintainer details

- 0.3.1 fixes expert task budget isolation when one expert handles several tasks. Handing back one task no longer consumes the step budget of the next task in that expert's queue.
- 0.3.1 binds the runtime started by the local CLI to the local loopback address. This is a listener restriction and does not keep outbound requests to configured model providers or external services on the local machine.
- The combined release does not include per-conversation dataset selection, continue-or-terminate after a command timeout, or an automatic retry after tool argument errors. Handoff-first behavior applies when BrainPilot is idle at handoff. A handoff during an active turn is not gated.

<a id="030---2026-12-04"></a>

### Maintainer record for npm v0.3.0 (2026-12-04)

Version 0.3.0 was published to npm on 2026-12-04 and had no GitHub release. It is kept as the [0.3.0] comparison. The commit `6e10ba3d8902356756792f437dc493f2c77ed2e5` is a source snapshot verified to match the published package contents. Its user-facing changes are included in the 0.3.1 entry above. The technical record and limits below are kept for traceability.

<details>
<summary>Technical details and limits from v0.3.0</summary>

- Upgrade the agent runtime to Pi SDK 1.7.0, with compaction fixes for small context windows (32K), a data-directory-based Pi config location, and clearer errors when that directory is not writable.
- Add an in-conversation resource picker in the composer for choosing skills, knowledge bases, and external tools per conversation. Nothing selected means everything stays available. Datasets are not yet selectable per conversation.
- Show external tool connection state in the picker, with the failure reason and a shortcut to Settings.
- Rebuild the plugin and resource pages around compact lists, one primary action per card, and trust confirmation. Unify the Settings, Agents, and Process pages.
- Tighten interface copy to short status phrases and use one term for conversations across the UI.
- Make errors actionable. Failed steps state a reason, denied writes name the writable locations without internal paths, provider rejections show the provider's reason, and waiting or reconnecting states are visible.
- Bound provider turns by idle time instead of wall-clock time. The default is 180 seconds, `BP_PROMPT_IDLE_TIMEOUT_MS` adjusts it, and `0` disables it. Long analyses are no longer cut off by wall-clock time alone.
- Reduce tool argument failures. Bash `timeout` is optional with a default of 120 seconds and a cap of 300, a shared `path` placed inside `edits[]` is lifted to the top level, and write accepts `file_path`.
- Add `python` and `xxd` to the shared sandbox base layer.
- Add a three-step onboarding card, a 32K context preset, and a flagged hint for sandbox-local addresses in hosted mode.
- Rebuild the documentation site in English and Chinese, covering start, guides, concepts, reference, tutorials, troubleshooting, and contributing.
- Add regression suites for 12 production error classes and 9 user-reported problems.
- Record agent steps in the Process view automatically. The view shows which expert was delegated to, which kind of tools ran, and which files were written. Process rows, tool rows, and expert messages in a conversation show icons.
- Give each expert task a step budget. The expert writes a short progress note every few steps and wraps up when you choose **Deliver now** or when the budget runs out, even if it keeps calling tools. Steps over budget stay visible. Even a very small budget gets one progress note before wrap-up. **Continue** lets the same expert keep going later without starting over.
- Each expert task shows one result card. A task that finishes normally shows a collapsed card by default. The card has **Done / Still missing / Suggested next step** sections and recognises common label formats such as 【已完成】【还差什么】【建议下一步】 and Markdown headings. A budget-driven block says it is not a real blocker.
- An expert can write its result to a file on the last step, then hand back. When BrainPilot is idle at handoff, it delivers the result before deciding whether to ask the same expert to continue or an auditor to check it. A handoff during an active turn is not gated. BrainPilot also stops repeated work and tells an expert to switch methods when it receives a skill it cannot run.

</details>

## [0.2.3] - 2026-09-08

- Expand dataset discovery to 48 entries across 15 overlapping research topics, including smaller selections where available and bilingual research questions/access metadata.
- Add durable, bounded download jobs, cancellation/resume, tool checks and safe checksum recovery that preserves invalid files before a fresh explicit retry.
- Connect downloaded data to persistent files and new research drafts; retain market navigation and open saved outputs from live Trace.
- Connect the knowledge-resource market to guided PDF upload/indexing and improve build-log inspection.
- Correct custom Chat Completions gateway system-role compatibility and DataLad cache identity in clean environments; update compatible dependencies.
- Add bilingual dataset/workspace guides and refresh installation, KB, Docker, troubleshooting and maintainer documentation.

### Packaging and upgrade

- Exclude generated documentation caches from Docker builds and use the verified Python 3 GPU check.
- Upgrade with `npm install -g @brainpilot/app@0.2.3`, then restart with the same data and knowledge-base roots. Use matching 0.2.3 sandbox images.
- Cloud is released separately; local dataset/KB management remains disabled in hosted mode. Download completion is not scientific validation.

## [0.2.2] - 2026-08-22

This patch makes the hosted plugin experience accurately reflect Cloud availability. Hosted
deployments previously opened the local plugin marketplace even when its Cloud control plane was
not enabled, which exposed raw 404 responses and could make the marketplace look broken.

### Cloud plugin experience

- Shows a compact, localized “not yet available in Cloud” state when hosted users open Plugins.
- Does not mount the local marketplace in hosted mode, avoiding unsupported marketplace,
  installation, update, and MCP-status requests from that page.
- Keeps the existing plugin marketplace unchanged for local and self-hosted installations.

### Upgrade

```bash
npm install -g @brainpilot/app@0.2.2
brainpilot --version
```

Docker and hosted deployments should use the matching `0.2.2` CPU or GPU sandbox image. No manual
user-data migration is required.

## [0.2.1] - 2026-08-22

This patch release makes **Stop** a hard boundary for model, tool, and Trace work. In v0.2.0, an
interrupted turn could remain in the underlying model context: the next user message was answered,
but unfinished tools and Trace processing from the cancelled request could then resume and write
files or append an obsolete result.

### Stop and recovery

- Captures the last completed model-context checkpoint before every top-level user turn.
- After Stop fully settles, branches both the persisted Pi session and the live in-memory message
  state back to that checkpoint, while preserving BrainPilot's visible audit history.
- Keeps steering and follow-up queue clearing on both sides of abort settlement, so queued internal
  reminders and partially persisted tool calls cannot survive into the recovery prompt.
- Adds regression coverage for interrupted tool-producing turns and verifies the exact production
  scenario with a real provider on a 208 CPU sandbox.

### Upgrade

```bash
npm install -g @brainpilot/app@0.2.1
brainpilot --version
```

Docker and hosted deployments should use the matching `0.2.1` CPU or GPU sandbox image. No manual
user-data migration is required.

## [0.2.0] - 2026-08-22

BrainPilot v0.2.0 turns the research workspace into a more capable, inspectable, and reliable
environment for real multi-agent work. The release adds durable expert tasks, richer research
traces and workspace recovery, managed background execution, public neuroscience datasets,
configurable model contexts up to 1M tokens, and a substantially simpler model and file workflow.

### Highlights

- Added provider-level Auto, 256K, and 1M context settings. The 1M mode compacts near 900K while
  preserving the latest 64K tokens; the usable limit still depends on the selected model and
  provider.
- Upgraded the research trace into a structured record of episodes, evidence, artifacts,
  checkpoints, and decisions. Users can inspect how a result was produced, preview workspace
  changes, and restore an earlier checkpoint with the restored state visible across Chat, Trace,
  and Files.
- Added durable expert tasks and subagents. Long or parallel work can continue in the background,
  completed results return to the correct agent, superseded work is cancelled deterministically,
  and silent background jobs notify the agent when they finish.
- Added a neuroscience dataset marketplace and reusable public-download workflows, together with
  a guided Knowledge Base PDF workflow for indexing and retrieval.

### User experience

- Combined provider, model, and reasoning selection in the composer so users can switch among
  configured services and supported reasoning levels without returning to Settings.
- Replaced the large unconfigured-provider panel with compact first-run guidance and added
  actionable recovery for authentication, rate-limit, timeout, and provider-availability errors.
- Preserved unsent drafts and attachments across reloads, exposed persistent-library files to `@`
  mentions, supported pasted clipboard images, and made linked workspace files directly
  previewable and editable.
- Made user questions require explicit confirmation, kept queued follow-ups attached to the
  correct run, and improved Stop and resume behavior so cancelled instructions and internal
  control messages do not leak into the conversation.
- Fixed new-conversation and deep-link navigation, restored keyboard focus after Settings closes,
  kept per-turn duration accurate, and removed duplicate replies for literal-output prompts.
- Improved mobile Settings and Live Demo layouts, reduced internal terminology in Agent and Trace
  views, and made checkpoint and restore results readable in user-facing language.
- Improved Live Demo import and export so real artifacts remain canonical while internal
  checkpoint files stay out of the user-facing bundle.

### Plugins and integrations

- Added official Auditor, research-workflow, Graph of Trace, and Monitor plugins.
- Added Playwright MCP integration and verified Superpowers package compatibility.
- Added runtime validation and clearer activation errors for MCP servers and external plugin
  projections.
- Added managed model-context and session-wide reasoning controls for newly created agents.

### Reliability and safety

- Added bounded foreground shell execution and managed finite background jobs with timeout,
  cancellation, progress, and terminal notifications.
- Made task delivery, cancellation, retries, and session work state durable across busy agents,
  interruptions, restarts, and overlapping work.
- Bounded checkpoint provenance and excluded generated environments so dependency trees do not
  overwhelm prompts or trace artifacts.
- Improved streaming, retry, error, and tool-schema compatibility across Anthropic,
  OpenAI-compatible, OpenAI Responses, and Azure OpenAI Responses APIs.
- Updated Pi, Docker, and documentation dependencies; the release ships with a clean npm security
  audit.

### Packaging and deployment

- Publishes 12 public `@brainpilot/*` packages, including the first public releases of
  `plugin-sdk`, `plugin-auditor`, `plugin-got`, `plugin-research`, and `plugin-monitor`.
- Publishes matching CPU and GPU sandbox images through GHCR and mainland China ACR. The main
  process continues to ship through `@brainpilot/app` and BrainPilot Cloud.
- Keeps the heavy CUDA and PyTorch GPU base separate from the thin versioned BrainPilot runtime
  layer, avoiding repeated framework downloads for ordinary application updates.

### Upgrade

```bash
npm install -g @brainpilot/app@0.2.0
brainpilot --version
```

Docker and hosted deployments should use the matching `0.2.0` CPU or GPU sandbox image. Existing
user data, sessions, workspace files, and provider/MCP configuration remain in their durable
roots.

### Breaking changes and migration

- No manual user-data migration is required.
- Plugin authors must declare a BrainPilot engine range that includes 0.2.0 and should validate
  packages against the public plugin SDK before distribution.

## [0.1.2] - 2026-07-28

This release improves tool-state accuracy, managed MCP configuration, knowledge-base packaging,
scientific Markdown rendering, onboarding, and Docker distribution.

### Runtime and user experience

- Made tool execution lifecycle authoritative across the runtime and web client so running,
  completed, interrupted, and rehydrated tool states remain consistent. Individual shell-script
  runs can now be interrupted without stopping unrelated work.
- Added bring-your-own-key configuration for managed MCP presets while keeping preset definitions
  read-only and redacting managed credentials from API responses.
- Added mathematical Markdown rendering and normalization that recovers common collapsed-table
  output before display.

### Knowledge base

- Added the publishable `@brainpilot/kb-scripts` package and first-run materialization so npm
  installations include the knowledge-base build scripts previously available only from source.
- Unified knowledge-base root discovery between the backend builder and runtime retrieval tools.
- Updated the model-download progress adapter for current `tqdm` and `huggingface_hub` behavior,
  preventing repeated compatibility errors and stalled progress reporting.

### Docker distribution

- Published versioned `linux/amd64` CPU and GPU sandbox images to GHCR and to a public Alibaba
  Cloud ACR endpoint in mainland China, with anonymous pulls supported on both distribution paths.
- Added configurable sandbox image names to the static CPU and GPU Compose files so deployments
  can select a registry without retagging images locally.
- Documented fixed-version tags, `latest` update behavior, NVIDIA Container Toolkit requirements,
  cloud image configuration, and the security boundary of Docker-based multi-user deployments.

### Documentation

- Added a dedicated bilingual Docker guide covering source builds, prebuilt sandbox images,
  CPU/GPU selection, static and dynamic deployment, cloud configuration, upgrades, and common
  failure modes.
- Expanded the bilingual getting-started guide with guided provider setup, first-task, and trace
  inspection walkthroughs, including lightweight video and GIF demonstrations.
- Updated the GitHub READMEs to point users to the appropriate global or mainland China image
  endpoint and removed the outdated statement that the GPU sandbox image was private.

### Maintenance

- Updated Next.js, PostCSS, and `js-yaml` within their supported release lines.

### Upgrade

```bash
npm install -g @brainpilot/app@0.1.2
```

Mainland China users can pre-pull the matching sandbox images from ACR:

```bash
docker pull brainpilot-registry.cn-wulanchabu.cr.aliyuncs.com/brainpilot/sandbox:0.1.2
docker pull brainpilot-registry.cn-wulanchabu.cr.aliyuncs.com/brainpilot/sandbox-gpu:0.1.2
```

## [0.1.1] - 2026-07-24

This patch release focuses on interaction reliability and recovery from temporary model-provider
failures.

### Reliability

- Made `ask_user` requests durable and queue-aware. Each session now exposes one question at a
  time, preserves pending requests across restoration, expires unanswered questions after five
  minutes, and records answered, cancelled, and expired states explicitly.
- Serialized user-input transitions through a bounded FIFO queue and added explicit conflict and
  persistence-failure responses for stale or unavailable requests.
- Added same-turn retries for narrowly classified transient provider failures while keeping
  deterministic authentication and request errors non-retryable.
- Persisted health results for the model that was actually probed and reported untested configured
  models as `unknown` instead of inferring their status.
- Treated interrupted retry backoff as a cancellation so user-initiated stops do not appear as
  provider failures.

### User experience

- Aligned the web interface with pending, submitting, answered, cancelled, and expired user-input
  states.
- Improved public documentation, community links, and references to the BrainPilot technical
  report and Graph of Trace paper.

### Maintenance

- Updated Hono, `@hono/node-server`, `js-yaml`, and `fast-uri` within their supported release
  lines.

### Upgrade

```bash
npm install -g @brainpilot/app@0.1.1
```

## [0.1.0] - 2026-07-17

First public open-source release of BrainPilot, including the PI-led multi-agent research
workflow, Graph of Trace, the built-in scientific skills library, provider configuration, MCP
integration, local CLI, web interface, and Docker sandbox support.

[0.4.2]: https://github.com/NeuroAIHub/BrainPilot/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/NeuroAIHub/BrainPilot/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/NeuroAIHub/BrainPilot/compare/v0.3.3...v0.4.0
[0.3.3]: release-notes/v0.3.3.md
[0.3.1]: https://github.com/NeuroAIHub/BrainPilot/compare/v0.2.3...v0.3.1
[0.3.0]: https://github.com/NeuroAIHub/BrainPilot/compare/v0.2.3...6e10ba3d8902356756792f437dc493f2c77ed2e5
[0.2.3]: https://github.com/NeuroAIHub/BrainPilot/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/NeuroAIHub/BrainPilot/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/NeuroAIHub/BrainPilot/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/NeuroAIHub/BrainPilot/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/NeuroAIHub/BrainPilot/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/NeuroAIHub/BrainPilot/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/NeuroAIHub/BrainPilot/releases/tag/v0.1.0
