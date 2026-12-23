import React, { useEffect, useMemo, useState } from 'react';
import Papa from 'papaparse';
import { Activity, AlertTriangle, CalendarRange, CheckCircle2, Download, Loader2, RefreshCw, RotateCcw, Save, ShieldAlert, Trash2, Upload, X } from 'lucide-react';
import {
  detectSnapshotAnomalies,
  type SnapshotAnomalyReport,
} from '../lib/snapshot-anomaly';
import { getAuthHeader } from '../lib/firebase';
import {
  CORE_LIVE_HDC_TABLES,
  formatApiUnavailableError,
  safeReadJson,
  SERVICE_PLAN_LIVE_HDC_TABLES,
  syncHdcDirectBrowser,
  testHdcDirectBrowser,
} from '../lib/hdc-client';
import {
  appendSyncLog,
  createSnapshotRecord,
  deleteSnapshotPermanently,
  saveAppSettings,
  setSnapshotArchived,
  updateSnapshotMetrics,
} from '../lib/firestore-service';
import {
  buildAmphurSummaries,
  buildBelowTargetTelegramAlert,
  computeDistrictMetricsFromUnits,
  computeKpiGapInfo,
  DON_PHUT_UNITS,
  getLocalTodayIso,
  getStatusLabel,
  type AppSettingRecord,
  type KpiTargetRecord,
  type MetricValue,
  type NcdSnapshotRecord,
  type SyncLogRecord,
  type UnitSnapshotSummary,
} from '../lib/ncd-domain';

interface Props {
  uid: string;
  kpis: KpiTargetRecord[];
  snapshots: NcdSnapshotRecord[];
  archivedSnapshots?: NcdSnapshotRecord[];
  latestSnapshot: NcdSnapshotRecord | null;
  settings: AppSettingRecord | null;
  syncLogs: SyncLogRecord[];
  onRefresh: () => Promise<void>;
  onSeedBaseline: () => Promise<void>;
  seeding: boolean;
  onToast: (type: 'success' | 'error', message: string) => void;
}

interface TableSyncReport {
  kpiCode: string;
  table: string;
  url: string;
  ok: boolean;
  detail: string;
  matchedRows: number;
}

interface MultiYearProgressItem {
  fiscalYear: string;
  status: 'pending' | 'running' | 'done' | 'empty' | 'error';
  message: string;
}

function getCurrentThaiFiscalYearNum(): number {
  const now = new Date();
  return now.getFullYear() + 543 + (now.getMonth() >= 9 ? 1 : 0);
}

function resolveSnapshotDateForFiscalYear(fy: string): string {
  const today = getLocalTodayIso();
  const num = Number(fy);
  if (!Number.isFinite(num) || num < 2550 || num > 2650) {
    return today;
  }
  const adEnd = num - 543;
  const startIso = `${adEnd - 1}-10-01`;
  const endIso = `${adEnd}-09-30`;
  if (today >= startIso && today <= endIso) return today;
  if (today > endIso) return endIso;
  return startIso;
}

