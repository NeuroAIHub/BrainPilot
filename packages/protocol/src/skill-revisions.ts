/**
 * Public metadata of the reviewed built-ins only. Full hashes cover the ordered
 * [relative POSIX filename, SHA-256 of bytes] pairs, serialized as compact JSON.
 * No local paths, file bodies, or Node imports belong in the wire package.
 */
export interface BundledSkillRevision {
  readonly version: string;
  readonly files: readonly string[];
  readonly beforeHash: string;
  readonly currentHash: string;
  readonly beforeDefinitionHash: string;
  readonly definitionHash: string;
  readonly description: string;
  readonly descriptionZh?: string;
  readonly aliases?: readonly string[];
}

const revisions = new Map<string, BundledSkillRevision>([
  ["05_EEG_ERP/eeg-preprocessing-pipeline-guide", {
    "version": "1.0.0",
    "files": [
      "SKILL.md",
      "references/parameter-lookup-tables.md"
    ],
    "beforeHash": "89227e91b7853707618660cb6a75b0ca36a1ffa8b2aa282eee0a3fc503a03b73",
    "currentHash": "99da68d7d4d394e31e161109dfd157de021d8fa8016347a961bc974d0b4d221d",
    "beforeDefinitionHash": "4bbf6a12d31eecdd835df5baf32c50f1f71805f29d8a476dff536c5112bf9907",
    "definitionHash": "8adc42ec4578428beba53b87c055f06759c20ba111ea8cb83252f967d3c65a9e",
    "description": "Guides EEG preprocessing: filtering, artifact rejection (ICA/ASR), re-referencing, interpolation",
    "descriptionZh": "检查坏道、滤波和参考方式，选择适合这份记录的脑电预处理步骤。",
    "aliases": [
      "脑电预处理",
      "脑电",
      "EEG preprocessing"
    ]
  }],
  ["05_EEG_ERP/erp-analysis", {
    "version": "1.0.0",
    "files": [
      "SKILL.md",
      "references/erp-components.md",
      "references/preprocessing-pipeline.md",
      "references/statistical-approaches.md"
    ],
    "beforeHash": "053a24c6cfc6a30ca31df739572d6512306eee8723742d50a9bfe15384e3cb5e",
    "currentHash": "ae13552138fec80dc488fd6a8654079ae6f62e7aacc670706561a06f0916d40e",
    "beforeDefinitionHash": "2a03394e9c6f57e393c8d7efe21f57815cb8cd59effac7af9b38956035792f24",
    "definitionHash": "adeafc320cf1f7ff97a34d103eec22b4b23bf8ef8f5e61e8469db92634beb9dd",
    "description": "Domain-validated pipeline and parameter guidance for event-related potential analysis, from preprocessing through statistical testing",
    "descriptionZh": "比较刺激前后或按键前后的脑电，区分单次波形与多次平均的事件相关电位。",
    "aliases": [
      "事件相关电位",
      "事件前后",
      "刺激前后",
      "按键前后",
      "ERP",
      "event-related potential"
    ]
  }],
  ["05_EEG_ERP/mne-python-guide", {
    "version": "2.0.0",
    "files": [
      "SKILL.md",
      "references/decoding.md",
      "references/io_formats.md",
      "references/preprocessing.md",
      "references/simulation.md",
      "references/source_localization.md",
      "references/statistics.md",
      "references/time_frequency.md",
      "references/visualization.md"
    ],
    "beforeHash": "5333638831c0632d5f69183c0979f7074c20d6ff348975ed26117b75416db395",
    "currentHash": "8b32e22e6103a87b4e2d77a0017d16943b4d4d3d0d8fd7b63ed3de1e19f0865a",
    "beforeDefinitionHash": "5975ecbfb440671140be0f01b25fc6c9294bfeaa457ae2cbfd37d0e2847756d8",
    "definitionHash": "8497dd935dd2cb2cb9eaa4e64d7f43c0dadadde74e0bb639e0410e53c4793dc6",
    "description": "Domain-validated pipeline guidance for EEG/MEG data analysis using MNE-Python: data loading, preprocessing (filtering, ICA, re-referencing), epoching, ERP/ERF computation, time-frequency decomposition, source localization, decoding/MVPA, statistical testing, simulation, and visualization. Use this skill whenever the user works with EEG/MEG/sEEG/ECoG/NIRS/eye-tracking data in Python, mentions MNE, or needs neurophysiological analysis guidance.",
    "descriptionZh": "用 MNE 读取脑电图或脑磁图，标出事件，分段回看波形。",
    "aliases": [
      "脑电图",
      "脑磁图",
      "MNE-Python"
    ]
  }],
  ["06_fMRI_Neuroimaging/brain-connectivity-modeler", {
    "version": "1.0.0",
    "files": [
      "SKILL.md",
      "references/method-implementation-guide.md"
    ],
    "beforeHash": "9dcf4e5855a35b1d60acf7f9623026cf66300f991323c0f6edbb96b407894b42",
    "currentHash": "4d3a6f71676a0b4766d53625746c810ec12dd2f67597df0be1f3ff2462b2c4dd",
    "beforeDefinitionHash": "d5339719b41fab09452339de1a0b63b55a37cb03c31b2a67213e5a3aac7e0804",
    "definitionHash": "f2b4d909cb1bcae5e3a12af5e4e7cccd307ee759689e39ab4009160168caba82",
    "description": "Advises on functional/effective connectivity methods: PPI, DCM, Granger causality, graph theory",
    "descriptionZh": "按脑区名称对齐连接矩阵，比较同一对脑区的数值和变化幅度。",
    "aliases": [
      "连接矩阵",
      "脑连接",
      "功能连接",
      "connectivity matrix",
      "functional connectivity"
    ]
  }],
  ["06_fMRI_Neuroimaging/fmri-glm-analysis-guide", {
    "version": "1.0.0",
    "files": [
      "SKILL.md",
      "references/design-matrix-guide.md",
      "references/statistical-inference.md"
    ],
    "beforeHash": "9acd395fe5286ecc254bd1fdefbe51864b43e92798a623edecb3dee537a4ab7a",
    "currentHash": "e21cc62a94c3c4f68bff61022df01fac04ec497e29a723c8ab5e37e6a0fd879e",
    "beforeDefinitionHash": "78d75e29dac7ae27261eed7172ba3cd44e2af782038c9fb4a749279ef65eebf6",
    "definitionHash": "3f5ddb29e1d15ce8044e45f994a15df1f2d79b00f6c1c6e4aea81a69843753b4",
    "description": "Domain-validated guidance for fMRI General Linear Model specification: HRF modeling, design matrix construction, contrast definition, confound regression, and statistical inference",
    "descriptionZh": "按任务和采集轮次配对功能像与事件表，检查设计矩阵和条件对比。",
    "aliases": [
      "任务态",
      "设计矩阵",
      "条件对比",
      "task fMRI",
      "GLM"
    ]
  }],
  ["06_fMRI_Neuroimaging/fmri-preprocessing-pipeline-guide", {
    "version": "1.0.0",
    "files": [
      "SKILL.md",
      "references/quality-control.md",
      "references/step-by-step-pipeline.md"
    ],
    "beforeHash": "e354d26c1b0d118bbf428cc70c20329b340ce49d143198801db0c44cf7863ea0",
    "currentHash": "199b8849f329e31074acb2e6b4b38190b2f95ec1d76b0afbe6271a6bbf22d2d8",
    "beforeDefinitionHash": "7feaa976ea6f3a2e7a25b129a36ee399624f53c480622a489dad2b5c3265138e",
    "definitionHash": "c8ff7e564debfddb2d4bc3520dfb02a5beaee84fed93e9738b95ba7476c6983c",
    "description": "Domain-validated guidance for fMRI preprocessing decisions: motion correction, slice timing, spatial normalization, smoothing, confound regression, and quality control",
    "descriptionZh": "从 DICOM 到 NIfTI，核对功能磁共振影像的方向、时序和预处理质量。",
    "aliases": [
      "功能磁共振预处理",
      "DICOM",
      "NIfTI"
    ]
  }],
  ["06_fMRI_Neuroimaging/fmriprep", {
    "version": "1.0.0",
    "files": [
      "SKILL.md",
      "references/bids-filter.md",
      "references/citation.md",
      "references/cli-reference.md",
      "references/confounds.md",
      "references/installation.md",
      "references/outputs.md",
      "references/sdc-fieldmaps.md",
      "references/spaces.md",
      "references/troubleshooting-faq.md",
      "references/usage-examples.md",
      "references/versions-dependencies.md",
      "references/workflows.md"
    ],
    "beforeHash": "7759f9624040b444b66a4c050c9b88c3e0e026db31550a61fea8b94ae040c128",
    "currentHash": "8552126f9d58cd32e9fba793e4f8efddd1e1e7b10f1ac910158c66b38741cf80",
    "beforeDefinitionHash": "ad7c8330d845c1060ede13159027dfadf698e477d9f7a15ea78310d7b80c6feb",
    "definitionHash": "9c24ecbe100d409a6b6d30bd5c545f7637424c1f5c9062fa70a7503accfeba10",
    "description": "Preprocess task-based or resting-state fMRI data with fMRIPrep — a robust, BIDS-App preprocessing pipeline built on FSL, ANTs, FreeSurfer, AFNI, and Nilearn. Use this skill whenever the user asks to preprocess fMRI/BOLD data, run fMRIPrep on a BIDS dataset, set up Docker/Singularity/Apptainer containers for fMRIPrep, choose output spaces (MNI152NLin2009cAsym, fsaverage, fsLR/CIFTI), configure susceptibility distortion correction (SDC), extract or interpret the confounds table, resample to surface/grayordinates, cite fMRIPrep and its dependencies, or debug fMRIPrep crashes and hangs.",
    "descriptionZh": "运行 fMRIPrep 或复查已有报告，找到每次采集的预处理功能像和混杂变量表。",
    "aliases": [
      "预处理报告",
      "混杂变量",
      "NIfTI derivatives"
    ]
  }],
  ["06_fMRI_Neuroimaging/neural-decoding-analysis", {
    "version": "1.0.0",
    "files": [
      "SKILL.md",
      "references/decoding-methods.md",
      "references/rsa-guide.md"
    ],
    "beforeHash": "90df8fad2405e3ff69ccb6ff14483958424204112bd2212744cde91ef4183270",
    "currentHash": "90df8fad2405e3ff69ccb6ff14483958424204112bd2212744cde91ef4183270",
    "beforeDefinitionHash": "41055489af0c76890eb5e9def9fb25af44cdf440e6d7e3d9d125bd45e7b8d911",
    "definitionHash": "41055489af0c76890eb5e9def9fb25af44cdf440e6d7e3d9d125bd45e7b8d911",
    "description": "Domain-validated methods and decision logic for neural decoding, RSA, temporal generalization, and encoding models in systems neuroscience"
  }],
]);

export function getBundledSkillRevision(id: string): BundledSkillRevision | undefined {
  switch (id) {
    case "08_Computational_Neuroscience/brain-connectivity-modeler":
      return revisions.get("06_fMRI_Neuroimaging/brain-connectivity-modeler");
    case "08_Computational_Neuroscience/neural-decoding-analysis":
      return revisions.get("06_fMRI_Neuroimaging/neural-decoding-analysis");
    default:
      return revisions.get(id);
  }
}
