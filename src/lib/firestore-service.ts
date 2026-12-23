import {
  collection,
  deleteDoc,
  deleteField,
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
  computeDistrictMetricsFromUnits,
  DEFAULT_APP_SETTING,
  DEFAULT_KPI_DEFINITIONS,
  DEFAULT_SERVICE_PLAN_KPI_DEFINITIONS,
  DON_PHUT_UNITS,
  isServicePlanGroup,
  type ActionPlanRecord,
  type AmphurBenchmarkSummary,
  type AppSettingRecord,
  type CalendarEventRecord,
  type KpiGroup,
  type KpiTargetRecord,
  type MeetingMinuteRecord,
  type MeetingResolutionItem,
  type MetricSubmissionRecord,
  type MetricValue,
  type NcdSnapshotRecord,
  type SyncLogRecord,
  type UnitSnapshotSummary,
  type WeeklyReportRecord,
} from './ncd-domain';

export const ADMIN_EMAIL = 'banree01747@gmail.com';

export function isAdminAccount(user: { email?: string | null; emailVerified?: boolean } | null): boolean {
  return Boolean(user && user.email === ADMIN_EMAIL && user.emailVerified);
}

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

export interface UserProfileRecord {
  uid: string;
  displayName: string;
  email: string;
  organization: string;
  role: 'admin' | 'officer';
  unitHospcode?: string;
}

