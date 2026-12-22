import React, { useMemo, useState } from 'react';
import {
  Bell,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  MapPin,
  Pencil,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { getAuthHeader } from '../lib/firebase';
import { formatApiUnavailableError, safeReadJson } from '../lib/hdc-client';
import {
  createCalendarEvent,
  createCalendarEventsBatch,
  deleteCalendarEvent,
  updateCalendarEvent,
} from '../lib/firestore-service';
import {
  buildCalendarReminderTelegramMessage,
  buildMonthlyStandardEvents,
  CALENDAR_CATEGORY_META,
  formatCountdownTh,
  formatThaiDate,
  getDaysUntilEvent,
  getLocalTodayIso,
  isEventDueSoon,
  type AppSettingRecord,
  type CalendarEventCategory,
  type CalendarEventRecord,
  type CalendarEventStatus,
} from '../lib/ncd-domain';

interface Props {
  uid: string;
  canEdit?: boolean;
  events: CalendarEventRecord[];
  settings: AppSettingRecord | null;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error', message: string) => void;
}

const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

const WEEKDAYS_TH = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];

interface EventFormState {
  title: string;
  category: CalendarEventCategory;
  eventDate: string;
  eventTime: string;
  location: string;
  responsibleUnit: string;
  remindDaysBefore: string;
  status: CalendarEventStatus;
  notes: string;
}

const emptyForm = (defaultDate: string): EventFormState => ({
  title: '',
  category: 'meeting',
  eventDate: defaultDate,
  eventTime: '09:00',
  location: 'ห้องประชุม รพ.ดอนพุด',
  responsibleUnit: 'ทุกหน่วยบริการ (7 แห่ง)',
  remindDaysBefore: '3',
  status: 'upcoming',
  notes: '',
});

