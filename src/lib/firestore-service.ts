import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  buildStarterBaselineSnapshots,
  DEFAULT_APP_SETTING,
  DEFAULT_KPI_DEFINITIONS,
  DEFAULT_SERVICE_PLAN_KPI_DEFINITIONS,
  type AppSettingRecord,
  type KpiTargetRecord,
  type NcdSnapshotRecord,
  type SyncLogRecord,
  type WeeklyReportRecord,
} from './ncd-domain';

const ADMIN_EMAIL = 'banree01747@gmail.com';

function safeIdPrefix(uid: string): string {
  return uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'user';
}

function toTimestampMs(val: unknown): number | undefined {
  if (!val) return undefined;
  if (typeof val === 'object' && val !== null && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return undefined;
}

export async function ensureUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const role = user.email === ADMIN_EMAIL && user.emailVerified ? 'admin' : 'officer';
      await setDoc(ref, {
        uid: user.uid,
        displayName: (user.displayName || user.email?.split('@')[0] || 'เจ้าหน้าที่ NCDs').slice(0, 120),
        email: (user.email || '').slice(0, 200),
        organization: 'คปสอ. ดอนพุด จ.สระบุรี',
        role,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadAllWorkspaceData(uid: string): Promise<{
  kpis: KpiTargetRecord[];
  snapshots: NcdSnapshotRecord[];
  reports: WeeklyReportRecord[];
  syncLogs: SyncLogRecord[];
  settings: AppSettingRecord | null;
}> {
  // Fetch KPI targets
  const kpiPath = 'kpiTargets';
  let kpis: KpiTargetRecord[] = [];
  try {
    const q = query(collection(db, kpiPath), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    kpis = snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<KpiTargetRecord, 'id'>) }))
      .sort((a, b) => a.displayOrder - b.displayOrder);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, kpiPath);
  }

  // Fetch snapshots
  const snapPath = 'snapshots';
  let snapshots: NcdSnapshotRecord[] = [];
  try {
    const q = query(collection(db, snapPath), where('ownerId', '==', uid), limit(40));
    const snap = await getDocs(q);
    snapshots = snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: data.ownerId,
          snapshotDate: data.snapshotDate,
          fiscalYear: data.fiscalYear,
          periodLabel: data.periodLabel,
          source: data.source,
          sourceLabel: data.sourceLabel,
          districtMetrics: data.districtMetrics || {},
          unitSummaries: data.unitSummaries || [],
          note: data.note,
          createdAtMs: toTimestampMs(data.createdAt),
        } as NcdSnapshotRecord;
      })
      .sort((a, b) => b.snapshotDate.localeCompare(a.snapshotDate));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, snapPath);
  }

  // Fetch weekly reports
  const reportPath = 'weeklyReports';
  let reports: WeeklyReportRecord[] = [];
  try {
    const q = query(collection(db, reportPath), where('ownerId', '==', uid), limit(25));
    const snap = await getDocs(q);
    reports = snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: data.ownerId,
          weekLabel: data.weekLabel,
          snapshotId: data.snapshotId,
          prevSnapshotId: data.prevSnapshotId,
          headlineTh: data.headlineTh,
          summaryTh: data.summaryTh,
          strengths: data.strengths || [],
          urgentUnits: data.urgentUnits || [],
          actionPlan: data.actionPlan || [],
          wowHighlights: data.wowHighlights || [],
          generatedBy: data.generatedBy,
          telegramSent: Boolean(data.telegramSent),
          telegramSentAt: data.telegramSentAt,
          createdAtMs: toTimestampMs(data.createdAt),
        } as WeeklyReportRecord;
      })
      .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, reportPath);
  }

  // Fetch sync logs
  const logPath = 'syncLogs';
  let syncLogs: SyncLogRecord[] = [];
  try {
    const q = query(collection(db, logPath), where('ownerId', '==', uid), limit(30));
    const snap = await getDocs(q);
    syncLogs = snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: data.ownerId,
          source: data.source,
          status: data.status,
          endpointUrl: data.endpointUrl,
          tablesChecked: data.tablesChecked,
          recordsUpdated: data.recordsUpdated,
          message: data.message,
          createdAtMs: toTimestampMs(data.createdAt),
        } as SyncLogRecord;
      })
      .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, logPath);
  }

  // Fetch settings
  const settingId = `setting_${safeIdPrefix(uid)}`;
  const settingPath = `settings/${settingId}`;
  let settings: AppSettingRecord | null = null;
  try {
    const sDoc = await getDoc(doc(db, 'settings', settingId));
    if (sDoc.exists()) {
      const data = sDoc.data();
      settings = {
        id: sDoc.id,
        ownerId: data.ownerId,
        districtName: data.districtName,
        provinceName: data.provinceName,
        changwatCode: data.changwatCode,
        amphurCode: data.amphurCode,
        healthRegion: data.healthRegion,
        hdcBaseUrl: data.hdcBaseUrl,
        fiscalYear: data.fiscalYear,
        autoSyncEnabled: Boolean(data.autoSyncEnabled),
        autoSyncHour: Number(data.autoSyncHour ?? 7),
        telegramEnabled: Boolean(data.telegramEnabled),
        telegramChatId: data.telegramChatId || '',
        alertOnBelowTarget: Boolean(data.alertOnBelowTarget),
        alertWeeklyDigest: Boolean(data.alertWeeklyDigest),
        customEndpoints: data.customEndpoints || {},
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, settingPath);
  }

  return { kpis, snapshots, reports, syncLogs, settings };
}

