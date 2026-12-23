import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Download,
  SlidersHorizontal,
  Target,
  TrendingUp,
} from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  DON_PHUT_UNITS,
  isServicePlanGroup,
  type KpiTargetRecord,
  type MetricValue,
  type NcdSnapshotRecord,
} from '../lib/ncd-domain';

interface Props {
  kpis: KpiTargetRecord[];
  allSnapshots: NcdSnapshotRecord[];
  defaultFiscalYear: string;
  onSelectUnitScorecard?: (hospcode: string) => void;
}

type GroupFilter = 'core' | 'sp' | 'all';

const FISCAL_MONTHS: Array<{ calMonth: number; label: string; idx: number }> = [
  { calMonth: 10, label: 'ต.ค.', idx: 0 },
  { calMonth: 11, label: 'พ.ย.', idx: 1 },
  { calMonth: 12, label: 'ธ.ค.', idx: 2 },
  { calMonth: 1, label: 'ม.ค.', idx: 3 },
  { calMonth: 2, label: 'ก.พ.', idx: 4 },
  { calMonth: 3, label: 'มี.ค.', idx: 5 },
  { calMonth: 4, label: 'เม.ย.', idx: 6 },
  { calMonth: 5, label: 'พ.ค.', idx: 7 },
  { calMonth: 6, label: 'มิ.ย.', idx: 8 },
  { calMonth: 7, label: 'ก.ค.', idx: 9 },
  { calMonth: 8, label: 'ส.ค.', idx: 10 },
  { calMonth: 9, label: 'ก.ย.', idx: 11 },
];

function getFiscalMonthIdx(dateIso: string): number {
  const m = Number(dateIso.split('-')[1] || 10);
  const found = FISCAL_MONTHS.find((fm) => fm.calMonth === m);
  return found ? found.idx : 0;
}

function getFiscalYearBounds(fy: string): { startMs: number; endMs: number } {
  const fyNum = Number(fy);
  const adEnd = Number.isFinite(fyNum) && fyNum > 2500 ? fyNum - 543 : new Date().getFullYear();
  const startMs = new Date(`${adEnd - 1}-10-01T00:00:00`).getTime();
  const endMs = new Date(`${adEnd}-09-30T23:59:59`).getTime();
  return { startMs, endMs };
}

function isCumulativeCoverageKpi(kpi: KpiTargetRecord): boolean {
  if (kpi.direction === 'lower_better') return false;
  if (kpi.group === 'control' || kpi.group === 'sp_ckd') return false;
  return kpi.unit === '%';
}

interface ForecastRow {
  kpi: KpiTargetRecord;
  metric: MetricValue | null;
  currentRate: number;
  targetPass: number;
  targetPop: number;
  resultCount: number;
  gapHeadcount: number;
  elapsedWeeks: number;
  remainingWeeks: number;
  currentWeeklyRatePace: number;
  currentWeeklyPeoplePace: number;
  requiredWeeklyRatePace: number;
  requiredWeeklyPeoplePace: number;
  projectedYearEndRate: number;
  willPassOnCurrentPace: boolean;
  riskLevel: 'on_track' | 'at_risk' | 'critical' | 'no_data';
}

