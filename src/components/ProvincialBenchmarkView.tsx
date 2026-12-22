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
import { Award, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import {
  evaluateKpiStatus,
  formatThaiDate,
  formatThaiNumber,
  getStatusLabel,
  isServicePlanGroup,
  SARABURI_AMPHURS,
  type AmphurBenchmarkSummary,
  type KpiStatus,
  type KpiTargetRecord,
  type MetricValue,
  type NcdSnapshotRecord,
} from '../lib/ncd-domain';

interface Props {
  kpis: KpiTargetRecord[];
  latestSnapshot: NcdSnapshotRecord | null;
  canEdit?: boolean;
  onNavigateSync?: () => void;
}

const STATUS_STYLE: Record<KpiStatus, string> = {
  pass: 'text-[#15803D] bg-[#F0FDF4] border-[#BBF7D0]',
  warn: 'text-[#B45309] bg-[#FFFBEB] border-[#FDE68A]',
  below: 'text-[#B91C1C] bg-[#FEF2F2] border-[#FECACA]',
};

const CORE_LEADERBOARD_CODES = [
  'dm_screen',
  'ht_screen',
  'dm_hba1c_ctrl',
  'ht_bp_ctrl',
  'cvd_risk_screen',
  'ckd_screen',
];

function computeKpiAchievementScore(rate: number, kpi: KpiTargetRecord): number {
  if (kpi.targetPass <= 0) return 100;
  if (kpi.direction === 'higher_better') {
    return Math.min(120, Math.max(0, (rate / kpi.targetPass) * 100));
  }
  if (rate <= 0) return 120;
  return Math.min(120, Math.max(0, (kpi.targetPass / rate) * 100));
}

export const ProvincialBenchmarkView: React.FC<Props> = ({
  kpis,
  latestSnapshot,
  canEdit = false,
  onNavigateSync,
}) => {
  const [selectedKpiCode, setSelectedKpiCode] = useState<string>('dm_screen');
  const [groupFilter, setGroupFilter] = useState<'all' | 'core' | 'sp'>('all');

  const coreKpis = useMemo(() => kpis.filter((k) => !isServicePlanGroup(k.group)), [kpis]);

  // Normalize all 13 Saraburi amphurs with Don Phut (1907) falling back to districtMetrics
  const amphurs: AmphurBenchmarkSummary[] = useMemo(() => {
    const rawMap = new Map<string, AmphurBenchmarkSummary>(
      (latestSnapshot?.amphurSummaries || []).map((a) => [a.amphurCode, a])
    );
    const list: AmphurBenchmarkSummary[] = SARABURI_AMPHURS.map((meta) => {
      const existing = rawMap.get(meta.amphurCode);
      const metrics: Record<string, MetricValue> =
        meta.amphurCode === '1907'
          ? { ...(latestSnapshot?.districtMetrics || {}), ...(existing?.metrics || {}) }
          : { ...(existing?.metrics || {}) };
      return {
        amphurCode: meta.amphurCode,
        amphurName: existing?.amphurName || meta.amphurName,
        metrics,
      };
    });
    for (const extra of rawMap.values()) {
      if (!SARABURI_AMPHURS.some((a) => a.amphurCode === extra.amphurCode)) {
        list.push(extra);
      }
    }
    return list;
  }, [latestSnapshot]);

  const provinceMetrics = latestSnapshot?.provinceMetrics || {};

  const hasProvinceData = useMemo(() => {
    if (Object.keys(provinceMetrics).length > 0) return true;
    return amphurs.some(
      (a) => a.amphurCode !== '1907' && Object.keys(a.metrics || {}).length > 0
    );
  }, [provinceMetrics, amphurs]);

  const kpisWithProvData = useMemo(
    () =>
      kpis.filter(
        (k) =>
          Boolean(provinceMetrics[k.code]) ||
          amphurs.some((a) => Boolean(a.metrics[k.code]))
      ),
    [kpis, provinceMetrics, amphurs]
  );

  const activeKpi = useMemo(
    () =>
      kpisWithProvData.find((k) => k.code === selectedKpiCode) ||
      kpisWithProvData[0] ||
      kpis[0] ||
      null,
    [kpisWithProvData, kpis, selectedKpiCode]
  );

  // Overall 13-amphur composite ranking across Core KPIs
  const overallLeaderboard = useMemo(() => {
    const rows = amphurs
      .map((a) => {
        let sum = 0;
        let measured = 0;
        let passCount = 0;
        for (const k of coreKpis) {
          const m = a.metrics[k.code];
          if (!m) continue;
          sum += computeKpiAchievementScore(m.rate, k);
          measured += 1;
          if (evaluateKpiStatus(m.rate, k.targetPass, k.targetWarn, k.direction) === 'pass') {
            passCount += 1;
          }
        }
        return {
          amphurCode: a.amphurCode,
          amphurName: a.amphurName,
          metrics: a.metrics,
          measured,
          passCount,
          avgScore: measured > 0 ? sum / measured : 0,
        };
      })
      .filter((r) => r.measured > 0)
      .sort((a, b) => b.avgScore - a.avgScore);

    return rows.map((r, idx) => ({ ...r, rank: idx + 1 }));
  }, [amphurs, coreKpis]);

  const donPhutOverall = useMemo(
    () => overallLeaderboard.find((r) => r.amphurCode === '1907') || null,
    [overallLeaderboard]
  );

  const provinceOverallScore = useMemo(() => {
    let sum = 0;
    let cnt = 0;
    for (const k of coreKpis) {
      const m = provinceMetrics[k.code];
      if (!m) continue;
      sum += computeKpiAchievementScore(m.rate, k);
      cnt += 1;
    }
    return cnt > 0 ? sum / cnt : null;
  }, [coreKpis, provinceMetrics]);

  // Chart data for the selected KPI across all 13 Saraburi amphurs
  const chartData = useMemo(() => {
    if (!activeKpi) return [];
    const rows = amphurs
      .map((a) => {
        const m = a.metrics[activeKpi.code];
        return {
          amphurCode: a.amphurCode,
          amphurName: a.amphurName,
          shortLabel: a.amphurName.replace(/^อ\./, ''),
          rate: m ? Number(m.rate.toFixed(2)) : null,
          targetPop: m?.targetPop ?? 0,
          resultCount: m?.resultCount ?? 0,
          isDonPhut: a.amphurCode === '1907',
          status: m
            ? evaluateKpiStatus(m.rate, activeKpi.targetPass, activeKpi.targetWarn, activeKpi.direction)
            : null,
        };
      })
      .filter((r) => r.rate !== null);

    rows.sort((a, b) => {
      const ra = a.rate ?? 0;
      const rb = b.rate ?? 0;
      return activeKpi.direction === 'higher_better' ? rb - ra : ra - rb;
    });

    return rows.map((r, idx) => ({ ...r, rank: idx + 1, rateNum: r.rate ?? 0 }));
  }, [amphurs, activeKpi]);

  // Full KPI comparison rows (Don Phut vs Saraburi Province + rank among 13 amphurs)
  const kpiComparisonRows = useMemo(() => {
    const filtered = kpis.filter((k) => {
      if (groupFilter === 'core') return !isServicePlanGroup(k.group);
      if (groupFilter === 'sp') return isServicePlanGroup(k.group);
      return true;
    });

    return filtered.map((kpi) => {
      const dpMetric =
        amphurs.find((a) => a.amphurCode === '1907')?.metrics[kpi.code] ||
        latestSnapshot?.districtMetrics[kpi.code];
      const provMetric = provinceMetrics[kpi.code];

      const rankedAmphurs = amphurs
        .map((a) => ({ code: a.amphurCode, metric: a.metrics[kpi.code] }))
        .filter((x): x is { code: string; metric: MetricValue } => Boolean(x.metric))
        .sort((a, b) =>
          kpi.direction === 'higher_better'
            ? b.metric.rate - a.metric.rate
            : a.metric.rate - b.metric.rate
        );

      const rankIndex = rankedAmphurs.findIndex((x) => x.code === '1907');
      const rank = rankIndex >= 0 ? rankIndex + 1 : null;
      const totalRanked = rankedAmphurs.length;

      const diffVsProv =
        dpMetric && provMetric ? Number((dpMetric.rate - provMetric.rate).toFixed(2)) : null;
      const isBetterThanProv =
        diffVsProv === null
          ? null
          : kpi.direction === 'higher_better'
            ? diffVsProv >= 0
            : diffVsProv <= 0;

      const dpStatus = dpMetric
        ? evaluateKpiStatus(dpMetric.rate, kpi.targetPass, kpi.targetWarn, kpi.direction)
        : null;

      return {
        kpi,
        dpMetric,
        provMetric,
        diffVsProv,
        isBetterThanProv,
        rank,
        totalRanked,
        dpStatus,
      };
    });
  }, [kpis, groupFilter, amphurs, latestSnapshot, provinceMetrics]);

  const provComparisonStats = useMemo(() => {
    const compared = kpiComparisonRows.filter((r) => r.isBetterThanProv !== null);
    const better = compared.filter((r) => r.isBetterThanProv).length;
    return { better, total: compared.length };
  }, [kpiComparisonRows]);

  const leaderboardColumns = useMemo(
    () =>
      CORE_LEADERBOARD_CODES.map((c) => kpis.find((k) => k.code === c)).filter(
        (k): k is KpiTargetRecord => Boolean(k)
      ),
    [kpis]
  );

  if (!latestSnapshot || !hasProvinceData) {
    return (
      <div className="space-y-6">
        <div className="border-b border-slate-200 pb-4">
          <h1 className="text-xl font-bold text-slate-900">
            เทียบผลงาน คปสอ. ดอนพุด กับจังหวัดสระบุรี (ครบทั้ง 13 อำเภอ)
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            ดึงค่าเฉลี่ยถ่วงน้ำหนักระดับจังหวัดสระบุรี (รหัส 19) และอันดับทั้ง 13 อำเภอจากข้อมูลจริง HDC Open Data
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-3">
          <Award className="w-9 h-9 text-[#0F766E] mx-auto" />
          <h2 className="text-base font-semibold text-slate-900">
            ยังไม่มีข้อมูลเปรียบเทียบครบทั้ง 13 อำเภอในรอบข้อมูลที่เลือก
          </h2>
          <p className="text-xs text-slate-600 max-w-xl mx-auto leading-relaxed">
            ระบบใหม่รองรับการดึงค่าเฉลี่ยจังหวัดสระบุรีและข้อมูลรายอำเภอครบทั้ง 13 แห่งในการซิงค์ HDC ครั้งเดียว
            กรุณากด “ซิงค์ข้อมูลทันที” (หรือซิงค์ Service Plan) เพื่อสร้างชุดข้อมูลระดับจังหวัดล่าสุด
          </p>
          {canEdit && onNavigateSync && (
            <div className="pt-2">
              <button
                type="button"
                onClick={onNavigateSync}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58]"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                ไปหน้าซิงค์ HDC เพื่อดึงข้อมูลทั้ง 13 อำเภอ
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const activeProvMetric = activeKpi ? provinceMetrics[activeKpi.code] : undefined;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            เทียบผลงาน คปสอ. ดอนพุด กับจังหวัดสระบุรี (ครบทั้ง 13 อำเภอ)
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            ข้อมูล HDC Open Data จ.สระบุรี (รหัส 19) · ปีงบฯ {latestSnapshot.fiscalYear} · ณ{' '}
            {formatThaiDate(latestSnapshot.snapshotDate)}
          </p>
        </div>
        {canEdit && onNavigateSync && (
          <button
            type="button"
            onClick={onNavigateSync}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 bg-white text-slate-800 text-xs font-medium rounded-lg hover:bg-slate-50 whitespace-nowrap self-start md:self-auto"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#0F766E]" />
            อัปเดตข้อมูล HDC จังหวัด
          </button>
        )}
      </div>

      {/* 4 Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <div className="text-xs font-medium text-slate-500">อันดับ คปสอ. ดอนพุด ใน จ.สระบุรี</div>
          <div className="text-3xl font-bold font-mono tabular-nums text-[#0F766E]">
            {donPhutOverall ? `#${donPhutOverall.rank}` : '-'}
            <span className="text-base font-normal text-slate-400">
              {' '}
              / {overallLeaderboard.length || 13} อำเภอ
            </span>
          </div>
          <div className="text-xs text-slate-500">คำนวณจากดัชนีเฉลี่ยตัวชี้วัดหลัก</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <div className="text-xs font-medium text-slate-500">ดัชนีรวมดอนพุด vs จังหวัดสระบุรี</div>
          <div className="flex items-baseline gap-2">
            <span className="text-3xl font-bold font-mono tabular-nums text-slate-900">
              {donPhutOverall ? `${donPhutOverall.avgScore.toFixed(1)}%` : '-'}
            </span>
            {provinceOverallScore !== null && (
              <span className="text-xs font-mono text-slate-500">
                (จังหวัด {provinceOverallScore.toFixed(1)}%)
              </span>
            )}
          </div>
          <div className="text-xs text-slate-500">ดัชนีเทียบเกณฑ์เป้ามาตรฐาน 100%</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <div className="text-xs font-medium text-slate-500">ตัวชี้วัดที่ดีกว่าค่าเฉลี่ยจังหวัด</div>
          <div className="text-3xl font-bold font-mono tabular-nums text-[#15803D]">
            {provComparisonStats.better}
            <span className="text-base font-normal text-slate-400">
              {' '}
              / {provComparisonStats.total} ตัว
            </span>
          </div>
          <div className="text-xs text-slate-500">เทียบผลงานดอนพุดกับภาพรวมทั้งจังหวัด</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <div className="text-xs font-medium text-slate-500">ความครอบคลุมข้อมูลรายอำเภอ</div>
          <div className="text-3xl font-bold font-mono tabular-nums text-slate-900">
            {overallLeaderboard.length}
            <span className="text-base font-normal text-slate-400"> / 13</span>
          </div>
          <div className="text-xs text-slate-500">อำเภอที่มีข้อมูลจาก HDC Open Data</div>
        </div>
      </div>

      {/* 13-Amphur BarChart for Selected KPI */}
      {activeKpi && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                อันดับทั้ง 13 อำเภอในจังหวัดสระบุรี: {activeKpi.titleTh}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                สีเขียวเข้ม = อ.ดอนพุด (1907) · เส้นประสีส้ม = ค่าเฉลี่ยจังหวัดสระบุรี
                {activeProvMetric ? ` (${activeProvMetric.rate.toFixed(2)}${activeKpi.unit})` : ''} ·
                เกณฑ์เป้า {activeKpi.direction === 'higher_better' ? '≥' : '≤'}{' '}
                {activeKpi.targetPass}
                {activeKpi.unit}
              </p>
            </div>
            <select
              value={activeKpi.code}
              onChange={(e) => setSelectedKpiCode(e.target.value)}
              aria-label="เลือกตัวชี้วัดเปรียบเทียบ 13 อำเภอ"
              className="text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-800 focus:outline-none focus:border-[#0F766E] max-w-xs"
            >
              {(kpisWithProvData.length > 0 ? kpisWithProvData : kpis).map((k) => (
                <option key={k.code} value={k.code}>
                  {k.shortLabel} — {k.titleTh.slice(0, 42)}
                </option>
              ))}
            </select>
          </div>

          {chartData.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              ยังไม่มีข้อมูลรายอำเภอของตัวชี้วัดนี้บน HDC Open Data
            </div>
          ) : (
            <div className="h-80 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 18, right: 20, left: 0, bottom: 28 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="shortLabel"
                    tick={{ fontSize: 11, fill: '#475569' }}
                    angle={-25}
                    textAnchor="end"
                    height={54}
                    interval={0}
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
                            อันดับ #{item.rank} · {item.amphurName} ({item.amphurCode})
                          </div>
                          <div className="font-mono text-slate-800">
                            ผลงาน: <strong>{item.rateNum.toFixed(2)} {activeKpi.unit}</strong>
                          </div>
                          {item.targetPop > 0 && (
                            <div className="font-mono text-slate-600">
                              {formatThaiNumber(item.resultCount)} / {formatThaiNumber(item.targetPop)} ราย
                            </div>
                          )}
                          {activeProvMetric && (
                            <div className="text-slate-600 font-mono">
                              เทียบเฉลี่ยจังหวัด:{' '}
                              {(item.rateNum - activeProvMetric.rate >= 0 ? '+' : '') +
                                (item.rateNum - activeProvMetric.rate).toFixed(2)}{' '}
                              {activeKpi.unit}
                            </div>
                          )}
                          {item.status && (
                            <div className="font-medium text-slate-700">
                              สถานะ: {getStatusLabel(item.status)}
                            </div>
                          )}
                        </div>
                      );
                    }}
                  />
                  {activeProvMetric && (
                    <ReferenceLine
                      y={activeProvMetric.rate}
                      stroke="#D97706"
                      strokeDasharray="4 4"
                      strokeWidth={2}
                      label={{
                        value: `เฉลี่ยสระบุรี ${activeProvMetric.rate.toFixed(1)}`,
                        position: 'insideTopRight',
                        fill: '#B45309',
                        fontSize: 11,
                      }}
                    />
                  )}
                  <ReferenceLine
                    y={activeKpi.targetPass}
                    stroke="#15803D"
                    strokeDasharray="2 3"
                    label={{
                      value: `เป้า ${activeKpi.targetPass}`,
                      position: 'insideTopLeft',
                      fill: '#15803D',
                      fontSize: 11,
                    }}
                  />
                  <Bar dataKey="rateNum" radius={[4, 4, 0, 0]} maxBarSize={40}>
                    {chartData.map((entry) => (
                      <Cell
                        key={entry.amphurCode}
                        fill={
                          entry.isDonPhut
                            ? '#0F766E'
                            : entry.status === 'pass'
                              ? '#64748B'
                              : '#CBD5E1'
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}

      {/* Full KPI Comparison Table: Don Phut vs Saraburi Province */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              ตารางเปรียบเทียบรายตัวชี้วัด: อ.ดอนพุด vs ค่าเฉลี่ย จ.สระบุรี
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              กดเลือกแถวตัวชี้วัดเพื่อดูกราฟอันดับทั้ง 13 อำเภอด้านบน
            </p>
          </div>
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto">
            {(
              [
                { id: 'all', label: 'ทั้งหมด' },
                { id: 'core', label: 'ตัวชี้วัดหลัก (10)' },
                { id: 'sp', label: 'Service Plan (8)' },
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
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                <th className="py-3 px-4">ตัวชี้วัด</th>
                <th className="py-3 px-3 text-right">เกณฑ์เป้า</th>
                <th className="py-3 px-3 text-right">ดอนพุด (1907)</th>
                <th className="py-3 px-3 text-right">เฉลี่ย จ.สระบุรี</th>
                <th className="py-3 px-3 text-right">เทียบจังหวัด</th>
                <th className="py-3 px-3 text-center">อันดับจังหวัด</th>
                <th className="py-3 px-4 text-center">สถานะดอนพุด</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {kpiComparisonRows.map((row) => {
                const isSelected = activeKpi?.code === row.kpi.code;
                return (
                  <tr
                    key={row.kpi.code}
                    onClick={() => setSelectedKpiCode(row.kpi.code)}
                    className={`cursor-pointer hover:bg-slate-50 ${
                      isSelected ? 'bg-[#F0FDFA]/50' : ''
                    }`}
                  >
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{row.kpi.titleTh}</div>
                      <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                        {row.kpi.hdcTable}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-600 whitespace-nowrap">
                      {row.kpi.direction === 'higher_better' ? '≥' : '≤'} {row.kpi.targetPass}
                      {row.kpi.unit}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {row.dpMetric ? `${row.dpMetric.rate.toFixed(2)}${row.kpi.unit}` : '-'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-700 whitespace-nowrap">
                      {row.provMetric ? `${row.provMetric.rate.toFixed(2)}${row.kpi.unit}` : 'รอข้อมูล'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono whitespace-nowrap">
                      {row.diffVsProv !== null ? (
                        <span
                          className={`inline-flex items-center gap-0.5 font-medium ${
                            row.isBetterThanProv ? 'text-[#15803D]' : 'text-[#B91C1C]'
                          }`}
                        >
                          {row.isBetterThanProv ? (
                            <TrendingUp className="w-3 h-3" />
                          ) : (
                            <TrendingDown className="w-3 h-3" />
                          )}
                          {row.diffVsProv > 0 ? '+' : ''}
                          {row.diffVsProv.toFixed(2)}
                        </span>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-center font-mono whitespace-nowrap">
                      {row.rank ? (
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-semibold">
                          #{row.rank}/{row.totalRanked}
                        </span>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-center whitespace-nowrap">
                      {row.dpStatus ? (
                        <span
                          className={`inline-block px-2 py-0.5 text-[11px] font-medium rounded border ${STATUS_STYLE[row.dpStatus]}`}
                        >
                          {getStatusLabel(row.dpStatus)}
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
      </div>

      {/* 13-Amphur Overall Leaderboard */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">
            ตารางอันดับภาพรวม 13 อำเภอในจังหวัดสระบุรี (ตัวชี้วัดหลัก NCDs)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            เรียงลำดับตามคะแนนดัชนีเฉลี่ยเทียบเกณฑ์เป้าหมายระดับประเทศ
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                <th className="py-3 px-4">อันดับ</th>
                <th className="py-3 px-3">อำเภอ</th>
                <th className="py-3 px-3 text-right">ดัชนีรวม</th>
                {leaderboardColumns.map((k) => (
                  <th key={k.code} className="py-3 px-3 text-right whitespace-nowrap">
                    {k.shortLabel}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {overallLeaderboard.map((row) => {
                const isDonPhut = row.amphurCode === '1907';
                return (
                  <tr
                    key={row.amphurCode}
                    className={isDonPhut ? 'bg-[#F0FDFA] font-medium' : 'hover:bg-slate-50'}
                  >
                    <td className="py-2.5 px-4 font-mono font-bold text-slate-800">
                      #{row.rank}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap text-slate-900">
                      {row.amphurName}
                      <span className="ml-1.5 font-mono text-[11px] text-slate-400">
                        {row.amphurCode}
                      </span>
                      {isDonPhut && (
                        <span className="ml-2 px-1.5 py-0.5 rounded bg-[#0F766E] text-white text-[10px] font-semibold">
                          พื้นที่ของเรา
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-[#0F766E]">
                      {row.avgScore.toFixed(1)}%
                    </td>
                    {leaderboardColumns.map((k) => {
                      const m = row.metrics[k.code];
                      const st = m
                        ? evaluateKpiStatus(m.rate, k.targetPass, k.targetWarn, k.direction)
                        : null;
                      return (
                        <td
                          key={k.code}
                          className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                            st === 'pass'
                              ? 'text-[#15803D]'
                              : st === 'warn'
                                ? 'text-[#B45309]'
                                : st === 'below'
                                  ? 'text-[#B91C1C]'
                                  : 'text-slate-400'
                          }`}
                        >
                          {m ? `${m.rate.toFixed(1)}` : '-'}
                        </td>
                      );
                    })}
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
