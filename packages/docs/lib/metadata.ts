import type { Metadata } from 'next';
import { DOCS_BASE_PATH } from './locales.mjs';

const SITE_URL = process.env.DOCS_SITE_URL ?? 'https://brainpilot.chat';
const OG_IMAGE = `${DOCS_BASE_PATH}/og-default.png`;

/** Shared defaults for every docs route (title template, OG card, icons). */
export function docsMetadata(): Metadata {
  return {
    metadataBase: new URL(SITE_URL),
    title: {
      default: 'BrainPilot Docs',
      template: '%s | BrainPilot Docs',
    },
    description:
      'Install BrainPilot, connect a model provider, run a first analysis, and audit the result. English and Simplified Chinese documentation.',
    icons: {
      icon: `${DOCS_BASE_PATH}/favicon.svg`,
    },
    openGraph: {
      type: 'website',
      siteName: 'BrainPilot Docs',
      title: 'BrainPilot Docs',
      description:
        'Install BrainPilot, connect a model provider, run a first analysis, and audit the result.',
      images: [{ url: OG_IMAGE, width: 1200, height: 630, alt: 'BrainPilot Docs' }],
    },
    twitter: {
      card: 'summary_large_image',
      title: 'BrainPilot Docs',
      description:
        'Install BrainPilot, connect a model provider, run a first analysis, and audit the result.',
      images: [OG_IMAGE],
    },
  };
}
