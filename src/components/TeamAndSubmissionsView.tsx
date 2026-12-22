import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  Send,
  Trash2,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import {
  adminUpdateUserUnitHospcode,
  deleteMetricSubmission,
  reviewMetricSubmission,
  submitUnitMetricEntry,
  type UserProfileRecord,
} from '../lib/firestore-service';
import {
  DON_PHUT_UNITS,
  formatThaiNumber,
  type KpiTargetRecord,
  type MetricSubmissionRecord,
  type MetricSubmissionStatus,
  type NcdSnapshotRecord,
} from '../lib/ncd-domain';

interface Props {
  uid: string;
  isAdmin: boolean;
  adminEmail: string;
  userProfile: UserProfileRecord | null;
  onAssignOwnUnit: (hospcode: string) => Promise<void>;
  kpis: KpiTargetRecord[];
  snapshots: NcdSnapshotRecord[];
  selectedFiscalYear: string;
  metricSubmissions: MetricSubmissionRecord[];
  teamUsers: UserProfileRecord[];
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error', message: string) => void;
}

const PRIORITY_MISSING_HDC_CODES = new Set([
  'dm_suspected_fu',
  'ht_suspected_fu',
  'ncd_mortality',
]);

const STATUS_BADGE: Record<
  MetricSubmissionStatus,
  { label: string; className: string }
> = {
  pending: {
    label: 'รออนุมัติ',
    className: 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]',
  },
  approved: {
    label: 'อนุมัติแล้ว',
    className: 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]',
  },
  rejected: {
    label: 'ส่งกลับแก้ไข',
    className: 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]',
  },
};

