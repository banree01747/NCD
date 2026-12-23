import React, { useMemo, useState } from 'react';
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
import { ArrowRight, Download, MapPin, Target, Users } from 'lucide-react';
import {
  computeKpiGapInfo,
  DON_PHUT_UNITS,
  evaluateKpiStatus,
  formatThaiDate,
  formatThaiNumber,
  getStatusLabel,
  isServicePlanGroup,
  type KpiStatus,
  type KpiTargetRecord,
  type MetricValue,
  type NcdSnapshotRecord,
} from '../lib/ncd-domain';

interface Props {
  kpis: KpiTargetRecord[];
  latestSnapshot: NcdSnapshotRecord | null;
  onSelectUnitScorecard: (hospcode: string) => void;
  onNavigateActions: () => void;
}

const STATUS_STYLE: Record<KpiStatus, string> = {
  pass: 'text-[#15803D] bg-[#F0FDF4] border-[#BBF7D0]',
  warn: 'text-[#B45309] bg-[#FFFBEB] border-[#FDE68A]',
  below: 'text-[#B91C1C] bg-[#FEF2F2] border-[#FECACA]',
};

const BAR_COLORS: Record<KpiStatus, string> = {
  pass: '#0F766E',
  warn: '#D97706',
  below: '#DC2626',
};

interface TambonAggregate {
  tambon: string;
  units: typeof DON_PHUT_UNITS;
  metrics: Record<string, MetricValue>;
  passCount: number;
  warnCount: number;
  belowCount: number;
  totalNeededPeople: number;
  priorityGaps: Array<{
    kpi: KpiTargetRecord;
    metric: MetricValue;
    neededCount: number;
    status: KpiStatus;
    label: string;
  }>;
}

