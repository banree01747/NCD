import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  CheckCircle2,
  Database,
  FileDown,
  Layers,
  LineChart,
  Loader2,
  LogOut,
  Menu,
  SlidersHorizontal,
  Sparkles,
  X,
  AlertCircle,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OverviewView } from './components/OverviewView';
import { ReportPrintView } from './components/ReportPrintView';
import { ServicePlanView } from './components/ServicePlanView';
import { SyncImportView } from './components/SyncImportView';
import { TargetsTelegramView } from './components/TargetsTelegramView';
import { TrendsView } from './components/TrendsView';
import { UnitComparisonView } from './components/UnitComparisonView';
import { WeeklyAnalysisView } from './components/WeeklyAnalysisView';
import { auth, googleProvider, testFirestoreConnection } from './lib/firebase';
import {
  ensureUserProfile,
  initializeDefaultKpisAndSettings,
  initializeMissingServicePlanKpis,
  loadAllWorkspaceData,
  seedBaselineSnapshotsExplicit,
} from './lib/firestore-service';
import {
  isServicePlanGroup,
  type AppSettingRecord,
  type KpiTargetRecord,
  type NcdSnapshotRecord,
  type SyncLogRecord,
  type WeeklyReportRecord,
} from './lib/ncd-domain';

type NavTab =
  | 'overview'
  | 'compare'
  | 'service_plan'
  | 'trends'
  | 'analysis'
  | 'sync'
  | 'targets'
  | 'report';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'ภาพรวมอำเภอ', icon: BarChart3 },
  { id: 'compare', label: 'เปรียบเทียบ 7 หน่วยบริการ', icon: ArrowLeftRight },
  { id: 'service_plan', label: 'Service Plan 4 สาขา', icon: Layers },
  { id: 'trends', label: 'แนวโน้ม & หน่วยบริการ', icon: LineChart },
  { id: 'analysis', label: 'วิเคราะห์รายสัปดาห์', icon: Sparkles },
  { id: 'sync', label: 'ซิงค์ HDC & นำเข้า', icon: Database },
  { id: 'targets', label: 'เกณฑ์เป้า & Telegram', icon: SlidersHorizontal },
  { id: 'report', label: 'รายงาน PDF ภาษาไทย', icon: FileDown },
];

const NAV_LABELS: Record<NavTab, string> = {
  overview: 'ภาพรวมอำเภอ',
  compare: 'เปรียบเทียบ 7 หน่วยบริการ',
  service_plan: 'ข้อมูลตอบสนอง Service Plan 4 สาขา',
  trends: 'แนวโน้ม & หน่วยบริการ',
  analysis: 'วิเคราะห์รายสัปดาห์',
  sync: 'ซิงค์ HDC & นำเข้า',
  targets: 'เกณฑ์เป้า & Telegram',
  report: 'รายงาน PDF ภาษาไทย',
};

function DashboardShell() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string>('');

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [loadingData, setLoadingData] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [kpis, setKpis] = useState<KpiTargetRecord[]>([]);
  const [snapshots, setSnapshots] = useState<NcdSnapshotRecord[]>([]);
  const [reports, setReports] = useState<WeeklyReportRecord[]>([]);
  const [syncLogs, setSyncLogs] = useState<SyncLogRecord[]>([]);
  const [settings, setSettings] = useState<AppSettingRecord | null>(null);

  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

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
    setLoadingData(true);
    try {
      await ensureUserProfile(user);
      let data = await loadAllWorkspaceData(user.uid);
      // Initialize default KPI definitions and district config once for first-time user
      if (data.kpis.length === 0 || !data.settings) {
        await initializeDefaultKpisAndSettings(user.uid);
        data = await loadAllWorkspaceData(user.uid);
      } else {
        const addedSp = await initializeMissingServicePlanKpis(user.uid, data.kpis);
        if (addedSp) {
          data = await loadAllWorkspaceData(user.uid);
        }
      }
      setKpis(data.kpis);
      setSnapshots(data.snapshots);
      setReports(data.reports);
      setSyncLogs(data.syncLogs);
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
      setSettings(null);
    }
  }, [authReady, user, refreshWorkspace]);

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
    if (!user) return;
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

  const coreKpis = useMemo(
    () => kpis.filter((k) => !isServicePlanGroup(k.group)),
    [kpis]
  );
  const latestSnapshot = snapshots[0] || null;
  const prevSnapshot = snapshots[1] || null;
  const latestReport = reports[0] || null;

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

        <nav className="flex-1 p-3 space-y-1" aria-label="เมนูหลัก">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#F0FDFA] text-[#0F766E]'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="text-xs">
            <div className="font-medium text-slate-900 truncate">
              {user.displayName || 'เจ้าหน้าที่ NCDs'}
            </div>
            <div className="text-slate-500 truncate">{user.email}</div>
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
            <nav className="flex-1 p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#F0FDFA] text-[#0F766E]'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200">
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
        {/* Top Bar Contract: Breadcrumbs left + 1-2 action buttons right */}
        <header className="no-print h-14 bg-white border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-4 shrink-0">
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
            <button
              onClick={() => setActiveTab('sync')}
              className="px-3.5 py-1.5 border border-slate-300 bg-white text-slate-800 text-xs font-medium rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              ซิงค์ HDC
            </button>
            <button
              onClick={() => setActiveTab('report')}
              className="px-3.5 py-1.5 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] transition-colors whitespace-nowrap shrink-0"
            >
              ออก PDF
            </button>
          </div>
        </header>

        {/* Viewport Body */}
        <main className="flex-1 p-4 lg:p-8 max-w-7xl w-full mx-auto">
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
                  latestSnapshot={latestSnapshot}
                  prevSnapshot={prevSnapshot}
                  onNavigateTab={(tab) => setActiveTab(tab)}
                  onSeedBaseline={handleSeedBaseline}
                  seeding={seeding}
                />
              )}
              {activeTab === 'compare' && (
                <UnitComparisonView
                  kpis={coreKpis}
                  latestSnapshot={latestSnapshot}
                  prevSnapshot={prevSnapshot}
                  onNavigateSync={() => setActiveTab('sync')}
                />
              )}
              {activeTab === 'service_plan' && (
                <ServicePlanView
                  uid={user.uid}
                  kpis={kpis}
                  latestSnapshot={latestSnapshot}
                  settings={settings}
                  onRefresh={refreshWorkspace}
                  onToast={showToast}
                />
              )}
              {activeTab === 'trends' && <TrendsView kpis={kpis} snapshots={snapshots} />}
              {activeTab === 'analysis' && (
                <WeeklyAnalysisView
                  uid={user.uid}
                  kpis={coreKpis}
                  latestSnapshot={latestSnapshot}
                  prevSnapshot={prevSnapshot}
                  reports={reports}
                  settings={settings}
                  onRefresh={refreshWorkspace}
                  onToast={showToast}
                />
              )}
              {activeTab === 'sync' && (
                <SyncImportView
                  uid={user.uid}
                  kpis={coreKpis}
                  latestSnapshot={latestSnapshot}
                  settings={settings}
                  syncLogs={syncLogs}
                  onRefresh={refreshWorkspace}
                  onSeedBaseline={handleSeedBaseline}
                  seeding={seeding}
                  onToast={showToast}
                />
              )}
              {activeTab === 'targets' && (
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
                  settings={settings}
                />
              )}
            </>
          )}
        </main>
      </div>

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
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <DashboardShell />
    </ErrorBoundary>
  );
}
