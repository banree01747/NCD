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
import { ArrowLeftRight, ArrowUpDown } from 'lucide-react';
import {
  DON_PHUT_UNITS,
  evaluateKpiStatus,
  formatThaiDate,
  formatThaiNumber,
  getStatusLabel,
  KPI_GROUP_META,
  type KpiGroup,
  type KpiStatus,
  type KpiTargetRecord,
  type NcdSnapshotRecord,
} from '../lib/ncd-domain';

interface Props {
  kpis: KpiTargetRecord[];
  latestSnapshot: NcdSnapshotRecord | null;
  prevSnapshot: NcdSnapshotRecord | null;
  onNavigateSync: () => void;
  onSelectUnitScorecard?: (hospcode: string) => void;
}

type LeaderboardSort = 'score' | 'passCount' | 'delta';

const STATUS_TEXT_COLOR: Record<KpiStatus, string> = {
  pass: 'text-[#15803D]',
  warn: 'text-[#B45309]',
  below: 'text-[#B91C1C]',
};

/**
 * Compute a 0-100 normalized achievement index per KPI relative to targetPass,
 * so higher_better and lower_better indicators can be fairly ranked together.
 */
function computeAchievementScore(
  rate: number,
  targetPass: number,
  direction: 'higher_better' | 'lower_better'
): number {
  if (targetPass <= 0) return 100;
  if (direction === 'higher_better') {
    return Math.min(120, Math.max(0, (rate / targetPass) * 100));
  }
  if (rate <= 0) return 120;
  return Math.min(120, Math.max(0, (targetPass / rate) * 100));
}