export const TambonOutreachView: React.FC<Props> = ({
  kpis,
  latestSnapshot,
  onSelectUnitScorecard,
  onNavigateActions,
}) => {
  const [selectedKpiCode, setSelectedKpiCode] = useState<string>('dm_screen');
  const [activeTambon, setActiveTambon] = useState<string>('all');
  const [groupFilter, setGroupFilter] = useState<'core' | 'sp' | 'all'>('core');

  const filteredKpis = useMemo(() => {
    if (groupFilter === 'core') return kpis.filter((k) => !isServicePlanGroup(k.group));
    if (groupFilter === 'sp') return kpis.filter((k) => isServicePlanGroup(k.group));
    return kpis;
  }, [kpis, groupFilter]);

  const tambonNames = useMemo(
    () => Array.from(new Set(DON_PHUT_UNITS.map((u) => u.tambon))),
    []
  );

  const tambonAggregates: TambonAggregate[] = useMemo(() => {
    if (!latestSnapshot) return [];
    return tambonNames.map((tambon) => {
      const units = DON_PHUT_UNITS.filter((u) => u.tambon === tambon);
      const metrics: Record<string, MetricValue> = {};
      let passCount = 0;
      let warnCount = 0;
      let belowCount = 0;
      let totalNeededPeople = 0;
      const priorityGaps: TambonAggregate['priorityGaps'] = [];

      for (const kpi of filteredKpis) {
        let sumTarget = 0;
        let sumResult = 0;
        let rateSum = 0;
        let rateCnt = 0;

        for (const u of units) {
          const snapU = latestSnapshot.unitSummaries.find((s) => s.hospcode === u.hospcode);
          const m = snapU?.metrics[kpi.code];
          if (!m) continue;
          if (m.targetPop > 0) {
            sumTarget += m.targetPop;
            sumResult += m.resultCount;
          }
          rateSum += m.rate;
          rateCnt += 1;
        }

        if (rateCnt === 0) continue;
        const rate =
          sumTarget > 0
            ? Number(((sumResult / sumTarget) * 100).toFixed(2))
            : Number((rateSum / rateCnt).toFixed(2));
        const aggMetric: MetricValue = {
          targetPop: sumTarget,
          resultCount: sumResult,
          rate,
        };
        metrics[kpi.code] = aggMetric;

        const gap = computeKpiGapInfo(aggMetric, kpi);
        if (!gap) continue;
        if (gap.status === 'pass') passCount += 1;
        else if (gap.status === 'warn') warnCount += 1;
        else belowCount += 1;

        if (gap.neededCount > 0 && kpi.direction === 'higher_better') {
          totalNeededPeople += gap.neededCount;
        }

        if (gap.status !== 'pass') {
          priorityGaps.push({
            kpi,
            metric: aggMetric,
            neededCount: gap.neededCount,
            status: gap.status,
            label: gap.label,
          });
        }
      }

      priorityGaps.sort((a, b) => {
        if (a.status !== b.status) return a.status === 'below' ? -1 : 1;
        return b.neededCount - a.neededCount;
      });

      return {
        tambon,
        units,
        metrics,
        passCount,
        warnCount,
        belowCount,
        totalNeededPeople,
        priorityGaps,
      };
    });
  }, [latestSnapshot, tambonNames, filteredKpis]);

  const activeKpi = useMemo(
    () =>
      filteredKpis.find((k) => k.code === selectedKpiCode) ||
      filteredKpis[0] ||
      kpis[0] ||
      null,
    [filteredKpis, kpis, selectedKpiCode]
  );

  const chartData = useMemo(() => {
    if (!activeKpi) return [];
    return tambonAggregates.map((t) => {
      const m = t.metrics[activeKpi.code];
      const st = m
        ? evaluateKpiStatus(m.rate, activeKpi.targetPass, activeKpi.targetWarn, activeKpi.direction)
        : null;
      return {
        tambon: `ต.${t.tambon}`,
        fullTambon: t.tambon,
        unitCount: t.units.length,
        rate: m ? m.rate : 0,
        hasData: Boolean(m),
        targetPop: m?.targetPop ?? 0,
        resultCount: m?.resultCount ?? 0,
        status: st || 'warn',
      };
    });
  }, [tambonAggregates, activeKpi]);

  const districtTotalGapPeople = useMemo(
    () => tambonAggregates.reduce((acc, t) => acc + t.totalNeededPeople, 0),
    [tambonAggregates]
  );

  const visibleTambons = useMemo(
    () =>
      activeTambon === 'all'
        ? tambonAggregates
        : tambonAggregates.filter((t) => t.tambon === activeTambon),
    [tambonAggregates, activeTambon]
  );

  const handleExportOutreachCsv = () => {
    const header = [
      'tambon',
      'units',
      'kpi_code',
      'kpi_title',
      'target_pop',
      'result_count',
      'current_rate',
      'target_pass',
      'needed_count',
      'status',
    ];
    const rows: string[][] = [];
    for (const t of visibleTambons) {
      const unitNames = t.units.map((u) => u.shortName).join(' / ');
      for (const gap of t.priorityGaps) {
        rows.push([
          `ต.${t.tambon}`,
          unitNames,
          gap.kpi.code,
          gap.kpi.titleTh,
          String(gap.metric.targetPop),
          String(gap.metric.resultCount),
          gap.metric.rate.toFixed(2),
          String(gap.kpi.targetPass),
          String(gap.neededCount),
          getStatusLabel(gap.status),
        ]);
      }
    }
    const esc = (v: string) => `"${v.replaceAll('"', '""')}"`;
    const csv = [header, ...rows].map((r) => r.map(esc).join(',')).join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `donphut_tambon_outreach_${latestSnapshot?.fiscalYear || 'fy'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!latestSnapshot) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
        <MapPin className="w-8 h-8 text-[#0F766E] mx-auto" />
        <h2 className="text-base font-semibold text-slate-900">ยังไม่มีข้อมูลสำหรับสรุปรายตำบล</h2>
        <p className="text-xs text-slate-500">
          กรุณาซิงค์ข้อมูล HDC หรือนำเข้าไฟล์ CSV/JSON ก่อนใช้งานมุมมองเป้าหมายเชิงรุกรายตำบล
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            สรุปรายตำบล & เป้าหมายออกเชิงรุกในพื้นที่ (4 ตำบล)
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            รวมผลงานถ่วงน้ำหนักรายตำบล (ดอนพุด · ไผ่หลิ่ว · บ้านหลวง · ดงตะงาว) พร้อมคำนวณจำนวนประชาชนที่ต้องติดตามเพิ่ม · ณ{' '}
            {formatThaiDate(latestSnapshot.snapshotDate)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'core', label: 'ตัวชี้วัดหลัก' },
                { id: 'sp', label: 'Service Plan' },
                { id: 'all', label: 'ทั้งหมด' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setGroupFilter(opt.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  groupFilter === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleExportOutreachCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 bg-white text-slate-800 text-xs font-medium rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#0F766E]" />
            ส่งออกเป้าเชิงรุก CSV
          </button>
        </div>
      </div>

      {/* 4 Tambon Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {tambonAggregates.map((t) => {
          const isSelected = activeTambon === t.tambon;
          return (
            <button
              key={t.tambon}
              type="button"
              onClick={() => setActiveTambon((prev) => (prev === t.tambon ? 'all' : t.tambon))}
              className={`text-left bg-white border rounded-xl p-5 transition-colors space-y-3 ${
                isSelected
                  ? 'border-[#0F766E] bg-[#F0FDFA]/40'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-[#0F766E]" />
                    ตำบล{t.tambon}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {t.units.length} หน่วย: {t.units.map((u) => u.shortName).join(', ')}
                  </div>
                </div>
              </div>

              <div className="flex items-baseline justify-between gap-2 pt-1 border-t border-slate-100">
                <div>
                  <div className="text-[11px] text-slate-500">ต้องออกเชิงรุกเพิ่มรวม</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-[#B91C1C]">
                    {formatThaiNumber(t.totalNeededPeople)}
                    <span className="text-xs font-normal text-slate-500"> คน/ครั้ง</span>
                  </div>
                </div>
                <div className="text-right text-[11px] space-y-0.5 font-mono">
                  <div className="text-[#15803D]">ผ่าน {t.passCount}</div>
                  <div className="text-[#B45309]">เฝ้าระวัง {t.warnCount}</div>
                  <div className="text-[#B91C1C]">ต่ำเกณฑ์ {t.belowCount}</div>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Total District Outreach Callout + 4-Tambon BarChart */}
      {activeKpi && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                เปรียบเทียบ 4 ตำบล: {activeKpi.titleTh}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                เป้าทั้งอำเภอต้องออกเชิงรุกรวม{' '}
                <strong className="font-mono text-slate-800">
                  {formatThaiNumber(districtTotalGapPeople)}
                </strong>{' '}
                คน/ครั้ง · เกณฑ์ผ่าน {activeKpi.direction === 'higher_better' ? '≥' : '≤'}{' '}
                {activeKpi.targetPass}
                {activeKpi.unit}
              </p>
            </div>
            <select
              value={activeKpi.code}
              onChange={(e) => setSelectedKpiCode(e.target.value)}
              aria-label="เลือกตัวชี้วัดเปรียบเทียบตำบล"
              className="text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-800 max-w-xs"
            >
              {filteredKpis.map((k) => (
                <option key={k.code} value={k.code}>
                  {k.shortLabel} — {k.titleTh.slice(0, 40)}
                </option>
              ))}
            </select>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 16, right: 20, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="tambon"
                  tick={{ fontSize: 12, fill: '#334155' }}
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
                    const item = payload[0].payload as (typeof chartData)[number];
                    return (
                      <div className="bg-white border border-slate-200 rounded-lg p-3 text-xs space-y-1 shadow-sm">
                        <div className="font-semibold text-slate-900">
                          {item.tambon} ({item.unitCount} หน่วยบริการ)
                        </div>
                        {item.hasData ? (
                          <>
                            <div className="font-mono text-slate-800">
                              อัตราเฉลี่ย: <strong>{item.rate.toFixed(2)}{activeKpi.unit}</strong>
                            </div>
                            {item.targetPop > 0 && (
                              <div className="font-mono text-slate-600">
                                {formatThaiNumber(item.resultCount)} / {formatThaiNumber(item.targetPop)} คน
                              </div>
                            )}
                            <div className="text-slate-600">
                              สถานะ: {getStatusLabel(item.status)}
                            </div>
                          </>
                        ) : (
                          <div className="text-slate-400">ยังไม่มีข้อมูล</div>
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
                <Bar dataKey="rate" radius={[4, 4, 0, 0]} maxBarSize={64}>
                  {chartData.map((entry) => (
                    <Cell
                      key={entry.fullTambon}
                      fill={entry.hasData ? BAR_COLORS[entry.status] : '#CBD5E1'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Proactive Field Outreach Plans per Tambon */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Target className="w-4 h-4 text-[#0F766E]" />
            แผนเป้าหมายออกเชิงรุกเร่งด่วนรายตำบล
          </h2>
          {activeTambon !== 'all' && (
            <button
              type="button"
              onClick={() => setActiveTambon('all')}
              className="text-xs font-medium text-[#0F766E] hover:underline"
            >
              แสดงครบทั้ง 4 ตำบล
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {visibleTambons.map((t) => (
            <div
              key={t.tambon}
              className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
            >
              <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-bold text-slate-900">ตำบล{t.tambon}</div>
                  <div className="text-[11px] text-slate-500">
                    หน่วยรับผิดชอบ {t.units.length} แห่ง
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onNavigateActions}
                  className="text-xs font-medium text-[#0F766E] hover:underline inline-flex items-center gap-1"
                >
                  ไปแผนแก้ไข
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="p-4 space-y-3 flex-1">
                {/* Unit chips */}
                <div className="flex flex-wrap gap-1.5">
                  {t.units.map((u) => (
                    <button
                      key={u.hospcode}
                      type="button"
                      onClick={() => onSelectUnitScorecard(u.hospcode)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 bg-white text-[11px] text-slate-700 hover:border-[#0F766E] hover:text-[#0F766E]"
                    >
                      <Users className="w-3 h-3" />
                      {u.shortName}
                    </button>
                  ))}
                </div>

                {t.priorityGaps.length === 0 ? (
                  <div className="text-xs text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg px-3 py-2.5">
                    ตำบลนี้ผ่านเกณฑ์ครบทุกตัวชี้วัดในกลุ่มที่เลือกแล้ว
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                    {t.priorityGaps.slice(0, 6).map((gap) => (
                      <div
                        key={gap.kpi.code}
                        className="px-3 py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">
                            {gap.kpi.shortLabel}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            ปัจจุบัน {gap.metric.rate.toFixed(1)}
                            {gap.kpi.unit} / เป้า {gap.kpi.targetPass}
                            {gap.kpi.unit}
                          </div>
                        </div>
                        <div className="text-right shrink-0 space-y-0.5">
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-medium ${STATUS_STYLE[gap.status]}`}
                          >
                            {gap.label}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
