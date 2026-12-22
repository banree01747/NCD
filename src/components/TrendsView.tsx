import React, { useMemo, useState } from 'react';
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
  evaluateKpiStatus,
  formatThaiDate,
  formatThaiNumber,
  getStatusLabel,
  KPI_GROUP_META,
  type KpiStatus,
  type KpiTargetRecord,
  type NcdSnapshotRecord,
} from '../lib/ncd-domain';

interface Props {
  kpis: KpiTargetRecord[];
  snapshots: NcdSnapshotRecord[];
}

const STATUS_COLOR: Record<KpiStatus, string> = {
  pass: 'text-[#15803D]',
  warn: 'text-[#B45309]',
  below: 'text-[#B91C1C]',
};

export const TrendsView: React.FC<Props> = ({ kpis, snapshots }) => {
  const [selectedCode, setSelectedCode] = useState<string>(kpis[0]?.code || 'dm_screen');
  const activeKpi = useMemo(
    () => kpis.find((k) => k.code === selectedCode) || kpis[0] || null,
    [kpis, selectedCode]
  );

  // Ascending chronological order for line chart
  const chronological = useMemo(
    () => [...snapshots].sort((a, b) => a.snapshotDate.localeCompare(b.snapshotDate)),
    [snapshots]
  );

  const trendSeries = useMemo(() => {
    if (!activeKpi) return [];
    return chronological.map((snap) => ({
      date: formatThaiDate(snap.snapshotDate),
      period: snap.periodLabel,
      rate: snap.districtMetrics[activeKpi.code]?.rate ?? null,
      target: activeKpi.targetPass,
      warn: activeKpi.targetWarn,
    }));
  }, [chronological, activeKpi]);

  const latestSnapshot = snapshots[0] || null;
  const prevSnapshot = snapshots[1] || null;

  const unitRankings = useMemo(() => {
    if (!latestSnapshot || !activeKpi) return [];
    return latestSnapshot.unitSummaries
      .map((u) => {
        const cur = u.metrics[activeKpi.code];
        const prev = prevSnapshot?.unitSummaries.find((p) => p.hospcode === u.hospcode)?.metrics[
          activeKpi.code
        ];
        const rate = cur?.rate ?? 0;
        const delta = cur && prev ? Number((cur.rate - prev.rate).toFixed(2)) : null;
        const gap = Number((rate - activeKpi.targetPass).toFixed(2));
        const status = evaluateKpiStatus(
          rate,
          activeKpi.targetPass,
          activeKpi.targetWarn,
          activeKpi.direction
        );
        return {
          hospcode: u.hospcode,
          name: u.name,
          tambon: u.tambon,
          targetPop: cur?.targetPop ?? 0,
          resultCount: cur?.resultCount ?? 0,
          rate,
          delta,
          gap,
          status,
        };
      })
      .sort((a, b) =>
        activeKpi.direction === 'higher_better' ? b.rate - a.rate : a.rate - b.rate
      );
  }, [latestSnapshot, prevSnapshot, activeKpi]);

  if (snapshots.length === 0 || !activeKpi) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-600">
        ยังไม่มีข้อมูล snapshot สำหรับแสดงแนวโน้มย้อนหลัง กรุณาซิงค์ข้อมูลจาก HDC หรือนำเข้าไฟล์ CSV/JSON
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            แนวโน้มย้อนหลังและการจัดอันดับรายหน่วยบริการ
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            เปรียบเทียบข้อมูลสะสม {snapshots.length} รอบ · กลุ่ม {KPI_GROUP_META[activeKpi.group].label}
          </p>
        </div>
        <select
          value={activeKpi.code}
          onChange={(e) => setSelectedCode(e.target.value)}
          className="text-sm border border-slate-300 rounded-lg px-3.5 py-2 bg-white text-slate-800 focus:outline-none focus:border-[#0F766E] max-w-md"
          aria-label="เลือกตัวชี้วัด"
        >
          {kpis.map((k) => (
            <option key={k.code} value={k.code}>
              {k.shortLabel} — {k.titleTh}
            </option>
          ))}
        </select>
      </div>

      {/* Longitudinal trend line chart */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="mb-4">
          <h3 className="text-base font-semibold text-slate-900">{activeKpi.titleTh}</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {activeKpi.descriptionTh || 'แนวโน้มระดับอำเภอดอนพุดเปรียบเทียบกับเกณฑ์ผ่านเป้าหมาย'} ·
            เกณฑ์ผ่าน {activeKpi.direction === 'higher_better' ? '≥' : '≤'}{' '}
            <span className="font-mono tabular-nums">{activeKpi.targetPass}</span> {activeKpi.unit}
          </p>
        </div>
        <div className="h-80 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={trendSeries} margin={{ top: 16, right: 24, left: 6, bottom: 10 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
              <XAxis
                dataKey="date"
                tick={{ fill: '#334155', fontSize: 12 }}
                axisLine={{ stroke: '#CBD5E1' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: '#64748B', fontSize: 12, fontFamily: 'IBM Plex Mono' }}
                axisLine={false}
                tickLine={false}
                domain={['auto', 'auto']}
              />
              <Tooltip
                contentStyle={{
                  borderRadius: '8px',
                  border: '1px solid #E2E8F0',
                  fontSize: '12px',
                  fontFamily: 'IBM Plex Sans Thai',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <ReferenceLine
                y={activeKpi.targetPass}
                stroke="#15803D"
                strokeDasharray="4 4"
                label={{
                  value: `เกณฑ์ผ่าน (${activeKpi.targetPass})`,
                  position: 'insideTopRight',
                  fill: '#15803D',
                  fontSize: 11,
                }}
              />
              <ReferenceLine
                y={activeKpi.targetWarn}
                stroke="#B45309"
                strokeDasharray="2 4"
                label={{
                  value: `เฝ้าระวัง (${activeKpi.targetWarn})`,
                  position: 'insideBottomRight',
                  fill: '#B45309',
                  fontSize: 11,
                }}
              />
              <Line
                type="monotone"
                dataKey="rate"
                name={`ผลงาน (${activeKpi.unit})`}
                stroke="#0F766E"
                strokeWidth={2.5}
                dot={{ r: 4, fill: '#0F766E' }}
                activeDot={{ r: 6 }}
                connectNulls
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Unit ranking table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex items-center justify-between gap-4">
          <h3 className="text-base font-semibold text-slate-900">
            ตารางจัดอันดับรายหน่วยบริการ (คปสอ. ดอนพุด)
          </h3>
          <span className="text-xs text-slate-500">
            ข้อมูลรอบล่าสุด {latestSnapshot ? formatThaiDate(latestSnapshot.snapshotDate) : '-'}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4 text-center w-14">อันดับ</th>
                <th className="py-3 px-3">รหัส</th>
                <th className="py-3 px-3">หน่วยบริการ</th>
                <th className="py-3 px-3">ตำบล</th>
                <th className="py-3 px-3 text-right">เป้าหมาย</th>
                <th className="py-3 px-3 text-right">ผลงาน</th>
                <th className="py-3 px-3 text-right">ร้อยละ/ค่า</th>
                <th className="py-3 px-3 text-right">ส่วนต่างเป้า</th>
                <th className="py-3 px-3 text-right">WoW</th>
                <th className="py-3 px-4 text-right">สถานะ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {unitRankings.map((row, idx) => {
                const isGoodDelta =
                  row.delta !== null
                    ? activeKpi.direction === 'higher_better'
                      ? row.delta > 0
                      : row.delta < 0
                    : null;
                return (
                  <tr key={row.hospcode} className="h-11 hover:bg-slate-50 transition-colors">
                    <td className="py-2.5 px-4 text-center font-mono text-xs text-slate-500 tabular-nums">
                      {idx + 1}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-xs text-slate-500">{row.hospcode}</td>
                    <td className="py-2.5 px-3 font-medium text-slate-900">{row.name}</td>
                    <td className="py-2.5 px-3 text-xs text-slate-600">{row.tambon}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                      {row.targetPop > 0 ? formatThaiNumber(row.targetPop) : '-'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                      {row.targetPop > 0 ? formatThaiNumber(row.resultCount) : '-'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-medium text-slate-900 tabular-nums">
                      {formatThaiNumber(row.rate, 2)} {activeKpi.unit}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                      {row.gap > 0 ? `+${row.gap.toFixed(2)}` : row.gap.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums">
                      {row.delta === null ? (
                        <span className="text-slate-400">-</span>
                      ) : (
                        <span
                          className={
                            isGoodDelta
                              ? 'text-[#15803D]'
                              : row.delta === 0
                              ? 'text-slate-500'
                              : 'text-[#B91C1C]'
                          }
                        >
                          {row.delta > 0 ? `+${row.delta.toFixed(2)}` : row.delta.toFixed(2)}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <span className={`text-xs font-medium ${STATUS_COLOR[row.status]}`}>
                        {getStatusLabel(row.status)}
                      </span>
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
