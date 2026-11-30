import { source } from '@/lib/source';
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
} from 'fumadocs-ui/layouts/docs/page';
import { notFound } from 'next/navigation';
import { getMDXComponents } from '@/components/mdx';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import { gitConfig } from '@/lib/shared';
import type { ReactNode } from 'react';

/** GitHub supports editing on a branch. Docs edits target `main`. */
const EDIT_BRANCH = process.env.DOCS_EDIT_BRANCH ?? 'main';


type NavItem = {
  name: ReactNode;
  description?: ReactNode;
  url: string;
};

type NavNode = NavItem & {
  type?: string;
  index?: NavNode;
  children?: NavNode[];
};

function flattenPages(nodes: NavNode[], out: NavItem[] = []): NavItem[] {
  for (const node of nodes) {
    if (node.type === 'folder') {
      if (node.index) flattenPages([node.index], out);
      if (node.children) flattenPages(node.children, out);
    } else if (node.type === 'page' && typeof node.url === 'string') {
      out.push({ name: node.name ?? node.url, description: node.description, url: node.url });
    }
  }
  return out;
}

/** Explicit prev/next items keep pagination stable under the `/docs` basePath. */
function adjacentItems(lang: string, currentUrl: string) {
  const tree = source.getPageTree(lang) as unknown as { children: NavNode[] };
  const pages = flattenPages(tree.children);
  const index = pages.findIndex((item) => item.url === currentUrl);
  if (index === -1) return {};
  return { previous: pages[index - 1], next: pages[index + 1] };
}


function editUrl(pagePath: string) {
  const path = `packages/docs/content/docs/${pagePath}`;
  return `https://github.com/${gitConfig.user}/${gitConfig.repo}/edit/${EDIT_BRANCH}/${path}`;
}

export function RenderDocsPage({
  slug,
  lang,
}: {
  slug: string[] | undefined;
  lang: string;
}) {
  const page = source.getPage(slug, lang);
  if (!page) notFound();

  const MDX = page.data.body;
  const adjacent = adjacentItems(lang, page.url);
  const label = lang === 'zh-cn' ? '改进此页' : 'Improve this page';
  const hint =
    lang === 'zh-cn'
      ? '在 GitHub 上编辑这份文档，或提交一个 issue。'
      : 'Edit this page on GitHub, or open an issue.';

  return (
    <DocsPage
      toc={page.data.toc}
      full={page.data.full}
      footer={{ items: adjacent }}
    >
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        <MDX
          components={getMDXComponents({
            a: createRelativeLink(source, page),
          })}
        />
      </DocsBody>
      <div className="not-prose mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-fd-border pt-4 text-sm">
        <span className="text-fd-muted-foreground">{hint}</span>
        <a
          href={editUrl(page.path)}
          target="_blank"
          rel="noreferrer noopener"
          className="font-medium text-fd-primary underline-offset-4 hover:underline"
        >
          {label} ↗
        </a>
      </div>
    </DocsPage>
  );
}
