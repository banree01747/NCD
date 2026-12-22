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
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  X,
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
  isServicePlanGroup,
  SERVICE_PLAN_BRANCHES,
  type ActionPlanRecord,
  type KpiStatus,
  type KpiTargetRecord,
  type MeetingMinuteRecord,
  type NcdSnapshotRecord,
} from '../lib/ncd-domain';

interface Props {
  open: boolean;
  onClose: () => void;
  kpis: KpiTargetRecord[];
  latestSnapshot: NcdSnapshotRecord | null;
  prevSnapshot: NcdSnapshotRecord | null;
  actionPlans: ActionPlanRecord[];
  meetingMinutes: MeetingMinuteRecord[];
  selectedFiscalYear: string;
}

const BAR_COLORS: Record<KpiStatus, string> = {
  pass: '#0F766E',
  warn: '#D97706',
  below: '#DC2626',
};

const SLIDE_TITLES = [
  'ภาพรวมสถานการณ์ NCDs อำเภอดอนพุด',
  'เปรียบเทียบผลงาน 7 หน่วยบริการ',
  'สรุป Service Plan 4 สาขา',
  'แผนแก้ไขตกเกณฑ์ & ตรวจคุณภาพข้อมูล',
  'มติที่ประชุม & ข้อสั่งการล่าสุด',
];

