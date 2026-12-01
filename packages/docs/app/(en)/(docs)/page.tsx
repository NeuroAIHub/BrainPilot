import type { Metadata } from 'next';
import { DocsHome } from '@/components/docs-home';
import { i18n } from '@/lib/i18n';

export const metadata: Metadata = {
  title: { absolute: 'BrainPilot Docs' },
  description:
    'BrainPilot documentation: install, connect a model provider, run a first analysis, and audit the result. Start with the 10-minute quick start.',
};

export default function HomePage() {
  return <DocsHome lang={i18n.defaultLanguage} />;
}
