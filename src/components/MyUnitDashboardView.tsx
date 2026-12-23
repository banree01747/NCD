import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Loader2,
  NotebookPen,
  Send,
  Target,
} from 'lucide-react';
import {
  updateActionPlanOfficerProgress,
  type UserProfileRecord,
} from '../lib/firestore-service';
import {
  ACTION_PLAN_PRIORITY_META,
  ACTION_PLAN_STATUS_META,
  computeKpiGapInfo,
  DON_PHUT_UNITS,
  evaluateKpiStatus,
  formatThaiDate,
  formatThaiNumber,
  getLocalTodayIso,
  getStatusLabel,
  isServicePlanGroup,
  type ActionPlanRecord,
  type KpiStatus,
  type KpiTargetRecord,
  type MeetingMinuteRecord,
  type MetricSubmissionRecord,
  type NcdSnapshotRecord,
} from '../lib/ncd-domain';

interface Props {
  isAdmin: boolean;
  userProfile: UserProfileRecord | null;
  onAssignOwnUnit: (hospcode: string) => Promise<void>;
  kpis: KpiTargetRecord[];
  latestSnapshot: NcdSnapshotRecord | null;
  actionPlans: ActionPlanRecord[];
  meetingMinutes: MeetingMinuteRecord[];
  metricSubmissions: MetricSubmissionRecord[];
  onNavigateTab: (tab: 'submissions' | 'actions' | 'scorecard') => void;
  onSelectScorecardUnit: (hospcode: string) => void;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error', message: string) => void;
}

const STATUS_STYLE: Record<KpiStatus, string> = {
  pass: 'text-[#15803D] bg-[#F0FDF4] border-[#BBF7D0]',
  warn: 'text-[#B45309] bg-[#FFFBEB] border-[#FDE68A]',
  below: 'text-[#B91C1C] bg-[#FEF2F2] border-[#FECACA]',
};

