#!/usr/bin/env node
/**
 * docs build contract checker.
 *
 * Runs against the static export (`out/`) and enforces:
 *   1. The 12 docs-v2 core pages exist in English and Simplified Chinese.
 *   2. Every core page has a title, description, edit link, and OG image.
 *   3. The `/en` and `/zh` alias trees mirror the canonical page set.
 *   4. Every internal `href` in the exported HTML resolves to a file in `out/`.
 *   5. The static search index exists and is non-empty.
 *   6. Chinese source and exported pages avoid retired terms ("轨迹", "链路")
 *      and mixed labels ("New chat", "Trace（", "Files（").
 *   7. The 12 core page titles match the product UI glossary in both locales,
 *      in the MDX frontmatter and the exported `<h1>`.
 *
 * Usage:
 *   node scripts/check-docs.mjs            # uses ../out
 *   DOCS_OUT=/path/to/out node scripts/check-docs.mjs
 */
import { existsSync, statSync } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALL_PAGES,
  CORE_PAGES,
  CORE_PAGE_TITLES,
  SECTIONS,
} from './doc-manifest.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const out = resolve(process.env.DOCS_OUT ?? join(root, 'out'));

/**
 * Terms the product UI no longer uses, or mixed labels we replaced.
 * Chinese docs must use the UI wording instead: 过程, 顺序/方式, 新建对话, 文件.
 */
const BANNED_ZH_TERMS = [
  ['轨迹', 'the UI calls it 过程'],
  ['链路', 'use 顺序 or 方式'],
  ['New chat', 'use 新建对话'],
  ['Trace（', 'use 过程'],
  ['Trace(', 'use 过程'],
  ['Files（', 'use 文件'],
  ['Files(', 'use 文件'],
];

const failures = [];
const warnings = [];
const fail = (message) => failures.push(message);

function normalise(p) {
  return p.split(sep).join('/');
}

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(path)));
    else files.push(path);
  }
  return files;
}

function pageUrlFor(file) {
  const rel = normalise(relative(out, file));
  if (rel === 'index.html') return '/docs/';
  if (rel.endsWith('/index.html')) return `/docs/${rel.slice(0, -'index.html'.length)}`;
  if (rel.endsWith('.html')) return `/docs/${rel.slice(0, -'.html'.length)}`;
  return `/docs/${rel}`;
}

function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function linkToFile(href, sourceUrl) {
  let raw = href.trim();
  if (!raw) return null;
  raw = raw.split('#')[0].split('?')[0];
  if (!raw) return null;

  let path;
  if (raw.startsWith('/')) {
    path = raw;
  } else {
    path = new URL(raw, `https://docs.invalid${sourceUrl}`).pathname;
  }
  if (!path.startsWith('/docs')) return null;

  let rel = decode(path.slice('/docs'.length));
  if (rel.startsWith('/')) rel = rel.slice(1);
  const candidates = [];
  if (rel === '') candidates.push('index.html');
  else if (rel.endsWith('/')) candidates.push(`${rel}index.html`);
  else {
    candidates.push(rel);
    if (!extname(rel)) {
      candidates.push(`${rel}.html`);
      candidates.push(`${rel}/index.html`);
    }
  }
  for (const candidate of candidates) {
    const target = resolve(out, candidate);
    if (!target.startsWith(out)) continue;
    if (existsSync(target) && statSync(target).isFile()) {
      return normalise(candidate);
    }
  }
  return null;
}

