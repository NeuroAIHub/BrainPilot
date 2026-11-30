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

/**
 * Core page titles, aligned with the labels users see in the product UI.
 *
 * Keep this table in sync with `packages/web/src/i18n/messages`:
 *   - Trace is called "过程" in Chinese, never "轨迹".
 *   - Files is "文件", not "Files（文件）".
 *   - New chat is "新建对话".
 *   - External tools is "外部工具"; model providers is "模型服务".
 *
 * `scripts/check-docs.mjs` asserts both the MDX frontmatter and the exported
 * `<h1>` against these strings.
 */
export const CORE_PAGE_TITLES = {
  installation: { en: 'Installation', zh: '安装' },
  providers: { en: 'Configure model services', zh: '配置模型服务' },
  'first-analysis': { en: 'Your first analysis', zh: '第一个分析' },
  'data-inputs': { en: 'Bring your own data', zh: '接入你的数据' },
  skills: { en: 'Skills', zh: '技能' },
  mcp: { en: 'External tools (MCP)', zh: '外部工具（MCP）' },
  traces: { en: 'Read the process', zh: '阅读过程' },
  'reproducible-bundle': {
    en: 'Reproducible bundle (v0 draft)',
    zh: '可复现 bundle（v0 草案）',
  },
  'privacy-security': { en: 'Privacy and security', zh: '隐私与安全' },
  'cli-reference': { en: 'CLI reference', zh: 'CLI 参考' },
  troubleshooting: { en: 'Troubleshooting', zh: '故障排查' },
  contributing: { en: 'Contributing', zh: '贡献指南' },
};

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