export const TeamAndSubmissionsView: React.FC<Props> = ({
  uid,
  isAdmin,
  adminEmail,
  userProfile,
  onAssignOwnUnit,
  kpis,
  snapshots,
  selectedFiscalYear,
  metricSubmissions,
  teamUsers,
  onRefresh,
  onToast,
}) => {
  const [claimUnitCode, setClaimUnitCode] = useState<string>(DON_PHUT_UNITS[0].hospcode);
  const [claimingUnit, setClaimingUnit] = useState(false);

  const sortedKpis = useMemo(() => {
    return [...kpis].sort((a, b) => {
      const aPrio = PRIORITY_MISSING_HDC_CODES.has(a.code) ? 0 : 1;
      const bPrio = PRIORITY_MISSING_HDC_CODES.has(b.code) ? 0 : 1;
      if (aPrio !== bPrio) return aPrio - bPrio;
      return a.displayOrder - b.displayOrder;
    });
  }, [kpis]);

  const defaultFy = useMemo(() => {
    if (selectedFiscalYear !== 'all') return selectedFiscalYear;
    return snapshots[0]?.fiscalYear || '2569';
  }, [selectedFiscalYear, snapshots]);

  const [formHospcode, setFormHospcode] = useState<string>(
    userProfile?.unitHospcode || DON_PHUT_UNITS[0].hospcode
  );
  const [formFy, setFormFy] = useState<string>(defaultFy);
  const [formKpiCode, setFormKpiCode] = useState<string>('dm_suspected_fu');
  const [targetPop, setTargetPop] = useState<string>('');
  const [resultCount, setResultCount] = useState<string>('');
  const [rate, setRate] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  const [statusFilter, setStatusFilter] = useState<'all' | MetricSubmissionStatus>('pending');
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [processingSubId, setProcessingSubId] = useState<string | null>(null);

  // Admin team unit assignment drafts
  const [unitDrafts, setUnitDrafts] = useState<Record<string, string>>({});
  const [savingUserUid, setSavingUserUid] = useState<string | null>(null);

  useEffect(() => {
    if (!isAdmin && userProfile?.unitHospcode) {
      setFormHospcode(userProfile.unitHospcode);
    }
  }, [isAdmin, userProfile?.unitHospcode]);

  useEffect(() => {
    setFormFy(defaultFy);
  }, [defaultFy]);

  useEffect(() => {
    if (sortedKpis.length > 0 && !sortedKpis.some((k) => k.code === formKpiCode)) {
      setFormKpiCode(sortedKpis[0].code);
    }
  }, [sortedKpis, formKpiCode]);

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const u of teamUsers) {
      next[u.uid] = u.unitHospcode || '';
    }
    setUnitDrafts(next);
  }, [teamUsers]);

  const activeKpi = useMemo(
    () => sortedKpis.find((k) => k.code === formKpiCode) || sortedKpis[0] || null,
    [sortedKpis, formKpiCode]
  );

  const currentSystemMetric = useMemo(() => {
    const snap = snapshots.find((s) => s.fiscalYear === formFy) || snapshots[0] || null;
    const unit = snap?.unitSummaries.find((u) => u.hospcode === formHospcode);
    return unit?.metrics[formKpiCode] || null;
  }, [snapshots, formFy, formHospcode, formKpiCode]);

  const fyOptions = useMemo(() => {
    const set = new Set<string>(['2570', '2569', '2568', '2567', '2566']);
    for (const s of snapshots) if (s.fiscalYear) set.add(s.fiscalYear);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [snapshots]);

  const filteredSubmissions = useMemo(() => {
    if (statusFilter === 'all') return metricSubmissions;
    return metricSubmissions.filter((s) => s.status === statusFilter);
  }, [metricSubmissions, statusFilter]);

  const pendingCount = useMemo(
    () => metricSubmissions.filter((s) => s.status === 'pending').length,
    [metricSubmissions]
  );

  const handleClaimUnit = async () => {
    if (!claimUnitCode) return;
    setClaimingUnit(true);
    try {
      await onAssignOwnUnit(claimUnitCode);
    } finally {
      setClaimingUnit(false);
    }
  };

  const handleCountChange = (field: 'targetPop' | 'resultCount', val: string) => {
    const nextTarget = field === 'targetPop' ? val : targetPop;
    const nextResult = field === 'resultCount' ? val : resultCount;
    if (field === 'targetPop') setTargetPop(val);
    else setResultCount(val);

    const t = Number(nextTarget);
    const r = Number(nextResult);
    if (
      Number.isFinite(t) &&
      t > 0 &&
      Number.isFinite(r) &&
      nextResult.trim() !== '' &&
      activeKpi?.unit === '%'
    ) {
      setRate(((r / t) * 100).toFixed(2));
    }
  };

  const handleSubmitMetric = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeKpi) return;
    const effectiveHospcode = isAdmin ? formHospcode : userProfile?.unitHospcode || '';
    if (!effectiveHospcode) {
      onToast('error', 'กรุณายืนยันสังกัด รพ.สต. ก่อนส่งยอดตัวชี้วัด');
      return;
    }

    const numTarget = Number(targetPop) || 0;
    const numResult = Number(resultCount) || 0;
    const rawRate = rate.trim() === '' ? (numTarget > 0 ? (numResult / numTarget) * 100 : NaN) : Number(rate);

    if (!Number.isFinite(rawRate) || rawRate < 0) {
      onToast('error', 'กรุณากรอกค่าอัตรา (%) หรือกลุ่มเป้าหมายและผลงานให้ถูกต้อง');
      return;
    }

    const unitMeta = DON_PHUT_UNITS.find((u) => u.hospcode === effectiveHospcode);
    setSubmitting(true);
    try {
      await submitUnitMetricEntry(
        uid,
        {
          displayName: userProfile?.displayName || 'เจ้าหน้าที่ รพ.สต.',
          email: userProfile?.email || '',
        },
        {
          hospcode: effectiveHospcode,
          unitName: unitMeta?.name || `หน่วยบริการ ${effectiveHospcode}`,
          fiscalYear: formFy,
          kpiCode: activeKpi.code,
          kpiTitle: activeKpi.titleTh,
          targetPop: numTarget,
          resultCount: numResult,
          rate: Number(rawRate.toFixed(2)),
          note,
        }
      );
      setTargetPop('');
      setResultCount('');
      setRate('');
      setNote('');
      await onRefresh();
      onToast(
        'success',
        `ส่งยอด "${activeKpi.shortLabel}" ของ ${unitMeta?.shortName || effectiveHospcode} รอผู้ดูแลระบบอนุมัติแล้ว`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ส่งยอดไม่สำเร็จ');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReview = async (
    sub: MetricSubmissionRecord,
    decision: 'approved' | 'rejected'
  ) => {
    setProcessingSubId(sub.id);
    try {
      const targetSnapshot =
        snapshots.find((s) => s.fiscalYear === sub.fiscalYear) || snapshots[0] || null;
      await reviewMetricSubmission(
        uid,
        adminEmail,
        sub,
        decision,
        reviewNotes[sub.id] || '',
        targetSnapshot,
        kpis
      );
      await onRefresh();
      onToast(
        'success',
        decision === 'approved'
          ? `อนุมัติยอด ${sub.unitName} (${sub.kpiCode}) และรวมเข้ายอดอำเภอเรียบร้อย`
          : `ส่งกลับคำขอของ ${sub.unitName} เรียบร้อย`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถบันทึกผลการตรวจได้');
    } finally {
      setProcessingSubId(null);
    }
  };

  const handleDeleteSubmission = async (subId: string) => {
    setProcessingSubId(subId);
    try {
      await deleteMetricSubmission(subId);
      await onRefresh();
      onToast('success', 'ลบรายการส่งยอดเรียบร้อยแล้ว');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ลบรายการไม่สำเร็จ');
    } finally {
      setProcessingSubId(null);
    }
  };

  const handleSaveUserUnit = async (targetUser: UserProfileRecord) => {
    const nextCode = unitDrafts[targetUser.uid] || '';
    setSavingUserUid(targetUser.uid);
    try {
      await adminUpdateUserUnitHospcode(targetUser.uid, nextCode ? nextCode : null);
      await onRefresh();
      const unitName = DON_PHUT_UNITS.find((u) => u.hospcode === nextCode)?.shortName;
      onToast(
        'success',
        nextCode
          ? `กำหนดสังกัด ${targetUser.displayName} เป็น "${unitName || nextCode}" เรียบร้อย`
          : `ล้างสังกัดหน่วยบริการของ ${targetUser.displayName} แล้ว`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'อัปเดตสังกัดไม่สำเร็จ');
    } finally {
      setSavingUserUid(null);
    }
  };

  const canSubmitUnit = isAdmin || Boolean(userProfile?.unitHospcode);

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold text-slate-900">
          ส่งยอดตัวชี้วัด รพ.สต. & จัดการสังกัดทีมงาน
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          {isAdmin
            ? 'ตรวจอนุมัติยอดตัวชี้วัดที่ รพ.สต. ส่งเข้ามา (รวมยอดอำเภออัตโนมัติ) และตรวจแก้สังกัด รพ.สต. ของทีมงานทุกคน'
            : 'ส่งยอดตัวชี้วัดของหน่วยบริการตนเอง (โดยเฉพาะตัวชี้วัด 3 รายการที่ไม่อยู่บน HDC ส่วนกลาง) เพื่อรอผู้ดูแลระบบอนุมัติ'}
        </p>
      </div>

      {/* Officer Self-Claim Card if not assigned to any unit yet */}
      {!isAdmin && !userProfile?.unitHospcode && (
        <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#B45309]" />
              กรุณาเลือกสังกัดหน่วยบริการ รพ.สต. ของคุณก่อนส่งยอด
            </div>
            <p className="text-xs text-slate-600">
              หากต้องการเปลี่ยนสังกัดในภายหลัง สามารถติดต่อผู้ดูแลระบบหลักให้แก้ไขให้ได้ทันที
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <select
              value={claimUnitCode}
              onChange={(e) => setClaimUnitCode(e.target.value)}
              aria-label="เลือกหน่วยบริการของคุณ"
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
              disabled={claimingUnit}
              onClick={() => void handleClaimUnit()}
              className="px-4 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] disabled:opacity-50 whitespace-nowrap"
            >
              {claimingUnit ? 'กำลังบันทึก...' : 'ยืนยันสังกัด'}
            </button>
          </div>
        </div>
      )}

      {/* Section A: Unit Metric Submission Form */}
      {canSubmitUnit && activeKpi && (
        <form
          onSubmit={(e) => void handleSubmitMetric(e)}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Send className="w-4 h-4 text-[#0F766E]" />
                แบบฟอร์มส่งยอดตัวชี้วัดรายหน่วยบริการ
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                รายการที่ส่งจะเข้าสู่คิว “รออนุมัติ” และอัปเดตคะแนนอำเภออัตโนมัติเมื่อผู้ดูแลระบบกดอนุมัติ
              </p>
            </div>
            {currentSystemMetric && (
              <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 font-mono text-slate-700">
                ค่าปัจจุบันในระบบ:{' '}
                <strong>
                  {currentSystemMetric.rate.toFixed(2)}
                  {activeKpi.unit}
                </strong>{' '}
                ({formatThaiNumber(currentSystemMetric.resultCount)}/
                {formatThaiNumber(currentSystemMetric.targetPop)})
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">หน่วยบริการ</label>
              <select
                value={isAdmin ? formHospcode : userProfile?.unitHospcode || formHospcode}
                onChange={(e) => setFormHospcode(e.target.value)}
                disabled={!isAdmin}
                aria-label="หน่วยบริการที่ส่งยอด"
                className="w-full text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white disabled:bg-slate-50 disabled:text-slate-700"
              >
                {DON_PHUT_UNITS.map((u) => (
                  <option key={u.hospcode} value={u.hospcode}>
                    {u.shortName} ({u.hospcode})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">ปีงบประมาณ</label>
              <select
                value={formFy}
                onChange={(e) => setFormFy(e.target.value)}
                aria-label="ปีงบประมาณที่ส่งยอด"
                className="w-full text-xs font-mono border border-slate-300 rounded-lg px-3 py-2 bg-white"
              >
                {fyOptions.map((fy) => (
                  <option key={fy} value={fy}>
                    ปีงบฯ {fy}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">ตัวชี้วัด</label>
              <select
                value={formKpiCode}
                onChange={(e) => setFormKpiCode(e.target.value)}
                aria-label="เลือกตัวชี้วัดที่ส่งยอด"
                className="w-full text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white"
              >
                {sortedKpis.map((k) => (
                  <option key={k.code} value={k.code}>
                    {PRIORITY_MISSING_HDC_CODES.has(k.code) ? '[เสริม HDC] ' : ''}
                    {k.shortLabel} — {k.titleTh}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                กลุ่มเป้าหมาย (คน)
              </label>
              <input
                type="number"
                min={0}
                value={targetPop}
                onChange={(e) => handleCountChange('targetPop', e.target.value)}
                placeholder="เช่น 320"
                className="w-full text-xs font-mono border border-slate-300 rounded-lg px-3 py-2"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">ผลงานจริง (ราย)</label>
              <input
                type="number"
                min={0}
                value={resultCount}
                onChange={(e) => handleCountChange('resultCount', e.target.value)}
                placeholder="เช่น 285"
                className="w-full text-xs font-mono border border-slate-300 rounded-lg px-3 py-2"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                อัตรา ({activeKpi.unit})
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={rate}
                onChange={(e) => setRate(e.target.value)}
                placeholder="คำนวณอัตโนมัติหรือกรอกตรง"
                className="w-full text-xs font-mono font-semibold border border-slate-300 rounded-lg px-3 py-2"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                หมายเหตุ / แหล่งข้อมูลอ้างอิง
              </label>
              <input
                type="text"
                maxLength={400}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="เช่น สรุปยอด JHCIS ณ สิ้นเดือน"
                className="w-full text-xs border border-slate-300 rounded-lg px-3 py-2"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {submitting ? 'กำลังส่งยอด...' : 'ส่งยอดขออนุมัติ'}
            </button>
          </div>
        </form>
      )}

      {/* Section B: Submissions Queue & Approval Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#0F766E]" />
              {isAdmin
                ? `คิวตรวจอนุมัติยอดตัวชี้วัดจากหน่วยบริการ (${pendingCount} รออนุมัติ)`
                : `ประวัติการส่งยอดของฉัน (${metricSubmissions.length} รายการ)`}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {isAdmin
                ? 'กด “อนุมัติ” เพื่อนำตัวเลขรวมเข้าสแนปช็อตของปีงบฯ นั้นและคำนวณค่าเฉลี่ยอำเภอใหม่ทันที'
                : 'ติดตามสถานะการตรวจอนุมัติและหมายเหตุจากผู้ดูแลระบบ คปสอ.'}
            </p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto">
            {(
              [
                { id: 'pending', label: `รออนุมัติ (${pendingCount})` },
                { id: 'approved', label: 'อนุมัติแล้ว' },
                { id: 'rejected', label: 'ส่งกลับแก้ไข' },
                { id: 'all', label: 'ทั้งหมด' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {filteredSubmissions.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            ไม่มีรายการส่งยอดในสถานะที่เลือก
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredSubmissions.map((sub) => {
              const badge = STATUS_BADGE[sub.status];
              const busy = processingSubId === sub.id;
              return (
                <div
                  key={sub.id}
                  className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 text-[11px] font-medium rounded border ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                      <span className="text-xs font-semibold text-slate-900">
                        {sub.unitName} ({sub.hospcode})
                      </span>
                      <span className="text-[11px] font-mono text-slate-500">
                        ปีงบฯ {sub.fiscalYear}
                      </span>
                    </div>
                    <div className="text-sm font-medium text-slate-800">{sub.kpiTitle}</div>
                    <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-mono font-semibold text-[#0F766E]">
                        อัตรา: {sub.rate.toFixed(2)}
                      </span>
                      {sub.targetPop > 0 && (
                        <span className="font-mono text-slate-500">
                          ({formatThaiNumber(sub.resultCount)} / {formatThaiNumber(sub.targetPop)} คน)
                        </span>
                      )}
                      <span>ผู้ส่ง: {sub.submitterName}</span>
                    </div>
                    {sub.note && (
                      <div className="text-xs text-slate-500">หมายเหตุผู้ส่ง: {sub.note}</div>
                    )}
                    {sub.reviewNote && (
                      <div className="text-xs text-slate-700 bg-slate-100 rounded px-2.5 py-1 inline-block">
                        ความเห็นแอดมิน: {sub.reviewNote}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {isAdmin && sub.status === 'pending' && (
                      <>
                        <input
                          type="text"
                          value={reviewNotes[sub.id] || ''}
                          onChange={(e) =>
                            setReviewNotes((prev) => ({ ...prev, [sub.id]: e.target.value }))
                          }
                          placeholder="หมายเหตุการตรวจ (ถ้ามี)"
                          className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 w-44"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReview(sub, 'approved')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] disabled:opacity-50 whitespace-nowrap"
                        >
                          {busy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          อนุมัติ
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReview(sub, 'rejected')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] text-xs font-medium rounded-lg hover:bg-[#FEE2E2] disabled:opacity-50 whitespace-nowrap"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          ส่งกลับ
                        </button>
                      </>
                    )}

                    {(isAdmin || (sub.ownerId === uid && sub.status === 'pending')) && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDeleteSubmission(sub.id)}
                        title={isAdmin ? 'ลบรายการนี้' : 'ยกเลิกคำขอ'}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-200 text-slate-500 hover:text-[#B91C1C] hover:border-[#FECACA] rounded-lg text-xs"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {!isAdmin && 'ยกเลิก'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Section C: Admin-Only Team Roster & Unit Affiliation Management */}
      {isAdmin && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-[#0F766E]" />
                จัดการรายชื่อทีมงานและตรวจแก้สังกัด รพ.สต. ({teamUsers.length} บัญชี)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                แอดมินสามารถกำหนด ย้าย หรือล้างสังกัดหน่วยบริการของเจ้าหน้าที่แต่ละคนได้ทันที (กรณีทีมงานเลือกหน่วยผิด)
              </p>
            </div>
          </div>

          {teamUsers.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              ยังไม่มีบัญชีทีมงานที่เข้าสู่ระบบ
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                    <th className="py-3 px-4">ชื่อเจ้าหน้าที่ / อีเมล</th>
                    <th className="py-3 px-3">บทบาท</th>
                    <th className="py-3 px-3">สังกัด รพ.สต. ปัจจุบัน</th>
                    <th className="py-3 px-4 text-right">บันทึกการแก้ไข</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {teamUsers.map((member) => {
                    const draftVal = unitDrafts[member.uid] ?? '';
                    const unchanged = draftVal === (member.unitHospcode || '');
                    const saving = savingUserUid === member.uid;
                    return (
                      <tr key={member.uid} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{member.displayName}</div>
                          <div className="text-[11px] font-mono text-slate-500">{member.email}</div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {member.role === 'admin' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#F0FDFA] border border-[#99F6E4] text-[#0F766E] font-medium">
                              <UserCheck className="w-3 h-3" />
                              ผู้ดูแลระบบหลัก
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                              เจ้าหน้าที่ทีมงาน
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <select
                            value={draftVal}
                            onChange={(e) =>
                              setUnitDrafts((prev) => ({
                                ...prev,
                                [member.uid]: e.target.value,
                              }))
                            }
                            aria-label={`สังกัด รพ.สต. ของ ${member.displayName}`}
                            className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white min-w-[200px]"
                          >
                            <option value="">ยังไม่ระบุสังกัด</option>
                            {DON_PHUT_UNITS.map((u) => (
                              <option key={u.hospcode} value={u.hospcode}>
                                {u.name} ({u.hospcode})
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            disabled={saving || unchanged}
                            onClick={() => void handleSaveUserUnit(member)}
                            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                              unchanged
                                ? 'border-slate-200 bg-slate-50 text-slate-400'
                                : 'border-[#0F766E] bg-[#0F766E] text-white hover:bg-[#0D5E58]'
                            } disabled:opacity-60`}
                          >
                            {saving ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )}
                            บันทึกสังกัด
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
