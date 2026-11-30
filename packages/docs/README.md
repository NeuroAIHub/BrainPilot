# BrainPilot Docs

This workspace builds the public BrainPilot documentation site for `brainpilot.chat/docs`.

```bash
npm run docs:dev
npm run docs:build
npm run docs:check
```

The site is a static Next.js export powered by Fumadocs and MDX. English is served without
a locale prefix, for example `/docs/getting-started`; Simplified Chinese is served under
`/docs/zh-cn/getting-started`.

Do not commit real provider keys, MCP tokens, or internal-only endpoints in this package.
Use placeholders such as `<your-api-key>` in public docs.


New pages require matching English/Chinese MDX files and entries in both `meta*.json` files.
English pages are exported by `app/(en)/(docs)/[...slug]/page.tsx`; Chinese pages by
`app/(intl)/zh-cn/[...slug]/page.tsx`. Neither route needs a per-page file.

The 12 docs-v2 core slugs are listed in `scripts/doc-manifest.mjs`. `npm run docs:build`
checks that every core page exists in both languages, that each page has a title, description,
OG image, and GitHub edit link, and that every internal `href` resolves in the static export.
It also generates `/docs/en/*` and `/docs/zh/*` aliases for the canonical `/docs/*` and
`/docs/zh-cn/*` routes.

Cloud vendors only `content/` and has its own rendering/build step; see the release checklist
in [RELEASING.md](../../RELEASING.md).
