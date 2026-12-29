---
name: "brain-atlas-guide"
description: "Use Brain Atlas (https://cyoren.github.io/brain-atlas/), an open-source interactive 3D atlas of published brain maps, to show where a disorder, behavior, lesion, DBS/TMS target or meta-analysis falls on the cortex; browse and compare published maps, inspect a map's strongest points and source paper, check agreement across maps, render the user's own NIfTI or NeuroVault map, export PNG/WebM/GLB figures, embed a map, and cite Brain Atlas plus each source paper. Trigger whenever the user asks for a brain map, cortical map, 3D brain figure or model, brain atlas, NeuroVault overlay, lesion/DBS/TMS map, fsaverage5 map, or comparing published brain maps, or mentions Brain Atlas."
domain: "visualization"
version: "1.0.0"
authors:
  - "Gustavo Marcelino (MedHub), AI-assisted"
review_status: "ai-generated"
---

# Brain Atlas Guide

## Purpose

Brain Atlas is a static, open-source web atlas of published brain maps. Every map is drawn on one 3D cortex and linked to its paper and source files, so a researcher can see where a finding falls and compare it with other studies without building a rendering pipeline. It is a research and teaching tool, not a clinical decision system.

- Live site: https://cyoren.github.io/brain-atlas/
- Source and data: https://github.com/cYoren/brain-atlas
- Code licence: Apache-2.0 (maps, atlases and templates keep their own source licences)

## When to Use This Skill

Activate when the user wants to:

- Show or inspect a published map for a disorder, behavior, lesion network, DBS sweet spot, TMS target, tract/dysfunctome, meta-analysis or brain signature.
- Compare two published maps on the same brain, or search which studies found something at a cortical point.
- Check agreement across published maps, find competing maps for the same disorder, or inspect TMS target reach.
- Render their own NIfTI file or a NeuroVault image on the same cortex with a threshold.
- Produce a paper, poster or teaching figure: PNG, WebM clip or GLB 3D model.
- Embed an interactive map in a lab page, course page or article.
- Cite Brain Atlas and the original paper for a map used in research.

## Quick Reference

| Need | Link or control |
| --- | --- |
| Explore view (default) | `https://cyoren.github.io/brain-atlas/` |
| Full atlas: Grid, Map detail, Compare two, Favorites, Search, Metascience, TMS | `https://cyoren.github.io/brain-atlas/?staging` |
| Open a published map | `https://cyoren.github.io/brain-atlas/?map=<id>` |
| Open a published map in the full atlas | `https://cyoren.github.io/brain-atlas/?staging&map=<id>` |
| Embed a map | `https://cyoren.github.io/brain-atlas/?embed=1&map=<id>` |
| Share a NeuroVault image | `https://cyoren.github.io/brain-atlas/?nv=<imageId>` |
| Study mode deep link | `https://cyoren.github.io/brain-atlas/#study/<part>` |
| Machine-readable map catalog | `https://cyoren.github.io/brain-atlas/data/maps.json` |
| One map's metadata | `https://cyoren.github.io/brain-atlas/data/maps/<id>.json` |

## What the Atlas Contains

- Published maps from several independent groups on one cortex, grouped by category, disorder and behavior.
- Lesion network maps, DBS sweet spots and stimulation targets, white matter tracts and dysfunctomes, coordinate and transdiagnostic meta-analyses, multivariate signatures, and behaviors such as memory, pain, aphantasia and political behavior.
- Base layers: fsaverage5 pial and inflated surfaces, MNI152 2 mm template, Harvard-Oxford labels and Desikan-Killiany parcellation.
- Explore: turn, zoom and tap any spot to see which studies found something there; white matter pathways and scalp sensor positions can be added.
- Grid, Map detail, Compare two, Favorites, Search and Metascience: browse, inspect the colour bar in words, strongest points, method, paper and source files, and compare maps.
- TMS targets: where sham-controlled rTMS trials aimed and what each site reaches across the available maps.
- Study: a guided step-by-step tour of brain parts with sources and a quiz.
- Export: PNG at 1x to 4x (dark or transparent background), a short WebM recording, and the cortex as GLB with the map baked into vertex colours for Blender or video work.
- Share: copy a map deep link, iframe embed code or citation that includes the map's paper.
- Your map: open a local NIfTI (`.nii` or `.nii.gz`) or search NeuroVault, then adjust the threshold. Local files stay in the browser.

## Procedure

1. **Clarify the output.** Decide whether the user needs a map link, a comparison, a figure/model, an embed or a citation. Do not guess a map ID or metadata.

2. **Find the right published map from the catalog.** Fetch the public catalog and filter it locally. The site serves JSON with an open CORS policy, so `curl` works from a workspace:

   ```bash
   tmp="$(mktemp -d)"
   curl -fsSL https://cyoren.github.io/brain-atlas/data/maps.json -o "$tmp/maps.json"
   python3 - "$tmp/maps.json" <<'PY'
   import json, sys
   data = json.load(open(sys.argv[1]))
   maps = data.get("maps", [])
   print("available maps:", len(maps))
   for m in maps:
       title = m.get("name", "")
       if "depression" in title.lower():
           print(m.get("id"), title, m.get("doi"))
   PY
   ```

   Each map entry carries fields such as `id`, `name`, `map_type`, `method`, `modality`, `url`, `doi`, `authors`, `year`, `journal`, `paper_title`, `disorders`, `behaviors` and `metadata.manifest`. Use the catalog's current fields instead of a hard-coded list. For peaks and labels, fetch `https://cyoren.github.io/brain-atlas/data/card/<id>.json`.

3. **Open or hand off the map.** Give the deep link with the verified ID. Use `?map=<id>` for the default Explore view and `?staging&map=<id>` when the user needs Grid, Compare two, Metascience or TMS controls. Explain which view opens.

4. **For the user's own data**, guide them to **Your map**: drop a NIfTI file or search NeuroVault, then set the threshold. Local NIfTI files are never uploaded. For a NeuroVault image, use `?nv=<imageId>` only with an ID the user provided or that was verified from NeuroVault.

5. **For figures or models**, open the map in Explore and use **Export** for PNG, WebM or GLB. Keep the map's original values and colour scale; do not re-threshold a published map without saying so. If figure export needs a transparent background, choose the transparent PNG option.

6. **For embedding**, use the iframe snippet generated by **Share**, with `?embed=1&map=<id>`, or give the user that URL directly.

7. **For citations**, provide both:
   - Brain Atlas: `Marcelino, G. C. S. B. (2026). Brain Atlas (Version 1.0.0) [Computer software]. https://github.com/cYoren/brain-atlas`
   - The map's original paper from `authors`, `year`, `paper_title`, `journal` and `doi` in the catalog entry, plus its source URL.

## Verification and Limits

- Treat Brain Atlas as a renderer of published maps, not a new analysis. It preserves each author's values; do not present agreement scores or TMS reach as causal or clinical evidence.
- Never invent map IDs, peak labels, citations, licences or counts. Read them from the catalog entry or the source repository; if a fetch fails, give the site link and say the lookup failed.
- Respect each map's source licence and the atlas code licence. The in-app Licences section lists bundled sources; keep the Apache-2.0 `NOTICE` attribution when reusing the atlas.
- This is not a clinical tool. Do not use it to guide diagnosis or treatment.
