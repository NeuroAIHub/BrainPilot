import { source } from '@/lib/source';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { RenderDocsPage } from '@/components/docs-page';

const LANG = 'zh-cn';

type Params = { slug: string[] };

export const dynamicParams = false;

export default async function Page({ params }: { params: Promise<Params> }) {
  const { slug } = await params;
  return <RenderDocsPage slug={slug} lang={LANG} />;
}

export function generateStaticParams() {
  return source.getPages(LANG).map((page) => ({ slug: page.slugs }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<Params>;
}): Promise<Metadata> {
  const { slug } = await params;
  const page = source.getPage(slug, LANG);
  if (!page) notFound();
  return { title: page.data.title, description: page.data.description };
}
