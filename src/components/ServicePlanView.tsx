import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Check, CheckCircle2, Loader2, RefreshCw, XCircle } from 'lucide-react';
import { getAuthHeader } from '../lib/firebase';
import {
  CORE_LIVE_HDC_TABLES,
  safeReadJson,
  SERVICE_PLAN_LIVE_HDC_TABLES,
  syncHdcDirectBrowser,
} from '../lib/hdc-client';
import {
  appendSyncLog,
  createSnapshotRecord,
  updateKpiTarget,
  updateSnapshotMetrics,
} from '../lib/firestore-service';
import {
  buildAmphurSummaries,
  buildBelowTargetTelegramAlert,
  computeDistrictMetricsFromUnits,
  computeKpiGapInfo,
  DON_PHUT_UNITS,
  evaluateKpiStatus,
  formatThaiDate,
  formatThaiNumber,
  getStatusLabel,
  isServicePlanGroup,
  KPI_GROUP_META,
  SERVICE_PLAN_BRANCHES,
  type AppSettingRecord,
  type KpiStatus,
  type KpiTargetRecord,
  type MetricValue,
  type NcdSnapshotRecord,
  type ServicePlanGroup,
  type UnitSnapshotSummary,
} from '../lib/ncd-domain';

interface Props {
  uid: string;
  canEdit?: boolean;
  kpis: KpiTargetRecord[];
  latestSnapshot: NcdSnapshotRecord | null;
  settings: AppSettingRecord | null;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error', message: string) => void;
}

interface HdcTableReport {
  kpiCode: string;
  table: string;
  url: string;
  ok: boolean;
  detail: string;
  matchedRows: number;
}

const BAR_FILL_COLOR: Record<KpiStatus, string> = {
  pass: '#0F766E',
  warn: '#D97706',
  below: '#DC2626',
};

const STATUS_TEXT_COLOR: Record<KpiStatus, string> = {
  pass: 'text-[#15803D]',
  warn: 'text-[#B45309]',
  below: 'text-[#B91C1C]',
};

