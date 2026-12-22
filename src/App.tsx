import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  Activity,
  ArrowLeftRight,
  Award,
  BarChart3,
  Building2,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  ClipboardCheck,
  Database,
  Eye,
  FileDown,
  Layers,
  LineChart,
  Loader2,
  LogOut,
  Menu,
  NotebookPen,
  Presentation,
  Printer,
  SlidersHorizontal,
  Sparkles,
  UserCheck,
  X,
  AlertCircle,
} from 'lucide-react';
import { ActionPlanView } from './components/ActionPlanView';
import { CalendarScheduleView } from './components/CalendarScheduleView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MeetingMinutesView } from './components/MeetingMinutesView';
import { OverviewView } from './components/OverviewView';
import { PresentationModeOverlay } from './components/PresentationModeOverlay';
import { ProvincialBenchmarkView } from './components/ProvincialBenchmarkView';
import { QuarterlyComparisonView } from './components/QuarterlyComparisonView';
import { ReportPrintView } from './components/ReportPrintView';
import { ServicePlanView } from './components/ServicePlanView';
import { SyncImportView } from './components/SyncImportView';
import { TargetsTelegramView } from './components/TargetsTelegramView';
import { TeamAndSubmissionsView } from './components/TeamAndSubmissionsView';
import { TrendsView } from './components/TrendsView';
import { UnitComparisonView } from './components/UnitComparisonView';
import { UnitScorecardView } from './components/UnitScorecardView';
import { WeeklyAnalysisView } from './components/WeeklyAnalysisView';
import { auth, googleProvider, testFirestoreConnection } from './lib/firebase';
import {
  assignUserUnitHospcode,
  ensureUserProfile,
  initializeDefaultKpisAndSettings,
  initializeMissingServicePlanKpis,
  isAdminAccount,
  loadAllWorkspaceData,
  seedBaselineSnapshotsExplicit,
  type UserProfileRecord,
} from './lib/firestore-service';
import {
  DON_PHUT_UNITS,
  isEventDueSoon,
  isServicePlanGroup,
  type ActionPlanRecord,
  type AppSettingRecord,
  type CalendarEventRecord,
  type KpiTargetRecord,
  type MeetingMinuteRecord,
  type MetricSubmissionRecord,
  type NcdSnapshotRecord,
  type SyncLogRecord,
  type WeeklyReportRecord,
} from './lib/ncd-domain';

type NavTab =
  | 'overview'
  | 'compare'
  | 'scorecard'
  | 'service_plan'
  | 'quarterly'
  | 'benchmark'
  | 'trends'
  | 'actions'
  | 'submissions'
  | 'analysis'
  | 'calendar'
  | 'minutes'
  | 'report'
  | 'sync'
  | 'targets';

interface NavGroup {
  label: string;
  adminOnly?: boolean;
  items: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'ติดตามผลงาน',
    items: [
      { id: 'overview', label: 'ภาพรวมอำเภอ', icon: BarChart3 },
      { id: 'compare', label: 'เปรียบเทียบ 7 หน่วยบริการ', icon: ArrowLeftRight },
      { id: 'scorecard', label: 'บัตรคะแนนรายหน่วย', icon: Building2 },
      { id: 'service_plan', label: 'Service Plan 4 สาขา', icon: Layers },
      { id: 'quarterly', label: 'ไตรมาส Q1–Q4 & ปีงบฯ', icon: CalendarRange },
      { id: 'benchmark', label: 'เทียบจังหวัดสระบุรี', icon: Award },
      { id: 'trends', label: 'แนวโน้ม & หน่วยบริการ', icon: LineChart },
    ],
  },
  {
    label: 'เร่งรัด & วิเคราะห์',
    items: [
      { id: 'actions', label: 'แผนแก้ไขตกเกณฑ์', icon: ClipboardCheck },
      { id: 'submissions', label: 'ส่งยอด & ทีม รพ.สต.', icon: UserCheck },
      { id: 'analysis', label: 'วิเคราะห์รายสัปดาห์', icon: Sparkles },
    ],
  },
  {
    label: 'กำหนดการ & รายงาน',
    items: [
      { id: 'calendar', label: 'ปฏิทิน & กำหนดส่งรายงาน', icon: CalendarDays },
      { id: 'minutes', label: 'มติประชุม คปสอ.', icon: NotebookPen },
      { id: 'report', label: 'รายงาน PDF / Excel', icon: FileDown },
    ],
  },
  {
    label: 'จัดการระบบ',
    adminOnly: true,
    items: [
      { id: 'sync', label: 'ซิงค์ HDC & นำเข้า', icon: Database },
      { id: 'targets', label: 'เกณฑ์เป้า & Telegram', icon: SlidersHorizontal },
    ],
  },
];

