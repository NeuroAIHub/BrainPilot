// Hand-curated bibliographic facts. No images, participant data or map values are bundled.
// The links are records to consult, not a grant of permission to use the linked data.
export interface MapRecord {
  readonly id: string
  /** Curated keys, never inferred from a title or a shared citation. Empty if unknown. */
  readonly taskKey: string
  readonly contrastKey: string
  readonly aliases: string
  readonly kind: 'image' | 'term' | 'reference'
  readonly provider: string
  readonly title: string
  readonly titleZh: string
  readonly contrast: string
  readonly contrastZh: string
  readonly statistic: 'T' | 'Z' | 'pseudo-Z' | 'ALE' | 'unknown' | 'conflict' | 'other'
  readonly metric: string
  readonly metricZh: string
  readonly sample: string
  readonly sampleZh: string
  readonly url: string
  readonly collectionUrl: string
  readonly termsUrl: string
  readonly doi: string
  readonly doiRole: 'study' | 'overview' | 'collection' | 'none'
  readonly authors: string
  readonly year: string
  readonly limit: string
  readonly limitZh: string
  readonly available: false
}

type Pair = readonly [en: string, zh: string]
type Source = readonly [authors: string, year: string, doi: string, role?: MapRecord['doiRole']]
const hcpTerms = 'https://www.humanconnectome.org/study/hcp-young-adult/data-use-terms'
const hcp: Source = ['Van Essen DC et al.', '2013', '10.1016/j.neuroimage.2013.05.041', 'overview']
const hcpSample: Pair = ['HCP collection 457 · image sample size unverified', 'HCP 集合 457 · 本图人数待核']
const hcpLimit: Pair = ['Register and accept the HCP data use terms before use. The DOI describes the project.', '使用数据前需注册并接受 HCP 条款。DOI 指向项目概述。']
const rivalry: Source = ['Roy AV et al.', '2017', '10.1016/j.neuroimage.2017.02.041']
const visual: Source = ['Wu Y et al.', '2024', '10.1038/s41467-024-50102-9']
const circuit: Source = ['Siddiqi SH et al.', '2021', '10.1038/s41562-021-01161-1']
const pinel: Source = ['Pinel P et al.', '2012', '10.1523/JNEUROSCI.5996-10.2012', 'collection']

type Design = readonly [task: string, contrast: string, aliases?: string]
function image(id: string, [taskKey, contrastKey, aliases = '']: Design, title: Pair, contrast: Pair, statistic: MapRecord['statistic'],
               source: Source, limit: Pair, collection = '', sample: Pair = ['', '']): MapRecord {
  const labels: Record<MapRecord['statistic'], Pair> = {
    T: ['T statistic', 'T 统计量'], Z: ['Z statistic', 'Z 统计量'], ALE: ['ALE', 'ALE'],
    'pseudo-Z': ['Pseudo-Z', '伪 Z'], unknown: ['Unspecified', '类型待核'],
    conflict: ['Conflicting labels', '来源标注冲突'], other: ['Other', '其他'],
  }
  const [metric, metricZh] = labels[statistic]
  const [authors, year, doi, role] = source
  return {
    id, taskKey, contrastKey, aliases, kind: 'image', provider: 'NeuroVault', title: title[0], titleZh: title[1],
    contrast: contrast[0], contrastZh: contrast[1], statistic, metric, metricZh,
    authors, year, doi, doiRole: doi ? (role ?? 'study') : 'none',
    sample: sample[0], sampleZh: sample[1], limit: limit[0], limitZh: limit[1],
    url: 'https://neurovault.org/images/' + id + '/',
    collectionUrl: collection ? 'https://neurovault.org/collections/' + collection + '/' : '',
    termsUrl: collection === '457' ? hcpTerms : '', available: false,
  }
}

function localizer(id: string, condition: Pair): MapRecord {
  return image(id, ['localizer', ''], ['Functional localizer', '功能定位任务'], condition, 'T', pinel,
    ['The baseline and subtraction order are unclear. The DOI is for the collection.', '参照条件和相减顺序待核。DOI 对应集合关联论文。'],
    '94', ['Collection 94 (n=94)', '集合 94（94 人）'])
}

