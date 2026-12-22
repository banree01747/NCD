import React, { useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CalendarRange } from 'lucide-react';
import {
  DON_PHUT_UNITS,
  formatThaiNumber,
  getCumulativeQuarterTarget,
  getThaiFiscalQuarter,
  isServicePlanGroup,
  THAI_FISCAL_QUARTERS,
  type FiscalQuarterKey,
  type KpiTargetRecord,
  type MetricValue,
  type NcdSnapshotRecord,
} from '../lib/ncd-domain';

interface Props {
  kpis: KpiTargetRecord[];
  allSnapshots: NcdSnapshotRecord[];
  defaultFiscalYear: string;
}

function getLatestMetricPerQuarter(
  snapshots: NcdSnapshotRecord[],
  fiscalYear: string,
  hospcode: string
): Record<FiscalQuarterKey, { snapshotDate: string; metrics: Record<string, MetricValue> } | null> {
  const result: Record<
    FiscalQuarterKey,
    { snapshotDate: string; metrics: Record<string, MetricValue> } | null
  > = { Q1: null, Q2: null, Q3: null, Q4: null };

  const fySnaps = snapshots
    .filter((s) => s.fiscalYear === fiscalYear)
    .sort((a, b) => b.snapshotDate.localeCompare(a.snapshotDate));

  for (const snap of fySnaps) {
    const q = getThaiFiscalQuarter(snap.snapshotDate);
    if (result[q]) continue;
    const metrics =
      hospcode === 'all'
        ? snap.districtMetrics
        : snap.unitSummaries.find((u) => u.hospcode === hospcode)?.metrics || {};
    result[q] = { snapshotDate: snap.snapshotDate, metrics };
  }
  return result;
}