async function checkPages() {
  for (const slug of ALL_PAGES) {
    for (const [locale, prefix] of [
      ['en', ''],
      ['zh-cn', 'zh-cn/'],
    ]) {
      const file = join(out, `${prefix}${slug}.html`);
      if (!existsSync(file)) {
        fail(`[pages] missing ${locale} page: ${prefix}${slug}.html`);
        continue;
      }
      const html = await readFile(file, 'utf8');
      if (!/<title>[^<]+<\/title>/i.test(html)) {
        fail(`[pages] ${prefix}${slug}.html has no <title>`);
      }
      if (!/<meta[^>]+name="description"[^>]+content="[^"]+"/i.test(html)) {
        fail(`[pages] ${prefix}${slug}.html has no meta description`);
      }
      if (!/<meta[^>]+property="og:image"[^>]+content="[^"]+"/i.test(html)) {
        fail(`[pages] ${prefix}${slug}.html has no og:image`);
      }
      if (!html.includes('github.com/NeuroAIHub/BrainPilot/edit/')) {
        fail(`[pages] ${prefix}${slug}.html has no GitHub edit link`);
      }
    }
  }

  for (const slug of CORE_PAGES) {
    for (const [locale, prefix] of [
      ['en', ''],
      ['zh-cn', 'zh-cn/'],
      ['en alias', 'en/'],
      ['zh alias', 'zh/'],
    ]) {
      if (!existsSync(join(out, `${prefix}${slug}.html`))) {
        fail(`[pages] missing ${locale} core page: ${prefix}${slug}.html`);
      }
    }
  }

  for (const file of ['index.html', 'zh-cn/index.html', 'en/index.html', 'zh/index.html']) {
    if (!existsSync(join(out, file))) fail(`[pages] missing home: ${file}`);
  }

  if (SECTIONS.length !== 7) fail('[pages] expected seven IA sections');
}

async function checkHome() {
  const homes = [
    ['index.html', ['/docs/getting-started', '/docs/traces', '/docs/contributing']],
    ['zh-cn/index.html', ['/docs/zh-cn/getting-started', '/docs/zh-cn/traces', '/docs/zh-cn/contributing']],
  ];
  for (const [file, expected] of homes) {
    const path = join(out, file);
    if (!existsSync(path)) continue; // checkPages already reports the missing home
    const html = await readFile(path, 'utf8');
    for (const href of expected) {
      if (!html.includes(`href="${href}"`)) {
        fail(`[home] ${file} is missing entry link ${href}`);
      }
    }
    if (!/<h1[^>]*>/i.test(html)) fail(`[home] ${file} has no h1`);
  }
}

async function checkSearch() {
  const file = join(out, 'static.json');
  if (!existsSync(file)) {
    fail('[search] missing static.json');
    return;
  }
  const parsed = JSON.parse(await readFile(file, 'utf8'));
  const count =
    (typeof parsed?.docs?.count === 'number' && parsed.docs.count) ||
    (Array.isArray(parsed?.pages) && parsed.pages.length) ||
    (Array.isArray(parsed?.records) && parsed.records.length) ||
    0;
  if (!count) {
    fail('[search] static.json has no indexed records');
  } else {
    console.log(`[docs:search] OK static.json (${count} records)`);
  }
}

async function checkLinks() {
  if (!existsSync(out)) {
    fail(`[links] output directory not found: ${out}`);
    return;
  }
  const files = (await walk(out)).filter((file) => file.endsWith('.html'));
  let checked = 0;
  const seen = new Set();

  for (const file of files) {
    const html = await readFile(file, 'utf8');
    const sourceUrl = pageUrlFor(file);
    const hrefs = [...html.matchAll(/\shref=(?:"([^"]*)"|'([^']*)')/gi)].map(
      (match) => match[1] ?? match[2] ?? '',
    );
    for (const href of hrefs) {
      if (!href || href.startsWith('#')) continue;
      if (/^(?:https?:|mailto:|tel:|data:|javascript:)/i.test(href)) continue;
      if (href.includes('{{') || href.includes('${')) continue;
      const key = `${file}\u0000${href}`;
      if (seen.has(key)) continue;
      seen.add(key);
      checked += 1;
      if (linkToFile(href, sourceUrl) === null) {
        fail(`[links] ${normalise(relative(out, file))} -> ${href}`);
      }
    }
  }
  console.log(`[docs:links] checked ${checked} internal hrefs in ${files.length} HTML files`);
}

