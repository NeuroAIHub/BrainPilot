// Public reference excerpts only. Checked against the six bilingual study guides.
export const atlasGuides = [
  {
    "id": "split-by-person",
    "study": "decoding",
    "action": [
      "先确定要预测谁。若问题是新被试能否用，按人分组，测试者的所有片段都留在训练集之外。示例固定同一批测试试次，再比较是否纳入本人的训练读数。",
      "Define the target population first. For unseen participants, keep every training segment from the test person out. The example fixes the test trials and varies whether the training set includes the same person."
    ],
    "limits": [
      "同人和换人回答不同问题。示例的四人和近邻分类器是演示设定，不能代表真实准确率。",
      "The two splits address different populations. Four people and a nearest-neighbor rule are illustrative choices, not evidence of real performance."
    ],
    "url": "https://pubmed.ncbi.nlm.nih.gov/38765672/",
    "label": "Brookshire et al. · Data leakage in deep learning studies of translational EEG",
    "level": "abstract",
    "support": [
      "摘要讨论按脑电片段切分时，同一人同时进入训练与测试集造成的信息泄漏。",
      "The abstract addresses leakage when EEG segments from one person appear in both training and test sets."
    ]
  },
  {
    "id": "grooming-bouts",
    "study": "behavior",
    "action": [
      "先固定阈值与最短时长。比较低分即断和只补两侧都合格的一帧缺口，再逐帧对照事件起止。",
      "Fix the threshold and minimum duration first. Compare splitting at any low score with filling one gap bracketed by qualifying frames. Inspect bout boundaries frame by frame."
    ],
    "limits": [
      "阈值 0.70、两帧和一帧缺口都是演示设定。没有人工标注不能判定哪种更准确。",
      "The 0.70 threshold, two-frame minimum and one-frame gap are local examples. Accuracy needs labeled observations."
    ],
    "url": "https://pubmed.ncbi.nlm.nih.gov/30307863/",
    "label": "Jiang et al. · Context-Aware Mouse Behavior Recognition Using Hidden Markov Models",
    "level": "citation",
    "support": [
      "提供小鼠行为时序识别的文献线索，不为具体补帧阈值背书。",
      "A bibliographic lead on temporal recognition of mouse behavior. It does not establish the gap threshold used here."
    ]
  },
  {
    "id": "choice-history",
    "study": "cognition",
    "action": [
      "在相同试次上比较重复上一选择和赢留输换。每次只取上一轮实际选择与奖励，首轮不计分。",
      "Compare repetition with win–stay, lose–shift on the same trials. Only the previous observed choice and reward are available. Skip the first trial."
    ],
    "limits": [
      "合成序列和重复策略是演示对照，预测更准并不能唯一确定心理机制。",
      "The sequence and repetition control are local examples. Better prediction does not identify a unique cognitive mechanism."
    ],
    "url": "https://pubmed.ncbi.nlm.nih.gov/23065763/",
    "label": "Worthy et al. · Heterogeneity of strategy use in the Iowa gambling task: A comparison of win-stay/lose-shift and reinforcement learning models",
    "level": "abstract",
    "support": [
      "摘要涉及依据上一次选择反馈的赢留输换规则。",
      "The abstract describes win–stay, lose–shift using feedback on the preceding choice."
    ]
  },
  {
    "id": "rank-rdm",
    "study": "alignment",
    "action": [
      "按刺激名称对齐两种表征，用同一顺序取不含对角线的上三角距离。示例用欧氏距离和平均并列秩的 Spearman 相关。",
      "Align stimuli by identity. Compare the same upper-triangle entries, excluding the diagonal. The example uses Euclidean distances and Spearman correlation with midranks."
    ],
    "limits": [
      "共享刺激的距离不是独立重复。相关不能证明某层对应特定脑区。",
      "Pairs share stimuli. Correlation alone cannot identify a model layer with a brain area."
    ],
    "url": "https://pubmed.ncbi.nlm.nih.gov/19104670/",
    "label": "Kriegeskorte et al. · Representational similarity analysis – connecting the branches of systems neuroscience",
    "level": "abstract",
    "support": [
      "摘要支持以表征间的差异结构比较模型与脑信号。具体刺激和距离是本地示例。",
      "The abstract supports comparing models and brain representations through their dissimilarity structures. The stimuli and distance measure are local choices."
    ]
  },
  {
    "id": "local-update",
    "study": "learning",
    "action": [
      "用更新前的同一组权重计算输出。赫布更新取输入与输出的乘积，Oja 更新再减去与输出平方和原权重成正比的项。之后才重新计算选择分布。",
      "Compute the output from the original weights. Hebbian learning uses input times output. Oja’s rule subtracts a term proportional to squared output times the old weight. Then recompute choice probabilities."
    ],
    "limits": [
      "学习率、竞争项与概率映射是本机演示。单步偏好不表示更准确，也不能说明长期收敛。",
      "The learning rate, alternative score and probability mapping are demonstration settings. A single update cannot show better accuracy or convergence."
    ],
    "url": "https://pubmed.ncbi.nlm.nih.gov/7153672/",
    "label": "Oja · Simplified neuron model as a principal component analyzer",
    "level": "citation",
    "support": [
      "Oja 方法的书目入口。未以该题录验证演示中的概率模型。",
      "Bibliographic entry for Oja’s rule. The record does not validate the example’s choice model."
    ]
  },
  {
    "id": "edge-removal",
    "study": "connectome",
    "action": [
      "从同一张图分别移除一条边。对不同节点间的最短距离取倒数，再对所有节点对求平均。保留不可达的节点对，贡献按零计。",
      "Remove one edge at a time from the same graph. Average reciprocal shortest paths over all distinct pairs. Keep disconnected pairs in the denominator and give them zero contribution."
    ],
    "limits": [
      "两个三角形是本地无权示例。网络效率的变化不能直接推断真实功能损失。",
      "The two triangles form a local unweighted example. A change in network efficiency is not evidence of functional loss."
    ],
    "url": "https://pubmed.ncbi.nlm.nih.gov/11690461/",
    "label": "Latora & Marchiori · Efficient behavior of small-world networks",
    "level": "citation",
    "support": [
      "网络效率的书目入口。未从该条目推断断开哪条连接会有什么生理效应。",
      "Bibliographic lead for network efficiency. It provides no physiological interpretation for an edge in the example."
    ]
  }
] as const;