export const MyUnitDashboardView: React.FC<Props> = ({
  isAdmin,
  userProfile,
  onAssignOwnUnit,
  kpis,
  latestSnapshot,
  actionPlans,
  meetingMinutes,
  metricSubmissions,
  onNavigateTab,
  onSelectScorecardUnit,
  onRefresh,
  onToast,
}) => {
  const [selectedHospcode, setSelectedHospcode] = useState<string>(
    userProfile?.unitHospcode || DON_PHUT_UNITS[0].hospcode
  );
  const [claimUnitCode, setClaimUnitCode] = useState<string>(DON_PHUT_UNITS[0].hospcode);
  const [claiming, setClaiming] = useState(false);

  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [draftStatus, setDraftStatus] = useState<ActionPlanRecord['status']>('in_progress');
  const [draftNotes, setDraftNotes] = useState('');
  const [savingPlanId, setSavingPlanId] = useState<string | null>(null);

  useEffect(() => {
    if (!isAdmin && userProfile?.unitHospcode) {
      setSelectedHospcode(userProfile.unitHospcode);
    }
  }, [isAdmin, userProfile?.unitHospcode]);

  const effectiveHospcode = isAdmin
    ? selectedHospcode
    : userProfile?.unitHospcode || '';

  const unitMeta = useMemo(
    () => DON_PHUT_UNITS.find((u) => u.hospcode === effectiveHospcode) || null,
    [effectiveHospcode]
  );

  const unitSummary = useMemo(
    () =>
      latestSnapshot?.unitSummaries.find((u) => u.hospcode === effectiveHospcode) || null,
    [latestSnapshot, effectiveHospcode]
  );

  const coreKpis = useMemo(() => kpis.filter((k) => !isServicePlanGroup(k.group)), [kpis]);

  const unitRank = useMemo(() => {
    if (!latestSnapshot || !effectiveHospcode) return { rank: 0, total: DON_PHUT_UNITS.length, score: 0 };
    const scored = latestSnapshot.unitSummaries
      .map((u) => {
        let sum = 0;
        let cnt = 0;
        for (const k of coreKpis) {
          const m = u.metrics[k.code];
          if (!m || k.targetPass <= 0) continue;
          const sc =
            k.direction === 'higher_better'
              ? Math.min(120, (m.rate / k.targetPass) * 100)
              : m.rate <= 0
                ? 120
                : Math.min(120, (k.targetPass / m.rate) * 100);
          sum += sc;
          cnt += 1;
        }
        return { hospcode: u.hospcode, score: cnt > 0 ? sum / cnt : 0 };
      })
      .sort((a, b) => b.score - a.score);
    const idx = scored.findIndex((s) => s.hospcode === effectiveHospcode);
    return {
      rank: idx >= 0 ? idx + 1 : 0,
      total: scored.length || DON_PHUT_UNITS.length,
      score: idx >= 0 ? scored[idx].score : 0,
    };
  }, [latestSnapshot, effectiveHospcode, coreKpis]);

  const gapItems = useMemo(() => {
    if (!unitSummary) return [];
    const list = kpis
      .map((kpi) => {
        const m = unitSummary.metrics[kpi.code];
        if (!m) return null;
        const gap = computeKpiGapInfo(m, kpi);
        if (!gap) return null;
        const distM = latestSnapshot?.districtMetrics[kpi.code];
        const provM = latestSnapshot?.provinceMetrics?.[kpi.code];
        return {
          kpi,
          metric: m,
          gap,
          distRate: distM?.rate ?? null,
          provRate: provM?.rate ?? null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    return list.sort((a, b) => {
      const order: Record<KpiStatus, number> = { below: 0, warn: 1, pass: 2 };
      if (order[a.gap.status] !== order[b.gap.status]) {
        return order[a.gap.status] - order[b.gap.status];
      }
      return b.gap.neededCount - a.gap.neededCount;
    });
  }, [unitSummary, kpis, latestSnapshot]);

  const missingKpis = useMemo(
    () => kpis.filter((k) => !unitSummary?.metrics[k.code]),
    [kpis, unitSummary]
  );

  const unitPlans = useMemo(
    () =>
      actionPlans.filter(
        (p) => p.hospcode === effectiveHospcode && p.status !== 'cancelled'
      ),
    [actionPlans, effectiveHospcode]
  );

  const openPlans = useMemo(
    () => unitPlans.filter((p) => p.status === 'open' || p.status === 'in_progress'),
    [unitPlans]
  );

  const todayIso = getLocalTodayIso();
  const overduePlansCount = useMemo(
    () => openPlans.filter((p) => p.dueDate < todayIso).length,
    [openPlans, todayIso]
  );

  const unitResolutions = useMemo(() => {
    const out: Array<{
      id: string;
      text: string;
      meetingTitle: string;
      meetingDate: string;
      dueDate: string;
      ownerName: string;
      linkedPlanId?: string;
    }> = [];
    for (const mm of meetingMinutes) {
      for (const r of mm.resolutions) {
        if (r.hospcode === effectiveHospcode) {
          out.push({
            id: `${mm.id}_${r.id}`,
            text: r.text,
            meetingTitle: mm.title,
            meetingDate: mm.meetingDate,
            dueDate: r.dueDate,
            ownerName: r.ownerName,
            linkedPlanId: r.linkedPlanId,
          });
        }
      }
    }
    return out;
  }, [meetingMinutes, effectiveHospcode]);

  const unitPendingSubs = useMemo(
    () =>
      metricSubmissions.filter(
        (s) => s.hospcode === effectiveHospcode && s.status === 'pending'
      ),
    [metricSubmissions, effectiveHospcode]
  );

  const belowCount = gapItems.filter((g) => g.gap.status === 'below').length;
  const warnCount = gapItems.filter((g) => g.gap.status === 'warn').length;
  const passCount = gapItems.filter((g) => g.gap.status === 'pass').length;
  const totalNeededPeople = gapItems.reduce(
    (acc, g) => (g.kpi.direction === 'higher_better' ? acc + g.gap.neededCount : acc),
    0
  );

  const handleClaim = async () => {
    setClaiming(true);
    try {
      await onAssignOwnUnit(claimUnitCode);
    } finally {
      setClaiming(false);
    }
  };

  const handleSavePlanProgress = async (plan: ActionPlanRecord) => {
    setSavingPlanId(plan.id);
    try {
      await updateActionPlanOfficerProgress(plan, {
        status: draftStatus,
        notes: draftNotes,
      });
      setEditingPlanId(null);
      await onRefresh();
      onToast('success', 'อัปเดตความคืบหน้าแผนงานเรียบร้อยแล้ว');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'อัปเดตแผนงานไม่สำเร็จ');
    } finally {
      setSavingPlanId(null);
    }
  };

  if (!isAdmin && !userProfile?.unitHospcode) {
    return (
      <div className="bg-white border border-[#FDE68A] rounded-xl p-8 max-w-2xl mx-auto text-center space-y-4">
        <Building2 className="w-10 h-10 text-[#B45309] mx-auto" />
        <h1 className="text-xl font-bold text-slate-900">
          ยินดีต้อนรับสู่แดชบอร์ดส่วนตัว รพ.สต.
        </h1>
        <p className="text-xs text-slate-600 leading-relaxed">
          กรุณาเลือกสังกัดหน่วยบริการของคุณ เพื่อดูงานค้าง เป้าหมายที่ยังขาด และอัปเดตความคืบหน้าของหน่วยตนเองได้ทันที
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
          <select
            value={claimUnitCode}
            onChange={(e) => setClaimUnitCode(e.target.value)}
            aria-label="เลือกหน่วยบริการสังกัดของคุณ"
            className="text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-800"
          >
            {DON_PHUT_UNITS.map((u) => (
              <option key={u.hospcode} value={u.hospcode}>
                {u.name} ({u.hospcode})
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={claiming}
            onClick={() => void handleClaim()}
            className="px-4 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] disabled:opacity-50"
          >
            {claiming ? 'กำลังบันทึก...' : 'ยืนยันสังกัดหน่วยของฉัน'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <div className="text-xs font-semibold text-[#0F766E]">
            แดชบอร์ดประจำวันรายหน่วยบริการ · ตำบล{unitMeta?.tambon || '-'} · รหัส {effectiveHospcode}
          </div>
          <h1 className="text-xl font-bold text-slate-900 mt-0.5">
            {unitMeta?.name || 'หน่วยบริการ'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {latestSnapshot
              ? `รอบข้อมูลล่าสุด: ${latestSnapshot.periodLabel} (${formatThaiDate(latestSnapshot.snapshotDate)})`
              : 'ยังไม่มีข้อมูลสแนปช็อตในระบบ'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isAdmin && (
            <select
              value={selectedHospcode}
              onChange={(e) => setSelectedHospcode(e.target.value)}
              aria-label="สลับดูหน่วยบริการ"
              className="text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-800"
            >
              {DON_PHUT_UNITS.map((u) => (
                <option key={u.hospcode} value={u.hospcode}>
                  {u.shortName} ({u.hospcode})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => onSelectScorecardUnit(effectiveHospcode)}
            className="px-3.5 py-2 border border-slate-300 bg-white text-slate-800 text-xs font-medium rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            ดูบัตรคะแนน 360° & เรดาร์
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('submissions')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5" />
            ส่งยอดตัวชี้วัดขออนุมัติ
          </button>
        </div>
      </div>

      {/* 4 Unit KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="text-xs text-slate-500">อันดับในอำเภอดอนพุด</div>
          <div className="text-3xl font-bold font-mono tabular-nums text-[#0F766E]">
            {unitRank.rank > 0 ? `#${unitRank.rank}` : '-'}
            <span className="text-sm font-normal text-slate-400"> / {unitRank.total}</span>
          </div>
          <div className="text-xs text-slate-500 font-mono">
            ดัชนีเฉลี่ย {unitRank.score.toFixed(1)}%
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="text-xs text-slate-500">สรุปตัวชี้วัด (ผ่าน / เฝ้าระวัง / ต่ำ)</div>
          <div className="text-2xl font-bold font-mono tabular-nums">
            <span className="text-[#15803D]">{passCount}</span>
            <span className="text-slate-300 mx-1">/</span>
            <span className="text-[#B45309]">{warnCount}</span>
            <span className="text-slate-300 mx-1">/</span>
            <span className="text-[#B91C1C]">{belowCount}</span>
          </div>
          <div className="text-xs text-slate-500">
            รอส่งข้อมูลเพิ่ม {missingKpis.length} ตัวชี้วัด
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="text-xs text-slate-500">เป้าหมายต้องเร่งติดตามรวม</div>
          <div className="text-3xl font-bold font-mono tabular-nums text-[#B91C1C]">
            {formatThaiNumber(totalNeededPeople)}
            <span className="text-xs font-normal text-slate-500"> คน/ครั้ง</span>
          </div>
          <div className="text-xs text-slate-500">นับรวมตัวชี้วัดที่ยังไม่ถึงเกณฑ์เป้า</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="text-xs text-slate-500">งานค้าง & รออนุมัติ</div>
          <div className="text-3xl font-bold font-mono tabular-nums text-slate-900">
            {openPlans.length}
            <span className="text-xs font-normal text-slate-500"> แผน</span>
          </div>
          <div className="text-xs flex items-center gap-2">
            {overduePlansCount > 0 && (
              <span className="text-[#B91C1C] font-medium">เกินกำหนด {overduePlansCount}</span>
            )}
            <span className="text-[#B45309]">รออนุมัติยอด {unitPendingSubs.length}</span>
          </div>
        </div>
      </div>

      {/* Actionable Gap List */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Target className="w-4 h-4 text-[#0F766E]" />
              รายการตัวชี้วัดและเป้าที่ยังขาดของ {unitMeta?.shortName}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              เรียงจากตัวชี้วัดที่ต่ำกว่าเกณฑ์และขาดจำนวนคนมากที่สุดก่อน เพื่อให้ทีมวางแผนติดตามประจำสัปดาห์ได้ง่าย
            </p>
          </div>
          {missingKpis.length > 0 && (
            <button
              type="button"
              onClick={() => onNavigateTab('submissions')}
              className="text-xs font-medium text-[#0F766E] hover:underline"
            >
              ส่งข้อมูลตัวที่ขาด ({missingKpis.length}) →
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                <th className="py-3 px-4">ตัวชี้วัด</th>
                <th className="py-3 px-3 text-right">ผลงานหน่วย</th>
                <th className="py-3 px-3 text-right">เฉลี่ยอำเภอ</th>
                <th className="py-3 px-3 text-right">เฉลี่ยจังหวัด</th>
                <th className="py-3 px-3 text-right">เกณฑ์เป้า</th>
                <th className="py-3 px-3 text-right">ขาดอีก / ส่วนเกิน</th>
                <th className="py-3 px-4 text-center">สถานะ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {gapItems.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    ยังไม่มีข้อมูลผลงานของหน่วยบริการนี้ในรอบล่าสุด
                  </td>
                </tr>
              ) : (
                gapItems.map((item) => (
                  <tr key={item.kpi.code} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-slate-900">{item.kpi.titleTh}</div>
                      <div className="text-[11px] font-mono text-slate-400">
                        {item.metric.targetPop > 0
                          ? `ผลงาน ${formatThaiNumber(item.metric.resultCount)} / เป้า ${formatThaiNumber(item.metric.targetPop)}`
                          : item.kpi.hdcTable}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {item.metric.rate.toFixed(2)}
                      {item.kpi.unit}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-600 whitespace-nowrap">
                      {item.distRate !== null ? `${item.distRate.toFixed(1)}${item.kpi.unit}` : '-'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-[#B45309] whitespace-nowrap">
                      {item.provRate !== null ? `${item.provRate.toFixed(1)}${item.kpi.unit}` : '-'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-600 whitespace-nowrap">
                      {item.kpi.direction === 'higher_better' ? '≥' : '≤'} {item.kpi.targetPass}
                      {item.kpi.unit}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-medium whitespace-nowrap">
                      <span
                        className={
                          item.gap.neededCount > 0 ? 'text-[#B91C1C]' : 'text-slate-600'
                        }
                      >
                        {item.gap.label}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-center whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded border text-[11px] font-medium ${STATUS_STYLE[item.gap.status]}`}
                      >
                        {getStatusLabel(item.gap.status)}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Unit Tasks & Pending Resolutions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Action Plans with inline officer progress update */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <ClipboardCheck className="w-4 h-4 text-[#0F766E]" />
              แผนแก้ไขค้างของ {unitMeta?.shortName} ({openPlans.length})
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab('actions')}
              className="text-xs font-medium text-[#0F766E] hover:underline"
            >
              ดูแผนทั้งหมด
            </button>
          </div>

          {openPlans.length === 0 ? (
            <div className="border border-dashed border-slate-200 rounded-lg p-5 text-xs text-slate-500 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#15803D]" />
              ไม่มีแผนแก้ไขที่ค้างดำเนินการ
            </div>
          ) : (
            <div className="space-y-2.5">
              {openPlans.map((p) => {
                const isOverdue = p.dueDate < todayIso;
                const isEditing = editingPlanId === p.id;
                const saving = savingPlanId === p.id;
                return (
                  <div
                    key={p.id}
                    className={`border rounded-lg p-3 space-y-2 text-xs ${
                      isOverdue ? 'border-[#FECACA] bg-[#FEF2F2]/30' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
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
                        {isOverdue && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#B91C1C]">
                            <AlertCircle className="w-3 h-3" />
                            เกินกำหนด
                          </span>
                        )}
                      </div>
                      {!isEditing && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPlanId(p.id);
                            setDraftStatus(p.status);
                            setDraftNotes(p.notes || '');
                          }}
                          className="text-[#0F766E] font-medium hover:underline"
                        >
                          อัปเดตสถานะ
                        </button>
                      )}
                    </div>

                    <div className="font-semibold text-slate-900">{p.title}</div>
                    <div className="text-slate-500">
                      กำหนดส่ง {formatThaiDate(p.dueDate)} · ปัจจุบัน {p.currentRate}% / เป้า{' '}
                      {p.targetPass}%
                    </div>

                    {isEditing ? (
                      <div className="space-y-2 pt-2 border-t border-slate-100">
                        <select
                          value={draftStatus}
                          onChange={(e) =>
                            setDraftStatus(e.target.value as ActionPlanRecord['status'])
                          }
                          className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                        >
                          <option value="open">รอดำเนินการ</option>
                          <option value="in_progress">กำลังดำเนินการ</option>
                          <option value="done">ดำเนินการเสร็จสิ้น</option>
                        </select>
                        <textarea
                          rows={2}
                          maxLength={500}
                          value={draftNotes}
                          onChange={(e) => setDraftNotes(e.target.value)}
                          placeholder="บันทึกความคืบหน้าหรือผลการลงพื้นที่..."
                          className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-1.5"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingPlanId(null)}
                            className="px-2.5 py-1 border border-slate-200 rounded text-slate-600"
                          >
                            ยกเลิก
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleSavePlanProgress(p)}
                            className="inline-flex items-center gap-1 px-3 py-1 bg-[#0F766E] text-white rounded font-medium disabled:opacity-50"
                          >
                            {saving && <Loader2 className="w-3 h-3 animate-spin" />}
                            บันทึก
                          </button>
                        </div>
                      </div>
                    ) : (
                      p.notes && (
                        <div className="text-slate-600 bg-slate-50 rounded px-2 py-1">
                          หมายเหตุ: {p.notes}
                        </div>
                      )
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Assigned Meeting Resolutions & Pending Submissions */}
        <div className="space-y-5">
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <NotebookPen className="w-4 h-4 text-[#0F766E]" />
              มติประชุม คปสอ. ที่มอบหมายหน่วยนี้ ({unitResolutions.length})
            </h2>
            {unitResolutions.length === 0 ? (
              <div className="border border-dashed border-slate-200 rounded-lg p-4 text-xs text-slate-500">
                ไม่มีมติที่ประชุมหรือข้อสั่งการค้างของหน่วยนี้
              </div>
            ) : (
              <div className="space-y-2">
                {unitResolutions.slice(0, 6).map((r) => (
                  <div
                    key={r.id}
                    className="border border-slate-200 rounded-lg p-3 text-xs space-y-0.5"
                  >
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

          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-[#0F766E]" />
                คำขอส่งยอดตัวชี้วัดรออนุมัติ ({unitPendingSubs.length})
              </h2>
              <button
                type="button"
                onClick={() => onNavigateTab('submissions')}
                className="text-xs font-medium text-[#0F766E] hover:underline"
              >
                จัดการส่งยอด
              </button>
            </div>
            {unitPendingSubs.length === 0 ? (
              <div className="text-xs text-slate-500">ไม่มีคำขอส่งยอดที่รออนุมัติ</div>
            ) : (
              <div className="space-y-2">
                {unitPendingSubs.map((s) => (
                  <div
                    key={s.id}
                    className="border border-[#FDE68A] bg-[#FFFBEB]/50 rounded-lg px-3 py-2 text-xs flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{s.kpiTitle}</div>
                      <div className="text-[11px] text-slate-500">ปีงบฯ {s.fiscalYear}</div>
                    </div>
                    <span className="font-mono font-semibold text-[#B45309] shrink-0">
                      {s.rate.toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
