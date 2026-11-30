import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOCS_BASE_PATH, LANGUAGES } from '../lib/locales.mjs';
import { ALL_PAGES, CORE_PAGES } from './doc-manifest.mjs';

const OUT = fileURLToPath(new URL('../out/', import.meta.url));

function redirectHtml(target) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="refresh" content="0; url=${target}">
<script>location.replace(${JSON.stringify(target)})</script>
<link rel="canonical" href="${target}">
<title>Redirecting…</title></head>
<body><p style="padding:2rem">Redirecting to <a href="${target}">${target}</a>…</p></body></html>`;
}

async function writeRedirect(rel, target) {
  const file = join(OUT, rel);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, redirectHtml(target));
}

async function main() {
  if (!existsSync(OUT)) {
    throw new Error(`out/ not found at ${OUT}; run "next build" first.`);
  }

  // Locale aliases. Canonical English URLs stay unprefixed (`/docs/<slug>`);
  // canonical Chinese URLs stay under `/docs/zh-cn/<slug>` for compatibility
  // with existing public links. `/docs/en/*` and `/docs/zh/*` mirror the same
  // page set so either short locale prefix resolves to the current page.
  const enDir = join(OUT, 'en');
  const zhDir = join(OUT, 'zh');
  await rm(enDir, { recursive: true, force: true });
  await rm(zhDir, { recursive: true, force: true });
  await mkdir(enDir, { recursive: true });
  await mkdir(zhDir, { recursive: true });

  for (const slug of ALL_PAGES) {
    await writeRedirect(`en/${slug}.html`, `${DOCS_BASE_PATH}/${slug}`);
    await writeRedirect(`zh/${slug}.html`, `${DOCS_BASE_PATH}/zh-cn/${slug}`);
  }
  await writeRedirect('en/index.html', `${DOCS_BASE_PATH}/`);
  await writeRedirect('zh/index.html', `${DOCS_BASE_PATH}/zh-cn/`);

  // Next exports the localized home as `zh-cn.html` (a sibling of the
  // `zh-cn/` directory that holds the localized pages). Copy it to a directory
  // index so both `/docs/zh-cn` and `/docs/zh-cn/` serve the real page; writing
  // a redirect here would loop back to the same URL.
  const zhHomeFile = join(OUT, 'zh-cn.html');
  if (existsSync(zhHomeFile)) {
    await mkdir(join(OUT, 'zh-cn'), { recursive: true });
    await copyFile(zhHomeFile, join(OUT, 'zh-cn', 'index.html'));
  } else if (!existsSync(join(OUT, 'zh-cn', 'index.html'))) {
    throw new Error('missing Chinese home export: zh-cn.html or zh-cn/index.html');
  }

  // Every page must exist on both language sides. Keep the failure list
  // explicit so a missing translation is obvious in CI logs.
  const expected = [];
  for (const slug of ALL_PAGES) {
    expected.push(`${slug}.html`, `zh-cn/${slug}.html`, `en/${slug}.html`, `zh/${slug}.html`);
  }
  expected.push(
    'index.html',
    'zh-cn/index.html',
    'en/index.html',
    'zh/index.html',
    'static.json',
  );

  let ok = true;
  for (const rel of expected) {
    const path = join(OUT, rel);
    const exists = existsSync(path);
    if (!exists) {
      ok = false;
      console.error(`[postexport] MISSING ${rel}`);
      continue;
    }
    const size = (await stat(path)).size;
    console.log(`[postexport] OK ${rel} (${size}b)`);
  }

  for (const slug of CORE_PAGES) {
    for (const prefix of ['', 'zh-cn/', 'en/', 'zh/']) {
      if (!existsSync(join(OUT, `${prefix}${slug}.html`))) ok = false;
    }
  }

  // The root export may contain stale page directories from an older build.
  // Surface them instead of silently shipping retired routes.
  const generated = new Set(
    (await readdir(OUT)).filter((name) => name.endsWith('.html')).map((name) => name.slice(0, -5)),
  );
  for (const slug of ALL_PAGES) {
    if (!generated.has(slug) && slug !== 'index') {
      ok = false;
      console.error(`[postexport] page not exported: ${slug}.html`);
    }
  }

  if (!ok) process.exitCode = 1;
  else console.log(`[postexport] OK ${ALL_PAGES.length} pages in ${LANGUAGES.length} locales`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