export const ServicePlanView: React.FC<Props> = ({
  uid,
  canEdit = true,
  kpis,
  latestSnapshot,
  settings,
  onRefresh,
  onToast,
}) => {
  const [branchFilter, setBranchFilter] = useState<'all' | ServicePlanGroup>('all');
  const [tambonFilter, setTambonFilter] = useState<string>('all');
  const [selectedKpiCode, setSelectedKpiCode] = useState<string>('sp_dm_foot');
  const [syncing, setSyncing] = useState(false);
  const [syncReports, setSyncReports] = useState<HdcTableReport[] | null>(null);

  const [targetDrafts, setTargetDrafts] = useState<Record<string, { pass: string; warn: string }>>({});
  const [savingKpiId, setSavingKpiId] = useState<string | null>(null);

  const servicePlanOnlyKpis = useMemo(
    () => kpis.filter((k) => isServicePlanGroup(k.group)),
    [kpis]
  );

  // Map each branch to its full KPI list (linked core NCD KPIs + dedicated Service Plan KPIs)
  const branchKpisMap = useMemo(() => {
    const byCode = new Map(kpis.map((k) => [k.code, k]));
    const result = new Map<ServicePlanGroup, KpiTargetRecord[]>();
    for (const branch of SERVICE_PLAN_BRANCHES) {
      const linked = branch.linkedCoreCodes
        .map((c) => byCode.get(c))
        .filter((x): x is KpiTargetRecord => Boolean(x));
      const dedicated = kpis.filter((k) => k.group === branch.id);
      result.set(branch.id, [...linked, ...dedicated]);
    }
    return result;
  }, [kpis]);

  const displayedKpis = useMemo(() => {
    if (branchFilter === 'all') {
      // Combine all unique KPIs across the 4 Service Plan branches
      const seen = new Set<string>();
      const list: KpiTargetRecord[] = [];
      for (const branch of SERVICE_PLAN_BRANCHES) {
        for (const k of branchKpisMap.get(branch.id) || []) {
          if (!seen.has(k.code)) {
            seen.add(k.code);
            list.push(k);
          }
        }
      }
      return list;
    }
    return branchKpisMap.get(branchFilter) || [];
  }, [branchFilter, branchKpisMap]);

  // Matrix columns prioritize the 8 verified Service Plan KPIs or the filtered branch's KPIs
  const matrixKpis = useMemo(() => {
    if (branchFilter === 'all') return servicePlanOnlyKpis;
    return branchKpisMap.get(branchFilter) || servicePlanOnlyKpis;
  }, [branchFilter, servicePlanOnlyKpis, branchKpisMap]);

  useEffect(() => {
    const next: Record<string, { pass: string; warn: string }> = {};
    for (const k of kpis) {
      next[k.id] = { pass: String(k.targetPass), warn: String(k.targetWarn) };
    }
    setTargetDrafts(next);
  }, [kpis]);

  useEffect(() => {
    if (displayedKpis.length > 0 && !displayedKpis.some((k) => k.code === selectedKpiCode)) {
      const firstSp = displayedKpis.find((k) => isServicePlanGroup(k.group));
      setSelectedKpiCode((firstSp || displayedKpis[0]).code);
    }
  }, [displayedKpis, selectedKpiCode]);

  const activeKpi = useMemo(
    () => displayedKpis.find((k) => k.code === selectedKpiCode) || displayedKpis[0] || null,
    [displayedKpis, selectedKpiCode]
  );

  const tambons = useMemo(
    () => Array.from(new Set(DON_PHUT_UNITS.map((u) => u.tambon))),
    []
  );

  // Branch readiness summary cards
  const branchSummaries = useMemo(() => {
    return SERVICE_PLAN_BRANCHES.map((branch) => {
      const items = branchKpisMap.get(branch.id) || [];
      let measured = 0;
      let passCount = 0;
      let belowCount = 0;
      for (const k of items) {
        const m = latestSnapshot?.districtMetrics[k.code];
        if (!m) continue;
        measured += 1;
        const st = evaluateKpiStatus(m.rate, k.targetPass, k.targetWarn, k.direction);
        if (st === 'pass') passCount += 1;
        else if (st === 'below') belowCount += 1;
      }
      // Lead KPI: first dedicated sp_* KPI if available with data, else first KPI
      const leadKpi =
        items.find((k) => isServicePlanGroup(k.group) && latestSnapshot?.districtMetrics[k.code]) ||
        items.find((k) => isServicePlanGroup(k.group)) ||
        items[0] ||
        null;
      const leadMetric = leadKpi ? latestSnapshot?.districtMetrics[leadKpi.code] : undefined;
      const leadStatus =
        leadKpi && leadMetric
          ? evaluateKpiStatus(leadMetric.rate, leadKpi.targetPass, leadKpi.targetWarn, leadKpi.direction)
          : null;

      return {
        branch,
        totalCount: items.length,
        measured,
        passCount,
        belowCount,
        leadKpi,
        leadMetric,
        leadStatus,
      };
    });
  }, [branchKpisMap, latestSnapshot]);

  const unitChartData = useMemo(() => {
    if (!latestSnapshot || !activeKpi) return [];
    return latestSnapshot.unitSummaries
      .filter((u) => tambonFilter === 'all' || u.tambon === tambonFilter)
      .map((u) => {
        const m = u.metrics[activeKpi.code];
        const rate = m?.rate ?? 0;
        const status = m
          ? evaluateKpiStatus(rate, activeKpi.targetPass, activeKpi.targetWarn, activeKpi.direction)
          : null;
        const unitMeta = DON_PHUT_UNITS.find((d) => d.hospcode === u.hospcode);
        const gap = computeKpiGapInfo(m, activeKpi);
        return {
          hospcode: u.hospcode,
          name: unitMeta?.shortName || u.name,
          fullName: u.name,
          tambon: u.tambon,
          rate,
          hasData: Boolean(m),
          targetPop: m?.targetPop ?? 0,
          resultCount: m?.resultCount ?? 0,
          gapLabel: gap?.label || '-',
          status: status || 'warn',
        };
      });
  }, [latestSnapshot, activeKpi, tambonFilter]);

  const handleSyncServicePlan = async () => {
    setSyncing(true);
    setSyncReports(null);
    const baseUrl = settings?.hdcBaseUrl || 'https://opendata.moph.go.th';
    const changwatCode = settings?.changwatCode || '19';
    const amphurCode = settings?.amphurCode || '1907';
    const fiscalYear = settings?.fiscalYear || '2569';
    const mode = latestSnapshot ? 'sp_only' : 'all_live';

    try {
      const headers = await getAuthHeader();
      const kpiTables = Object.fromEntries(
        kpis.filter((k) => k.code && k.hdcTable).map((k) => [k.code, k.hdcTable])
      );
      const resp = await fetch('/api/hdc/service-plan-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          baseUrl,
          changwatCode,
          amphurCode,
          fiscalYear,
          customEndpoints: settings?.customEndpoints || {},
          kpiTables,
          mode,
        }),
      });

      type SpSyncResp = {
        status?: 'success' | 'partial' | 'failed';
        tablesChecked?: number;
        recordsUpdated?: number;
        parsedMetrics?: Record<string, MetricValue>;
        unitMetrics?: Record<string, Record<string, MetricValue>>;
        provinceMetrics?: Record<string, MetricValue>;
        amphurMetrics?: Record<string, Record<string, MetricValue>>;
        tableReports?: HdcTableReport[];
        message?: string;
        error?: string;
      };
      const parsed = await safeReadJson<SpSyncResp>(resp);
      let data: SpSyncResp;

      if (!parsed.isJson) {
        data = await syncHdcDirectBrowser({
          baseUrl,
          changwatCode,
          amphurCode,
          fiscalYear,
          customEndpoints: settings?.customEndpoints || {},
          kpiTables,
          tablesList:
            mode === 'all_live'
              ? [...CORE_LIVE_HDC_TABLES, ...SERVICE_PLAN_LIVE_HDC_TABLES]
              : SERVICE_PLAN_LIVE_HDC_TABLES,
        });
      } else {
        data = parsed.data || {};
        if (!resp.ok) {
          onToast(
            'error',
            data.error || 'ไม่สามารถซิงค์ข้อมูล Service Plan จาก HDC Open Data ได้'
          );
          return;
        }
      }

      setSyncReports(data.tableReports || []);
      const parsedCount = Object.keys(data.parsedMetrics || {}).length;

      await appendSyncLog(uid, {
        source: 'hdc_api',
        status: data.status || 'failed',
        endpointUrl: `${baseUrl} (Service Plan)`,
        tablesChecked: data.tablesChecked || 0,
        recordsUpdated: data.recordsUpdated || 0,
        message: `[Service Plan] ${data.message || 'ซิงค์ Service Plan จาก HDC Open Data'}`,
      });

      if (parsedCount === 0) {
        await onRefresh();
        onToast('error', data.message || 'ไม่พบข้อมูล Service Plan จาก HDC Open Data');
        return;
      }

      if (latestSnapshot) {
        const mergedUnits: UnitSnapshotSummary[] = DON_PHUT_UNITS.map((u) => {
          const prevUnit = latestSnapshot.unitSummaries.find((s) => s.hospcode === u.hospcode);
          const spUnitMetrics = data.unitMetrics?.[u.hospcode] || {};
          return {
            hospcode: u.hospcode,
            name: prevUnit?.name || u.name,
            tambon: prevUnit?.tambon || u.tambon,
            metrics: {
              ...(prevUnit?.metrics || {}),
              ...spUnitMetrics,
            },
          };
        });
        const mergedDistrictMetrics: Record<string, MetricValue> = {
          ...latestSnapshot.districtMetrics,
          ...(data.parsedMetrics || {}),
        };

        const mergedProvince: Record<string, MetricValue> = {
          ...(latestSnapshot.provinceMetrics || {}),
          ...(data.provinceMetrics || {}),
        };
        const mergedAmphurs = buildAmphurSummaries(
          data.amphurMetrics,
          latestSnapshot.amphurSummaries
        );

        await updateSnapshotMetrics(latestSnapshot.id, {
          periodLabel: latestSnapshot.periodLabel,
          sourceLabel: latestSnapshot.sourceLabel.includes('Service Plan')
            ? latestSnapshot.sourceLabel
            : `${latestSnapshot.sourceLabel} + Service Plan (HDC)`,
          districtMetrics: mergedDistrictMetrics,
          unitSummaries: mergedUnits,
          provinceMetrics: Object.keys(mergedProvince).length > 0 ? mergedProvince : undefined,
          amphurSummaries: mergedAmphurs,
          note: latestSnapshot.note,
        });

        if (settings?.telegramEnabled && settings.alertOnBelowTarget && settings.telegramChatId) {
          const alert = buildBelowTargetTelegramAlert(
            mergedDistrictMetrics,
            mergedUnits,
            servicePlanOnlyKpis,
            `${latestSnapshot.periodLabel} (Service Plan)`
          );
          if (alert.belowCount > 0) {
            await fetch('/api/telegram/send', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...headers },
              body: JSON.stringify({
                chatId: settings.telegramChatId,
                message: alert.message,
              }),
            }).catch(() => {});
          }
        }
      } else {
        const today = new Date().toISOString().slice(0, 10);
        const unitSummaries: UnitSnapshotSummary[] = DON_PHUT_UNITS.map((u) => ({
          hospcode: u.hospcode,
          name: u.name,
          tambon: u.tambon,
          metrics: data.unitMetrics?.[u.hospcode] || {},
        }));
        const allCodes = kpis.map((k) => k.code);
        const computedDist = computeDistrictMetricsFromUnits(unitSummaries, allCodes);
        const districtMetrics: Record<string, MetricValue> = {
          ...computedDist,
          ...(data.parsedMetrics || {}),
        };
        await createSnapshotRecord(uid, {
          snapshotDate: today,
          fiscalYear,
          periodLabel: `ซิงค์ HDC + Service Plan (${today})`,
          source: 'hdc_api',
          sourceLabel: 'HDC Open Data (Service Plan จริง)',
          districtMetrics,
          unitSummaries,
          provinceMetrics:
            data.provinceMetrics && Object.keys(data.provinceMetrics).length > 0
              ? data.provinceMetrics
              : undefined,
          amphurSummaries: buildAmphurSummaries(data.amphurMetrics, undefined),
          note: data.message || '',
        });
      }

      await onRefresh();
      onToast(
        'success',
        `ดึงข้อมูล Service Plan จริงจาก HDC Open Data สำเร็จ (${parsedCount} ตัวชี้วัด)`
      );
    } catch (err) {
      onToast(
        'error',
        err instanceof Error ? err.message : 'เกิดข้อผิดพลาดระหว่างซิงค์ Service Plan'
      );
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveInlineTarget = async (kpi: KpiTargetRecord) => {
    const draft = targetDrafts[kpi.id];
    if (!draft) return;
    const passVal = Number(draft.pass);
    const warnVal = Number(draft.warn);
    if (!Number.isFinite(passVal) || !Number.isFinite(warnVal) || passVal < 0 || warnVal < 0) {
      onToast('error', 'กรุณากรอกค่าเกณฑ์เป้าหมายเป็นตัวเลขที่มากกว่าหรือเท่ากับ 0');
      return;
    }
    setSavingKpiId(kpi.id);
    try {
      await updateKpiTarget(kpi.id, {
        targetPass: passVal,
        targetWarn: warnVal,
        direction: kpi.direction,
        hdcTable: kpi.hdcTable,
      });
      await onRefresh();
      onToast('success', `บันทึกเกณฑ์เป้า "${kpi.shortLabel}" บนฐานข้อมูลเรียบร้อย`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'บันทึกเกณฑ์เป้าหมายไม่สำเร็จ');
    } finally {
      setSavingKpiId(null);
    }
  };

  const syncedSpCount = servicePlanOnlyKpis.filter(
    (k) => Boolean(latestSnapshot?.districtMetrics[k.code])
  ).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            Dashboard ข้อมูลตอบสนอง Service Plan (4 สาขาหลัก)
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            เชื่อมต่อเฉพาะตารางที่มีข้อมูลจริงบน HDC Open Data (opendata.moph.go.th) · คปสอ. ดอนพุด (รหัส{' '}
            {settings?.amphurCode || '1907'}) · ซิงค์ตัวชี้วัดเฉพาะทางแล้ว {syncedSpCount}/
            {servicePlanOnlyKpis.length} ตัว
            {latestSnapshot ? ` · ข้อมูล ณ ${formatThaiDate(latestSnapshot.snapshotDate)}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {branchFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setBranchFilter('all')}
              className="px-3 py-2 border border-slate-300 bg-white text-slate-700 text-xs font-medium rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              แสดงทั้ง 4 สาขา
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => void handleSyncServicePlan()}
              disabled={syncing}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {syncing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              {syncing ? 'กำลังดึงตาราง HDC จริง...' : 'ซิงค์ Service Plan จาก HDC จริง'}
            </button>
          )}
        </div>
      </div>

      {/* Prompt banner if Service Plan live metrics have not been synced yet */}
      {syncedSpCount === 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-slate-900">
              ยังไม่ได้ดึงตัวชี้วัดเฉพาะทาง Service Plan (8 ตารางจริงบน opendata.moph.go.th)
            </h3>
            <p className="text-xs text-slate-600">
              กดปุ่ม “ซิงค์ Service Plan จาก HDC จริง” ด้านขวาบน เพื่อดึงข้อมูลจริงรายหน่วยบริการ 7 แห่ง ได้แก่ ตรวจเท้า DM, HT รายใหม่, DM-CKD, CKD Stage 3–4, CVD Risk ≥20%, คัดกรองเต้านม, FIT Test ลำไส้ใหญ่ และติดตามผู้ดื่มสุรา
            </p>
          </div>
        </div>
      )}

      {/* Sync Table Report Drawer */}
      {syncReports && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              ผลการซิงค์ตาราง Service Plan จาก HDC Open Data ({syncReports.filter((r) => r.ok).length}/
              {syncReports.length} ตารางสำเร็จ)
            </h3>
            <button
              type="button"
              onClick={() => setSyncReports(null)}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              ซ่อนรายละเอียด
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
            {syncReports.map((r) => (
              <div
                key={r.kpiCode}
                className="flex items-start gap-2 border border-slate-200 rounded-lg p-2.5"
              >
                {r.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-[#B91C1C] shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="font-mono font-medium text-slate-900">
                    {r.table} <span className="text-slate-400">({r.kpiCode})</span>
                  </div>
                  <div className="text-slate-600">{r.detail}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4 Service Plan Branch Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {branchSummaries.map((item) => {
          const isSelected = branchFilter === item.branch.id;
          return (
            <button
              key={item.branch.id}
              type="button"
              onClick={() =>
                setBranchFilter((prev) => (prev === item.branch.id ? 'all' : item.branch.id))
              }
              className={`text-left bg-white border rounded-xl p-5 transition-colors space-y-3 ${
                isSelected
                  ? 'border-[#0F766E] bg-[#F0FDFA]/40'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="text-xs font-semibold text-slate-700">{item.branch.shortLabel}</div>
                <span className="text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap">
                  ผ่าน {item.passCount}/{item.totalCount}
                </span>
              </div>

              <div className="flex items-baseline justify-between gap-2">
                <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                  {item.leadMetric ? `${item.leadMetric.rate.toFixed(1)}%` : '-'}
                </div>
                {item.leadStatus && (
                  <span className={`text-xs font-medium ${STATUS_TEXT_COLOR[item.leadStatus]}`}>
                    {getStatusLabel(item.leadStatus)}
                  </span>
                )}
              </div>

              <div className="text-xs text-slate-500 truncate">
                {item.leadKpi ? `ตัวชี้วัดหลัก: ${item.leadKpi.shortLabel}` : item.branch.subtitleTh}
              </div>
            </button>
          );
        })}
      </div>

      {/* Interactive 7-Unit Comparison Chart */}
      {latestSnapshot && activeKpi && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                เปรียบเทียบผลงาน 7 หน่วยบริการ: {activeKpi.titleTh}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                ตาราง HDC: <span className="font-mono">{activeKpi.hdcTable}</span> · เกณฑ์เป้าหมาย{' '}
                <span className="font-mono font-medium text-slate-800">
                  {activeKpi.direction === 'higher_better' ? '≥' : '≤'} {activeKpi.targetPass}{' '}
                  {activeKpi.unit}
                </span>{' '}
                · {activeKpi.descriptionTh}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <select
                value={activeKpi.code}
                onChange={(e) => setSelectedKpiCode(e.target.value)}
                className="text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-800 focus:outline-none focus:border-[#0F766E] max-w-xs"
                aria-label="เลือกตัวชี้วัด Service Plan"
              >
                {displayedKpis.map((k) => (
                  <option key={k.code} value={k.code}>
                    {k.shortLabel} ({k.hdcTable})
                  </option>
                ))}
              </select>
              <select
                value={tambonFilter}
                onChange={(e) => setTambonFilter(e.target.value)}
                className="text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-800 focus:outline-none focus:border-[#0F766E]"
                aria-label="กรองตำบล"
              >
                <option value="all">ทุกตำบล (7 แห่ง)</option>
                {tambons.map((t) => (
                  <option key={t} value={t}>
                    ตำบล{t}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={unitChartData} margin={{ top: 16, right: 20, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 12, fill: '#475569' }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                  unit={activeKpi.unit === '%' ? '%' : ''}
                />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const item = payload[0].payload as (typeof unitChartData)[number];
                    return (
                      <div className="bg-white border border-slate-200 rounded-lg p-3 text-xs space-y-1 shadow-sm">
                        <div className="font-semibold text-slate-900">{item.fullName}</div>
                        <div className="text-slate-500">
                          ตำบล{item.tambon} · รหัส {item.hospcode}
                        </div>
                        {item.hasData ? (
                          <>
                            <div className="font-mono text-slate-800">
                              อัตรา: <strong>{item.rate.toFixed(2)} {activeKpi.unit}</strong>
                            </div>
                            {item.targetPop > 0 && (
                              <div className="font-mono text-slate-600">
                                ผลงาน {formatThaiNumber(item.resultCount)} / เป้า{' '}
                                {formatThaiNumber(item.targetPop)} คน
                              </div>
                            )}
                            <div className={`font-medium ${STATUS_TEXT_COLOR[item.status]}`}>
                              {getStatusLabel(item.status)} · {item.gapLabel}
                            </div>
                          </>
                        ) : (
                          <div className="text-slate-400">ยังไม่มีข้อมูลตารางนี้</div>
                        )}
                      </div>
                    );
                  }}
                />
                <ReferenceLine
                  y={activeKpi.targetPass}
                  stroke="#0F766E"
                  strokeDasharray="4 4"
                  label={{
                    value: `เป้า ${activeKpi.targetPass}`,
                    position: 'insideTopRight',
                    fill: '#0F766E',
                    fontSize: 11,
                  }}
                />
                <Bar dataKey="rate" radius={[4, 4, 0, 0]} maxBarSize={48}>
                  {unitChartData.map((entry) => (
                    <Cell
                      key={entry.hospcode}
                      fill={entry.hasData ? BAR_FILL_COLOR[entry.status] : '#CBD5E1'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Service Plan KPI Scorecard + Inline Firestore Target Editor */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              ตารางสรุปตัวชี้วัด Service Plan และปรับเกณฑ์เป้าหมาย (บันทึกลง Firestore)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              แสดงข้อมูลระดับอำเภอ พร้อมคำนวณจำนวนคนที่ต้องเร่งติดตามเพิ่ม และสามารถแก้เกณฑ์เป้าแล้วกดบันทึกได้ทันที
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setBranchFilter('all')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                branchFilter === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ทุกสาขา
            </button>
            {SERVICE_PLAN_BRANCHES.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setBranchFilter(b.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  branchFilter === b.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {b.shortLabel}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4">ตัวชี้วัด Service Plan / ตาราง HDC</th>
                <th className="py-3 px-3 text-right">เป้าหมาย</th>
                <th className="py-3 px-3 text-right">ผลงาน</th>
                <th className="py-3 px-3 text-right">อัตรา</th>
                <th className="py-3 px-3 text-right">เกณฑ์ผ่าน</th>
                <th className="py-3 px-3 text-right">ต้องทำเพิ่ม</th>
                <th className="py-3 px-3 text-center">สถานะ</th>
                <th className="py-3 px-4 text-right">บันทึกเป้า</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {displayedKpis.map((kpi) => {
                const cur = latestSnapshot?.districtMetrics[kpi.code];
                const gap = computeKpiGapInfo(cur, kpi);
                const status = gap?.status ?? null;
                const draft = targetDrafts[kpi.id] || {
                  pass: String(kpi.targetPass),
                  warn: String(kpi.targetWarn),
                };
                const changed = Number(draft.pass) !== kpi.targetPass;
                const isSelectedRow = activeKpi?.code === kpi.code;

                return (
                  <tr
                    key={kpi.code}
                    className={`hover:bg-slate-50 ${isSelectedRow ? 'bg-[#F0FDFA]/50' : ''}`}
                  >
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => setSelectedKpiCode(kpi.code)}
                        className="text-left group"
                      >
                        <div className="font-medium text-slate-900 group-hover:text-[#0F766E]">
                          {kpi.titleTh}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
                          <span>{KPI_GROUP_META[kpi.group].shortLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-slate-600">{kpi.hdcTable}</span>
                          <span aria-hidden="true">·</span>
                          <span>{kpi.direction === 'higher_better' ? 'สูงกว่ายิ่งดี' : 'ต่ำกว่ายิ่งดี'}</span>
                        </div>
                      </button>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600">
                      {cur && cur.targetPop > 0 ? formatThaiNumber(cur.targetPop) : '-'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                      {cur && cur.targetPop > 0 ? formatThaiNumber(cur.resultCount) : '-'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                      {cur ? `${cur.rate.toFixed(2)} ${kpi.unit}` : '-'}
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <span className="text-xs text-slate-400">
                          {kpi.direction === 'higher_better' ? '≥' : '≤'}
                        </span>
                        <input
                          type="number"
                          step="0.1"
                          value={draft.pass}
                          onChange={(e) =>
                            setTargetDrafts((prev) => ({
                              ...prev,
                              [kpi.id]: { ...draft, pass: e.target.value },
                            }))
                          }
                          className="w-16 text-right text-xs font-mono tabular-nums border border-slate-300 rounded px-1.5 py-1 focus:outline-none focus:border-[#0F766E]"
                          aria-label={`เกณฑ์ผ่าน ${kpi.shortLabel}`}
                        />
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                      {gap ? (
                        <span
                          className={
                            gap.neededCount > 0 ? 'font-medium text-[#B91C1C]' : 'text-slate-500'
                          }
                        >
                          {gap.label}
                        </span>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-center whitespace-nowrap">
                      {status ? (
                        <span className={`text-xs font-medium ${STATUS_TEXT_COLOR[status]}`}>
                          {getStatusLabel(status)}
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400">รอซิงค์</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => void handleSaveInlineTarget(kpi)}
                        disabled={savingKpiId === kpi.id || !changed}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 transition-colors ${
                          changed
                            ? 'bg-[#0F766E] border-[#0F766E] text-white hover:bg-[#0D5E58]'
                            : 'border-slate-200 text-slate-400 bg-slate-50'
                        } disabled:opacity-60`}
                      >
                        {savingKpiId === kpi.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Check className="w-3 h-3" />
                        )}
                        บันทึก
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 7-Unit Matrix across Service Plan KPIs */}
      {latestSnapshot && matrixKpis.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200">
            <h3 className="text-base font-semibold text-slate-900">
              ตารางเปรียบเทียบรายหน่วยบริการ 7 แห่ง (กลุ่มตัวชี้วัด Service Plan)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              แสดงร้อยละผลงานจริงราย รพ.แม่ข่าย / รพ.สต. พร้อมสีสถานะเทียบเกณฑ์เป้าหมายระดับอำเภอ
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                  <th className="py-3 px-4">หน่วยบริการ</th>
                  <th className="py-3 px-3">ตำบล</th>
                  {matrixKpis.map((k) => (
                    <th key={k.code} className="py-3 px-3 text-right whitespace-nowrap">
                      <div>{k.shortLabel}</div>
                      <div className="text-[10px] font-mono text-slate-400">
                        {k.direction === 'higher_better' ? '≥' : '≤'} {k.targetPass}
                        {k.unit}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {latestSnapshot.unitSummaries.map((u) => (
                  <tr key={u.hospcode} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-medium text-slate-900 whitespace-nowrap">
                      {u.name}
                      <span className="ml-1.5 text-[11px] font-mono text-slate-400">
                        {u.hospcode}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{u.tambon}</td>
                    {matrixKpis.map((k) => {
                      const m = u.metrics[k.code];
                      const st = m
                        ? evaluateKpiStatus(m.rate, k.targetPass, k.targetWarn, k.direction)
                        : null;
                      return (
                        <td
                          key={k.code}
                          className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                            st ? `${STATUS_TEXT_COLOR[st]} font-medium` : 'text-slate-400'
                          }`}
                        >
                          {m ? `${m.rate.toFixed(1)}` : '-'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
