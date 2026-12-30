// The 0.4.1 release has two pairs of duplicate names. Use full category IDs.
const labels = new Map<string, string>([
  ['01_Meta-Skills/contribute-skill', '编写与贡献技能'],
  ['01_Meta-Skills/contribute-skills-via-pr', '通过拉取请求贡献技能'],
  ['01_Meta-Skills/paper-to-skill', '从论文提取研究技能'],
  ['01_Meta-Skills/repo-to-skill', '从代码仓库提取技能'],
  ['01_Meta-Skills/share-case', '分享研究案例'],
  ['01_Meta-Skills/share-usage', '分享使用情况'],
  ['01_Meta-Skills/verify-skill', '核验科研技能'],
  ['01_Meta-Skills/workflow-skill-creator', '编排研究流程'],
  ['02_Cross-Domain_Foundation/cogsci-power-analysis', '认知科学统计功效与样本量'],
  ['02_Cross-Domain_Foundation/cogsci-statistics', '认知科学统计分析'],
  ['02_Cross-Domain_Foundation/cogsci-visualization', '认知科学可视化'],
  ['02_Cross-Domain_Foundation/research-literacy', '研究证据与方法素养'],
  ['03_Cognitive_Psychology/alternative-uses-task-designer', '替代用途任务'],
  ['03_Cognitive_Psychology/cognitive-paradigm-design', '认知实验范式设计'],
  ['03_Cognitive_Psychology/creativity-self-efficacy-mediation', '创造力与自我效能的中介分析'],
  ['03_Cognitive_Psychology/divergent-thinking-scoring', '发散思维评分'],
  ['03_Cognitive_Psychology/drift-diffusion-model', '漂移扩散模型'],
  ['03_Cognitive_Psychology/evidence-accumulation-selector', '证据累积模型选择'],
  ['03_Cognitive_Psychology/signal-detection-analysis', '信号检测分析'],
  ['03_Cognitive_Psychology/visual-search-array-generator', '视觉搜索任务与刺激阵列'],
  ['04_Psycholinguistics/reading-time-analysis', '阅读时间分析'],
  ['04_Psycholinguistics/self-paced-reading-designer', '自定步速阅读实验'],
  ['04_Psycholinguistics/sentence-stimulus-norming', '句子刺激评定'],
  ['05_EEG_ERP/eeg-paradigm-designer', '脑电实验范式设计'],
  ['05_EEG_ERP/eeg-preprocessing-pipeline-guide', '脑电预处理'],
  ['05_EEG_ERP/erp-analysis', '事件相关电位分析'],
  ['05_EEG_ERP/mne-python-guide', 'MNE Python 脑电分析'],
  ['06_fMRI_Neuroimaging/brain-connectivity-modeler', '脑连接建模'],
  ['06_fMRI_Neuroimaging/fmri-glm-analysis-guide', '功能磁共振 GLM 分析'],
  ['06_fMRI_Neuroimaging/fmri-preprocessing-pipeline-guide', '功能磁共振预处理与质控'],
  ['06_fMRI_Neuroimaging/fmri-task-design-guide', '功能磁共振任务设计'],
  ['06_fMRI_Neuroimaging/fmriprep', 'fMRIPrep 预处理'],
  ['06_fMRI_Neuroimaging/netneurotools-guide', 'netneurotools 网络分析'],
  ['06_fMRI_Neuroimaging/neural-decoding-analysis', '神经解码'],
  ['06_fMRI_Neuroimaging/pycortex-guide', 'Pycortex 可视化'],
  ['07_Computational_Modeling/act-r-model-builder', 'ACT-R 认知模型'],
  ['07_Computational_Modeling/bayesian-cognitive-model-builder', '贝叶斯认知建模'],
  ['07_Computational_Modeling/parameter-recovery-checker', '模型参数恢复检验'],
  ['08_Computational_Neuroscience/brain-connectivity-modeler', '脑连接建模'],
  ['08_Computational_Neuroscience/neural-decoding-analysis', '神经解码'],
  ['08_Computational_Neuroscience/neural-population-analysis-guide', '神经群体分析'],
  ['08_Computational_Neuroscience/spiking-network-model-builder', '脉冲网络建模'],
  ['09_Cellular_Molecular_Neuroscience/alphafold-database-fetch-and-analyze', 'AlphaFold 结构资料'],
  ['09_Cellular_Molecular_Neuroscience/calcium-imaging-analysis-guide', '钙成像分析'],
  ['09_Cellular_Molecular_Neuroscience/gtex-database', 'GTEx 基因表达数据库'],
  ['09_Cellular_Molecular_Neuroscience/human-protein-atlas-database', '人类蛋白质图谱'],
  ['09_Cellular_Molecular_Neuroscience/optogenetics-protocol-designer', '光遗传学研究设计'],
  ['09_Cellular_Molecular_Neuroscience/pdb-database', '蛋白质结构数据库'],
  ['09_Cellular_Molecular_Neuroscience/pymol', 'PyMOL 分子可视化'],
  ['10_Clinical_Neuropsychology/lesion-symptom-mapping-guide', '病灶与症状定位分析'],
  ['10_Clinical_Neuropsychology/neuropsych-battery-selector', '神经心理测验组合'],
  ['11_Developmental_Cognition/infant-looking-time-designer', '婴儿注视时间实验'],
  ['12_Social_Cognition/tom-task-selector', '心理理论任务选择'],
  ['13_Visualization/brain-atlas-guide', '公开脑图使用指南'],
  ['13_Visualization/cognitive-map-evidence', '认知任务脑图核对'],
  ['13_Visualization/nature-figure', '期刊科研配图'],
  ['14_Writing/markdown-report-writing', 'Markdown 研究报告'],
  ['15_Others/neuroimaging-power-guide', '神经影像统计功效'],
  ['15_Others/neuroimaging-sample-size-calculator', '神经影像样本量估计'],
  ['16_Animal_Behavior/deeplabcut', 'DeepLabCut 动物行为追踪'],
  ['17_Literature_Databases/literature-search-arxiv', 'arXiv 文献查询'],
  ['17_Literature_Databases/literature-search-biorxiv', 'bioRxiv 文献查询'],
  ['17_Literature_Databases/literature-search-europepmc', 'Europe PMC 文献查询'],
  ['17_Literature_Databases/literature-search-openalex', 'OpenAlex 文献查询'],
  ['17_Literature_Databases/pubmed-database', 'PubMed 文献查询'],
  ['18_Genetics_Genomics/alphagenome-single-variant-analysis', 'AlphaGenome 单变异分析'],
  ['18_Genetics_Genomics/clinvar-database', 'ClinVar 数据库'],
  ['18_Genetics_Genomics/dbsnp-database', 'dbSNP 变异数据库'],
  ['18_Genetics_Genomics/gnomad-database', 'gnomAD 人群变异数据库'],
  ['19_Pharmacology/chembl-database', 'ChEMBL 数据库'],
  ['19_Pharmacology/clinical-trials-database', '临床试验数据库'],
  ['19_Pharmacology/openfda-database', 'openFDA 数据库'],
  ['19_Pharmacology/opentargets-database', 'Open Targets 数据库'],
  ['19_Pharmacology/pubchem-database', 'PubChem 数据库'],
  ['20_Infrastructure/uv', 'uv 开发环境'],
  ['21_Electrophysiology/spikeinterface-skill', 'SpikeInterface 电生理分析'],
])

const acronyms: Record<string, string> = {
  eeg: 'EEG', erp: 'ERP', fmri: 'fMRI', glm: 'GLM', mne: 'MNE', python: 'Python',
  fmriprep: 'fMRIPrep', markdown: 'Markdown', pubmed: 'PubMed', gtex: 'GTEx',
  pdb: 'PDB', tom: 'ToM', pr: 'PR', pubchem: 'PubChem', pymol: 'PyMOL', uv: 'uv',
}

export function methodLabel(id: string, zh = true): string {
  const title = labels.get(id)
  if (!title) return ''
  if (zh) return title
  return id.split('/')[1]!.split('-').map((s, i) =>
    acronyms[s] ?? (i === 0 ? s.charAt(0).toUpperCase() + s.slice(1) : s)).join(' ')
}

export function methodSource(id: string): string {
  return labels.has(id)
    ? 'https://github.com/NeuroAIHub/BrainPilot/blob/b31e52ba795ed67baa3750927466080d14199c68/packages/skills/skills/' + id + '/SKILL.md'
    : ''
}
