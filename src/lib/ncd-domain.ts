export type CoreKpiGroup = 'screening' | 'control' | 'cvd_ckd' | 'incidence_mortality';
export type ServicePlanGroup = 'sp_ncd' | 'sp_ckd' | 'sp_cvd' | 'sp_cancer_mental';
export type KpiGroup = CoreKpiGroup | ServicePlanGroup;
export type KpiDirection = 'higher_better' | 'lower_better';
export type KpiStatus = 'pass' | 'warn' | 'below';
export type SnapshotSource = 'hdc_api' | 'csv_import' | 'json_import' | 'baseline_seed';

export function isServicePlanGroup(group: KpiGroup): group is ServicePlanGroup {
  return group.startsWith('sp_');
}

export interface HealthUnit {
  hospcode: string;
  name: string;
  shortName: string;
  tambon: string;
  type: 'hospital' | 'pcu' | 'sub_hospital';
}

export const DON_PHUT_UNITS: HealthUnit[] = [
  { hospcode: '10812', name: 'โรงพยาบาลดอนพุด', shortName: 'รพ.ดอนพุด', tambon: 'ดอนพุด', type: 'hospital' },
  { hospcode: '77731', name: 'ศูนย์สุขภาพชุมชนตำบลดอนพุด', shortName: 'ศสช.ดอนพุด', tambon: 'ดอนพุด', type: 'pcu' },
  { hospcode: '01746', name: 'รพ.สต.ไผ่หลิ่ว', shortName: 'รพ.สต.ไผ่หลิ่ว', tambon: 'ไผ่หลิ่ว', type: 'sub_hospital' },
  { hospcode: '01747', name: 'รพ.สต.บ้านรี', shortName: 'รพ.สต.บ้านรี', tambon: 'ไผ่หลิ่ว', type: 'sub_hospital' },
  { hospcode: '01748', name: 'รพ.สต.บ้านหลวง', shortName: 'รพ.สต.บ้านหลวง', tambon: 'บ้านหลวง', type: 'sub_hospital' },
  { hospcode: '01749', name: 'รพ.สต.บ้านหนองมน', shortName: 'รพ.สต.บ้านหนองมน', tambon: 'บ้านหลวง', type: 'sub_hospital' },
  { hospcode: '01750', name: 'รพ.สต.ดงตะงาว', shortName: 'รพ.สต.ดงตะงาว', tambon: 'ดงตะงาว', type: 'sub_hospital' },
];

export const KPI_GROUP_META: Record<KpiGroup, { label: string; shortLabel: string; description: string }> = {
  screening: {
    label: 'คัดกรอง DM/HT และติดตามกลุ่มสงสัยป่วย',
    shortLabel: 'คัดกรอง & ติดตาม',
    description: 'ความครอบคลุมการคัดกรองประชากรอายุ 35 ปีขึ้นไป และการติดตามยืนยันวินิจฉัยกลุ่มสงสัยป่วย',
  },
  control: {
    label: 'ควบคุมระดับน้ำตาล (HbA1c) และความดันโลหิต',
    shortLabel: 'ควบคุมโรค DM/HT',
    description: 'สัดส่วนผู้ป่วยเบาหวานและโรคความดันโลหิตสูงที่ควบคุมผลตรวจทางคลินิกได้ตามเกณฑ์มาตรฐาน',
  },
  cvd_ckd: {
    label: 'คัดกรองความเสี่ยง CVD และไตเสื่อม CKD',
    shortLabel: 'CVD & CKD',
    description: 'การประเมินความเสี่ยงโรคหัวใจและหลอดเลือด (Thai CV Risk) และการคัดกรองภาวะไตเสื่อมเรื้อรัง',
  },
  incidence_mortality: {
    label: 'ผู้ป่วยรายใหม่และอัตราเสียชีวิต NCDs',
    shortLabel: 'รายใหม่ & เสียชีวิต',
    description: 'เฝ้าระวังอุบัติการณ์ผู้ป่วยเบาหวานรายใหม่และอัตราการเสียชีวิตจากโรคไม่ติดต่อเรื้อรัง',
  },
  sp_ncd: {
    label: 'สาขา NCDs และ NCD Clinic Plus',
    shortLabel: 'NCD Clinic Plus',
    description: 'การคัดกรอง DM/HT การควบคุม HbA1c/BP การตรวจเท้าเบาหวาน และอุบัติการณ์ HT รายใหม่',
  },
  sp_ckd: {
    label: 'สาขาโรคไตเรื้อรัง (CKD)',
    shortLabel: 'โรคไตเรื้อรัง CKD',
    description: 'การคัดกรองภาวะแทรกซ้อนทางไตในผู้ป่วย DM/HT และการติดตามสัดส่วน CKD Stage 3-4',
  },
  sp_cvd: {
    label: 'สาขาโรคหัวใจและหลอดเลือด (CVD)',
    shortLabel: 'หัวใจ & หลอดเลือด CVD',
    description: 'การประเมินโอกาสเสี่ยง Thai CV Risk และการเฝ้าระวังกลุ่มเสี่ยงสูง (≥ 20%)',
  },
  sp_cancer_mental: {
    label: 'สาขามะเร็งและสุรา/สุขภาพจิต',
    shortLabel: 'มะเร็ง & สุรา/จิตเวช',
    description: 'การคัดกรองมะเร็งเต้านม มะเร็งลำไส้ใหญ่ (FIT Test) และการติดตามผู้มีปัญหาการดื่มสุรา',
  },
};

export const SERVICE_PLAN_BRANCHES: Array<{
  id: ServicePlanGroup;
  titleTh: string;
  shortLabel: string;
  subtitleTh: string;
  linkedCoreCodes: string[];
}> = [
  {
    id: 'sp_ncd',
    titleTh: 'สาขา NCDs และ NCD Clinic Plus',
    shortLabel: 'NCD Clinic Plus',
    subtitleTh: 'DM/HT คัดกรอง · คุม HbA1c/BP · ตรวจเท้าเบาหวาน · HT รายใหม่',
    linkedCoreCodes: ['dm_screen', 'ht_screen', 'dm_hba1c_ctrl', 'ht_bp_ctrl', 'new_dm_incidence'],
  },
  {
    id: 'sp_ckd',
    titleTh: 'สาขาโรคไตเรื้อรัง (CKD)',
    shortLabel: 'โรคไตเรื้อรัง CKD',
    subtitleTh: 'คัดกรองไต DM/HT · คัดกรองไตในผู้ป่วย DM · สัดส่วน CKD Stage 3-4',
    linkedCoreCodes: ['ckd_screen'],
  },
  {
    id: 'sp_cvd',
    titleTh: 'สาขาโรคหัวใจและหลอดเลือด (CVD)',
    shortLabel: 'หัวใจ & หลอดเลือด CVD',
    subtitleTh: 'ประเมินโอกาสเสี่ยง CVD · สัดส่วนกลุ่มเสี่ยงสูง Thai CV Risk ≥ 20%',
    linkedCoreCodes: ['cvd_risk_screen'],
  },
  {
    id: 'sp_cancer_mental',
    titleTh: 'สาขามะเร็ง & สุรา/สุขภาพจิต',
    shortLabel: 'มะเร็ง & สุรา/จิตเวช',
    subtitleTh: 'คัดกรองมะเร็งเต้านม · FIT Test ลำไส้ใหญ่ · ติดตามผู้มีปัญหาการดื่มสุรา',
    linkedCoreCodes: [],
  },
];