export const UnitComparisonView: React.FC<Props> = ({
  kpis,
  latestSnapshot,
  prevSnapshot,
  onNavigateSync,
  onSelectUnitScorecard,
}) => {
  const [groupFilter, setGroupFilter] = useState<'all' | KpiGroup>('all');
  const [tambonFilter, setTambonFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<LeaderboardSort>('score');

  const unitList = useMemo(() => {
    if (!latestSnapshot || latestSnapshot.unitSummaries.length === 0) {
      return DON_PHUT_UNITS;
    }
    return latestSnapshot.unitSummaries.map((u) => {
      const meta = DON_PHUT_UNITS.find((d) => d.hospcode === u.hospcode);
      return {
        hospcode: u.hospcode,
        name: u.name,
        shortName: meta?.shortName || u.name,
        tambon: u.tambon,
      };
    });
  }, [latestSnapshot]);

  const [unitACode, setUnitACode] = useState<string>('10812');
  const [unitBCode, setUnitBCode] = useState<string>('01747');

  const resolvedUnitACode = useMemo(() => {
    if (unitList.some((u) => u.hospcode === unitACode)) return unitACode;
    return unitList[0]?.hospcode || '';
  }, [unitList, unitACode]);

  const resolvedUnitBCode = useMemo(() => {
    if (unitList.some((u) => u.hospcode === unitBCode)) return unitBCode;
    return unitList[unitList.length - 1]?.hospcode || unitList[0]?.hospcode || '';
  }, [unitList, unitBCode]);

  const scopedKpis = useMemo(
    () => (groupFilter === 'all' ? kpis : kpis.filter((k) => k.group === groupFilter)),
    [kpis, groupFilter]
  );

  const tambons = useMemo(
    () => Array.from(new Set(unitList.map((u) => u.tambon))),
    [unitList]
  );

  const leaderboardRows = useMemo(() => {
    if (!latestSnapshot) return [];

    const rows = latestSnapshot.unitSummaries.map((u) => {
      const prevU = prevSnapshot?.unitSummaries.find((p) => p.hospcode === u.hospcode);
      const unitMeta = DON_PHUT_UNITS.find((d) => d.hospcode === u.hospcode);

      let passCount = 0;
      let warnCount = 0;
      let belowCount = 0;
      let scoreSum = 0;
      let prevScoreSum = 0;
      let scoredCount = 0;
      let prevScoredCount = 0;

      let weakestLabel = '-';
      let weakestValue: string = '-';
      let lowestAchievement = Infinity;

      for (const kpi of scopedKpis) {
        const m = u.metrics[kpi.code];
        if (!m) continue;
        const status = evaluateKpiStatus(m.rate, kpi.targetPass, kpi.targetWarn, kpi.direction);
        if (status === 'pass') passCount += 1;
        else if (status === 'warn') warnCount += 1;
        else belowCount += 1;

        const ach = computeAchievementScore(m.rate, kpi.targetPass, kpi.direction);
        scoreSum += ach;
        scoredCount += 1;

        if (ach < lowestAchievement) {
          lowestAchievement = ach;
          weakestLabel = kpi.shortLabel;
          weakestValue = `${m.rate.toFixed(1)} ${kpi.unit}`;
        }

        const prevM = prevU?.metrics[kpi.code];
        if (prevM) {
          prevScoreSum += computeAchievementScore(prevM.rate, kpi.targetPass, kpi.direction);
          prevScoredCount += 1;
        }
      }

      const avgScore = scoredCount > 0 ? Number((scoreSum / scoredCount).toFixed(1)) : 0;
      const prevAvgScore =
        prevScoredCount > 0 ? Number((prevScoreSum / prevScoredCount).toFixed(1)) : null;
      const scoreDelta =
        prevAvgScore !== null ? Number((avgScore - prevAvgScore).toFixed(1)) : null;

      return {
        hospcode: u.hospcode,
        name: u.name,
        shortName: unitMeta?.shortName || u.name,
        tambon: u.tambon,
        passCount,
        warnCount,
        belowCount,
        totalEvaluated: scoredCount,
        avgScore,
        scoreDelta,
        weakestLabel,
        weakestValue,
      };
    });

    // Global rank before tambon filtering
    const sortedForGlobalRank = [...rows].sort((a, b) => {
      if (sortBy === 'passCount') {
        return b.passCount - a.passCount || b.avgScore - a.avgScore;
      }
      if (sortBy === 'delta') {
        return (b.scoreDelta ?? -999) - (a.scoreDelta ?? -999) || b.avgScore - a.avgScore;
      }
      return b.avgScore - a.avgScore || b.passCount - a.passCount;
    });

    return sortedForGlobalRank
      .map((r, index) => ({ ...r, rank: index + 1 }))
      .filter((r) => tambonFilter === 'all' || r.tambon === tambonFilter);
  }, [latestSnapshot, prevSnapshot, scopedKpis, sortBy, tambonFilter]);

  const unitAData = useMemo(
    () => latestSnapshot?.unitSummaries.find((u) => u.hospcode === resolvedUnitACode) || null,
    [latestSnapshot, resolvedUnitACode]
  );

  const unitBData = useMemo(
    () => latestSnapshot?.unitSummaries.find((u) => u.hospcode === resolvedUnitBCode) || null,
    [latestSnapshot, resolvedUnitBCode]
  );

  const unitAMeta = useMemo(
    () => unitList.find((u) => u.hospcode === resolvedUnitACode) || null,
    [unitList, resolvedUnitACode]
  );

  const unitBMeta = useMemo(
    () => unitList.find((u) => u.hospcode === resolvedUnitBCode) || null,
    [unitList, resolvedUnitBCode]
  );

  // Percentage-scale KPIs for the grouped bar chart so Y-axis scale stays clean (0-100%)
  const comparisonChartData = useMemo(() => {
    if (!unitAData || !unitBData) return [];
    return scopedKpis
      .filter((k) => k.unit === '%' && k.code !== 'new_dm_incidence')
      .map((kpi) => ({
        code: kpi.code,
        shortLabel: kpi.shortLabel,
        unitA: unitAData.metrics[kpi.code]?.rate ?? 0,
        unitB: unitBData.metrics[kpi.code]?.rate ?? 0,
        targetPass: kpi.targetPass,
      }));
  }, [scopedKpis, unitAData, unitBData]);

  // All KPIs head-to-head comparison breakdown
  const headToHeadRows = useMemo(() => {
    if (!unitAData || !unitBData) return [];
    return scopedKpis.map((kpi) => {
      const mA = unitAData.metrics[kpi.code];
      const mB = unitBData.metrics[kpi.code];
      const rateA = mA?.rate ?? null;
      const rateB = mB?.rate ?? null;
      const statusA =
        rateA !== null
          ? evaluateKpiStatus(rateA, kpi.targetPass, kpi.targetWarn, kpi.direction)
          : null;
      const statusB =
        rateB !== null
          ? evaluateKpiStatus(rateB, kpi.targetPass, kpi.targetWarn, kpi.direction)
          : null;

      let leader: 'A' | 'B' | 'tie' | null = null;
      let diff: number | null = null;
      if (rateA !== null && rateB !== null) {
        diff = Number((rateA - rateB).toFixed(2));
        if (Math.abs(diff) < 0.01) {
          leader = 'tie';
        } else if (kpi.direction === 'higher_better') {
          leader = diff > 0 ? 'A' : 'B';
        } else {
          leader = diff < 0 ? 'A' : 'B';
        }
      }

      return {
        kpi,
        rateA,
        rateB,
        targetPopA: mA?.targetPop ?? 0,
        resultCountA: mA?.resultCount ?? 0,
        targetPopB: mB?.targetPop ?? 0,
        resultCountB: mB?.resultCount ?? 0,
        statusA,
        statusB,
        diff,
        leader,
      };
    });
  }, [scopedKpis, unitAData, unitBData]);

  const headToHeadTally = useMemo(() => {
    let leadA = 0;
    let leadB = 0;
    let ties = 0;
    for (const r of headToHeadRows) {
      if (r.leader === 'A') leadA += 1;
      else if (r.leader === 'B') leadB += 1;
      else if (r.leader === 'tie') ties += 1;
    }
    return { leadA, leadB, ties };
  }, [headToHeadRows]);

  const handleSwapUnits = () => {
    const prevA = resolvedUnitACode;
    const prevB = resolvedUnitBCode;
    setUnitACode(prevB);
    setUnitBCode(prevA);
  };

  if (!latestSnapshot || latestSnapshot.unitSummaries.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-2xl mx-auto mt-6">
        <h2 className="text-lg font-semibold text-slate-900 mb-2">
          ยังไม่มีข้อมูลรายหน่วยบริการสำหรับการเปรียบเทียบ
        </h2>
        <p className="text-sm text-slate-600 mb-5">
          กรุณาซิงค์ข้อมูลจาก HDC Open Data นำเข้าไฟล์ CSV/JSON หรือสร้างข้อมูลฐานตัวอย่างก่อนเริ่มเปรียบเทียบ 7 หน่วยบริการ
        </p>
        <button
          onClick={onNavigateSync}
          className="px-4 py-2 bg-[#0F766E] text-white text-sm font-medium rounded-lg hover:bg-[#0D5E58] transition-colors"
        >
          ไปที่หน้าซิงค์ HDC & นำเข้าข้อมูล
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Shared Scope Filters */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            จัดอันดับและเปรียบเทียบ 7 หน่วยบริการแบบตัวต่อตัว
          </h2>
          <p className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-x-2">
            <span>{latestSnapshot.periodLabel}</span>
            <span aria-hidden="true">·</span>
            <span>ข้อมูล ณ {formatThaiDate(latestSnapshot.snapshotDate)}</span>
            <span aria-hidden="true">·</span>
            <span>{latestSnapshot.unitSummaries.length} หน่วยบริการ คปสอ. ดอนพุด</span>
          </p>
        </div>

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
                {g === 'all' ? 'ทุกตัวชี้วัด' : KPI_GROUP_META[g].shortLabel}
              </button>
            )
          )}
        </div>
      </div>

      {/* Section 1: 7-Unit Leaderboard */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              ตารางจัดอันดับผลงาน 7 หน่วยบริการ (Leaderboard)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              คำนวณคะแนนเฉลี่ยถ่วงน้ำหนักเทียบเกณฑ์เป้าหมาย (ดัชนี 100 = ผ่านเกณฑ์พอดี) · กดปุ่มท้ายแถวเพื่อส่งเข้าเทียบตัวต่อตัว
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={tambonFilter}
              onChange={(e) => setTambonFilter(e.target.value)}
              className="text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-800 focus:outline-none focus:border-[#0F766E]"
              aria-label="กรองตำบล"
            >
              <option value="all">ทุกตำบล ({unitList.length} หน่วย)</option>
              {tambons.map((t) => (
                <option key={t} value={t}>
                  ตำบล{t}
                </option>
              ))}
            </select>

            <div className="inline-flex items-center gap-1.5 text-xs text-slate-600 border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as LeaderboardSort)}
                className="bg-transparent text-slate-800 focus:outline-none"
                aria-label="เรียงลำดับตาม"
              >
                <option value="score">เรียงตามดัชนีคะแนนรวม</option>
                <option value="passCount">เรียงตามจำนวนตัวชี้วัดที่ผ่าน</option>
                <option value="delta">เรียงตามพัฒนาการ (WoW)</option>
              </select>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4 text-center w-14">อันดับ</th>
                <th className="py-3 px-3">รหัส</th>
                <th className="py-3 px-3">หน่วยบริการ</th>
                <th className="py-3 px-3">ตำบล</th>
                <th className="py-3 px-3 text-right">ผ่าน / เฝ้า / ต่ำ</th>
                <th className="py-3 px-3 text-right">ดัชนีเทียบเป้า</th>
                <th className="py-3 px-3 text-right">WoW</th>
                <th className="py-3 px-3">จุดที่ต้องเร่งพัฒนา</th>
                <th className="py-3 px-4 text-right">เลือกเทียบ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {leaderboardRows.map((row) => {
                const isA = row.hospcode === resolvedUnitACode;
                const isB = row.hospcode === resolvedUnitBCode;

                return (
                  <tr
                    key={row.hospcode}
                    className={`h-12 transition-colors hover:bg-slate-50 ${
                      isA ? 'bg-[#F0FDFA]/70' : isB ? 'bg-[#F0F9FF]/70' : ''
                    }`}
                  >
                    <td className="py-2.5 px-4 text-center font-mono font-semibold text-slate-800 tabular-nums">
                      #{row.rank}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-xs text-slate-500">
                      {row.hospcode}
                    </td>
                    <td className="py-2.5 px-3">
                      {onSelectUnitScorecard ? (
                        <button
                          type="button"
                          onClick={() => onSelectUnitScorecard(row.hospcode)}
                          className="font-medium text-slate-900 hover:text-[#0F766E] hover:underline text-left transition-colors"
                          title="เปิดบัตรคะแนนเจาะลึก 360°"
                        >
                          {row.name}
                        </button>
                      ) : (
                        <div className="font-medium text-slate-900">{row.name}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-600">{row.tambon}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      <span className="text-[#15803D] font-medium">{row.passCount}</span>
                      <span className="text-slate-300 mx-1">/</span>
                      <span className="text-[#B45309]">{row.warnCount}</span>
                      <span className="text-slate-300 mx-1">/</span>
                      <span className="text-[#B91C1C] font-medium">{row.belowCount}</span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {formatThaiNumber(row.avgScore, 1)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      {row.scoreDelta === null ? (
                        <span className="text-slate-400">-</span>
                      ) : (
                        <span
                          className={
                            row.scoreDelta > 0
                              ? 'text-[#15803D]'
                              : row.scoreDelta < 0
                              ? 'text-[#B91C1C]'
                              : 'text-slate-500'
                          }
                        >
                          {row.scoreDelta > 0
                            ? `+${row.scoreDelta.toFixed(1)}`
                            : row.scoreDelta.toFixed(1)}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-600 whitespace-nowrap">
                      <span>{row.weakestLabel}</span>
                      <span className="text-slate-400 mx-1">·</span>
                      <span className="font-mono tabular-nums text-slate-700">
                        {row.weakestValue}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setUnitACode(row.hospcode)}
                          className={`px-2 py-1 text-xs font-medium rounded border transition-colors ${
                            isA
                              ? 'bg-[#0F766E] border-[#0F766E] text-white'
                              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          หน่วย A
                        </button>
                        <button
                          type="button"
                          onClick={() => setUnitBCode(row.hospcode)}
                          className={`px-2 py-1 text-xs font-medium rounded border transition-colors ${
                            isB
                              ? 'bg-[#0369A1] border-[#0369A1] text-white'
                              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          หน่วย B
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 2: Head-to-Head Unit Comparison */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 pb-5">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              เปรียบเทียบเจาะลึกแบบตัวต่อตัว (Head-to-Head)
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              สรุปผลเปรียบเทียบ {headToHeadRows.length} ตัวชี้วัด:{' '}
              <span className="text-[#0F766E] font-medium">
                {unitAMeta?.shortName} นำ {headToHeadTally.leadA} ตัว
              </span>
              <span className="mx-1.5 text-slate-300">·</span>
              <span className="text-[#0369A1] font-medium">
                {unitBMeta?.shortName} นำ {headToHeadTally.leadB} ตัว
              </span>
              {headToHeadTally.ties > 0 && (
                <>
                  <span className="mx-1.5 text-slate-300">·</span>
                  <span className="text-slate-600">เท่ากัน {headToHeadTally.ties} ตัว</span>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={resolvedUnitACode}
              onChange={(e) => setUnitACode(e.target.value)}
              className="text-xs font-medium border border-[#0F766E] rounded-lg px-3 py-2 bg-[#F0FDFA] text-[#0F766E] focus:outline-none"
              aria-label="เลือกหน่วยบริการ A"
            >
              {unitList.map((u) => (
                <option key={u.hospcode} value={u.hospcode}>
                  A: {u.name} ({u.hospcode})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleSwapUnits}
              className="p-2 border border-slate-300 rounded-lg text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"
              title="สลับฝั่งเปรียบเทียบ"
              aria-label="สลับหน่วยบริการ A และ B"
            >
              <ArrowLeftRight className="w-4 h-4" />
            </button>

            <select
              value={resolvedUnitBCode}
              onChange={(e) => setUnitBCode(e.target.value)}
              className="text-xs font-medium border border-[#0369A1] rounded-lg px-3 py-2 bg-[#F0F9FF] text-[#0369A1] focus:outline-none"
              aria-label="เลือกหน่วยบริการ B"
            >
              {unitList.map((u) => (
                <option key={u.hospcode} value={u.hospcode}>
                  B: {u.name} ({u.hospcode})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Grouped Comparison Bar Chart */}
        {comparisonChartData.length > 0 && (
          <div>
            <div className="text-xs text-slate-500 mb-3">
              กราฟแท่งเปรียบเทียบตัวชี้วัดร้อยละ (%) ระหว่าง{' '}
              <span className="font-medium text-[#0F766E]">{unitAMeta?.name}</span> กับ{' '}
              <span className="font-medium text-[#0369A1]">{unitBMeta?.name}</span>
            </div>
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={comparisonChartData}
                  margin={{ top: 12, right: 16, left: 0, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                  <XAxis
                    dataKey="shortLabel"
                    tick={{ fill: '#334155', fontSize: 11 }}
                    axisLine={{ stroke: '#CBD5E1' }}
                    tickLine={false}
                  />
                  <YAxis
                    domain={[0, 100]}
                    tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                    axisLine={false}
                    tickLine={false}
                    unit="%"
                  />
                  <Tooltip
                    cursor={{ fill: '#F1F5F9' }}
                    contentStyle={{
                      borderRadius: '8px',
                      border: '1px solid #E2E8F0',
                      fontSize: '12px',
                      fontFamily: 'IBM Plex Sans Thai',
                    }}
                    formatter={(value: unknown, name: unknown) => [
                      `${Number(value).toFixed(2)}%`,
                      String(name),
                    ]}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar
                    dataKey="unitA"
                    name={unitAMeta?.shortName || 'หน่วย A'}
                    fill="#0F766E"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={28}
                  />
                  <Bar
                    dataKey="unitB"
                    name={unitBMeta?.shortName || 'หน่วย B'}
                    fill="#0369A1"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={28}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {/* Head-to-head KPI Matrix Table */}
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4">ตัวชี้วัด NCDs</th>
                <th className="py-3 px-3 text-right">เกณฑ์เป้า</th>
                <th className="py-3 px-3 text-right text-[#0F766E]">
                  {unitAMeta?.shortName || 'หน่วย A'}
                </th>
                <th className="py-3 px-3 text-right text-[#0369A1]">
                  {unitBMeta?.shortName || 'หน่วย B'}
                </th>
                <th className="py-3 px-3 text-right">ส่วนต่าง (A − B)</th>
                <th className="py-3 px-4 text-right">หน่วยที่ผลงานดีกว่า</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {headToHeadRows.map((row) => (
                <tr key={row.kpi.id} className="h-11 hover:bg-slate-50">
                  <td className="py-2.5 px-4">
                    <div className="font-medium text-slate-900">{row.kpi.titleTh}</div>
                    <div className="text-xs text-slate-500">
                      {KPI_GROUP_META[row.kpi.group].shortLabel}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                    {row.kpi.direction === 'higher_better' ? '≥' : '≤'} {row.kpi.targetPass}{' '}
                    {row.kpi.unit}
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    {row.rateA !== null ? (
                      <div>
                        <div className="font-mono font-semibold text-slate-900 tabular-nums">
                          {formatThaiNumber(row.rateA, 2)} {row.kpi.unit}
                        </div>
                        {row.statusA && (
                          <div className={`text-[11px] font-medium ${STATUS_TEXT_COLOR[row.statusA]}`}>
                            {getStatusLabel(row.statusA)}
                            {row.targetPopA > 0
                              ? ` · ${formatThaiNumber(row.resultCountA)}/${formatThaiNumber(row.targetPopA)}`
                              : ''}
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400">-</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    {row.rateB !== null ? (
                      <div>
                        <div className="font-mono font-semibold text-slate-900 tabular-nums">
                          {formatThaiNumber(row.rateB, 2)} {row.kpi.unit}
                        </div>
                        {row.statusB && (
                          <div className={`text-[11px] font-medium ${STATUS_TEXT_COLOR[row.statusB]}`}>
                            {getStatusLabel(row.statusB)}
                            {row.targetPopB > 0
                              ? ` · ${formatThaiNumber(row.resultCountB)}/${formatThaiNumber(row.targetPopB)}`
                              : ''}
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400">-</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                    {row.diff === null ? (
                      <span className="text-slate-400">-</span>
                    ) : (
                      <span className="text-slate-700">
                        {row.diff > 0 ? `+${row.diff.toFixed(2)}` : row.diff.toFixed(2)}
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-4 text-right text-xs font-medium whitespace-nowrap">
                    {row.leader === 'A' ? (
                      <span className="text-[#0F766E]">{unitAMeta?.shortName}</span>
                    ) : row.leader === 'B' ? (
                      <span className="text-[#0369A1]">{unitBMeta?.shortName}</span>
                    ) : row.leader === 'tie' ? (
                      <span className="text-slate-500">เท่ากัน</span>
                    ) : (
                      <span className="text-slate-400">-</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