export async function ensureUserProfile(user: User): Promise<UserProfileRecord | null> {
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const role: 'admin' | 'officer' = isAdminAccount(user) ? 'admin' : 'officer';
      const displayName = (user.displayName || user.email?.split('@')[0] || 'เจ้าหน้าที่ NCDs').slice(0, 120);
      const email = (user.email || '').slice(0, 200);
      const organization = 'คปสอ. ดอนพุด จ.สระบุรี';
      await setDoc(ref, {
        uid: user.uid,
        displayName,
        email,
        organization,
        role,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { uid: user.uid, displayName, email, organization, role };
    }
    const data = snap.data();
    return {
      uid: user.uid,
      displayName: String(data.displayName || user.displayName || 'เจ้าหน้าที่ NCDs'),
      email: String(data.email || user.email || ''),
      organization: String(data.organization || 'คปสอ. ดอนพุด จ.สระบุรี'),
      role: data.role === 'admin' ? 'admin' : 'officer',
      unitHospcode: typeof data.unitHospcode === 'string' && data.unitHospcode.trim() ? data.unitHospcode.trim() : undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    return null;
  }
}

export async function assignUserUnitHospcode(uid: string, hospcode: string): Promise<void> {
  const cleanCode = hospcode.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16);
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      unitHospcode: cleanCode,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminUpdateUserUnitHospcode(
  targetUid: string,
  hospcode: string | null
): Promise<void> {
  const path = `users/${targetUid}`;
  try {
    const cleanCode = hospcode ? hospcode.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) : '';
    await updateDoc(doc(db, 'users', targetUid), {
      unitHospcode: cleanCode ? cleanCode : deleteField(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadAllWorkspaceData(
  uid: string,
  isAdminUser = true
): Promise<{
  kpis: KpiTargetRecord[];
  snapshots: NcdSnapshotRecord[];
  reports: WeeklyReportRecord[];
  syncLogs: SyncLogRecord[];
  settings: AppSettingRecord | null;
  calendarEvents: CalendarEventRecord[];
  actionPlans: ActionPlanRecord[];
  meetingMinutes: MeetingMinuteRecord[];
  metricSubmissions: MetricSubmissionRecord[];
  teamUsers: UserProfileRecord[];
}> {
  // Fetch KPI targets (shared district read-only for verified team members)
  const kpiPath = 'kpiTargets';
  let kpis: KpiTargetRecord[] = [];
  try {
    const q = query(collection(db, kpiPath), where('ownerId', '>=', ''), limit(60));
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
    const q = query(collection(db, snapPath), where('ownerId', '>=', ''), limit(60));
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
          provinceMetrics:
            data.provinceMetrics && typeof data.provinceMetrics === 'object'
              ? (data.provinceMetrics as Record<string, MetricValue>)
              : undefined,
          amphurSummaries: Array.isArray(data.amphurSummaries)
            ? (data.amphurSummaries as AmphurBenchmarkSummary[])
            : undefined,
          note: data.note,
          archived: Boolean(data.archived),
          archivedAt: typeof data.archivedAt === 'string' && data.archivedAt ? data.archivedAt : undefined,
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
    const q = query(collection(db, reportPath), where('ownerId', '>=', ''), limit(30));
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

  // Fetch sync logs (admin/owner only)
  let syncLogs: SyncLogRecord[] = [];
  if (isAdminUser) {
    const logPath = 'syncLogs';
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
  }

  // Fetch settings (admin/owner only — protects Telegram Chat ID)
  let settings: AppSettingRecord | null = null;
  if (isAdminUser) {
    const settingId = `setting_${safeIdPrefix(uid)}`;
    const settingPath = `settings/${settingId}`;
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
  }

  // Fetch calendar events
  const calPath = 'calendarEvents';
  let calendarEvents: CalendarEventRecord[] = [];
  try {
    const q = query(collection(db, calPath), where('ownerId', '>=', ''), limit(150));
    const snap = await getDocs(q);
    calendarEvents = snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: data.ownerId,
          title: data.title,
          category: data.category,
          eventDate: data.eventDate,
          eventTime: data.eventTime || '',
          location: data.location || '',
          responsibleUnit: data.responsibleUnit || '',
          remindDaysBefore: Number(data.remindDaysBefore ?? 3),
          status: data.status,
          notes: data.notes || '',
          telegramSentAt: data.telegramSentAt || '',
          createdAtMs: toTimestampMs(data.createdAt),
        } as CalendarEventRecord;
      })
      .sort((a, b) => a.eventDate.localeCompare(b.eventDate) || (a.eventTime || '').localeCompare(b.eventTime || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, calPath);
  }

  // Fetch remediation action plans
  const planPath = 'actionPlans';
  let actionPlans: ActionPlanRecord[] = [];
  try {
    const q = query(collection(db, planPath), where('ownerId', '>=', ''), limit(150));
    const snap = await getDocs(q);
    actionPlans = snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: data.ownerId,
          hospcode: data.hospcode,
          unitName: data.unitName,
          kpiCode: data.kpiCode,
          kpiTitle: data.kpiTitle,
          currentRate: Number(data.currentRate ?? 0),
          targetPass: Number(data.targetPass ?? 0),
          gapCount: Number(data.gapCount ?? 0),
          direction: data.direction,
          unitLabel: data.unitLabel || '',
          title: data.title,
          ownerName: data.ownerName || '',
          dueDate: data.dueDate,
          priority: data.priority,
          status: data.status,
          fiscalYear: data.fiscalYear,
          notes: data.notes || '',
          linkedEventId: data.linkedEventId || '',
          completedAt: data.completedAt || '',
          telegramSentAt: data.telegramSentAt || '',
          createdAtMs: toTimestampMs(data.createdAt),
        } as ActionPlanRecord;
      })
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.unitName.localeCompare(b.unitName));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, planPath);
  }

  // Fetch executive meeting minutes
  const minPath = 'meetingMinutes';
  let meetingMinutes: MeetingMinuteRecord[] = [];
  try {
    const q = query(collection(db, minPath), where('ownerId', '>=', ''), limit(60));
    const snap = await getDocs(q);
    meetingMinutes = snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: data.ownerId,
          meetingDate: data.meetingDate,
          title: data.title,
          fiscalYear: data.fiscalYear,
          chairperson: data.chairperson || '',
          location: data.location || '',
          attendees: data.attendees || '',
          summary: data.summary || '',
          resolutions: Array.isArray(data.resolutions) ? (data.resolutions as MeetingResolutionItem[]) : [],
          status: data.status === 'approved' ? 'approved' : 'draft',
          createdAtMs: toTimestampMs(data.createdAt),
        } as MeetingMinuteRecord;
      })
      .sort((a, b) => b.meetingDate.localeCompare(a.meetingDate) || (b.createdAtMs || 0) - (a.createdAtMs || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, minPath);
  }

  // Fetch unit metric submissions (all for admin; own submissions only for officers)
  const subPath = 'metricSubmissions';
  let metricSubmissions: MetricSubmissionRecord[] = [];
  try {
    const q = isAdminUser
      ? query(collection(db, subPath), limit(150))
      : query(collection(db, subPath), where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    metricSubmissions = snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: data.ownerId,
          submitterName: data.submitterName || '',
          submitterEmail: data.submitterEmail || '',
          hospcode: data.hospcode,
          unitName: data.unitName || '',
          fiscalYear: data.fiscalYear,
          kpiCode: data.kpiCode,
          kpiTitle: data.kpiTitle || '',
          targetPop: Number(data.targetPop ?? 0),
          resultCount: Number(data.resultCount ?? 0),
          rate: Number(data.rate ?? 0),
          note: data.note || '',
          status:
            data.status === 'approved' || data.status === 'rejected' ? data.status : 'pending',
          reviewNote: data.reviewNote || '',
          reviewedBy: data.reviewedBy || '',
          reviewedAt: data.reviewedAt || '',
          createdAtMs: toTimestampMs(data.createdAt),
        } as MetricSubmissionRecord;
      })
      .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, subPath);
  }

  // Fetch team user profiles (admin only)
  let teamUsers: UserProfileRecord[] = [];
  if (isAdminUser) {
    const usersPath = 'users';
    try {
      const q = query(collection(db, usersPath), limit(100));
      const snap = await getDocs(q);
      teamUsers = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            uid: String(data.uid || d.id),
            displayName: String(data.displayName || 'เจ้าหน้าที่ NCDs'),
            email: String(data.email || ''),
            organization: String(data.organization || 'คปสอ. ดอนพุด จ.สระบุรี'),
            role: data.role === 'admin' ? 'admin' : 'officer',
            unitHospcode:
              typeof data.unitHospcode === 'string' && data.unitHospcode.trim()
                ? data.unitHospcode.trim()
                : undefined,
          } as UserProfileRecord;
        })
        .sort((a, b) => {
          if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
          return a.displayName.localeCompare(b.displayName);
        });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, usersPath);
    }
  }

  return {
    kpis,
    snapshots,
    reports,
    syncLogs,
    settings,
    calendarEvents,
    actionPlans,
    meetingMinutes,
    metricSubmissions,
    teamUsers,
  };
}