export interface KpiTargetRecord {
  id: string;
  ownerId: string;
  code: string;
  titleTh: string;
  shortLabel: string;
  group: KpiGroup;
  hdcTable: string;
  unit: string;
  direction: KpiDirection;
  targetPass: number;
  targetWarn: number;
  descriptionTh?: string;
  displayOrder: number;
}

export interface MetricValue {
  targetPop: number;
  resultCount: number;
  rate: number;
}

export interface UnitSnapshotSummary {
  hospcode: string;
  name: string;
  tambon: string;
  metrics: Record<string, MetricValue>;
}

export interface AmphurBenchmarkSummary {
  amphurCode: string;
  amphurName: string;
  metrics: Record<string, MetricValue>;
}

export interface NcdSnapshotRecord {
  id: string;
  ownerId: string;
  snapshotDate: string; // YYYY-MM-DD
  fiscalYear: string;
  periodLabel: string;
  source: SnapshotSource;
  sourceLabel: string;
  districtMetrics: Record<string, MetricValue>;
  unitSummaries: UnitSnapshotSummary[];
  provinceMetrics?: Record<string, MetricValue>;
  amphurSummaries?: AmphurBenchmarkSummary[];
  note?: string;
  archived?: boolean;
  archivedAt?: string;
  createdAtMs?: number;
}

export interface WowHighlight {
  code: string;
  titleTh: string;
  rate: number;
  prevRate: number | null;
  delta: number | null;
  status: KpiStatus;
}

export interface WeeklyReportRecord {
  id: string;
  ownerId: string;
  weekLabel: string;
  snapshotId: string;
  prevSnapshotId?: string;
  headlineTh?: string;
  summaryTh: string;
  strengths: string[];
  urgentUnits: string[];
  actionPlan: string[];
  wowHighlights: WowHighlight[];
  generatedBy: 'gemini_ai' | 'statistical';
  telegramSent: boolean;
  telegramSentAt?: string;
  createdAtMs?: number;
}

export interface SyncLogRecord {
  id: string;
  ownerId: string;
  source: 'hdc_api' | 'auto_daily' | 'csv_import' | 'json_import' | 'baseline_seed';
  status: 'success' | 'partial' | 'failed';
  endpointUrl?: string;
  tablesChecked: number;
  recordsUpdated: number;
  message: string;
  createdAtMs?: number;
}

export interface AppSettingRecord {
  id: string;
  ownerId: string;
  districtName: string;
  provinceName: string;
  changwatCode: string;
  amphurCode: string;
  healthRegion: string;
  hdcBaseUrl: string;
  fiscalYear: string;
  autoSyncEnabled: boolean;
  autoSyncHour: number;
  telegramEnabled: boolean;
  telegramChatId: string;
  alertOnBelowTarget: boolean;
  alertWeeklyDigest: boolean;
  customEndpoints: Record<string, string>;
}

export const DEFAULT_KPI_DEFINITIONS: Array<Omit<KpiTargetRecord, 'id' | 'ownerId'>> = [
  {
    code: 'dm_screen',
    titleTh: 'คัดกรองเบาหวานในประชาชนอายุ 35 ปีขึ้นไป',
    shortLabel: 'คัดกรอง DM',
    group: 'screening',
    hdcTable: 's_dm_screen',
    unit: '%',
    direction: 'higher_better',
    targetPass: 90,
    targetWarn: 80,
    descriptionTh: 'ร้อยละประชากรอายุ 35 ปีขึ้นไปที่ได้รับการคัดกรองเบาหวานในปีงบประมาณ',
    displayOrder: 1,
  },
  {
    code: 'ht_screen',
    titleTh: 'คัดกรองความดันโลหิตสูงในประชาชนอายุ 35 ปีขึ้นไป',
    shortLabel: 'คัดกรอง HT',
    group: 'screening',
    hdcTable: 's_ht_screen',
    unit: '%',
    direction: 'higher_better',
    targetPass: 90,
    targetWarn: 80,
    descriptionTh: 'ร้อยละประชากรอายุ 35 ปีขึ้นไปที่ได้รับการคัดกรองความดันโลหิตสูงในปีงบประมาณ',
    displayOrder: 2,
  },
  {
    code: 'dm_suspected_fu',
    titleTh: 'กลุ่มสงสัยป่วยเบาหวานได้รับการตรวจติดตาม',
    shortLabel: 'ติดตามสงสัย DM',
    group: 'screening',
    hdcTable: 's_dm_followup',
    unit: '%',
    direction: 'higher_better',
    targetPass: 85,
    targetWarn: 75,
    descriptionTh: 'ร้อยละกลุ่มสงสัยป่วยเบาหวานที่ได้รับการยืนยันวินิจฉัยหรือติดตามซ้ำตามนัด',
    displayOrder: 3,
  },
  {
    code: 'ht_suspected_fu',
    titleTh: 'กลุ่มสงสัยป่วยความดันโลหิตสูงได้รับการตรวจติดตาม',
    shortLabel: 'ติดตามสงสัย HT',
    group: 'screening',
    hdcTable: 's_ht_followup',
    unit: '%',
    direction: 'higher_better',
    targetPass: 85,
    targetWarn: 75,
    descriptionTh: 'ร้อยละกลุ่มสงสัยป่วยความดันโลหิตสูงที่ได้รับการวัดความดันซ้ำที่บ้านหรือคลินิก',
    displayOrder: 4,
  },
  {
    code: 'dm_hba1c_ctrl',
    titleTh: 'ผู้ป่วยเบาหวานควบคุมระดับน้ำตาล HbA1c < 7%',
    shortLabel: 'คุม HbA1c',
    group: 'control',
    hdcTable: 's_dm_control',
    unit: '%',
    direction: 'higher_better',
    targetPass: 40,
    targetWarn: 32,
    descriptionTh: 'ร้อยละผู้ป่วยเบาหวานที่ขึ้นทะเบียนรักษาและควบคุมค่า HbA1c ต่ำกว่า 7%',
    displayOrder: 5,
  },
  {
    code: 'ht_bp_ctrl',
    titleTh: 'ผู้ป่วยความดันโลหิตสูงควบคุม BP < 140/90 mmHg',
    shortLabel: 'คุม BP',
    group: 'control',
    hdcTable: 's_ht_control',
    unit: '%',
    direction: 'higher_better',
    targetPass: 60,
    targetWarn: 50,
    descriptionTh: 'ร้อยละผู้ป่วยความดันโลหิตสูงที่ควบคุมความดันโลหิตได้ดี 2 ครั้งหลังสุด',
    displayOrder: 6,
  },
  {
    code: 'cvd_risk_screen',
    titleTh: 'ผู้ป่วย DM/HT ได้รับการประเมินความเสี่ยง CVD',
    shortLabel: 'คัดกรอง CVD',
    group: 'cvd_ckd',
    hdcTable: 's_kpi_cvd_risk',
    unit: '%',
    direction: 'higher_better',
    targetPass: 85,
    targetWarn: 75,
    descriptionTh: 'ร้อยละผู้ป่วยโรคเรื้อรังที่ได้รับการประเมินโอกาสเสี่ยงโรคหัวใจและหลอดเลือด',
    displayOrder: 7,
  },
  {
    code: 'ckd_screen',
    titleTh: 'ผู้ป่วย DM/HT ได้รับการคัดกรองภาวะไตเสื่อม CKD',
    shortLabel: 'คัดกรอง CKD',
    group: 'cvd_ckd',
    hdcTable: 's_kpi_ckd_screen',
    unit: '%',
    direction: 'higher_better',
    targetPass: 85,
    targetWarn: 75,
    descriptionTh: 'ร้อยละผู้ป่วย DM/HT ที่ได้รับการตรวจ eGFR และปัสสาวะเพื่อค้นหาภาวะไตเสื่อม',
    displayOrder: 8,
  },
  {
    code: 'new_dm_incidence',
    titleTh: 'อัตราผู้ป่วยเบาหวานรายใหม่ต่อกลุ่มเสี่ยง',
    shortLabel: 'DM รายใหม่',
    group: 'incidence_mortality',
    hdcTable: 's_dm_incidence',
    unit: '%',
    direction: 'lower_better',
    targetPass: 2.5,
    targetWarn: 3.5,
    descriptionTh: 'อัตราการเกิดผู้ป่วยเบาหวานรายใหม่ในกลุ่มเสี่ยงปีปัจจุบัน (ต่ำกว่ายิ่งดี)',
    displayOrder: 9,
  },
  {
    code: 'ncd_mortality',
    titleTh: 'อัตราการเสียชีวิตจากกลุ่มโรค NCDs ต่อแสนประชากร',
    shortLabel: 'เสียชีวิต NCDs',
    group: 'incidence_mortality',
    hdcTable: 's_ncd_death',
    unit: '/แสน',
    direction: 'lower_better',
    targetPass: 95,
    targetWarn: 115,
    descriptionTh: 'อัตราการเสียชีวิตก่อนวัยอันควรจากโรค NCDs สำคัญ (ต่ำกว่ายิ่งดี)',
    displayOrder: 10,
  },
];

