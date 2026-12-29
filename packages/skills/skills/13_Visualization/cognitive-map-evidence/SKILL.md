---
name: cognitive-map-evidence
description: "Distinguish cognitive task contrasts, functional network labels, ALE meta-analysis and Neurosynth term summaries. Find the source and direction of a group fMRI result, including working memory 2-back vs 0-back, speech, binocular rivalry and visual decisions."
description_zh: "查工作记忆负荷、语音、双眼竞争和视觉判定的认知任务对比，区分群体统计量、功能分区、数学问题求解 ALE 与文献词项汇总。"
aliases: [工作记忆, 工作记忆负荷, 记忆, 2-back, n-back, "50291", "790833", "42332", "42333", "869461", "869463", "65133", 俄语, 语音, 双眼竞争, 判定标准, 功能分区, 功能网络, 文献汇总, 文献荟萃, 认知任务, 任务对比, 数学问题求解, Neurosynth, ALE meta-analysis, Schaefer, working memory, task contrast, speech, memory, faces, inhibition, 面孔, 抑制]
domain: visualization
version: "1.0.0"
authors:
  - "BrainPilot, AI-assisted"
review_status: "ai-generated"
---

# Cognitive maps and sources

Use this guide for research or teaching. Open the allowed `skill_search` tool in `browse` mode with `relative_path` set to `13_Visualization/cognitive-map-evidence/references/offline-index.json`. The local index gives record identifiers, contrasts and sources, not participant records or vertex values. Do not run commands, search files or submit a query to an external service for this lookup. If the index or requested record is unavailable, say so. Do not infer that no study exists.

## Read the question before interpreting the map

1. **A specific experiment.** Identify the task and comparator, event or model parameter, and group statistic. Cite the NeuroVault image page and collection separately from any associated DOI. Report unavailable fields as unknown. For working memory, 50291 tests 2-back minus 0-back. HCP 3190 is a different study listed only for reference in the original guide. Do not substitute it. The Russian speech record 790833 has no collection DOI. The collection mentions an article that used the data, which does not establish the dataset's DOI or exact contrast weights.
2. **A selected location.** Use only a current, explicitly supplied selection from the same map. Keep the signed value and network label separate. A Schaefer 2018 parcel references a functional network on a standard surface. It does not identify a person's anatomy, the source of activation, or the network's mean response. An unassigned point stays unassigned. Never fill a missing value with zero, infer a region from a colour or transfer an old selection after switching maps.
3. **A literature result.** The nonnegative ALE map 65133 describes convergence of reported coordinates, not activation strength. Neurosynth automatically groups studies by term. Uniformity concerns spatial consistency within studies mentioning a term. Association compares them with other studies. A term such as memory is broader than an n-back contrast. Cite the term link and distinguish it from a specific observed result. Do not claim to have read an external map or retrieved papers on the basis of the link.
4. **Other modalities.** Reference entries give leads only. Check original units, space and access terms. Avoid reusing coordinates across templates or treating molecular density, connectivity, cortical thickness and activity as interchangeable.

## Boundaries

For displayed maps, BrainPilot samples the group volume at the standard fsaverage5 pial mesh using the inverse NIfTI sform and trilinear interpolation. This approximation supports visual inspection only. Missing values include points without valid voxel support. Contrast sign depends on the source and statistical type. Do not infer significance from colour, compare magnitudes across maps, diagnose an individual or recommend treatment. Preserve the original study, map and template credits and the source-specific use conditions.
