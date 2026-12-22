import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Legend,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Files,
  NotebookPen,
  Printer,
  Radar as RadarIcon,
} from 'lucide-react';
import {
  ACTION_PLAN_PRIORITY_META,
  ACTION_PLAN_STATUS_META,
  analyzeDataQuality,
  computeKpiGapInfo,
  DON_PHUT_UNITS,
  evaluateKpiStatus,
  formatThaiDate,
  formatThaiNumber,
  getStatusLabel,
  isServicePlanGroup,
  KPI_GROUP_META,
  type ActionPlanRecord,
  type DataQualityIssue,
  type KpiStatus,
  type KpiTargetRecord,
  type MeetingMinuteRecord,
  type NcdSnapshotRecord,
} from '../lib/ncd-domain';

interface Props {
  selectedHospcode: string;
  onSelectHospcode: (hospcode: string) => void;
  kpis: KpiTargetRecord[];
  latestSnapshot: NcdSnapshotRecord | null;
  prevSnapshot: NcdSnapshotRecord | null;
  actionPlans: ActionPlanRecord[];
  meetingMinutes: MeetingMinuteRecord[];
  onNavigateTab: (tab: 'actions' | 'minutes' | 'compare') => void;
}

const STATUS_STYLE: Record<KpiStatus, string> = {
  pass: 'text-[#15803D] bg-[#F0FDF4] border-[#BBF7D0]',
  warn: 'text-[#B45309] bg-[#FFFBEB] border-[#FDE68A]',
  below: 'text-[#B91C1C] bg-[#FEF2F2] border-[#FECACA]',
};

interface UnitRankEntry {
  rank: number;
  total: number;
  avgScore: number;
}

interface ScorecardSheetProps {
  unitMeta: (typeof DON_PHUT_UNITS)[number];
  kpis: KpiTargetRecord[];
  coreKpis: KpiTargetRecord[];
  spKpis: KpiTargetRecord[];
  latestSnapshot: NcdSnapshotRecord | null;
  ranking: UnitRankEntry;
  actionPlans: ActionPlanRecord[];
  meetingMinutes: MeetingMinuteRecord[];
  allIssues: DataQualityIssue[];
  onNavigateTab: (tab: 'actions' | 'minutes' | 'compare') => void;
  batchIndex?: { current: number; total: number };
}

