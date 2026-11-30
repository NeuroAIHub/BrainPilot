/**
 * Shared page manifest for the docs v2 information architecture.
 *
 * `CORE_PAGES` is the contract required by the docs-v2 brief: every slug must
 * exist in both English (`<slug>.mdx`) and Simplified Chinese
 * (`<slug>.zh-cn.mdx`). Keep this list sorted by the intended reading order.
 */
export const CORE_PAGES = [
  'installation',
  'providers',
  'first-analysis',
  'data-inputs',
  'skills',
  'mcp',
  'traces',
  'reproducible-bundle',
  'privacy-security',
  'cli-reference',
  'troubleshooting',
  'contributing',
];

/** Existing pages kept for compatibility and linked from the new IA. */
export const SUPPORTING_PAGES = [
  'getting-started',
  'datasets',
  'docker',
  'skills-knowledge-base',
  'research-workspace',
  'development',
];

export const ALL_PAGES = [...new Set([...CORE_PAGES, ...SUPPORTING_PAGES])];

/** The seven top-level sections, in sidebar order. */
export const SECTIONS = [
  { en: 'Start', zh: '开始' },
  { en: 'Guides', zh: '指南' },
  { en: 'Concepts', zh: '概念' },
  { en: 'Reference', zh: '参考' },
  { en: 'Tutorials', zh: '教程' },
  { en: 'Troubleshooting', zh: '故障排查' },
  { en: 'Contributing', zh: '贡献' },
];