// Verified live Service Plan KPIs mapped strictly to existing tables on opendata.moph.go.th
export const DEFAULT_SERVICE_PLAN_KPI_DEFINITIONS: Array<Omit<KpiTargetRecord, 'id' | 'ownerId'>> = [
  {
    code: 'sp_dm_foot',
    titleTh: 'ผู้ป่วยเบาหวานได้รับการตรวจเท้าประจำปี',
    shortLabel: 'ตรวจเท้า DM',
    group: 'sp_ncd',
    hdcTable: 's_dm_foot',
    unit: '%',
    direction: 'higher_better',
    targetPass: 80,
    targetWarn: 65,
    descriptionTh: 'ร้อยละผู้ป่วยเบาหวานที่ได้รับการตรวจประเมินเท้าเพื่อป้องกันแผลเรื้อรังและภาวะแทรกซ้อน',
    displayOrder: 11,
  },
  {
    code: 'sp_ht_incidence',
    titleTh: 'อัตราผู้ป่วยความดันโลหิตสูงรายใหม่ต่อกลุ่มเสี่ยง',
    shortLabel: 'HT รายใหม่',
    group: 'sp_ncd',
    hdcTable: 's_ht_incidence',
    unit: '%',
    direction: 'lower_better',
    targetPass: 3.0,
    targetWarn: 4.5,
    descriptionTh: 'อุบัติการณ์ผู้ป่วยความดันโลหิตสูงรายใหม่ในปีงบประมาณ (ต่ำกว่ายิ่งดี)',
    displayOrder: 12,
  },
  {
    code: 'sp_dm_ckd',
    titleTh: 'ผู้ป่วยเบาหวานได้รับการตรวจคัดกรองภาวะไตเสื่อม (DM-CKD)',
    shortLabel: 'คัดกรองไต DM',
    group: 'sp_ckd',
    hdcTable: 's_dm_ckd',
    unit: '%',
    direction: 'higher_better',
    targetPass: 85,
    targetWarn: 75,
    descriptionTh: 'ร้อยละผู้ป่วยเบาหวานที่ได้รับการตรวจประเมินภาวะแทรกซ้อนทางไตและโปรตีนรั่วในปัสสาวะ',
    displayOrder: 13,
  },
  {
    code: 'sp_ckd_stage34',
    titleTh: 'สัดส่วนผู้ป่วย CKD Stage 3–4 ในกลุ่มผู้ป่วย DM/HT ที่คัดกรอง',
    shortLabel: 'CKD Stage 3-4',
    group: 'sp_ckd',
    hdcTable: 's_kpi_ckd_screen',
    unit: '%',
    direction: 'lower_better',
    targetPass: 15,
    targetWarn: 25,
    descriptionTh: 'สัดส่วนผู้ป่วยไตเสื่อมระยะที่ 3–4 ที่ต้องเข้าคลินิกชะลอไตเสื่อมเข้มข้น (ต่ำกว่ายิ่งดี)',
    displayOrder: 14,
  },
  {
    code: 'sp_cvd_high_risk',
    titleTh: 'สัดส่วนผู้ป่วย DM/HT ความเสี่ยง CVD ระดับสูง (Thai CV Risk ≥ 20%)',
    shortLabel: 'CVD เสี่ยงสูง ≥20%',
    group: 'sp_cvd',
    hdcTable: 's_cvd_risk_score',
    unit: '%',
    direction: 'lower_better',
    targetPass: 15,
    targetWarn: 25,
    descriptionTh: 'ร้อยละผู้ป่วยที่ประเมิน Thai CV Risk แล้วพบความเสี่ยงสูง (20% ขึ้นไป) ต้องปรับพฤติกรรมเข้มข้น',
    displayOrder: 15,
  },
  {
    code: 'sp_breast_screen',
    titleTh: 'สตรีอายุ 30–70 ปี ได้รับการคัดกรองมะเร็งเต้านมด้วยตนเอง',
    shortLabel: 'คัดกรองเต้านม',
    group: 'sp_cancer_mental',
    hdcTable: 's_breast_screen',
    unit: '%',
    direction: 'higher_better',
    targetPass: 80,
    targetWarn: 60,
    descriptionTh: 'ร้อยละกลุ่มเป้าหมายสตรีอายุ 30–70 ปี ที่ได้รับการสอนและบันทึกตรวจเต้านมด้วยตนเอง',
    displayOrder: 16,
  },
  {
    code: 'sp_colon_screen',
    titleTh: 'ประชากรอายุ 50–70 ปี คัดกรองมะเร็งลำไส้ใหญ่ด้วย FIT Test',
    shortLabel: 'FIT Test ลำไส้ใหญ่',
    group: 'sp_cancer_mental',
    hdcTable: 's_colon_screen',
    unit: '%',
    direction: 'higher_better',
    targetPass: 35,
    targetWarn: 20,
    descriptionTh: 'ร้อยละประชากรอายุ 50–70 ปี ที่ได้รับการตรวจคัดกรอง FIT Test เพื่อเฝ้าระวังมะเร็งลำไส้ใหญ่',
    displayOrder: 17,
  },
  {
    code: 'sp_alcohol_care',
    titleTh: 'การบำบัด/ติดตามผู้มีปัญหาการดื่มสุรา (Alcohol Care)',
    shortLabel: 'ติดตามผู้ดื่มสุรา',
    group: 'sp_cancer_mental',
    hdcTable: 's_alcohol',
    unit: '%',
    direction: 'higher_better',
    targetPass: 50,
    targetWarn: 25,
    descriptionTh: 'ร้อยละผู้มีปัญหาการดื่มสุราที่ได้รับการคัดกรองและติดตามดูแลต่อเนื่องในระบบ HDC',
    displayOrder: 18,
  },
];

export const DEFAULT_APP_SETTING: Omit<AppSettingRecord, 'id' | 'ownerId'> = {
  districtName: 'คปสอ. ดอนพุด',
  provinceName: 'สระบุรี',
  changwatCode: '19',
  amphurCode: '1907',
  healthRegion: '4',
  hdcBaseUrl: 'https://opendata.moph.go.th',
  fiscalYear: '2569',
  autoSyncEnabled: false,
  autoSyncHour: 7,
  telegramEnabled: false,
  telegramChatId: '',
  alertOnBelowTarget: true,
  alertWeeklyDigest: true,
  customEndpoints: {},
};