export const SyncImportView: React.FC<Props> = ({
  uid,
  kpis,
  snapshots,
  archivedSnapshots = [],
  latestSnapshot,
  settings,
  syncLogs,
  onRefresh,
  onSeedBaseline,
  seeding,
  onToast,
}) => {
  const [snapBusyId, setSnapBusyId] = useState<string | null>(null);
  const [confirmArchiveId, setConfirmArchiveId] = useState<string | null>(null);
  const [confirmPurgeId, setConfirmPurgeId] = useState<string | null>(null);
  const [showTrash, setShowTrash] = useState(false);
  const [pendingGuardedSave, setPendingGuardedSave] = useState<{
    title: string;
    subtitle: string;
    report: SnapshotAnomalyReport;
    onProceed: () => Promise<void>;
  } | null>(null);
  const [confirmingGuard, setConfirmingGuard] = useState(false);
  const [hdcBaseUrl, setHdcBaseUrl] = useState(settings?.hdcBaseUrl || 'https://opendata.moph.go.th');
  const [changwatCode, setChangwatCode] = useState(settings?.changwatCode || '19');
  const [amphurCode, setAmphurCode] = useState(settings?.amphurCode || '1907');
  const [fiscalYear, setFiscalYear] = useState(settings?.fiscalYear || '2569');
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(Boolean(settings?.autoSyncEnabled));
  const [autoSyncHour, setAutoSyncHour] = useState(settings?.autoSyncHour ?? 7);
  const [syncing, setSyncing] = useState(false);
  const [testingConnection, setTestingConnection] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    hospcodes?: string[];
  } | null>(null);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [tableReports, setTableReports] = useState<TableSyncReport[]>([]);
  const [scheduleStatus, setScheduleStatus] = useState<{
    lastRunStatus: string;
    lastRunMessage: string;
    lastRunAt: string | null;
  } | null>(null);

  // CSV/JSON upload preview state
  const [importPreview, setImportPreview] = useState<{
    source: 'csv_import' | 'json_import';
    fileName: string;
    periodLabel: string;
    snapshotDate: string;
    unitSummaries: UnitSnapshotSummary[];
    districtMetrics: Record<string, MetricValue>;
    rowCount: number;
  } | null>(null);
  const [importing, setImporting] = useState(false);

  // Manual entry state (especially for the 3 KPIs not on central MOPH Open Data)
  const [manualKpiCode, setManualKpiCode] = useState<string>('dm_suspected_fu');
  const [manualRows, setManualRows] = useState<
    Record<string, { targetPop: string; resultCount: string; rate: string }>
  >({});
  const [savingManual, setSavingManual] = useState(false);

  // Multi-year backfill state
  const currentThaiFy = useMemo(() => getCurrentThaiFiscalYearNum(), []);
  const backfillYearOptions = useMemo(
    () => Array.from({ length: 5 }, (_, idx) => String(currentThaiFy - idx)),
    [currentThaiFy]
  );
  const [selectedBackfillYears, setSelectedBackfillYears] = useState<string[]>(() =>
    Array.from({ length: 4 }, (_, idx) => String(getCurrentThaiFiscalYearNum() - idx))
  );
  const [backfillIncludeServicePlan, setBackfillIncludeServicePlan] = useState(true);
  const [backfillRunning, setBackfillRunning] = useState(false);
  const [backfillProgress, setBackfillProgress] = useState<Record<string, MultiYearProgressItem>>({});

  const selectedManualKpi = useMemo(
    () => kpis.find((k) => k.code === manualKpiCode) || kpis[0] || null,
    [kpis, manualKpiCode]
  );

  useEffect(() => {
    const next: Record<string, { targetPop: string; resultCount: string; rate: string }> = {};
    for (const u of DON_PHUT_UNITS) {
      const existing = latestSnapshot?.unitSummaries.find((s) => s.hospcode === u.hospcode)
        ?.metrics[manualKpiCode];
      next[u.hospcode] = {
        targetPop: existing && existing.targetPop > 0 ? String(existing.targetPop) : '',
        resultCount: existing && existing.targetPop > 0 ? String(existing.resultCount) : '',
        rate: existing ? String(existing.rate) : '',
      };
    }
    setManualRows(next);
  }, [latestSnapshot, manualKpiCode]);

  useEffect(() => {
    if (settings) {
      setHdcBaseUrl(settings.hdcBaseUrl);
      setChangwatCode(settings.changwatCode);
      setAmphurCode(settings.amphurCode);
      setFiscalYear(settings.fiscalYear);
      setAutoSyncEnabled(settings.autoSyncEnabled);
      setAutoSyncHour(settings.autoSyncHour);
    }
  }, [settings]);

  useEffect(() => {
    let active = true;
    const loadStatus = async () => {
      try {
        const headers = await getAuthHeader();
        const resp = await fetch('/api/schedule/status', { headers });
        const parsed = await safeReadJson<{
          lastRunStatus: string;
          lastRunMessage: string;
          lastRunAt: string | null;
        }>(resp);
        if (!resp.ok || !parsed.isJson || !parsed.data || !active) return;
        if (active) setScheduleStatus(parsed.data);
      } catch {
        // Non-blocking status check
      }
    };
    void loadStatus();
    return () => {
      active = false;
    };
  }, []);

  const handleSaveSchedule = async () => {
    if (!settings) return;
    setSavingSchedule(true);
    try {
      const nextSetting = {
        districtName: settings.districtName,
        provinceName: settings.provinceName,
        changwatCode,
        amphurCode,
        healthRegion: settings.healthRegion,
        hdcBaseUrl: hdcBaseUrl.trim(),
        fiscalYear,
        autoSyncEnabled,
        autoSyncHour,
        telegramEnabled: settings.telegramEnabled,
        telegramChatId: settings.telegramChatId,
        alertOnBelowTarget: settings.alertOnBelowTarget,
        alertWeeklyDigest: settings.alertWeeklyDigest,
        customEndpoints: settings.customEndpoints || {},
      };
      await saveAppSettings(uid, settings.id, nextSetting);

      const headers = await getAuthHeader();
      const resp = await fetch('/api/schedule/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          enabled: autoSyncEnabled,
          hour: autoSyncHour,
          baseUrl: hdcBaseUrl.trim(),
          changwatCode,
          amphurCode,
          fiscalYear,
          telegramEnabled: settings.telegramEnabled,
          telegramChatId: settings.telegramChatId,
          customEndpoints: settings.customEndpoints || {},
        }),
      });
      const parsed = await safeReadJson<{ error?: string }>(resp);
      if (!resp.ok || !parsed.isJson) {
        onToast(
          'error',
          formatApiUnavailableError(parsed, 'บันทึกตารางซิงค์ฝั่งเซิร์ฟเวอร์ไม่สำเร็จ')
        );
        return;
      }

      await onRefresh();
      onToast(
        'success',
        autoSyncEnabled
          ? `เปิดซิงค์อัตโนมัติรายวันเวลา ${String(autoSyncHour).padStart(2, '0')}:00 น. แล้ว`
          : 'บันทึกการตั้งค่า HDC และปิดซิงค์อัตโนมัติเรียบร้อย'
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถบันทึกการตั้งค่าได้');
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleTestConnection = async () => {
    setTestingConnection(true);
    setTestResult(null);
    try {
      const headers = await getAuthHeader();
      const resp = await fetch('/api/hdc/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          baseUrl: hdcBaseUrl.trim(),
          changwatCode,
          amphurCode,
          fiscalYear,
        }),
      });
      const parsed = await safeReadJson<{
        ok?: boolean;
        message?: string;
        hospcodes?: string[];
        error?: string;
      }>(resp);

      if (!parsed.isJson) {
        const direct = await testHdcDirectBrowser({
          baseUrl: hdcBaseUrl.trim(),
          changwatCode,
          amphurCode,
          fiscalYear,
        });
        setTestResult(direct);
        onToast(direct.ok ? 'success' : 'error', direct.message);
        return;
      }

      const data = parsed.data || {};
      const ok = Boolean(resp.ok && data.ok);
      const message = data.message || data.error || 'ไม่สามารถเชื่อมต่อ HDC Open Data ได้';
      setTestResult({ ok, message, hospcodes: data.hospcodes });
      onToast(ok ? 'success' : 'error', message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ทดสอบการเชื่อมต่อไม่สำเร็จ';
      setTestResult({ ok: false, message: msg });
      onToast('error', msg);
    } finally {
      setTestingConnection(false);
    }
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    setTableReports([]);
    try {
      const headers = await getAuthHeader();
      const kpiTables = Object.fromEntries(
        kpis.filter((k) => k.code && k.hdcTable).map((k) => [k.code, k.hdcTable])
      );
      const resp = await fetch('/api/hdc/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          baseUrl: hdcBaseUrl.trim(),
          changwatCode,
          amphurCode,
          fiscalYear,
          customEndpoints: settings?.customEndpoints || {},
          kpiTables,
        }),
      });
      type SyncResp = {
        status?: 'success' | 'partial' | 'failed';
        tablesChecked?: number;
        recordsUpdated?: number;
        parsedMetrics?: Record<string, MetricValue>;
        unitMetrics?: Record<string, Record<string, MetricValue>>;
        provinceMetrics?: Record<string, MetricValue>;
        amphurMetrics?: Record<string, Record<string, MetricValue>>;
        tableReports?: TableSyncReport[];
        message?: string;
        error?: string;
      };
      const parsed = await safeReadJson<SyncResp>(resp);
      let result: SyncResp;

      if (!parsed.isJson) {
        result = await syncHdcDirectBrowser({
          baseUrl: hdcBaseUrl.trim(),
          changwatCode,
          amphurCode,
          fiscalYear,
          customEndpoints: settings?.customEndpoints || {},
          kpiTables,
          tablesList: CORE_LIVE_HDC_TABLES,
        });
      } else {
        result = parsed.data || {};
        if (!resp.ok || !result.status) {
          onToast('error', result.error || 'ไม่สามารถเรียกซิงค์ HDC Open Data ได้');
          return;
        }
      }

      setTableReports(result.tableReports || []);

      await appendSyncLog(uid, {
        source: 'hdc_api',
        status: result.status || 'failed',
        endpointUrl: hdcBaseUrl.trim(),
        tablesChecked: result.tablesChecked || 0,
        recordsUpdated: result.recordsUpdated || 0,
        message: result.message || 'ดำเนินการซิงค์ HDC Open Data',
      });

      // Save a new snapshot merging district totals and per-unit HDC metrics within the SAME fiscalYear
      let telegramNote = '';
      const metricKeys = Object.keys(result.parsedMetrics || {});
      if (metricKeys.length > 0 && result.parsedMetrics) {
        const sameFyPrev = snapshots.find((s) => s.fiscalYear === fiscalYear) || null;
        const mergedDistrict: Record<string, MetricValue> = {
          ...(sameFyPrev?.districtMetrics || {}),
          ...result.parsedMetrics,
        };
        const unitSummaries: UnitSnapshotSummary[] = DON_PHUT_UNITS.map((unit) => {
          const prevUnit = sameFyPrev?.unitSummaries.find(
            (u) => u.hospcode === unit.hospcode
          );
          const freshUnitMetrics = result.unitMetrics?.[unit.hospcode] || {};
          return {
            hospcode: unit.hospcode,
            name: unit.name,
            tambon: unit.tambon,
            metrics: {
              ...(prevUnit?.metrics || {}),
              ...freshUnitMetrics,
            },
          };
        });
        const mergedProvince: Record<string, MetricValue> = {
          ...(sameFyPrev?.provinceMetrics || {}),
          ...(result.provinceMetrics || {}),
        };
        const mergedAmphurs = buildAmphurSummaries(
          result.amphurMetrics,
          sameFyPrev?.amphurSummaries
        );
        const snapDate = resolveSnapshotDateForFiscalYear(fiscalYear);
        const periodLabel = `ซิงค์ HDC ปีงบฯ ${fiscalYear} (${snapDate})`;
        const commitHdcSnapshot = async () => {
          await createSnapshotRecord(uid, {
            snapshotDate: snapDate,
            fiscalYear,
            periodLabel,
            source: 'hdc_api',
            sourceLabel: `HDC Open Data (${hdcBaseUrl.trim()})`,
            districtMetrics: mergedDistrict,
            unitSummaries,
            provinceMetrics: Object.keys(mergedProvince).length > 0 ? mergedProvince : undefined,
            amphurSummaries: mergedAmphurs,
            note: result.message || '',
          });

          // Immediately alert Telegram when below-target KPIs are detected after sync
          if (
            settings?.telegramEnabled &&
            settings?.alertOnBelowTarget &&
            settings?.telegramChatId
          ) {
            const alert = buildBelowTargetTelegramAlert(
              mergedDistrict,
              unitSummaries,
              kpis,
              periodLabel
            );
            if (alert.belowCount > 0) {
              try {
                const tgResp = await fetch('/api/telegram/send', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', ...headers },
                  body: JSON.stringify({
                    chatId: settings.telegramChatId,
                    message: alert.message,
                  }),
                });
                if (tgResp.ok) {
                  telegramNote = ` · แจ้งเตือนตัวชี้วัดต่ำกว่าเกณฑ์ (${alert.belowCount} ตัว) เข้า Telegram แล้ว`;
                }
              } catch {
                // Do not fail sync toast if Telegram fails silently
              }
            }
          }

          await onRefresh();
          onToast(
            result.status === 'failed' ? 'error' : 'success',
            `${result.message || 'เสร็จสิ้นการซิงค์ HDC'}${telegramNote}`
          );
        };

        const anomalyReport = detectSnapshotAnomalies(
          {
            fiscalYear,
            snapshotDate: snapDate,
            periodLabel,
            districtMetrics: mergedDistrict,
            unitSummaries,
          },
          sameFyPrev,
          kpis
        );

        if (anomalyReport.hasAny) {
          setPendingGuardedSave({
            title: `ตรวจพบความผิดปกติก่อนบันทึกสแนปช็อตปีงบฯ ${fiscalYear}`,
            subtitle: `พบข้อควรตรวจสอบ ${anomalyReport.criticalCount} รายการระดับวิกฤต และ ${anomalyReport.warningCount} รายการแจ้งเตือน กรุณาตรวจสอบก่อนยืนยันบันทึก`,
            report: anomalyReport,
            onProceed: commitHdcSnapshot,
          });
          return;
        }

        await commitHdcSnapshot();
        return;
      }

      await onRefresh();
      onToast(
        result.status === 'failed' ? 'error' : 'success',
        `${result.message || 'เสร็จสิ้นการซิงค์ HDC'}${telegramNote}`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ซิงค์ข้อมูลล้มเหลว');
    } finally {
      setSyncing(false);
    }
  };

  const toggleBackfillYear = (fy: string) => {
    setSelectedBackfillYears((prev) =>
      prev.includes(fy) ? prev.filter((y) => y !== fy) : [...prev, fy].sort((a, b) => b.localeCompare(a))
    );
  };

  const handleMultiYearBackfill = async () => {
    const orderedYears = [...selectedBackfillYears].sort((a, b) => a.localeCompare(b));
    if (orderedYears.length === 0) {
      onToast('error', 'กรุณาเลือกปีงบประมาณอย่างน้อย 1 ปีก่อนซิงค์ย้อนหลัง');
      return;
    }

    setBackfillRunning(true);
    const initialProgress: Record<string, MultiYearProgressItem> = {};
    for (const fy of orderedYears) {
      initialProgress[fy] = { fiscalYear: fy, status: 'pending', message: 'รอคิวซิงค์...' };
    }
    setBackfillProgress(initialProgress);

    let savedYears = 0;
    let totalRowsAcrossYears = 0;
    let lastTableReports: TableSyncReport[] = [];

    try {
      const headers = await getAuthHeader();
      const kpiTables = Object.fromEntries(
        kpis.filter((k) => k.code && k.hdcTable).map((k) => [k.code, k.hdcTable])
      );

      for (let i = 0; i < orderedYears.length; i += 1) {
        const fy = orderedYears[i];
        setBackfillProgress((prev) => ({
          ...prev,
          [fy]: { fiscalYear: fy, status: 'running', message: 'กำลังดึงข้อมูลจาก HDC...' },
        }));

        if (i > 0) {
          await new Promise((r) => setTimeout(r, 1200));
        }

        try {
          const endpointPath = backfillIncludeServicePlan
            ? '/api/hdc/service-plan-sync'
            : '/api/hdc/sync';
          const resp = await fetch(endpointPath, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify({
              baseUrl: hdcBaseUrl.trim(),
              changwatCode,
              amphurCode,
              fiscalYear: fy,
              mode: backfillIncludeServicePlan ? 'all_live' : undefined,
              customEndpoints: settings?.customEndpoints || {},
              kpiTables,
            }),
          });

          type BackfillResp = {
            status?: 'success' | 'partial' | 'failed';
            tablesChecked?: number;
            recordsUpdated?: number;
            parsedMetrics?: Record<string, MetricValue>;
            unitMetrics?: Record<string, Record<string, MetricValue>>;
            provinceMetrics?: Record<string, MetricValue>;
            amphurMetrics?: Record<string, Record<string, MetricValue>>;
            tableReports?: TableSyncReport[];
            message?: string;
            error?: string;
          };
          const parsed = await safeReadJson<BackfillResp>(resp);
          let result: BackfillResp;

          if (!parsed.isJson) {
            result = await syncHdcDirectBrowser({
              baseUrl: hdcBaseUrl.trim(),
              changwatCode,
              amphurCode,
              fiscalYear: fy,
              customEndpoints: settings?.customEndpoints || {},
              kpiTables,
              tablesList: backfillIncludeServicePlan
                ? [...CORE_LIVE_HDC_TABLES, ...SERVICE_PLAN_LIVE_HDC_TABLES]
                : CORE_LIVE_HDC_TABLES,
            });
          } else {
            result = parsed.data || {};
            if (!resp.ok || !result.status) {
              setBackfillProgress((prev) => ({
                ...prev,
                [fy]: {
                  fiscalYear: fy,
                  status: 'error',
                  message: result.error || `ไม่สามารถซิงค์ปี ${fy} ได้`,
                },
              }));
              continue;
            }
          }

          if (result.tableReports && result.tableReports.length > 0) {
            lastTableReports = result.tableReports;
          }

          const metricCount = Object.keys(result.parsedMetrics || {}).length;
          if (metricCount > 0 && result.parsedMetrics) {
            const sameFyPrev = snapshots.find((s) => s.fiscalYear === fy) || null;
            const mergedDistrict: Record<string, MetricValue> = {
              ...(sameFyPrev?.districtMetrics || {}),
              ...result.parsedMetrics,
            };
            const unitSummaries: UnitSnapshotSummary[] = DON_PHUT_UNITS.map((unit) => {
              const prevUnit = sameFyPrev?.unitSummaries.find((u) => u.hospcode === unit.hospcode);
              const freshUnitMetrics = result.unitMetrics?.[unit.hospcode] || {};
              return {
                hospcode: unit.hospcode,
                name: unit.name,
                tambon: unit.tambon,
                metrics: {
                  ...(prevUnit?.metrics || {}),
                  ...freshUnitMetrics,
                },
              };
            });

            const mergedProvince: Record<string, MetricValue> = {
              ...(sameFyPrev?.provinceMetrics || {}),
              ...(result.provinceMetrics || {}),
            };
            const mergedAmphurs = buildAmphurSummaries(
              result.amphurMetrics,
              sameFyPrev?.amphurSummaries
            );

            const snapDate = resolveSnapshotDateForFiscalYear(fy);
            const anomalyReport = detectSnapshotAnomalies(
              {
                fiscalYear: fy,
                snapshotDate: snapDate,
                periodLabel: `ปิดยอด/ซิงค์ย้อนหลังปีงบฯ ${fy}`,
                districtMetrics: mergedDistrict,
                unitSummaries,
              },
              sameFyPrev,
              kpis
            );

            await createSnapshotRecord(uid, {
              snapshotDate: snapDate,
              fiscalYear: fy,
              periodLabel: `ปิดยอด/ซิงค์ย้อนหลังปีงบฯ ${fy}`,
              source: 'hdc_api',
              sourceLabel: `HDC Open Data ย้อนหลัง (${hdcBaseUrl.trim()})`,
              districtMetrics: mergedDistrict,
              unitSummaries,
              provinceMetrics: Object.keys(mergedProvince).length > 0 ? mergedProvince : undefined,
              amphurSummaries: mergedAmphurs,
              note: `${result.message || `ซิงค์ย้อนหลังปีงบประมาณ ${fy}`}${
                anomalyReport.hasAny
                  ? ` · พบข้อสังเกต ${anomalyReport.criticalCount + anomalyReport.warningCount} รายการ`
                  : ''
              }`,
            });

            savedYears += 1;
            totalRowsAcrossYears += result.recordsUpdated || 0;
            setBackfillProgress((prev) => ({
              ...prev,
              [fy]: {
                fiscalYear: fy,
                status: 'done',
                message: `สำเร็จ ${metricCount} ตัวชี้วัด (${result.recordsUpdated || 0} แถว)${
                  anomalyReport.hasAny
                    ? ` · ข้อสังเกต ${anomalyReport.items.length} จุด`
                    : ''
                }`,
              },
            }));
          } else {
            setBackfillProgress((prev) => ({
              ...prev,
              [fy]: {
                fiscalYear: fy,
                status: 'empty',
                message: `ไม่พบข้อมูลปี ${fy} บนเซิร์ฟเวอร์ HDC`,
              },
            }));
          }
        } catch (err) {
          setBackfillProgress((prev) => ({
            ...prev,
            [fy]: {
              fiscalYear: fy,
              status: 'error',
              message: err instanceof Error ? err.message : 'เกิดข้อผิดพลาดระหว่างซิงค์',
            },
          }));
        }
      }

      if (lastTableReports.length > 0) {
        setTableReports(lastTableReports);
      }

      await appendSyncLog(uid, {
        source: 'hdc_api',
        status: savedYears === orderedYears.length ? 'success' : savedYears > 0 ? 'partial' : 'failed',
        endpointUrl: hdcBaseUrl.trim(),
        tablesChecked:
          (backfillIncludeServicePlan ? 15 : 7) * orderedYears.length,
        recordsUpdated: totalRowsAcrossYears,
        message: `ซิงค์ย้อนหลังหลายปีงบฯ (${orderedYears.join(', ')}) สำเร็จ ${savedYears}/${orderedYears.length} ปี (${totalRowsAcrossYears} แถว)`,
      });

      await onRefresh();
      onToast(
        savedYears > 0 ? 'success' : 'error',
        savedYears > 0
          ? `ซิงค์ย้อนหลังสำเร็จ ${savedYears}/${orderedYears.length} ปีงบประมาณ (${totalRowsAcrossYears} แถว)`
          : 'ไม่พบข้อมูลของปีงบประมาณที่เลือกบน HDC Open Data'
      );
    } finally {
      setBackfillRunning(false);
    }
  };

  const handleManualFieldChange = (
    hospcode: string,
    field: 'targetPop' | 'resultCount' | 'rate',
    val: string
  ) => {
    setManualRows((prev) => {
      const cur = prev[hospcode] || { targetPop: '', resultCount: '', rate: '' };
      const updated = { ...cur, [field]: val };
      if (field === 'targetPop' || field === 'resultCount') {
        const t = Number(updated.targetPop);
        const r = Number(updated.resultCount);
        if (Number.isFinite(t) && t > 0 && Number.isFinite(r) && updated.resultCount.trim() !== '') {
          updated.rate = ((r / t) * 100).toFixed(2);
        }
      }
      return { ...prev, [hospcode]: updated };
    });
  };

  const handleSaveManualKpi = async () => {
    if (!selectedManualKpi) return;
    setSavingManual(true);
    try {
      let updatedCount = 0;
      const unitSummaries: UnitSnapshotSummary[] = DON_PHUT_UNITS.map((unit) => {
        const prevUnit = latestSnapshot?.unitSummaries.find((u) => u.hospcode === unit.hospcode);
        const nextMetrics = { ...(prevUnit?.metrics || {}) };
        const row = manualRows[unit.hospcode];
        if (row) {
          const t = Number(row.targetPop) || 0;
          const resCount = Number(row.resultCount) || 0;
          const directRate = Number(row.rate);
          const hasRate = row.rate.trim() !== '' && Number.isFinite(directRate);
          if (t > 0 || hasRate) {
            const rate =
              t > 0 && row.resultCount.trim() !== ''
                ? Number(((resCount / t) * 100).toFixed(2))
                : hasRate
                ? Number(directRate.toFixed(2))
                : 0;
            nextMetrics[selectedManualKpi.code] = {
              targetPop: Math.max(0, Math.round(t)),
              resultCount: Math.max(0, Math.round(resCount)),
              rate,
            };
            updatedCount += 1;
          }
        }
        return {
          hospcode: unit.hospcode,
          name: unit.name,
          tambon: unit.tambon,
          metrics: nextMetrics,
        };
      });

      if (updatedCount === 0) {
        onToast('error', 'กรุณากรอกข้อมูลอย่างน้อย 1 หน่วยบริการก่อนบันทึก');
        return;
      }

      const kpiCodes = kpis.map((k) => k.code);
      const computedDistrict = computeDistrictMetricsFromUnits(unitSummaries, kpiCodes);
      const mergedDistrict: Record<string, MetricValue> = {
        ...(latestSnapshot?.districtMetrics || {}),
        ...computedDistrict,
      };
      const today = new Date().toISOString().slice(0, 10);

      const commitManualSave = async () => {
        if (latestSnapshot) {
          await updateSnapshotMetrics(latestSnapshot.id, {
            periodLabel: latestSnapshot.periodLabel,
            sourceLabel: latestSnapshot.sourceLabel.includes('เสริมข้อมูลหน่วยบริการ')
              ? latestSnapshot.sourceLabel
              : `${latestSnapshot.sourceLabel} + เสริมข้อมูลหน่วยบริการ`,
            districtMetrics: mergedDistrict,
            unitSummaries,
            provinceMetrics: latestSnapshot.provinceMetrics,
            amphurSummaries: latestSnapshot.amphurSummaries,
            note: `อัปเดตตัวชี้วัด ${selectedManualKpi.shortLabel} (${updatedCount} หน่วยบริการ)`,
          });
        } else {
          await createSnapshotRecord(uid, {
            snapshotDate: today,
            fiscalYear,
            periodLabel: `บันทึกข้อมูลรายหน่วย (${today})`,
            source: 'csv_import',
            sourceLabel: 'กรอกข้อมูลรายหน่วยบริการ (7 แห่ง)',
            districtMetrics: mergedDistrict,
            unitSummaries,
            note: `บันทึกตัวชี้วัด ${selectedManualKpi.shortLabel} (${updatedCount} หน่วยบริการ)`,
          });
        }

        await appendSyncLog(uid, {
          source: 'csv_import',
          status: 'success',
          endpointUrl: '',
          tablesChecked: 1,
          recordsUpdated: updatedCount,
          message: `บันทึกข้อมูลรายหน่วย "${selectedManualKpi.shortLabel}" สำเร็จ (${updatedCount} แห่ง)`,
        });

        await onRefresh();
        onToast(
          'success',
          `บันทึกข้อมูล "${selectedManualKpi.shortLabel}" ทั้ง ${updatedCount} หน่วยบริการเรียบร้อย`
        );
      };

      const manualAnomalyReport = detectSnapshotAnomalies(
        {
          fiscalYear: latestSnapshot?.fiscalYear || fiscalYear,
          snapshotDate: today,
          periodLabel: `บันทึกตัวชี้วัด ${selectedManualKpi.shortLabel}`,
          districtMetrics: mergedDistrict,
          unitSummaries,
        },
        latestSnapshot,
        kpis
      );

      if (manualAnomalyReport.hasAny) {
        setPendingGuardedSave({
          title: `ตรวจพบค่าผิดปกติก่อนบันทึก "${selectedManualKpi.shortLabel}"`,
          subtitle: `พบข้อควรตรวจสอบ ${manualAnomalyReport.criticalCount} รายการระดับวิกฤต และ ${manualAnomalyReport.warningCount} รายการแจ้งเตือน`,
          report: manualAnomalyReport,
          onProceed: commitManualSave,
        });
        return;
      }

      await commitManualSave();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถบันทึกข้อมูลตัวชี้วัดได้');
    } finally {
      setSavingManual(false);
    }
  };

  const handleDownloadCsvTemplate = () => {
    const header = ['hospcode', 'kpi_code', 'target_pop', 'result_count', 'rate'];
    const sampleRows = DON_PHUT_UNITS.slice(0, 3).flatMap((u) => [
      [u.hospcode, 'dm_screen', '1200', '1080', '90.0'],
      [u.hospcode, 'ht_screen', '1200', '1092', '91.0'],
    ]);
    const csv = [header, ...sampleRows].map((r) => r.join(',')).join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'donphut_ncd_hdc_template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const parseNormalizedRows = (
    rows: Array<Record<string, unknown>>,
    fileName: string,
    source: 'csv_import' | 'json_import'
  ) => {
    const unitMap = new Map<string, UnitSnapshotSummary>();
    for (const u of DON_PHUT_UNITS) {
      const existing = latestSnapshot?.unitSummaries.find((e) => e.hospcode === u.hospcode);
      unitMap.set(u.hospcode, {
        hospcode: u.hospcode,
        name: u.name,
        tambon: u.tambon,
        metrics: existing ? { ...existing.metrics } : {},
      });
    }

    let validRows = 0;
    for (const r of rows) {
      const hospcode = String(r.hospcode ?? r.hcode ?? '').trim();
      const kpiCode = String(r.kpi_code ?? r.code ?? '').trim();
      if (!hospcode || !kpiCode) continue;

      const targetPop = Number(String(r.target_pop ?? r.target ?? '0').replaceAll(',', '')) || 0;
      const resultCount = Number(String(r.result_count ?? r.result ?? '0').replaceAll(',', '')) || 0;
      const rawRate = Number(String(r.rate ?? r.percent ?? '').replaceAll(',', ''));
      const rate =
        Number.isFinite(rawRate) && String(r.rate ?? r.percent ?? '').trim() !== ''
          ? Number(rawRate.toFixed(2))
          : targetPop > 0
          ? Number(((resultCount / targetPop) * 100).toFixed(2))
          : null;
      if (rate === null || !Number.isFinite(rate)) continue;

      if (!unitMap.has(hospcode)) {
        const fallbackUnit = DON_PHUT_UNITS.find((d) => d.hospcode === hospcode);
        unitMap.set(hospcode, {
          hospcode,
          name: fallbackUnit?.name || String(r.name ?? `หน่วยบริการ ${hospcode}`),
          tambon: fallbackUnit?.tambon || String(r.tambon ?? '-'),
          metrics: {},
        });
      }
      unitMap.get(hospcode)!.metrics[kpiCode] = {
        targetPop: Math.round(targetPop),
        resultCount: Math.round(resultCount),
        rate,
      };
      validRows += 1;
    }

    if (validRows === 0) {
      onToast(
        'error',
        'ไม่พบแถวข้อมูลที่ตรงรูปแบบ กรุณาตรวจสอบคอลัมน์ hospcode, kpi_code, target_pop, result_count, rate'
      );
      return;
    }

    const unitSummaries = Array.from(unitMap.values()).slice(0, 20);
    const kpiCodes = kpis.map((k) => k.code);
    const districtMetrics = computeDistrictMetricsFromUnits(unitSummaries, kpiCodes);
    const today = new Date().toISOString().slice(0, 10);

    setImportPreview({
      source,
      fileName,
      periodLabel: `นำเข้าจากไฟล์ ${fileName.slice(0, 40)}`,
      snapshotDate: today,
      unitSummaries,
      districtMetrics,
      rowCount: validRows,
    });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.name.toLowerCase().endsWith('.json')) {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result || '[]')) as unknown;
          const rows = Array.isArray(parsed)
            ? parsed
            : parsed && typeof parsed === 'object' && Array.isArray((parsed as { data?: unknown[] }).data)
            ? (parsed as { data: unknown[] }).data
            : [];
          parseNormalizedRows(
            rows.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object'),
            file.name,
            'json_import'
          );
        } catch {
          onToast('error', 'ไม่สามารถอ่านไฟล์ JSON ได้ กรุณาตรวจสอบรูปแบบไฟล์');
        }
      };
      reader.readAsText(file, 'utf-8');
    } else {
      Papa.parse<Record<string, unknown>>(file, {
        header: true,
        skipEmptyLines: true,
        complete: (results) => {
          parseNormalizedRows(results.data || [], file.name, 'csv_import');
        },
        error: () => {
          onToast('error', 'ไม่สามารถอ่านไฟล์ CSV ได้');
        },
      });
    }
    e.target.value = '';
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    setImporting(true);
    try {
      const commitImport = async () => {
        await createSnapshotRecord(uid, {
          snapshotDate: importPreview.snapshotDate,
          fiscalYear,
          periodLabel: importPreview.periodLabel,
          source: importPreview.source,
          sourceLabel:
            importPreview.source === 'csv_import'
              ? `นำเข้า CSV (${importPreview.fileName})`
              : `นำเข้า JSON (${importPreview.fileName})`,
          districtMetrics: importPreview.districtMetrics,
          unitSummaries: importPreview.unitSummaries,
          note: `นำเข้าสำเร็จ ${importPreview.rowCount} รายการ`,
        });
        await appendSyncLog(uid, {
          source: importPreview.source,
          status: 'success',
          endpointUrl: '',
          tablesChecked: kpis.length,
          recordsUpdated: importPreview.rowCount,
          message: `นำเข้าไฟล์ ${importPreview.fileName} สำเร็จ (${importPreview.rowCount} แถว)`,
        });
        setImportPreview(null);
        await onRefresh();
        onToast('success', 'บันทึกข้อมูลนำเข้าเป็นรอบรายงานใหม่เรียบร้อยแล้ว');
      };

      const sameFyPrev = snapshots.find((s) => s.fiscalYear === fiscalYear) || latestSnapshot;
      const importAnomalyReport = detectSnapshotAnomalies(
        {
          fiscalYear,
          snapshotDate: importPreview.snapshotDate,
          periodLabel: importPreview.periodLabel,
          districtMetrics: importPreview.districtMetrics,
          unitSummaries: importPreview.unitSummaries,
        },
        sameFyPrev,
        kpis
      );

      if (importAnomalyReport.hasAny) {
        setPendingGuardedSave({
          title: `ตรวจพบค่าผิดปกติในไฟล์ "${importPreview.fileName}"`,
          subtitle: `พบข้อควรตรวจสอบ ${importAnomalyReport.criticalCount} รายการระดับวิกฤต และ ${importAnomalyReport.warningCount} รายการแจ้งเตือน กรุณาตรวจสอบก่อนบันทึกเข้าฐานข้อมูล`,
          report: importAnomalyReport,
          onProceed: commitImport,
        });
        return;
      }

      await commitImport();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถบันทึกข้อมูลนำเข้าได้');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h2 className="text-xl font-semibold text-slate-900">
          เชื่อมต่อ HDC Open Data ซิงค์อัตโนมัติ และนำเข้า CSV/JSON
        </h2>
        <p className="text-xs text-slate-500 mt-1">
          รองรับการดึงข้อมูลจากโดเมนทางการ *.moph.go.th (รหัสจังหวัด 19 สระบุรี · รหัสอำเภอ 1907 ดอนพุด · เขตสุขภาพที่ 4)
        </p>
      </div>

      {/* HDC Open Data config & Daily Auto-Sync */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              ตั้งค่า Endpoint และซิงค์อัตโนมัติรายวัน
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              เชื่อมต่อ HDC Open Data ผ่าน POST /api/report_data (ใช้เวลา ~10–15 วินาที · ตารางกลางรองรับ 7 ตัวชี้วัดหลัก อีก 3 ตารางเสริมด้วย CSV/URL จังหวัดได้)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              onClick={() => void handleTestConnection()}
              disabled={testingConnection || syncing}
              className="inline-flex items-center gap-2 px-3.5 py-2 border border-slate-300 bg-white text-slate-800 text-sm font-medium rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {testingConnection ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Activity className="w-4 h-4" />
              )}
              {testingConnection ? 'กำลังทดสอบ...' : 'ทดสอบการเชื่อมต่อ'}
            </button>
            <button
              onClick={() => void handleSyncNow()}
              disabled={syncing || testingConnection}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#0F766E] text-white text-sm font-medium rounded-lg hover:bg-[#0D5E58] transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {syncing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <RefreshCw className="w-4 h-4" />
              )}
              {syncing ? 'กำลังซิงค์จาก HDC...' : 'ซิงค์ข้อมูลทันที'}
            </button>
          </div>
        </div>

        {testResult && (
          <div
            className={`rounded-lg border px-4 py-3 text-xs ${
              testResult.ok
                ? 'border-[#15803D]/30 bg-[#F0FDF4] text-[#166534]'
                : 'border-[#B91C1C]/30 bg-[#FEF2F2] text-[#991B1B]'
            }`}
          >
            <div className="font-medium">{testResult.message}</div>
            {testResult.hospcodes && testResult.hospcodes.length > 0 && (
              <div className="mt-1 font-mono text-[11px] opacity-90">
                หน่วยบริการที่ตรวจพบ ({testResult.hospcodes.length}): {testResult.hospcodes.join(', ')}
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Base URL ของ HDC Open Data จังหวัด/เขต
            </label>
            <input
              type="url"
              value={hdcBaseUrl}
              onChange={(e) => setHdcBaseUrl(e.target.value)}
              placeholder="https://opendata.moph.go.th"
              className="w-full text-sm font-mono border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#0F766E]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              รหัสจังหวัด / อำเภอ
            </label>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={changwatCode}
                onChange={(e) => setChangwatCode(e.target.value)}
                className="w-full text-sm font-mono border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#0F766E]"
                aria-label="รหัสจังหวัด"
              />
              <input
                type="text"
                value={amphurCode}
                onChange={(e) => setAmphurCode(e.target.value)}
                className="w-full text-sm font-mono border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#0F766E]"
                aria-label="รหัสอำเภอ"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">ปีงบประมาณ</label>
            <input
              type="text"
              value={fiscalYear}
              onChange={(e) => setFiscalYear(e.target.value)}
              className="w-full text-sm font-mono border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#0F766E]"
            />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-3 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={autoSyncEnabled}
                onChange={(e) => setAutoSyncEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#0F766E]"
              />
              เปิดใช้งานซิงค์อัตโนมัติรายวัน (เวลาประเทศไทย)
            </label>
            <select
              value={autoSyncHour}
              onChange={(e) => setAutoSyncHour(Number(e.target.value))}
              className="text-xs border border-slate-300 rounded-lg px-3 py-1.5 bg-white font-mono"
              aria-label="เวลาซิงค์รายวัน"
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, '0')}:00 น.
                </option>
              ))}
            </select>
          </div>
          <button
            onClick={() => void handleSaveSchedule()}
            disabled={savingSchedule}
            className="px-4 py-2 border border-slate-300 text-sm font-medium text-slate-800 rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {savingSchedule ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่าซิงค์'}
          </button>
        </div>

        {scheduleStatus && (
          <p className="text-xs text-slate-500">
            สถานะตารางเวลาซิงค์ล่าสุด: <span className="font-mono">{scheduleStatus.lastRunStatus}</span> ·{' '}
            {scheduleStatus.lastRunMessage}
            {settings?.telegramEnabled && settings?.alertOnBelowTarget && settings?.telegramChatId && (
              <>
                {' '}
                · <span className="text-[#0F766E] font-medium">เปิดแจ้งเตือน Telegram อัตโนมัติหลังซิงค์เมื่อต่ำกว่าเกณฑ์</span>
              </>
            )}
          </p>
        )}

        {tableReports.length > 0 && (
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-3">ตาราง HDC</th>
                  <th className="py-2 px-3">ผลการเชื่อมต่อ</th>
                  <th className="py-2 px-3">รายละเอียด</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tableReports.map((r) => (
                  <tr key={r.kpiCode}>
                    <td className="py-2 px-3 font-mono text-slate-700">{r.table}</td>
                    <td
                      className={`py-2 px-3 font-medium ${
                        r.ok ? 'text-[#15803D]' : 'text-[#B91C1C]'
                      }`}
                    >
                      {r.ok ? 'เชื่อมต่อสำเร็จ' : 'ไม่พร้อม/ไม่พบข้อมูล'}
                    </td>
                    <td className="py-2 px-3 text-slate-600">{r.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Multi-Year Historical HDC Backfill Sync (One-Click) */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <CalendarRange className="w-4 h-4 text-[#0F766E]" />
              ซิงค์ข้อมูล HDC ย้อนหลังหลายปีงบประมาณ (คลิกเดียว)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              ดึงข้อมูลย้อนหลังทีละปีงบประมาณแบบเรียงลำดับเพื่อไม่ให้เกินขีดจำกัดของ MOPH Open Data พร้อมบันทึกแยกปีสำหรับหน้าเปรียบเทียบข้ามปีงบฯ
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleMultiYearBackfill()}
            disabled={backfillRunning || syncing || testingConnection || selectedBackfillYears.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 self-start md:self-auto"
          >
            {backfillRunning ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4" />
            )}
            {backfillRunning
              ? 'กำลังซิงค์ย้อนหลัง...'
              : `ซิงค์ย้อนหลัง ${selectedBackfillYears.length} ปีที่เลือก (คลิกเดียว)`}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {backfillYearOptions.map((fy) => {
            const checked = selectedBackfillYears.includes(fy);
            const hasExisting = snapshots.some((s) => s.fiscalYear === fy);
            return (
              <label
                key={fy}
                className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                  checked
                    ? 'bg-[#F0FDFA] border-[#0F766E] text-[#0F766E] font-semibold'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <input
                  type="checkbox"
                  disabled={backfillRunning}
                  checked={checked}
                  onChange={() => toggleBackfillYear(fy)}
                  className="w-3.5 h-3.5 accent-[#0F766E]"
                />
                <span className="font-mono">ปีงบฯ {fy}</span>
                {hasExisting && (
                  <span className="text-[10px] font-normal px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                    มีข้อมูลแล้ว
                  </span>
                )}
              </label>
            );
          })}
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            disabled={backfillRunning}
            checked={backfillIncludeServicePlan}
            onChange={(e) => setBackfillIncludeServicePlan(e.target.checked)}
            className="w-3.5 h-3.5 accent-[#0F766E]"
          />
          รวมตัวชี้วัด Service Plan 4 สาขา (15 ตารางหลัก + เสริมความสมบูรณ์ข้ามปี)
        </label>

        {Object.keys(backfillProgress).length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2">
            {Object.values(backfillProgress)
              .sort((a, b) => b.fiscalYear.localeCompare(a.fiscalYear))
              .map((item) => (
                <div
                  key={item.fiscalYear}
                  className={`border rounded-lg px-3 py-2.5 text-xs space-y-1 ${
                    item.status === 'done'
                      ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                      : item.status === 'running'
                        ? 'bg-[#F0FDFA] border-[#99F6E4] text-[#0F766E]'
                        : item.status === 'error'
                          ? 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                          : 'bg-slate-50 border-slate-200 text-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between font-semibold">
                    <span className="font-mono">ปีงบฯ {item.fiscalYear}</span>
                    {item.status === 'running' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {item.status === 'done' && <CheckCircle2 className="w-3.5 h-3.5" />}
                  </div>
                  <div className="text-[11px] leading-snug">{item.message}</div>
                </div>
              ))}
          </div>
        )}
      </div>

      {/* Inline 7-Unit Manual Entry for 3 Missing Open Data KPIs */}
      {selectedManualKpi && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                กรอกข้อมูลรายหน่วยบริการเพิ่มเติม (3 ตัวชี้วัดที่ไม่มีบน Open Data กลาง)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                ใช้สำหรับเติมข้อมูลติดตามกลุ่มสงสัยป่วย DM/HT และอัตราเสียชีวิต NCDs หรือปรับตัวเลขรายหน่วยบริการได้ทันที
              </p>
            </div>
            <button
              onClick={() => void handleSaveManualKpi()}
              disabled={savingManual}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {savingManual ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              {savingManual ? 'กำลังบันทึก...' : `บันทึกข้อมูล (${selectedManualKpi.shortLabel})`}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {[
                { code: 'dm_suspected_fu', label: 'ติดตามสงสัย DM' },
                { code: 'ht_suspected_fu', label: 'ติดตามสงสัย HT' },
                { code: 'ncd_mortality', label: 'เสียชีวิต NCDs' },
              ].map((item) => (
                <button
                  key={item.code}
                  type="button"
                  onClick={() => setManualKpiCode(item.code)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    manualKpiCode === item.code
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <select
              value={manualKpiCode}
              onChange={(e) => setManualKpiCode(e.target.value)}
              className="text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-800 focus:outline-none focus:border-[#0F766E]"
              aria-label="เลือกตัวชี้วัดสำหรับกรอกข้อมูล"
            >
              {kpis.map((k) => (
                <option key={k.code} value={k.code}>
                  {k.shortLabel} — {k.titleTh}
                </option>
              ))}
            </select>
          </div>

          <div className="border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                  <th className="py-2.5 px-4">หน่วยบริการ</th>
                  <th className="py-2.5 px-3">ตำบล</th>
                  <th className="py-2.5 px-3 text-right">กลุ่มเป้าหมาย (คน)</th>
                  <th className="py-2.5 px-3 text-right">ผลงาน (คน)</th>
                  <th className="py-2.5 px-3 text-right">
                    ค่า/อัตรา ({selectedManualKpi.unit})
                  </th>
                  <th className="py-2.5 px-3 text-right">ต้องทำเพิ่ม</th>
                  <th className="py-2.5 px-4 text-right">สถานะ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {DON_PHUT_UNITS.map((unit) => {
                  const row = manualRows[unit.hospcode] || {
                    targetPop: '',
                    resultCount: '',
                    rate: '',
                  };
                  const numericRate = Number(row.rate);
                  const hasVal = row.rate.trim() !== '' && Number.isFinite(numericRate);
                  const previewMetric: MetricValue | undefined = hasVal
                    ? {
                        targetPop: Number(row.targetPop) || 0,
                        resultCount: Number(row.resultCount) || 0,
                        rate: numericRate,
                      }
                    : undefined;
                  const gap = computeKpiGapInfo(previewMetric, selectedManualKpi);

                  return (
                    <tr key={unit.hospcode} className="hover:bg-slate-50">
                      <td className="py-2 px-4">
                        <div className="font-medium text-slate-900">{unit.name}</div>
                        <div className="font-mono text-[11px] text-slate-500">{unit.hospcode}</div>
                      </td>
                      <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                        ต.{unit.tambon}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <input
                          type="number"
                          min="0"
                          value={row.targetPop}
                          onChange={(e) =>
                            handleManualFieldChange(unit.hospcode, 'targetPop', e.target.value)
                          }
                          placeholder={selectedManualKpi.unit === '%' ? 'เช่น 120' : '0'}
                          className="w-24 text-right font-mono tabular-nums border border-slate-300 rounded px-2 py-1.5 focus:outline-none focus:border-[#0F766E]"
                          aria-label={`กลุ่มเป้าหมาย ${unit.shortName}`}
                        />
                      </td>
                      <td className="py-2 px-3 text-right">
                        <input
                          type="number"
                          min="0"
                          value={row.resultCount}
                          onChange={(e) =>
                            handleManualFieldChange(unit.hospcode, 'resultCount', e.target.value)
                          }
                          placeholder={selectedManualKpi.unit === '%' ? 'เช่น 102' : '0'}
                          className="w-24 text-right font-mono tabular-nums border border-slate-300 rounded px-2 py-1.5 focus:outline-none focus:border-[#0F766E]"
                          aria-label={`ผลงาน ${unit.shortName}`}
                        />
                      </td>
                      <td className="py-2 px-3 text-right">
                        <input
                          type="number"
                          step="0.01"
                          value={row.rate}
                          onChange={(e) =>
                            handleManualFieldChange(unit.hospcode, 'rate', e.target.value)
                          }
                          placeholder="0.00"
                          className="w-24 text-right font-mono tabular-nums border border-slate-300 rounded px-2 py-1.5 focus:outline-none focus:border-[#0F766E]"
                          aria-label={`อัตรา ${unit.shortName}`}
                        />
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {gap ? gap.label : '-'}
                      </td>
                      <td className="py-2 px-4 text-right whitespace-nowrap">
                        {gap ? (
                          <span
                            className={`font-medium ${
                              gap.status === 'pass'
                                ? 'text-[#15803D]'
                                : gap.status === 'warn'
                                ? 'text-[#B45309]'
                                : 'text-[#B91C1C]'
                            }`}
                          >
                            {getStatusLabel(gap.status)}
                          </span>
                        ) : (
                          <span className="text-slate-400">รอข้อมูล</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CSV / JSON Fallback Import */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              นำเข้าไฟล์ CSV / JSON จาก HDC (ทางเลือกสำรอง)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              ใช้คอลัมน์ hospcode, kpi_code, target_pop, result_count, rate เมื่อระบบ HDC ต้นทางปิดปรับปรุง
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleDownloadCsvTemplate}
              className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 text-xs font-medium text-slate-700 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              ดาวน์โหลดแม่แบบ CSV
            </button>
            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 text-white text-xs font-medium rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0">
              <Upload className="w-3.5 h-3.5" />
              เลือกไฟล์ CSV / JSON
              <input
                type="file"
                accept=".csv,.json,text/csv,application/json"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {importPreview && (
          <div className="border border-[#0F766E]/40 bg-[#F0FDFA]/40 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-sm text-slate-800">
              <div className="font-semibold">
                พร้อมนำเข้า: {importPreview.fileName} ({importPreview.rowCount} รายการ)
              </div>
              <div className="text-xs text-slate-600 mt-0.5">
                รอบรายงาน: {importPreview.periodLabel} · วันที่ {importPreview.snapshotDate}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setImportPreview(null)}
                className="px-3 py-1.5 border border-slate-300 bg-white text-xs font-medium text-slate-700 rounded-lg hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                onClick={() => void handleConfirmImport()}
                disabled={importing}
                className="px-4 py-1.5 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] disabled:opacity-50"
              >
                {importing ? 'กำลังบันทึก...' : 'ยืนยันนำเข้าข้อมูล'}
              </button>
            </div>
          </div>
        )}

        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
          <span>
            ต้องการข้อมูลตัวอย่างสำหรับทดสอบการแสดงผลกราฟและรายงาน PDF ก่อนเชื่อมต่อ HDC จริงหรือไม่?
          </span>
          <button
            onClick={() => void onSeedBaseline()}
            disabled={seeding}
            className="text-[#0F766E] font-medium hover:underline disabled:opacity-50"
          >
            {seeding ? 'กำลังสร้างชุดข้อมูลฐาน...' : 'สร้าง/รีเซ็ตข้อมูลฐานตัวอย่าง 4 สัปดาห์'}
          </button>
        </div>
      </div>

      {/* Snapshot History & Recovery Manager */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              จัดการรอบข้อมูลสแนปช็อต (ลบ / กู้คืน)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              หากซิงค์รอบใดผิดพลาดสามารถย้ายเข้าถังขยะเพื่อให้กราฟและตัวชี้วัดกลับมาใช้รอบที่ถูกต้อง และกู้คืนได้ทุกเมื่อ
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowTrash(false)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                !showTrash
                  ? 'bg-[#F0FDFA] border-[#0F766E] text-[#0F766E]'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              ใช้งานอยู่ ({snapshots.length})
            </button>
            <button
              type="button"
              onClick={() => setShowTrash(true)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                showTrash
                  ? 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              ถังขยะ ({archivedSnapshots.length})
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                <th className="py-3 px-4">วันที่ข้อมูล</th>
                <th className="py-3 px-3">ปีงบฯ</th>
                <th className="py-3 px-3">ชื่อรอบข้อมูล / แหล่งที่มา</th>
                <th className="py-3 px-3 text-right">ตัวชี้วัด</th>
                <th className="py-3 px-3 text-right">หน่วยบริการ</th>
                <th className="py-3 px-4 text-right">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(showTrash ? archivedSnapshots : snapshots).length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    {showTrash ? 'ถังขยะสแนปช็อตว่างอยู่' : 'ยังไม่มีรอบข้อมูลสแนปช็อต'}
                  </td>
                </tr>
              ) : (
                (showTrash ? archivedSnapshots : snapshots).map((snap) => {
                  const isCurrentLatest = !showTrash && latestSnapshot?.id === snap.id;
                  const metricCount = Object.keys(snap.districtMetrics || {}).length;
                  const busy = snapBusyId === snap.id;
                  const confirmingArchive = confirmArchiveId === snap.id;
                  const confirmingPurge = confirmPurgeId === snap.id;
                  return (
                    <tr key={snap.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">
                        {snap.snapshotDate}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                        {snap.fiscalYear}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-slate-900">{snap.periodLabel}</span>
                          {isCurrentLatest && (
                            <span className="px-1.5 py-0.5 rounded bg-[#F0FDFA] border border-[#99F6E4] text-[#0F766E] text-[10px] font-semibold">
                              รอบล่าสุด
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate max-w-md">
                          {snap.sourceLabel}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                        {metricCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                        {snap.unitSummaries.length}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        {!showTrash ? (
                          confirmingArchive ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  void (async () => {
                                    setSnapBusyId(snap.id);
                                    try {
                                      await setSnapshotArchived(snap.id, true);
                                      setConfirmArchiveId(null);
                                      await onRefresh();
                                      onToast('success', `ย้ายรอบ "${snap.periodLabel}" เข้าถังขยะแล้ว (กู้คืนได้)`);
                                    } catch (err) {
                                      onToast('error', err instanceof Error ? err.message : 'ย้ายเข้าถังขยะไม่สำเร็จ');
                                    } finally {
                                      setSnapBusyId(null);
                                    }
                                  })();
                                }}
                                className="px-2.5 py-1 rounded bg-[#DC2626] text-white font-medium hover:bg-[#B91C1C] disabled:opacity-50"
                              >
                                {busy ? 'กำลังลบ...' : 'ยืนยันลบ'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmArchiveId(null)}
                                className="px-2 py-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50"
                              >
                                ยกเลิก
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmArchiveId(snap.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-slate-600 hover:text-[#B91C1C] hover:border-[#FECACA] hover:bg-[#FEF2F2]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              ย้ายเข้าถังขยะ
                            </button>
                          )
                        ) : confirmingPurge ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                void (async () => {
                                  setSnapBusyId(snap.id);
                                  try {
                                    await deleteSnapshotPermanently(snap.id);
                                    setConfirmPurgeId(null);
                                    await onRefresh();
                                    onToast('success', `ลบรอบ "${snap.periodLabel}" ถาวรเรียบร้อยแล้ว`);
                                  } catch (err) {
                                    onToast('error', err instanceof Error ? err.message : 'ลบถาวรไม่สำเร็จ');
                                  } finally {
                                    setSnapBusyId(null);
                                  }
                                })();
                              }}
                              className="px-2.5 py-1 rounded bg-[#DC2626] text-white font-medium hover:bg-[#B91C1C] disabled:opacity-50"
                            >
                              {busy ? 'กำลังลบ...' : 'ยืนยันลบถาวร'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmPurgeId(null)}
                              className="px-2 py-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50"
                            >
                              ยกเลิก
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                void (async () => {
                                  setSnapBusyId(snap.id);
                                  try {
                                    await setSnapshotArchived(snap.id, false);
                                    await onRefresh();
                                    onToast('success', `กู้คืนรอบ "${snap.periodLabel}" กลับมาใช้งานแล้ว`);
                                  } catch (err) {
                                    onToast('error', err instanceof Error ? err.message : 'กู้คืนไม่สำเร็จ');
                                  } finally {
                                    setSnapBusyId(null);
                                  }
                                })();
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#0F766E] bg-[#F0FDFA] text-[#0F766E] font-medium hover:bg-[#CCFBF1] disabled:opacity-50"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              กู้คืน
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmPurgeId(snap.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-slate-500 hover:text-[#B91C1C] hover:border-[#FECACA] hover:bg-[#FEF2F2]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              ลบถาวร
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Audit log table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200">
          <h3 className="text-base font-semibold text-slate-900">ประวัติการซิงค์และนำเข้าข้อมูล</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-5">เวลา</th>
                <th className="py-3 px-3">แหล่งข้อมูล</th>
                <th className="py-3 px-3">สถานะ</th>
                <th className="py-3 px-3 text-right">ตารางที่ตรวจ</th>
                <th className="py-3 px-3 text-right">แถวข้อมูล</th>
                <th className="py-3 px-5">รายละเอียด</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {syncLogs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    ยังไม่มีประวัติการซิงค์ข้อมูล
                  </td>
                </tr>
              ) : (
                syncLogs.map((log) => (
                  <tr key={log.id} className="h-10 hover:bg-slate-50">
                    <td className="py-2 px-5 font-mono text-slate-600 whitespace-nowrap">
                      {log.createdAtMs
                        ? new Date(log.createdAtMs).toLocaleString('th-TH', {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })
                        : '-'}
                    </td>
                    <td className="py-2 px-3 text-slate-700 whitespace-nowrap">{log.source}</td>
                    <td
                      className={`py-2 px-3 font-medium whitespace-nowrap ${
                        log.status === 'success'
                          ? 'text-[#15803D]'
                          : log.status === 'partial'
                          ? 'text-[#B45309]'
                          : 'text-[#B91C1C]'
                      }`}
                    >
                      {log.status === 'success'
                        ? 'สำเร็จ'
                        : log.status === 'partial'
                        ? 'สำเร็จบางส่วน'
                        : 'ไม่สำเร็จ'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {log.tablesChecked}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {log.recordsUpdated}
                    </td>
                    <td className="py-2 px-5 text-slate-600">{log.message}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pre-Save Anomaly & Jump Guard Confirmation Modal */}
      {pendingGuardedSave && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50"
          role="dialog"
          aria-modal="true"
          aria-label="ตรวจสอบค่าผิดปกติก่อนบันทึกสแนปช็อต"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[85vh] flex flex-col shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 bg-[#FFFBEB]">
              <div className="flex items-start gap-3">
                {pendingGuardedSave.report.criticalCount > 0 ? (
                  <ShieldAlert className="w-5 h-5 text-[#DC2626] shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-[#D97706] shrink-0 mt-0.5" />
                )}
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    {pendingGuardedSave.title}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {pendingGuardedSave.subtitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={confirmingGuard}
                onClick={() => setPendingGuardedSave(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="ปิดหน้าต่าง"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 space-y-2.5">
              {pendingGuardedSave.report.items.slice(0, 40).map((item) => (
                <div
                  key={item.id}
                  className={`border rounded-lg p-3 text-xs space-y-1 ${
                    item.severity === 'critical'
                      ? 'bg-[#FEF2F2] border-[#FECACA]'
                      : 'bg-[#FFFBEB] border-[#FDE68A]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-slate-900">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          item.severity === 'critical'
                            ? 'bg-[#DC2626] text-white'
                            : 'bg-[#D97706] text-white'
                        }`}
                      >
                        {item.severity === 'critical' ? 'วิกฤต' : 'แจ้งเตือน'}
                      </span>
                      <span>{item.scopeLabel}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-[#0F766E]">{item.kpiLabel}</span>
                    </div>
                    <span className="font-mono font-semibold text-slate-800">
                      {item.deltaText}
                    </span>
                  </div>
                  <div className="text-slate-700">{item.reasonTh}</div>
                  <div className="flex flex-wrap gap-3 text-[11px] text-slate-500 pt-0.5">
                    <span>รอบก่อน: {item.previousText}</span>
                    <span>→</span>
                    <span className="font-medium text-slate-800">รอบใหม่: {item.nextText}</span>
                  </div>
                </div>
              ))}
              {pendingGuardedSave.report.items.length > 40 && (
                <div className="text-xs text-slate-500 text-center py-1">
                  และอีก {pendingGuardedSave.report.items.length - 40} รายการ...
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={confirmingGuard}
                onClick={() => setPendingGuardedSave(null)}
                className="px-4 py-2 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded-lg hover:bg-slate-100 disabled:opacity-50"
              >
                ยกเลิกการบันทึก
              </button>
              <button
                type="button"
                disabled={confirmingGuard}
                onClick={async () => {
                  const action = pendingGuardedSave.onProceed;
                  setConfirmingGuard(true);
                  try {
                    await action();
                    setPendingGuardedSave(null);
                  } catch (err) {
                    onToast(
                      'error',
                      err instanceof Error ? err.message : 'ไม่สามารถบันทึกสแนปช็อตได้'
                    );
                  } finally {
                    setConfirmingGuard(false);
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white rounded-lg disabled:opacity-50 ${
                  pendingGuardedSave.report.criticalCount > 0
                    ? 'bg-[#B91C1C] hover:bg-[#991B1B]'
                    : 'bg-[#0F766E] hover:bg-[#0D5E58]'
                }`}
              >
                {confirmingGuard && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                ยืนยันบันทึกต่อไป
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
