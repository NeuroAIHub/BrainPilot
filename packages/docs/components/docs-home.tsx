import {
  ArrowRight,
  BookOpen,
  Compass,
  GitPullRequest,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { DOCS_BASE_PATH } from '@/lib/locales.mjs';

type Lang = 'en' | 'zh-cn' | string;

const copy = {
  en: {
    eyebrow: 'BrainPilot Docs',
    title: 'One reviewable analysis, from install to audit.',
    lead: 'BrainPilot is an open-source, human-in-the-loop research workspace for brain science. It runs on your machine, coordinates specialist agents and skills, and keeps every step inspectable.',
    primary: 'Quick start',
    primaryNote: 'About 10 minutes',
    primaryBody: 'Install, connect a model, and produce a first figure from sample data.',
    concepts: 'Core concepts',
    conceptsNote: 'Trace, evidence, audit',
    conceptsBody: 'Read the reasoning graph before you trust a result.',
    contribute: 'Contribute',
    contributeNote: 'Six entry points',
    contributeBody: 'Docs, skills, plugins, data, bug reports, and code.',
    shortcuts: 'Common shortcuts',
    install: 'Install',
    cli: 'CLI reference',
    troubleshoot: 'Troubleshooting',
    privacy: 'Local-first by default',
  },
  'zh-cn': {
    eyebrow: 'BrainPilot 文档',
    title: '从一次可复核的分析开始。',
    lead: 'BrainPilot 是面向脑科学的开源、人在回路研究工作台。它运行在你的机器上，协调专业智能体与技能，并让每一步都可检查。',
    primary: '快速开始',
    primaryNote: '约 10 分钟',
    primaryBody: '完成安装、接入模型，用示例数据产出第一张图。',
    concepts: '核心概念',
    conceptsNote: '过程、证据、审计',
    conceptsBody: '先读懂过程图，再决定信不信结果。',
    contribute: '参与贡献',
    contributeNote: '六种入口',
    contributeBody: '文档、技能、插件、数据、缺陷报告和代码。',
    shortcuts: '常用入口',
    install: '安装',
    cli: 'CLI 参考',
    troubleshoot: '常见问题',
    privacy: '默认本地优先',
  },
} as const;

function t(lang: Lang) {
  return lang === 'zh-cn' ? copy['zh-cn'] : copy.en;
}

function href(lang: Lang, slug: string) {
  const prefix = lang === 'zh-cn' ? '/zh-cn' : '';
  return `${DOCS_BASE_PATH}${prefix}/${slug}`;
}

export function DocsHome({ lang }: { lang: Lang }) {
  const text = t(lang);
  const cards = [
    {
      href: href(lang, 'getting-started'),
      icon: BookOpen,
      title: text.primary,
      note: text.primaryNote,
      body: text.primaryBody,
      accent: true,
    },
    {
      href: href(lang, 'traces'),
      icon: Compass,
      title: text.concepts,
      note: text.conceptsNote,
      body: text.conceptsBody,
    },
    {
      href: href(lang, 'contributing'),
      icon: GitPullRequest,
      title: text.contribute,
      note: text.contributeNote,
      body: text.contributeBody,
    },
  ];

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-4 py-10 sm:px-6 lg:py-14">
      <div className="mb-8 flex flex-wrap items-center gap-3 text-sm">
        <span className="rounded-full border border-fd-border bg-fd-card px-3 py-1 font-medium tracking-wide text-fd-muted-foreground">
          {text.eyebrow}
        </span>
        <span className="inline-flex items-center gap-1.5 text-fd-muted-foreground">
          <ShieldCheck className="size-4 text-fd-primary" aria-hidden />
          {text.privacy}
        </span>
      </div>

      <h1 className="max-w-3xl text-balance text-4xl font-semibold tracking-tight sm:text-5xl lg:text-[3.4rem] lg:leading-[1.08]">
        {text.title}
      </h1>
      <p className="mt-5 max-w-2xl text-pretty text-base leading-7 text-fd-muted-foreground sm:text-lg">
        {text.lead}
      </p>

      <div className="mt-9 grid gap-4 md:grid-cols-3">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <a
              key={card.href}
              href={card.href}
              className={`group flex flex-col rounded-xl border p-5 transition-colors ${
                card.accent
                  ? 'border-fd-primary/30 bg-fd-primary/5 hover:border-fd-primary/60'
                  : 'border-fd-border bg-fd-card hover:border-fd-primary/40'
              }`}
            >
              <span className="flex items-center justify-between gap-3">
                <span className="inline-flex size-9 items-center justify-center rounded-lg bg-fd-primary/10 text-fd-primary">
                  <Icon className="size-4.5" aria-hidden />
                </span>
                <span className="text-xs font-medium uppercase tracking-wide text-fd-muted-foreground">
                  {card.note}
                </span>
              </span>
              <span className="mt-4 flex items-center gap-1.5 text-lg font-semibold">
                {card.title}
                <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
              </span>
              <span className="mt-1.5 text-sm leading-6 text-fd-muted-foreground">{card.body}</span>
            </a>
          );
        })}
      </div>

      <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-fd-border pt-6 text-sm">
        <span className="inline-flex items-center gap-1.5 font-medium text-fd-muted-foreground">
          <Terminal className="size-4" aria-hidden />
          {text.shortcuts}
        </span>
        {[
          { label: text.install, slug: 'installation' },
          { label: text.cli, slug: 'cli-reference' },
          { label: text.troubleshoot, slug: 'troubleshooting' },
        ].map((item) => (
          <a
            key={item.slug}
            href={href(lang, item.slug)}
            className="text-fd-foreground underline-offset-4 hover:text-fd-primary hover:underline"
          >
            {item.label}
          </a>
        ))}
      </div>
    </main>
  );
}