export function evaluateKpiStatus(
  rate: number,
  targetPass: number,
  targetWarn: number,
  direction: KpiDirection
): KpiStatus {
  if (direction === 'higher_better') {
    if (rate >= targetPass) return 'pass';
    if (rate >= targetWarn) return 'warn';
    return 'below';
  }
  if (rate <= targetPass) return 'pass';
  if (rate <= targetWarn) return 'warn';
  return 'below';
}

export function getStatusLabel(status: KpiStatus): string {
  switch (status) {
    case 'pass':
      return 'ผ่านเกณฑ์';
    case 'warn':
      return 'เฝ้าระวัง';
    case 'below':
      return 'ต่ำกว่าเกณฑ์';
  }
}

export interface KpiGapInfo {
  status: KpiStatus;
  neededCount: number; // positive headcount needed (higher_better) or excess cases (lower_better)
  label: string;
}

export function computeKpiGapInfo(
  metric: MetricValue | undefined,
  kpi: Pick<KpiTargetRecord, 'targetPass' | 'targetWarn' | 'direction' | 'unit'>
): KpiGapInfo | null {
  if (!metric) return null;
  const status = evaluateKpiStatus(metric.rate, kpi.targetPass, kpi.targetWarn, kpi.direction);

  if (kpi.direction === 'higher_better') {
    if (metric.targetPop > 0) {
      const targetPeople = Math.ceil((kpi.targetPass / 100) * metric.targetPop);
      const neededCount = Math.max(0, targetPeople - metric.resultCount);
      if (neededCount > 0) {
        return {
          status,
          neededCount,
          label: `เพิ่มอีก ${neededCount.toLocaleString('th-TH')} คน`,
        };
      }
      return { status, neededCount: 0, label: 'ถึงเกณฑ์เป้า' };
    }
    const diff = Number(Math.max(0, kpi.targetPass - metric.rate).toFixed(2));
    return {
      status,
      neededCount: 0,
      label: diff > 0 ? `ขาด ${diff} ${kpi.unit}` : 'ถึงเกณฑ์เป้า',
    };
  }

  // lower_better
  if (metric.targetPop > 0 && kpi.unit === '%') {
    const maxAllowed = Math.floor((kpi.targetPass / 100) * metric.targetPop);
    const excessCount = Math.max(0, metric.resultCount - maxAllowed);
    if (excessCount > 0) {
      return {
        status,
        neededCount: excessCount,
        label: `เกินเกณฑ์ ${excessCount.toLocaleString('th-TH')} ราย`,
      };
    }
    return { status, neededCount: 0, label: 'อยู่ในเกณฑ์' };
  }

  const excess = Number(Math.max(0, metric.rate - kpi.targetPass).toFixed(2));
  return {
    status,
    neededCount: 0,
    label: excess > 0 ? `เกิน ${excess} ${kpi.unit}` : 'อยู่ในเกณฑ์',
  };
}

export function buildBelowTargetTelegramAlert(
  districtMetrics: Record<string, MetricValue>,
  unitSummaries: UnitSnapshotSummary[],
  kpis: KpiTargetRecord[],
  periodLabel: string
): { belowCount: number; message: string } {
  const belowItems = kpis
    .map((kpi) => {
      const m = districtMetrics[kpi.code];
      if (!m) return null;
      const gap = computeKpiGapInfo(m, kpi);
      if (!gap || gap.status !== 'below') return null;

      // Identify up to 2 weakest units for this KPI
      const weakUnits = unitSummaries
        .map((u) => {
          const um = u.metrics[kpi.code];
          if (!um) return null;
          const st = evaluateKpiStatus(um.rate, kpi.targetPass, kpi.targetWarn, kpi.direction);
          if (st !== 'below') return null;
          return {
            name: DON_PHUT_UNITS.find((d) => d.hospcode === u.hospcode)?.shortName || u.name,
            rate: um.rate,
          };
        })
        .filter((x): x is { name: string; rate: number } => x !== null)
        .sort((a, b) => (kpi.direction === 'higher_better' ? a.rate - b.rate : b.rate - a.rate))
        .slice(0, 2);

      const unitHint =
        weakUnits.length > 0
          ? ` [เร่งติดตาม: ${weakUnits.map((w) => `${w.name} ${w.rate.toFixed(1)}`).join(', ')}]`
          : '';

      return `• ${kpi.shortLabel}: ${m.rate.toFixed(2)} ${kpi.unit} (เป้า ${
        kpi.direction === 'higher_better' ? '≥' : '≤'
      } ${kpi.targetPass}) · ${gap.label}${unitHint}`;
    })
    .filter((x): x is string => x !== null);

  const message = [
    `🚨 แจ้งเตือนตัวชี้วัด NCDs ต่ำกว่าเกณฑ์ — คปสอ. ดอนพุด`,
    `รอบข้อมูล: ${periodLabel}`,
    `พบตัวชี้วัดต่ำกว่าเกณฑ์ ${belowItems.length} รายการ:`,
    ...belowItems,
  ].join('\n');

  return { belowCount: belowItems.length, message };
}

