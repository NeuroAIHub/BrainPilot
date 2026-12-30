# BrainPilot Lab · notices and corresponding source

BrainPilot Lab is an independent DeepSeek Harness community plugin. The plugin directory retains its [MIT licence](LICENSE) and the 2026 NeuroAIHub contributors’ copyright. The MIT notice does **not** relicense the companion documents, reference texts, scientific material or other third-party works.

This directory continues the [original plugin](https://github.com/NeuroAIHub/NeuroPreviewer/tree/2a9c6b345e1e390398b4ac1467e0038991fa5155) and subsequent local development. The original [contribution history](https://github.com/NeuroAIHub/NeuroPreviewer/commits/2a9c6b345e1e390398b4ac1467e0038991fa5155/) is retained separately. The new package identity is `@brainpilot/dsh-lab`. The earlier `@brainpilot/dsh-neuro-previewer` package shares internal identifiers and must not be activated alongside it.

## Independent BrainPilot 0.4.1 resources

The host verifies and opens two offline documents on demand. They keep their original content security policies. The reference library contains separately readable Markdown documents. These works remain under their applicable terms, including [GNU AGPL version 3 only](brainpilot-assets/AGPL-3.0-only.txt) for BrainPilot software. Source and licence notices must accompany redistribution.

- [BrainPilot source at b31e52ba](https://github.com/NeuroAIHub/BrainPilot/tree/b31e52ba795ed67baa3750927466080d14199c68) and [0.4.1 release](https://github.com/NeuroAIHub/BrainPilot/releases/tag/v0.4.1). Source tree `57158e1e8aeeb172abe680e93c69d18774c73ebd`. Use the matching repository lockfile and Node.js 24.
- `brainpilot-assets/atlas.html` is the unchanged release attachment `brainpilot-public-maps-0.4.1.html`, with a shorter local filename. See the [upstream notes](brainpilot-assets/README.md), [launcher](brainpilot-assets/build-public-atlas.cjs) and [original checksums](brainpilot-assets/SHA256SUMS). The viewer includes the original licence panel for BrainPilot, its libraries, the modified FreeSurfer surface, Brain Atlas and CBIG. Consult it before reuse.
- `brainpilot-assets/reader.json` contains the exact isolated document from [packages/web/reader](https://github.com/NeuroAIHub/BrainPilot/tree/b31e52ba795ed67baa3750927466080d14199c68/packages/web/reader). The original build verifies 22 source inputs and a fixed output digest. The parent receives only specific local selection records. It validates fields independently and does not run imported user code.
- `brainpilot-assets/methods.json` packages 76 original SKILL.md texts from [@brainpilot/skills 0.4.1](https://www.npmjs.com/package/@brainpilot/skills/v/0.4.1) plus a search index. Original front matter and individual contributor credits are preserved. The plugin does not include their executables, dependencies or private libraries. Procedures and third-party services mentioned there have their own requirements. [Original method sources](https://github.com/NeuroAIHub/BrainPilot/tree/b31e52ba795ed67baa3750927466080d14199c68/packages/skills/skills).
- The 5 native DSH skills are written for this plugin. They are separate from the 76 method references.

## Scientific references

Credit **Gustavo Marcelino (MedHub)**, [Brain Atlas 1.0.0](https://github.com/cYoren/brain-atlas/tree/aa3d85434838833fd5dbc47f8c8e51da63371693) under Apache-2.0 and the [original guide contribution](https://github.com/NeuroAIHub/BrainPilot/pull/606). The plugin adds short bilingual subject labels and an independent evidence directory keyed to the published catalogue. Brain Atlas catalogue IDs are not necessarily NeuroVault IDs. Cite the particular image, study, statistical method and any reference atlas, including [Schaefer et al.](https://doi.org/10.1093/cercor/bhx179) when using the parcellation.

The 16 group maps are approximate cortical projections. Terms and coverage differ by source. The [HCP collection](https://neurovault.org/collections/457/) requires prior registration and [acceptance of data use terms](https://www.humanconnectome.org/study/hcp-young-adult/data-use-terms). Entries 3190 and 3142 are references only. No HCP map values for them are bundled. External links grant no rights. The independent source directory does not copy the images or infer missing statistics.

## Verify and reproduce

From the plugin root, verify the shipped resources offline with Node and the installed project dependencies.

```sh
node scripts/prepare-brainpilot-assets.mjs --check
node scripts/prepare-brainpilot-methods.mjs --check
```

To reproduce from matching upstream sources, follow the [atlas build notes](brainpilot-assets/README.md) with the release attachments. The upstream checksum list refers to the original filename. From the BrainPilot source root, after installing the locked dependencies, run `node packages/web/reader/build.cjs <empty-output-directory>`. For a fresh resource directory in a separate plugin checkout, pass the exact source checkout and the upstream release attachment directory to `node scripts/prepare-brainpilot-assets.mjs --prepare SOURCE_ROOT RELEASE_DIRECTORY`, then use `node scripts/prepare-brainpilot-methods.mjs PATH_TO_ORIGINAL_SKILLS_0.4.1_TGZ`. These commands validate their inputs and do not download or override existing files. The method script needs tar and the package’s YAML parser.

再分发前请保留原作者、完整许可、对应版本的源码和复建说明。核查具体科研材料的使用条件。插件的 MIT 声明不覆盖独立的 BrainPilot 资源和研究资料。
