import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightCircle,
  CheckCircle2,
  Eye,
  GitCompareArrows,
  Loader2,
  Pencil,
  Plus,
  Presentation,
  Trash2,
  X,
} from 'lucide-react';
import { MeetingProgressView } from './MeetingProgressView';
import {
  convertResolutionToActionPlan,
  createMeetingMinute,
  deleteMeetingMinute,
  updateMeetingMinute,
} from '../lib/firestore-service';
import {
  analyzeDataQuality,
  computeKpiGapInfo,
  DON_PHUT_UNITS,
  formatThaiDate,
  getLocalTodayIso,
  type ActionPlanRecord,
  type AppSettingRecord,
  type KpiTargetRecord,
  type MeetingMinuteRecord,
  type MeetingMinuteStatus,
  type MeetingResolutionItem,
  type NcdSnapshotRecord,
} from '../lib/ncd-domain';

interface Props {
  uid: string;
  canEdit: boolean;
  kpis: KpiTargetRecord[];
  latestSnapshot: NcdSnapshotRecord | null;
  prevSnapshot: NcdSnapshotRecord | null;
  allSnapshots?: NcdSnapshotRecord[];
  actionPlans?: ActionPlanRecord[];
  meetingMinutes: MeetingMinuteRecord[];
  settings: AppSettingRecord | null;
  selectedFiscalYear: string;
  onOpenPresentation: () => void;
  onNavigateActions: () => void;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error', message: string) => void;
}