export function formatThaiNumber(n: number, digits = 0): string {
  return n.toLocaleString('th-TH', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatThaiDate(dateStr: string): string {
  if (!dateStr) return '-';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const year = Number(parts[0]) + 543;
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  const months = [
    'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
    'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
  ];
  return `${day} ${months[monthIdx] || ''} ${year}`;
}

export function computeDistrictMetricsFromUnits(
  units: UnitSnapshotSummary[],
  kpiCodes: string[]
): Record<string, MetricValue> {
  const result: Record<string, MetricValue> = {};
  for (const code of kpiCodes) {
    let targetSum = 0;
    let resultSum = 0;
    const rateList: number[] = [];
    for (const u of units) {
      const m = u.metrics[code];
      if (!m) continue;
      if (m.targetPop > 0) {
        targetSum += m.targetPop;
        resultSum += m.resultCount;
      } else {
        rateList.push(m.rate);
      }
    }
    if (targetSum > 0) {
      result[code] = {
        targetPop: Math.round(targetSum),
        resultCount: Math.round(resultSum),
        rate: Number(((resultSum / targetSum) * 100).toFixed(2)),
      };
    } else if (rateList.length > 0) {
      result[code] = {
        targetPop: 0,
        resultCount: 0,
        rate: Number((rateList.reduce((a, b) => a + b, 0) / rateList.length).toFixed(2)),
      };
    }
  }
  return result;
}

// Explicit starter baseline dataset (used only when user clicks "เริ่มต้นข้อมูลตัวอย่างสำหรับทดสอบ")
export function buildStarterBaselineSnapshots(): Array<{
  id: string;
  snapshotDate: string;
  fiscalYear: string;
  periodLabel: string;
  note: string;
  unitSummaries: UnitSnapshotSummary[];
  districtMetrics: Record<string, MetricValue>;
}> {
  const baseWeeks = [
    { id: 'baseline_2026_11_30', date: '2026-11-30', label: 'สัปดาห์ที่ 48 (พ.ย. 2569)', shift: -4.2 },
    { id: 'baseline_2026_12_07', date: '2026-12-07', label: 'สัปดาห์ที่ 49 (ธ.ค. 2569)', shift: -2.6 },
    { id: 'baseline_2026_12_14', date: '2026-12-14', label: 'สัปดาห์ที่ 50 (ธ.ค. 2569)', shift: -1.1 },
    { id: 'baseline_2026_12_21', date: '2026-12-21', label: 'สัปดาห์ที่ 51 (ธ.ค. 2569)', shift: 0 },
  ];

  // Realistic sample baselines per Don Phut health unit (labeled clearly as baseline_seed!)
  const unitProfiles: Array<{
    hospcode: string;
    name: string;
    tambon: string;
    pop35: number;
    dmPat: number;
    htPat: number;
    dmScreen: number;
    htScreen: number;
    dmFu: number;
    htFu: number;
    hba1c: number;
    bp: number;
    cvd: number;
    ckd: number;
    newDm: number;
    ncdDeath: number;
  }> = [
    { hospcode: '10812', name: 'โรงพยาบาลดอนพุด', tambon: 'ดอนพุด', pop35: 1920, dmPat: 310, htPat: 520, dmScreen: 93.4, htScreen: 94.1, dmFu: 89.2, htFu: 88.5, hba1c: 44.5, bp: 64.2, cvd: 90.1, ckd: 89.4, newDm: 2.1, ncdDeath: 88.4 },
    { hospcode: '77731', name: 'ศูนย์สุขภาพชุมชนตำบลดอนพุด', tambon: 'ดอนพุด', pop35: 1410, dmPat: 225, htPat: 380, dmScreen: 91.2, htScreen: 92.0, dmFu: 86.0, htFu: 85.4, hba1c: 41.2, bp: 61.8, cvd: 86.5, ckd: 85.2, newDm: 2.3, ncdDeath: 91.0 },
    { hospcode: '01746', name: 'รพ.สต.ไผ่หลิ่ว', tambon: 'ไผ่หลิ่ว', pop35: 1180, dmPat: 185, htPat: 315, dmScreen: 88.5, htScreen: 89.2, dmFu: 82.4, htFu: 81.8, hba1c: 37.8, bp: 56.4, cvd: 82.0, ckd: 80.5, newDm: 2.7, ncdDeath: 97.5 },
    { hospcode: '01747', name: 'รพ.สต.บ้านรี', tambon: 'ไผ่หลิ่ว', pop35: 890, dmPat: 142, htPat: 245, dmScreen: 84.1, htScreen: 85.6, dmFu: 76.5, htFu: 78.2, hba1c: 34.0, bp: 52.8, cvd: 77.4, ckd: 76.1, newDm: 3.1, ncdDeath: 106.2 },
    { hospcode: '01748', name: 'รพ.สต.บ้านหลวง', tambon: 'บ้านหลวง', pop35: 1260, dmPat: 204, htPat: 340, dmScreen: 90.4, htScreen: 91.1, dmFu: 85.2, htFu: 84.0, hba1c: 39.6, bp: 59.5, cvd: 84.8, ckd: 83.2, newDm: 2.4, ncdDeath: 93.8 },
    { hospcode: '01749', name: 'รพ.สต.บ้านหนองมน', tambon: 'บ้านหลวง', pop35: 760, dmPat: 118, htPat: 208, dmScreen: 77.8, htScreen: 79.4, dmFu: 72.1, htFu: 74.0, hba1c: 29.8, bp: 47.6, cvd: 72.5, ckd: 71.8, newDm: 3.8, ncdDeath: 119.5 },
    { hospcode: '01750', name: 'รพ.สต.ดงตะงาว', tambon: 'ดงตะงาว', pop35: 1080, dmPat: 168, htPat: 285, dmScreen: 86.2, htScreen: 87.9, dmFu: 80.1, htFu: 79.5, hba1c: 36.2, bp: 55.2, cvd: 80.4, ckd: 79.0, newDm: 2.9, ncdDeath: 101.4 },
  ];

  const kpiCodes = DEFAULT_KPI_DEFINITIONS.map((d) => d.code);

  return baseWeeks.map((week) => {
    const unitSummaries: UnitSnapshotSummary[] = unitProfiles.map((u) => {
      const clamp = (v: number, min = 0, max = 100) => Number(Math.max(min, Math.min(max, v)).toFixed(2));
      const mkPct = (target: number, baseRate: number, scale = 1) => {
        const rate = clamp(baseRate + week.shift * scale);
        return { targetPop: target, resultCount: Math.round((target * rate) / 100), rate };
      };
      const chronicTotal = u.dmPat + u.htPat;
      const newDmRate = Number(Math.max(0.8, u.newDm - week.shift * 0.08).toFixed(2));
      const deathRate = Number(Math.max(60, u.ncdDeath - week.shift * 1.1).toFixed(2));

      return {
        hospcode: u.hospcode,
        name: u.name,
        tambon: u.tambon,
        metrics: {
          dm_screen: mkPct(u.pop35, u.dmScreen, 0.9),
          ht_screen: mkPct(u.pop35, u.htScreen, 0.85),
          dm_suspected_fu: mkPct(Math.round(u.pop35 * 0.09), u.dmFu, 0.8),
          ht_suspected_fu: mkPct(Math.round(u.pop35 * 0.11), u.htFu, 0.75),
          dm_hba1c_ctrl: mkPct(u.dmPat, u.hba1c, 0.55),
          ht_bp_ctrl: mkPct(u.htPat, u.bp, 0.65),
          cvd_risk_screen: mkPct(chronicTotal, u.cvd, 0.95),
          ckd_screen: mkPct(chronicTotal, u.ckd, 0.9),
          new_dm_incidence: { targetPop: 0, resultCount: 0, rate: newDmRate },
          ncd_mortality: { targetPop: 0, resultCount: 0, rate: deathRate },
        },
      };
    });

    const districtMetrics = computeDistrictMetricsFromUnits(unitSummaries, kpiCodes);

    return {
      id: week.id,
      snapshotDate: week.date,
      fiscalYear: '2569',
      periodLabel: week.label,
      note: 'ชุดข้อมูลฐานตัวอย่างสำหรับการทดลองระบบ สามารถแทนที่ด้วยการซิงค์ HDC Open Data จริงหรือนำเข้าไฟล์ CSV/JSON ได้ตลอดเวลา',
      unitSummaries,
      districtMetrics,
    };
  });
}

export type CalendarEventCategory = 'meeting' | 'report_deadline' | 'service_plan' | 'other';
export type CalendarEventStatus = 'upcoming' | 'completed' | 'cancelled';

export interface CalendarEventRecord {
  id: string;
  ownerId: string;
  title: string;
  category: CalendarEventCategory;
  eventDate: string; // YYYY-MM-DD
  eventTime?: string;
  location?: string;
  responsibleUnit?: string;
  remindDaysBefore: number;
  status: CalendarEventStatus;
  notes?: string;
  telegramSentAt?: string;
  createdAtMs?: number;
}

export const CALENDAR_CATEGORY_META: Record<
  CalendarEventCategory,
  { label: string; shortLabel: string; colorHex: string; textClass: string }
> = {
  meeting: {
    label: 'การประชุม คปสอ.',
    shortLabel: 'ประชุม',
    colorHex: '#0F766E',
    textClass: 'text-[#0F766E]',
  },
  report_deadline: {
    label: 'กำหนดส่งรายงาน / HDC',
    shortLabel: 'ส่งรายงาน',
    colorHex: '#B91C1C',
    textClass: 'text-[#B91C1C]',
  },
  service_plan: {
    label: 'ติดตาม Service Plan',
    shortLabel: 'Service Plan',
    colorHex: '#0284C7',
    textClass: 'text-[#0284C7]',
  },
  other: {
    label: 'กิจกรรม / อื่นๆ',
    shortLabel: 'อื่นๆ',
    colorHex: '#475569',
    textClass: 'text-slate-600',
  },
};

export function getLocalTodayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getDaysUntilEvent(eventDate: string, todayIso = getLocalTodayIso()): number {
  const target = new Date(`${eventDate}T00:00:00`);
  const today = new Date(`${todayIso}T00:00:00`);
  if (Number.isNaN(target.getTime()) || Number.isNaN(today.getTime())) return 999;
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

export function isEventDueSoon(event: CalendarEventRecord, todayIso = getLocalTodayIso()): boolean {
  if (event.status !== 'upcoming') return false;
  const days = getDaysUntilEvent(event.eventDate, todayIso);
  return days <= event.remindDaysBefore && days >= -7;
}

export function formatCountdownTh(eventDate: string, todayIso = getLocalTodayIso()): string {
  const days = getDaysUntilEvent(eventDate, todayIso);
  if (days === 0) return 'วันนี้';
  if (days === 1) return 'พรุ่งนี้';
  if (days > 1) return `อีก ${days} วัน`;
  return `เลยกำหนด ${Math.abs(days)} วัน`;
}

export function buildMonthlyStandardEvents(
  year: number,
  monthZeroIdx: number
): Array<Omit<CalendarEventRecord, 'id' | 'ownerId' | 'createdAtMs'>> {
  const fmt = (day: number) => {
    const maxDay = new Date(year, monthZeroIdx + 1, 0).getDate();
    const clamped = Math.min(maxDay, Math.max(1, day));
    return `${year}-${String(monthZeroIdx + 1).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
  };
  return [
    {
      title: 'กำหนดส่งแฟ้มข้อมูล 43 แฟ้มขึ้นระบบ HDC',
      category: 'report_deadline',
      eventDate: fmt(5),
      eventTime: '16:30',
      location: 'ระบบ HDC จังหวัดสระบุรี',
      responsibleUnit: 'ทุกหน่วยบริการ (7 แห่ง)',
      remindDaysBefore: 3,
      status: 'upcoming',
      notes: 'ตรวจสอบความครบถ้วนของข้อมูล DM/HT และแฟ้ม Chronic ก่อนปิดรอบ',
    },
    {
      title: 'ทบทวนตัวชี้วัด Service Plan 4 สาขา (NCD/CKD/CVD/มะเร็ง)',
      category: 'service_plan',
      eventDate: fmt(15),
      eventTime: '13:30',
      location: 'ห้องประชุม รพ.ดอนพุด',
      responsibleUnit: 'ทีม NCD Clinic Plus & รพ.สต.',
      remindDaysBefore: 3,
      status: 'upcoming',
      notes: 'เตรียมตัวเลขตรวจเท้า DM, CKD Stage 3-4 และ FIT Test ลำไส้ใหญ่',
    },
    {
      title: 'สรุปรายงานตัวชี้วัด NCDs ประจำเดือน (PDF / Excel)',
      category: 'report_deadline',
      eventDate: fmt(20),
      eventTime: '16:00',
      location: 'ระบบ Dashboard คปสอ. ดอนพุด',
      responsibleUnit: 'ผู้รับผิดชอบงาน NCDs อำเภอ',
      remindDaysBefore: 3,
      status: 'upcoming',
      notes: 'ซิงค์ HDC Open Data ล่าสุดและจัดทำไฟล์สรุปนำเสนอที่ประชุม',
    },
    {
      title: 'ประชุม คปสอ. ดอนพุด ประจำเดือน',
      category: 'meeting',
      eventDate: fmt(25),
      eventTime: '09:00',
      location: 'ห้องประชุมใหญ่ รพ.ดอนพุด',
      responsibleUnit: 'คณะกรรมการ คปสอ. ดอนพุด',
      remindDaysBefore: 5,
      status: 'upcoming',
      notes: 'วาระติดตามผลงาน NCDs 7 หน่วยบริการ และแผนเร่งรัดตัวชี้วัดต่ำกว่าเกณฑ์',
    },
  ];
}

export function buildCalendarReminderTelegramMessage(
  events: CalendarEventRecord[],
  districtName = 'คปสอ. ดอนพุด'
): string {
  const todayIso = getLocalTodayIso();
  const lines = events.map((ev) => {
    const countdown = formatCountdownTh(ev.eventDate, todayIso);
    const meta = CALENDAR_CATEGORY_META[ev.category];
    const timePart = ev.eventTime ? ` เวลา ${ev.eventTime} น.` : '';
    const locPart = ev.location ? ` · ${ev.location}` : '';
    return `• [${meta.shortLabel}] ${ev.title}\n  วันที่ ${formatThaiDate(ev.eventDate)}${timePart} (${countdown})${locPart}`;
  });

  return [
    `📅 แจ้งเตือนกำหนดการล่วงหน้า — ${districtName}`,
    `พบกำหนดการสำคัญที่ต้องเตรียมตัว ${events.length} รายการ:`,
    ...lines,
  ].join('\n');
}

// ---------- Remediation Action Plans ----------

export type ActionPlanPriority = 'high' | 'medium' | 'low';
export type ActionPlanStatus = 'open' | 'in_progress' | 'done' | 'cancelled';

export interface ActionPlanRecord {
  id: string;
  ownerId: string;
  hospcode: string;
  unitName: string;
  kpiCode: string;
  kpiTitle: string;
  currentRate: number;
  targetPass: number;
  gapCount: number;
  direction?: KpiDirection;
  unitLabel?: string;
  title: string;
  ownerName?: string;
  dueDate: string; // YYYY-MM-DD
  priority: ActionPlanPriority;
  status: ActionPlanStatus;
  fiscalYear: string;
  notes?: string;
  linkedEventId?: string;
  completedAt?: string;
  telegramSentAt?: string;
  createdAtMs?: number;
}

export const ACTION_PLAN_STATUS_META: Record<
  ActionPlanStatus,
  { label: string; textClass: string; bgClass: string; borderClass: string }
> = {
  open: {
    label: 'รอดำเนินการ',
    textClass: 'text-[#B91C1C]',
    bgClass: 'bg-[#FEF2F2]',
    borderClass: 'border-[#FECACA]',
  },
  in_progress: {
    label: 'กำลังดำเนินการ',
    textClass: 'text-[#B45309]',
    bgClass: 'bg-[#FFFBEB]',
    borderClass: 'border-[#FDE68A]',
  },
  done: {
    label: 'เสร็จสิ้น',
    textClass: 'text-[#15803D]',
    bgClass: 'bg-[#F0FDF4]',
    borderClass: 'border-[#BBF7D0]',
  },
  cancelled: {
    label: 'ยกเลิก',
    textClass: 'text-slate-600',
    bgClass: 'bg-slate-50',
    borderClass: 'border-slate-200',
  },
};

export const ACTION_PLAN_PRIORITY_META: Record<
  ActionPlanPriority,
  { label: string; textClass: string; bgClass: string; borderClass: string }
> = {
  high: {
    label: 'เร่งด่วนมาก',
    textClass: 'text-[#B91C1C]',
    bgClass: 'bg-[#FEF2F2]',
    borderClass: 'border-[#FECACA]',
  },
  medium: {
    label: 'ปานกลาง',
    textClass: 'text-[#B45309]',
    bgClass: 'bg-[#FFFBEB]',
    borderClass: 'border-[#FDE68A]',
  },
  low: {
    label: 'ติดตามปกติ',
    textClass: 'text-slate-700',
    bgClass: 'bg-slate-50',
    borderClass: 'border-slate-200',
  },
};

export interface BelowTargetCandidate {
  key: string; // `${hospcode}__${kpiCode}`
  hospcode: string;
  unitName: string;
  shortUnitName: string;
  kpiCode: string;
  kpiTitle: string;
  kpiShortLabel: string;
  kpiGroup: KpiGroup;
  direction: KpiDirection;
  unitLabel: string;
  currentRate: number;
  targetPass: number;
  gapRate: number;
  gapCount: number;
  status: 'below' | 'warn';
  suggestedPriority: ActionPlanPriority;
  suggestedTitle: string;
  fiscalYear: string;
  alreadyTracked: boolean;
}

export function extractBelowTargetCandidates(
  kpis: KpiTargetRecord[],
  snapshot: NcdSnapshotRecord | null,
  existingPlans: ActionPlanRecord[],
  includeWarn = false
): BelowTargetCandidate[] {
  if (!snapshot) return [];

  const activeKeys = new Set(
    existingPlans
      .filter((p) => p.status === 'open' || p.status === 'in_progress')
      .map((p) => `${p.hospcode}__${p.kpiCode}`)
  );

  const out: BelowTargetCandidate[] = [];
  for (const unit of snapshot.unitSummaries) {
    const unitMeta = DON_PHUT_UNITS.find((u) => u.hospcode === unit.hospcode);
    for (const kpi of kpis) {
      const metric = unit.metrics[kpi.code];
      if (!metric) continue;
      const st = evaluateKpiStatus(metric.rate, kpi.targetPass, kpi.targetWarn, kpi.direction);
      if (st === 'pass') continue;
      if (st === 'warn' && !includeWarn) continue;

      const gapInfo = computeKpiGapInfo(metric, kpi);
      const gapRate =
        kpi.direction === 'higher_better'
          ? Math.max(0, Number((kpi.targetPass - metric.rate).toFixed(2)))
          : Math.max(0, Number((metric.rate - kpi.targetPass).toFixed(2)));
      const gapCount = Math.max(0, Math.round(gapInfo?.neededCount ?? 0));

      const suggestedPriority: ActionPlanPriority =
        st === 'below' && (gapRate >= 12 || gapCount >= 40)
          ? 'high'
          : st === 'below'
            ? 'medium'
            : 'low';

      const actionVerb =
        kpi.direction === 'higher_better'
          ? gapCount > 0
            ? `เร่งติดตาม/คัดกรองเพิ่ม ${gapCount.toLocaleString('th-TH')} ราย`
            : `เร่งยกระดับผลงานให้ถึงเกณฑ์ ${kpi.targetPass}${kpi.unit}`
          : `ทบทวนและควบคุมให้อยู่ไม่เกิน ${kpi.targetPass}${kpi.unit}`;

      out.push({
        key: `${unit.hospcode}__${kpi.code}`,
        hospcode: unit.hospcode,
        unitName: unit.name,
        shortUnitName: unitMeta?.shortName || unit.name,
        kpiCode: kpi.code,
        kpiTitle: kpi.titleTh,
        kpiShortLabel: kpi.shortLabel,
        kpiGroup: kpi.group,
        direction: kpi.direction,
        unitLabel: kpi.unit,
        currentRate: Number(metric.rate.toFixed(2)),
        targetPass: kpi.targetPass,
        gapRate,
        gapCount,
        status: st,
        suggestedPriority,
        suggestedTitle: `${actionVerb} — ${kpi.shortLabel}`.slice(0, 180),
        fiscalYear: snapshot.fiscalYear,
        alreadyTracked: activeKeys.has(`${unit.hospcode}__${kpi.code}`),
      });
    }
  }

  return out.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'below' ? -1 : 1;
    if (b.gapRate !== a.gapRate) return b.gapRate - a.gapRate;
    return b.gapCount - a.gapCount;
  });
}

export function buildActionPlanTelegramMessage(
  plans: ActionPlanRecord[],
  districtName = 'คปสอ. ดอนพุด'
): string {
  const todayIso = getLocalTodayIso();
  const lines = plans.slice(0, 15).map((p) => {
    const pr = ACTION_PLAN_PRIORITY_META[p.priority].label;
    const st = ACTION_PLAN_STATUS_META[p.status].label;
    const countdown = formatCountdownTh(p.dueDate, todayIso);
    const gapPart = p.gapCount > 0 ? ` (ขาด ${p.gapCount.toLocaleString('th-TH')} ราย)` : '';
    return `• [${pr}] ${p.unitName} — ${p.title}\n  ตัวชี้วัด: ${p.kpiTitle} (${p.currentRate}% / เป้า ${p.targetPass}%)${gapPart}\n  กำหนด: ${formatThaiDate(p.dueDate)} (${countdown}) · สถานะ: ${st}`;
  });
  return [
    `🛠️ ติดตามแผนแก้ไขตัวชี้วัดตกเกณฑ์ — ${districtName}`,
    `สรุปรายการเร่งรัด ${plans.length} งาน:`,
    ...lines,
  ].join('\n');
}

// ---------- Executive Meeting Minutes & Resolutions ----------

export type MeetingMinuteStatus = 'draft' | 'approved';

export interface MeetingResolutionItem {
  id: string;
  text: string;
  hospcode: string;
  unitName: string;
  kpiCode: string;
  ownerName: string;
  dueDate: string; // YYYY-MM-DD
  linkedPlanId?: string;
}

export interface MeetingMinuteRecord {
  id: string;
  ownerId: string;
  meetingDate: string; // YYYY-MM-DD
  title: string;
  fiscalYear: string;
  chairperson?: string;
  location?: string;
  attendees?: string;
  summary: string;
  resolutions: MeetingResolutionItem[];
  status: MeetingMinuteStatus;
  createdAtMs?: number;
}

// ---------- Data Quality & Anomaly Audit ----------

export type DataQualitySeverity = 'critical' | 'warning';
export type DataQualityKind = 'missing_unit' | 'missing_kpi' | 'zero_target' | 'out_of_range' | 'sharp_drop';

export interface DataQualityIssue {
  id: string;
  severity: DataQualitySeverity;
  kind: DataQualityKind;
  hospcode: string;
  unitName: string;
  kpiCode?: string;
  kpiLabel?: string;
  message: string;
}

export function analyzeDataQuality(
  kpis: KpiTargetRecord[],
  latestSnapshot: NcdSnapshotRecord | null,
  prevSnapshot: NcdSnapshotRecord | null
): DataQualityIssue[] {
  if (!latestSnapshot) return [];
  const issues: DataQualityIssue[] = [];

  const presentCodes = new Set(latestSnapshot.unitSummaries.map((u) => u.hospcode));
  for (const unit of DON_PHUT_UNITS) {
    if (!presentCodes.has(unit.hospcode)) {
      issues.push({
        id: `missing_unit_${unit.hospcode}`,
        severity: 'critical',
        kind: 'missing_unit',
        hospcode: unit.hospcode,
        unitName: unit.shortName,
        message: `${unit.shortName} ยังไม่มีข้อมูลในรอบ ${latestSnapshot.periodLabel}`,
      });
    }
  }

  for (const unit of latestSnapshot.unitSummaries) {
    const unitMeta = DON_PHUT_UNITS.find((u) => u.hospcode === unit.hospcode);
    const shortName = unitMeta?.shortName || unit.name;
    const prevUnit = prevSnapshot?.unitSummaries.find((p) => p.hospcode === unit.hospcode);

    for (const kpi of kpis) {
      const m = unit.metrics[kpi.code];
      if (!m) {
        issues.push({
          id: `missing_${unit.hospcode}_${kpi.code}`,
          severity: 'warning',
          kind: 'missing_kpi',
          hospcode: unit.hospcode,
          unitName: shortName,
          kpiCode: kpi.code,
          kpiLabel: kpi.shortLabel,
          message: `ขาดข้อมูลตัวชี้วัด "${kpi.shortLabel}"`,
        });
        continue;
      }

      if (m.rate < 0 || (kpi.unit === '%' && m.rate > 100.5)) {
        issues.push({
          id: `range_${unit.hospcode}_${kpi.code}`,
          severity: 'critical',
          kind: 'out_of_range',
          hospcode: unit.hospcode,
          unitName: shortName,
          kpiCode: kpi.code,
          kpiLabel: kpi.shortLabel,
          message: `ค่า "${kpi.shortLabel}" ผิดปกติ (${m.rate.toFixed(1)}${kpi.unit}) เกินขอบเขต 0–100%`,
        });
      } else if (m.targetPop === 0 && m.resultCount === 0 && m.rate === 0) {
        issues.push({
          id: `zero_${unit.hospcode}_${kpi.code}`,
          severity: 'warning',
          kind: 'zero_target',
          hospcode: unit.hospcode,
          unitName: shortName,
          kpiCode: kpi.code,
          kpiLabel: kpi.shortLabel,
          message: `"${kpi.shortLabel}" มีกลุ่มเป้าหมายและผลงานเป็น 0`,
        });
      }

      const prevM = prevUnit?.metrics[kpi.code];
      if (prevM && kpi.unit === '%') {
        const delta = m.rate - prevM.rate;
        const worsened =
          kpi.direction === 'higher_better' ? delta <= -15 : delta >= 15;
        if (worsened) {
          issues.push({
            id: `drop_${unit.hospcode}_${kpi.code}`,
            severity: 'warning',
            kind: 'sharp_drop',
            hospcode: unit.hospcode,
            unitName: shortName,
            kpiCode: kpi.code,
            kpiLabel: kpi.shortLabel,
            message: `"${kpi.shortLabel}" เปลี่ยนแปลงแรงจากรอบก่อน (${prevM.rate.toFixed(1)}% → ${m.rate.toFixed(1)}%)`,
          });
        }
      }
    }
  }

  return issues.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1));
}

// ---------- Thai Public Health Fiscal Quarter Helpers (Oct–Sep) ----------

export type FiscalQuarterKey = 'Q1' | 'Q2' | 'Q3' | 'Q4';

export const THAI_FISCAL_QUARTERS: Array<{
  key: FiscalQuarterKey;
  labelTh: string;
  monthsLabel: string;
  cumulativePct: number; // share of annual target expected by end of quarter
}> = [
  { key: 'Q1', labelTh: 'ไตรมาส 1 (Q1)', monthsLabel: 'ต.ค. – ธ.ค.', cumulativePct: 0.25 },
  { key: 'Q2', labelTh: 'ไตรมาส 2 (Q2)', monthsLabel: 'ม.ค. – มี.ค.', cumulativePct: 0.5 },
  { key: 'Q3', labelTh: 'ไตรมาส 3 (Q3)', monthsLabel: 'เม.ย. – มิ.ย.', cumulativePct: 0.75 },
  { key: 'Q4', labelTh: 'ไตรมาส 4 (Q4)', monthsLabel: 'ก.ค. – ก.ย.', cumulativePct: 1.0 },
];

export function getThaiFiscalQuarter(dateIso: string): FiscalQuarterKey {
  const parts = dateIso.split('-');
  const month = Number(parts[1] || 1);
  if (month >= 10 && month <= 12) return 'Q1';
  if (month >= 1 && month <= 3) return 'Q2';
  if (month >= 4 && month <= 6) return 'Q3';
  return 'Q4';
}

export function getCumulativeQuarterTarget(
  targetPass: number,
  direction: KpiDirection,
  quarter: FiscalQuarterKey,
  kpiGroup: KpiGroup
): number {
  if (direction === 'lower_better') return targetPass;
  // Control rates (HbA1c, BP, CKD stage) stay evaluated against full quality threshold each quarter;
  // coverage/screening KPIs accumulate linearly 25/50/75/100% across Q1-Q4.
  if (kpiGroup === 'control' || kpiGroup === 'sp_ckd') return targetPass;
  const qMeta = THAI_FISCAL_QUARTERS.find((q) => q.key === quarter);
  const factor = qMeta ? qMeta.cumulativePct : 1;
  return Number((targetPass * factor).toFixed(1));
}

// ---------- Saraburi Province 13 Amphurs (MOPH Changwat Code 19) ----------

export const SARABURI_AMPHURS: Array<{ amphurCode: string; amphurName: string }> = [
  { amphurCode: '1901', amphurName: 'อ.เมืองสระบุรี' },
  { amphurCode: '1902', amphurName: 'อ.แก่งคอย' },
  { amphurCode: '1903', amphurName: 'อ.หนองแค' },
  { amphurCode: '1904', amphurName: 'อ.วิหารแดง' },
  { amphurCode: '1905', amphurName: 'อ.หนองแซง' },
  { amphurCode: '1906', amphurName: 'อ.บ้านหมอ' },
  { amphurCode: '1907', amphurName: 'อ.ดอนพุด' },
  { amphurCode: '1908', amphurName: 'อ.หนองโดน' },
  { amphurCode: '1909', amphurName: 'อ.พระพุทธบาท' },
  { amphurCode: '1910', amphurName: 'อ.เสาไห้' },
  { amphurCode: '1911', amphurName: 'อ.มวกเหล็ก' },
  { amphurCode: '1912', amphurName: 'อ.วังม่วง' },
  { amphurCode: '1913', amphurName: 'อ.เฉลิมพระเกียรติ' },
];

export type MetricSubmissionStatus = 'pending' | 'approved' | 'rejected';

export interface MetricSubmissionRecord {
  id: string;
  ownerId: string;
  submitterName: string;
  submitterEmail?: string;
  hospcode: string;
  unitName: string;
  fiscalYear: string;
  kpiCode: string;
  kpiTitle: string;
  targetPop: number;
  resultCount: number;
  rate: number;
  note?: string;
  status: MetricSubmissionStatus;
  reviewNote?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  createdAtMs?: number;
}

export function buildAmphurSummaries(
  amphurMetrics: Record<string, Record<string, MetricValue>> | undefined,
  prevAmphurs: AmphurBenchmarkSummary[] | undefined
): AmphurBenchmarkSummary[] | undefined {
  const hasFresh = Boolean(amphurMetrics && Object.keys(amphurMetrics).length > 0);
  const hasPrev = Boolean(prevAmphurs && prevAmphurs.length > 0);
  if (!hasFresh && !hasPrev) return undefined;

  const prevMap = new Map<string, AmphurBenchmarkSummary>(
    (prevAmphurs || []).map((a) => [a.amphurCode, a])
  );
  const knownCodes = new Set(SARABURI_AMPHURS.map((a) => a.amphurCode));
  const extraCodes = Object.keys(amphurMetrics || {}).filter((c) => !knownCodes.has(c));

  const out: AmphurBenchmarkSummary[] = SARABURI_AMPHURS.map((a) => ({
    amphurCode: a.amphurCode,
    amphurName: a.amphurName,
    metrics: {
      ...(prevMap.get(a.amphurCode)?.metrics || {}),
      ...(amphurMetrics?.[a.amphurCode] || {}),
    },
  }));

  for (const code of extraCodes) {
    out.push({
      amphurCode: code,
      amphurName: prevMap.get(code)?.amphurName || `อ.${code}`,
      metrics: {
        ...(prevMap.get(code)?.metrics || {}),
        ...(amphurMetrics?.[code] || {}),
      },
    });
  }

  return out.slice(0, 30);
}