const ScorecardSheet: React.FC<ScorecardSheetProps> = ({
  unitMeta,
  kpis,
  coreKpis,
  spKpis,
  latestSnapshot,
  ranking,
  actionPlans,
  meetingMinutes,
  allIssues,
  onNavigateTab,
  batchIndex,
}) => {
  const unitSummary = useMemo(
    () => latestSnapshot?.unitSummaries.find((u) => u.hospcode === unitMeta.hospcode) || null,
    [latestSnapshot, unitMeta.hospcode]
  );

  const kpiCounts = useMemo(() => {
    let pass = 0;
    let warn = 0;
    let below = 0;
    if (!unitSummary) return { pass, warn, below };
    for (const k of kpis) {
      const m = unitSummary.metrics[k.code];
      if (!m) continue;
      const st = evaluateKpiStatus(m.rate, k.targetPass, k.targetWarn, k.direction);
      if (st === 'pass') pass += 1;
      else if (st === 'warn') warn += 1;
      else below += 1;
    }
    return { pass, warn, below };
  }, [unitSummary, kpis]);

  const unitPlans = useMemo(
    () =>
      actionPlans.filter(
        (p) => p.hospcode === unitMeta.hospcode && p.status !== 'cancelled'
      ),
    [actionPlans, unitMeta.hospcode]
  );

  const unitResolutions = useMemo(() => {
    const out: Array<{
      id: string;
      meetingTitle: string;
      meetingDate: string;
      text: string;
      ownerName: string;
      dueDate: string;
      linkedPlanId?: string;
    }> = [];
    for (const mm of meetingMinutes) {
      for (const r of mm.resolutions) {
        if (r.hospcode === unitMeta.hospcode) {
          out.push({
            id: `${mm.id}_${r.id}`,
            meetingTitle: mm.title,
            meetingDate: mm.meetingDate,
            text: r.text,
            ownerName: r.ownerName,
            dueDate: r.dueDate,
            linkedPlanId: r.linkedPlanId,
          });
        }
      }
    }
    return out;
  }, [meetingMinutes, unitMeta.hospcode]);

  const unitIssues = useMemo(
    () => allIssues.filter((i) => i.hospcode === unitMeta.hospcode),
    [allIssues, unitMeta.hospcode]
  );

  const radarData = useMemo(() => {
    const scoreOf = (rate: number | undefined, k: KpiTargetRecord): number => {
      if (rate === undefined || k.targetPass <= 0) return 0;
      if (k.direction === 'higher_better') {
        return Number(Math.min(120, Math.max(0, (rate / k.targetPass) * 100)).toFixed(1));
      }
      if (rate <= 0) return 120;
      return Number(Math.min(120, Math.max(0, (k.targetPass / rate) * 100)).toFixed(1));
    };

    const provMetrics = latestSnapshot?.provinceMetrics || {};
    return coreKpis
      .filter((k) => {
        const uM = unitSummary?.metrics[k.code];
        const dM = latestSnapshot?.districtMetrics[k.code];
        return Boolean(uM || dM);
      })
      .map((k) => {
        const uM = unitSummary?.metrics[k.code];
        const dM = latestSnapshot?.districtMetrics[k.code];
        const pM = provMetrics[k.code];
        return {
          code: k.code,
          subject: k.shortLabel,
          fullTitle: k.titleTh,
          unit: k.unit,
          targetPass: k.targetPass,
          direction: k.direction,
          unitScore: scoreOf(uM?.rate, k),
          districtScore: scoreOf(dM?.rate, k),
          provinceScore: scoreOf(pM?.rate, k),
          unitRaw: uM?.rate ?? null,
          districtRaw: dM?.rate ?? null,
          provinceRaw: pM?.rate ?? null,
        };
      });
  }, [coreKpis, unitSummary, latestSnapshot]);

  const hasProvinceRadar = useMemo(
    () => radarData.some((d) => d.provinceRaw !== null),
    [radarData]
  );

  const unitRadarInsights = useMemo(() => {
    const withData = radarData.filter((d) => d.unitRaw !== null);
    const strengths = [...withData]
      .filter((d) => d.unitScore >= 100)
      .sort((a, b) => b.unitScore - a.unitScore)
      .slice(0, 3);
    const weaknesses = [...withData]
      .filter((d) => d.unitScore < 100)
      .sort((a, b) => a.unitScore - b.unitScore)
      .slice(0, 3);
    return { strengths, weaknesses };
  }, [radarData]);

  const isBatchPrint = Boolean(batchIndex);

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6 print:border-0 print:p-0">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#0F766E]">
            <span>
              คปสอ. ดอนพุด · รหัสหน่วยบริการ {unitMeta.hospcode} · ตำบล{unitMeta.tambon}
            </span>
            {batchIndex && (
              <span className="px-2 py-0.5 rounded bg-[#F0FDFA] border border-[#99F6E4] font-mono text-[11px]">
                หน่วยที่ {batchIndex.current} / {batchIndex.total}
              </span>
            )}
          </div>
          <h2 className="text-2xl font-bold text-slate-900 mt-1">{unitMeta.name}</h2>
          <p className="text-xs text-slate-500 mt-1">
            รอบข้อมูล: {latestSnapshot?.periodLabel || '-'}
            {latestSnapshot ? ` · ณ ${formatThaiDate(latestSnapshot.snapshotDate)}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-6 shrink-0">
          <div className="text-right">
            <div className="text-[11px] text-slate-500">อันดับในอำเภอ</div>
            <div className="text-2xl font-bold font-mono text-slate-900">
              {ranking.rank > 0 ? `#${ranking.rank} / ${ranking.total}` : '-'}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] text-slate-500">ดัชนีเฉลี่ยรวม</div>
            <div className="text-2xl font-bold font-mono text-[#0F766E]">
              {ranking.avgScore.toFixed(1)}%
            </div>
          </div>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="border border-slate-200 rounded-lg p-3">
          <div className="text-[11px] text-slate-500">ผ่านเกณฑ์</div>
          <div className="text-xl font-bold font-mono text-[#15803D]">{kpiCounts.pass}</div>
        </div>
        <div className="border border-slate-200 rounded-lg p-3">
          <div className="text-[11px] text-slate-500">เฝ้าระวัง</div>
          <div className="text-xl font-bold font-mono text-[#B45309]">{kpiCounts.warn}</div>
        </div>
        <div className="border border-slate-200 rounded-lg p-3">
          <div className="text-[11px] text-slate-500">ต่ำกว่าเกณฑ์</div>
          <div className="text-xl font-bold font-mono text-[#B91C1C]">{kpiCounts.below}</div>
        </div>
        <div className="border border-slate-200 rounded-lg p-3">
          <div className="text-[11px] text-slate-500">แผนแก้ไขค้าง</div>
          <div className="text-xl font-bold font-mono text-slate-900">
            {unitPlans.filter((p) => p.status === 'open' || p.status === 'in_progress').length}
          </div>
        </div>
        <div className="border border-slate-200 rounded-lg p-3 col-span-2 md:col-span-1">
          <div className="text-[11px] text-slate-500">แจ้งเตือนข้อมูล</div>
          <div className="text-xl font-bold font-mono text-[#B45309]">{unitIssues.length}</div>
        </div>
      </div>

      {/* Data Quality Warnings for Unit */}
      {unitIssues.length > 0 && (
        <div className="space-y-1.5">
          <h3 className="text-xs font-bold text-[#B45309] flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" />
            ประเด็นความสมบูรณ์ข้อมูลของหน่วยบริการนี้
          </h3>
          <div className="space-y-1">
            {unitIssues.map((i) => (
              <div
                key={i.id}
                className="text-xs px-3 py-1.5 rounded border bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]"
              >
                {i.message}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Strengths & Weaknesses Radar Chart (Unit vs District vs Saraburi Province) */}
      {radarData.length >= 3 && (
        <section className="border border-slate-200 rounded-xl p-4 space-y-3 print-break-inside-avoid">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <RadarIcon className="w-4 h-4 text-[#0F766E]" />
                กราฟเรดาร์จุดแข็ง–จุดอ่อน (ดัชนีเทียบเกณฑ์เป้า % — 100% คือผ่านเกณฑ์)
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                เปรียบเทียบ {unitMeta.shortName} กับค่าเฉลี่ยอำเภอดอนพุด
                {hasProvinceRadar ? ' และค่าเฉลี่ยจังหวัดสระบุรี' : ' (ซิงค์ HDC เพิ่มค่าเฉลี่ยจังหวัดสระบุรีได้)'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-center">
            <div className="lg:col-span-2 flex justify-center">
              {isBatchPrint ? (
                <RadarChart width={460} height={270} data={radarData} cx="50%" cy="50%" outerRadius="72%">
                  <PolarGrid stroke="#E2E8F0" />
                  <PolarAngleAxis dataKey="subject" tick={{ fontSize: 10, fill: '#334155' }} />
                  <PolarRadiusAxis domain={[0, 120]} tick={{ fontSize: 9, fill: '#94A3B8' }} />
                  <Radar
                    name={unitMeta.shortName}
                    dataKey="unitScore"
                    stroke="#0F766E"
                    fill="#0F766E"
                    fillOpacity={0.24}
                    strokeWidth={2}
                    isAnimationActive={false}
                  />
                  <Radar
                    name="เฉลี่ยอำเภอดอนพุด"
                    dataKey="districtScore"
                    stroke="#475569"
                    fill="#475569"
                    fillOpacity={0.08}
                    strokeDasharray="4 3"
                    strokeWidth={1.6}
                    isAnimationActive={false}
                  />
                  {hasProvinceRadar && (
                    <Radar
                      name="เฉลี่ย จ.สระบุรี"
                      dataKey="provinceScore"
                      stroke="#D97706"
                      fill="#D97706"
                      fillOpacity={0.08}
                      strokeWidth={1.6}
                      isAnimationActive={false}
                    />
                  )}
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                </RadarChart>
              ) : (
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <RadarChart data={radarData} cx="50%" cy="50%" outerRadius="72%">
                      <PolarGrid stroke="#E2E8F0" />
                      <PolarAngleAxis dataKey="subject" tick={{ fontSize: 11, fill: '#334155' }} />
                      <PolarRadiusAxis domain={[0, 120]} tick={{ fontSize: 10, fill: '#94A3B8' }} />
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const item = payload[0].payload as (typeof radarData)[number];
                          return (
                            <div className="bg-white border border-slate-200 rounded-lg p-3 text-xs space-y-1 shadow-sm">
                              <div className="font-semibold text-slate-900">{item.fullTitle}</div>
                              <div className="text-[11px] text-slate-500">
                                เกณฑ์เป้า: {item.direction === 'higher_better' ? '≥' : '≤'}{' '}
                                {item.targetPass}
                                {item.unit}
                              </div>
                              <div className="font-mono text-[#0F766E]">
                                {unitMeta.shortName}:{' '}
                                <strong>
                                  {item.unitRaw !== null ? `${item.unitRaw.toFixed(1)}${item.unit}` : '-'}
                                </strong>{' '}
                                ({item.unitScore}%)
                              </div>
                              <div className="font-mono text-slate-600">
                                เฉลี่ยอำเภอ:{' '}
                                {item.districtRaw !== null
                                  ? `${item.districtRaw.toFixed(1)}${item.unit}`
                                  : '-'}{' '}
                                ({item.districtScore}%)
                              </div>
                              {item.provinceRaw !== null && (
                                <div className="font-mono text-[#B45309]">
                                  เฉลี่ยสระบุรี: {item.provinceRaw.toFixed(1)}
                                  {item.unit} ({item.provinceScore}%)
                                </div>
                              )}
                            </div>
                          );
                        }}
                      />
                      <Radar
                        name={unitMeta.shortName}
                        dataKey="unitScore"
                        stroke="#0F766E"
                        fill="#0F766E"
                        fillOpacity={0.24}
                        strokeWidth={2}
                      />
                      <Radar
                        name="เฉลี่ยอำเภอดอนพุด"
                        dataKey="districtScore"
                        stroke="#475569"
                        fill="#475569"
                        fillOpacity={0.08}
                        strokeDasharray="4 3"
                        strokeWidth={1.75}
                      />
                      {hasProvinceRadar && (
                        <Radar
                          name="เฉลี่ย จ.สระบุรี"
                          dataKey="provinceScore"
                          stroke="#D97706"
                          fill="#D97706"
                          fillOpacity={0.08}
                          strokeWidth={1.75}
                        />
                      )}
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                    </RadarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="space-y-3 text-xs">
              <div className="border border-[#BBF7D0] bg-[#F0FDF4]/60 rounded-lg p-3 space-y-1">
                <div className="font-semibold text-[#15803D]">จุดแข็งเด่นของหน่วย</div>
                {unitRadarInsights.strengths.length === 0 ? (
                  <div className="text-slate-500">ยังไม่มีตัวชี้วัดที่ถึงเกณฑ์เป้า 100%</div>
                ) : (
                  unitRadarInsights.strengths.map((s) => (
                    <div key={s.code} className="flex items-center justify-between gap-2 text-slate-700">
                      <span className="truncate">{s.subject}</span>
                      <span className="font-mono font-semibold text-[#15803D]">
                        {s.unitRaw !== null ? `${s.unitRaw.toFixed(1)}${s.unit}` : '-'}
                      </span>
                    </div>
                  ))
                )}
              </div>

              <div className="border border-[#FECACA] bg-[#FEF2F2]/60 rounded-lg p-3 space-y-1">
                <div className="font-semibold text-[#B91C1C]">จุดที่ควรเร่งพัฒนา</div>
                {unitRadarInsights.weaknesses.length === 0 ? (
                  <div className="text-slate-500">ผ่านเกณฑ์เป้าครบทุกตัวชี้วัดหลัก</div>
                ) : (
                  unitRadarInsights.weaknesses.map((w) => (
                    <div key={w.code} className="flex items-center justify-between gap-2 text-slate-700">
                      <span className="truncate">{w.subject}</span>
                      <span className="font-mono font-semibold text-[#B91C1C]">
                        {w.unitRaw !== null ? `${w.unitRaw.toFixed(1)}${w.unit}` : '-'} (เป้า {w.targetPass})
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Section 1: Core KPIs */}
      <section className="space-y-2.5 print-break-inside-avoid">
        <h3 className="text-sm font-bold text-slate-900">
          1. ผลงานตัวชี้วัดหลัก (NCDs Core KPIs) เทียบค่าเฉลี่ยอำเภอ
        </h3>
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-3 py-2">ตัวชี้วัด</th>
                <th className="px-3 py-2 text-right">ผลงานหน่วย</th>
                <th className="px-3 py-2 text-right">เฉลี่ยอำเภอ</th>
                <th className="px-3 py-2 text-right">เกณฑ์เป้า</th>
                <th className="px-3 py-2 text-right">ต้องทำเพิ่ม</th>
                <th className="px-3 py-2 text-center">สถานะ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {coreKpis.map((k) => {
                const m = unitSummary?.metrics[k.code];
                const dist = latestSnapshot?.districtMetrics[k.code];
                const gap = computeKpiGapInfo(m, k);
                const st = gap?.status;
                return (
                  <tr key={k.code}>
                    <td className="px-3 py-2 font-medium text-slate-900">{k.titleTh}</td>
                    <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                      {m ? `${formatThaiNumber(m.rate, 1)}${k.unit}` : '-'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-500 tabular-nums whitespace-nowrap">
                      {dist ? `${formatThaiNumber(dist.rate, 1)}${k.unit}` : '-'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      {k.direction === 'higher_better' ? '≥' : '≤'} {k.targetPass}{k.unit}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-700 whitespace-nowrap">
                      {gap ? gap.label : '-'}
                    </td>
                    <td className="px-3 py-2 text-center whitespace-nowrap">
                      {st ? (
                        <span className={`inline-block px-2 py-0.5 text-[11px] font-medium rounded border ${STATUS_STYLE[st]}`}>
                          {getStatusLabel(st)}
                        </span>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 2: Service Plan 4 Branches */}
      <section className="space-y-2.5 print-break-inside-avoid">
        <h3 className="text-sm font-bold text-slate-900">
          2. ตัวชี้วัด Service Plan 4 สาขา
        </h3>
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-3 py-2">สาขา</th>
                <th className="px-3 py-2">ตัวชี้วัด</th>
                <th className="px-3 py-2 text-right">ผลงานหน่วย</th>
                <th className="px-3 py-2 text-right">เกณฑ์เป้า</th>
                <th className="px-3 py-2 text-center">สถานะ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {spKpis.map((k) => {
                const m = unitSummary?.metrics[k.code];
                const st = m
                  ? evaluateKpiStatus(m.rate, k.targetPass, k.targetWarn, k.direction)
                  : null;
                return (
                  <tr key={k.code}>
                    <td className="px-3 py-2 text-slate-500 whitespace-nowrap">
                      {KPI_GROUP_META[k.group].shortLabel}
                    </td>
                    <td className="px-3 py-2 font-medium text-slate-900">{k.titleTh}</td>
                    <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                      {m ? `${formatThaiNumber(m.rate, 1)}${k.unit}` : 'รอซิงค์'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-600 whitespace-nowrap">
                      {k.direction === 'higher_better' ? '≥' : '≤'} {k.targetPass}{k.unit}
                    </td>
                    <td className="px-3 py-2 text-center whitespace-nowrap">
                      {st ? (
                        <span className={`inline-block px-2 py-0.5 text-[11px] font-medium rounded border ${STATUS_STYLE[st]}`}>
                          {getStatusLabel(st)}
                        </span>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 3: Action Plans & Meeting Resolutions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 print-break-inside-avoid">
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <ClipboardCheck className="w-4 h-4 text-[#0F766E]" />
              3. แผนแก้ไขตกเกณฑ์ของหน่วย ({unitPlans.length})
            </h3>
            <button
              type="button"
              onClick={() => onNavigateTab('actions')}
              className="no-print text-xs font-medium text-[#0F766E] hover:underline"
            >
              จัดการทั้งหมด
            </button>
          </div>
          {unitPlans.length === 0 ? (
            <div className="border border-dashed border-slate-200 rounded-lg p-4 text-xs text-slate-500 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#15803D]" />
              ไม่มีแผนแก้ไขตกเกณฑ์ที่บันทึกไว้
            </div>
          ) : (
            <div className="space-y-2">
              {unitPlans.map((p) => (
                <div key={p.id} className="border border-slate-200 rounded-lg p-3 space-y-1 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${ACTION_PLAN_PRIORITY_META[p.priority].bgClass} ${ACTION_PLAN_PRIORITY_META[p.priority].borderClass} ${ACTION_PLAN_PRIORITY_META[p.priority].textClass}`}
                    >
                      {ACTION_PLAN_PRIORITY_META[p.priority].label}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${ACTION_PLAN_STATUS_META[p.status].bgClass} ${ACTION_PLAN_STATUS_META[p.status].borderClass} ${ACTION_PLAN_STATUS_META[p.status].textClass}`}
                    >
                      {ACTION_PLAN_STATUS_META[p.status].label}
                    </span>
                  </div>
                  <div className="font-semibold text-slate-900">{p.title}</div>
                  <div className="text-slate-500">
                    กำหนด {formatThaiDate(p.dueDate)} · ผู้รับผิดชอบ: {p.ownerName || '-'}
                  </div>
                  {p.notes && (
                    <div className="text-slate-600 bg-slate-50 rounded px-2 py-1 mt-1">
                      หมายเหตุ: {p.notes}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <NotebookPen className="w-4 h-4 text-[#0F766E]" />
              4. มติที่ประชุมที่มอบหมาย ({unitResolutions.length})
            </h3>
            <button
              type="button"
              onClick={() => onNavigateTab('minutes')}
              className="no-print text-xs font-medium text-[#0F766E] hover:underline"
            >
              ดูมติทั้งหมด
            </button>
          </div>
          {unitResolutions.length === 0 ? (
            <div className="border border-dashed border-slate-200 rounded-lg p-4 text-xs text-slate-500">
              ไม่มีมติที่ประชุมหรือข้อสั่งการค้างของหน่วยนี้
            </div>
          ) : (
            <div className="space-y-2">
              {unitResolutions.map((r) => (
                <div key={r.id} className="border border-slate-200 rounded-lg p-3 space-y-1 text-xs">
                  <div className="font-semibold text-slate-900">{r.text}</div>
                  <div className="text-slate-500">
                    {r.meetingTitle} ({formatThaiDate(r.meetingDate)})
                  </div>
                  <div className="text-slate-500">
                    กำหนดส่ง {formatThaiDate(r.dueDate)}
                    {r.linkedPlanId ? ' · เชื่อมแผนแก้ไขแล้ว' : ''}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export const UnitScorecardView: React.FC<Props> = ({
  selectedHospcode,
  onSelectHospcode,
  kpis,
  latestSnapshot,
  prevSnapshot,
  actionPlans,
  meetingMinutes,
  onNavigateTab,
}) => {
  const [printMode, setPrintMode] = useState<'single' | 'all7'>('single');
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (printMode !== 'all7') return;
    const handleAfterPrint = () => {
      setPrintMode('single');
    };
    window.addEventListener('afterprint', handleAfterPrint);
    const raf = window.requestAnimationFrame(() => {
      const timer = window.setTimeout(() => {
        window.print();
      }, 80);
      timerRef.current = timer;
    });
    return () => {
      window.removeEventListener('afterprint', handleAfterPrint);
      window.cancelAnimationFrame(raf);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [printMode]);

  const unitMeta = useMemo(
    () => DON_PHUT_UNITS.find((u) => u.hospcode === selectedHospcode) || DON_PHUT_UNITS[0],
    [selectedHospcode]
  );

  const coreKpis = useMemo(() => kpis.filter((k) => !isServicePlanGroup(k.group)), [kpis]);
  const spKpis = useMemo(() => kpis.filter((k) => isServicePlanGroup(k.group)), [kpis]);

  const rankingMap = useMemo(() => {
    const map = new Map<string, UnitRankEntry>();
    if (!latestSnapshot) return map;
    const scores = latestSnapshot.unitSummaries
      .map((u) => {
        let sum = 0;
        let cnt = 0;
        for (const k of coreKpis) {
          const m = u.metrics[k.code];
          if (!m) continue;
          const sc =
            k.targetPass <= 0
              ? 100
              : k.direction === 'higher_better'
                ? Math.min(120, (m.rate / k.targetPass) * 100)
                : m.rate <= 0
                  ? 120
                  : Math.min(120, (k.targetPass / m.rate) * 100);
          sum += sc;
          cnt += 1;
        }
        return { hospcode: u.hospcode, avgScore: cnt > 0 ? sum / cnt : 0 };
      })
      .sort((a, b) => b.avgScore - a.avgScore);
    const total = scores.length || DON_PHUT_UNITS.length;
    scores.forEach((s, idx) => {
      map.set(s.hospcode, { rank: idx + 1, total, avgScore: s.avgScore });
    });
    return map;
  }, [latestSnapshot, coreKpis]);

  const allIssues = useMemo(
    () => analyzeDataQuality(kpis, latestSnapshot, prevSnapshot),
    [kpis, latestSnapshot, prevSnapshot]
  );

  const defaultRank: UnitRankEntry = { rank: 0, total: DON_PHUT_UNITS.length, avgScore: 0 };

  return (
    <div className="space-y-6">
      {/* Top Unit Switcher + Print */}
      <div className="no-print flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            บัตรคะแนนเจาะลึกรายหน่วยบริการ (Scorecard 360°)
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            รวมตัวชี้วัดหลัก Service Plan แผนแก้ไขตกเกณฑ์ และมติที่ประชุมค้างของแต่ละ รพ.สต. จบในหน้าเดียว พร้อมสั่งพิมพ์ A4
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 self-start lg:self-auto">
          <button
            type="button"
            onClick={() => {
              setPrintMode('single');
              window.print();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 bg-white text-slate-800 text-xs font-medium rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <Printer className="w-4 h-4 text-[#0F766E]" />
            พิมพ์ใบสรุปหน่วยนี้ (A4)
          </button>
          <button
            type="button"
            disabled={!latestSnapshot}
            onClick={() => setPrintMode('all7')}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] disabled:opacity-50 whitespace-nowrap"
          >
            <Files className="w-4 h-4" />
            พิมพ์บัตรคะแนนครบทั้ง 7 หน่วย (ชุดเดียว A4)
          </button>
        </div>
      </div>

      {/* 7-Unit Selector Strip */}
      <div className="no-print flex flex-wrap gap-2">
        {DON_PHUT_UNITS.map((u) => {
          const active = u.hospcode === unitMeta.hospcode;
          return (
            <button
              key={u.hospcode}
              type="button"
              onClick={() => onSelectHospcode(u.hospcode)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#0F766E] border-[#0F766E] text-white'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {u.shortName}
            </button>
          );
        })}
      </div>

      {/* Interactive Single-Unit Sheet (hidden during All-7 batch print) */}
      <div className={printMode === 'all7' ? 'no-print' : 'print-container'}>
        <ScorecardSheet
          unitMeta={unitMeta}
          kpis={kpis}
          coreKpis={coreKpis}
          spKpis={spKpis}
          latestSnapshot={latestSnapshot}
          ranking={rankingMap.get(unitMeta.hospcode) || defaultRank}
          actionPlans={actionPlans}
          meetingMinutes={meetingMinutes}
          allIssues={allIssues}
          onNavigateTab={onNavigateTab}
        />
      </div>

      {/* Multi-Page Batch Print Packet for All 7 Units */}
      {printMode === 'all7' && (
        <div className="print-only space-y-8">
          {DON_PHUT_UNITS.map((unit, idx) => (
            <div
              key={unit.hospcode}
              className={idx > 0 ? 'print-page-break print-container' : 'print-container'}
            >
              <ScorecardSheet
                unitMeta={unit}
                kpis={kpis}
                coreKpis={coreKpis}
                spKpis={spKpis}
                latestSnapshot={latestSnapshot}
                ranking={rankingMap.get(unit.hospcode) || defaultRank}
                actionPlans={actionPlans}
                meetingMinutes={meetingMinutes}
                allIssues={allIssues}
                onNavigateTab={onNavigateTab}
                batchIndex={{ current: idx + 1, total: DON_PHUT_UNITS.length }}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
