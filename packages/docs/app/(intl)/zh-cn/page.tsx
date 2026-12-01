import type { Metadata } from 'next';
import { DocsHome } from '@/components/docs-home';

export const metadata: Metadata = {
  title: { absolute: 'BrainPilot 文档' },
  description:
    'BrainPilot 文档：安装、配置模型、运行第一个分析并审计结果。从 10 分钟快速开始。',
};

export default function HomePage() {
  return <DocsHome lang="zh-cn" />;
}
