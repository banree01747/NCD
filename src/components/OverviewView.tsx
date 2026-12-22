import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Minus, Search } from 'lucide-react';
import {
  analyzeDataQuality,
  computeKpiGapInfo,
  DON_PHUT_UNITS,
  evaluateKpiStatus,
  formatThaiDate,
  formatThaiNumber,
  getStatusLabel,
  getThaiFiscalQuarter,
  KPI_GROUP_META,
  THAI_FISCAL_QUARTERS,
  type FiscalQuarterKey,
  type KpiGroup,
  type KpiStatus,
  type KpiTargetRecord,
  type NcdSnapshotRecord,
} from '../lib/ncd-domain';

interface Props {
  kpis: KpiTargetRecord[];
  allKpis?: KpiTargetRecord[];
  snapshots: NcdSnapshotRecord[];
  latestSnapshot: NcdSnapshotRecord | null;
  prevSnapshot: NcdSnapshotRecord | null;
  onNavigateTab: (
    tab: 'trends' | 'analysis' | 'sync' | 'targets' | 'report' | 'actions' | 'quarterly' | 'service_plan'
  ) => void;
  onSeedBaseline: () => Promise<void>;
  seeding: boolean;
  canEdit?: boolean;
}

const STATUS_TEXT_COLOR: Record<KpiStatus, string> = {
  pass: 'text-[#15803D]',
  warn: 'text-[#B45309]',
  below: 'text-[#B91C1C]',
};

const BAR_FILL_COLOR: Record<KpiStatus, string> = {
  pass: '#0F766E',
  warn: '#D97706',
  below: '#DC2626',
};

const TREND_SERIES_PALETTE: Array<{ code: string; color: string; defaultOn: boolean }> = [
  { code: 'dm_screen', color: '#0F766E', defaultOn: true },
  { code: 'ht_screen', color: '#0284C7', defaultOn: true },
  { code: 'dm_hba1c_ctrl', color: '#D97706', defaultOn: true },
  { code: 'ht_bp_ctrl', color: '#475569', defaultOn: true },
  { code: 'cvd_risk_screen', color: '#059669', defaultOn: false },
  { code: 'ckd_screen', color: '#B91C1C', defaultOn: false },
];

const THAI_SHORT_MONTHS = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
];

function formatThaiMonthYear(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length < 2) return dateStr;
  const yearBeShort = (Number(parts[0]) + 543) % 100;
  const monthIdx = Number(parts[1]) - 1;
  return `${THAI_SHORT_MONTHS[monthIdx] || ''} ${String(yearBeShort).padStart(2, '0')}`;
}