export const PresentationModeOverlay: React.FC<Props> = ({
  open,
  onClose,
  kpis,
  latestSnapshot,
  prevSnapshot,
  actionPlans,
  meetingMinutes,
  selectedFiscalYear,
}) => {
  const [slideIdx, setSlideIdx] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const coreKpis = useMemo(() => kpis.filter((k) => !isServicePlanGroup(k.group)), [kpis]);
  const spKpis = useMemo(() => kpis.filter((k) => isServicePlanGroup(k.group)), [kpis]);

  const dataIssues = useMemo(
    () => analyzeDataQuality(kpis, latestSnapshot, prevSnapshot),
    [kpis, latestSnapshot, prevSnapshot]
  );

  const overviewStats = useMemo(() => {
    let pass = 0;
    let warn = 0;
    let below = 0;
    const chartData: Array<{
      name: string;
      rate: number;
      target: number;
      status: KpiStatus;
    }> = [];

    for (const k of coreKpis) {
      const m = latestSnapshot?.districtMetrics[k.code];
      if (!m) continue;
      const st = evaluateKpiStatus(m.rate, k.targetPass, k.targetWarn, k.direction);
      if (st === 'pass') pass += 1;
      else if (st === 'warn') warn += 1;
      else below += 1;
      chartData.push({
        name: k.shortLabel,
        rate: Number(m.rate.toFixed(1)),
        target: k.targetPass,
        status: st,
      });
    }
    return { pass, warn, below, chartData };
  }, [coreKpis, latestSnapshot]);

  const unitRows = useMemo(() => {
    if (!latestSnapshot) return [];
    return latestSnapshot.unitSummaries
      .map((u) => {
        const meta = DON_PHUT_UNITS.find((d) => d.hospcode === u.hospcode);
        let pass = 0;
        let below = 0;
        let totalScore = 0;
        let count = 0;
        for (const k of coreKpis) {
          const m = u.metrics[k.code];
          if (!m) continue;
          const st = evaluateKpiStatus(m.rate, k.targetPass, k.targetWarn, k.direction);
          if (st === 'pass') pass += 1;
          if (st === 'below') below += 1;
          const score =
            k.targetPass <= 0
              ? 100
              : k.direction === 'higher_better'
                ? Math.min(120, (m.rate / k.targetPass) * 100)
                : m.rate <= 0
                  ? 120
                  : Math.min(120, (k.targetPass / m.rate) * 100);
          totalScore += score;
          count += 1;
        }
        return {
          hospcode: u.hospcode,
          name: meta?.shortName || u.name,
          tambon: u.tambon,
          pass,
          below,
          avgScore: count > 0 ? totalScore / count : 0,
        };
      })
      .sort((a, b) => b.avgScore - a.avgScore);
  }, [latestSnapshot, coreKpis]);

  const activePlans = useMemo(
    () => actionPlans.filter((p) => p.status === 'open' || p.status === 'in_progress'),
    [actionPlans]
  );

  const latestMinute = meetingMinutes[0] || null;

  useEffect(() => {
    if (!open) return;
    setSlideIdx(0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') setSlideIdx((s) => Math.min(SLIDE_TITLES.length - 1, s + 1));
      if (e.key === 'ArrowLeft') setSlideIdx((s) => Math.max(0, s - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial inside restricted iframes
    }
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="โหมดนำเสนอประชุม คปสอ. ดอนพุด"
      className="no-print fixed inset-0 z-[100] bg-[#F6F8FA] flex flex-col"
    >
      {/* Presentation Top Bar */}
      <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4 shrink-0">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[#0F766E]">
            โหมดนำเสนอประชุม คปสอ. ดอนพุด · จ.สระบุรี
            {selectedFiscalYear !== 'all' ? ` · ปีงบประมาณ ${selectedFiscalYear}` : ''}
          </div>
          <div className="text-base sm:text-lg font-bold text-slate-900 truncate">
            {slideIdx + 1}. {SLIDE_TITLES[slideIdx]}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 bg-white text-slate-700 text-xs font-medium rounded-lg hover:bg-slate-50"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            <span className="hidden sm:inline">{isFullscreen ? 'ย่อหน้าจอ' : 'เต็มจอ'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-slate-900 text-white text-xs font-medium rounded-lg hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
            ออกจากโหมดนำเสนอ
          </button>
        </div>
      </header>

      {/* Slide Content */}
      <main className="flex-1 overflow-y-auto p-6 lg:p-10 max-w-7xl w-full mx-auto">
        {slideIdx === 0 && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="text-sm text-slate-600">
                รอบข้อมูล: <strong className="text-slate-900">{latestSnapshot?.periodLabel || 'ยังไม่มีข้อมูล'}</strong>
                {latestSnapshot ? ` · ณ ${formatThaiDate(latestSnapshot.snapshotDate)}` : ''}
              </div>
              <div className="text-sm text-slate-500">
                ใช้ปุ่มลูกศร ← / → เพื่อเปลี่ยนสไลด์
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <div className="text-sm text-slate-500">ตัวชี้วัดผ่านเกณฑ์</div>
                <div className="text-5xl font-bold font-mono tabular-nums text-[#15803D] mt-2">
                  {overviewStats.pass}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <div className="text-sm text-slate-500">ตัวชี้วัดเฝ้าระวัง</div>
                <div className="text-5xl font-bold font-mono tabular-nums text-[#B45309] mt-2">
                  {overviewStats.warn}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <div className="text-sm text-slate-500">ตัวชี้วัดต่ำกว่าเกณฑ์</div>
                <div className="text-5xl font-bold font-mono tabular-nums text-[#B91C1C] mt-2">
                  {overviewStats.below}
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <h3 className="text-base font-bold text-slate-900 mb-4">
                อัตราความครอบคลุมตัวชี้วัดหลักเทียบเกณฑ์เป้าหมาย (%)
              </h3>
              <div className="h-[340px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={overviewStats.chartData} margin={{ top: 10, right: 20, left: 0, bottom: 50 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis
                      dataKey="name"
                      angle={-25}
                      textAnchor="end"
                      interval={0}
                      tick={{ fontSize: 12, fill: '#334155' }}
                    />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: '#475569' }} />
                    <Tooltip />
                    <ReferenceLine y={90} stroke="#0F766E" strokeDasharray="4 4" />
                    <Bar dataKey="rate" radius={[4, 4, 0, 0]}>
                      {overviewStats.chartData.map((d, i) => (
                        <Cell key={i} fill={BAR_COLORS[d.status]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        )}

        {slideIdx === 1 && (
          <div className="space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-left text-base">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-6 py-4 w-20">อันดับ</th>
                    <th className="px-6 py-4">หน่วยบริการ</th>
                    <th className="px-6 py-4">ตำบล</th>
                    <th className="px-6 py-4 text-right">ผ่านเกณฑ์</th>
                    <th className="px-6 py-4 text-right">ต่ำกว่าเกณฑ์</th>
                    <th className="px-6 py-4 text-right">ดัชนีเฉลี่ย (%)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {unitRows.map((u, idx) => (
                    <tr key={u.hospcode} className={idx === 0 ? 'bg-[#F0FDFA]' : ''}>
                      <td className="px-6 py-4 font-mono font-bold text-slate-700">#{idx + 1}</td>
                      <td className="px-6 py-4 font-semibold text-slate-900">{u.name}</td>
                      <td className="px-6 py-4 text-slate-600">{u.tambon}</td>
                      <td className="px-6 py-4 text-right font-mono font-semibold text-[#15803D]">
                        {u.pass}
                      </td>
                      <td className="px-6 py-4 text-right font-mono font-semibold text-[#B91C1C]">
                        {u.below}
                      </td>
                      <td className="px-6 py-4 text-right font-mono font-bold text-slate-900">
                        {u.avgScore.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {slideIdx === 2 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {SERVICE_PLAN_BRANCHES.map((branch) => {
              const items = spKpis.filter((k) => k.group === branch.id);
              return (
                <div key={branch.id} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <div className="border-b border-slate-100 pb-3">
                    <h3 className="text-lg font-bold text-slate-900">{branch.titleTh}</h3>
                    <p className="text-xs text-slate-500 mt-0.5">{branch.subtitleTh}</p>
                  </div>
                  <div className="space-y-3">
                    {items.map((k) => {
                      const m = latestSnapshot?.districtMetrics[k.code];
                      const gap = computeKpiGapInfo(m, k);
                      const st = gap?.status;
                      return (
                        <div key={k.code} className="flex items-center justify-between gap-4">
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-slate-900 truncate">{k.titleTh}</div>
                            <div className="text-xs text-slate-500">
                              เป้า {k.direction === 'higher_better' ? '≥' : '≤'} {k.targetPass}{k.unit}
                              {gap ? ` · ${gap.label}` : ''}
                            </div>
                          </div>
                          <div
                            className={`text-xl font-bold font-mono tabular-nums shrink-0 ${
                              st === 'pass'
                                ? 'text-[#15803D]'
                                : st === 'warn'
                                  ? 'text-[#B45309]'
                                  : st === 'below'
                                    ? 'text-[#B91C1C]'
                                    : 'text-slate-400'
                            }`}
                          >
                            {m ? `${m.rate.toFixed(1)}${k.unit}` : 'รอซิงค์'}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {slideIdx === 3 && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h3 className="text-lg font-bold text-slate-900">
                แผนแก้ไขตัวชี้วัดที่กำลังดำเนินการ ({activePlans.length})
              </h3>
              {activePlans.length === 0 ? (
                <p className="text-sm text-slate-500 py-6">ไม่มีแผนแก้ไขที่ค้างอยู่ในปีงบประมาณนี้</p>
              ) : (
                <div className="space-y-3">
                  {activePlans.slice(0, 7).map((p) => {
                    const pMeta = ACTION_PLAN_PRIORITY_META[p.priority];
                    const sMeta = ACTION_PLAN_STATUS_META[p.status];
                    return (
                      <div key={p.id} className="border border-slate-200 rounded-lg p-3.5 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className={`px-2 py-0.5 rounded border ${pMeta.bgClass} ${pMeta.borderClass} ${pMeta.textClass}`}>
                            {pMeta.label}
                          </span>
                          <span className={`px-2 py-0.5 rounded border ${sMeta.bgClass} ${sMeta.borderClass} ${sMeta.textClass}`}>
                            {sMeta.label}
                          </span>
                          <span className="font-semibold text-slate-800">{p.unitName}</span>
                        </div>
                        <div className="text-sm font-medium text-slate-900">{p.title}</div>
                        <div className="text-xs text-slate-500 font-mono">
                          กำหนดส่ง {formatThaiDate(p.dueDate)}
                          {p.gapCount > 0 ? ` · ขาดอีก ${formatThaiNumber(p.gapCount, 0)} ราย` : ''}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-[#B45309]" />
                แจ้งเตือนคุณภาพข้อมูลราย รพ.สต. ({dataIssues.length})
              </h3>
              {dataIssues.length === 0 ? (
                <p className="text-sm text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg p-4">
                  ข้อมูลครบถ้วนทั้ง 7 หน่วยบริการ ไม่พบค่าผิดปกติหรือข้อมูลขาดหาย
                </p>
              ) : (
                <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
                  {dataIssues.slice(0, 12).map((issue) => (
                    <div
                      key={issue.id}
                      className={`border rounded-lg p-3 text-sm ${
                        issue.severity === 'critical'
                          ? 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                          : 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]'
                      }`}
                    >
                      <span className="font-semibold">{issue.unitName}:</span> {issue.message}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {slideIdx === 4 && (
          <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-6">
            {latestMinute ? (
              <>
                <div className="border-b border-slate-200 pb-4">
                  <div className="text-xs font-semibold text-[#0F766E]">
                    มติที่ประชุมล่าสุด · วันที่ {formatThaiDate(latestMinute.meetingDate)}
                  </div>
                  <h3 className="text-2xl font-bold text-slate-900 mt-1">{latestMinute.title}</h3>
                  <div className="text-sm text-slate-500 mt-1">
                    {latestMinute.chairperson ? `ประธาน: ${latestMinute.chairperson} · ` : ''}
                    {latestMinute.location || ''}
                  </div>
                </div>

                {latestMinute.summary && (
                  <p className="text-base text-slate-700 leading-relaxed whitespace-pre-line">
                    {latestMinute.summary}
                  </p>
                )}

                <div className="space-y-3">
                  <h4 className="text-base font-bold text-slate-900">
                    มติและข้อสั่งการ ({latestMinute.resolutions.length} รายการ)
                  </h4>
                  {latestMinute.resolutions.map((r, i) => (
                    <div key={r.id} className="border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="text-base font-medium text-slate-900">
                          {i + 1}. {r.text}
                        </div>
                        <div className="text-xs text-slate-500 mt-1">
                          หน่วยรับผิดชอบ: {r.unitName} · ผู้ติดตาม: {r.ownerName || '-'} · กำหนด {formatThaiDate(r.dueDate)}
                        </div>
                      </div>
                      {r.linkedPlanId && (
                        <span className="text-xs font-medium px-2.5 py-1 rounded border bg-[#F0FDFA] border-[#99F6E4] text-[#0F766E] whitespace-nowrap">
                          สร้างแผนแก้ไขแล้ว
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="py-12 text-center text-slate-500 text-base">
                ยังไม่มีบันทึกมติที่ประชุม คปสอ. สามารถเพิ่มได้ในแท็บ “มติประชุม คปสอ.”
              </div>
            )}
          </div>
        )}
      </main>

      {/* Bottom Slide Navigation */}
      <footer className="h-16 bg-white border-t border-slate-200 px-6 flex items-center justify-between gap-4 shrink-0">
        <button
          type="button"
          disabled={slideIdx === 0}
          onClick={() => setSlideIdx((s) => Math.max(0, s - 1))}
          className="inline-flex items-center gap-1.5 px-4 py-2 border border-slate-300 text-sm font-medium text-slate-700 rounded-lg hover:bg-slate-50 disabled:opacity-40"
        >
          <ChevronLeft className="w-4 h-4" />
          ก่อนหน้า
        </button>

        <div className="flex items-center gap-2">
          {SLIDE_TITLES.map((t, idx) => (
            <button
              key={t}
              type="button"
              onClick={() => setSlideIdx(idx)}
              aria-label={`ไปสไลด์ ${idx + 1}: ${t}`}
              className={`h-2.5 rounded-full transition-all ${
                idx === slideIdx ? 'w-8 bg-[#0F766E]' : 'w-2.5 bg-slate-300 hover:bg-slate-400'
              }`}
            />
          ))}
        </div>

        <button
          type="button"
          disabled={slideIdx === SLIDE_TITLES.length - 1}
          onClick={() => setSlideIdx((s) => Math.min(SLIDE_TITLES.length - 1, s + 1))}
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0F766E] text-white text-sm font-medium rounded-lg hover:bg-[#0D5E58] disabled:opacity-40"
        >
          ถัดไป
          <ChevronRight className="w-4 h-4" />
        </button>
      </footer>
    </div>
  );
};