const NAV_LABELS: Record<NavTab, string> = {
  overview: 'ภาพรวมอำเภอ',
  compare: 'เปรียบเทียบ 7 หน่วยบริการ',
  scorecard: 'บัตรคะแนนเจาะลึกรายหน่วยบริการ 360°',
  service_plan: 'ข้อมูลตอบสนอง Service Plan 4 สาขา',
  quarterly: 'เปรียบเทียบรายไตรมาส Q1–Q4 & ข้ามปีงบประมาณ',
  benchmark: 'เทียบผลงานอำเภอดอนพุดกับจังหวัดสระบุรี (13 อำเภอ)',
  trends: 'แนวโน้ม & หน่วยบริการ',
  actions: 'แผนแก้ไขตัวชี้วัดตกเกณฑ์รายหน่วยบริการ',
  submissions: 'ส่งยอดตัวชี้วัด รพ.สต. & จัดการสังกัดทีมงาน',
  analysis: 'วิเคราะห์รายสัปดาห์',
  calendar: 'ปฏิทิน & กำหนดส่งรายงานประจำเดือน',
  minutes: 'มติที่ประชุม คปสอ. ดอนพุด',
  sync: 'ซิงค์ HDC & นำเข้า',
  targets: 'เกณฑ์เป้า & Telegram',
  report: 'รายงาน PDF / Excel ภาษาไทย',
};