const wmDesign: Design = ['working-memory', '2-back > 0-back', 'WM n-back nback 2back 0back 2bk 0bk fMRI']
const wm: Pair = ['2-back minus 0-back', '2-back 减 0-back']
const images: MapRecord[] = [
  image('50291', wmDesign, ['Working memory load · Egli', '工作记忆负荷 · Egli'], wm, 'T',
    ['Egli T et al.', '2018', '10.1523/ENEURO.0222-17.2018'],
    ['One-sample t test on contrast estimates. This does not measure an individual’s memory ability.', '对任务对比估计做单样本 t 检验，不能用来给个人记忆能力评分。'],
    '2621', ['1,369 healthy young adults', '1,369 名健康年轻成人']),
  image('3190', wmDesign, ['Working memory load · HCP', '工作记忆负荷 · HCP'], wm, 'Z', hcp,
    ['The image label is zstat1. ' + hcpLimit[0], '原图标为 zstat1。' + hcpLimit[1]], '457', hcpSample),
  image('3142', ['language', 'story > math', 'LANG fMRI'], ['Language task · HCP', '语言任务 · HCP'], ['Story minus arithmetic', '听故事减心算'], 'Z', hcp, hcpLimit, '457', hcpSample),
  image('790833', ['speech', '', 'fMRI'], ['Speech perception', '俄语语音感知'], ['Forward vs reversed Russian speech', '正放与倒放俄语语音'], 'T',
    ['Yana Panikratova et al.', '', ''],
    ['Check contrast weights in the analysis. The collection lists no DOI.', '需回查模型对比权重。集合未列 DOI。'],
    '13137', ['53 native Russian speakers', '53 名俄语母语者']),
  image('42332', ['rivalry', 'transitions: rivalry > replay', 'BOLD fMRI'], ['Binocular rivalry · button press', '双眼竞争 · 知觉转换按键'],
    ['Rivalry minus smooth replay at reported transitions', '报告知觉转换时，双眼竞争减平滑回放'], 'T', rivalry,
    ['The press defines a BOLD event, not an EEG amplitude.', '按键定位事件时刻，图示 BOLD 统计量，未测量脑电振幅。'], '2180', ['n=20', '20 人']),
  image('42333', ['rivalry', 'SSVEP peaks: rivalry > replay', 'EEG BOLD fMRI'], ['Binocular rivalry · SSVEP', '双眼竞争 · 稳态视觉诱发电位'],
    ['Rivalry minus smooth replay at SSVEP peaks', '脑电稳态视觉诱发电位峰值时，双眼竞争减平滑回放'], 'T', rivalry,
    ['EEG peaks define events in a BOLD analysis. Values are not voltages.', '用 EEG 峰值为 BOLD 分析定位事件，图值没有电压单位。'], '2180', ['n=20', '20 人']),
  image('869461', ['visual-recognition', 'criterion'], ['Visual recognition · criterion', '视觉识别 · 判定标准'],
    ['Prestimulus activity vs decision criterion', '刺激前活动与判定标准的联系'], 'Z', visual,
    ['Positive values indicate a more conservative criterion with higher activity.', '正号对应活动升高时判定更保守，须与敏感性区分。'], '17373', ['n=25', '25 人']),
  image('869463', ['visual-recognition', 'sensitivity'], ['Visual recognition · sensitivity', '视觉识别 · 敏感性'],
    ['Prestimulus activity vs sensitivity', '刺激前活动与敏感性的联系'], 'Z', visual,
    ['The fitted outcome is sensitivity, not decision criterion.', '模型解释的是敏感性，不能换作判定标准。'], '17373', ['n=25', '25 人']),
  image('65133', ['math', 'ALE: problem solving', '荟萃分析 meta-analysis'], ['Mathematical problem solving', '数学问题求解'],
    ['Coordinate convergence in a meta-analysis', '荟萃分析中的坐标汇聚'], 'ALE',
    ['Bartley JE et al.', '2018', '10.1016/j.neubiorev.2018.06.009'],
    ['Unthresholded, nonnegative ALE measures convergence. It is neither activation strength nor significance.', '未设阈值的 ALE 非负，反映空间汇聚。不能解读为激活强度或显著性。'], '3957'),
  image('45463', ['conditioning', 'CS+ vs CS-', '荟萃分析 meta-analysis'], ['Fear conditioning', '恐惧条件化'], ['CS+ vs CS− across studies', '跨研究比较 CS+ 与 CS−'], 'pseudo-Z',
    ['Fullana MA et al.', '2016', '10.1038/mp.2015.88'],
    ['Unthresholded meta-analysis. Check inference and correction before claiming significance.', '未设阈值的荟萃图，需另查推断与校正方法才能判断显著性。']),
  image('23670', ['reward', 'controls > addiction', '荟萃分析 meta-analysis'], ['Reward anticipation', '奖赏预期'], ['Controls greater than addiction group', '对照组高于成瘾组'], 'Z',
    ['Luijten M et al.', '2017', '10.1001/jamapsychiatry.2016.3084'],
    ['Check the direction of this meta-analytic group contrast. It cannot diagnose an individual.', '荟萃分析的组间方向影响解释，不能用于个人诊断。']),
  image('459291', ['encoding', 'lTLE > controls', 'fMRI'], ['Memory encoding', '记忆编码'], ['Left temporal lobe epilepsy greater than controls', '左颞叶癫痫组高于对照组'], 'T',
    ['Doll A et al.', '2021', '10.1016/j.nicl.2021.102723'],
    ['The contrast describes groups, not a test score.', '这里比较两组，不能当作个人记忆测验分数。']),
  image('787859', ['', '', 'TMS DBS'], ['Depression circuit', '抑郁相关回路'], ['Convergence across lesion, TMS and DBS maps', '病灶、经颅磁刺激与脑深部刺激图的共同回路'], 'T', circuit,
    ['The TMS signs were reversed in the study. Verify orientation before interpreting symptoms.', '研究对 TMS 图反转了符号，解读症状变化前请先核方向。']),
  image('787866', ['', '', 'MS'], ['Depression and multiple sclerosis', '抑郁与多发性硬化'], ['Lesions and depression circuit', '病灶与抑郁相关回路'], 'conflict',
    ['Siddiqi SH et al.', '2023', '10.1038/s44220-022-00002-y'],
    ['NeuroVault labels T, Brain Atlas reports partial correlation. Resolve this discrepancy before using either label.', 'NeuroVault 标 T，Brain Atlas 标偏相关。核清前不采用任一标签。']),
  image('840244', ['', '', 'MS'], ['Verbal memory circuit', '言语记忆回路'], ['Multiple sclerosis lesions and verbal memory', '多发性硬化病灶与言语记忆'], 'T',
    ['Kletenik I et al.', '2023', '10.1007/s00415-023-11907-8'],
    ['The memory scale was reversed. Higher scores indicate poorer performance.', '记忆量表采用反向计分，分数越高表现越差。']),
  image('1082165', ['', ''], ['Trait anxiety', '特质焦虑'], ['Convergent network', '共同网络'], 'unknown',
    ['Siddiqi SH et al.', '2026', '10.1176/appi.ajp.20250198'],
    ['Verify the metric before inferring any magnitude.', '统计量定义待核，无法推断焦虑程度。']),
  image('1082166', ['', ''], ['Parkinsonism', '帕金森综合征'], ['Lesion network mapping', '病灶网络定位'], 'unknown', circuit,
    ['The metric is unclear. Check subcortical coverage.', '需核统计量定义和皮层下覆盖范围。']),
  image('787858', ['', '', 'TMS'], ['Depression symptom dimensions', '抑郁症状维度'], ['Dysphoric vs anxiosomatic symptoms', '心境恶劣与焦虑躯体症状'], 'unknown',
    ['Siddiqi SH et al.', '2020', '10.1176/appi.ajp.2019.19090915'],
    ['The sign separates symptom dimensions. Do not use it to select a personal TMS target.', '正负区分症状维度，不能据此选择个人 TMS 靶点。']),
  localizer('395', ['Checkerboard', '棋盘格']),
  localizer('401', ['Visual cue for a left button press', '视觉提示左侧按键']),
  localizer('407', ['Visual cue for a right button press', '视觉提示右侧按键']),
  localizer('412', ['Listening to sentences', '听句子']),
  localizer('419', ['Reading sentences', '读句子']),
  localizer('415', ['Auditory cue for calculation', '听觉提示计算']),
  localizer('418', ['Visual cue for calculation', '视觉提示计算']),
]

