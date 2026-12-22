import React, { useEffect, useState } from 'react';
import Papa from 'papaparse';
import { Download, Loader2, RefreshCw, Upload } from 'lucide-react';
import { getAuthHeader } from '../lib/firebase';
import {
  appendSyncLog,
  createSnapshotRecord,
  saveAppSettings,
} from '../lib/firestore-service';
import {
  computeDistrictMetricsFromUnits,
  DON_PHUT_UNITS,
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

export const SyncImportView: React.FC<Props> = ({
  uid,
  kpis,
  latestSnapshot,
  settings,
  syncLogs,
  onRefresh,
  onSeedBaseline,
  seeding,
  onToast,
}) => {
  const [hdcBaseUrl, setHdcBaseUrl] = useState(settings?.hdcBaseUrl || 'https://opendata.moph.go.th');
  const [changwatCode, setChangwatCode] = useState(settings?.changwatCode || '19');
  const [amphurCode, setAmphurCode] = useState(settings?.amphurCode || '1907');
  const [fiscalYear, setFiscalYear] = useState(settings?.fiscalYear || '2569');
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(Boolean(settings?.autoSyncEnabled));
  const [autoSyncHour, setAutoSyncHour] = useState(settings?.autoSyncHour ?? 7);
  const [syncing, setSyncing] = useState(false);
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
        if (!resp.ok || !active) return;
        const data = (await resp.json()) as {
          lastRunStatus: string;
          lastRunMessage: string;
          lastRunAt: string | null;
        };
        if (active) setScheduleStatus(data);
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
      const data = (await resp.json()) as { error?: string };
      if (!resp.ok) {
        onToast('error', data.error || 'บันทึกตารางซิงค์ฝั่งเซิร์ฟเวอร์ไม่สำเร็จ');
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

  const handleSyncNow = async () => {
    setSyncing(true);
    setTableReports([]);
    try {
      const headers = await getAuthHeader();
      const resp = await fetch('/api/hdc/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          baseUrl: hdcBaseUrl.trim(),
          changwatCode,
          amphurCode,
          fiscalYear,
          customEndpoints: settings?.customEndpoints || {},
        }),
      });
      const result = (await resp.json()) as {
        status?: 'success' | 'partial' | 'failed';
        tablesChecked?: number;
        recordsUpdated?: number;
        parsedMetrics?: Record<string, MetricValue>;
        tableReports?: TableSyncReport[];
        message?: string;
        error?: string;
      };

      if (!resp.ok || !result.status) {
        onToast('error', result.error || 'ไม่สามารถเรียกซิงค์ HDC Open Data ได้');
        return;
      }

      setTableReports(result.tableReports || []);

      await appendSyncLog(uid, {
        source: 'hdc_api',
        status: result.status,
        endpointUrl: hdcBaseUrl.trim(),
        tablesChecked: result.tablesChecked || 0,
        recordsUpdated: result.recordsUpdated || 0,
        message: result.message || 'ดำเนินการซิงค์ HDC Open Data',
      });

      // If any real metrics were parsed, save a new snapshot combining with existing unit base if needed
      const metricKeys = Object.keys(result.parsedMetrics || {});
      if (metricKeys.length > 0 && result.parsedMetrics) {
        const mergedDistrict: Record<string, MetricValue> = {
          ...(latestSnapshot?.districtMetrics || {}),
          ...result.parsedMetrics,
        };
        const today = new Date().toISOString().slice(0, 10);
        await createSnapshotRecord(uid, {
          snapshotDate: today,
          fiscalYear,
          periodLabel: `ซิงค์ HDC (${today})`,
          source: 'hdc_api',
          sourceLabel: `HDC Open Data (${hdcBaseUrl.trim()})`,
          districtMetrics: mergedDistrict,
          unitSummaries: latestSnapshot?.unitSummaries || [],
          note: result.message || '',
        });
      }

      await onRefresh();
      onToast(
        result.status === 'failed' ? 'error' : 'success',
        result.message || 'เสร็จสิ้นการซิงค์ HDC'
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ซิงค์ข้อมูลล้มเหลว');
    } finally {
      setSyncing(false);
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
              ระบบฝั่งเซิร์ฟเวอร์จะตรวจสอบโดเมนทางการและดึงข้อมูลตารางมาตรฐานทั้ง 10 ตัวชี้วัด
            </p>
          </div>
          <button
            onClick={() => void handleSyncNow()}
            disabled={syncing}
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
    </div>
  );
};
