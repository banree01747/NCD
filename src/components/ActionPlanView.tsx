import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarCheck2,
  Check,
  CheckCircle2,
  ClipboardPlus,
  Clock,
  Eye,
  Loader2,
  Pencil,
  Plus,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { getAuthHeader } from '../lib/firebase';
import { formatApiUnavailableError, safeReadJson } from '../lib/hdc-client';
import {
  createActionPlansBatchWithEvents,
  createActionPlanWithOptionalEvent,
  deleteActionPlanWithLinkedEvent,
  updateActionPlanOfficerProgress,
  updateActionPlanWithCalendarSync,
} from '../lib/firestore-service';
import {
  ACTION_PLAN_PRIORITY_META,
  ACTION_PLAN_STATUS_META,
  buildActionPlanTelegramMessage,
  computeKpiGapInfo,
  DON_PHUT_UNITS,
  extractBelowTargetCandidates,
  formatCountdownTh,
  formatThaiDate,
  formatThaiNumber,
  getDaysUntilEvent,
  getLocalTodayIso,
  type ActionPlanPriority,
  type ActionPlanRecord,
  type ActionPlanStatus,
  type AppSettingRecord,
  type KpiTargetRecord,
  type NcdSnapshotRecord,
} from '../lib/ncd-domain';

interface Props {
  uid: string;
  canEdit: boolean;
  unitHospcode: string;
  onAssignUnit: (hospcode: string) => Promise<void>;
  kpis: KpiTargetRecord[];
  latestSnapshot: NcdSnapshotRecord | null;
  actionPlans: ActionPlanRecord[];
  settings: AppSettingRecord | null;
  selectedFiscalYear: string;
  onNavigateCalendar: () => void;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error', message: string) => void;
}