function reference(id: string, provider: string, title: Pair, subject: Pair, url: string,
                   limit: Pair, termsUrl = '', kind: 'reference' | 'term' = 'reference'): MapRecord {
  return {
    id, taskKey: '', contrastKey: '', aliases: '', kind, provider, title: title[0], titleZh: title[1], contrast: subject[0], contrastZh: subject[1],
    statistic: 'other', metric: kind === 'term' ? 'Literature summary' : 'Reference',
    metricZh: kind === 'term' ? '文献汇总' : '参考资源', url, collectionUrl: '', termsUrl,
    sample: '', sampleZh: '', doi: '', doiRole: 'none', authors: '', year: '', limit: limit[0],
    limitZh: limit[1], available: false,
  }
}

const topics: Pair[] = [
  ['memory', '记忆'], ['faces', '面孔'], ['inhibition', '抑制'], ['major depression', '重度抑郁'],
  ['anxiety', '焦虑'], ['ptsd', '创伤后应激障碍'], ['obsessive compulsive', '强迫'],
  ['addiction', '成瘾'], ['parkinson', '帕金森'], ['alzheimer', '阿尔茨海默病'],
  ['autism', '孤独症'], ['adhd', '注意缺陷多动障碍'], ['bipolar', '双相'],
  ['epilepsy', '癫痫'], ['chronic pain', '慢性疼痛'], ['pain', '疼痛'],
]
const terms = topics.map(([term, zh]) => reference('ns-' + term.replaceAll(' ', '-'), 'Neurosynth',
  [term, zh], ['Automated synthesis of coordinates by term', '按文献用词自动汇总坐标'],
  'https://neurosynth.org/analyses/terms/' + encodeURIComponent(term) + '/',
  ['Check association versus consistency. No single experimental contrast is implied.', '请区分关联分析和一致性分析。词项不能代替单项实验对比。'], '', 'term'))