export const QuarterlyComparisonView: React.FC<Props> = ({
  kpis,
  allSnapshots,
  defaultFiscalYear,
}) => {
  const availableYears = useMemo(() => {
    const set = new Set<string>();
    for (const s of allSnapshots) if (s.fiscalYear) set.add(s.fiscalYear);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [allSnapshots]);

  const [primaryYear, setPrimaryYear] = useState<string>(() => {
    if (defaultFiscalYear !== 'all' && availableYears.includes(defaultFiscalYear)) {
      return defaultFiscalYear;
    }
    return availableYears[0] || '';
  });
  const [compareYear, setCompareYear] = useState<string>(() => availableYears[1] || 'none');
  const [hospcode, setHospcode] = useState<string>('all');
  const [selectedKpiCode, setSelectedKpiCode] = useState<string>(kpis[0]?.code || 'dm_screen');
  const [tableScope, setTableScope] = useState<'core' | 'service_plan'>('core');

  const resolvedPrimaryYear = availableYears.includes(primaryYear)
    ? primaryYear
    : availableYears[0] || '';
  const resolvedCompareYear =
    compareYear !== 'none' &&
    compareYear !== resolvedPrimaryYear &&
    availableYears.includes(compareYear)
      ? compareYear
      : 'none';

  const activeKpi = useMemo(
    () => kpis.find((k) => k.code === selectedKpiCode) || kpis[0] || null,
    [kpis, selectedKpiCode]
  );

  const primaryByQ = useMemo(
    () =>
      resolvedPrimaryYear
        ? getLatestMetricPerQuarter(allSnapshots, resolvedPrimaryYear, hospcode)
        : { Q1: null, Q2: null, Q3: null, Q4: null },
    [allSnapshots, resolvedPrimaryYear, hospcode]
  );

  const compareByQ = useMemo(
    () =>
      resolvedCompareYear !== 'none'
        ? getLatestMetricPerQuarter(allSnapshots, resolvedCompareYear, hospcode)
        : null,
    [allSnapshots, resolvedCompareYear, hospcode]
  );

  const chartData = useMemo(() => {
    if (!activeKpi) return [];
    return THAI_FISCAL_QUARTERS.map((q) => {
      const pMetric = primaryByQ[q.key]?.metrics[activeKpi.code];
      const cMetric = compareByQ?.[q.key]?.metrics[activeKpi.code];
      const cumTarget = getCumulativeQuarterTarget(
        activeKpi.targetPass,
        activeKpi.direction,
        q.key,
        activeKpi.group
      );
      return {
        quarter: `${q.key} (${q.monthsLabel})`,
        qKey: q.key,
        primaryRate: pMetric ? Number(pMetric.rate.toFixed(1)) : null,
        compareRate: cMetric ? Number(cMetric.rate.toFixed(1)) : null,
        target: cumTarget,
      };
    });
  }, [activeKpi, primaryByQ, compareByQ]);

  const tableKpis = useMemo(
    () =>
      tableScope === 'core'
        ? kpis.filter((k) => !isServicePlanGroup(k.group))
        : kpis.filter((k) => isServicePlanGroup(k.group)),
    [kpis, tableScope]
  );

  const hasAnySnapshot = allSnapshots.length > 0 && availableYears.length > 0;
  const recordedQuarterCount = THAI_FISCAL_QUARTERS.filter((q) => Boolean(primaryByQ[q.key])).length;

  if (!hasAnySnapshot) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-600">
        ยังไม่มีข้อมูล Snapshot สำหรับเปรียบเทียบรายไตรมาสและข้ามปีงบประมาณ กรุณาซิงค์ข้อมูลจาก HDC หรือนำเข้าไฟล์ก่อน
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            เปรียบเทียบผลงานรายไตรมาส (Q1–Q4) และข้ามปีงบประมาณ
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            รอบปีงบประมาณสาธารณสุขไทย (Q1 ต.ค.–ธ.ค., Q2 ม.ค.–มี.ค., Q3 เม.ย.–มิ.ย., Q4 ก.ค.–ก.ย.) เทียบเป้าหมายสะสมรายไตรมาส
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={hospcode}
            onChange={(e) => setHospcode(e.target.value)}
            aria-label="เลือกหน่วยบริการ"
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-medium text-slate-800"
          >
            <option value="all">ภาพรวมอำเภอ (7 แห่ง)</option>
            {DON_PHUT_UNITS.map((u) => (
              <option key={u.hospcode} value={u.hospcode}>
                {u.shortName}
              </option>
            ))}
          </select>

          <select
            value={resolvedPrimaryYear}
            onChange={(e) => setPrimaryYear(e.target.value)}
            aria-label="ปีงบประมาณหลัก"
            className="px-3 py-1.5 text-xs border border-[#0F766E] rounded-lg bg-[#F0FDFA] font-semibold text-[#0F766E]"
          >
            {availableYears.map((fy) => (
              <option key={fy} value={fy}>
                ปีงบฯ {fy} (หลัก)
              </option>
            ))}
          </select>

          <select
            value={resolvedCompareYear}
            onChange={(e) => setCompareYear(e.target.value)}
            aria-label="ปีงบประมาณเปรียบเทียบ"
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-medium text-slate-700"
          >
            <option value="none">ไม่เทียบปีก่อน</option>
            {availableYears
              .filter((fy) => fy !== resolvedPrimaryYear)
              .map((fy) => (
                <option key={fy} value={fy}>
                  เทียบปีงบฯ {fy}
                </option>
              ))}
          </select>
        </div>
      </div>

      {/* Honest Data Notice */}
      {availableYears.length < 2 && (
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex items-center gap-2.5 text-xs text-slate-600">
          <CalendarRange className="w-4 h-4 text-[#0F766E] shrink-0" />
          <span>
            ขณะนี้ในฐานข้อมูลมีข้อมูลเฉพาะปีงบประมาณ <strong>{availableYears[0]}</strong> ({recordedQuarterCount} จาก 4 ไตรมาส) เมื่อซิงค์หรือนำเข้าข้อมูลข้ามปีงบประมาณ/ไตรมาสถัดไป ระบบจะแสดงแท่งเปรียบเทียบให้อัตโนมัติ
          </span>
        </div>
      )}

      {/* Quarter Cumulative Target Chart */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              กราฟผลงานจริงเทียบเป้าหมายสะสมรายไตรมาส
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {activeKpi?.direction === 'higher_better' &&
              activeKpi.group !== 'control' &&
              activeKpi.group !== 'sp_ckd'
                ? `ตัวชี้วัดกลุ่มคัดกรอง/ความครอบคลุมใช้เป้าสะสม 25% / 50% / 75% / 100% ของเป้า ${activeKpi.targetPass}${activeKpi.unit}`
                : `ตัวชี้วัดกลุ่มควบคุม/อัตราใช้เกณฑ์คงที่ทุกไตรมาส (${activeKpi?.direction === 'lower_better' ? '≤' : '≥'} ${activeKpi?.targetPass}${activeKpi?.unit})`}
            </p>
          </div>
          <select
            value={selectedKpiCode}
            onChange={(e) => setSelectedKpiCode(e.target.value)}
            aria-label="เลือกตัวชี้วัด"
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 max-w-xs"
          >
            {kpis.map((k) => (
              <option key={k.code} value={k.code}>
                {k.shortLabel} ({k.unit})
              </option>
            ))}
          </select>
        </div>

        <div className="h-[320px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 10, right: 20, left: 0, bottom: 10 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis dataKey="quarter" tick={{ fontSize: 12, fill: '#334155' }} />
              <YAxis tick={{ fontSize: 12, fill: '#475569' }} />
              <Tooltip />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar
                dataKey="primaryRate"
                name={`ปีงบฯ ${resolvedPrimaryYear}`}
                fill="#0F766E"
                radius={[4, 4, 0, 0]}
                maxBarSize={48}
              />
              {resolvedCompareYear !== 'none' && (
                <Bar
                  dataKey="compareRate"
                  name={`ปีงบฯ ${resolvedCompareYear}`}
                  fill="#94A3B8"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={48}
                />
              )}
              <Line
                type="monotone"
                dataKey="target"
                name="เป้าสะสมรายไตรมาส"
                stroke="#B91C1C"
                strokeWidth={2}
                strokeDasharray="5 5"
                dot={{ r: 4, fill: '#B91C1C' }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Quarterly KPI Matrix */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-slate-900">
            ตารางสรุปรายไตรมาส Q1–Q4 ปีงบประมาณ {resolvedPrimaryYear}
          </h2>
          <div className="inline-flex p-1 bg-slate-100 rounded-lg text-xs">
            <button
              type="button"
              onClick={() => setTableScope('core')}
              className={`px-3 py-1 rounded-md font-medium ${
                tableScope === 'core' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              ตัวชี้วัดหลัก
            </button>
            <button
              type="button"
              onClick={() => setTableScope('service_plan')}
              className={`px-3 py-1 rounded-md font-medium ${
                tableScope === 'service_plan' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Service Plan 4 สาขา
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-3 min-w-[240px]">ตัวชี้วัด</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">เป้ารวมทั้งปี</th>
                {THAI_FISCAL_QUARTERS.map((q) => (
                  <th key={q.key} className="px-3 py-3 text-right whitespace-nowrap">
                    <div>{q.key}</div>
                    <div className="text-[10px] font-normal text-slate-400">{q.monthsLabel}</div>
                  </th>
                ))}
                {resolvedCompareYear !== 'none' && (
                  <th className="px-3 py-3 text-right whitespace-nowrap">เทียบปี {resolvedCompareYear}</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {tableKpis.map((kpi) => {
                // Find latest recorded quarter in primary and compare years for FY diff
                const latestPrimaryVal = [...THAI_FISCAL_QUARTERS]
                  .reverse()
                  .map((q) => primaryByQ[q.key]?.metrics[kpi.code])
                  .find(Boolean);
                const latestCompareVal = compareByQ
                  ? [...THAI_FISCAL_QUARTERS]
                      .reverse()
                      .map((q) => compareByQ[q.key]?.metrics[kpi.code])
                      .find(Boolean)
                  : null;
                const fyDiff =
                  latestPrimaryVal && latestCompareVal
                    ? latestPrimaryVal.rate - latestCompareVal.rate
                    : null;

                return (
                  <tr key={kpi.code} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{kpi.titleTh}</div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {kpi.direction === 'higher_better' ? '≥' : '≤'} {kpi.targetPass}{kpi.unit}
                    </td>
                    {THAI_FISCAL_QUARTERS.map((q) => {
                      const m = primaryByQ[q.key]?.metrics[kpi.code];
                      const qTarget = getCumulativeQuarterTarget(
                        kpi.targetPass,
                        kpi.direction,
                        q.key,
                        kpi.group
                      );
                      const onTrack = m
                        ? kpi.direction === 'higher_better'
                          ? m.rate >= qTarget
                          : m.rate <= qTarget
                        : null;
                      return (
                        <td key={q.key} className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {m ? (
                            <div>
                              <div
                                className={`font-semibold ${
                                  onTrack ? 'text-[#15803D]' : 'text-[#B91C1C]'
                                }`}
                              >
                                {formatThaiNumber(m.rate, 1)}{kpi.unit}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                เป้า {qTarget}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-300">-</span>
                          )}
                        </td>
                      );
                    })}
                    {resolvedCompareYear !== 'none' && (
                      <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {fyDiff !== null ? (
                          <span
                            className={`font-semibold ${
                              (kpi.direction === 'higher_better' ? fyDiff >= 0 : fyDiff <= 0)
                                ? 'text-[#15803D]'
                                : 'text-[#B91C1C]'
                            }`}
                          >
                            {fyDiff > 0 ? '+' : ''}{fyDiff.toFixed(1)}{kpi.unit}
                          </span>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