export async function initializeDefaultKpisAndSettings(uid: string): Promise<void> {
  const prefix = safeIdPrefix(uid);
  const settingId = `setting_${prefix}`;

  try {
    const batch = writeBatch(db);
    const allDefs = [...DEFAULT_KPI_DEFINITIONS, ...DEFAULT_SERVICE_PLAN_KPI_DEFINITIONS];
    for (const def of allDefs) {
      const docId = `${prefix}_${def.code}`;
      batch.set(doc(db, 'kpiTargets', docId), {
        ownerId: uid,
        code: def.code,
        titleTh: def.titleTh.slice(0, 200),
        shortLabel: def.shortLabel.slice(0, 80),
        group: def.group,
        hdcTable: def.hdcTable.slice(0, 80),
        unit: def.unit.slice(0, 40),
        direction: def.direction,
        targetPass: def.targetPass,
        targetWarn: def.targetWarn,
        descriptionTh: (def.descriptionTh || '').slice(0, 500),
        displayOrder: def.displayOrder,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'settings', settingId), {
      ownerId: uid,
      ...DEFAULT_APP_SETTING,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'kpiTargets/settings');
  }
}

export async function initializeMissingServicePlanKpis(
  uid: string,
  existingKpis: KpiTargetRecord[]
): Promise<boolean> {
  const existingCodes = new Set(existingKpis.map((k) => k.code));
  const missing = DEFAULT_SERVICE_PLAN_KPI_DEFINITIONS.filter((d) => !existingCodes.has(d.code));
  if (missing.length === 0) return false;

  const prefix = safeIdPrefix(uid);
  try {
    const batch = writeBatch(db);
    for (const def of missing) {
      const docId = `${prefix}_${def.code}`;
      batch.set(doc(db, 'kpiTargets', docId), {
        ownerId: uid,
        code: def.code,
        titleTh: def.titleTh.slice(0, 200),
        shortLabel: def.shortLabel.slice(0, 80),
        group: def.group,
        hdcTable: def.hdcTable.slice(0, 80),
        unit: def.unit.slice(0, 40),
        direction: def.direction,
        targetPass: def.targetPass,
        targetWarn: def.targetWarn,
        descriptionTh: (def.descriptionTh || '').slice(0, 500),
        displayOrder: def.displayOrder,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'kpiTargets');
    return false;
  }
}

export async function seedBaselineSnapshotsExplicit(uid: string): Promise<void> {
  const prefix = safeIdPrefix(uid);
  const baselines = buildStarterBaselineSnapshots();
  try {
    const batch = writeBatch(db);
    for (const item of baselines) {
      const docId = `${prefix}_${item.id}`;
      batch.set(doc(db, 'snapshots', docId), {
        ownerId: uid,
        snapshotDate: item.snapshotDate,
        fiscalYear: item.fiscalYear,
        periodLabel: item.periodLabel.slice(0, 80),
        source: 'baseline_seed',
        sourceLabel: 'ข้อมูลฐานตัวอย่าง (ทดสอบระบบ)',
        districtMetrics: item.districtMetrics,
        unitSummaries: item.unitSummaries,
        note: item.note.slice(0, 500),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const logId = `${prefix}_seed_${Date.now()}`;
    batch.set(doc(db, 'syncLogs', logId), {
      ownerId: uid,
      source: 'baseline_seed',
      status: 'success',
      endpointUrl: '',
      tablesChecked: 10,
      recordsUpdated: 28,
      message: 'สร้างชุดข้อมูลฐานตัวอย่าง 4 สัปดาห์ (7 หน่วยบริการ คปสอ. ดอนพุด) เพื่อเริ่มต้นใช้งานและทดสอบกราฟ/รายงาน',
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'snapshots');
  }
}

export async function updateKpiTarget(
  kpiId: string,
  payload: {
    targetPass: number;
    targetWarn: number;
    direction: 'higher_better' | 'lower_better';
    hdcTable: string;
  }
): Promise<void> {
  const path = `kpiTargets/${kpiId}`;
  try {
    await updateDoc(doc(db, 'kpiTargets', kpiId), {
      targetPass: Number(payload.targetPass),
      targetWarn: Number(payload.targetWarn),
      direction: payload.direction,
      hdcTable: payload.hdcTable.slice(0, 80),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveAppSettings(
  uid: string,
  settingId: string,
  payload: Omit<AppSettingRecord, 'id' | 'ownerId'>
): Promise<void> {
  const path = `settings/${settingId}`;
  try {
    const ref = doc(db, 'settings', settingId);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        districtName: payload.districtName.slice(0, 120),
        provinceName: payload.provinceName.slice(0, 80),
        changwatCode: payload.changwatCode,
        amphurCode: payload.amphurCode,
        healthRegion: payload.healthRegion,
        hdcBaseUrl: payload.hdcBaseUrl.slice(0, 300),
        fiscalYear: payload.fiscalYear.slice(0, 10),
        autoSyncEnabled: payload.autoSyncEnabled,
        autoSyncHour: payload.autoSyncHour,
        telegramEnabled: payload.telegramEnabled,
        telegramChatId: payload.telegramChatId.slice(0, 64),
        alertOnBelowTarget: payload.alertOnBelowTarget,
        alertWeeklyDigest: payload.alertWeeklyDigest,
        customEndpoints: payload.customEndpoints || {},
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function createSnapshotRecord(
  uid: string,
  data: Omit<NcdSnapshotRecord, 'id' | 'ownerId' | 'createdAtMs'>
): Promise<string> {
  const docId = `${safeIdPrefix(uid)}_snap_${Date.now()}`;
  const path = `snapshots/${docId}`;
  try {
    await setDoc(doc(db, 'snapshots', docId), {
      ownerId: uid,
      snapshotDate: data.snapshotDate,
      fiscalYear: data.fiscalYear.slice(0, 10),
      periodLabel: data.periodLabel.slice(0, 80),
      source: data.source,
      sourceLabel: data.sourceLabel.slice(0, 160),
      districtMetrics: data.districtMetrics,
      unitSummaries: data.unitSummaries.slice(0, 20),
      note: (data.note || '').slice(0, 500),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSnapshotMetrics(
  snapshotId: string,
  data: Pick<
    NcdSnapshotRecord,
    'periodLabel' | 'sourceLabel' | 'districtMetrics' | 'unitSummaries' | 'note'
  >
): Promise<void> {
  const path = `snapshots/${snapshotId}`;
  try {
    await updateDoc(doc(db, 'snapshots', snapshotId), {
      periodLabel: data.periodLabel.slice(0, 80),
      sourceLabel: data.sourceLabel.slice(0, 160),
      districtMetrics: data.districtMetrics,
      unitSummaries: data.unitSummaries.slice(0, 20),
      note: (data.note || '').slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function appendSyncLog(
  uid: string,
  data: Omit<SyncLogRecord, 'id' | 'ownerId' | 'createdAtMs'>
): Promise<void> {
  const docId = `${safeIdPrefix(uid)}_log_${Date.now()}`;
  const path = `syncLogs/${docId}`;
  try {
    await setDoc(doc(db, 'syncLogs', docId), {
      ownerId: uid,
      source: data.source,
      status: data.status,
      endpointUrl: (data.endpointUrl || '').slice(0, 300),
      tablesChecked: data.tablesChecked,
      recordsUpdated: data.recordsUpdated,
      message: data.message.slice(0, 1000),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveWeeklyReport(
  uid: string,
  data: Omit<WeeklyReportRecord, 'id' | 'ownerId' | 'createdAtMs'>
): Promise<string> {
  const docId = `${safeIdPrefix(uid)}_rep_${Date.now()}`;
  const path = `weeklyReports/${docId}`;
  try {
    await setDoc(doc(db, 'weeklyReports', docId), {
      ownerId: uid,
      weekLabel: data.weekLabel.slice(0, 100),
      snapshotId: data.snapshotId,
      prevSnapshotId: data.prevSnapshotId || '',
      headlineTh: (data.headlineTh || '').slice(0, 240),
      summaryTh: data.summaryTh.slice(0, 4000),
      strengths: data.strengths.slice(0, 10),
      urgentUnits: data.urgentUnits.slice(0, 10),
      actionPlan: data.actionPlan.slice(0, 10),
      wowHighlights: data.wowHighlights.slice(0, 20),
      generatedBy: data.generatedBy,
      telegramSent: data.telegramSent,
      telegramSentAt: data.telegramSentAt || '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function markReportTelegramSent(reportId: string): Promise<void> {
  const path = `weeklyReports/${reportId}`;
  try {
    await updateDoc(doc(db, 'weeklyReports', reportId), {
      telegramSent: true,
      telegramSentAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