// Re-export helper so callers can derive linked event category consistently
export { isServicePlanGroup };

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
  const fySafe = data.fiscalYear.replace(/[^0-9]/g, '').slice(0, 6) || 'fy';
  const rand = Math.floor(Math.random() * 1000);
  const docId = `${safeIdPrefix(uid)}_snap_${fySafe}_${Date.now()}_${rand}`;
  const path = `snapshots/${docId}`;
  try {
    const payload: Record<string, unknown> = {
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
    };
    if (data.provinceMetrics && Object.keys(data.provinceMetrics).length > 0) {
      payload.provinceMetrics = data.provinceMetrics;
    }
    if (data.amphurSummaries && data.amphurSummaries.length > 0) {
      payload.amphurSummaries = data.amphurSummaries.slice(0, 30);
    }
    await setDoc(doc(db, 'snapshots', docId), payload);
    return docId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSnapshotMetrics(
  snapshotId: string,
  data: Pick<
    NcdSnapshotRecord,
    'periodLabel' | 'sourceLabel' | 'districtMetrics' | 'unitSummaries' | 'provinceMetrics' | 'amphurSummaries' | 'note'
  >
): Promise<void> {
  const path = `snapshots/${snapshotId}`;
  try {
    const payload: Record<string, unknown> = {
      periodLabel: data.periodLabel.slice(0, 80),
      sourceLabel: data.sourceLabel.slice(0, 160),
      districtMetrics: data.districtMetrics,
      unitSummaries: data.unitSummaries.slice(0, 20),
      note: (data.note || '').slice(0, 500),
      updatedAt: serverTimestamp(),
    };
    if (data.provinceMetrics && Object.keys(data.provinceMetrics).length > 0) {
      payload.provinceMetrics = data.provinceMetrics;
    }
    if (data.amphurSummaries && data.amphurSummaries.length > 0) {
      payload.amphurSummaries = data.amphurSummaries.slice(0, 30);
    }
    await updateDoc(doc(db, 'snapshots', snapshotId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setSnapshotArchived(
  snapshotId: string,
  archived: boolean
): Promise<void> {
  const path = `snapshots/${snapshotId}`;
  try {
    await updateDoc(doc(db, 'snapshots', snapshotId), {
      archived,
      archivedAt: archived ? new Date().toISOString().slice(0, 64) : '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSnapshotPermanently(snapshotId: string): Promise<void> {
  const path = `snapshots/${snapshotId}`;
  try {
    await deleteDoc(doc(db, 'snapshots', snapshotId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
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

export async function createCalendarEvent(
  uid: string,
  data: Omit<CalendarEventRecord, 'id' | 'ownerId' | 'createdAtMs'>
): Promise<string> {
  const docId = `${safeIdPrefix(uid)}_ev_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const path = `calendarEvents/${docId}`;
  try {
    await setDoc(doc(db, 'calendarEvents', docId), {
      ownerId: uid,
      title: data.title.trim().slice(0, 160),
      category: data.category,
      eventDate: data.eventDate,
      eventTime: (data.eventTime || '').trim().slice(0, 10),
      location: (data.location || '').trim().slice(0, 160),
      responsibleUnit: (data.responsibleUnit || '').trim().slice(0, 120),
      remindDaysBefore: Math.min(30, Math.max(0, Number(data.remindDaysBefore) || 0)),
      status: data.status,
      notes: (data.notes || '').trim().slice(0, 500),
      telegramSentAt: (data.telegramSentAt || '').slice(0, 64),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCalendarEvent(
  eventId: string,
  data: Partial<Omit<CalendarEventRecord, 'id' | 'ownerId' | 'createdAtMs'>>
): Promise<void> {
  const path = `calendarEvents/${eventId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (data.title !== undefined) payload.title = data.title.trim().slice(0, 160);
    if (data.category !== undefined) payload.category = data.category;
    if (data.eventDate !== undefined) payload.eventDate = data.eventDate;
    if (data.eventTime !== undefined) payload.eventTime = data.eventTime.trim().slice(0, 10);
    if (data.location !== undefined) payload.location = data.location.trim().slice(0, 160);
    if (data.responsibleUnit !== undefined) payload.responsibleUnit = data.responsibleUnit.trim().slice(0, 120);
    if (data.remindDaysBefore !== undefined) {
      payload.remindDaysBefore = Math.min(30, Math.max(0, Number(data.remindDaysBefore) || 0));
    }
    if (data.status !== undefined) payload.status = data.status;
    if (data.notes !== undefined) payload.notes = data.notes.trim().slice(0, 500);
    if (data.telegramSentAt !== undefined) payload.telegramSentAt = data.telegramSentAt.slice(0, 64);

    await updateDoc(doc(db, 'calendarEvents', eventId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCalendarEvent(eventId: string): Promise<void> {
  const path = `calendarEvents/${eventId}`;
  try {
    await deleteDoc(doc(db, 'calendarEvents', eventId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createCalendarEventsBatch(
  uid: string,
  events: Array<Omit<CalendarEventRecord, 'id' | 'ownerId' | 'createdAtMs'>>
): Promise<void> {
  const prefix = safeIdPrefix(uid);
  const now = Date.now();
  try {
    const batch = writeBatch(db);
    events.slice(0, 10).forEach((data, idx) => {
      const docId = `${prefix}_ev_${now}_${idx}`;
      batch.set(doc(db, 'calendarEvents', docId), {
        ownerId: uid,
        title: data.title.trim().slice(0, 160),
        category: data.category,
        eventDate: data.eventDate,
        eventTime: (data.eventTime || '').trim().slice(0, 10),
        location: (data.location || '').trim().slice(0, 160),
        responsibleUnit: (data.responsibleUnit || '').trim().slice(0, 120),
        remindDaysBefore: Math.min(30, Math.max(0, Number(data.remindDaysBefore) || 0)),
        status: data.status,
        notes: (data.notes || '').trim().slice(0, 500),
        telegramSentAt: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'calendarEvents');
  }
}

export async function createActionPlanWithOptionalEvent(
  uid: string,
  data: Omit<ActionPlanRecord, 'id' | 'ownerId' | 'createdAtMs' | 'linkedEventId' | 'completedAt' | 'telegramSentAt'>,
  options?: { linkToCalendar?: boolean; kpiGroup?: KpiGroup }
): Promise<{ planId: string; linkedEventId: string }> {
  const prefix = safeIdPrefix(uid);
  const now = Date.now();
  const rand = Math.floor(Math.random() * 1000);
  const planId = `${prefix}_ap_${now}_${rand}`;
  const linkedEventId = options?.linkToCalendar ? `${prefix}_ev_ap_${now}_${rand}` : '';

  try {
    const batch = writeBatch(db);
    if (linkedEventId) {
      const cat = options?.kpiGroup && isServicePlanGroup(options.kpiGroup) ? 'service_plan' : 'other';
      batch.set(doc(db, 'calendarEvents', linkedEventId), {
        ownerId: uid,
        title: `[แก้ไข] ${data.unitName}: ${data.title}`.slice(0, 160),
        category: cat,
        eventDate: data.dueDate,
        eventTime: '16:30',
        location: data.unitName.slice(0, 160),
        responsibleUnit: (data.ownerName || data.unitName).slice(0, 120),
        remindDaysBefore: data.priority === 'high' ? 5 : 3,
        status: data.status === 'done' ? 'completed' : data.status === 'cancelled' ? 'cancelled' : 'upcoming',
        notes: `เชื่อมจากแผนแก้ไขตัวชี้วัด ${data.kpiTitle} (ปัจจุบัน ${data.currentRate}% / เป้า ${data.targetPass}%)${data.notes ? ` · ${data.notes}` : ''}`.slice(0, 500),
        telegramSentAt: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'actionPlans', planId), {
      ownerId: uid,
      hospcode: data.hospcode,
      unitName: data.unitName.trim().slice(0, 120),
      kpiCode: data.kpiCode,
      kpiTitle: data.kpiTitle.trim().slice(0, 200),
      currentRate: Number(data.currentRate) || 0,
      targetPass: Number(data.targetPass) || 0,
      gapCount: Math.max(0, Math.round(Number(data.gapCount) || 0)),
      direction: data.direction || 'higher_better',
      unitLabel: (data.unitLabel || '%').slice(0, 40),
      title: data.title.trim().slice(0, 180),
      ownerName: (data.ownerName || '').trim().slice(0, 120),
      dueDate: data.dueDate,
      priority: data.priority,
      status: data.status,
      fiscalYear: data.fiscalYear.slice(0, 10),
      notes: (data.notes || '').trim().slice(0, 500),
      linkedEventId,
      completedAt: data.status === 'done' ? new Date().toISOString() : '',
      telegramSentAt: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return { planId, linkedEventId };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `actionPlans/${planId}`);
  }
}

export async function createActionPlansBatchWithEvents(
  uid: string,
  items: Array<{
    plan: Omit<ActionPlanRecord, 'id' | 'ownerId' | 'createdAtMs' | 'linkedEventId' | 'completedAt' | 'telegramSentAt'>;
    kpiGroup?: KpiGroup;
  }>,
  linkToCalendar: boolean
): Promise<number> {
  const capped = items.slice(0, 10);
  if (capped.length === 0) return 0;

  const prefix = safeIdPrefix(uid);
  const now = Date.now();
  try {
    const batch = writeBatch(db);
    capped.forEach(({ plan, kpiGroup }, idx) => {
      const planId = `${prefix}_ap_${now}_${idx}`;
      const linkedEventId = linkToCalendar ? `${prefix}_ev_ap_${now}_${idx}` : '';

      if (linkedEventId) {
        const cat = kpiGroup && isServicePlanGroup(kpiGroup) ? 'service_plan' : 'other';
        batch.set(doc(db, 'calendarEvents', linkedEventId), {
          ownerId: uid,
          title: `[แก้ไข] ${plan.unitName}: ${plan.title}`.slice(0, 160),
          category: cat,
          eventDate: plan.dueDate,
          eventTime: '16:30',
          location: plan.unitName.slice(0, 160),
          responsibleUnit: (plan.ownerName || plan.unitName).slice(0, 120),
          remindDaysBefore: plan.priority === 'high' ? 5 : 3,
          status: 'upcoming',
          notes: `เชื่อมจากแผนแก้ไขตัวชี้วัด ${plan.kpiTitle} (ปัจจุบัน ${plan.currentRate}% / เป้า ${plan.targetPass}%)${plan.notes ? ` · ${plan.notes}` : ''}`.slice(0, 500),
          telegramSentAt: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(doc(db, 'actionPlans', planId), {
        ownerId: uid,
        hospcode: plan.hospcode,
        unitName: plan.unitName.trim().slice(0, 120),
        kpiCode: plan.kpiCode,
        kpiTitle: plan.kpiTitle.trim().slice(0, 200),
        currentRate: Number(plan.currentRate) || 0,
        targetPass: Number(plan.targetPass) || 0,
        gapCount: Math.max(0, Math.round(Number(plan.gapCount) || 0)),
        direction: plan.direction || 'higher_better',
        unitLabel: (plan.unitLabel || '%').slice(0, 40),
        title: plan.title.trim().slice(0, 180),
        ownerName: (plan.ownerName || '').trim().slice(0, 120),
        dueDate: plan.dueDate,
        priority: plan.priority,
        status: plan.status,
        fiscalYear: plan.fiscalYear.slice(0, 10),
        notes: (plan.notes || '').trim().slice(0, 500),
        linkedEventId,
        completedAt: '',
        telegramSentAt: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    await batch.commit();
    return capped.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'actionPlans');
    return 0;
  }
}

export async function updateActionPlanWithCalendarSync(
  uid: string,
  plan: ActionPlanRecord,
  patch: Partial<
    Pick<ActionPlanRecord, 'title' | 'ownerName' | 'dueDate' | 'priority' | 'status' | 'notes' | 'telegramSentAt'>
  >,
  options?: { ensureCalendarLink?: boolean; kpiGroup?: KpiGroup }
): Promise<void> {
  const path = `actionPlans/${plan.id}`;
  try {
    const batch = writeBatch(db);
    const nextTitle = patch.title !== undefined ? patch.title.trim().slice(0, 180) : plan.title;
    const nextOwner = patch.ownerName !== undefined ? patch.ownerName.trim().slice(0, 120) : (plan.ownerName || '');
    const nextDue = patch.dueDate !== undefined ? patch.dueDate : plan.dueDate;
    const nextPriority = patch.priority !== undefined ? patch.priority : plan.priority;
    const nextStatus = patch.status !== undefined ? patch.status : plan.status;
    const nextNotes = patch.notes !== undefined ? patch.notes.trim().slice(0, 500) : (plan.notes || '');

    let linkedEventId = plan.linkedEventId || '';
    const calStatus =
      nextStatus === 'done' ? 'completed' : nextStatus === 'cancelled' ? 'cancelled' : 'upcoming';

    if (linkedEventId) {
      const evRef = doc(db, 'calendarEvents', linkedEventId);
      const evSnap = await getDoc(evRef);
      if (evSnap.exists()) {
        batch.update(evRef, {
          title: `[แก้ไข] ${plan.unitName}: ${nextTitle}`.slice(0, 160),
          eventDate: nextDue,
          responsibleUnit: (nextOwner || plan.unitName).slice(0, 120),
          remindDaysBefore: nextPriority === 'high' ? 5 : 3,
          status: calStatus,
          notes: `เชื่อมจากแผนแก้ไขตัวชี้วัด ${plan.kpiTitle} (ปัจจุบัน ${plan.currentRate}% / เป้า ${plan.targetPass}%)${nextNotes ? ` · ${nextNotes}` : ''}`.slice(0, 500),
          updatedAt: serverTimestamp(),
        });
      } else {
        linkedEventId = '';
      }
    }

    if (!linkedEventId && options?.ensureCalendarLink) {
      linkedEventId = `${safeIdPrefix(uid)}_ev_ap_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      const cat = options.kpiGroup && isServicePlanGroup(options.kpiGroup) ? 'service_plan' : 'other';
      batch.set(doc(db, 'calendarEvents', linkedEventId), {
        ownerId: uid,
        title: `[แก้ไข] ${plan.unitName}: ${nextTitle}`.slice(0, 160),
        category: cat,
        eventDate: nextDue,
        eventTime: '16:30',
        location: plan.unitName.slice(0, 160),
        responsibleUnit: (nextOwner || plan.unitName).slice(0, 120),
        remindDaysBefore: nextPriority === 'high' ? 5 : 3,
        status: calStatus,
        notes: `เชื่อมจากแผนแก้ไขตัวชี้วัด ${plan.kpiTitle} (ปัจจุบัน ${plan.currentRate}% / เป้า ${plan.targetPass}%)${nextNotes ? ` · ${nextNotes}` : ''}`.slice(0, 500),
        telegramSentAt: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const updatePayload: Record<string, unknown> = {
      title: nextTitle,
      ownerName: nextOwner,
      dueDate: nextDue,
      priority: nextPriority,
      status: nextStatus,
      notes: nextNotes,
      linkedEventId,
      completedAt:
        nextStatus === 'done'
          ? plan.completedAt || new Date().toISOString()
          : '',
      updatedAt: serverTimestamp(),
    };
    if (patch.telegramSentAt !== undefined) {
      updatePayload.telegramSentAt = patch.telegramSentAt.slice(0, 64);
    }

    batch.update(doc(db, 'actionPlans', plan.id), updatePayload);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateActionPlanOfficerProgress(
  plan: ActionPlanRecord,
  patch: {
    status: ActionPlanRecord['status'];
    notes: string;
  }
): Promise<void> {
  const path = `actionPlans/${plan.id}`;
  try {
    await updateDoc(doc(db, 'actionPlans', plan.id), {
      status: patch.status,
      notes: patch.notes.trim().slice(0, 500),
      completedAt:
        patch.status === 'done' ? plan.completedAt || new Date().toISOString() : '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteActionPlanWithLinkedEvent(plan: ActionPlanRecord): Promise<void> {
  const path = `actionPlans/${plan.id}`;
  try {
    const batch = writeBatch(db);
    if (plan.linkedEventId) {
      const evRef = doc(db, 'calendarEvents', plan.linkedEventId);
      const evSnap = await getDoc(evRef);
      if (evSnap.exists()) {
        batch.delete(evRef);
      }
    }
    batch.delete(doc(db, 'actionPlans', plan.id));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createMeetingMinute(
  uid: string,
  data: Omit<MeetingMinuteRecord, 'id' | 'ownerId' | 'createdAtMs'>
): Promise<string> {
  const docId = `${safeIdPrefix(uid)}_mm_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const path = `meetingMinutes/${docId}`;
  try {
    await setDoc(doc(db, 'meetingMinutes', docId), {
      ownerId: uid,
      meetingDate: data.meetingDate,
      title: data.title.trim().slice(0, 180),
      fiscalYear: data.fiscalYear.slice(0, 10),
      chairperson: (data.chairperson || '').trim().slice(0, 120),
      location: (data.location || '').trim().slice(0, 160),
      attendees: (data.attendees || '').trim().slice(0, 300),
      summary: data.summary.trim().slice(0, 2000),
      resolutions: data.resolutions.slice(0, 15),
      status: data.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateMeetingMinute(
  minuteId: string,
  data: Partial<Omit<MeetingMinuteRecord, 'id' | 'ownerId' | 'createdAtMs'>>
): Promise<void> {
  const path = `meetingMinutes/${minuteId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (data.meetingDate !== undefined) payload.meetingDate = data.meetingDate;
    if (data.title !== undefined) payload.title = data.title.trim().slice(0, 180);
    if (data.fiscalYear !== undefined) payload.fiscalYear = data.fiscalYear.slice(0, 10);
    if (data.chairperson !== undefined) payload.chairperson = data.chairperson.trim().slice(0, 120);
    if (data.location !== undefined) payload.location = data.location.trim().slice(0, 160);
    if (data.attendees !== undefined) payload.attendees = data.attendees.trim().slice(0, 300);
    if (data.summary !== undefined) payload.summary = data.summary.trim().slice(0, 2000);
    if (data.resolutions !== undefined) payload.resolutions = data.resolutions.slice(0, 15);
    if (data.status !== undefined) payload.status = data.status;

    await updateDoc(doc(db, 'meetingMinutes', minuteId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteMeetingMinute(minuteId: string): Promise<void> {
  const path = `meetingMinutes/${minuteId}`;
  try {
    await deleteDoc(doc(db, 'meetingMinutes', minuteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function convertResolutionToActionPlan(
  uid: string,
  minute: MeetingMinuteRecord,
  resolution: MeetingResolutionItem,
  kpiMeta: { titleTh: string; group?: KpiGroup; currentRate: number; targetPass: number; gapCount: number; direction?: 'higher_better' | 'lower_better'; unitLabel?: string },
  linkToCalendar: boolean
): Promise<string> {
  const { planId } = await createActionPlanWithOptionalEvent(
    uid,
    {
      hospcode: resolution.hospcode || '10812',
      unitName: resolution.unitName || 'คปสอ. ดอนพุด',
      kpiCode: resolution.kpiCode || 'dm_screen',
      kpiTitle: kpiMeta.titleTh,
      currentRate: kpiMeta.currentRate,
      targetPass: kpiMeta.targetPass,
      gapCount: kpiMeta.gapCount,
      direction: kpiMeta.direction || 'higher_better',
      unitLabel: kpiMeta.unitLabel || '%',
      title: resolution.text.trim().slice(0, 180),
      ownerName: resolution.ownerName || 'ผู้รับผิดชอบงาน NCDs',
      dueDate: resolution.dueDate,
      priority: 'high',
      status: 'open',
      fiscalYear: minute.fiscalYear,
      notes: `จากมติที่ประชุม: ${minute.title} (${minute.meetingDate})`.slice(0, 500),
    },
    { linkToCalendar, kpiGroup: kpiMeta.group }
  );

  const nextResolutions = minute.resolutions.map((r) =>
    r.id === resolution.id ? { ...r, linkedPlanId: planId } : r
  );
  await updateMeetingMinute(minute.id, { resolutions: nextResolutions });
  return planId;
}

export async function submitUnitMetricEntry(
  uid: string,
  profile: Pick<UserProfileRecord, 'displayName' | 'email'>,
  payload: {
    hospcode: string;
    unitName: string;
    fiscalYear: string;
    kpiCode: string;
    kpiTitle: string;
    targetPop: number;
    resultCount: number;
    rate: number;
    note?: string;
  }
): Promise<string> {
  const docId = `${safeIdPrefix(uid)}_sub_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const path = `metricSubmissions/${docId}`;
  try {
    await setDoc(doc(db, 'metricSubmissions', docId), {
      ownerId: uid,
      submitterName: (profile.displayName || 'เจ้าหน้าที่ รพ.สต.').trim().slice(0, 120),
      submitterEmail: (profile.email || '').trim().slice(0, 200),
      hospcode: payload.hospcode.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16),
      unitName: payload.unitName.trim().slice(0, 120),
      fiscalYear: payload.fiscalYear.trim().slice(0, 10),
      kpiCode: payload.kpiCode.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64),
      kpiTitle: payload.kpiTitle.trim().slice(0, 200),
      targetPop: Math.max(0, Math.min(1000000, Math.round(Number(payload.targetPop) || 0))),
      resultCount: Math.max(0, Math.min(1000000, Math.round(Number(payload.resultCount) || 0))),
      rate: Math.max(0, Math.min(100000, Number(Number(payload.rate || 0).toFixed(2)))),
      note: (payload.note || '').trim().slice(0, 500),
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function reviewMetricSubmission(
  adminUid: string,
  adminEmail: string,
  submission: MetricSubmissionRecord,
  decision: 'approved' | 'rejected',
  reviewNote: string,
  targetSnapshot: NcdSnapshotRecord | null,
  kpis: KpiTargetRecord[]
): Promise<void> {
  const path = `metricSubmissions/${submission.id}`;
  try {
    if (decision === 'approved') {
      const metricValue: MetricValue = {
        targetPop: Math.max(0, Math.round(submission.targetPop)),
        resultCount: Math.max(0, Math.round(submission.resultCount)),
        rate: Number(submission.rate.toFixed(2)),
      };
      const kpiCodes = kpis.map((k) => k.code);
      if (!kpiCodes.includes(submission.kpiCode)) {
        kpiCodes.push(submission.kpiCode);
      }

      if (targetSnapshot) {
        const unitMap = new Map<string, UnitSnapshotSummary>();
        for (const u of DON_PHUT_UNITS) {
          const prev = targetSnapshot.unitSummaries.find((s) => s.hospcode === u.hospcode);
          unitMap.set(u.hospcode, {
            hospcode: u.hospcode,
            name: prev?.name || u.name,
            tambon: prev?.tambon || u.tambon,
            metrics: { ...(prev?.metrics || {}) },
          });
        }
        for (const existingUnit of targetSnapshot.unitSummaries) {
          if (!unitMap.has(existingUnit.hospcode)) {
            unitMap.set(existingUnit.hospcode, {
              ...existingUnit,
              metrics: { ...existingUnit.metrics },
            });
          }
        }
        const unitTarget = unitMap.get(submission.hospcode) || {
          hospcode: submission.hospcode,
          name: submission.unitName,
          tambon: '-',
          metrics: {},
        };
        unitTarget.metrics[submission.kpiCode] = metricValue;
        unitMap.set(submission.hospcode, unitTarget);

        const nextUnits = Array.from(unitMap.values()).slice(0, 20);
        const computedDistrict = computeDistrictMetricsFromUnits(nextUnits, kpiCodes);
        const mergedDistrict: Record<string, MetricValue> = {
          ...targetSnapshot.districtMetrics,
          ...computedDistrict,
        };

        await updateSnapshotMetrics(targetSnapshot.id, {
          periodLabel: targetSnapshot.periodLabel,
          sourceLabel: targetSnapshot.sourceLabel.includes('หน่วยบริการส่งยอด')
            ? targetSnapshot.sourceLabel
            : `${targetSnapshot.sourceLabel} + หน่วยบริการส่งยอด`,
          districtMetrics: mergedDistrict,
          unitSummaries: nextUnits,
          provinceMetrics: targetSnapshot.provinceMetrics,
          amphurSummaries: targetSnapshot.amphurSummaries,
          note: `อนุมัติยอด ${submission.unitName} (${submission.kpiCode}: ${metricValue.rate})`,
        });
      } else {
        const unitSummaries: UnitSnapshotSummary[] = DON_PHUT_UNITS.map((u) => ({
          hospcode: u.hospcode,
          name: u.name,
          tambon: u.tambon,
          metrics:
            u.hospcode === submission.hospcode
              ? { [submission.kpiCode]: metricValue }
              : {},
        }));
        const districtMetrics = computeDistrictMetricsFromUnits(unitSummaries, kpiCodes);
        const today = new Date().toISOString().slice(0, 10);
        await createSnapshotRecord(adminUid, {
          snapshotDate: today,
          fiscalYear: submission.fiscalYear,
          periodLabel: `ยอดรับรองจากหน่วยบริการ (${today})`,
          source: 'csv_import',
          sourceLabel: 'รพ.สต. ส่งยอดและแอดมินอนุมัติ',
          districtMetrics,
          unitSummaries,
          note: `สร้างจากยอดอนุมัติ ${submission.unitName} (${submission.kpiCode})`,
        });
      }
    }

    await updateDoc(doc(db, 'metricSubmissions', submission.id), {
      status: decision,
      reviewNote: reviewNote.trim().slice(0, 300),
      reviewedBy: adminEmail.slice(0, 200),
      reviewedAt: new Date().toISOString().slice(0, 64),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteMetricSubmission(submissionId: string): Promise<void> {
  const path = `metricSubmissions/${submissionId}`;
  try {
    await deleteDoc(doc(db, 'metricSubmissions', submissionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}


