# Building the current quick-start ZIP

From the plugin root, run `npm ci --ignore-scripts --no-audit --no-fund`, then `npm run bundle`. Use the newly generated **BrainPilot-Lab.zip**. The command needs Node 24.22.3, npm and Python 3.10 or later. Pass `-- --out /path/to/new-output` to choose a new directory. If validation fails, leave partial files alone and use a fresh output directory after resolving the issue.

- `build.mjs` runs the plugin checks, tests the current renderer and calls npm pack once. It derives the package name, version, file count and digest from the checked payload.
- `start/` generates the current page. The HTML template is not a standalone installer.
- `envelope.py` verifies the exact npm contents, checks the local Markdown links and packages the instructions and examples. The seven deterministic examples and their instructions are copied from the BrainPilot Lab T1 sample set and checked against `examples/SHA256SUMS`. They contain no measured research data.
- `quickstart/`, `v4-docs/`, `INSTALL.md`, `pack.py` and `tests/test_pack.py` preserve the old V4 tests for the former package name. They are not shipped as entry points in the new build. The original positive tests optionally accept `LAB_T1_FIXTURE` pointing to an extracted, pinned T1 envelope. The current build does not require it.

Run `python3 -IB -m unittest discover -s distribution/tests` to test the envelope checks. Run `node --test distribution/quickstart/start.test.mjs` for the historical page tests. Do not publish or substitute a different archive for a pinned build.