function decodeEntities(value) {
  return value
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function frontmatterTitle(source) {
  const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!frontmatter) return null;
  const title = frontmatter[1].match(/^title:\s*(.+)$/m);
  return title ? title[1].trim().replace(/^["']|["']$/g, '') : null;
}

async function checkTerms() {
  const zhSources = (await walk(join(root, 'content', 'docs'))).filter((file) =>
    file.endsWith('.zh-cn.mdx'),
  );
  zhSources.push(join(root, 'components', 'docs-home.tsx'));

  let checked = 0;
  for (const file of zhSources) {
    const source = await readFile(file, 'utf8');
    checked += 1;
    for (const [term, hint] of BANNED_ZH_TERMS) {
      if (source.includes(term)) {
        fail(
          `[terms] ${normalise(relative(root, file))} contains "${term}"; ${hint}`,
        );
      }
    }
  }

  const zhPages = [
    ...(await walk(join(out, 'zh-cn'))).filter((file) => file.endsWith('.html')),
    join(out, 'zh-cn.html'),
  ].filter((file) => existsSync(file));

  for (const file of zhPages) {
    const html = await readFile(file, 'utf8');
    for (const [term, hint] of BANNED_ZH_TERMS) {
      if (html.includes(term)) {
        fail(
          `[terms] ${normalise(relative(out, file))} contains "${term}"; ${hint}`,
        );
      }
    }
  }

  console.log(
    `[docs:terms] checked ${checked} Chinese sources and ${zhPages.length} exported pages`,
  );
}

async function checkTitles() {
  for (const slug of CORE_PAGES) {
    const expected = CORE_PAGE_TITLES[slug];
    if (!expected) {
      fail(`[titles] ${slug} has no glossary entry in doc-manifest.mjs`);
      continue;
    }

    for (const [locale, suffix, prefix] of [
      ['en', '.mdx', ''],
      ['zh-cn', '.zh-cn.mdx', 'zh-cn/'],
    ]) {
      const sourceFile = join(root, 'content', 'docs', `${slug}${suffix}`);
      if (!existsSync(sourceFile)) continue; // checkPages reports the missing page
      const expectedTitle = locale === 'zh-cn' ? expected.zh : expected.en;
      const sourceTitle = frontmatterTitle(await readFile(sourceFile, 'utf8'));
      if (sourceTitle !== expectedTitle) {
        fail(
          `[titles] ${slug}${suffix} frontmatter title "${sourceTitle}" != UI glossary "${expectedTitle}"`,
        );
      }

      const htmlFile = join(out, `${prefix}${slug}.html`);
      if (!existsSync(htmlFile)) continue;
      const html = await readFile(htmlFile, 'utf8');
      const heading = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
      const rendered = heading ? decodeEntities(heading[1]) : null;
      if (rendered !== expectedTitle) {
        fail(
          `[titles] ${prefix}${slug}.html h1 "${rendered}" != UI glossary "${expectedTitle}"`,
        );
      }
    }
  }
  console.log(`[docs:titles] checked ${CORE_PAGES.length} core titles in 2 locales`);
}

async function main() {
  if (!existsSync(out)) {
    console.error(`[docs:check] out/ not found at ${out}; run "npm run build" first.`);
    process.exit(1);
  }

  await checkPages();
  await checkHome();
  await checkSearch();
  await checkLinks();
  await checkTerms();
  await checkTitles();

  if (warnings.length > 0) {
    for (const warning of warnings) console.warn(`[docs:warn] ${warning}`);
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error(failure);
    console.error(`[docs:check] FAILED with ${failures.length} issue(s)`);
    process.exit(1);
  }
  console.log(
    `[docs:check] OK ${ALL_PAGES.length} pages x 2 locales, ${CORE_PAGES.length} core pages, all internal links resolve`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