const meta = 'https://github.com/netneurolab/neuromaps/blob/efdd070622ac911603d4bf9dc441e88c590402fb/neuromaps/datasets/data/meta.json#L'
const references = [
  reference('ref-schaefer', 'CBIG', ['Schaefer atlas', 'Schaefer 皮层分区'], ['100 parcels in 7 networks', '100 个分区，7 个网络'],
    'https://github.com/ThomasYeoLab/CBIG/tree/master/stable_projects/brain_parcellation/Schaefer2018_LocalGlobal/Parcellations/FreeSurfer5.3/fsaverage5/label',
    ['Parcel labels do not measure activity.', '区号是分类标签，不能用作活动强度。']),
  reference('ref-lana', 'LanA', ['Language network', '语言网络'], ['Overlap across participants', '跨参与者重叠程度'],
    'https://doi.org/10.6084/m9.figshare.20425209', ['Verify attribution and individual variability.', '使用时需注明来源，并考虑个体差异。']),
  reference('ref-difumo', 'DiFuMo', ['Functional modes', '功能成分'], ['64 spatial modes', '64 个空间成分'],
    'https://osf.io/pqu9r/', ['Modes overlap and do not define exclusive regions.', '成分可重叠，不能视为互斥分区。']),
  reference('ref-genepc1', 'neuromaps', ['Gene expression', '基因表达'], ['First principal component', '第一主成分'], meta + '3-L32',
    ['Check Allen terms. The component summarizes multiple genes.', '先查 Allen 原始数据条款。主成分概括多个基因。']),
  reference('ref-fcgradient01', 'neuromaps', ['Functional connectivity', '功能连接'], ['Principal resting gradient', '静息态主梯度'],
    meta + '1440-L1466', ['Check the HCP terms and surface alignment.', '先核 HCP 条款和表面对齐方式。'], hcpTerms),
  reference('ref-megalpha', 'neuromaps', ['MEG alpha power', '脑磁图 α 频带功率'], ['8–12 Hz', '8–12 Hz'],
    meta + '813-L843', ['Check HCP terms and the original sampling grid.', '先核 HCP 条款与原始采样网格。'], hcpTerms),
  reference('ref-megbeta', 'neuromaps', ['MEG beta power', '脑磁图 β 频带功率'], ['15–29 Hz', '15–29 Hz'],
    meta + '844-L874', ['Check HCP terms. The alpha and beta records share a study.', '先核 HCP 条款。这与 α 频带条目出自同一研究。'], hcpTerms),
  reference('ref-cimbi36', 'neuromaps', ['PET · 5-HT2A', 'PET · 5-HT2A'], ['Receptor density', '受体密度'],
    meta + '187-L249', ['Do not substitute binding potential for density. Check source terms.', '结合潜能不能替代密度。请查原始授权。']),
  reference('ref-dasb', 'neuromaps', ['PET · 5-HTT', 'PET · 5-HTT'], ['Transporter density', '转运体密度'],
    meta + '313-L375', ['Check which PET parameter was estimated and the original terms.', '请核实 PET 参数定义及原许可。']),
  reference('ref-layer3thickness', 'neuromaps', ['BigBrain', 'BigBrain'], ['Layer III thickness', '皮层第三层厚度'],
    meta + '2588-L2614', ['A single specimen cannot establish a population average.', '一个标本不能代表人群均值。']),
]

export const records: readonly MapRecord[] = Object.freeze([...images, ...terms, ...references].map(row => Object.freeze(row)))
