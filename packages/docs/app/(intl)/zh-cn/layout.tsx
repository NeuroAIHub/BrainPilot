import '../../global.css';
import type { ReactNode } from 'react';
import { RootShell } from '@/components/root-shell';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { source } from '@/lib/source';
import { baseOptions } from '@/lib/layout.shared';
import { docsMetadata } from '@/lib/metadata';

export const metadata = docsMetadata();

const LANG = 'zh-cn';

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <RootShell lang={LANG}>
      <DocsLayout tree={source.getPageTree(LANG)} {...baseOptions(LANG)}>
        {children}
      </DocsLayout>
    </RootShell>
  );
}
