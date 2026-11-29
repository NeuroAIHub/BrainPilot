# Third-party notices for `@brainpilot/pi-sdk`

This file inventories the production dependency tree that is frozen into the
published `@brainpilot/pi-sdk` tarball with `bundleDependencies`. It is generated
from the isolated release staging lock (not from the consumer's resolution):
`lockfileVersion` 3, **122 package instances / 116 unique package names**, including
6 nested copies at their locked paths. The source lock belongs to the `0.2.3`
release candidate and was resolved on 2026-11-29.

The license shown is the SPDX identifier declared in each package's own
`package.json`. This is a factual inventory, not a legal opinion. Upstream license
texts travel with the packages that ship them. Packages marked `†` ship no
license file; their own repository declaration governs, and the linked repository
is the authoritative source. The seven Pi 1.7.0 packages declare MIT upstream;
the root `LICENSE` carries the MIT text for the republished package. Whether that
root text satisfies each bundled package's notice requirement is a legal
determination, not a packaging claim.

**Summary:** MIT 59 · Apache-2.0 38 · BSD-3-Clause 13 · ISC 6 · BlueOak-1.0.0 4 · Unlicense 1 · 0BSD 1.
No copyleft (GPL/AGPL/LGPL/MPL) license appears in this tree.

## MIT (59)

- `@anthropic-ai/sdk@0.129.0`
- `@babel/runtime@7.29.16`
- `@earendil-works/pi-agent-core@1.7.0` †
- `@earendil-works/pi-ai@1.7.0` †
- `@earendil-works/pi-codemode@1.7.0` †
- `@earendil-works/pi-mcp@1.7.0` †
- `@earendil-works/pi-schema@1.7.0` †
- `@earendil-works/pi-telemetry@1.7.0` †
- `@earendil-works/pi-tui@1.7.0` †
- `@stablelib/base64@1.0.1`
- `@types/node@26.6.11`
- `@types/retry@0.12.0`
- `agent-base@7.1.4` _(nested: `node_modules/gaxios/node_modules/agent-base`)_
- `agent-base@9.0.0`
- `balanced-match@4.0.4`
- `base64-js@1.5.1`
- `bignumber.js@9.3.1`
- `bowser@2.15.1`
- `brace-expansion@5.0.12`
- `chalk@6.0.0`
- `cross-spawn@7.0.6`
- `data-uri-to-buffer@4.0.1` †
- `debug@4.4.3`
- `extend@3.0.2`
- `fetch-blob@3.2.0`
- `formdata-polyfill@4.0.10`
- `get-east-asian-width@1.6.0`
- `http-proxy-agent@9.1.0`
- `https-proxy-agent@7.0.6` _(nested: `node_modules/gaxios/node_modules/https-proxy-agent`)_
- `https-proxy-agent@9.1.0`
- `ignore@7.0.8`
- `jiti@2.7.0`
- `json-bigint@1.0.0`
- `json-schema-to-ts@3.1.1`
- `jwa@2.0.1`
- `jws@4.0.1`
- `marked@18.0.11`
- `marked-cjk-friendly@0.1.2`
- `ms@2.1.3`
- `node-domexception@1.0.0`
- `node-fetch@3.3.2`
- `p-retry@4.6.2`
- `partial-json@0.1.7`
- `path-key@3.1.1`
- `proper-lockfile@4.1.2`
- `proxy-agent-negotiate@1.1.0` †
- `quickjs-wasi@3.6.2`
- `retry@0.12.0` _(nested: `node_modules/proper-lockfile/node_modules/retry`)_
- `retry@0.13.1`
- `safe-buffer@5.2.1`
- `shebang-command@2.0.0`
- `shebang-regex@3.0.0`
- `standardwebhooks@1.3.0` †
- `ts-algebra@2.0.0`
- `typebox@1.3.27`
- `undici@8.12.4`
- `undici-types@8.9.0`
- `web-streams-polyfill@3.3.3`
- `ws@8.23.1`

## Apache-2.0 (38)

- `@aws-sdk/client-bedrock-runtime@3.1127.0`
- `@aws-sdk/core@3.981.2`
- `@aws-sdk/credential-provider-env@3.972.86`
- `@aws-sdk/credential-provider-http@3.972.88` †
- `@aws-sdk/credential-provider-ini@3.973.32`
- `@aws-sdk/credential-provider-login@3.972.94` †
- `@aws-sdk/credential-provider-node@3.972.82`
- `@aws-sdk/credential-provider-process@3.972.86`
- `@aws-sdk/credential-provider-sso@3.973.30`
- `@aws-sdk/credential-provider-web-identity@3.972.92`
- `@aws-sdk/eventstream-handler-node@3.972.43`
- `@aws-sdk/middleware-eventstream@3.972.39`
- `@aws-sdk/middleware-websocket@3.972.68`
- `@aws-sdk/nested-clients@3.998.5` †
- `@aws-sdk/signature-v4-multi-region@3.996.52`
- `@aws-sdk/token-providers@3.1127.0`
- `@aws-sdk/token-providers@3.1177.0` _(nested: `node_modules/@aws-sdk/credential-provider-sso/node_modules/@aws-sdk/token-providers`)_
- `@aws-sdk/types@3.975.1`
- `@aws-sdk/xml-builder@3.972.43`
- `@aws/lambda-invoke-store@0.3.0`
- `@google/genai@3.6.1`
- `@silvia-odwyer/photon-node@0.3.4`
- `@smithy/core@3.41.1`
- `@smithy/credential-provider-imds@4.5.2`
- `@smithy/fetch-http-handler@5.8.1`
- `@smithy/node-http-handler@4.12.1`
- `@smithy/node-http-handler@4.14.2` _(nested: `node_modules/@aws-sdk/credential-provider-http/node_modules/@smithy/node-http-handler`)_
- `@smithy/node-http-handler@4.14.2` _(nested: `node_modules/@aws-sdk/nested-clients/node_modules/@smithy/node-http-handler`)_
- `@smithy/signature-v4@5.7.5`
- `@smithy/types@4.20.0`
- `ecdsa-sig-formatter@1.0.11`
- `gaxios@7.3.1`
- `gcp-metadata@8.1.2`
- `google-auth-library@10.9.1`
- `google-logging-utils@1.1.3`
- `long@5.3.2`
- `lovely-mermaid@0.3.3`
- `openai@7.59.0`

## BSD-3-Clause (13)

- `@protobufjs/aspromise@1.1.2`
- `@protobufjs/base64@1.1.2`
- `@protobufjs/codegen@2.0.5`
- `@protobufjs/eventemitter@1.1.1`
- `@protobufjs/fetch@1.1.1`
- `@protobufjs/float@1.0.2`
- `@protobufjs/path@1.1.2`
- `@protobufjs/pool@1.1.0`
- `@protobufjs/utf8@1.1.2`
- `buffer-equal-constant-time@1.0.1`
- `diff@8.0.4`
- `highlight.js@10.7.3`
- `protobufjs@7.6.6`

## ISC (6)

- `hosted-git-info@9.0.3`
- `isexe@2.0.0`
- `semver@7.8.5`
- `signal-exit@3.0.7`
- `which@2.0.2`
- `yaml@2.9.0`

## BlueOak-1.0.0 (4)

- `@isaacs/nonrecursive-glob-match@1.1.0`
- `graceful-fs@4.2.12`
- `lru-cache@11.5.4`
- `minimatch@11.0.3`

## Unlicense (1)

- `fast-sha256@1.3.0`

## 0BSD (1)

- `tslib@2.9.1`

## Packages without a bundled license file (13)

These packages declare a license in `package.json` but contain no
`LICENSE`/`COPYING`/`NOTICE` file in the tarball. The repository link is the
authoritative declaration for the release; inclusion here records the gap rather
than resolving it.

| Package | Version | Declared license | Repository |
|---|---|---|---|
| `@aws-sdk/credential-provider-http` | 3.972.88 | Apache-2.0 | [github.com/aws/aws-sdk-js-v3](https://github.com/aws/aws-sdk-js-v3) |
| `@aws-sdk/credential-provider-login` | 3.972.94 | Apache-2.0 | [github.com/aws/aws-sdk-js-v3](https://github.com/aws/aws-sdk-js-v3) |
| `@aws-sdk/nested-clients` | 3.998.5 | Apache-2.0 | [github.com/aws/aws-sdk-js-v3](https://github.com/aws/aws-sdk-js-v3) |
| `@earendil-works/pi-agent-core` | 1.7.0 | MIT | [github.com/earendil-works/pi](https://github.com/earendil-works/pi) |
| `@earendil-works/pi-ai` | 1.7.0 | MIT | [github.com/earendil-works/pi](https://github.com/earendil-works/pi) |
| `@earendil-works/pi-codemode` | 1.7.0 | MIT | [github.com/earendil-works/pi](https://github.com/earendil-works/pi) |
| `@earendil-works/pi-mcp` | 1.7.0 | MIT | [github.com/earendil-works/pi](https://github.com/earendil-works/pi) |
| `@earendil-works/pi-schema` | 1.7.0 | MIT | [github.com/earendil-works/pi](https://github.com/earendil-works/pi) |
| `@earendil-works/pi-telemetry` | 1.7.0 | MIT | [github.com/earendil-works/pi](https://github.com/earendil-works/pi) |
| `@earendil-works/pi-tui` | 1.7.0 | MIT | [github.com/earendil-works/pi](https://github.com/earendil-works/pi) |
| `data-uri-to-buffer` | 4.0.1 | MIT | [github.com/TooTallNate/node-data-uri-to-buffer](https://github.com/TooTallNate/node-data-uri-to-buffer) |
| `proxy-agent-negotiate` | 1.1.0 | MIT | [github.com/TooTallNate/proxy-agents](https://github.com/TooTallNate/proxy-agents) |
| `standardwebhooks` | 1.3.0 | MIT | [github.com/standard-webhooks/standard-webhooks](https://github.com/standard-webhooks/standard-webhooks) |

### Note on Apache-2.0 NOTICE files

None of the 38 Apache-2.0 packages in this tree contains a `NOTICE` file. Apache-2.0
does not require a NOTICE file when the upstream work does not provide one; the
license text itself is still shipped by those packages. Legal review of this
inventory remains an operator decision before publication.