function defaultDueIso(days = 14): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const MeetingMinutesView: React.FC<Props> = ({
  uid,
  canEdit,
  kpis,
  latestSnapshot,
  prevSnapshot,
  allSnapshots = [],
  actionPlans = [],
  meetingMinutes,
  settings,
  selectedFiscalYear,
  onOpenPresentation,
  onNavigateActions,
  onRefresh,
  onToast,
}) => {
  const todayIso = getLocalTodayIso();
  const dataIssues = useMemo(
    () => analyzeDataQuality(kpis, latestSnapshot, prevSnapshot),
    [kpis, latestSnapshot, prevSnapshot]
  );

  const [issuesExpanded, setIssuesExpanded] = useState(false);
  const [compareMinute, setCompareMinute] = useState<MeetingMinuteRecord | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingMinute, setEditingMinute] = useState<MeetingMinuteRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [convertingKey, setConvertingKey] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<MeetingMinuteRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [meetingDate, setMeetingDate] = useState(todayIso);
  const [title, setTitle] = useState('');
  const [chairperson, setChairperson] = useState('');
  const [location, setLocation] = useState('ห้องประชุมใหญ่ รพ.ดอนพุด');
  const [attendees, setAttendees] = useState('');
  const [summary, setSummary] = useState('');
  const [status, setStatus] = useState<MeetingMinuteStatus>('draft');
  const [resolutions, setResolutions] = useState<MeetingResolutionItem[]>([]);

  const emptyResolution = (): MeetingResolutionItem => ({
    id: `res_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    text: '',
    hospcode: DON_PHUT_UNITS[0].hospcode,
    unitName: DON_PHUT_UNITS[0].shortName,
    kpiCode: kpis[0]?.code || 'dm_screen',
    ownerName: '',
    dueDate: defaultDueIso(14),
  });

  const openCreateModal = () => {
    setEditingMinute(null);
    setMeetingDate(todayIso);
    setTitle('ประชุม คปสอ. ดอนพุด ประจำเดือน');
    setChairperson('');
    setLocation('ห้องประชุมใหญ่ รพ.ดอนพุด');
    setAttendees('ผู้บริหารและผู้รับผิดชอบงาน NCDs ทั้ง 7 หน่วยบริการ');
    setSummary('');
    setStatus('draft');
    setResolutions([emptyResolution()]);
    setModalOpen(true);
  };

  const openEditModal = (m: MeetingMinuteRecord) => {
    setEditingMinute(m);
    setMeetingDate(m.meetingDate);
    setTitle(m.title);
    setChairperson(m.chairperson || '');
    setLocation(m.location || '');
    setAttendees(m.attendees || '');
    setSummary(m.summary);
    setStatus(m.status);
    setResolutions(m.resolutions.length > 0 ? m.resolutions.map((r) => ({ ...r })) : []);
    setModalOpen(true);
  };

  const updateResolutionField = (
    idx: number,
    patch: Partial<MeetingResolutionItem>
  ) => {
    setResolutions((prev) =>
      prev.map((r, i) => {
        if (i !== idx) return r;
        const next = { ...r, ...patch };
        if (patch.hospcode) {
          const u = DON_PHUT_UNITS.find((d) => d.hospcode === patch.hospcode);
          if (u) next.unitName = u.shortName;
        }
        return next;
      })
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    if (!title.trim()) {
      onToast('error', 'กรุณาระบุหัวข้อการประชุม');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(meetingDate)) {
      onToast('error', 'กรุณาระบุวันที่ประชุมรูปแบบ YYYY-MM-DD');
      return;
    }

    const cleanedResolutions = resolutions
      .filter((r) => r.text.trim().length > 0)
      .slice(0, 15)
      .map((r) => ({
        ...r,
        text: r.text.trim().slice(0, 180),
        ownerName: r.ownerName.trim().slice(0, 120),
        dueDate: /^\d{4}-\d{2}-\d{2}$/.test(r.dueDate) ? r.dueDate : defaultDueIso(14),
      }));

    setSaving(true);
    try {
      const fiscalYear =
        selectedFiscalYear !== 'all'
          ? selectedFiscalYear
          : latestSnapshot?.fiscalYear || settings?.fiscalYear || '2569';
      if (editingMinute) {
        await updateMeetingMinute(editingMinute.id, {
          meetingDate,
          title: title.trim(),
          fiscalYear,
          chairperson,
          location,
          attendees,
          summary,
          resolutions: cleanedResolutions,
          status,
        });
        onToast('success', 'บันทึกการแก้ไขมติที่ประชุมเรียบร้อย');
      } else {
        await createMeetingMinute(uid, {
          meetingDate,
          title: title.trim(),
          fiscalYear,
          chairperson,
          location,
          attendees,
          summary,
          resolutions: cleanedResolutions,
          status,
        });
        onToast('success', 'บันทึกมติที่ประชุม คปสอ. เรียบร้อย');
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'บันทึกมติที่ประชุมไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  const handleConvertToPlan = async (
    minute: MeetingMinuteRecord,
    res: MeetingResolutionItem
  ) => {
    if (!canEdit || res.linkedPlanId) return;
    const key = `${minute.id}_${res.id}`;
    setConvertingKey(key);
    try {
      const kpi = kpis.find((k) => k.code === res.kpiCode);
      const snapUnit = latestSnapshot?.unitSummaries.find((u) => u.hospcode === res.hospcode);
      const metric = snapUnit?.metrics[res.kpiCode];
      const gap = metric && kpi ? computeKpiGapInfo(metric, kpi) : null;

      await convertResolutionToActionPlan(
        uid,
        minute,
        res,
        {
          titleTh: kpi?.titleTh || res.kpiCode,
          group: kpi?.group,
          currentRate: metric ? Number(metric.rate.toFixed(2)) : 0,
          targetPass: kpi?.targetPass ?? 0,
          gapCount: Math.max(0, Math.round(gap?.neededCount ?? 0)),
          direction: kpi?.direction || 'higher_better',
          unitLabel: kpi?.unit || '%',
        },
        true
      );
      await onRefresh();
      onToast('success', 'สร้างแผนแก้ไขตกเกณฑ์และลงกำหนดการในปฏิทินอัตโนมัติเรียบร้อย');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถสร้างแผนแก้ไขจากมติได้');
    } finally {
      setConvertingKey(null);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!canEdit || !confirmDelete) return;
    setDeleting(true);
    try {
      await deleteMeetingMinute(confirmDelete.id);
      setConfirmDelete(null);
      await onRefresh();
      onToast('success', 'ลบบันทึกมติที่ประชุมเรียบร้อย');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ลบบันทึกไม่สำเร็จ');
    } finally {
      setDeleting(false);
    }
  };

  const criticalCount = dataIssues.filter((i) => i.severity === 'critical').length;

  const fallbackSnapshots =
    allSnapshots.length > 0
      ? allSnapshots
      : [latestSnapshot, prevSnapshot].filter((x): x is NcdSnapshotRecord => Boolean(x));

  if (compareMinute) {
    return (
      <MeetingProgressView
        minute={compareMinute}
        allSnapshots={fallbackSnapshots}
        kpis={kpis}
        actionPlans={actionPlans}
        onBack={() => setCompareMinute(null)}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            มติที่ประชุม คปสอ. ดอนพุด & ข้อสั่งการ
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            บันทึกข้อสรุปการประชุมและแปลงมติเป็น “แผนแก้ไขตกเกณฑ์ + ปฏิทิน” ได้ในคลิกเดียว พร้อมแนบในรายงาน PDF
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {meetingMinutes.length > 0 && fallbackSnapshots.length > 0 && (
            <button
              type="button"
              onClick={() => setCompareMinute(meetingMinutes[0])}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 bg-white text-slate-800 text-xs font-medium rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              <GitCompareArrows className="w-4 h-4 text-[#0F766E]" />
              เทียบก่อน–หลังประชุมล่าสุด
            </button>
          )}
          <button
            type="button"
            onClick={onOpenPresentation}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#0F766E] bg-[#F0FDFA] text-[#0F766E] text-xs font-medium rounded-lg hover:bg-[#CCFBF1] whitespace-nowrap"
          >
            <Presentation className="w-4 h-4" />
            เปิดโหมดนำเสนอ
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              บันทึกมติใหม่
            </button>
          )}
        </div>
      </div>

      {!canEdit && (
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex items-center gap-2.5 text-sm text-slate-700">
          <Eye className="w-4 h-4 text-[#0F766E] shrink-0" />
          <span>โหมดทีมงาน (ดูอย่างเดียว) — สามารถเปิดอ่านมติที่ประชุมและโหมดนำเสนอได้</span>
        </div>
      )}

      {/* Data Quality Audit Card */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm">
            {dataIssues.length > 0 ? (
              <AlertTriangle className={`w-4 h-4 shrink-0 ${criticalCount > 0 ? 'text-[#B91C1C]' : 'text-[#B45309]'}`} />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0" />
            )}
            <span className="font-semibold text-slate-900">
              ตรวจสอบความสมบูรณ์ข้อมูลราย รพ.สต.
            </span>
            <span className="text-xs text-slate-500">
              {dataIssues.length === 0
                ? 'ครบถ้วนทั้ง 7 หน่วยบริการ ไม่พบความผิดปกติ'
                : `พบ ${dataIssues.length} รายการ (เร่งด่วน ${criticalCount} รายการ)`}
            </span>
          </div>
          {dataIssues.length > 0 && (
            <button
              type="button"
              onClick={() => setIssuesExpanded((v) => !v)}
              className="text-xs font-medium text-[#0F766E] hover:underline"
            >
              {issuesExpanded ? 'ซ่อนรายละเอียด' : 'ดูรายละเอียด'}
            </button>
          )}
        </div>
        {issuesExpanded && dataIssues.length > 0 && (
          <div className="border-t border-slate-100 px-5 py-3 space-y-2 max-h-64 overflow-y-auto bg-slate-50/50">
            {dataIssues.map((issue) => (
              <div
                key={issue.id}
                className={`text-xs border rounded-lg px-3 py-2 ${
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
      </section>

      {/* Minutes List */}
      {meetingMinutes.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <div className="text-sm font-semibold text-slate-900">ยังไม่มีบันทึกมติที่ประชุม</div>
          <p className="text-xs text-slate-500">
            {canEdit
              ? 'กด “บันทึกมติใหม่” เพื่อเก็บสรุปประชุมและสร้างแผนแก้ไขจากข้อสั่งการได้ทันที'
              : 'ยังไม่มีมติที่ประชุมในปีงบประมาณที่เลือก'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {meetingMinutes.map((m) => (
            <article key={m.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-100 pb-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`px-2 py-0.5 rounded border font-medium ${
                        m.status === 'approved'
                          ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                          : 'bg-slate-50 border-slate-200 text-slate-600'
                      }`}
                    >
                      {m.status === 'approved' ? 'รับรองมติแล้ว' : 'ร่างบันทึก'}
                    </span>
                    <span className="text-slate-500 font-mono">{formatThaiDate(m.meetingDate)}</span>
                    <span className="text-slate-400">· ปีงบฯ {m.fiscalYear}</span>
                  </div>
                  <h2 className="text-base font-bold text-slate-900">{m.title}</h2>
                  <div className="text-xs text-slate-500">
                    {m.chairperson ? `ประธาน: ${m.chairperson}` : ''}
                    {m.chairperson && m.location ? ' · ' : ''}
                    {m.location || ''}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {fallbackSnapshots.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setCompareMinute(m)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-[#0F766E]/40 bg-[#F0FDFA] rounded-lg text-[#0F766E] text-xs font-medium hover:bg-[#CCFBF1] whitespace-nowrap"
                    >
                      <GitCompareArrows className="w-3.5 h-3.5" />
                      เทียบผลก่อน–หลัง
                    </button>
                  )}
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        onClick={() => openEditModal(m)}
                        className="p-1.5 border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50"
                        title="แก้ไข"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(m)}
                        className="p-1.5 border border-slate-200 rounded-lg text-slate-600 hover:bg-[#FEF2F2] hover:text-[#B91C1C]"
                        title="ลบ"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              {m.summary && (
                <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">{m.summary}</p>
              )}

              {m.resolutions.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-600">
                    มติและข้อสั่งการ ({m.resolutions.length} ข้อ)
                  </div>
                  {m.resolutions.map((res, idx) => {
                    const key = `${m.id}_${res.id}`;
                    const busy = convertingKey === key;
                    return (
                      <div
                        key={res.id}
                        className="border border-slate-200 rounded-lg p-3 flex flex-col md:flex-row md:items-center justify-between gap-3 bg-slate-50/40"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-sm font-medium text-slate-900">
                            {idx + 1}. {res.text}
                          </div>
                          <div className="text-xs text-slate-500">
                            หน่วย: {res.unitName} · ผู้ติดตาม: {res.ownerName || '-'} · กำหนด {formatThaiDate(res.dueDate)}
                          </div>
                        </div>

                        {res.linkedPlanId ? (
                          <button
                            type="button"
                            onClick={onNavigateActions}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] hover:underline whitespace-nowrap shrink-0"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            ดูในแผนแก้ไขแล้ว
                          </button>
                        ) : canEdit ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleConvertToPlan(m, res)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#0F766E] bg-white text-[#0F766E] text-xs font-medium rounded-lg hover:bg-[#F0FDFA] disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            {busy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <ArrowRightCircle className="w-3.5 h-3.5" />
                            )}
                            สร้างแผนแก้ไข + ปฏิทิน
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      {/* Create / Edit Modal */}
      {canEdit && modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white">
              <h2 className="text-base font-bold text-slate-900">
                {editingMinute ? 'แก้ไขบันทึกมติที่ประชุม' : 'บันทึกมติที่ประชุม คปสอ.'}
              </h2>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSave(e)} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block text-xs sm:col-span-2">
                  <span className="font-medium text-slate-700">หัวข้อการประชุม *</span>
                  <input
                    type="text"
                    required
                    maxLength={180}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                  />
                </label>
                <label className="block text-xs">
                  <span className="font-medium text-slate-700">วันที่ประชุม *</span>
                  <input
                    type="date"
                    required
                    value={meetingDate}
                    onChange={(e) => setMeetingDate(e.target.value)}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block text-xs">
                  <span className="font-medium text-slate-700">ประธานที่ประชุม</span>
                  <input
                    type="text"
                    maxLength={120}
                    value={chairperson}
                    onChange={(e) => setChairperson(e.target.value)}
                    placeholder="เช่น ผอ.รพ.ดอนพุด"
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                  />
                </label>
                <label className="block text-xs">
                  <span className="font-medium text-slate-700">สถานที่</span>
                  <input
                    type="text"
                    maxLength={160}
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                  />
                </label>
                <label className="block text-xs">
                  <span className="font-medium text-slate-700">สถานะบันทึก</span>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as MeetingMinuteStatus)}
                    className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-xs"
                  >
                    <option value="draft">ร่างบันทึก</option>
                    <option value="approved">รับรองมติแล้ว</option>
                  </select>
                </label>
              </div>

              <label className="block text-xs">
                <span className="font-medium text-slate-700">ผู้เข้าร่วมประชุม</span>
                <input
                  type="text"
                  maxLength={300}
                  value={attendees}
                  onChange={(e) => setAttendees(e.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                />
              </label>

              <label className="block text-xs">
                <span className="font-medium text-slate-700">สรุปสาระสำคัญของการประชุม</span>
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                />
              </label>

              <div className="space-y-3 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">
                    มติและข้อสั่งการ ({resolutions.length}/15)
                  </span>
                  {resolutions.length < 15 && (
                    <button
                      type="button"
                      onClick={() => setResolutions((prev) => [...prev, emptyResolution()])}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] hover:underline"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      เพิ่มข้อสั่งการ
                    </button>
                  )}
                </div>

                {resolutions.map((res, idx) => (
                  <div key={res.id} className="border border-slate-200 rounded-lg p-3 space-y-2 bg-slate-50/50">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-500">{idx + 1}.</span>
                      <input
                        type="text"
                        maxLength={180}
                        value={res.text}
                        onChange={(e) => updateResolutionField(idx, { text: e.target.value })}
                        placeholder="รายละเอียดมติ/งานที่ต้องดำเนินการ"
                        className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                      />
                      <button
                        type="button"
                        onClick={() => setResolutions((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1 text-slate-400 hover:text-[#B91C1C]"
                        aria-label="ลบข้อสั่งการ"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pl-5">
                      <select
                        value={res.hospcode}
                        onChange={(e) => updateResolutionField(idx, { hospcode: e.target.value })}
                        className="px-2 py-1 border border-slate-300 rounded bg-white text-[11px]"
                      >
                        {DON_PHUT_UNITS.map((u) => (
                          <option key={u.hospcode} value={u.hospcode}>
                            {u.shortName}
                          </option>
                        ))}
                      </select>
                      <select
                        value={res.kpiCode}
                        onChange={(e) => updateResolutionField(idx, { kpiCode: e.target.value })}
                        className="px-2 py-1 border border-slate-300 rounded bg-white text-[11px]"
                      >
                        {kpis.map((k) => (
                          <option key={k.code} value={k.code}>
                            {k.shortLabel}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        maxLength={120}
                        value={res.ownerName}
                        onChange={(e) => updateResolutionField(idx, { ownerName: e.target.value })}
                        placeholder="ผู้รับผิดชอบ"
                        className="px-2 py-1 border border-slate-300 rounded bg-white text-[11px]"
                      />
                      <input
                        type="date"
                        value={res.dueDate}
                        onChange={(e) => updateResolutionField(idx, { dueDate: e.target.value })}
                        className="px-2 py-1 border border-slate-300 rounded bg-white text-[11px]"
                      />
                    </div>
                  </div>
                ))}
              </div>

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
                  บันทึกมติ
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {canEdit && confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900">ยืนยันการลบบันทึกมติ</h3>
            <p className="text-xs text-slate-600">
              ต้องการลบ <strong>"{confirmDelete.title}"</strong> ({formatThaiDate(confirmDelete.meetingDate)}) หรือไม่?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-3.5 py-1.5 border border-slate-300 text-xs font-medium text-slate-700 rounded-lg hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleDeleteConfirm()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#DC2626] text-white text-xs font-medium rounded-lg hover:bg-[#B91C1C] disabled:opacity-50"
              >
                {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                ยืนยันลบ
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
