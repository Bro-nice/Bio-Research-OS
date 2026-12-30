export interface StudyTemplate {
  id: string;
  title: string;
  shortLabel: string;
  organism: string;
  assay: string;
  researchQuestion: string;
  summary: string;
  tags: string[];
  datasetName: string;
  datasetDescription: string;
  csvContent: string;
}

export const STUDY_TEMPLATES: StudyTemplate[] = [
  {
    id: 'tpl-kras-resistance',
    title: 'KRAS G12C Inhibitor Resistance Screen',
    shortLabel: 'Drug Resistance',
    organism: 'Homo sapiens (GRCh38)',
    assay: 'Bulk RNA-seq',
    researchQuestion:
      'Which compensatory RTK/MAPK feedback transcripts shift significantly following targeted inhibitor exposure?',
    summary: 'Includes EGFR, DUSP6, SPRY4, MYC, and housekeeping controls across 3v3 replicates.',
    tags: ['oncology', 'kras', 'rna-seq', 'template'],
    datasetName: 'kras_template_counts.csv',
    datasetDescription: 'SYNTHETIC DEMO FIXTURE — template count matrix for workflow onboarding.',
    csvContent: [
      'gene,chromosome,pathway,ctrl_1,ctrl_2,ctrl_3,trt_1,trt_2,trt_3',
      'EGFR,chr7,RTK/MAPK Reactivation,145,158,139,770,805,748',
      'DUSP6,chr12,MAPK Negative Feedback,880,915,850,170,184,158',
      'SPRY4,chr5,ERK Feedback,505,490,528,122,130,114',
      'MYC,chr8,Cell Cycle / Transcription,312,298,325,930,975,905',
      'CCND1,chr11,G1/S Checkpoint,218,229,206,612,640,588',
      'VEGFA,chr6,Angiogenesis,275,262,290,702,734,680',
      'CDKN1A,chr6,p53 Stress Response,635,610,668,188,200,176',
      'GAPDH,chr12,Housekeeping,1485,1508,1468,1492,1520,1474',
      'ACTB,chr7,Housekeeping,1618,1598,1640,1606,1590,1630',
    ].join('\n'),
  },
  {
    id: 'tpl-immunotherapy',
    title: 'Checkpoint Blockade Cytokine Response',
    shortLabel: 'Immunotherapy',
    organism: 'Homo sapiens (GRCh38)',
    assay: 'Bulk RNA-seq',
    researchQuestion:
      'Does anti-PD-1 treatment upregulate interferon-gamma effector programs relative to baseline?',
    summary: 'Compact immune/checkpoint panel (IFNG, GZMB, CD274, PDCD1, CXCL9) ready for enrichment.',
    tags: ['immunology', 'checkpoint', 'cytokines', 'template'],
    datasetName: 'immuno_template_counts.csv',
    datasetDescription: 'SYNTHETIC DEMO FIXTURE — checkpoint blockade template count matrix.',
    csvContent: [
      'gene,chromosome,pathway,ctrl_1,ctrl_2,ctrl_3,trt_1,trt_2,trt_3',
      'IFNG,chr12,JAK/STAT Cytokine,85,92,78,610,645,592',
      'GZMB,chr14,Cytotoxic Effector,140,152,135,840,872,818',
      'CD274,chr9,Immune Checkpoint,195,208,188,710,742,695',
      'PDCD1,chr2,Immune Checkpoint,160,174,152,480,502,468',
      'CXCL9,chr4,T-Cell Recruitment,110,118,104,690,724,672',
      'IL6,chr7,JAK/STAT Cytokine,180,192,174,520,542,504',
      'STAT3,chr17,JAK/STAT Signaling,310,324,298,640,668,622',
      'TGFB1,chr19,Immune Suppression,520,505,542,240,256,228',
      'GAPDH,chr12,Housekeeping,1410,1432,1396,1418,1440,1405',
      'ACTB,chr7,Housekeeping,1540,1522,1558,1534,1518,1550',
    ].join('\n'),
  },
  {
    id: 'tpl-crispr-repair',
    title: 'CRISPR DNA Repair Perturbation Screen',
    shortLabel: 'CRISPR Repair',
    organism: 'Homo sapiens (GRCh38)',
    assay: 'CRISPR RNA-seq',
    researchQuestion:
      'How does targeted DDR inhibition reshape p53 stress response and homologous recombination transcripts?',
    summary: 'Focuses on BRCA1, TP53, CDKN1A, ATM, ATR, and proliferation checkpoint genes.',
    tags: ['crispr', 'ddr', 'dna-repair', 'template'],
    datasetName: 'crispr_ddr_template_counts.csv',
    datasetDescription: 'SYNTHETIC DEMO FIXTURE — DNA damage response template matrix.',
    csvContent: [
      'gene,chromosome,pathway,ctrl_1,ctrl_2,ctrl_3,trt_1,trt_2,trt_3',
      'BRCA1,chr17,Homologous Recombination,520,504,538,162,178,154',
      'BRCA2,chr13,Homologous Recombination,410,398,425,148,160,140',
      'TP53,chr17,DNA Damage / Apoptosis,280,294,268,780,812,756',
      'CDKN1A,chr6,p53 Stress Response,210,224,202,890,924,864',
      'ATM,chr11,DNA Damage Sensor,340,328,354,620,648,602',
      'MKI67,chr10,Proliferation,680,660,702,215,230,204',
      'CDK4,chr12,G1/S Checkpoint,460,445,478,242,258,232',
      'GAPDH,chr12,Housekeeping,1390,1412,1378,1398,1420,1384',
      'ACTB,chr7,Housekeeping,1510,1492,1528,1504,1488,1522',
    ].join('\n'),
  },
  {
    id: 'tpl-hypoxia',
    title: 'Hypoxia & Glycolytic Stress Time-Course',
    shortLabel: 'Metabolic Stress',
    organism: 'Homo sapiens (GRCh38)',
    assay: 'Bulk RNA-seq',
    researchQuestion:
      'Which angiogenesis and hypoxia-inducible metabolic genes activate under low-oxygen culture conditions?',
    summary: 'Balanced metabolic fixture covering HIF1A, VEGFA, LDHA, SLC2A1, and oxidative controls.',
    tags: ['metabolism', 'hypoxia', 'angiogenesis', 'template'],
    datasetName: 'hypoxia_template_counts.csv',
    datasetDescription: 'SYNTHETIC DEMO FIXTURE — hypoxia metabolic template matrix.',
    csvContent: [
      'gene,chromosome,pathway,ctrl_1,ctrl_2,ctrl_3,trt_1,trt_2,trt_3',
      'HIF1A,chr14,Hypoxia Response,220,234,210,740,768,718',
      'VEGFA,chr6,Angiogenesis,185,198,176,820,852,796',
      'LDHA,chr11,Glycolysis,310,325,298,940,972,916',
      'SLC2A1,chr1,Glucose Transport,165,178,158,690,718,672',
      'BNIP3,chr10,Mitophagy,120,132,114,580,605,562',
      'PTEN,chr10,PI3K Negative Regulator,490,475,508,295,310,284',
      'AKT1,chr14,PI3K/AKT Survival,360,348,374,590,614,572',
      'GAPDH,chr12,Housekeeping,1460,1484,1448,1472,1496,1458',
      'ACTB,chr7,Housekeeping,1585,1566,1602,1578,1560,1594',
    ].join('\n'),
  },
];