export const CalendarScheduleView: React.FC<Props> = ({
  uid,
  canEdit = true,
  events,
  settings,
  onRefresh,
  onToast,
}) => {
  const todayIso = getLocalTodayIso();
  const todayParts = todayIso.split('-').map(Number);

  const [viewYear, setViewYear] = useState<number>(todayParts[0] || new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState<number>((todayParts[1] || 1) - 1);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<'all' | CalendarEventCategory>('all');
  const [showCompleted, setShowCompleted] = useState<boolean>(true);

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<EventFormState>(() => emptyForm(todayIso));
  const [saving, setSaving] = useState(false);
  const [seedingMonth, setSeedingMonth] = useState(false);
  const [sendingDigest, setSendingDigest] = useState(false);
  const [sendingEventId, setSendingEventId] = useState<string | null>(null);
  const [busyEventId, setBusyEventId] = useState<string | null>(null);

  const dueSoonEvents = useMemo(
    () =>
      events
        .filter((e) => isEventDueSoon(e, todayIso))
        .sort((a, b) => a.eventDate.localeCompare(b.eventDate)),
    [events, todayIso]
  );

  const viewMonthPrefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEventRecord[]>();
    for (const ev of events) {
      const list = map.get(ev.eventDate) || [];
      list.push(ev);
      map.set(ev.eventDate, list);
    }
    return map;
  }, [events]);

  const calendarCells = useMemo(() => {
    const firstDayWeekday = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<{ dateIso: string | null; dayNum: number | null }> = [];
    for (let i = 0; i < firstDayWeekday; i++) {
      cells.push({ dateIso: null, dayNum: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        dateIso: `${viewMonthPrefix}-${String(d).padStart(2, '0')}`,
        dayNum: d,
      });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ dateIso: null, dayNum: null });
    }
    return cells;
  }, [viewYear, viewMonth, viewMonthPrefix]);

  const monthEventCount = useMemo(
    () => events.filter((e) => e.eventDate.startsWith(viewMonthPrefix)).length,
    [events, viewMonthPrefix]
  );

  const filteredAgenda = useMemo(() => {
    return events
      .filter((e) => {
        if (selectedDate) {
          if (e.eventDate !== selectedDate) return false;
        } else {
          if (!e.eventDate.startsWith(viewMonthPrefix)) return false;
        }
        if (categoryFilter !== 'all' && e.category !== categoryFilter) return false;
        if (!showCompleted && e.status === 'completed') return false;
        return true;
      })
      .sort(
        (a, b) =>
          a.eventDate.localeCompare(b.eventDate) ||
          (a.eventTime || '').localeCompare(b.eventTime || '')
      );
  }, [events, selectedDate, viewMonthPrefix, categoryFilter, showCompleted]);

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
    setSelectedDate(null);
  };

  const goToToday = () => {
    setViewYear(todayParts[0]);
    setViewMonth(todayParts[1] - 1);
    setSelectedDate(todayIso);
  };

  const openCreateForm = (dateOverride?: string) => {
    const fallbackDate = dateOverride || selectedDate || `${viewMonthPrefix}-01`;
    setEditingId(null);
    setForm(emptyForm(fallbackDate));
    setFormOpen(true);
  };

  const openEditForm = (ev: CalendarEventRecord) => {
    setEditingId(ev.id);
    setForm({
      title: ev.title,
      category: ev.category,
      eventDate: ev.eventDate,
      eventTime: ev.eventTime || '',
      location: ev.location || '',
      responsibleUnit: ev.responsibleUnit || '',
      remindDaysBefore: String(ev.remindDaysBefore),
      status: ev.status,
      notes: ev.notes || '',
    });
    setFormOpen(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = form.title.trim();
    if (!title) {
      onToast('error', 'กรุณาระบุชื่อกำหนดการหรือการประชุม');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.eventDate)) {
      onToast('error', 'รูปแบบวันที่ไม่ถูกต้อง (YYYY-MM-DD)');
      return;
    }
    const leadDays = Number(form.remindDaysBefore);
    if (!Number.isFinite(leadDays) || leadDays < 0 || leadDays > 30) {
      onToast('error', 'จำนวนวันแจ้งเตือนล่วงหน้าต้องอยู่ระหว่าง 0–30 วัน');
      return;
    }

    setSaving(true);
    try {
      if (editingId) {
        await updateCalendarEvent(editingId, {
          title,
          category: form.category,
          eventDate: form.eventDate,
          eventTime: form.eventTime,
          location: form.location,
          responsibleUnit: form.responsibleUnit,
          remindDaysBefore: Math.round(leadDays),
          status: form.status,
          notes: form.notes,
        });
        onToast('success', 'อัปเดตกำหนดการเรียบร้อย');
      } else {
        await createCalendarEvent(uid, {
          title,
          category: form.category,
          eventDate: form.eventDate,
          eventTime: form.eventTime,
          location: form.location,
          responsibleUnit: form.responsibleUnit,
          remindDaysBefore: Math.round(leadDays),
          status: form.status,
          notes: form.notes,
        });
        onToast('success', 'เพิ่มกำหนดการใหม่เรียบร้อย');
      }
      setFormOpen(false);
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'บันทึกกำหนดการไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  const handleSeedMonthlyStandard = async () => {
    setSeedingMonth(true);
    try {
      const templates = buildMonthlyStandardEvents(viewYear, viewMonth);
      await createCalendarEventsBatch(uid, templates);
      await onRefresh();
      onToast(
        'success',
        `สร้างกำหนดการมาตรฐานเดือน${THAI_MONTHS[viewMonth]} ${viewYear + 543} (${templates.length} รายการ) เรียบร้อย`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถสร้างกำหนดการมาตรฐานได้');
    } finally {
      setSeedingMonth(false);
    }
  };

  const handleToggleComplete = async (ev: CalendarEventRecord) => {
    setBusyEventId(ev.id);
    try {
      const nextStatus: CalendarEventStatus =
        ev.status === 'completed' ? 'upcoming' : 'completed';
      await updateCalendarEvent(ev.id, { status: nextStatus });
      await onRefresh();
      onToast(
        'success',
        nextStatus === 'completed' ? 'ทำเครื่องหมายเสร็จสิ้นแล้ว' : 'เปลี่ยนสถานะเป็นรอดำเนินการ'
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'อัปเดตสถานะไม่สำเร็จ');
    } finally {
      setBusyEventId(null);
    }
  };

  const handleDelete = async (ev: CalendarEventRecord) => {
    setBusyEventId(ev.id);
    try {
      await deleteCalendarEvent(ev.id);
      await onRefresh();
      onToast('success', `ลบกำหนดการ "${ev.title}" เรียบร้อย`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ลบกำหนดการไม่สำเร็จ');
    } finally {
      setBusyEventId(null);
    }
  };

  const handleSendTelegramSingle = async (ev: CalendarEventRecord) => {
    if (!settings?.telegramChatId) {
      onToast('error', 'กรุณาตั้งค่า Telegram Chat ID ในหน้า "เกณฑ์เป้า & Telegram" ก่อน');
      return;
    }
    setSendingEventId(ev.id);
    try {
      const headers = await getAuthHeader();
      const message = buildCalendarReminderTelegramMessage(
        [ev],
        settings.districtName || 'คปสอ. ดอนพุด'
      );
      const resp = await fetch('/api/telegram/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          chatId: settings.telegramChatId,
          message,
        }),
      });
      const parsed = await safeReadJson<{ ok?: boolean; error?: string }>(resp);
      if (!resp.ok || !parsed.isJson || !parsed.data?.ok) {
        onToast('error', formatApiUnavailableError(parsed, 'ส่งแจ้งเตือน Telegram ไม่สำเร็จ'));
        return;
      }
      await updateCalendarEvent(ev.id, { telegramSentAt: new Date().toISOString() });
      await onRefresh();
      onToast('success', 'ส่งแจ้งเตือนกำหนดการเข้า Telegram เรียบร้อย');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ส่ง Telegram ไม่สำเร็จ');
    } finally {
      setSendingEventId(null);
    }
  };

  const handleSendDueSoonDigest = async () => {
    if (dueSoonEvents.length === 0) {
      onToast('error', 'ยังไม่มีกำหนดการที่ครบช่วงแจ้งเตือนล่วงหน้า');
      return;
    }
    if (!settings?.telegramChatId) {
      onToast('error', 'กรุณาตั้งค่า Telegram Chat ID ในหน้า "เกณฑ์เป้า & Telegram" ก่อน');
      return;
    }
    setSendingDigest(true);
    try {
      const headers = await getAuthHeader();
      const message = buildCalendarReminderTelegramMessage(
        dueSoonEvents,
        settings.districtName || 'คปสอ. ดอนพุด'
      );
      const resp = await fetch('/api/telegram/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          chatId: settings.telegramChatId,
          message,
        }),
      });
      const parsed = await safeReadJson<{ ok?: boolean; error?: string }>(resp);
      if (!resp.ok || !parsed.isJson || !parsed.data?.ok) {
        onToast('error', formatApiUnavailableError(parsed, 'ส่งสรุปแจ้งเตือนเข้า Telegram ไม่สำเร็จ'));
        return;
      }
      const sentAt = new Date().toISOString();
      await Promise.all(
        dueSoonEvents.map((ev) => updateCalendarEvent(ev.id, { telegramSentAt: sentAt }))
      );
      await onRefresh();
      onToast('success', `ส่งสรุปแจ้งเตือน ${dueSoonEvents.length} รายการเข้า Telegram เรียบร้อย`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการส่ง Telegram');
    } finally {
      setSendingDigest(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            ปฏิทินการประชุม & กำหนดส่งรายงาน คปสอ. ดอนพุด
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            จัดตารางประชุมประจำเดือน กำหนดส่งรายงาน 43 แฟ้ม / HDC / Service Plan พร้อมระบบแจ้งเตือนล่วงหน้าบนระบบและผ่าน Telegram
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {dueSoonEvents.length > 0 && (
              <button
                type="button"
                onClick={() => void handleSendDueSoonDigest()}
                disabled={sendingDigest}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#0F766E] bg-white text-[#0F766E] text-xs font-medium rounded-lg hover:bg-[#F0FDFA] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {sendingDigest ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                แจ้งเตือน Telegram ({dueSoonEvents.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => openCreateForm()}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] transition-colors whitespace-nowrap shrink-0"
            >
              <CalendarPlus className="w-3.5 h-3.5" />
              เพิ่มกำหนดการ
            </button>
          </div>
        )}
      </div>

      {/* Advance Reminder Banner */}
      {dueSoonEvents.length > 0 ? (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Bell className="w-4 h-4 text-[#B45309]" />
              <span>รายการแจ้งเตือนล่วงหน้า ({dueSoonEvents.length} รายการใกล้ถึงกำหนด)</span>
            </div>
            <span className="text-xs text-slate-500">
              อ้างอิงตามจำนวนวันแจ้งเตือนล่วงหน้าที่ตั้งไว้ของแต่ละกำหนดการ
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {dueSoonEvents.slice(0, 6).map((ev) => {
              const days = getDaysUntilEvent(ev.eventDate, todayIso);
              const meta = CALENDAR_CATEGORY_META[ev.category];
              return (
                <div
                  key={ev.id}
                  className="border border-slate-200 rounded-lg p-3.5 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 text-xs">
                      <span className={`font-semibold ${meta.textClass}`}>{meta.shortLabel}</span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          days < 0
                            ? 'text-[#B91C1C]'
                            : days <= 1
                            ? 'text-[#B45309]'
                            : 'text-slate-700'
                        }`}
                      >
                        {formatCountdownTh(ev.eventDate, todayIso)}
                      </span>
                    </div>
                    <div className="text-sm font-medium text-slate-900 truncate">{ev.title}</div>
                    <div className="text-xs text-slate-500 font-mono tabular-nums">
                      {formatThaiDate(ev.eventDate)}
                      {ev.eventTime ? ` · ${ev.eventTime} น.` : ''}
                    </div>
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleSendTelegramSingle(ev)}
                        disabled={sendingEventId === ev.id}
                        className="p-1.5 border border-slate-200 rounded-lg text-slate-600 hover:text-[#0F766E] hover:border-[#0F766E] disabled:opacity-50"
                        title="ส่งแจ้งเตือนรายการนี้เข้า Telegram"
                        aria-label="ส่งแจ้งเตือนรายการนี้เข้า Telegram"
                      >
                        {sendingEventId === ev.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Send className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleComplete(ev)}
                        disabled={busyEventId === ev.id}
                        className="p-1.5 border border-slate-200 rounded-lg text-slate-600 hover:text-[#15803D] hover:border-[#15803D] disabled:opacity-50"
                        title="ทำเครื่องหมายเสร็จสิ้น"
                        aria-label="ทำเครื่องหมายเสร็จสิ้น"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        monthEventCount === 0 && (
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-sm font-semibold text-slate-900">
                ยังไม่มีกำหนดการในเดือน{THAI_MONTHS[viewMonth]} {viewYear + 543}
              </div>
              <p className="text-xs text-slate-600">
                สามารถกดสร้างกำหนดการมาตรฐาน คปสอ. ดอนพุด 4 รายการ (ส่ง 43 แฟ้ม, ทบทวน Service Plan, สรุปรายงาน NCDs และประชุมประจำเดือน) แล้วแก้ไขวันที่ได้ภายหลัง
              </p>
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={() => void handleSeedMonthlyStandard()}
                disabled={seedingMonth}
                className="inline-flex items-center gap-1.5 px-4 py-2 border border-slate-300 bg-white text-slate-800 text-xs font-medium rounded-lg hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {seedingMonth && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                สร้างกำหนดการมาตรฐานเดือนนี้
              </button>
            )}
          </div>
        )
      )}

      {/* Main 2-column grid: Monthly Calendar + Day/Month Agenda */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Thai Monthly Calendar */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                className="p-1.5 border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50"
                aria-label="เดือนก่อนหน้า"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <h3 className="text-base font-semibold text-slate-900 min-w-[160px] text-center">
                {THAI_MONTHS[viewMonth]} {viewYear + 543}
              </h3>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                className="p-1.5 border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50"
                aria-label="เดือนถัดไป"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center gap-2">
              {!canEdit || monthEventCount === 0 ? null : (
                <button
                  type="button"
                  onClick={() => void handleSeedMonthlyStandard()}
                  disabled={seedingMonth}
                  className="hidden sm:inline-flex px-2.5 py-1.5 border border-slate-200 text-xs font-medium text-slate-600 rounded-lg hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                >
                  + เทมเพลตมาตรฐาน
                </button>
              )}
              <button
                type="button"
                onClick={goToToday}
                className="px-3 py-1.5 border border-slate-300 bg-white text-xs font-medium text-slate-700 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              >
                วันนี้
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 bg-slate-50 border-b border-slate-200">
            {WEEKDAYS_TH.map((day, idx) => (
              <div
                key={day}
                className={`py-2 text-center text-xs font-medium ${
                  idx === 0 ? 'text-[#B91C1C]' : 'text-slate-600'
                }`}
              >
                {day}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 divide-x divide-y divide-slate-100">
            {calendarCells.map((cell, idx) => {
              if (!cell.dateIso || cell.dayNum === null) {
                return <div key={`empty-${idx}`} className="min-h-[82px] bg-slate-50/40" />;
              }
              const dayEvents = eventsByDate.get(cell.dateIso) || [];
              const isToday = cell.dateIso === todayIso;
              const isSelected = cell.dateIso === selectedDate;
              return (
                <button
                  key={cell.dateIso}
                  type="button"
                  onClick={() =>
                    setSelectedDate((prev) => (prev === cell.dateIso ? null : cell.dateIso))
                  }
                  className={`min-h-[82px] p-1.5 text-left align-top transition-colors hover:bg-slate-50 flex flex-col gap-1 ${
                    isSelected ? 'bg-[#F0FDFA] ring-1 ring-inset ring-[#0F766E]' : ''
                  }`}
                >
                  <span
                    className={`inline-flex items-center justify-center w-6 h-6 text-xs font-mono tabular-nums rounded-full ${
                      isToday
                        ? 'bg-[#0F766E] text-white font-semibold'
                        : 'text-slate-700'
                    }`}
                  >
                    {cell.dayNum}
                  </span>
                  <div className="space-y-0.5 w-full">
                    {dayEvents.slice(0, 2).map((ev) => {
                      const meta = CALENDAR_CATEGORY_META[ev.category];
                      return (
                        <div
                          key={ev.id}
                          className={`text-[10px] leading-tight truncate flex items-center gap-1 ${
                            ev.status === 'completed' ? 'line-through text-slate-400' : 'text-slate-800'
                          }`}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: ev.status === 'completed' ? '#CBD5E1' : meta.colorHex }}
                          />
                          <span className="truncate">{ev.title}</span>
                        </div>
                      );
                    })}
                    {dayEvents.length > 2 && (
                      <div className="text-[10px] text-slate-500 font-mono">
                        +{dayEvents.length - 2} รายการ
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="px-4 py-3 border-t border-slate-200 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-600">
            {(Object.keys(CALENDAR_CATEGORY_META) as CalendarEventCategory[]).map((cat) => (
              <span key={cat} className="inline-flex items-center gap-1.5">
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: CALENDAR_CATEGORY_META[cat].colorHex }}
                />
                {CALENDAR_CATEGORY_META[cat].label}
              </span>
            ))}
          </div>
        </section>

        {/* Right: Event Agenda List */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-slate-900">
                {selectedDate
                  ? `กำหนดการวันที่ ${formatThaiDate(selectedDate)}`
                  : `กำหนดการเดือน${THAI_MONTHS[viewMonth]} (${filteredAgenda.length})`}
              </h3>
              {selectedDate && (
                <button
                  type="button"
                  onClick={() => setSelectedDate(null)}
                  className="text-xs text-[#0F766E] font-medium hover:underline whitespace-nowrap"
                >
                  ดูทั้งเดือน
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as 'all' | CalendarEventCategory)}
                className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-800 focus:outline-none focus:border-[#0F766E]"
                aria-label="กรองตามประเภทกำหนดการ"
              >
                <option value="all">ทุกประเภท</option>
                {(Object.keys(CALENDAR_CATEGORY_META) as CalendarEventCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {CALENDAR_CATEGORY_META[cat].label}
                  </option>
                ))}
              </select>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showCompleted}
                  onChange={(e) => setShowCompleted(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#0F766E]"
                />
                แสดงที่เสร็จแล้ว
              </label>
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
            {filteredAgenda.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <div className="text-sm text-slate-500">
                  {selectedDate
                    ? 'ยังไม่มีกำหนดการในวันที่เลือก'
                    : 'ยังไม่มีกำหนดการตามเงื่อนไขที่กรอง'}
                </div>
                <button
                  type="button"
                  onClick={() => openCreateForm(selectedDate || undefined)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 text-xs font-medium text-slate-700 rounded-lg hover:bg-slate-50"
                >
                  <CalendarPlus className="w-3.5 h-3.5" />
                  เพิ่มกำหนดการ{selectedDate ? 'วันนี้' : ''}
                </button>
              </div>
            ) : (
              filteredAgenda.map((ev) => {
                const meta = CALENDAR_CATEGORY_META[ev.category];
                const dueSoon = isEventDueSoon(ev, todayIso);
                return (
                  <div key={ev.id} className="p-4 space-y-2 hover:bg-slate-50/70 transition-colors">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span className={`font-semibold ${meta.textClass}`}>
                            {meta.shortLabel}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="font-mono tabular-nums text-slate-600">
                            {formatThaiDate(ev.eventDate)}
                          </span>
                          {ev.status === 'completed' ? (
                            <span className="text-[#15803D] font-medium">· เสร็จสิ้น</span>
                          ) : ev.status === 'cancelled' ? (
                            <span className="text-slate-400">· ยกเลิก</span>
                          ) : (
                            <span
                              className={`font-mono tabular-nums ${
                                dueSoon ? 'text-[#B45309] font-semibold' : 'text-slate-500'
                              }`}
                            >
                              · {formatCountdownTh(ev.eventDate, todayIso)}
                            </span>
                          )}
                        </div>
                        <div
                          className={`text-sm font-medium ${
                            ev.status === 'completed'
                              ? 'line-through text-slate-400'
                              : 'text-slate-900'
                          }`}
                        >
                          {ev.title}
                        </div>
                      </div>
                      {canEdit && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleToggleComplete(ev)}
                            disabled={busyEventId === ev.id}
                            className={`p-1.5 rounded-lg border text-xs ${
                              ev.status === 'completed'
                                ? 'border-[#BBF7D0] text-[#15803D] bg-[#F0FDF4]'
                                : 'border-slate-200 text-slate-500 hover:text-[#15803D]'
                            }`}
                            title={ev.status === 'completed' ? 'เปลี่ยนเป็นรอดำเนินการ' : 'ทำเครื่องหมายเสร็จสิ้น'}
                            aria-label="สลับสถานะเสร็จสิ้น"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditForm(ev)}
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900"
                            title="แก้ไข"
                            aria-label="แก้ไขกำหนดการ"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(ev)}
                            disabled={busyEventId === ev.id}
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-[#B91C1C]"
                            title="ลบ"
                            aria-label="ลบกำหนดการ"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                      {ev.eventTime && (
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                          <Clock className="w-3 h-3" /> {ev.eventTime} น.
                        </span>
                      )}
                      {ev.location && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3" /> {ev.location}
                        </span>
                      )}
                      <span>แจ้งเตือนล่วงหน้า {ev.remindDaysBefore} วัน</span>
                    </div>

                    {ev.responsibleUnit && (
                      <div className="text-xs text-slate-600">
                        ผู้รับผิดชอบ: {ev.responsibleUnit}
                      </div>
                    )}
                    {ev.notes && <div className="text-xs text-slate-500">{ev.notes}</div>}

                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[11px] text-slate-400">
                        {ev.telegramSentAt
                          ? `ส่งแจ้งเตือน Telegram ล่าสุด ${new Date(ev.telegramSentAt).toLocaleString('th-TH')}`
                          : 'ยังไม่เคยส่งแจ้งเตือน Telegram'}
                      </span>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => void handleSendTelegramSingle(ev)}
                          disabled={sendingEventId === ev.id}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] hover:underline disabled:opacity-50 whitespace-nowrap"
                        >
                          {sendingEventId === ev.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Send className="w-3 h-3" />
                          )}
                          ส่งเตือน Telegram
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Add / Edit Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40">
          <form
            onSubmit={(e) => void handleSaveForm(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-semibold text-slate-900">
                {editingId ? 'แก้ไขกำหนดการ' : 'เพิ่มกำหนดการใหม่'}
              </h3>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="ปิดหน้าต่าง"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  หัวข้อการประชุม / กำหนดส่งรายงาน *
                </label>
                <input
                  type="text"
                  required
                  maxLength={160}
                  value={form.title}
                  onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                  placeholder="เช่น ประชุม คปสอ. ดอนพุด ประจำเดือน"
                  className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#0F766E]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">ประเภท</label>
                  <select
                    value={form.category}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, category: e.target.value as CalendarEventCategory }))
                    }
                    className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white focus:outline-none focus:border-[#0F766E]"
                  >
                    {(Object.keys(CALENDAR_CATEGORY_META) as CalendarEventCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {CALENDAR_CATEGORY_META[cat].label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">สถานะ</label>
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, status: e.target.value as CalendarEventStatus }))
                    }
                    className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white focus:outline-none focus:border-[#0F766E]"
                  >
                    <option value="upcoming">รอดำเนินการ</option>
                    <option value="completed">เสร็จสิ้นแล้ว</option>
                    <option value="cancelled">ยกเลิก</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">วันที่ *</label>
                  <input
                    type="date"
                    required
                    value={form.eventDate}
                    onChange={(e) => setForm((f) => ({ ...f, eventDate: e.target.value }))}
                    className="w-full text-sm font-mono border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">เวลา</label>
                  <input
                    type="time"
                    value={form.eventTime}
                    onChange={(e) => setForm((f) => ({ ...f, eventTime: e.target.value }))}
                    className="w-full text-sm font-mono border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    เตือนล่วงหน้า (วัน)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={form.remindDaysBefore}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, remindDaysBefore: e.target.value }))
                    }
                    className="w-full text-sm font-mono border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    สถานที่ / ช่องทางส่ง
                  </label>
                  <input
                    type="text"
                    maxLength={160}
                    value={form.location}
                    onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))}
                    className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    ผู้รับผิดชอบ / หน่วยบริการ
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={form.responsibleUnit}
                    onChange={(e) => setForm((f) => ({ ...f, responsibleUnit: e.target.value }))}
                    className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#0F766E]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  รายละเอียด / เอกสารที่ต้องเตรียม
                </label>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#0F766E]"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="px-4 py-2 border border-slate-300 bg-white text-xs font-medium text-slate-700 rounded-lg hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] disabled:opacity-50"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {editingId ? 'บันทึกการแก้ไข' : 'บันทึกกำหนดการ'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
