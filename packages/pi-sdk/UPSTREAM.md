# Pi SDK source

This workspace republishes the compiled [@earendil-works/pi-coding-agent 1.7.0](https://www.npmjs.com/package/@earendil-works/pi-coding-agent/v/1.7.0) SDK under `@brainpilot/pi-sdk`. **Pi 1.7.0 is the current pin.** BrainPilot depends on its session and compaction behavior.

## Build and source verification

[`scripts/build-pi-sdk.mjs`](../../scripts/build-pi-sdk.mjs) verifies the checked-in official npm [tarball](vendor/upstream-1.7.0.tgz) against its published SHA-512 integrity and regenerates compiled files during the root `npm ci` postinstall. Run `node scripts/build-pi-sdk.mjs --check` to verify generated files against the pinned source. The generated `dist`, docs, examples, `schemas`, README and changelog are ignored by Git but included when npm packs this workspace.

The generator excludes every `package-lock.json` and `npm-shrinkwrap.json` from the generated tree, including the three example project locks that Pi 1.7.0 ships under `examples/extensions/`. The release script re-asserts that no lockfile reaches the tarball.

The generated package keeps Pi's compiled code, types, documentation, assets, exports and Pi configuration. Its package identity changes to `@brainpilot/pi-sdk` and BrainPilot's workspace version. The fork keeps Pi 1.7.0 for `pi-agent-core`, `pi-ai`, `pi-codemode` and `pi-tui`. It uses the official `pi-mcp` 1.8.0 package to resolve `cross-spawn` 7.1.2. Upstream source build and publication scripts are removed because the npm tarball contains compiled output, and the repository and publish metadata point to this workspace. No Pi runtime code was edited.

## Dependency freezing with `bundleDependencies`

Pi 1.7.0 does not publish `npm-shrinkwrap.json`, and npm 12 no longer reads or writes shrinkwrap files. This package therefore does not rely on an upstream shrinkwrap and does not synthesize one in the workspace. Release packaging instead resolves and freezes the production tree outside the npm workspace:

1. `scripts/release-pi-sdk.sh` copies `packages/pi-sdk` to an isolated `/tmp` staging directory, so npm does not hoist dependencies into the monorepo root `node_modules`.
2. `npm install --package-lock-only` resolves a staging `package-lock.json`; the script audits it and gates the expected key versions.
3. `npm ci --omit=dev` materializes exactly that locked production tree.
4. `bundleDependencies: true` is set in the staging manifest only, then `npm pack` bundles the materialized tree into the tarball.
5. The script verifies every locked production node is present at the same path in the tarball, asserts that no lockfile is inside it, and reports compressed, unpacked and on-disk sizes.

The staging lock is a release input: it is generated for each candidate, audited, and not checked in or published. The published tarball carries the resolved production tree under `node_modules`, so consumers install those packed bytes instead of re-resolving transitive ranges with their own npm version.

The generator verifies the original pins before applying these packaging changes.

| Package | Version | Source |
|---|---|---|
| `undici` | 8.12.4 | Pi 1.7.0 `dependencies` (exact pin) |
| `brace-expansion` | 5.1.6 | Replaces 5.0.12 to satisfy minimatch |
| `minimatch` | 11.0.31 | Replaces 11.0.3 |
| `cross-spawn` | 7.1.2 | Replaces 7.0.6 |
| `semver` | 7.8.6 | Replaces 7.8.5 |

The release check also verifies the staged versions of `@isaacs/nonrecursive-glob-match` (1.1.14) and `ws` (8.23.4).
The pinned versions are not consumer-floated and are not recovered from a shrinkwrap. Transitive ranges are resolved once during staging, and the resolved versions are frozen into the tarball. The workspace `overrides.protobufjs` is effective only in the staging root; it currently resolves `protobufjs` 7.6.6, which is then bundled as a fixed byte set.

## License and third-party notices

Pi 1.7.0's npm tarball has no `LICENSE` file. The MIT [`LICENSE`](LICENSE) text is carried over unchanged from the previously pinned upstream source commit, and the generator verifies its SHA-256 so it cannot drift silently. [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) inventories the 121 bundled production package instances by declared license and records the 13 packages that ship no license file; those are governed by their own repository declarations. It is generated from the same staging lock that produces the tarball.

## Release order

This is a temporary maintained package and an additional release artifact. Publish it before `@brainpilot/runtime` when a release is approved. Reconcile its dependencies and behavior with an upstream clean release before removing it.