export const ForecastSimulatorView: React.FC<Props> = ({
  kpis,
  allSnapshots,
  defaultFiscalYear,
  onSelectUnitScorecard,
}) => {
  const availableYears = useMemo(() => {
    const years = Array.from(
      new Set(allSnapshots.map((s) => s.fiscalYear).filter(Boolean))
    ).sort((a, b) => b.localeCompare(a));
    if (years.length === 0) {
      const now = new Date();
      return [String(now.getFullYear() + 543 + (now.getMonth() >= 9 ? 1 : 0))];
    }
    return years;
  }, [allSnapshots]);

  const resolvedDefaultYear = useMemo(() => {
    if (defaultFiscalYear !== 'all' && availableYears.includes(defaultFiscalYear)) {
      return defaultFiscalYear;
    }
    return availableYears[0];
  }, [defaultFiscalYear, availableYears]);

  const [selectedYear, setSelectedYear] = useState<string>(resolvedDefaultYear);
  const [selectedScope, setSelectedScope] = useState<string>('district');
  const [groupFilter, setGroupFilter] = useState<GroupFilter>('core');
  const [selectedKpiCode, setSelectedKpiCode] = useState<string>('');
  const [boostPct, setBoostPct] = useState<number>(30); // % acceleration over baseline weekly pace
  const [extraPeoplePerWeek, setExtraPeoplePerWeek] = useState<number>(0);

  const effectiveYear = availableYears.includes(selectedYear) ? selectedYear : resolvedDefaultYear;

  const yearSnapshots = useMemo(
    () =>
      allSnapshots
        .filter((s) => s.fiscalYear === effectiveYear)
        .sort((a, b) => a.snapshotDate.localeCompare(b.snapshotDate)),
    [allSnapshots, effectiveYear]
  );

  const filteredKpis = useMemo(() => {
    if (groupFilter === 'core') return kpis.filter((k) => !isServicePlanGroup(k.group));
    if (groupFilter === 'sp') return kpis.filter((k) => isServicePlanGroup(k.group));
    return kpis;
  }, [kpis, groupFilter]);

  const getMetricFromSnap = (
    snap: NcdSnapshotRecord | undefined,
    code: string
  ): MetricValue | null => {
    if (!snap) return null;
    if (selectedScope === 'district') {
      return snap.districtMetrics?.[code] || null;
    }
    const unit = snap.unitSummaries.find((u) => u.hospcode === selectedScope);
    return unit?.metrics?.[code] || null;
  };

  const timeInfo = useMemo(() => {
    const { startMs, endMs } = getFiscalYearBounds(effectiveYear);
    const latestSnap = yearSnapshots[yearSnapshots.length - 1];
    const refMs = latestSnap
      ? Math.min(endMs, Math.max(startMs, new Date(`${latestSnap.snapshotDate}T12:00:00`).getTime()))
      : Math.min(endMs, Math.max(startMs, Date.now()));
    const elapsedDays = Math.max(7, (refMs - startMs) / (1000 * 60 * 60 * 24));
    const remainingDays = Math.max(0, (endMs - refMs) / (1000 * 60 * 60 * 24));
    const elapsedWeeks = Math.max(1, elapsedDays / 7);
    const remainingWeeks = Math.max(0, Math.round(remainingDays / 7));
    const currentMonthIdx = latestSnap ? getFiscalMonthIdx(latestSnap.snapshotDate) : 0;
    const isYearClosed = remainingDays < 3;
    return {
      elapsedWeeks,
      remainingWeeks,
      currentMonthIdx,
      isYearClosed,
      latestSnap: latestSnap || null,
      earliestSnap: yearSnapshots[0] || null,
    };
  }, [effectiveYear, yearSnapshots]);

  const forecastRows: ForecastRow[] = useMemo(() => {
    const { latestSnap, earliestSnap, elapsedWeeks, remainingWeeks } = timeInfo;

    return filteredKpis
      .map((kpi): ForecastRow => {
        const latest = getMetricFromSnap(latestSnap || undefined, kpi.code);
        if (!latest) {
          return {
            kpi,
            metric: null,
            currentRate: 0,
            targetPass: kpi.targetPass,
            targetPop: 0,
            resultCount: 0,
            gapHeadcount: 0,
            elapsedWeeks,
            remainingWeeks,
            currentWeeklyRatePace: 0,
            currentWeeklyPeoplePace: 0,
            requiredWeeklyRatePace: 0,
            requiredWeeklyPeoplePace: 0,
            projectedYearEndRate: 0,
            willPassOnCurrentPace: false,
            riskLevel: 'no_data',
          };
        }

        const isCumulative = isCumulativeCoverageKpi(kpi);
        const currentRate = latest.rate;
        const targetPop = latest.targetPop;
        const resultCount = latest.resultCount;
        const targetCount =
          kpi.unit === '%' && targetPop > 0
            ? Math.ceil((kpi.targetPass / 100) * targetPop)
            : 0;
        const gapHeadcount =
          kpi.direction === 'higher_better' && targetCount > 0
            ? Math.max(0, targetCount - resultCount)
            : 0;

        // Estimate weekly velocity:
        // If we have >= 2 distinct dates in this fiscal year, blend actual observed slope with fiscal-year run-rate
        let currentWeeklyRatePace = 0;
        let currentWeeklyPeoplePace = 0;

        const first =
          earliestSnap && earliestSnap.id !== latestSnap?.id
            ? getMetricFromSnap(earliestSnap, kpi.code)
            : null;
        const spanWeeks =
          earliestSnap && latestSnap
            ? Math.max(
                1,
                (new Date(`${latestSnap.snapshotDate}T12:00:00`).getTime() -
                  new Date(`${earliestSnap.snapshotDate}T12:00:00`).getTime()) /
                  (1000 * 60 * 60 * 24 * 7)
              )
            : 0;

        if (isCumulative) {
          const yearRunRate = currentRate / Math.max(1, elapsedWeeks);
          if (first && spanWeeks >= 1) {
            const observedSlope = (currentRate - first.rate) / spanWeeks;
            // Weight observed slope carefully (avoid negative spikes throwing off coverage projection)
            currentWeeklyRatePace =
              observedSlope > 0 ? observedSlope * 0.5 + yearRunRate * 0.5 : yearRunRate;
          } else {
            currentWeeklyRatePace = yearRunRate;
          }
          currentWeeklyPeoplePace =
            targetPop > 0 ? (currentWeeklyRatePace / 100) * targetPop : resultCount / Math.max(1, elapsedWeeks);
        } else {
          // Control or lower_better KPIs use observed trend slope between earliest and latest snapshot
          if (first && spanWeeks >= 1) {
            currentWeeklyRatePace = (currentRate - first.rate) / spanWeeks;
            if (targetPop > 0) {
              currentWeeklyPeoplePace = (currentWeeklyRatePace / 100) * targetPop;
            }
          }
        }

        const rawProjected = currentRate + currentWeeklyRatePace * remainingWeeks;
        const projectedYearEndRate =
          kpi.unit === '%'
            ? Number(Math.min(100, Math.max(0, rawProjected)).toFixed(1))
            : Number(Math.max(0, rawProjected).toFixed(1));

        const gapRate =
          kpi.direction === 'higher_better'
            ? Math.max(0, kpi.targetPass - currentRate)
            : Math.max(0, currentRate - kpi.targetPass);

        const requiredWeeklyRatePace =
          remainingWeeks > 0 ? gapRate / remainingWeeks : gapRate;
        const requiredWeeklyPeoplePace =
          remainingWeeks > 0 && gapHeadcount > 0
            ? Math.ceil(gapHeadcount / remainingWeeks)
            : gapHeadcount;

        const willPassOnCurrentPace =
          kpi.direction === 'higher_better'
            ? projectedYearEndRate >= kpi.targetPass
            : projectedYearEndRate <= kpi.targetPass;

        const alreadyPassing =
          kpi.direction === 'higher_better'
            ? currentRate >= kpi.targetPass
            : currentRate <= kpi.targetPass;

        let riskLevel: ForecastRow['riskLevel'] = 'on_track';
        if (alreadyPassing || willPassOnCurrentPace) {
          riskLevel = 'on_track';
        } else {
          const shortfall =
            kpi.direction === 'higher_better'
              ? kpi.targetPass - projectedYearEndRate
              : projectedYearEndRate - kpi.targetPass;
          riskLevel = shortfall >= 10 ? 'critical' : 'at_risk';
        }

        return {
          kpi,
          metric: latest,
          currentRate,
          targetPass: kpi.targetPass,
          targetPop,
          resultCount,
          gapHeadcount,
          elapsedWeeks,
          remainingWeeks,
          currentWeeklyRatePace,
          currentWeeklyPeoplePace,
          requiredWeeklyRatePace,
          requiredWeeklyPeoplePace,
          projectedYearEndRate,
          willPassOnCurrentPace,
          riskLevel,
        };
      })
      .sort((a, b) => {
        const rank = { critical: 0, at_risk: 1, on_track: 2, no_data: 3 };
        if (rank[a.riskLevel] !== rank[b.riskLevel]) {
          return rank[a.riskLevel] - rank[b.riskLevel];
        }
        return b.gapHeadcount - a.gapHeadcount;
      });
  }, [filteredKpis, timeInfo, selectedScope]);

  const activeSimRow = useMemo(() => {
    const found = forecastRows.find((r) => r.kpi.code === selectedKpiCode);
    if (found && found.metric) return found;
    return forecastRows.find((r) => r.metric !== null) || forecastRows[0] || null;
  }, [forecastRows, selectedKpiCode]);

  // Compute simulated trajectory & pass week
  const simulation = useMemo(() => {
    if (!activeSimRow || !activeSimRow.metric) return null;
    const {
      kpi,
      currentRate,
      targetPass,
      targetPop,
      currentWeeklyRatePace,
      remainingWeeks,
    } = activeSimRow;
    const isCumulative = isCumulativeCoverageKpi(kpi);
    const isHigher = kpi.direction === 'higher_better';

    // Convert extraPeoplePerWeek into extra weekly rate points
    const extraRateFromPeople =
      targetPop > 0 && kpi.unit === '%' ? (extraPeoplePerWeek / targetPop) * 100 : 0;

    // Effective simulated weekly rate change
    const boostFactor = 1 + boostPct / 100;
    let simWeeklyRateDelta = 0;
    if (isHigher) {
      const basePos = Math.max(0.1, currentWeeklyRatePace);
      simWeeklyRateDelta =
        (currentWeeklyRatePace >= 0 ? basePos * boostFactor : basePos * (boostPct / 100)) +
        extraRateFromPeople;
    } else {
      // Lower is better: negative weekly delta moves toward target
      const baseImprove = Math.max(0.05, Math.abs(currentWeeklyRatePace));
      simWeeklyRateDelta =
        -(baseImprove * (boostPct / 100) + extraRateFromPeople);
    }

    const simEndRaw = currentRate + simWeeklyRateDelta * remainingWeeks;
    const simYearEndRate =
      kpi.unit === '%'
        ? Number(Math.min(100, Math.max(0, simEndRaw)).toFixed(1))
        : Number(Math.max(0, simEndRaw).toFixed(1));

    const simPasses = isHigher
      ? simYearEndRate >= targetPass
      : simYearEndRate <= targetPass;

    // Calculate weeks until hitting target
    let weeksToTarget: number | null = null;
    const alreadyMet = isHigher ? currentRate >= targetPass : currentRate <= targetPass;
    if (alreadyMet) {
      weeksToTarget = 0;
    } else if (isHigher && simWeeklyRateDelta > 0) {
      weeksToTarget = Math.ceil((targetPass - currentRate) / simWeeklyRateDelta);
    } else if (!isHigher && simWeeklyRateDelta < 0) {
      weeksToTarget = Math.ceil((currentRate - targetPass) / Math.abs(simWeeklyRateDelta));
    }

    const simPeoplePerWeek =
      targetPop > 0 && kpi.unit === '%'
        ? Math.max(0, Math.round((Math.abs(simWeeklyRateDelta) / 100) * targetPop))
        : extraPeoplePerWeek;

    // Build 12-month fiscal trajectory dataset (ต.ค. -> ก.ย.)
    const monthActuals = new Map<number, number>();
    for (const snap of yearSnapshots) {
      const idx = getFiscalMonthIdx(snap.snapshotDate);
      const val = getMetricFromSnap(snap, kpi.code);
      if (val) monthActuals.set(idx, Number(val.rate.toFixed(1)));
    }

    const currentIdx = timeInfo.currentMonthIdx;
    const chartData = FISCAL_MONTHS.map((fm) => {
      const targetPace = isCumulative
        ? Number((((fm.idx + 1) / 12) * targetPass).toFixed(1))
        : targetPass;

      const actual = monthActuals.has(fm.idx) ? monthActuals.get(fm.idx) ?? null : null;

      let baselineForecast: number | null = null;
      let simulatedCurve: number | null = null;

      if (fm.idx === currentIdx) {
        baselineForecast = Number(currentRate.toFixed(1));
        simulatedCurve = Number(currentRate.toFixed(1));
      } else if (fm.idx > currentIdx) {
        const weeksAhead = (fm.idx - currentIdx) * 4.33;
        const baseVal = currentRate + currentWeeklyRatePace * weeksAhead;
        const simVal = currentRate + simWeeklyRateDelta * weeksAhead;
        baselineForecast =
          kpi.unit === '%'
            ? Number(Math.min(100, Math.max(0, baseVal)).toFixed(1))
            : Number(Math.max(0, baseVal).toFixed(1));
        simulatedCurve =
          kpi.unit === '%'
            ? Number(Math.min(100, Math.max(0, simVal)).toFixed(1))
            : Number(Math.max(0, simVal).toFixed(1));
      }

      return {
        month: fm.label,
        targetPace,
        actual,
        baselineForecast,
        simulatedCurve,
      };
    });

    return {
      isCumulative,
      simWeeklyRateDelta,
      simPeoplePerWeek,
      simYearEndRate,
      simPasses,
      weeksToTarget,
      alreadyMet,
      chartData,
    };
  }, [activeSimRow, boostPct, extraPeoplePerWeek, yearSnapshots, timeInfo, selectedScope]);

  const summaryCounts = useMemo(() => {
    const withData = forecastRows.filter((r) => r.metric !== null);
    return {
      total: withData.length,
      onTrack: withData.filter((r) => r.riskLevel === 'on_track').length,
      atRisk: withData.filter((r) => r.riskLevel === 'at_risk').length,
      critical: withData.filter((r) => r.riskLevel === 'critical').length,
      totalWeeklyPeopleNeeded: withData
        .filter((r) => r.riskLevel === 'at_risk' || r.riskLevel === 'critical')
        .reduce((acc, r) => acc + r.requiredWeeklyPeoplePace, 0),
    };
  }, [forecastRows]);

  const handleExportCsv = () => {
    const scopeName =
      selectedScope === 'district'
        ? 'ภาพรวมอำเภอดอนพุด'
        : DON_PHUT_UNITS.find((u) => u.hospcode === selectedScope)?.name || selectedScope;
    const header = [
      'ปีงบประมาณ',
      'ขอบเขต',
      'รหัสตัวชี้วัด',
      'ตัวชี้วัด',
      'ผลงานปัจจุบัน',
      'เป้าหมาย',
      'พยากรณ์สิ้นปีงบฯ',
      'คงเหลือ(คน)',
      'สัปดาห์คงเหลือ',
      'ต้องทำเพิ่ม(คน/สัปดาห์)',
      'สถานะแนวโน้ม',
    ];
    const rows = forecastRows
      .filter((r) => r.metric !== null)
      .map((r) => [
        effectiveYear,
        scopeName,
        r.kpi.code,
        `"${r.kpi.titleTh.replaceAll('"', '""')}"`,
        r.currentRate.toFixed(1),
        r.targetPass.toFixed(1),
        r.projectedYearEndRate.toFixed(1),
        r.gapHeadcount,
        r.remainingWeeks,
        r.requiredWeeklyPeoplePace,
        r.riskLevel === 'on_track'
          ? 'มีแนวโน้มผ่าน'
          : r.riskLevel === 'at_risk'
            ? 'เสี่ยงไม่ผ่าน'
            : 'ต้องเร่งรัดด่วน',
      ]);
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `forecast_plan_${effectiveYear}_${selectedScope}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (yearSnapshots.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
        <Target className="w-8 h-8 text-slate-400 mx-auto" />
        <h3 className="text-base font-semibold text-slate-900">
          ยังไม่มีข้อมูลสำหรับพยากรณ์ปีงบประมาณ {effectiveYear}
        </h3>
        <p className="text-sm text-slate-500">
          กรุณาซิงค์ข้อมูล HDC หรือเลือกปีงบประมาณที่มีรอบรายงานแล้วเพื่อสร้างเส้นทางเป้าหมายสะสม
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            พยากรณ์สิ้นปีงบประมาณ & จำลองแผนเร่งรัดรายสัปดาห์
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            เส้นทางสะสมรายเดือน (ต.ค.–ก.ย.) เทียบเส้นเป้าหมาย พร้อมเครื่องจำลองอัตราเร่งเพื่อให้บรรลุเกณฑ์ทันปิดปีงบฯ
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={effectiveYear}
            onChange={(e) => setSelectedYear(e.target.value)}
            aria-label="เลือกปีงบประมาณ"
            className="text-xs font-medium bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
          >
            {availableYears.map((y) => (
              <option key={y} value={y}>
                ปีงบฯ {y}
              </option>
            ))}
          </select>

          <select
            value={selectedScope}
            onChange={(e) => setSelectedScope(e.target.value)}
            aria-label="เลือกขอบเขต"
            className="text-xs font-medium bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
          >
            <option value="district">ภาพรวมอำเภอดอนพุด (7 แห่ง)</option>
            {DON_PHUT_UNITS.map((u) => (
              <option key={u.hospcode} value={u.hospcode}>
                {u.shortName} ({u.tambon})
              </option>
            ))}
          </select>

          <div className="inline-flex border border-slate-200 rounded-lg overflow-hidden bg-white text-xs">
            {(
              [
                { id: 'core', label: 'ตัวชี้วัดหลัก' },
                { id: 'sp', label: 'Service Plan' },
                { id: 'all', label: 'ทั้งหมด' },
              ] as Array<{ id: GroupFilter; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setGroupFilter(opt.id)}
                className={`px-3 py-2 font-medium transition-colors whitespace-nowrap ${
                  groupFilter === opt.id
                    ? 'bg-[#0F766E] text-white'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 bg-white text-slate-800 text-xs font-medium rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#0F766E]" />
            ส่งออกแผน CSV
          </button>
        </div>
      </div>

      {/* Headline KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>มีแนวโน้มผ่านสิ้นปี</span>
            <CheckCircle2 className="w-4 h-4 text-[#16A34A]" />
          </div>
          <div className="mt-2 text-2xl font-bold text-[#15803D] tabular-nums">
            {summaryCounts.onTrack} / {summaryCounts.total}
          </div>
          <div className="mt-1 text-xs text-slate-500">ตัวชี้วัดที่มีข้อมูลในปีงบฯ {effectiveYear}</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>เสี่ยงไม่ผ่าน / เร่งด่วน</span>
            <AlertTriangle className="w-4 h-4 text-[#DC2626]" />
          </div>
          <div className="mt-2 text-2xl font-bold text-[#B91C1C] tabular-nums">
            {summaryCounts.critical + summaryCounts.atRisk} ตัว
          </div>
          <div className="mt-1 text-xs text-slate-500">
            เร่งด่วน {summaryCounts.critical} · เฝ้าระวัง {summaryCounts.atRisk}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>เวลาคงเหลือถึง 30 ก.ย.</span>
            <CalendarClock className="w-4 h-4 text-[#0F766E]" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {timeInfo.isYearClosed ? 'ปิดปีงบฯ แล้ว' : `${timeInfo.remainingWeeks} สัปดาห์`}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            อ้างอิงสแนปช็อตล่าสุด {timeInfo.latestSnap?.snapshotDate || '-'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>ยอดเร่งรัดรวมที่ต้องทำเพิ่ม</span>
            <TrendingUp className="w-4 h-4 text-[#D97706]" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {summaryCounts.totalWeeklyPeopleNeeded.toLocaleString('th-TH')}
          </div>
          <div className="mt-1 text-xs text-slate-500">คน/สัปดาห์ (เฉพาะตัวชี้วัดที่ยังไม่ผ่านเกณฑ์)</div>
        </div>
      </div>

      {/* Interactive Chart + Weekly Simulator */}
      {activeSimRow && simulation && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          {/* Monthly Cumulative Trajectory Chart */}
          <div className="xl:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  เส้นทางสะสมรายเดือนเทียบเส้นเป้าหมาย
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {activeSimRow.kpi.titleTh} ({activeSimRow.kpi.shortLabel}) ·{' '}
                  {simulation.isCumulative
                    ? 'เป้าหมายสะสมเพิ่มขึ้นตามเดือน (ต.ค.–ก.ย.)'
                    : 'เกณฑ์คุณภาพคงที่ตลอดปีงบประมาณ'}
                </p>
              </div>
              <span
                className={`text-xs font-semibold px-2.5 py-1 rounded-lg border whitespace-nowrap ${
                  simulation.simPasses
                    ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                    : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                }`}
              >
                จำลองสิ้นปี: {simulation.simYearEndRate.toFixed(1)}
                {activeSimRow.kpi.unit} ({simulation.simPasses ? 'ผ่านเกณฑ์' : 'ยังไม่ผ่าน'})
              </span>
            </div>

            <div className="h-[320px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={simulation.chartData}
                  margin={{ top: 10, right: 20, left: 0, bottom: 5 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#475569' }} />
                  <YAxis
                    domain={[
                      0,
                      activeSimRow.kpi.unit === '%' ? 100 : 'auto',
                    ]}
                    tick={{ fontSize: 12, fill: '#475569' }}
                    unit={activeSimRow.kpi.unit === '%' ? '%' : ''}
                  />
                  <Tooltip
                    formatter={(value: unknown, name: unknown) => [
                      typeof value === 'number'
                        ? `${value.toFixed(1)}${activeSimRow.kpi.unit}`
                        : '-',
                      String(name ?? ''),
                    ]}
                    contentStyle={{
                      borderRadius: '10px',
                      border: '1px solid #E2E8F0',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <ReferenceLine
                    y={activeSimRow.targetPass}
                    stroke="#0F766E"
                    strokeDasharray="4 4"
                    label={{
                      value: `เป้า ${activeSimRow.targetPass}${activeSimRow.kpi.unit}`,
                      position: 'insideTopRight',
                      fill: '#0F766E',
                      fontSize: 11,
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="targetPace"
                    name="เส้นเป้าหมายสะสม"
                    stroke="#94A3B8"
                    strokeWidth={2}
                    strokeDasharray="5 5"
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="actual"
                    name="ผลงานจริงสะสม"
                    stroke="#0F766E"
                    strokeWidth={2.5}
                    dot={{ r: 4, fill: '#0F766E' }}
                    connectNulls
                  />
                  <Line
                    type="monotone"
                    dataKey="baselineForecast"
                    name="พยากรณ์แนวโน้มเดิม"
                    stroke="#D97706"
                    strokeWidth={2}
                    strokeDasharray="4 4"
                    dot={false}
                    connectNulls
                  />
                  <Line
                    type="monotone"
                    dataKey="simulatedCurve"
                    name="จำลองแผนเร่งรัด"
                    stroke="#16A34A"
                    strokeWidth={2.5}
                    dot={{ r: 3, fill: '#16A34A' }}
                    connectNulls
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Weekly Acceleration Simulator Controls */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5 flex flex-col">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <SlidersHorizontal className="w-4 h-4 text-[#0F766E]" />
              <h3 className="text-base font-semibold text-slate-900">จำลองแผนเร่งรัดรายสัปดาห์</h3>
            </div>

            <div className="space-y-4 flex-1">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700">เลือกตัวชี้วัดที่ต้องการจำลอง</span>
                <select
                  value={activeSimRow.kpi.code}
                  onChange={(e) => setSelectedKpiCode(e.target.value)}
                  className="w-full text-xs bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
                >
                  {forecastRows
                    .filter((r) => r.metric !== null)
                    .map((r) => (
                      <option key={r.kpi.code} value={r.kpi.code}>
                        {r.kpi.shortLabel} ({r.currentRate.toFixed(1)}
                        {r.kpi.unit} / เป้า {r.targetPass}
                        {r.kpi.unit})
                      </option>
                    ))}
                </select>
              </label>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700">เร่งความเร็วการทำงานเพิ่ม</span>
                  <span className="font-semibold text-[#0F766E] tabular-nums">+{boostPct}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={200}
                  step={5}
                  value={boostPct}
                  onChange={(e) => setBoostPct(Number(e.target.value))}
                  className="w-full accent-[#0F766E]"
                />
                <div className="flex justify-between text-[11px] text-slate-400">
                  <span>ตามเดิม (0%)</span>
                  <span>+100%</span>
                  <span>+200%</span>
                </div>
              </div>

              {activeSimRow.targetPop > 0 && activeSimRow.kpi.unit === '%' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700">ออกเชิงรุกเพิ่มพิเศษ</span>
                    <span className="font-semibold text-[#15803D] tabular-nums">
                      +{extraPeoplePerWeek.toLocaleString('th-TH')} คน/สัปดาห์
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(100, Math.ceil(activeSimRow.requiredWeeklyPeoplePace * 2))}
                    step={5}
                    value={extraPeoplePerWeek}
                    onChange={(e) => setExtraPeoplePerWeek(Number(e.target.value))}
                    className="w-full accent-[#16A34A]"
                  />
                </div>
              )}

              {/* Live Result Summary */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-600">ผลงานปัจจุบัน</span>
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {activeSimRow.currentRate.toFixed(1)}
                    {activeSimRow.kpi.unit}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">พยากรณ์เดิม (ไม่เร่ง)</span>
                  <span className="font-semibold text-[#B45309] tabular-nums">
                    {activeSimRow.projectedYearEndRate.toFixed(1)}
                    {activeSimRow.kpi.unit}
                  </span>
                </div>
                <div className="flex justify-between items-center border-t border-slate-200 pt-2">
                  <span className="font-medium text-slate-800">ผลจำลองสิ้นปีงบฯ</span>
                  <span
                    className={`text-sm font-bold tabular-nums ${
                      simulation.simPasses ? 'text-[#15803D]' : 'text-[#B91C1C]'
                    }`}
                  >
                    {simulation.simYearEndRate.toFixed(1)}
                    {activeSimRow.kpi.unit}
                  </span>
                </div>
                <div className="flex justify-between text-[11px] text-slate-600">
                  <span>จังหวะทำงานหลังเร่ง</span>
                  <span className="font-semibold text-slate-800 tabular-nums">
                    ~{simulation.simPeoplePerWeek.toLocaleString('th-TH')} คน/สัปดาห์
                  </span>
                </div>
                <div className="pt-1 text-[11px] text-slate-600">
                  {simulation.alreadyMet ? (
                    <span className="text-[#15803D] font-medium">
                      ✓ ผ่านเกณฑ์เป้าหมายเรียบร้อยแล้ว
                    </span>
                  ) : simulation.weeksToTarget !== null &&
                    simulation.weeksToTarget <= activeSimRow.remainingWeeks ? (
                    <span className="text-[#15803D] font-medium">
                      ✓ คาดว่าจะผ่านเกณฑ์ภายในอีก {simulation.weeksToTarget} สัปดาห์ (ทันปิดปีงบฯ)
                    </span>
                  ) : (
                    <span className="text-[#B91C1C] font-medium">
                      ต้องเพิ่มอัตราเร่งอีกเพื่อให้ทันภายใน {activeSimRow.remainingWeeks} สัปดาห์คงเหลือ
                    </span>
                  )}
                </div>
              </div>
            </div>

            {selectedScope !== 'district' && onSelectUnitScorecard && (
              <button
                type="button"
                onClick={() => onSelectUnitScorecard(selectedScope)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 border border-[#0F766E] text-[#0F766E] bg-[#F0FDFA] rounded-lg text-xs font-medium hover:bg-[#CCFBF1] transition-colors"
              >
                เปิดบัตรคะแนน 360° หน่วยนี้
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Prioritized Forecast & Weekly Action Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              ตารางจัดลำดับความเสี่ยงและเป้าหมายรายสัปดาห์
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              คลิกที่แถวใดก็ได้เพื่อจำลองแผนเร่งรัดและดูเส้นทางสะสมรายเดือนบนกราฟด้านบน
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
              <tr>
                <th className="text-left px-4 py-3 font-medium">ตัวชี้วัด</th>
                <th className="text-right px-4 py-3 font-medium">ปัจจุบัน</th>
                <th className="text-right px-4 py-3 font-medium">เป้าปีงบฯ</th>
                <th className="text-right px-4 py-3 font-medium">พยากรณ์สิ้นปี</th>
                <th className="text-right px-4 py-3 font-medium">ยอดขาด (คน)</th>
                <th className="text-right px-4 py-3 font-medium">ต้องเร่ง (คน/สัปดาห์)</th>
                <th className="text-center px-4 py-3 font-medium">สถานะแนวโน้ม</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {forecastRows
                .filter((r) => r.metric !== null)
                .map((r) => {
                  const selected = activeSimRow?.kpi.code === r.kpi.code;
                  return (
                    <tr
                      key={r.kpi.code}
                      onClick={() => {
                        setSelectedKpiCode(r.kpi.code);
                        setExtraPeoplePerWeek(0);
                      }}
                      className={`cursor-pointer transition-colors ${
                        selected ? 'bg-[#F0FDFA]' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{r.kpi.shortLabel}</div>
                        <div className="text-xs text-slate-500 truncate max-w-xs">
                          {r.kpi.titleTh}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums font-medium text-slate-900">
                        {r.currentRate.toFixed(1)}
                        {r.kpi.unit}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-600">
                        {r.targetPass.toFixed(1)}
                        {r.kpi.unit}
                      </td>
                      <td
                        className={`px-4 py-3 text-right tabular-nums font-semibold ${
                          r.willPassOnCurrentPace ? 'text-[#15803D]' : 'text-[#B91C1C]'
                        }`}
                      >
                        {r.projectedYearEndRate.toFixed(1)}
                        {r.kpi.unit}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-700">
                        {r.gapHeadcount > 0 ? r.gapHeadcount.toLocaleString('th-TH') : '-'}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums font-semibold text-[#0F766E]">
                        {r.requiredWeeklyPeoplePace > 0
                          ? r.requiredWeeklyPeoplePace.toLocaleString('th-TH')
                          : '-'}
                      </td>
                      <td className="px-4 py-3 text-center whitespace-nowrap">
                        {r.riskLevel === 'on_track' ? (
                          <span className="inline-block px-2.5 py-1 rounded text-xs font-medium bg-[#F0FDF4] text-[#15803D] border border-[#BBF7D0]">
                            มีแนวโน้มผ่าน
                          </span>
                        ) : r.riskLevel === 'at_risk' ? (
                          <span className="inline-block px-2.5 py-1 rounded text-xs font-medium bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A]">
                            เสี่ยงไม่ผ่าน
                          </span>
                        ) : (
                          <span className="inline-block px-2.5 py-1 rounded text-xs font-medium bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA]">
                            ต้องเร่งด่วน
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