interface PlanFormState {
  hospcode: string;
  kpiCode: string;
  title: string;
  ownerName: string;
  dueDate: string;
  priority: ActionPlanPriority;
  status: ActionPlanStatus;
  notes: string;
  linkToCalendar: boolean;
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const ActionPlanView: React.FC<Props> = ({
  uid,
  canEdit,
  unitHospcode,
  onAssignUnit,
  kpis,
  latestSnapshot,
  actionPlans,
  settings,
  selectedFiscalYear,
  onNavigateCalendar,
  onRefresh,
  onToast,
}) => {
  const todayIso = getLocalTodayIso();
  const defaultDueDate = useMemo(() => addDaysIso(14), []);

  const [unitFilter, setUnitFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | ActionPlanStatus>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | ActionPlanPriority>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Auto-pull drawer state
  const [pullOpen, setPullOpen] = useState(false);
  const [pullIncludeWarn, setPullIncludeWarn] = useState(false);
  const [pullUnitFilter, setPullUnitFilter] = useState<string>('all');
  const [selectedCandidateKeys, setSelectedCandidateKeys] = useState<Set<string>>(new Set());
  const [batchDueDate, setBatchDueDate] = useState<string>(defaultDueDate);
  const [batchOwnerName, setBatchOwnerName] = useState<string>('');
  const [batchLinkCalendar, setBatchLinkCalendar] = useState<boolean>(true);
  const [creatingBatch, setCreatingBatch] = useState(false);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<ActionPlanRecord | null>(null);
  const [form, setForm] = useState<PlanFormState>({
    hospcode: DON_PHUT_UNITS[0].hospcode,
    kpiCode: kpis[0]?.code || 'dm_screen',
    title: '',
    ownerName: '',
    dueDate: defaultDueDate,
    priority: 'high',
    status: 'open',
    notes: '',
    linkToCalendar: true,
  });
  const [saving, setSaving] = useState(false);

  // Busy & delete confirmation state
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [confirmDeletePlan, setConfirmDeletePlan] = useState<ActionPlanRecord | null>(null);
  const [sendingTelegram, setSendingTelegram] = useState(false);
  const [sendingPlanId, setSendingPlanId] = useState<string | null>(null);

  // Unit officer self-claim & progress update state
  const [claimingHospcode, setClaimingHospcode] = useState<string>(DON_PHUT_UNITS[0].hospcode);
  const [assigningUnit, setAssigningUnit] = useState(false);
  const [officerPlan, setOfficerPlan] = useState<ActionPlanRecord | null>(null);
  const [officerStatus, setOfficerStatus] = useState<ActionPlanStatus>('in_progress');
  const [officerNotes, setOfficerNotes] = useState('');
  const [savingOfficer, setSavingOfficer] = useState(false);

  const assignedUnitMeta = useMemo(
    () => DON_PHUT_UNITS.find((u) => u.hospcode === unitHospcode) || null,
    [unitHospcode]
  );

  const candidates = useMemo(
    () => extractBelowTargetCandidates(kpis, latestSnapshot, actionPlans, pullIncludeWarn),
    [kpis, latestSnapshot, actionPlans, pullIncludeWarn]
  );

  const untrackedCandidates = useMemo(
    () => candidates.filter((c) => !c.alreadyTracked),
    [candidates]
  );

  const visiblePullCandidates = useMemo(() => {
    return candidates.filter((c) => pullUnitFilter === 'all' || c.hospcode === pullUnitFilter);
  }, [candidates, pullUnitFilter]);

  const stats = useMemo(() => {
    let open = 0;
    let inProgress = 0;
    let done = 0;
    let overdue = 0;
    let linked = 0;
    for (const p of actionPlans) {
      if (p.status === 'open') open += 1;
      if (p.status === 'in_progress') inProgress += 1;
      if (p.status === 'done') done += 1;
      if (p.linkedEventId) linked += 1;
      if (
        (p.status === 'open' || p.status === 'in_progress') &&
        getDaysUntilEvent(p.dueDate, todayIso) < 0
      ) {
        overdue += 1;
      }
    }
    return { open, inProgress, done, overdue, linked };
  }, [actionPlans, todayIso]);

  const filteredPlans = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return actionPlans
      .filter((p) => {
        if (unitFilter !== 'all' && p.hospcode !== unitFilter) return false;
        if (statusFilter === 'active' && p.status !== 'open' && p.status !== 'in_progress') return false;
        if (statusFilter !== 'all' && statusFilter !== 'active' && p.status !== statusFilter) return false;
        if (priorityFilter !== 'all' && p.priority !== priorityFilter) return false;
        if (q) {
          const hay = `${p.unitName} ${p.title} ${p.kpiTitle} ${p.ownerName || ''} ${p.notes || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aDone = a.status === 'done' || a.status === 'cancelled' ? 1 : 0;
        const bDone = b.status === 'done' || b.status === 'cancelled' ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        return a.dueDate.localeCompare(b.dueDate);
      });
  }, [actionPlans, unitFilter, statusFilter, priorityFilter, searchQuery]);

  const toggleCandidate = (key: string) => {
    setSelectedCandidateKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        if (next.size >= 10) {
          onToast('error', 'เลือกสร้างได้สูงสุดครั้งละ 10 รายการ เพื่อความปลอดภัยของข้อมูล');
          return prev;
        }
        next.add(key);
      }
      return next;
    });
  };

  const handleSelectTopCandidates = () => {
    const top = visiblePullCandidates.filter((c) => !c.alreadyTracked).slice(0, 10);
    setSelectedCandidateKeys(new Set(top.map((c) => c.key)));
  };

  const handleCreateBatch = async () => {
    if (!canEdit) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(batchDueDate)) {
      onToast('error', 'กรุณาระบุวันครบกำหนดรูปแบบ YYYY-MM-DD ให้ถูกต้อง');
      return;
    }
    const chosen = candidates.filter((c) => selectedCandidateKeys.has(c.key)).slice(0, 10);
    if (chosen.length === 0) {
      onToast('error', 'กรุณาเลือกรายการตัวชี้วัดตกเกณฑ์อย่างน้อย 1 รายการ');
      return;
    }

    setCreatingBatch(true);
    try {
      const count = await createActionPlansBatchWithEvents(
        uid,
        chosen.map((c) => ({
          plan: {
            hospcode: c.hospcode,
            unitName: c.unitName,
            kpiCode: c.kpiCode,
            kpiTitle: c.kpiTitle,
            currentRate: c.currentRate,
            targetPass: c.targetPass,
            gapCount: c.gapCount,
            direction: c.direction,
            unitLabel: c.unitLabel,
            title: c.suggestedTitle,
            ownerName: batchOwnerName.trim() || `ผู้รับผิดชอบงาน NCDs ${c.shortUnitName}`,
            dueDate: batchDueDate,
            priority: c.suggestedPriority,
            status: 'open',
            fiscalYear: c.fiscalYear,
            notes: `ดึงอัตโนมัติจากข้อมูลรอบ ${latestSnapshot?.periodLabel || '-'} (ขาดอีก ${formatThaiNumber(c.gapCount, 0)} ราย เพื่อให้ถึงเกณฑ์ ${c.targetPass}${c.unitLabel})`.slice(0, 500),
          },
          kpiGroup: c.kpiGroup,
        })),
        batchLinkCalendar
      );
      setSelectedCandidateKeys(new Set());
      setPullOpen(false);
      await onRefresh();
      onToast(
        'success',
        batchLinkCalendar
          ? `สร้างแผนแก้ไข ${count} รายการ พร้อมเชื่อมกำหนดการในปฏิทินเรียบร้อย`
          : `สร้างแผนแก้ไข ${count} รายการเรียบร้อย`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถสร้างแผนแก้ไขแบบกลุ่มได้');
    } finally {
      setCreatingBatch(false);
    }
  };

  const openCreateModal = () => {
    setEditingPlan(null);
    setForm({
      hospcode: unitFilter !== 'all' ? unitFilter : DON_PHUT_UNITS[0].hospcode,
      kpiCode: kpis[0]?.code || 'dm_screen',
      title: '',
      ownerName: '',
      dueDate: defaultDueDate,
      priority: 'high',
      status: 'open',
      notes: '',
      linkToCalendar: true,
    });
    setModalOpen(true);
  };

  const openEditModal = (plan: ActionPlanRecord) => {
    setEditingPlan(plan);
    setForm({
      hospcode: plan.hospcode,
      kpiCode: plan.kpiCode,
      title: plan.title,
      ownerName: plan.ownerName || '',
      dueDate: plan.dueDate,
      priority: plan.priority,
      status: plan.status,
      notes: plan.notes || '',
      linkToCalendar: Boolean(plan.linkedEventId),
    });
    setModalOpen(true);
  };

  const selectedFormPreview = useMemo(() => {
    const unitMeta = DON_PHUT_UNITS.find((u) => u.hospcode === form.hospcode);
    const kpiMeta = kpis.find((k) => k.code === form.kpiCode);
    const snapUnit = latestSnapshot?.unitSummaries.find((u) => u.hospcode === form.hospcode);
    const metric = snapUnit?.metrics[form.kpiCode];
    const gapInfo =
      metric && kpiMeta ? computeKpiGapInfo(metric, kpiMeta) : null;
    return {
      unitName: unitMeta?.name || snapUnit?.name || form.hospcode,
      kpiTitle: kpiMeta?.titleTh || form.kpiCode,
      kpiGroup: kpiMeta?.group,
      direction: kpiMeta?.direction || 'higher_better',
      unitLabel: kpiMeta?.unit || '%',
      currentRate: metric ? Number(metric.rate.toFixed(2)) : 0,
      targetPass: kpiMeta?.targetPass ?? 0,
      gapCount: Math.max(0, Math.round(gapInfo?.neededCount ?? 0)),
    };
  }, [form.hospcode, form.kpiCode, kpis, latestSnapshot]);

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const trimmedTitle = form.title.trim();
    if (!trimmedTitle) {
      onToast('error', 'กรุณาระบุชื่อแผนแก้ไขหรือกิจกรรมติดตาม');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.dueDate)) {
      onToast('error', 'กรุณาระบุวันครบกำหนดรูปแบบ YYYY-MM-DD');
      return;
    }

    setSaving(true);
    try {
      if (editingPlan) {
        await updateActionPlanWithCalendarSync(
          uid,
          editingPlan,
          {
            title: trimmedTitle,
            ownerName: form.ownerName.trim(),
            dueDate: form.dueDate,
            priority: form.priority,
            status: form.status,
            notes: form.notes.trim(),
          },
          {
            ensureCalendarLink: form.linkToCalendar,
            kpiGroup: kpis.find((k) => k.code === editingPlan.kpiCode)?.group,
          }
        );
        onToast(
          'success',
          form.linkToCalendar
            ? 'บันทึกการแก้ไขแผนงานและอัปเดตกำหนดการในปฏิทินเรียบร้อย'
            : 'บันทึกการแก้ไขแผนงานเรียบร้อย'
        );
      } else {
        const fiscalYear =
          selectedFiscalYear !== 'all'
            ? selectedFiscalYear
            : latestSnapshot?.fiscalYear || settings?.fiscalYear || '2569';
        await createActionPlanWithOptionalEvent(
          uid,
          {
            hospcode: form.hospcode,
            unitName: selectedFormPreview.unitName,
            kpiCode: form.kpiCode,
            kpiTitle: selectedFormPreview.kpiTitle,
            currentRate: selectedFormPreview.currentRate,
            targetPass: selectedFormPreview.targetPass,
            gapCount: selectedFormPreview.gapCount,
            direction: selectedFormPreview.direction,
            unitLabel: selectedFormPreview.unitLabel,
            title: trimmedTitle,
            ownerName: form.ownerName.trim() || `ผู้รับผิดชอบงาน NCDs`,
            dueDate: form.dueDate,
            priority: form.priority,
            status: form.status,
            fiscalYear,
            notes: form.notes.trim(),
          },
          {
            linkToCalendar: form.linkToCalendar,
            kpiGroup: selectedFormPreview.kpiGroup,
          }
        );
        onToast(
          'success',
          form.linkToCalendar
            ? 'เพิ่มแผนแก้ไขและสร้างกำหนดการในปฏิทินเรียบร้อย'
            : 'เพิ่มแผนแก้ไขเรียบร้อย'
        );
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'บันทึกแผนแก้ไขไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickStatusChange = async (plan: ActionPlanRecord, nextStatus: ActionPlanStatus) => {
    if (!canEdit || plan.status === nextStatus) return;
    setBusyPlanId(plan.id);
    try {
      await updateActionPlanWithCalendarSync(uid, plan, { status: nextStatus });
      await onRefresh();
      onToast(
        'success',
        plan.linkedEventId
          ? `อัปเดตสถานะเป็น "${ACTION_PLAN_STATUS_META[nextStatus].label}" และซิงค์ปฏิทินแล้ว`
          : `อัปเดตสถานะเป็น "${ACTION_PLAN_STATUS_META[nextStatus].label}" แล้ว`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'อัปเดตสถานะไม่สำเร็จ');
    } finally {
      setBusyPlanId(null);
    }
  };

  const handleClaimUnit = async () => {
    if (canEdit || unitHospcode || !claimingHospcode) return;
    setAssigningUnit(true);
    try {
      await onAssignUnit(claimingHospcode);
    } finally {
      setAssigningUnit(false);
    }
  };

  const handleOfficerQuickStatusChange = async (
    plan: ActionPlanRecord,
    nextStatus: ActionPlanStatus
  ) => {
    if (
      canEdit ||
      !unitHospcode ||
      plan.hospcode !== unitHospcode ||
      plan.status === 'cancelled' ||
      nextStatus === 'cancelled' ||
      plan.status === nextStatus
    ) {
      return;
    }
    setBusyPlanId(plan.id);
    try {
      await updateActionPlanOfficerProgress(plan, {
        status: nextStatus,
        notes: plan.notes || '',
      });
      await onRefresh();
      onToast(
        'success',
        `อัปเดตสถานะงานของหน่วยเป็น "${ACTION_PLAN_STATUS_META[nextStatus].label}" แล้ว`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'อัปเดตสถานะไม่สำเร็จ');
    } finally {
      setBusyPlanId(null);
    }
  };

  const openOfficerProgressModal = (plan: ActionPlanRecord) => {
    setOfficerPlan(plan);
    setOfficerStatus(plan.status === 'cancelled' ? 'in_progress' : plan.status);
    setOfficerNotes(plan.notes || '');
  };

  const handleSaveOfficerProgress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!officerPlan || canEdit || !unitHospcode || officerPlan.hospcode !== unitHospcode) return;
    setSavingOfficer(true);
    try {
      await updateActionPlanOfficerProgress(officerPlan, {
        status: officerStatus,
        notes: officerNotes,
      });
      setOfficerPlan(null);
      await onRefresh();
      onToast('success', 'บันทึกสถานะและหมายเหตุผลการดำเนินงานของหน่วยเรียบร้อย');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถบันทึกผลการดำเนินงานได้');
    } finally {
      setSavingOfficer(false);
    }
  };

  const handleDeleteConfirmed = async () => {
    if (!canEdit || !confirmDeletePlan) return;
    setBusyPlanId(confirmDeletePlan.id);
    try {
      await deleteActionPlanWithLinkedEvent(confirmDeletePlan);
      setConfirmDeletePlan(null);
      await onRefresh();
      onToast('success', 'ลบแผนแก้ไข (และกำหนดการที่เชื่อมไว้) เรียบร้อย');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ลบแผนแก้ไขไม่สำเร็จ');
    } finally {
      setBusyPlanId(null);
    }
  };

  const handleSendTelegramPlans = async (targetPlans: ActionPlanRecord[], singleId?: string) => {
    if (!canEdit) return;
    if (!settings?.telegramChatId) {
      onToast('error', 'กรุณาตั้งค่า Telegram Chat ID ในหน้า "เกณฑ์เป้า & Telegram" ก่อนส่ง');
      return;
    }
    if (targetPlans.length === 0) {
      onToast('error', 'ไม่มีแผนงานที่ค้างอยู่สำหรับส่งแจ้งเตือน');
      return;
    }
    if (singleId) setSendingPlanId(singleId);
    else setSendingTelegram(true);

    try {
      const headers = await getAuthHeader();
      const message = buildActionPlanTelegramMessage(targetPlans, settings.districtName);
      const res = await fetch('/api/telegram/send', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId: settings.telegramChatId,
          message,
        }),
      });
      const parsed = await safeReadJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !parsed.isJson || !parsed.data?.ok) {
        throw new Error(formatApiUnavailableError(parsed, 'ส่งข้อความ Telegram ไม่สำเร็จ'));
      }
      if (singleId) {
        const target = targetPlans[0];
        await updateActionPlanWithCalendarSync(uid, target, {
          telegramSentAt: new Date().toISOString(),
        });
        await onRefresh();
      }
      onToast('success', `ส่งแจ้งเตือนติดตามแผนแก้ไข ${targetPlans.length} รายการเข้า Telegram แล้ว`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ส่งแจ้งเตือน Telegram ไม่สำเร็จ');
    } finally {
      setSendingTelegram(false);
      setSendingPlanId(null);
    }
  };

  const activePlansForTelegram = useMemo(
    () => filteredPlans.filter((p) => p.status === 'open' || p.status === 'in_progress'),
    [filteredPlans]
  );

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            แผนแก้ไขตัวชี้วัดตกเกณฑ์รายหน่วยบริการ
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            ดึงรายการตัวชี้วัดที่ต่ำกว่าเกณฑ์จากข้อมูลล่าสุดของทั้ง 7 หน่วยบริการ มาสร้างงานติดตามและเชื่อมกำหนดการลงปฏิทินอัตโนมัติ
            {selectedFiscalYear !== 'all' ? ` · ปีงบประมาณ ${selectedFiscalYear}` : ''}
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPullOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#0F766E] bg-[#F0FDFA] text-[#0F766E] text-xs font-medium rounded-lg hover:bg-[#CCFBF1] transition-colors whitespace-nowrap"
            >
              <Sparkles className="w-4 h-4" />
              ดึงตัวชี้วัดตกเกณฑ์ ({untrackedCandidates.length})
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              เพิ่มแผนแก้ไข
            </button>
          </div>
        )}
      </div>

      {/* Officer Unit Assignment / Scoped Permissions Notice */}
      {!canEdit && !unitHospcode && (
        <div className="bg-[#F0FDFA] border border-[#99F6E4] rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Building2 className="w-5 h-5 text-[#0F766E] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="text-sm font-semibold text-slate-900">
                เลือกหน่วยบริการของคุณเพื่ออัปเดตสถานะแผนแก้ไขของหน่วยงาน
              </div>
              <p className="text-xs text-slate-600">
                เมื่อยืนยันหน่วยบริการแล้ว คุณจะสามารถอัปเดตสถานะและหมายเหตุเฉพาะแผนแก้ไขของ รพ.สต. ตนเองได้ (ยืนยันได้ครั้งเดียว)
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={claimingHospcode}
              onChange={(e) => setClaimingHospcode(e.target.value)}
              disabled={assigningUnit}
              aria-label="เลือกหน่วยบริการของฉัน"
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-900"
            >
              {DON_PHUT_UNITS.map((u) => (
                <option key={u.hospcode} value={u.hospcode}>
                  {u.name} ({u.hospcode})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={assigningUnit}
              onClick={() => void handleClaimUnit()}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] disabled:opacity-50 whitespace-nowrap"
            >
              {assigningUnit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              ยืนยันหน่วยบริการของฉัน
            </button>
          </div>
        </div>
      )}

      {!canEdit && unitHospcode && (
        <div className="bg-white border border-[#99F6E4] rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-700">
          <div className="flex items-center gap-2.5">
            <Building2 className="w-4 h-4 text-[#0F766E] shrink-0" />
            <span>
              สิทธิ์หน่วยบริการ: <strong className="text-slate-900">{assignedUnitMeta?.name || unitHospcode}</strong> — สามารถอัปเดตสถานะและหมายเหตุผลการดำเนินงานเฉพาะแผนของหน่วยตนเองได้ (หน่วยอื่นดูอย่างเดียว)
            </span>
          </div>
          <button
            type="button"
            onClick={() => setUnitFilter(unitFilter === unitHospcode ? 'all' : unitHospcode)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#0F766E] text-[#0F766E] font-medium hover:bg-[#F0FDFA] whitespace-nowrap self-start sm:self-auto"
          >
            <Eye className="w-3.5 h-3.5" />
            {unitFilter === unitHospcode ? 'แสดงทุกหน่วย' : 'กรองเฉพาะหน่วยฉัน'}
          </button>
        </div>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">รอดำเนินการ</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#B91C1C] mt-1">
            {stats.open}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">กำลังดำเนินการ</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#B45309] mt-1">
            {stats.inProgress}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">เสร็จสิ้นแล้ว</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#15803D] mt-1">
            {stats.done}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">เลยกำหนดส่ง</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {stats.overdue}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 col-span-2 lg:col-span-1">
          <div className="text-xs text-slate-500">เชื่อมปฏิทินแล้ว</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#0F766E] mt-1">
            {stats.linked}
          </div>
        </div>
      </div>

      {/* Auto-Pull Below-Target KPIs Panel (Admin Only) */}
      {canEdit && pullOpen && (
        <section className="bg-white border border-[#99F6E4] rounded-xl overflow-hidden">
          <div className="px-5 py-4 bg-[#F0FDFA] border-b border-[#CCFBF1] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#0F766E] flex items-center gap-2">
                <ClipboardPlus className="w-4 h-4" />
                ดึงตัวชี้วัดตกเกณฑ์จากข้อมูลล่าสุด ({latestSnapshot?.periodLabel || 'ยังไม่มีข้อมูล'})
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                เลือกได้สูงสุดครั้งละ 10 รายการ เพื่อสร้างแผนแก้ไขพร้อมลงกำหนดการในปฏิทินอัตโนมัติ
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPullOpen(false)}
              className="self-start sm:self-center p-1 text-slate-500 hover:text-slate-900 rounded"
              aria-label="ปิดหน้าต่างดึงรายการ"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={pullUnitFilter}
                onChange={(e) => setPullUnitFilter(e.target.value)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
              >
                <option value="all">ทุกหน่วยบริการ (7 แห่ง)</option>
                {DON_PHUT_UNITS.map((u) => (
                  <option key={u.hospcode} value={u.hospcode}>
                    {u.name}
                  </option>
                ))}
              </select>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pullIncludeWarn}
                  onChange={(e) => setPullIncludeWarn(e.target.checked)}
                  className="rounded border-slate-300 text-[#0F766E]"
                />
                รวมรายการกลุ่มเฝ้าระวัง (ใกล้เกณฑ์)
              </label>

              <button
                type="button"
                onClick={handleSelectTopCandidates}
                className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
              >
                เลือก 10 รายการเร่งด่วนสุด
              </button>
            </div>

            {!latestSnapshot ? (
              <div className="py-8 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-lg">
                ยังไม่มีชุดข้อมูล Snapshot ในปีงบประมาณนี้ กรุณาซิงค์ข้อมูลจาก HDC ก่อน
              </div>
            ) : visiblePullCandidates.length === 0 ? (
              <div className="py-8 text-center text-sm text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg">
                ยอดเยี่ยม! ไม่พบตัวชี้วัดตกเกณฑ์ในขอบเขตที่เลือก
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-80">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 sticky top-0 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2.5 w-10">เลือก</th>
                      <th className="px-3 py-2.5">หน่วยบริการ</th>
                      <th className="px-3 py-2.5">ตัวชี้วัด</th>
                      <th className="px-3 py-2.5 text-right">ผลงาน / เป้า</th>
                      <th className="px-3 py-2.5 text-right">ต้องเพิ่ม (คน)</th>
                      <th className="px-3 py-2.5">สถานะ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visiblePullCandidates.map((c) => {
                      const checked = selectedCandidateKeys.has(c.key);
                      return (
                        <tr
                          key={c.key}
                          className={`${c.alreadyTracked ? 'bg-slate-50 text-slate-400' : 'hover:bg-slate-50'}`}
                        >
                          <td className="px-3 py-2.5">
                            <input
                              type="checkbox"
                              disabled={c.alreadyTracked}
                              checked={checked}
                              onChange={() => toggleCandidate(c.key)}
                              className="rounded border-slate-300 text-[#0F766E] disabled:opacity-40"
                            />
                          </td>
                          <td className="px-3 py-2.5 font-medium text-slate-800 whitespace-nowrap">
                            {c.shortUnitName}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="text-slate-900">{c.kpiTitle}</div>
                            {c.alreadyTracked && (
                              <div className="text-[11px] text-[#0F766E] mt-0.5">
                                มีแผนแก้ไขที่กำลังติดตามอยู่แล้ว
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                            <span className={c.status === 'below' ? 'text-[#B91C1C] font-semibold' : 'text-[#B45309] font-semibold'}>
                              {formatThaiNumber(c.currentRate, 1)}{c.unitLabel}
                            </span>
                            <span className="text-slate-400"> / {c.targetPass}{c.unitLabel}</span>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                            {c.gapCount > 0 ? `+${formatThaiNumber(c.gapCount, 0)}` : '-'}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span
                              className={`inline-block px-2 py-0.5 rounded border text-[11px] font-medium ${
                                c.status === 'below'
                                  ? 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                                  : 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]'
                              }`}
                            >
                              {c.status === 'below' ? 'ต่ำกว่าเกณฑ์' : 'เฝ้าระวัง'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Batch options */}
            <div className="pt-2 border-t border-slate-100 flex flex-col lg:flex-row lg:items-end gap-3 justify-between">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
                <label className="block text-xs">
                  <span className="text-slate-600 font-medium">วันครบกำหนดติดตาม</span>
                  <input
                    type="date"
                    value={batchDueDate}
                    onChange={(e) => setBatchDueDate(e.target.value)}
                    className="mt-1 w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs"
                  />
                </label>
                <label className="block text-xs">
                  <span className="text-slate-600 font-medium">ผู้รับผิดชอบ (ไม่ระบุจะใส่ตามหน่วย)</span>
                  <input
                    type="text"
                    value={batchOwnerName}
                    onChange={(e) => setBatchOwnerName(e.target.value)}
                    maxLength={120}
                    placeholder="เช่น นส.สมใจ งาน NCDs"
                    className="mt-1 w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs"
                  />
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700 pt-5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={batchLinkCalendar}
                    onChange={(e) => setBatchLinkCalendar(e.target.checked)}
                    className="rounded border-slate-300 text-[#0F766E]"
                  />
                  สร้างกำหนดการในปฏิทินอัตโนมัติ
                </label>
              </div>

              <button
                type="button"
                disabled={creatingBatch || selectedCandidateKeys.size === 0}
                onClick={() => void handleCreateBatch()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] disabled:opacity-50 whitespace-nowrap"
              >
                {creatingBatch ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                สร้างแผนแก้ไขที่เลือก ({selectedCandidateKeys.size})
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Filters Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center gap-3 justify-between">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหาหน่วยบริการ / ตัวชี้วัด / แผนงาน"
              className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F766E]"
            />
          </div>

          <select
            value={unitFilter}
            onChange={(e) => setUnitFilter(e.target.value)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
          >
            <option value="all">ทุกหน่วยบริการ (7 แห่ง)</option>
            {DON_PHUT_UNITS.map((u) => (
              <option key={u.hospcode} value={u.hospcode}>
                {u.shortName}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | ActionPlanStatus)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
          >
            <option value="all">ทุกสถานะ</option>
            <option value="active">งานที่ยังเปิดอยู่ (รอ+กำลังทำ)</option>
            <option value="open">รอดำเนินการ</option>
            <option value="in_progress">กำลังดำเนินการ</option>
            <option value="done">เสร็จสิ้น</option>
            <option value="cancelled">ยกเลิก</option>
          </select>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as 'all' | ActionPlanPriority)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
          >
            <option value="all">ทุกระดับความเร่งด่วน</option>
            <option value="high">เร่งด่วนมาก</option>
            <option value="medium">ปานกลาง</option>
            <option value="low">ติดตามปกติ</option>
          </select>
        </div>

        {canEdit && (
          <button
            type="button"
            disabled={sendingTelegram || activePlansForTelegram.length === 0}
            onClick={() => void handleSendTelegramPlans(activePlansForTelegram)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 border border-slate-300 bg-white text-slate-800 text-xs font-medium rounded-lg hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            {sendingTelegram ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5 text-[#0F766E]" />
            )}
            ส่งสรุปงานค้างเข้า Telegram ({activePlansForTelegram.length})
          </button>
        )}
      </div>

      {/* Action Plan Cards / List */}
      {filteredPlans.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <div className="inline-flex p-3 rounded-xl bg-slate-50 text-slate-400">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <div className="text-sm font-semibold text-slate-900">
            ยังไม่มีแผนแก้ไขตัวชี้วัดตามตัวกรองนี้
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {canEdit
              ? 'กด "ดึงตัวชี้วัดตกเกณฑ์" เพื่อนำรายการที่ต่ำกว่าเกณฑ์จากทั้ง 7 หน่วยบริการมาสร้างงานและเชื่อมปฏิทินอัตโนมัติได้ทันที'
              : 'ยังไม่มีรายการแผนแก้ไขที่ถูกบันทึกไว้ในปีงบประมาณนี้'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredPlans.map((plan) => {
            const pMeta = ACTION_PLAN_PRIORITY_META[plan.priority];
            const sMeta = ACTION_PLAN_STATUS_META[plan.status];
            const days = getDaysUntilEvent(plan.dueDate, todayIso);
            const isActive = plan.status === 'open' || plan.status === 'in_progress';
            const isOverdue = isActive && days < 0;
            const isBusy = busyPlanId === plan.id;

            return (
              <article
                key={plan.id}
                className={`bg-white border rounded-xl p-4 sm:p-5 transition-colors ${
                  isOverdue ? 'border-[#FECACA]' : 'border-slate-200'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-start gap-4 justify-between">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-block px-2 py-0.5 text-[11px] font-medium rounded border ${pMeta.bgClass} ${pMeta.borderClass} ${pMeta.textClass}`}
                      >
                        {pMeta.label}
                      </span>
                      <span
                        className={`inline-block px-2 py-0.5 text-[11px] font-medium rounded border ${sMeta.bgClass} ${sMeta.borderClass} ${sMeta.textClass}`}
                      >
                        {sMeta.label}
                      </span>
                      <span className="text-xs font-semibold text-slate-800">{plan.unitName}</span>
                      <span className="text-xs text-slate-400">· ปีงบฯ {plan.fiscalYear}</span>
                    </div>

                    <h3 className="text-sm sm:text-base font-semibold text-slate-900 leading-snug">
                      {plan.title}
                    </h3>

                    <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                      <span>
                        ตัวชี้วัด: <strong className="text-slate-800">{plan.kpiTitle}</strong>
                      </span>
                      <span className="font-mono tabular-nums">
                        ผลงาน{' '}
                        <strong className="text-[#B91C1C]">
                          {formatThaiNumber(plan.currentRate, 1)}{plan.unitLabel || '%'}
                        </strong>{' '}
                        / เป้า {plan.targetPass}{plan.unitLabel || '%'}
                        {plan.gapCount > 0 ? ` (ขาด ${formatThaiNumber(plan.gapCount, 0)} ราย)` : ''}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-500">
                      <span className={`inline-flex items-center gap-1 ${isOverdue ? 'text-[#B91C1C] font-semibold' : ''}`}>
                        {isOverdue ? (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        ) : (
                          <Clock className="w-3.5 h-3.5" />
                        )}
                        กำหนดส่ง {formatThaiDate(plan.dueDate)}
                        {isActive ? ` (${formatCountdownTh(plan.dueDate, todayIso)})` : ''}
                      </span>
                      {plan.ownerName && <span>ผู้รับผิดชอบ: {plan.ownerName}</span>}
                      {plan.linkedEventId && (
                        <button
                          type="button"
                          onClick={onNavigateCalendar}
                          className="inline-flex items-center gap-1 text-[#0F766E] font-medium hover:underline"
                        >
                          <CalendarCheck2 className="w-3.5 h-3.5" />
                          เชื่อมปฏิทินแล้ว (คลิกดู)
                        </button>
                      )}
                    </div>

                    {plan.notes && (
                      <p className="text-xs text-slate-500 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">
                        {plan.notes}
                      </p>
                    )}
                  </div>

                  {/* Action Controls (Admin Full vs Assigned Unit Officer Status/Notes) */}
                  {canEdit ? (
                    <div className="flex flex-wrap lg:flex-col items-center lg:items-end gap-2 shrink-0">
                      <select
                        disabled={isBusy}
                        value={plan.status}
                        onChange={(e) =>
                          void handleQuickStatusChange(plan, e.target.value as ActionPlanStatus)
                        }
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 font-medium disabled:opacity-50"
                        aria-label="เปลี่ยนสถานะแผนแก้ไข"
                      >
                        <option value="open">รอดำเนินการ</option>
                        <option value="in_progress">กำลังดำเนินการ</option>
                        <option value="done">เสร็จสิ้น</option>
                        <option value="cancelled">ยกเลิก</option>
                      </select>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={sendingPlanId === plan.id}
                          onClick={() => void handleSendTelegramPlans([plan], plan.id)}
                          title="ส่งติดตามงานนี้เข้า Telegram"
                          className="p-1.5 border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50 hover:text-[#0F766E] disabled:opacity-50"
                        >
                          {sendingPlanId === plan.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Send className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(plan)}
                          title="แก้ไขแผนงาน"
                          className="p-1.5 border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeletePlan(plan)}
                          title="ลบแผนงาน"
                          className="p-1.5 border border-slate-200 rounded-lg text-slate-600 hover:bg-[#FEF2F2] hover:text-[#B91C1C]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ) : unitHospcode && plan.hospcode === unitHospcode && plan.status !== 'cancelled' ? (
                    <div className="flex flex-wrap lg:flex-col items-center lg:items-end gap-2 shrink-0">
                      <select
                        disabled={isBusy}
                        value={plan.status}
                        onChange={(e) =>
                          void handleOfficerQuickStatusChange(plan, e.target.value as ActionPlanStatus)
                        }
                        className="px-2.5 py-1.5 text-xs border border-[#0F766E] rounded-lg bg-[#F0FDFA] text-[#0F766E] font-medium disabled:opacity-50"
                        aria-label="อัปเดตสถานะงานของหน่วย"
                      >
                        <option value="open">รอดำเนินการ</option>
                        <option value="in_progress">กำลังดำเนินการ</option>
                        <option value="done">เสร็จสิ้น</option>
                      </select>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openOfficerProgressModal(plan)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 bg-white text-slate-800 text-xs font-medium rounded-lg hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                      >
                        <Pencil className="w-3.5 h-3.5 text-[#0F766E]" />
                        อัปเดตผล / หมายเหตุ
                      </button>
                    </div>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      {canEdit && modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                {editingPlan ? 'แก้ไขแผนแก้ไขตัวชี้วัด' : 'เพิ่มแผนแก้ไขตัวชี้วัดรายหน่วยบริการ'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="ปิดหน้าต่าง"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveForm(e)} className="p-5 space-y-4">
              {!editingPlan && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block text-xs">
                    <span className="font-medium text-slate-700">หน่วยบริการ</span>
                    <select
                      value={form.hospcode}
                      onChange={(e) => setForm((f) => ({ ...f, hospcode: e.target.value }))}
                      className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-xs"
                    >
                      {DON_PHUT_UNITS.map((u) => (
                        <option key={u.hospcode} value={u.hospcode}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs">
                    <span className="font-medium text-slate-700">ตัวชี้วัด</span>
                    <select
                      value={form.kpiCode}
                      onChange={(e) => setForm((f) => ({ ...f, kpiCode: e.target.value }))}
                      className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-xs"
                    >
                      {kpis.map((k) => (
                        <option key={k.code} value={k.code}>
                          {k.shortLabel}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}

              {!editingPlan && latestSnapshot && (
                <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-700 flex flex-wrap justify-between gap-2">
                  <span>ผลงานล่าสุด: <strong>{selectedFormPreview.currentRate}{selectedFormPreview.unitLabel}</strong> (เป้า {selectedFormPreview.targetPass}{selectedFormPreview.unitLabel})</span>
                  {selectedFormPreview.gapCount > 0 && (
                    <span className="text-[#B91C1C] font-semibold">
                      ขาด {formatThaiNumber(selectedFormPreview.gapCount, 0)} ราย
                    </span>
                  )}
                </div>
              )}

              <label className="block text-xs">
                <span className="font-medium text-slate-700">ชื่องาน / มาตรการแก้ไข *</span>
                <input
                  type="text"
                  required
                  maxLength={180}
                  value={form.title}
                  onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                  placeholder="เช่น ลงพื้นที่คัดกรอง DM เชิงรุก หมู่ 3 และหมู่ 5"
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs">
                  <span className="font-medium text-slate-700">ผู้รับผิดชอบ</span>
                  <input
                    type="text"
                    maxLength={120}
                    value={form.ownerName}
                    onChange={(e) => setForm((f) => ({ ...f, ownerName: e.target.value }))}
                    placeholder="เช่น จนท.งาน NCDs ประจำ รพ.สต."
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                  />
                </label>
                <label className="block text-xs">
                  <span className="font-medium text-slate-700">วันครบกำหนด *</span>
                  <input
                    type="date"
                    required
                    value={form.dueDate}
                    onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value }))}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs">
                  <span className="font-medium text-slate-700">ระดับความเร่งด่วน</span>
                  <select
                    value={form.priority}
                    onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value as ActionPlanPriority }))}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-xs"
                  >
                    <option value="high">เร่งด่วนมาก</option>
                    <option value="medium">ปานกลาง</option>
                    <option value="low">ติดตามปกติ</option>
                  </select>
                </label>
                <label className="block text-xs">
                  <span className="font-medium text-slate-700">สถานะ</span>
                  <select
                    value={form.status}
                    onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as ActionPlanStatus }))}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-xs"
                  >
                    <option value="open">รอดำเนินการ</option>
                    <option value="in_progress">กำลังดำเนินการ</option>
                    <option value="done">เสร็จสิ้น</option>
                    <option value="cancelled">ยกเลิก</option>
                  </select>
                </label>
              </div>

              <label className="block text-xs">
                <span className="font-medium text-slate-700">รายละเอียดเพิ่มเติม / ปัญหาอุปสรรค</span>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                />
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-700 bg-[#F0FDFA] border border-[#CCFBF1] rounded-lg px-3 py-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.linkToCalendar}
                  onChange={(e) => setForm((f) => ({ ...f, linkToCalendar: e.target.checked }))}
                  className="rounded border-slate-300 text-[#0F766E]"
                />
                <span>
                  {editingPlan?.linkedEventId
                    ? 'อัปเดตกำหนดการในปฏิทินที่เชื่อมไว้โดยอัตโนมัติ'
                    : 'สร้างกำหนดการในหน้า "ปฏิทิน & กำหนดส่งรายงาน" โดยอัตโนมัติ'}
                </span>
              </label>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 text-xs font-medium text-slate-700 rounded-lg hover:bg-slate-50"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] disabled:opacity-50"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {editingPlan ? 'บันทึกการแก้ไข' : 'สร้างแผนแก้ไข'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal (No window.confirm) */}
      {canEdit && confirmDeletePlan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900">ยืนยันการลบแผนแก้ไข</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              ต้องการลบแผน <strong>"{confirmDeletePlan.title}"</strong> ของ {confirmDeletePlan.unitName} หรือไม่?
              {confirmDeletePlan.linkedEventId && ' ระบบจะลบกำหนดการในปฏิทินที่เชื่อมไว้ด้วย'}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeletePlan(null)}
                className="px-3.5 py-1.5 border border-slate-300 text-xs font-medium text-slate-700 rounded-lg hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={busyPlanId === confirmDeletePlan.id}
                onClick={() => void handleDeleteConfirmed()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#DC2626] text-white text-xs font-medium rounded-lg hover:bg-[#B91C1C] disabled:opacity-50"
              >
                {busyPlanId === confirmDeletePlan.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                ยืนยันลบ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Officer Status & Notes Update Modal */}
      {!canEdit && officerPlan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">อัปเดตผลการดำเนินงานหน่วยบริการ</h2>
                <p className="text-xs text-slate-500 mt-0.5">{officerPlan.unitName}</p>
              </div>
              <button
                type="button"
                onClick={() => setOfficerPlan(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="ปิดหน้าต่าง"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveOfficerProgress(e)} className="p-5 space-y-4">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1">
                <div className="font-semibold text-slate-900">{officerPlan.title}</div>
                <div className="text-slate-600">ตัวชี้วัด: {officerPlan.kpiTitle}</div>
              </div>

              <label className="block text-xs">
                <span className="font-medium text-slate-700">สถานะการดำเนินงาน *</span>
                <select
                  value={officerStatus}
                  onChange={(e) => setOfficerStatus(e.target.value as ActionPlanStatus)}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-xs"
                >
                  <option value="open">รอดำเนินการ</option>
                  <option value="in_progress">กำลังดำเนินการ</option>
                  <option value="done">เสร็จสิ้นแล้ว</option>
                </select>
              </label>

              <label className="block text-xs">
                <span className="font-medium text-slate-700">หมายเหตุความก้าวหน้า / ผลการลงพื้นที่ / ปัญหาอุปสรรค</span>
                <textarea
                  rows={4}
                  maxLength={500}
                  value={officerNotes}
                  onChange={(e) => setOfficerNotes(e.target.value)}
                  placeholder="ระบุความคืบหน้า เช่น ลงคัดกรองเพิ่มแล้ว 35 ราย เหลือนัดตรวจซ้ำสัปดาห์หน้า"
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                />
              </label>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setOfficerPlan(null)}
                  className="px-4 py-2 border border-slate-300 text-xs font-medium text-slate-700 rounded-lg hover:bg-slate-50"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={savingOfficer}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] disabled:opacity-50"
                >
                  {savingOfficer && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  บันทึกผลการดำเนินงาน
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