function DashboardShell() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string>('');

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedFiscalYear, setSelectedFiscalYear] = useState<string>('all');
  const [scorecardHospcode, setScorecardHospcode] = useState<string>('10812');
  const [presentationOpen, setPresentationOpen] = useState(false);
  const [quickPrinting, setQuickPrinting] = useState(false);

  const [loadingData, setLoadingData] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [kpis, setKpis] = useState<KpiTargetRecord[]>([]);
  const [snapshots, setSnapshots] = useState<NcdSnapshotRecord[]>([]);
  const [reports, setReports] = useState<WeeklyReportRecord[]>([]);
  const [syncLogs, setSyncLogs] = useState<SyncLogRecord[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEventRecord[]>([]);
  const [actionPlans, setActionPlans] = useState<ActionPlanRecord[]>([]);
  const [meetingMinutes, setMeetingMinutes] = useState<MeetingMinuteRecord[]>([]);
  const [metricSubmissions, setMetricSubmissions] = useState<MetricSubmissionRecord[]>([]);
  const [teamUsers, setTeamUsers] = useState<UserProfileRecord[]>([]);
  const [settings, setSettings] = useState<AppSettingRecord | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfileRecord | null>(null);

  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const isAdminUser = useMemo(() => isAdminAccount(user), [user]);
  const assignedUnitName = useMemo(() => {
    if (!userProfile?.unitHospcode) return '';
    return DON_PHUT_UNITS.find((u) => u.hospcode === userProfile.unitHospcode)?.shortName || userProfile.unitHospcode;
  }, [userProfile?.unitHospcode]);

  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  // Verify Firestore connectivity on boot
  useEffect(() => {
    void testFirestoreConnection();
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const refreshWorkspace = useCallback(async () => {
    if (!user) return;
    const admin = isAdminAccount(user);
    setLoadingData(true);
    try {
      const profile = await ensureUserProfile(user);
      setUserProfile(profile);
      let data = await loadAllWorkspaceData(user.uid, admin);
      // Only main admin initializes default KPI definitions and district config
      if (admin) {
        if (data.kpis.length === 0 || !data.settings) {
          await initializeDefaultKpisAndSettings(user.uid);
          data = await loadAllWorkspaceData(user.uid, admin);
        } else {
          const addedSp = await initializeMissingServicePlanKpis(user.uid, data.kpis);
          if (addedSp) {
            data = await loadAllWorkspaceData(user.uid, admin);
          }
        }
      }
      setKpis(data.kpis);
      setSnapshots(data.snapshots);
      setReports(data.reports);
      setSyncLogs(data.syncLogs);
      setCalendarEvents(data.calendarEvents);
      setActionPlans(data.actionPlans);
      setMeetingMinutes(data.meetingMinutes);
      setMetricSubmissions(data.metricSubmissions);
      setTeamUsers(data.teamUsers);
      setSettings(data.settings);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast('error', `โหลดข้อมูลไม่สำเร็จ: ${msg.slice(0, 140)}`);
    } finally {
      setLoadingData(false);
    }
  }, [user, showToast]);

  useEffect(() => {
    if (authReady && user) {
      void refreshWorkspace();
    } else if (authReady && !user) {
      setKpis([]);
      setSnapshots([]);
      setReports([]);
      setSyncLogs([]);
      setCalendarEvents([]);
      setActionPlans([]);
      setMeetingMinutes([]);
      setMetricSubmissions([]);
      setTeamUsers([]);
      setSettings(null);
      setUserProfile(null);
    }
  }, [authReady, user, refreshWorkspace]);

  const handleAssignUnit = useCallback(
    async (hospcode: string) => {
      if (!user) return;
      try {
        await assignUserUnitHospcode(user.uid, hospcode);
        await refreshWorkspace();
        const unitLabel = DON_PHUT_UNITS.find((u) => u.hospcode === hospcode)?.name || hospcode;
        showToast('success', `ยืนยันสังกัดหน่วยบริการ "${unitLabel}" เรียบร้อยแล้ว`);
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'ไม่สามารถบันทึกหน่วยบริการได้');
      }
    },
    [user, refreshWorkspace, showToast]
  );

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'ไม่สามารถเข้าสู่ระบบด้วย Google ได้ กรุณาลองอีกครั้ง'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setActiveTab('overview');
  };

  const handleSeedBaseline = async () => {
    if (!user || !isAdminUser) return;
    setSeeding(true);
    try {
      await seedBaselineSnapshotsExplicit(user.uid);
      await refreshWorkspace();
      showToast('success', 'สร้างชุดข้อมูลฐานตัวอย่าง 4 สัปดาห์ (7 หน่วยบริการ) เรียบร้อย');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'ไม่สามารถสร้างข้อมูลฐานได้');
    } finally {
      setSeeding(false);
    }
  };

  const availableFiscalYears = useMemo(() => {
    const now = new Date();
    const currentThaiFy = now.getFullYear() + 543 + (now.getMonth() >= 9 ? 1 : 0);
    const years = new Set<string>([
      String(currentThaiFy),
      '2570',
      '2569',
      '2568',
      '2567',
      '2566',
    ]);
    for (const s of snapshots) if (s.fiscalYear) years.add(s.fiscalYear);
    for (const p of actionPlans) if (p.fiscalYear) years.add(p.fiscalYear);
    for (const m of meetingMinutes) if (m.fiscalYear) years.add(m.fiscalYear);
    if (settings?.fiscalYear) years.add(settings.fiscalYear);
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [snapshots, actionPlans, meetingMinutes, settings?.fiscalYear]);

  const filteredSnapshots = useMemo(
    () =>
      selectedFiscalYear === 'all'
        ? snapshots
        : snapshots.filter((s) => s.fiscalYear === selectedFiscalYear),
    [snapshots, selectedFiscalYear]
  );

  const filteredActionPlans = useMemo(
    () =>
      selectedFiscalYear === 'all'
        ? actionPlans
        : actionPlans.filter((p) => p.fiscalYear === selectedFiscalYear),
    [actionPlans, selectedFiscalYear]
  );

  const filteredMeetingMinutes = useMemo(
    () =>
      selectedFiscalYear === 'all'
        ? meetingMinutes
        : meetingMinutes.filter((m) => m.fiscalYear === selectedFiscalYear),
    [meetingMinutes, selectedFiscalYear]
  );

  const filteredReports = useMemo(() => {
    if (selectedFiscalYear === 'all') return reports;
    const validSnapIds = new Set(filteredSnapshots.map((s) => s.id));
    return reports.filter((r) => validSnapIds.has(r.snapshotId));
  }, [reports, filteredSnapshots, selectedFiscalYear]);

  const coreKpis = useMemo(
    () => kpis.filter((k) => !isServicePlanGroup(k.group)),
    [kpis]
  );
  const dueSoonCalendarCount = useMemo(
    () => calendarEvents.filter((ev) => isEventDueSoon(ev)).length,
    [calendarEvents]
  );
  const openActionPlanCount = useMemo(
    () =>
      filteredActionPlans.filter((p) => p.status === 'open' || p.status === 'in_progress').length,
    [filteredActionPlans]
  );
  const pendingSubmissionsCount = useMemo(
    () => metricSubmissions.filter((s) => s.status === 'pending').length,
    [metricSubmissions]
  );
  const visibleNavGroups = useMemo(
    () => NAV_GROUPS.filter((g) => !g.adminOnly || isAdminUser),
    [isAdminUser]
  );

  // Guard admin-only routes if viewer signs in
  useEffect(() => {
    if (!isAdminUser && (activeTab === 'sync' || activeTab === 'targets')) {
      setActiveTab('overview');
    }
  }, [isAdminUser, activeTab]);

  const latestSnapshot = filteredSnapshots[0] || null;
  const prevSnapshot = filteredSnapshots[1] || null;
  const latestReport = filteredReports[0] || null;
  const latestMeetingMinute = filteredMeetingMinutes[0] || null;

  const cleanupTimerRef = React.useRef<number | null>(null);

  useEffect(() => {
    if (!quickPrinting) return;
    const handleAfterPrint = () => {
      setQuickPrinting(false);
    };
    window.addEventListener('afterprint', handleAfterPrint);
    const raf = window.requestAnimationFrame(() => {
      const timer = window.setTimeout(() => {
        window.print();
      }, 80);
      cleanupTimerRef.current = timer;
    });
    return () => {
      window.removeEventListener('afterprint', handleAfterPrint);
      window.cancelAnimationFrame(raf);
      if (cleanupTimerRef.current !== null) {
        window.clearTimeout(cleanupTimerRef.current);
        cleanupTimerRef.current = null;
      }
    };
  }, [quickPrinting]);

  const handleQuickPrintPdf = () => {
    if (!latestSnapshot) {
      showToast('error', 'ยังไม่มีข้อมูลสำหรับการพิมพ์รายงาน PDF กรุณาซิงค์หรือนำเข้าข้อมูลก่อน');
      return;
    }
    if (activeTab === 'report') {
      window.print();
      return;
    }
    setQuickPrinting(true);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F6F8FA] flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-sm text-slate-600">
          <Loader2 className="w-5 h-5 animate-spin text-[#0F766E]" />
          กำลังตรวจสอบสถานะระบบ...
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#F6F8FA] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 space-y-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-[#0F766E] font-semibold text-sm">
              <Activity className="w-5 h-5" />
              <span>คปสอ. ดอนพุด · จ.สระบุรี</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900 leading-snug">
              ระบบติดตามงานโรคไม่ติดต่อเรื้อรัง (NCDs)
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              เชื่อมต่อข้อมูล HDC Open Data พร้อมซิงค์อัตโนมัติรายวัน ปรับเกณฑ์เป้าหมายตัวชี้วัด แจ้งเตือนผ่าน Telegram Bot วิเคราะห์แนวโน้มประจำสัปดาห์ด้วย AI และส่งออกรายงาน PDF ภาษาไทย
            </p>
          </div>

          <div className="border-t border-slate-100 pt-4 text-xs text-slate-500 space-y-1.5">
            <div>ครอบคลุม 7 หน่วยบริการแม่ข่ายและ รพ.สต. ในอำเภอดอนพุด (รหัส 1907)</div>
            <div>จัดเก็บเกณฑ์เป้าหมายและประวัติรายงานบนฐานข้อมูลกลางซิงค์ข้ามอุปกรณ์</div>
          </div>

          {authError && (
            <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-xs rounded-lg p-3">
              {authError}
            </div>
          )}

          <button
            onClick={() => void handleSignIn()}
            disabled={signingIn}
            className="w-full flex items-center justify-center gap-2.5 px-4 py-3 bg-[#0F766E] text-white text-sm font-medium rounded-lg hover:bg-[#0D5E58] transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            {signingIn && <Loader2 className="w-4 h-4 animate-spin" />}
            {signingIn ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบด้วย Google Account'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
    <div className="min-h-screen bg-[#F6F8FA] flex flex-col lg:flex-row">
      {/* Desktop Sidebar (256px) */}
      <aside className="no-print hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-white border-r border-slate-200 min-h-screen">
        <div className="px-6 py-5 border-b border-slate-200">
          <div className="text-base font-bold text-slate-900 tracking-tight whitespace-nowrap">
            NCDs คปสอ. ดอนพุด
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            จ.สระบุรี · เขตสุขภาพที่ 4 · 1907
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-4 overflow-y-auto" aria-label="เมนูหลัก">
          {visibleNavGroups.map((group) => (
            <div key={group.label} className="space-y-1">
              <div className="px-3 pb-1 text-[11px] font-semibold text-slate-400 tracking-wide">
                {group.label}
              </div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                const badgeCount =
                  item.id === 'calendar'
                    ? dueSoonCalendarCount
                    : item.id === 'actions'
                      ? openActionPlanCount
                      : item.id === 'submissions'
                        ? pendingSubmissionsCount
                        : 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`w-full flex items-center gap-3 px-3.5 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#F0FDFA] text-[#0F766E]'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate flex-1 text-left">{item.label}</span>
                    {badgeCount > 0 && (
                      <span
                        className={`text-[11px] font-mono font-semibold tabular-nums px-1.5 py-0.5 rounded shrink-0 ${
                          item.id === 'actions'
                            ? 'bg-[#FEF2F2] text-[#B91C1C]'
                            : 'bg-[#FEF3C7] text-[#B45309]'
                        }`}
                      >
                        {badgeCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="text-xs space-y-1">
            <div className="font-medium text-slate-900 truncate">
              {user.displayName || 'เจ้าหน้าที่ NCDs'}
            </div>
            <div className="text-slate-500 truncate">{user.email}</div>
            <div className="inline-flex items-center gap-1 pt-0.5 text-[11px] font-medium text-[#0F766E]">
              {!isAdminUser && <Eye className="w-3 h-3 shrink-0" />}
              <span className="truncate">
                {isAdminUser
                  ? 'สิทธิ์: ผู้ดูแลระบบหลัก (แก้ไขได้)'
                  : assignedUnitName
                    ? `สิทธิ์: ${assignedUnitName} (อัปเดตแผนตนเองได้)`
                    : 'สิทธิ์: ทีมงาน (ดูอย่างเดียว / รอเลือกหน่วย)'}
              </span>
            </div>
          </div>
          <button
            onClick={() => void handleSignOut()}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 border border-slate-200 text-xs font-medium text-slate-700 rounded-lg hover:bg-slate-50 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            ออกจากระบบ
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-64 max-w-[80vw] bg-white h-full flex flex-col border-r border-slate-200 z-10">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <span className="font-bold text-slate-900">NCDs คปสอ. ดอนพุด</span>
              <button
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-900"
                aria-label="ปิดเมนู"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-4 overflow-y-auto">
              {visibleNavGroups.map((group) => (
                <div key={group.label} className="space-y-1">
                  <div className="px-3 pb-1 text-[11px] font-semibold text-slate-400 tracking-wide">
                    {group.label}
                  </div>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    const badgeCount =
                      item.id === 'calendar'
                        ? dueSoonCalendarCount
                        : item.id === 'actions'
                          ? openActionPlanCount
                          : item.id === 'submissions'
                            ? pendingSubmissionsCount
                            : 0;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveTab(item.id);
                          setMobileMenuOpen(false);
                        }}
                        className={`w-full flex items-center gap-3 px-3.5 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-[#F0FDFA] text-[#0F766E]'
                            : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="flex-1 text-left truncate">{item.label}</span>
                        {badgeCount > 0 && (
                          <span
                            className={`text-[11px] font-mono font-semibold tabular-nums px-1.5 py-0.5 rounded shrink-0 ${
                              item.id === 'actions'
                                ? 'bg-[#FEF2F2] text-[#B91C1C]'
                                : 'bg-[#FEF3C7] text-[#B45309]'
                            }`}
                          >
                            {badgeCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
            <div className="p-4 border-t border-slate-200 space-y-2">
              <div className="text-[11px] font-medium text-[#0F766E]">
                {isAdminUser
                  ? 'สิทธิ์: ผู้ดูแลระบบหลัก'
                  : assignedUnitName
                    ? `สิทธิ์: ${assignedUnitName} (อัปเดตแผนตนเอง)`
                    : 'สิทธิ์: ทีมงาน (ดูอย่างเดียว)'}
              </div>
              <button
                onClick={() => void handleSignOut()}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 border border-slate-200 text-xs font-medium text-slate-700 rounded-lg hover:bg-slate-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                ออกจากระบบ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumbs left + Fiscal Year filter + action buttons right */}
        <header className="no-print min-h-14 bg-white border-b border-slate-200 px-4 lg:px-8 py-2 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              aria-label="เปิดเมนู"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline whitespace-nowrap">
                คปสอ. ดอนพุด
              </span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-semibold text-slate-900 truncate">
                {NAV_LABELS[activeTab]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1">
              <span className="hidden md:inline whitespace-nowrap">ปีงบฯ</span>
              <select
                value={selectedFiscalYear}
                onChange={(e) => setSelectedFiscalYear(e.target.value)}
                aria-label="เลือกปีงบประมาณ"
                className="bg-transparent text-xs font-semibold text-slate-900 focus:outline-none cursor-pointer"
              >
                <option value="all">ทุกปีงบประมาณ</option>
                {availableFiscalYears.map((fy) => (
                  <option key={fy} value={fy}>
                    {fy}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              onClick={handleQuickPrintPdf}
              disabled={!latestSnapshot}
              title="พิมพ์รายงาน PDF ภาษาไทยทันที (ภาพรวมอำเภอ A4)"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 bg-white text-slate-800 text-xs font-medium rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5 text-[#0F766E]" />
              <span className="hidden sm:inline">พิมพ์ PDF ด่วน</span>
            </button>

            <button
              type="button"
              onClick={() => setPresentationOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#0F766E] bg-[#F0FDFA] text-[#0F766E] text-xs font-medium rounded-lg hover:bg-[#CCFBF1] transition-colors whitespace-nowrap shrink-0"
            >
              <Presentation className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">โหมดนำเสนอ</span>
            </button>

            {isAdminUser && (
              <button
                onClick={() => setActiveTab('sync')}
                className="px-3 py-1.5 border border-slate-300 bg-white text-slate-800 text-xs font-medium rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                ซิงค์ HDC
              </button>
            )}
            <button
              onClick={() => setActiveTab('report')}
              className="px-3 py-1.5 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] transition-colors whitespace-nowrap shrink-0"
            >
              ออกรายงาน
            </button>
          </div>
        </header>

        {/* Viewport Body */}
        <main className={`flex-1 p-4 lg:p-8 max-w-7xl w-full mx-auto ${quickPrinting ? 'no-print' : ''}`}>
          {loadingData && kpis.length === 0 ? (
            <div className="space-y-4">
              <div className="h-8 w-64 bg-slate-200 rounded animate-pulse" />
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-28 bg-white border border-slate-200 rounded-xl" />
                ))}
              </div>
              <div className="h-80 bg-white border border-slate-200 rounded-xl" />
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <OverviewView
                  kpis={coreKpis}
                  allKpis={kpis}
                  snapshots={filteredSnapshots}
                  latestSnapshot={latestSnapshot}
                  prevSnapshot={prevSnapshot}
                  onNavigateTab={(tab) => setActiveTab(tab)}
                  onSeedBaseline={handleSeedBaseline}
                  seeding={seeding}
                  canEdit={isAdminUser}
                />
              )}
              {activeTab === 'compare' && (
                <UnitComparisonView
                  kpis={coreKpis}
                  latestSnapshot={latestSnapshot}
                  prevSnapshot={prevSnapshot}
                  onNavigateSync={() => setActiveTab(isAdminUser ? 'sync' : 'overview')}
                  onSelectUnitScorecard={(code) => {
                    setScorecardHospcode(code);
                    setActiveTab('scorecard');
                  }}
                />
              )}
              {activeTab === 'scorecard' && (
                <UnitScorecardView
                  selectedHospcode={scorecardHospcode}
                  onSelectHospcode={setScorecardHospcode}
                  kpis={kpis}
                  latestSnapshot={latestSnapshot}
                  prevSnapshot={prevSnapshot}
                  actionPlans={filteredActionPlans}
                  meetingMinutes={filteredMeetingMinutes}
                  onNavigateTab={(tab) => setActiveTab(tab)}
                />
              )}
              {activeTab === 'service_plan' && (
                <ServicePlanView
                  uid={user.uid}
                  canEdit={isAdminUser}
                  kpis={kpis}
                  latestSnapshot={latestSnapshot}
                  settings={settings}
                  onRefresh={refreshWorkspace}
                  onToast={showToast}
                />
              )}
              {activeTab === 'quarterly' && (
                <QuarterlyComparisonView
                  kpis={kpis}
                  allSnapshots={snapshots}
                  defaultFiscalYear={selectedFiscalYear}
                />
              )}
              {activeTab === 'benchmark' && (
                <ProvincialBenchmarkView
                  kpis={kpis}
                  latestSnapshot={latestSnapshot}
                  canEdit={isAdminUser}
                  onNavigateSync={() => setActiveTab('sync')}
                />
              )}
              {activeTab === 'trends' && <TrendsView kpis={kpis} snapshots={filteredSnapshots} />}
              {activeTab === 'actions' && (
                <ActionPlanView
                  uid={user.uid}
                  canEdit={isAdminUser}
                  unitHospcode={userProfile?.unitHospcode || ''}
                  onAssignUnit={handleAssignUnit}
                  kpis={kpis}
                  latestSnapshot={latestSnapshot}
                  actionPlans={filteredActionPlans}
                  settings={settings}
                  selectedFiscalYear={selectedFiscalYear}
                  onNavigateCalendar={() => setActiveTab('calendar')}
                  onRefresh={refreshWorkspace}
                  onToast={showToast}
                />
              )}
              {activeTab === 'submissions' && (
                <TeamAndSubmissionsView
                  uid={user.uid}
                  isAdmin={isAdminUser}
                  adminEmail={user.email || ''}
                  userProfile={userProfile}
                  onAssignOwnUnit={handleAssignUnit}
                  kpis={kpis}
                  snapshots={snapshots}
                  selectedFiscalYear={selectedFiscalYear}
                  metricSubmissions={metricSubmissions}
                  teamUsers={teamUsers}
                  onRefresh={refreshWorkspace}
                  onToast={showToast}
                />
              )}
              {activeTab === 'analysis' && (
                <WeeklyAnalysisView
                  uid={user.uid}
                  canEdit={isAdminUser}
                  kpis={coreKpis}
                  latestSnapshot={latestSnapshot}
                  prevSnapshot={prevSnapshot}
                  reports={filteredReports}
                  settings={settings}
                  onRefresh={refreshWorkspace}
                  onToast={showToast}
                />
              )}
              {activeTab === 'calendar' && (
                <CalendarScheduleView
                  uid={user.uid}
                  canEdit={isAdminUser}
                  events={calendarEvents}
                  settings={settings}
                  onRefresh={refreshWorkspace}
                  onToast={showToast}
                />
              )}
              {activeTab === 'minutes' && (
                <MeetingMinutesView
                  uid={user.uid}
                  canEdit={isAdminUser}
                  kpis={kpis}
                  latestSnapshot={latestSnapshot}
                  prevSnapshot={prevSnapshot}
                  meetingMinutes={filteredMeetingMinutes}
                  settings={settings}
                  selectedFiscalYear={selectedFiscalYear}
                  onOpenPresentation={() => setPresentationOpen(true)}
                  onNavigateActions={() => setActiveTab('actions')}
                  onRefresh={refreshWorkspace}
                  onToast={showToast}
                />
              )}
              {isAdminUser && activeTab === 'sync' && (
                <SyncImportView
                  uid={user.uid}
                  kpis={coreKpis}
                  snapshots={snapshots}
                  latestSnapshot={latestSnapshot}
                  settings={settings}
                  syncLogs={syncLogs}
                  onRefresh={refreshWorkspace}
                  onSeedBaseline={handleSeedBaseline}
                  seeding={seeding}
                  onToast={showToast}
                />
              )}
              {isAdminUser && activeTab === 'targets' && (
                <TargetsTelegramView
                  uid={user.uid}
                  kpis={kpis}
                  latestSnapshot={latestSnapshot}
                  settings={settings}
                  onRefresh={refreshWorkspace}
                  onToast={showToast}
                />
              )}
              {activeTab === 'report' && (
                <ReportPrintView
                  kpis={kpis}
                  latestSnapshot={latestSnapshot}
                  prevSnapshot={prevSnapshot}
                  latestReport={latestReport}
                  latestMeetingMinute={latestMeetingMinute}
                  settings={settings}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Full-Screen Executive Presentation Mode */}
      <PresentationModeOverlay
        open={presentationOpen}
        onClose={() => setPresentationOpen(false)}
        kpis={kpis}
        latestSnapshot={latestSnapshot}
        prevSnapshot={prevSnapshot}
        actionPlans={filteredActionPlans}
        meetingMinutes={filteredMeetingMinutes}
        selectedFiscalYear={selectedFiscalYear}
      />

      {/* Transient Notification Toast */}
      {toast && (
        <div
          role="status"
          className={`no-print fixed bottom-5 right-5 z-50 max-w-md flex items-start gap-2.5 px-4 py-3 rounded-xl border text-sm bg-white shadow-sm ${
            toast.type === 'success'
              ? 'border-[#BBF7D0] text-[#15803D]'
              : 'border-[#FECACA] text-[#B91C1C]'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          )}
          <span className="text-slate-800 leading-snug">{toast.message}</span>
          <button
            onClick={() => setToast(null)}
            className="text-slate-400 hover:text-slate-700 ml-1 shrink-0"
            aria-label="ปิดการแจ้งเตือน"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>

      {/* Headless Printable Report rendered outside the flex shell for clean A4 print layout */}
      {quickPrinting && activeTab !== 'report' && (
        <ReportPrintView
          headlessPrintOnly
          kpis={kpis}
          latestSnapshot={latestSnapshot}
          prevSnapshot={prevSnapshot}
          latestReport={latestReport}
          latestMeetingMinute={latestMeetingMinute}
          settings={settings}
        />
      )}
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <DashboardShell />
    </ErrorBoundary>
  );
}