export const OverviewView: React.FC<Props> = ({
  kpis,
  allKpis,
  snapshots,
  latestSnapshot,
  prevSnapshot,
  onNavigateTab,
  onSeedBaseline,
  seeding,
  canEdit = true,
}) => {
  const [groupFilter, setGroupFilter] = useState<'all' | KpiGroup>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | KpiStatus>('all');
  const [tambonFilter, setTambonFilter] = useState<string>('all');
  const [selectedHospcode, setSelectedHospcode] = useState<string>('all');
  const [selectedKpiCode, setSelectedKpiCode] = useState<string>('dm_screen');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [trendMode, setTrendMode] = useState<'monthly' | 'all_snapshots'>('monthly');
  const [activeTrendCodes, setActiveTrendCodes] = useState<string[]>(() =>
    TREND_SERIES_PALETTE.filter((s) => s.defaultOn).map((s) => s.code)
  );
  const [qualityExpanded, setQualityExpanded] = useState(false);

  const dataQualityIssues = useMemo(
    () => analyzeDataQuality(kpis, latestSnapshot, prevSnapshot),
    [kpis, latestSnapshot, prevSnapshot]
  );
  const scopedQualityIssues = useMemo(
    () =>
      selectedHospcode === 'all'
        ? dataQualityIssues
        : dataQualityIssues.filter((i) => i.hospcode === selectedHospcode),
    [dataQualityIssues, selectedHospcode]
  );

  const activeKpi = useMemo(
    () => kpis.find((k) => k.code === selectedKpiCode) || kpis[0] || null,
    [kpis, selectedKpiCode]
  );

  const unitOptions = useMemo(() => {
    const map = new Map(
      DON_PHUT_UNITS.map((u) => [
        u.hospcode,
        { hospcode: u.hospcode, name: u.name, shortName: u.shortName, tambon: u.tambon },
      ])
    );
    for (const u of latestSnapshot?.unitSummaries || []) {
      if (!map.has(u.hospcode)) {
        map.set(u.hospcode, {
          hospcode: u.hospcode,
          name: u.name,
          shortName: u.name,
          tambon: u.tambon,
        });
      }
    }
    return Array.from(map.values());
  }, [latestSnapshot]);

  const selectedUnit = useMemo(
    () =>
      selectedHospcode === 'all'
        ? null
        : unitOptions.find((u) => u.hospcode === selectedHospcode) || null,
    [selectedHospcode, unitOptions]
  );

  const activeMetricsMap = useMemo(() => {
    if (!latestSnapshot) return {};
    if (selectedHospcode === 'all') return latestSnapshot.districtMetrics;
    return (
      latestSnapshot.unitSummaries.find((u) => u.hospcode === selectedHospcode)?.metrics || {}
    );
  }, [latestSnapshot, selectedHospcode]);

  const prevMetricsMap = useMemo(() => {
    if (!prevSnapshot) return null;
    if (selectedHospcode === 'all') return prevSnapshot.districtMetrics;
    return (
      prevSnapshot.unitSummaries.find((u) => u.hospcode === selectedHospcode)?.metrics || null
    );
  }, [prevSnapshot, selectedHospcode]);

  const handleSelectUnit = (hospcode: string) => {
    setSelectedHospcode(hospcode);
    if (hospcode !== 'all' && tambonFilter !== 'all') {
      const unit = unitOptions.find((u) => u.hospcode === hospcode);
      if (unit && unit.tambon !== tambonFilter) {
        setTambonFilter('all');
      }
    }
  };

  const tambons = useMemo(
    () => Array.from(new Set(DON_PHUT_UNITS.map((u) => u.tambon))),
    []
  );

  const summaryCounts = useMemo(() => {
    if (!latestSnapshot) return { pass: 0, warn: 0, below: 0, total: kpis.length };
    let pass = 0;
    let warn = 0;
    let below = 0;
    for (const kpi of kpis) {
      const m = activeMetricsMap[kpi.code];
      if (!m) continue;
      const status = evaluateKpiStatus(m.rate, kpi.targetPass, kpi.targetWarn, kpi.direction);
      if (status === 'pass') pass += 1;
      else if (status === 'warn') warn += 1;
      else below += 1;
    }
    return { pass, warn, below, total: kpis.length };
  }, [kpis, latestSnapshot, activeMetricsMap]);

  const groupCards = useMemo(() => {
    const groups: KpiGroup[] = ['screening', 'control', 'cvd_ckd', 'incidence_mortality'];
    return groups.map((g) => {
      const items = kpis.filter((k) => k.group === g);
      const first = items[0];
      const metric = first && latestSnapshot ? activeMetricsMap[first.code] : null;
      const prevMetric = first && prevMetricsMap ? prevMetricsMap[first.code] : null;
      const delta =
        metric && prevMetric ? Number((metric.rate - prevMetric.rate).toFixed(2)) : null;
      const passCount = latestSnapshot
        ? items.filter((k) => {
            const m = activeMetricsMap[k.code];
            return m && evaluateKpiStatus(m.rate, k.targetPass, k.targetWarn, k.direction) === 'pass';
          }).length
        : 0;
      const status =
        first && metric
          ? evaluateKpiStatus(metric.rate, first.targetPass, first.targetWarn, first.direction)
          : null;
      return {
        group: g,
        meta: KPI_GROUP_META[g],
        leadKpi: first,
        rate: metric?.rate ?? null,
        delta,
        passCount,
        totalCount: items.length,
        status,
      };
    });
  }, [kpis, latestSnapshot, activeMetricsMap, prevMetricsMap]);

  const unitChartData = useMemo(() => {
    if (!latestSnapshot || !activeKpi) return [];
    return latestSnapshot.unitSummaries
      .filter((u) => tambonFilter === 'all' || u.tambon === tambonFilter)
      .map((u) => {
        const m = u.metrics[activeKpi.code];
        const rate = m?.rate ?? 0;
        const status = evaluateKpiStatus(
          rate,
          activeKpi.targetPass,
          activeKpi.targetWarn,
          activeKpi.direction
        );
        const unitMeta = DON_PHUT_UNITS.find((d) => d.hospcode === u.hospcode);
        const gap = computeKpiGapInfo(m, activeKpi);
        return {
          hospcode: u.hospcode,
          name: unitMeta?.shortName || u.name,
          fullName: u.name,
          tambon: u.tambon,
          rate,
          targetPop: m?.targetPop ?? 0,
          resultCount: m?.resultCount ?? 0,
          gapLabel: gap?.label || '-',
          status,
        };
      });
  }, [latestSnapshot, activeKpi, tambonFilter]);

  const availableTrendSeries = useMemo(() => {
    const byCode = new Map(kpis.map((k) => [k.code, k]));
    return TREND_SERIES_PALETTE.map((item) => {
      const kpi = byCode.get(item.code);
      if (!kpi) return null;
      return { ...item, kpi };
    }).filter((x): x is { code: string; color: string; defaultOn: boolean; kpi: KpiTargetRecord } => x !== null);
  }, [kpis]);

  const trend6MonthStats = useMemo(() => {
    if (!latestSnapshot || snapshots.length === 0) {
      return { data: [] as Array<Record<string, string | number | null>>, monthCount: 0, snapshotCount: 0, windowStartDate: '' };
    }
    const anchor = new Date(`${latestSnapshot.snapshotDate}T00:00:00Z`);
    const cutoff = new Date(anchor);
    cutoff.setUTCMonth(cutoff.getUTCMonth() - 5);
    cutoff.setUTCDate(1);
    const cutoffStr = Number.isNaN(cutoff.getTime()) ? '' : cutoff.toISOString().slice(0, 10);

    const withinWindow = [...snapshots]
      .filter((s) => !cutoffStr || s.snapshotDate >= cutoffStr)
      .sort((a, b) => a.snapshotDate.localeCompare(b.snapshotDate));

    const monthBucket = new Map<string, NcdSnapshotRecord>();
    for (const snap of withinWindow) {
      const ym = snap.snapshotDate.slice(0, 7);
      monthBucket.set(ym, snap); // keeps latest snapshot within each month
    }

    const chosenSnapshots =
      trendMode === 'monthly'
        ? Array.from(monthBucket.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([, s]) => s)
        : withinWindow;

    const data = chosenSnapshots.map((snap) => {
      const metricsMap =
        selectedHospcode === 'all'
          ? snap.districtMetrics
          : snap.unitSummaries.find((u) => u.hospcode === selectedHospcode)?.metrics || {};
      const row: Record<string, string | number | null> = {
        label:
          trendMode === 'monthly'
            ? formatThaiMonthYear(snap.snapshotDate)
            : formatThaiDate(snap.snapshotDate),
        period: snap.periodLabel,
        dateLabel: formatThaiDate(snap.snapshotDate),
      };
      for (const s of availableTrendSeries) {
        row[s.code] = metricsMap[s.code]?.rate ?? null;
      }
      return row;
    });

    return {
      data,
      monthCount: monthBucket.size,
      snapshotCount: withinWindow.length,
      windowStartDate: cutoffStr,
    };
  }, [snapshots, latestSnapshot, trendMode, selectedHospcode, availableTrendSeries]);

  const toggleTrendSeries = (code: string) => {
    setActiveTrendCodes((prev) => {
      if (prev.includes(code)) {
        return prev.length > 1 ? prev.filter((c) => c !== code) : prev;
      }
      return [...prev, code];
    });
  };

  // Quarterly DM & HT New Cases (Incidence) summary computed strictly from real snapshots
  const incidenceSummary = useMemo(() => {
    const pool = allKpis && allKpis.length > 0 ? allKpis : kpis;
    const dmKpi = pool.find((k) => k.code === 'new_dm_incidence') || {
      code: 'new_dm_incidence',
      shortLabel: 'DM รายใหม่',
      hdcTable: 's_dm_incidence',
      unit: '%',
      direction: 'lower_better' as const,
      targetPass: 2.5,
      targetWarn: 3.5,
    };
    const htKpi = pool.find((k) => k.code === 'sp_ht_incidence') || {
      code: 'sp_ht_incidence',
      shortLabel: 'HT รายใหม่',
      hdcTable: 's_ht_incidence',
      unit: '%',
      direction: 'lower_better' as const,
      targetPass: 3.0,
      targetWarn: 4.5,
    };

    const currentFy = latestSnapshot?.fiscalYear || '';
    const currentQuarter: FiscalQuarterKey | null = latestSnapshot
      ? getThaiFiscalQuarter(latestSnapshot.snapshotDate)
      : null;

    const getScopedMetric = (snap: NcdSnapshotRecord | null, code: string) => {
      if (!snap) return null;
      if (selectedHospcode === 'all') return snap.districtMetrics[code] || null;
      return snap.unitSummaries.find((u) => u.hospcode === selectedHospcode)?.metrics[code] || null;
    };

    const fySnapshots = snapshots
      .filter((s) => !currentFy || s.fiscalYear === currentFy)
      .sort((a, b) => b.snapshotDate.localeCompare(a.snapshotDate));

    const latestByQuarter: Record<FiscalQuarterKey, NcdSnapshotRecord | null> = {
      Q1: null,
      Q2: null,
      Q3: null,
      Q4: null,
    };
    for (const s of fySnapshots) {
      const q = getThaiFiscalQuarter(s.snapshotDate);
      if (!latestByQuarter[q]) latestByQuarter[q] = s;
    }

    const qOrder: FiscalQuarterKey[] = ['Q1', 'Q2', 'Q3', 'Q4'];
    const curIdx = currentQuarter ? qOrder.indexOf(currentQuarter) : -1;
    let prevQuarterSnap: NcdSnapshotRecord | null = null;
    if (curIdx > 0) {
      for (let i = curIdx - 1; i >= 0; i -= 1) {
        if (latestByQuarter[qOrder[i]]) {
          prevQuarterSnap = latestByQuarter[qOrder[i]];
          break;
        }
      }
    }

    const buildCard = (
      key: 'dm' | 'ht',
      title: string,
      subtitle: string,
      kpiMeta: {
        code: string;
        hdcTable: string;
        unit: string;
        direction: 'higher_better' | 'lower_better';
        targetPass: number;
        targetWarn: number;
      }
    ) => {
      const cur = getScopedMetric(latestSnapshot, kpiMeta.code);
      const prevQ = getScopedMetric(prevQuarterSnap, kpiMeta.code);
      const hasCount = Boolean(cur && (cur.targetPop > 0 || cur.resultCount > 0));
      const status = cur
        ? evaluateKpiStatus(cur.rate, kpiMeta.targetPass, kpiMeta.targetWarn, kpiMeta.direction)
        : null;
      const qoqRateDelta =
        cur && prevQ ? Number((cur.rate - prevQ.rate).toFixed(2)) : null;
      const qoqCaseDelta =
        hasCount && prevQ && (prevQ.targetPop > 0 || prevQ.resultCount > 0)
          ? cur!.resultCount - prevQ.resultCount
          : null;
      return {
        key,
        title,
        subtitle,
        code: kpiMeta.code,
        hdcTable: kpiMeta.hdcTable,
        targetPass: kpiMeta.targetPass,
        targetWarn: kpiMeta.targetWarn,
        unit: kpiMeta.unit,
        rate: cur?.rate ?? null,
        resultCount: cur?.resultCount ?? 0,
        targetPop: cur?.targetPop ?? 0,
        hasCount,
        status,
        qoqRateDelta,
        qoqCaseDelta,
      };
    };

    const quarterRows = THAI_FISCAL_QUARTERS.map((q) => {
      const snap = latestByQuarter[q.key];
      const dm = getScopedMetric(snap, dmKpi.code);
      const ht = getScopedMetric(snap, htKpi.code);
      return {
        key: q.key,
        shortLabel: q.key,
        monthsLabel: q.monthsLabel,
        hasSnap: Boolean(snap),
        snapshotDate: snap?.snapshotDate || '',
        dmRate: dm?.rate ?? null,
        dmCases: dm && (dm.targetPop > 0 || dm.resultCount > 0) ? dm.resultCount : null,
        htRate: ht?.rate ?? null,
        htCases: ht && (ht.targetPop > 0 || ht.resultCount > 0) ? ht.resultCount : null,
        isCurrent: q.key === currentQuarter,
      };
    });

    const currentQuarterMeta = currentQuarter
      ? THAI_FISCAL_QUARTERS.find((q) => q.key === currentQuarter) || null
      : null;

    return {
      currentFy,
      currentQuarterMeta,
      hasPrevQuarter: Boolean(prevQuarterSnap),
      prevQuarterKey: prevQuarterSnap ? getThaiFiscalQuarter(prevQuarterSnap.snapshotDate) : null,
      dmCard: buildCard(
        'dm',
        'ผู้ป่วยเบาหวานรายใหม่ (DM New Cases)',
        'อุบัติการณ์ในกลุ่มเสี่ยง DM',
        dmKpi
      ),
      htCard: buildCard(
        'ht',
        'ผู้ป่วยความดันโลหิตสูงรายใหม่ (HT New Cases)',
        'อุบัติการณ์ในกลุ่มเสี่ยง HT (Service Plan)',
        htKpi
      ),
      quarterRows,
    };
  }, [allKpis, kpis, latestSnapshot, snapshots, selectedHospcode]);

  const filteredKpis = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return kpis.filter((kpi) => {
      if (groupFilter !== 'all' && kpi.group !== groupFilter) return false;
      const m = activeMetricsMap[kpi.code];
      const status = m
        ? evaluateKpiStatus(m.rate, kpi.targetPass, kpi.targetWarn, kpi.direction)
        : null;
      if (statusFilter !== 'all' && status !== statusFilter) return false;
      if (
        q &&
        !kpi.titleTh.toLowerCase().includes(q) &&
        !kpi.code.toLowerCase().includes(q) &&
        !kpi.hdcTable.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [kpis, groupFilter, statusFilter, searchQuery, activeMetricsMap]);

  if (!latestSnapshot) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-2xl mx-auto mt-8">
        <h2 className="text-xl font-semibold text-slate-900 mb-2">
          ยังไม่มีข้อมูลตัวชี้วัดในฐานข้อมูลกลาง
        </h2>
        <p className="text-sm text-slate-600 mb-6 leading-relaxed">
          เริ่มต้นโดยการซิงค์ข้อมูลจาก HDC Open Data ของจังหวัดสระบุรี นำเข้าไฟล์ CSV/JSON ที่ส่งออกจากระบบ HDC หรือสร้างชุดข้อมูลฐานตัวอย่าง 4 สัปดาห์สำหรับทดสอบกราฟและการวิเคราะห์ AI
        </p>
        {canEdit ? (
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              onClick={() => onNavigateTab('sync')}
              className="px-5 py-2.5 bg-[#0F766E] text-white text-sm font-medium rounded-lg hover:bg-[#0D5E58] transition-colors whitespace-nowrap shrink-0"
            >
              เชื่อมต่อ HDC / นำเข้า CSV
            </button>
            <button
              onClick={() => void onSeedBaseline()}
              disabled={seeding}
              className="px-5 py-2.5 bg-white border border-slate-300 text-slate-800 text-sm font-medium rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {seeding ? 'กำลังบันทึกข้อมูลฐาน...' : 'สร้างข้อมูลฐานตัวอย่าง 4 สัปดาห์'}
            </button>
          </div>
        ) : (
          <p className="text-xs text-slate-500">
            กรุณารอผู้ดูแลระบบหลัก คปสอ. ดอนพุด ซิงค์ข้อมูลสำหรับปีงบประมาณนี้
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Data Quality / Missing / Anomaly Alert Strip */}
      {scopedQualityIssues.length > 0 && (
        <section className="bg-white border border-[#FDE68A] rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 bg-[#FFFBEB] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-[#B45309] font-medium">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                ตรวจพบข้อมูลขาดหรือผิดปกติ {scopedQualityIssues.length} รายการ
                {selectedUnit ? ` (${selectedUnit.shortName})` : ' ในรอบนี้'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setQualityExpanded((v) => !v)}
              className="text-[#0F766E] font-semibold hover:underline whitespace-nowrap"
            >
              {qualityExpanded ? 'ซ่อนรายการ' : 'ตรวจสอบรายละเอียด'}
            </button>
          </div>
          {qualityExpanded && (
            <div className="p-3 space-y-1.5 max-h-48 overflow-y-auto border-t border-[#FDE68A]">
              {scopedQualityIssues.slice(0, 20).map((issue) => (
                <div
                  key={issue.id}
                  className={`text-xs px-3 py-1.5 rounded border ${
                    issue.severity === 'critical'
                      ? 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  <strong className="font-semibold">{issue.unitName}:</strong> {issue.message}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Contextual summary line + Unit scope selector (zero-pill unboxed metadata) */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            {selectedUnit
              ? `ภาพรวมสถานการณ์ NCDs · ${selectedUnit.name}`
              : 'ภาพรวมสถานการณ์ NCDs คปสอ. ดอนพุด'}
          </h2>
          <p className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {selectedUnit && (
              <>
                <span className="font-mono text-[#0F766E] font-medium">
                  รหัส {selectedUnit.hospcode}
                </span>
                <span aria-hidden="true">·</span>
                <span>ตำบล{selectedUnit.tambon}</span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span>{latestSnapshot.periodLabel}</span>
            <span aria-hidden="true">·</span>
            <span>ข้อมูล ณ {formatThaiDate(latestSnapshot.snapshotDate)}</span>
            <span aria-hidden="true">·</span>
            <span>แหล่งที่มา: {latestSnapshot.sourceLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">ปีงบฯ {latestSnapshot.fiscalYear}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-4 text-xs tabular-nums">
            <span className="text-[#15803D] font-medium whitespace-nowrap">
              ผ่านเกณฑ์ <span className="font-mono text-sm ml-1">{summaryCounts.pass}</span>
            </span>
            <span className="text-[#B45309] font-medium whitespace-nowrap">
              เฝ้าระวัง <span className="font-mono text-sm ml-1">{summaryCounts.warn}</span>
            </span>
            <span className="text-[#B91C1C] font-medium whitespace-nowrap">
              ต่ำกว่าเกณฑ์ <span className="font-mono text-sm ml-1">{summaryCounts.below}</span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={selectedHospcode}
              onChange={(e) => handleSelectUnit(e.target.value)}
              className="text-xs font-medium border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-800 focus:outline-none focus:border-[#0F766E]"
              aria-label="เลือกดูข้อมูลเฉพาะรายหน่วยบริการ"
            >
              <option value="all">
                ทุกหน่วยบริการ · ภาพรวมอำเภอ ({unitOptions.length} แห่ง)
              </option>
              {unitOptions.map((u) => (
                <option key={u.hospcode} value={u.hospcode}>
                  {u.hospcode} · {u.name} (ต.{u.tambon})
                </option>
              ))}
            </select>
            {selectedHospcode !== 'all' && (
              <button
                type="button"
                onClick={() => handleSelectUnit('all')}
                className="px-3 py-2 border border-slate-300 bg-white text-xs font-medium text-slate-700 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                ดูภาพรวมอำเภอ
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 4-column KPI group strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {groupCards.map((card) => {
          const isPositiveMove =
            card.delta !== null && card.leadKpi
              ? card.leadKpi.direction === 'higher_better'
                ? card.delta > 0
                : card.delta < 0
              : null;

          return (
            <button
              key={card.group}
              type="button"
              onClick={() => {
                setGroupFilter(card.group);
                if (card.leadKpi) setSelectedKpiCode(card.leadKpi.code);
              }}
              className={`text-left bg-white border rounded-xl p-5 transition-colors hover:border-slate-300 ${
                groupFilter === card.group ? 'border-[#0F766E]' : 'border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500 mb-3">
                <span className="truncate font-medium text-slate-700">{card.meta.shortLabel}</span>
                <span className="font-mono tabular-nums shrink-0">
                  {card.passCount}/{card.totalCount} ผ่าน
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <div className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  {card.rate !== null ? formatThaiNumber(card.rate, 1) : '-'}
                  <span className="text-xs font-normal text-slate-500 ml-1">
                    {card.leadKpi?.unit || ''}
                  </span>
                </div>
                {card.delta !== null && (
                  <span
                    className={`inline-flex items-center gap-0.5 text-xs font-mono tabular-nums ${
                      isPositiveMove
                        ? 'text-[#15803D]'
                        : card.delta === 0
                        ? 'text-slate-500'
                        : 'text-[#B91C1C]'
                    }`}
                  >
                    {card.delta > 0 ? (
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    ) : card.delta < 0 ? (
                      <ArrowDownRight className="w-3.5 h-3.5" />
                    ) : (
                      <Minus className="w-3.5 h-3.5" />
                    )}
                    {card.delta > 0 ? `+${card.delta.toFixed(1)}` : card.delta.toFixed(1)}
                  </span>
                )}
              </div>
              <div className="mt-2 flex items-center justify-between text-xs text-slate-500 gap-2">
                <span className="truncate">{card.leadKpi?.shortLabel}</span>
                {card.status && (
                  <span className={`font-medium shrink-0 ${STATUS_TEXT_COLOR[card.status]}`}>
                    {getStatusLabel(card.status)}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Quarterly DM & HT New Cases (Incidence) Summary Card */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 lg:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              ผู้ป่วยเบาหวานและความดันโลหิตสูงรายใหม่ (New Cases) ประจำไตรมาส
              {selectedUnit ? ` · ${selectedUnit.shortName}` : ''}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {incidenceSummary.currentQuarterMeta
                ? `${incidenceSummary.currentQuarterMeta.key} (${incidenceSummary.currentQuarterMeta.monthsLabel}) · ปีงบประมาณ ${incidenceSummary.currentFy}`
                : 'ติดตามอัตราอุบัติการณ์ในพื้นที่ คปสอ. ดอนพุด'}
              {incidenceSummary.hasPrevQuarter && incidenceSummary.prevQuarterKey
                ? ` · เทียบกับ ${incidenceSummary.prevQuarterKey}`
                : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('quarterly')}
            className="text-xs font-medium text-[#0F766E] hover:underline whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            ดูเปรียบเทียบรายไตรมาส Q1–Q4 →
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[incidenceSummary.dmCard, incidenceSummary.htCard].map((item) => {
            const isGoodMove = item.qoqRateDelta !== null ? item.qoqRateDelta < 0 : null;
            return (
              <div
                key={item.key}
                className="border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3 bg-slate-50/40"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900">{item.title}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {item.subtitle} · ตาราง{' '}
                      <span className="font-mono">{item.hdcTable}</span> · เป้า ≤{' '}
                      <span className="font-mono tabular-nums">{item.targetPass}%</span>
                    </div>
                  </div>
                  {item.status ? (
                    <span
                      className={`text-xs font-semibold whitespace-nowrap shrink-0 ${STATUS_TEXT_COLOR[item.status]}`}
                    >
                      {getStatusLabel(item.status)}
                    </span>
                  ) : (
                    <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">
                      รอซิงค์
                    </span>
                  )}
                </div>

                {item.rate !== null ? (
                  <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
                    <div>
                      {item.hasCount ? (
                        <div className="flex items-baseline gap-2">
                          <span className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                            {formatThaiNumber(item.resultCount)}
                          </span>
                          <span className="text-xs text-slate-600">
                            รายใหม่
                            {item.targetPop > 0
                              ? ` / กลุ่มเสี่ยง ${formatThaiNumber(item.targetPop)} คน`
                              : ''}
                          </span>
                        </div>
                      ) : (
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                            {formatThaiNumber(item.rate, 2)}
                          </span>
                          <span className="text-xs text-slate-600">{item.unit}</span>
                        </div>
                      )}
                      <div className="text-[11px] text-slate-500 mt-1">
                        {item.hasCount ? (
                          <>
                            อัตราอุบัติการณ์{' '}
                            <span className="font-mono font-medium text-slate-800 tabular-nums">
                              {formatThaiNumber(item.rate, 2)}%
                            </span>
                          </>
                        ) : (
                          'ยังไม่มีตัวเลขจำนวนรายในรอบนี้ (แสดงอัตราอุบัติการณ์จาก HDC)'
                        )}
                      </div>
                    </div>

                    {item.qoqRateDelta !== null && (
                      <div
                        className={`text-right text-xs font-mono tabular-nums ${
                          isGoodMove
                            ? 'text-[#15803D]'
                            : item.qoqRateDelta === 0
                            ? 'text-slate-500'
                            : 'text-[#B91C1C]'
                        }`}
                      >
                        <div className="inline-flex items-center gap-0.5 font-medium">
                          {item.qoqRateDelta > 0 ? (
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          ) : item.qoqRateDelta < 0 ? (
                            <ArrowDownRight className="w-3.5 h-3.5" />
                          ) : (
                            <Minus className="w-3.5 h-3.5" />
                          )}
                          {item.qoqRateDelta > 0
                            ? `+${item.qoqRateDelta.toFixed(2)}%`
                            : `${item.qoqRateDelta.toFixed(2)}%`}
                        </div>
                        {item.qoqCaseDelta !== null && (
                          <div className="text-[10px] text-slate-500">
                            ({item.qoqCaseDelta > 0 ? `+${item.qoqCaseDelta}` : item.qoqCaseDelta}{' '}
                            ราย เทียบ {incidenceSummary.prevQuarterKey})
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-3 pt-1 text-xs text-slate-500">
                    <span>ยังไม่มีข้อมูลอัตราอุบัติการณ์ในรอบล่าสุด</span>
                    {item.key === 'ht' && (
                      <button
                        type="button"
                        onClick={() => onNavigateTab('service_plan')}
                        className="text-[#0F766E] font-medium hover:underline whitespace-nowrap"
                      >
                        ไปหน้า Service Plan →
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Compact Q1–Q4 Thai fiscal quarter incidence strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1 border-t border-slate-100">
          {incidenceSummary.quarterRows.map((q) => (
            <div
              key={q.key}
              className={`rounded-lg border px-3 py-2 text-xs ${
                q.isCurrent
                  ? 'border-[#0F766E] bg-[#F0FDFA]/60'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex items-center justify-between gap-1 text-[11px]">
                <span className={q.isCurrent ? 'font-semibold text-[#0F766E]' : 'font-medium text-slate-700'}>
                  {q.shortLabel} ({q.monthsLabel})
                </span>
                {q.isCurrent && (
                  <span className="text-[10px] font-medium text-[#0F766E]">ล่าสุด</span>
                )}
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 font-mono tabular-nums text-[11px]">
                <span className="text-slate-600">
                  DM:{' '}
                  <strong className="text-slate-900">
                    {q.dmCases !== null
                      ? `${formatThaiNumber(q.dmCases)} ราย`
                      : q.dmRate !== null
                      ? `${q.dmRate.toFixed(2)}%`
                      : '-'}
                  </strong>
                </span>
                <span className="text-slate-600">
                  HT:{' '}
                  <strong className="text-slate-900">
                    {q.htCases !== null
                      ? `${formatThaiNumber(q.htCases)} ราย`
                      : q.htRate !== null
                      ? `${q.htRate.toFixed(2)}%`
                      : '-'}
                  </strong>
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Unit comparison chart */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-5">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              เปรียบเทียบผลงานรายหน่วยบริการเทียบเกณฑ์เป้าหมาย
            </h3>
            {activeKpi && (
              <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
                <span>
                  {activeKpi.titleTh} · เป้าหมาย {activeKpi.direction === 'higher_better' ? '≥' : '≤'}{' '}
                  <span className="font-mono tabular-nums">{activeKpi.targetPass}</span>{' '}
                  {activeKpi.unit}
                </span>
                {selectedUnit && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#0F766E] font-medium">
                      กำลังเน้น: {selectedUnit.shortName} ({selectedUnit.hospcode})
                    </span>
                  </>
                )}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={activeKpi?.code || ''}
              onChange={(e) => setSelectedKpiCode(e.target.value)}
              className="text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-800 focus:outline-none focus:border-[#0F766E]"
              aria-label="เลือกตัวชี้วัดสำหรับแสดงกราฟ"
            >
              {kpis.map((k) => (
                <option key={k.code} value={k.code}>
                  {k.shortLabel} — {k.titleTh.slice(0, 42)}
                </option>
              ))}
            </select>
            <select
              value={tambonFilter}
              onChange={(e) => setTambonFilter(e.target.value)}
              className="text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-800 focus:outline-none focus:border-[#0F766E]"
              aria-label="กรองตามตำบล"
            >
              <option value="all">ทุกตำบล ({DON_PHUT_UNITS.length} หน่วย)</option>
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
            <BarChart
              data={unitChartData}
              margin={{ top: 16, right: 20, left: 4, bottom: 10 }}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
              <XAxis
                dataKey="name"
                tick={{ fill: '#334155', fontSize: 12 }}
                axisLine={{ stroke: '#CBD5E1' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: '#64748B', fontSize: 12, fontFamily: 'IBM Plex Mono' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                cursor={{ fill: '#F1F5F9' }}
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const row = payload[0]?.payload as {
                    fullName: string;
                    hospcode: string;
                    rate: number;
                    targetPop: number;
                    resultCount: number;
                    gapLabel: string;
                  };
                  return (
                    <div className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs shadow-sm space-y-1">
                      <div className="font-semibold text-slate-900">
                        {row.fullName} ({row.hospcode})
                      </div>
                      <div className="font-mono tabular-nums text-slate-700">
                        {activeKpi?.shortLabel}: {row.rate.toFixed(2)} {activeKpi?.unit}
                      </div>
                      {row.targetPop > 0 && (
                        <div className="font-mono tabular-nums text-slate-500">
                          ผลงาน {formatThaiNumber(row.resultCount)} / {formatThaiNumber(row.targetPop)} คน
                        </div>
                      )}
                      <div className="font-medium text-[#0F766E]">{row.gapLabel}</div>
                    </div>
                  );
                }}
              />
              {activeKpi && (
                <ReferenceLine
                  y={activeKpi.targetPass}
                  stroke="#0F172A"
                  strokeDasharray="4 4"
                  label={{
                    value: `เป้า ${activeKpi.targetPass}`,
                    position: 'insideTopRight',
                    fill: '#0F172A',
                    fontSize: 11,
                  }}
                />
              )}
              <Bar
                dataKey="rate"
                radius={[4, 4, 0, 0]}
                maxBarSize={52}
                cursor="pointer"
                onClick={(barData) => {
                  const payload = barData as unknown as { hospcode?: string };
                  if (payload?.hospcode) {
                    handleSelectUnit(
                      selectedHospcode === payload.hospcode ? 'all' : payload.hospcode
                    );
                  }
                }}
              >
                {unitChartData.map((entry) => {
                  const dimmed =
                    selectedHospcode !== 'all' && entry.hospcode !== selectedHospcode;
                  return (
                    <Cell
                      key={entry.hospcode}
                      fill={BAR_FILL_COLOR[entry.status]}
                      fillOpacity={dimmed ? 0.28 : 1}
                    />
                  );
                })}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
          <span>คลิกที่แท่งกราฟของหน่วยบริการเพื่อกรองดูตัวชี้วัดเฉพาะหน่วยนั้นได้ทันที</span>
          <div className="flex flex-wrap items-center gap-5">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#0F766E]" /> ผ่านเกณฑ์
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#D97706]" /> เฝ้าระวัง
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#DC2626]" /> ต่ำกว่าเกณฑ์
            </span>
          </div>
        </div>
      </div>

      {/* 6-month longitudinal trend comparison chart */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              {selectedUnit
                ? `แนวโน้มเปรียบเทียบตัวชี้วัดหลักย้อนหลัง 6 เดือน · ${selectedUnit.shortName}`
                : 'แนวโน้มเปรียบเทียบตัวชี้วัดหลักย้อนหลัง 6 เดือน (ภาพรวมอำเภอ)'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              แสดงข้อมูลจริงที่บันทึกในระบบย้อนหลังสูงสุด 6 เดือน (ปัจจุบันมี{' '}
              <span className="font-mono tabular-nums">{trend6MonthStats.monthCount}</span> เดือน ·{' '}
              <span className="font-mono tabular-nums">{trend6MonthStats.snapshotCount}</span> รอบบันทึก)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setTrendMode('monthly')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  trendMode === 'monthly'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                รายเดือน (6 เดือน)
              </button>
              <button
                type="button"
                onClick={() => setTrendMode('all_snapshots')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  trendMode === 'all_snapshots'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                ทุกรอบบันทึก
              </button>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('trends')}
              className="px-3 py-2 border border-slate-300 bg-white text-xs font-medium text-slate-700 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              ดูแนวโน้มรายตัว
            </button>
          </div>
        </div>

        {/* Interactive series selector */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
          {availableTrendSeries.map((s) => {
            const checked = activeTrendCodes.includes(s.code);
            return (
              <button
                key={s.code}
                type="button"
                onClick={() => toggleTrendSeries(s.code)}
                className={`inline-flex items-center gap-1.5 py-1 transition-opacity whitespace-nowrap ${
                  checked ? 'text-slate-900 font-medium opacity-100' : 'text-slate-400 opacity-70 hover:opacity-100'
                }`}
                aria-pressed={checked}
              >
                <span
                  className="w-3 h-0.5 rounded-full inline-block"
                  style={{ backgroundColor: checked ? s.color : '#CBD5E1' }}
                />
                <span>{s.kpi.shortLabel}</span>
              </button>
            );
          })}
        </div>

        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={trend6MonthStats.data}
              margin={{ top: 12, right: 20, left: 0, bottom: 8 }}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
              <XAxis
                dataKey="label"
                tick={{ fill: '#334155', fontSize: 12 }}
                axisLine={{ stroke: '#CBD5E1' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                axisLine={false}
                tickLine={false}
                domain={[0, 100]}
                unit="%"
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const row = payload[0]?.payload as {
                    label: string;
                    period: string;
                    dateLabel: string;
                  };
                  return (
                    <div className="bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-xs shadow-sm space-y-1.5">
                      <div className="font-semibold text-slate-900">
                        {row.label} <span className="font-normal text-slate-500">({row.dateLabel})</span>
                      </div>
                      <div className="text-[11px] text-slate-500">{row.period}</div>
                      <div className="space-y-1 pt-0.5 border-t border-slate-100">
                        {payload.map((entry) => {
                          const val = typeof entry.value === 'number' ? entry.value : null;
                          return (
                            <div
                              key={String(entry.dataKey)}
                              className="flex items-center justify-between gap-4 font-mono tabular-nums"
                            >
                              <span className="inline-flex items-center gap-1.5 font-sans text-slate-700">
                                <span
                                  className="w-2 h-2 rounded-full"
                                  style={{ backgroundColor: entry.color }}
                                />
                                {entry.name}
                              </span>
                              <span className="font-medium text-slate-900">
                                {val !== null ? `${val.toFixed(2)}%` : '-'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                }}
              />
              {availableTrendSeries
                .filter((s) => activeTrendCodes.includes(s.code))
                .map((s) => (
                  <Line
                    key={s.code}
                    type="monotone"
                    dataKey={s.code}
                    name={s.kpi.shortLabel}
                    stroke={s.color}
                    strokeWidth={2.25}
                    dot={{ r: 4, fill: s.color }}
                    activeDot={{ r: 6 }}
                    connectNulls
                  />
                ))}
            </LineChart>
          </ResponsiveContainer>
        </div>

        {trend6MonthStats.monthCount < 6 && (
          <div className="text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
            <span>
              หมายเหตุ: ขณะนี้มีข้อมูลบันทึกจริง {trend6MonthStats.monthCount} เดือนจากช่วง 6 เดือนล่าสุด เมื่อซิงค์หรือนำเข้าข้อมูลเดือนถัดไป เส้นกราฟจะขยายต่อเนื่องโดยอัตโนมัติ
            </span>
            <button
              type="button"
              onClick={() => onNavigateTab(canEdit ? 'sync' : 'actions')}
              className="text-[#0F766E] font-medium hover:underline whitespace-nowrap shrink-0"
            >
              {canEdit ? 'ซิงค์ / นำเข้าข้อมูลเพิ่ม' : 'ดูแผนแก้ไขตัวชี้วัด'}
            </button>
          </div>
        )}
      </div>

      {/* High-density KPI ledger table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['all', 'screening', 'control', 'cvd_ckd', 'incidence_mortality'] as const).map(
              (g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGroupFilter(g)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    groupFilter === g
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {g === 'all' ? 'ทั้งหมด' : KPI_GROUP_META[g].shortLabel}
                </button>
              )
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedHospcode}
              onChange={(e) => handleSelectUnit(e.target.value)}
              className="text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-800 focus:outline-none focus:border-[#0F766E]"
              aria-label="กรองตารางตามหน่วยบริการ"
            >
              <option value="all">ทุกหน่วยบริการ (ภาพรวมอำเภอ)</option>
              {unitOptions.map((u) => (
                <option key={u.hospcode} value={u.hospcode}>
                  {u.shortName} ({u.hospcode})
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | KpiStatus)}
              className="text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-800 focus:outline-none focus:border-[#0F766E]"
              aria-label="กรองตามสถานะ"
            >
              <option value="all">ทุกสถานะ</option>
              <option value="pass">ผ่านเกณฑ์</option>
              <option value="warn">เฝ้าระวัง</option>
              <option value="below">ต่ำกว่าเกณฑ์</option>
            </select>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาตัวชี้วัด หรือตาราง HDC"
                className="text-xs border border-slate-300 rounded-lg pl-8 pr-3 py-2 w-56 focus:outline-none focus:border-[#0F766E]"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-5">ตัวชี้วัด NCDs</th>
                <th className="py-3 px-3">ตาราง HDC</th>
                <th className="py-3 px-3 text-right">กลุ่มเป้าหมาย</th>
                <th className="py-3 px-3 text-right">ผลงาน</th>
                <th className="py-3 px-3 text-right">
                  {selectedUnit ? `ผลงานหน่วย (${selectedUnit.shortName})` : 'ร้อยละ/ค่า'}
                </th>
                {selectedUnit && (
                  <th className="py-3 px-3 text-right whitespace-nowrap">ภาพรวมอำเภอ</th>
                )}
                <th className="py-3 px-3 text-right">เกณฑ์เป้า</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">ต้องทำเพิ่ม</th>
                <th className="py-3 px-3 text-right">WoW</th>
                <th className="py-3 px-5 text-right">สถานะ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredKpis.length === 0 ? (
                <tr>
                  <td
                    colSpan={selectedUnit ? 10 : 9}
                    className="py-10 text-center text-sm text-slate-500"
                  >
                    ไม่พบตัวชี้วัดตามเงื่อนไขที่กรอง
                  </td>
                </tr>
              ) : (
                filteredKpis.map((kpi) => {
                  const m = activeMetricsMap[kpi.code];
                  const districtM = latestSnapshot.districtMetrics[kpi.code];
                  const prevM = prevMetricsMap?.[kpi.code];
                  const delta = m && prevM ? Number((m.rate - prevM.rate).toFixed(2)) : null;
                  const gap = computeKpiGapInfo(m, kpi);
                  const status = gap?.status ?? null;
                  const isGoodDelta =
                    delta !== null
                      ? kpi.direction === 'higher_better'
                        ? delta > 0
                        : delta < 0
                      : null;

                  return (
                    <tr
                      key={kpi.id}
                      onClick={() => setSelectedKpiCode(kpi.code)}
                      className={`h-11 cursor-pointer transition-colors hover:bg-slate-50 ${
                        selectedKpiCode === kpi.code ? 'bg-[#F0FDFA]/60' : ''
                      }`}
                    >
                      <td className="py-2.5 px-5">
                        <div className="font-medium text-slate-900">{kpi.titleTh}</div>
                        <div className="text-xs text-slate-500">
                          {KPI_GROUP_META[kpi.group].shortLabel}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-xs text-slate-500 whitespace-nowrap">
                        {kpi.hdcTable}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                        {m && m.targetPop > 0 ? formatThaiNumber(m.targetPop) : '-'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                        {m && m.targetPop > 0 ? formatThaiNumber(m.resultCount) : '-'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {m ? `${formatThaiNumber(m.rate, 2)} ${kpi.unit}` : '-'}
                      </td>
                      {selectedUnit && (
                        <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                          {districtM ? `${formatThaiNumber(districtM.rate, 2)} ${kpi.unit}` : '-'}
                        </td>
                      )}
                      <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {kpi.direction === 'higher_better' ? '≥' : '≤'} {kpi.targetPass} {kpi.unit}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        {!gap ? (
                          <span className="text-slate-400">-</span>
                        ) : (
                          <span
                            className={
                              gap.neededCount > 0
                                ? status === 'below'
                                  ? 'text-[#B91C1C] font-medium'
                                  : 'text-[#B45309] font-medium'
                                : 'text-[#15803D]'
                            }
                          >
                            {gap.label}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        {delta === null ? (
                          <span className="text-slate-400">-</span>
                        ) : (
                          <span
                            className={
                              isGoodDelta
                                ? 'text-[#15803D]'
                                : delta === 0
                                ? 'text-slate-500'
                                : 'text-[#B91C1C]'
                            }
                          >
                            {delta > 0 ? `+${delta.toFixed(2)}` : delta.toFixed(2)}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-5 text-right whitespace-nowrap">
                        {status ? (
                          <span className={`text-xs font-medium ${STATUS_TEXT_COLOR[status]}`}>
                            {getStatusLabel(status)}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">ไม่มีข้อมูล</span>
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
    </div>
  );
};
