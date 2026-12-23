import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowLeft,
  CheckCircle2,
  Printer,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  computeKpiGapInfo,
  evaluateKpiStatus,
  formatThaiDate,
  formatThaiNumber,
  getStatusLabel,
  isServicePlanGroup,
  type ActionPlanRecord,
  type KpiStatus,
  type KpiTargetRecord,
  type MeetingMinuteRecord,
  type NcdSnapshotRecord,
} from '../lib/ncd-domain';

interface Props {
  minute: MeetingMinuteRecord;
  allSnapshots: NcdSnapshotRecord[];
  kpis: KpiTargetRecord[];
  actionPlans: ActionPlanRecord[];
  onBack: () => void;
}

const STATUS_BADGE: Record<KpiStatus, string> = {
  pass: 'text-[#15803D] bg-[#F0FDF4] border-[#BBF7D0]',
  warn: 'text-[#B45309] bg-[#FFFBEB] border-[#FDE68A]',
  below: 'text-[#B91C1C] bg-[#FEF2F2] border-[#FECACA]',
};

export const MeetingProgressView: React.FC<Props> = ({
  minute,
  allSnapshots,
  kpis,
  actionPlans,
  onBack,
}) => {
  const sortedAsc = useMemo(
    () =>
      [...allSnapshots].sort((a, b) => a.snapshotDate.localeCompare(b.snapshotDate)),
    [allSnapshots]
  );

  // Auto-pick best Before snapshot (latest snapshot <= meetingDate) & After snapshot (latest after meetingDate)
  const autoDefaults = useMemo(() => {
    const beforeCandidates = sortedAsc.filter((s) => s.snapshotDate <= minute.meetingDate);
    const afterCandidates = sortedAsc.filter((s) => s.snapshotDate > minute.meetingDate);

    const before =
      beforeCandidates.length > 0
        ? beforeCandidates[beforeCandidates.length - 1]
        : sortedAsc[0] || null;
    const after =
      afterCandidates.length > 0
        ? afterCandidates[afterCandidates.length - 1]
        : sortedAsc.length >= 2
          ? sortedAsc[sortedAsc.length - 1]
          : before;

    return {
      beforeId: before?.id || '',
      afterId: after?.id || '',
    };
  }, [sortedAsc, minute.meetingDate]);

  const [beforeId, setBeforeId] = useState<string>(autoDefaults.beforeId);
  const [afterId, setAfterId] = useState<string>(autoDefaults.afterId);
  const [groupFilter, setGroupFilter] = useState<'all' | 'core' | 'sp'>('core');

  const beforeSnap = useMemo(
    () => allSnapshots.find((s) => s.id === beforeId) || null,
    [allSnapshots, beforeId]
  );
  const afterSnap = useMemo(
    () => allSnapshots.find((s) => s.id === afterId) || null,
    [allSnapshots, afterId]
  );

  const visibleKpis = useMemo(() => {
    if (groupFilter === 'core') return kpis.filter((k) => !isServicePlanGroup(k.group));
    if (groupFilter === 'sp') return kpis.filter((k) => isServicePlanGroup(k.group));
    return kpis;
  }, [kpis, groupFilter]);

  const comparisonRows = useMemo(() => {
    return visibleKpis.map((kpi) => {
      const bM = beforeSnap?.districtMetrics[kpi.code];
      const aM = afterSnap?.districtMetrics[kpi.code];
      const delta =
        bM && aM ? Number((aM.rate - bM.rate).toFixed(2)) : null;
      const improved =
        delta === null || Math.abs(delta) < 0.05
          ? null
          : kpi.direction === 'higher_better'
            ? delta > 0
            : delta < 0;

      const bStatus = bM
        ? evaluateKpiStatus(bM.rate, kpi.targetPass, kpi.targetWarn, kpi.direction)
        : null;
      const aStatus = aM
        ? evaluateKpiStatus(aM.rate, kpi.targetPass, kpi.targetWarn, kpi.direction)
        : null;

      const bGap = computeKpiGapInfo(bM, kpi);
      const aGap = computeKpiGapInfo(aM, kpi);
      const gapReduced =
        bGap && aGap ? bGap.neededCount - aGap.neededCount : null;

      return {
        kpi,
        bM,
        aM,
        delta,
        improved,
        bStatus,
        aStatus,
        upgradedToPass: bStatus && bStatus !== 'pass' && aStatus === 'pass',
        gapReduced,
      };
    });
  }, [visibleKpis, beforeSnap, afterSnap]);

  const summaryStats = useMemo(() => {
    let improved = 0;
    let worsened = 0;
    let upgradedToPass = 0;
    let totalGapReduced = 0;

    for (const r of comparisonRows) {
      if (r.improved === true) improved += 1;
      else if (r.improved === false) worsened += 1;
      if (r.upgradedToPass) upgradedToPass += 1;
      if (r.gapReduced !== null && r.gapReduced > 0 && r.kpi.direction === 'higher_better') {
        totalGapReduced += r.gapReduced;
      }
    }
    return { improved, worsened, upgradedToPass, totalGapReduced };
  }, [comparisonRows]);

  const resolutionProgress = useMemo(() => {
    const planMap = new Map(actionPlans.map((p) => [p.id, p]));
    const items = minute.resolutions.map((res) => {
      const plan = res.linkedPlanId ? planMap.get(res.linkedPlanId) || null : null;
      return { res, plan };
    });
    const linked = items.filter((x) => Boolean(x.plan)).length;
    const done = items.filter((x) => x.plan?.status === 'done').length;
    return { items, total: items.length, linked, done };
  }, [minute.resolutions, actionPlans]);

  const chartData = useMemo(
    () =>
      comparisonRows
        .filter((r) => r.bM || r.aM)
        .map((r) => ({
          name: r.kpi.shortLabel,
          ก่อนประชุม: r.bM ? Number(r.bM.rate.toFixed(1)) : 0,
          หลังประชุม: r.aM ? Number(r.aM.rate.toFixed(1)) : 0,
        })),
    [comparisonRows]
  );

  return (
    <div className="space-y-6 print-container">
      {/* Top Bar */}
      <div className="no-print flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F766E] hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            กลับหน้ารายการมติที่ประชุม
          </button>
          <h1 className="text-xl font-bold text-slate-900">
            สรุปความคืบหน้าก่อน–หลังประชุม: {minute.title}
          </h1>
          <p className="text-xs text-slate-500">
            วันที่ประชุม {formatThaiDate(minute.meetingDate)} · ปีงบฯ {minute.fiscalYear}
          </p>
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] whitespace-nowrap self-start sm:self-auto"
        >
          <Printer className="w-4 h-4" />
          พิมพ์สรุปก่อน–หลังประชุม (A4)
        </button>
      </div>

      {/* Print Header */}
      <div className="print-only border-b border-slate-300 pb-3">
        <div className="text-xs text-[#0F766E] font-semibold">
          คปสอ. ดอนพุด จ.สระบุรี · รายงานเทียบผลก่อนและหลังการประชุม
        </div>
        <h1 className="text-lg font-bold text-slate-900 mt-1">{minute.title}</h1>
        <p className="text-xs text-slate-600">
          ประชุมเมื่อ {formatThaiDate(minute.meetingDate)} · เทียบข้อมูล {beforeSnap?.snapshotDate || '-'} →{' '}
          {afterSnap?.snapshotDate || '-'}
        </p>
      </div>

      {/* Snapshot Pair Selector */}
      <div className="no-print bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
        <label className="text-xs space-y-1">
          <span className="font-medium text-slate-600">รอบข้อมูลก่อนประชุม</span>
          <select
            value={beforeId}
            onChange={(e) => setBeforeId(e.target.value)}
            className="w-full border border-slate-300 rounded-lg px-2.5 py-2 bg-white text-xs"
          >
            {[...allSnapshots].map((s) => (
              <option key={s.id} value={s.id}>
                {s.snapshotDate} · {s.periodLabel}
              </option>
            ))}
          </select>
        </label>

        <label className="text-xs space-y-1">
          <span className="font-medium text-slate-600">รอบข้อมูลหลังประชุม (ปัจจุบัน)</span>
          <select
            value={afterId}
            onChange={(e) => setAfterId(e.target.value)}
            className="w-full border border-slate-300 rounded-lg px-2.5 py-2 bg-white text-xs"
          >
            {[...allSnapshots].map((s) => (
              <option key={s.id} value={s.id}>
                {s.snapshotDate} · {s.periodLabel}
              </option>
            ))}
          </select>
        </label>

        <div className="text-xs space-y-1">
          <span className="font-medium text-slate-600">กลุ่มตัวชี้วัด</span>
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'core', label: 'หลัก (10)' },
                { id: 'sp', label: 'Service Plan' },
                { id: 'all', label: 'ทั้งหมด' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setGroupFilter(opt.id)}
                className={`py-1.5 rounded font-medium ${
                  groupFilter === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 4 Headline Impact Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">ตัวชี้วัดที่ดีขึ้น</div>
          <div className="text-2xl font-bold font-mono text-[#15803D]">
            {summaryStats.improved}
            <span className="text-xs font-normal text-slate-400"> ตัว</span>
          </div>
          <div className="text-[11px] text-slate-500">
            แย่ลง {summaryStats.worsened} ตัว
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">ขยับเป็น “ผ่านเกณฑ์”</div>
          <div className="text-2xl font-bold font-mono text-[#0F766E]">
            {summaryStats.upgradedToPass}
            <span className="text-xs font-normal text-slate-400"> ตัว</span>
          </div>
          <div className="text-[11px] text-slate-500">ยกระดับจากรอบก่อนประชุม</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">ลดช่องว่างเป้าหมายได้</div>
          <div className="text-2xl font-bold font-mono text-slate-900">
            {formatThaiNumber(summaryStats.totalGapReduced)}
            <span className="text-xs font-normal text-slate-400"> คน</span>
          </div>
          <div className="text-[11px] text-slate-500">รวมทุกตัวชี้วัดที่ปิดช่องว่างเพิ่ม</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">ความคืบหน้ามติที่ประชุม</div>
          <div className="text-2xl font-bold font-mono text-[#0F766E]">
            {resolutionProgress.done}
            <span className="text-xs font-normal text-slate-400">
              {' '}
              / {resolutionProgress.total} มติ
            </span>
          </div>
          <div className="text-[11px] text-slate-500">
            เชื่อมเป็นแผนแล้ว {resolutionProgress.linked} มติ
          </div>
        </div>
      </div>

      {/* Grouped Bar Chart Before vs After */}
      {chartData.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 print-break-inside-avoid">
          <h2 className="text-sm font-bold text-slate-900">
            กราฟเทียบผลงานก่อนและหลังการประชุม
          </h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 12, right: 16, left: 0, bottom: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 11, fill: '#475569' }}
                  angle={-20}
                  textAnchor="end"
                  height={48}
                  interval={0}
                />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="ก่อนประชุม" fill="#94A3B8" radius={[4, 4, 0, 0]} maxBarSize={28} />
                <Bar dataKey="หลังประชุม" fill="#0F766E" radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Detailed KPI Delta Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print-break-inside-avoid">
        <div className="p-4 border-b border-slate-200">
          <h2 className="text-sm font-bold text-slate-900">
            ตารางเปลี่ยนแปลงรายตัวชี้วัด (ก่อน vs หลังประชุม)
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                <th className="py-2.5 px-4">ตัวชี้วัด</th>
                <th className="py-2.5 px-3 text-right">ก่อนประชุม</th>
                <th className="py-2.5 px-3 text-right">หลังประชุม</th>
                <th className="py-2.5 px-3 text-right">เปลี่ยนแปลง</th>
                <th className="py-2.5 px-3 text-right">ลดช่องว่าง</th>
                <th className="py-2.5 px-4 text-center">สถานะหลังประชุม</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {comparisonRows.map((r) => (
                <tr key={r.kpi.code} className="hover:bg-slate-50">
                  <td className="py-2.5 px-4 font-medium text-slate-900">
                    {r.kpi.titleTh}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-500 whitespace-nowrap">
                    {r.bM ? `${r.bM.rate.toFixed(2)}${r.kpi.unit}` : '-'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                    {r.aM ? `${r.aM.rate.toFixed(2)}${r.kpi.unit}` : '-'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono whitespace-nowrap">
                    {r.delta !== null ? (
                      <span
                        className={`inline-flex items-center gap-0.5 font-semibold ${
                          r.improved === true
                            ? 'text-[#15803D]'
                            : r.improved === false
                              ? 'text-[#B91C1C]'
                              : 'text-slate-500'
                        }`}
                      >
                        {r.improved === true && <TrendingUp className="w-3 h-3" />}
                        {r.improved === false && <TrendingDown className="w-3 h-3" />}
                        {r.delta > 0 ? '+' : ''}
                        {r.delta.toFixed(2)}
                      </span>
                    ) : (
                      '-'
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono whitespace-nowrap text-slate-700">
                    {r.gapReduced !== null && r.gapReduced > 0
                      ? `-${formatThaiNumber(r.gapReduced)} คน`
                      : r.gapReduced !== null && r.gapReduced < 0
                        ? `+${formatThaiNumber(Math.abs(r.gapReduced))} คน`
                        : '-'}
                  </td>
                  <td className="py-2.5 px-4 text-center whitespace-nowrap">
                    {r.aStatus ? (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium ${STATUS_BADGE[r.aStatus]}`}
                      >
                        {r.upgradedToPass && <CheckCircle2 className="w-3 h-3" />}
                        {getStatusLabel(r.aStatus)}
                      </span>
                    ) : (
                      '-'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Resolution Follow-up Status */}
      {resolutionProgress.items.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 print-break-inside-avoid">
          <h2 className="text-sm font-bold text-slate-900">
            สถานะการติดตามมติที่ประชุม ({resolutionProgress.done}/{resolutionProgress.total} เสร็จสิ้น)
          </h2>
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden text-xs">
            {resolutionProgress.items.map(({ res, plan }, idx) => (
              <div
                key={res.id}
                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div>
                  <div className="font-medium text-slate-900">
                    {idx + 1}. {res.text}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {res.unitName} · กำหนดส่ง {formatThaiDate(res.dueDate)}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded border text-[11px] font-medium whitespace-nowrap ${
                    plan?.status === 'done'
                      ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                      : plan?.status === 'in_progress'
                        ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]'
                        : 'bg-slate-50 border-slate-200 text-slate-600'
                  }`}
                >
                  {plan?.status === 'done'
                    ? 'เสร็จสิ้นแล้ว'
                    : plan?.status === 'in_progress'
                      ? 'กำลังดำเนินการ'
                      : plan
                        ? 'รอดำเนินการ'
                        : 'ยังไม่เชื่อมแผน'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
