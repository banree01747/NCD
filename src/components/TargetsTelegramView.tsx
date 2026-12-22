import React, { useEffect, useState } from 'react';
import { Loader2, Save, Send } from 'lucide-react';
import { getAuthHeader } from '../lib/firebase';
import { formatApiUnavailableError, safeReadJson } from '../lib/hdc-client';
import { saveAppSettings, updateKpiTarget } from '../lib/firestore-service';
import {
  evaluateKpiStatus,
  getStatusLabel,
  isServicePlanGroup,
  KPI_GROUP_META,
  type AppSettingRecord,
  type KpiDirection,
  type KpiTargetRecord,
  type NcdSnapshotRecord,
} from '../lib/ncd-domain';

interface Props {
  uid: string;
  kpis: KpiTargetRecord[];
  latestSnapshot: NcdSnapshotRecord | null;
  settings: AppSettingRecord | null;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error', message: string) => void;
}

interface DraftTarget {
  targetPass: string;
  targetWarn: string;
  direction: KpiDirection;
  hdcTable: string;
  customEndpoint: string;
}

const MISSING_CENTRAL_TABLES = new Set(['dm_suspected_fu', 'ht_suspected_fu', 'ncd_mortality']);

function isValidMophEndpointOrEmpty(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    return parsed.protocol === 'https:' && (host === 'moph.go.th' || host.endsWith('.moph.go.th'));
  } catch {
    return false;
  }
}

export const TargetsTelegramView: React.FC<Props> = ({
  uid,
  kpis,
  latestSnapshot,
  settings,
  onRefresh,
  onToast,
}) => {
  const [drafts, setDrafts] = useState<Record<string, DraftTarget>>({});
  const [savingKpiId, setSavingKpiId] = useState<string | null>(null);
  const [kpiScope, setKpiScope] = useState<'all' | 'core' | 'service_plan'>('all');

  const [telegramEnabled, setTelegramEnabled] = useState(Boolean(settings?.telegramEnabled));
  const [telegramChatId, setTelegramChatId] = useState(settings?.telegramChatId || '');
  const [alertOnBelowTarget, setAlertOnBelowTarget] = useState(
    settings?.alertOnBelowTarget ?? true
  );
  const [alertWeeklyDigest, setAlertWeeklyDigest] = useState(
    settings?.alertWeeklyDigest ?? true
  );
  const [tokenConfigured, setTokenConfigured] = useState<boolean | null>(null);
  const [savingTelegram, setSavingTelegram] = useState(false);
  const [testingTelegram, setTestingTelegram] = useState(false);

  useEffect(() => {
    const next: Record<string, DraftTarget> = {};
    for (const k of kpis) {
      next[k.id] = {
        targetPass: String(k.targetPass),
        targetWarn: String(k.targetWarn),
        direction: k.direction,
        hdcTable: k.hdcTable,
        customEndpoint: settings?.customEndpoints?.[k.code] || '',
      };
    }
    setDrafts(next);
  }, [kpis, settings]);

  useEffect(() => {
    if (settings) {
      setTelegramEnabled(settings.telegramEnabled);
      setTelegramChatId(settings.telegramChatId);
      setAlertOnBelowTarget(settings.alertOnBelowTarget);
      setAlertWeeklyDigest(settings.alertWeeklyDigest);
    }
  }, [settings]);

  useEffect(() => {
    let active = true;
    const checkStatus = async () => {
      try {
        const headers = await getAuthHeader();
        const resp = await fetch('/api/telegram/status', { headers });
        const parsed = await safeReadJson<{ tokenConfigured?: boolean }>(resp);
        if (!resp.ok || !parsed.isJson || !active) return;
        if (active) setTokenConfigured(Boolean(parsed.data?.tokenConfigured));
      } catch {
        if (active) setTokenConfigured(false);
      }
    };
    void checkStatus();
    return () => {
      active = false;
    };
  }, []);

  const handleSaveKpi = async (kpi: KpiTargetRecord) => {
    const draft = drafts[kpi.id];
    if (!draft) return;
    const passVal = Number(draft.targetPass);
    const warnVal = Number(draft.targetWarn);
    if (!Number.isFinite(passVal) || !Number.isFinite(warnVal) || passVal < 0 || warnVal < 0) {
      onToast('error', 'กรุณากรอกค่าเกณฑ์เป้าหมายเป็นตัวเลขที่มากกว่าหรือเท่ากับ 0');
      return;
    }
    const endpointTrimmed = draft.customEndpoint.trim();
    if (!isValidMophEndpointOrEmpty(endpointTrimmed)) {
      onToast('error', 'URL เฉพาะตารางต้องขึ้นต้นด้วย https:// และเป็นโดเมน *.moph.go.th เท่านั้น');
      return;
    }

    setSavingKpiId(kpi.id);
    try {
      await updateKpiTarget(kpi.id, {
        targetPass: passVal,
        targetWarn: warnVal,
        direction: draft.direction,
        hdcTable: draft.hdcTable.trim() || kpi.hdcTable,
      });

      const currentEndpoint = settings?.customEndpoints?.[kpi.code] || '';
      if (settings && endpointTrimmed !== currentEndpoint) {
        const nextCustomEndpoints: Record<string, string> = {
          ...(settings.customEndpoints || {}),
        };
        if (endpointTrimmed) {
          nextCustomEndpoints[kpi.code] = endpointTrimmed.slice(0, 300);
        } else {
          delete nextCustomEndpoints[kpi.code];
        }
        await saveAppSettings(uid, settings.id, {
          districtName: settings.districtName,
          provinceName: settings.provinceName,
          changwatCode: settings.changwatCode,
          amphurCode: settings.amphurCode,
          healthRegion: settings.healthRegion,
          hdcBaseUrl: settings.hdcBaseUrl,
          fiscalYear: settings.fiscalYear,
          autoSyncEnabled: settings.autoSyncEnabled,
          autoSyncHour: settings.autoSyncHour,
          telegramEnabled: settings.telegramEnabled,
          telegramChatId: settings.telegramChatId,
          alertOnBelowTarget: settings.alertOnBelowTarget,
          alertWeeklyDigest: settings.alertWeeklyDigest,
          customEndpoints: nextCustomEndpoints,
        });
      }

      await onRefresh();
      onToast('success', `อัปเดตเกณฑ์และลิงก์ HDC "${kpi.shortLabel}" เรียบร้อย`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถบันทึกเกณฑ์เป้าหมายได้');
    } finally {
      setSavingKpiId(null);
    }
  };

  const handleSaveTelegram = async () => {
    if (!settings) return;
    setSavingTelegram(true);
    try {
      await saveAppSettings(uid, settings.id, {
        districtName: settings.districtName,
        provinceName: settings.provinceName,
        changwatCode: settings.changwatCode,
        amphurCode: settings.amphurCode,
        healthRegion: settings.healthRegion,
        hdcBaseUrl: settings.hdcBaseUrl,
        fiscalYear: settings.fiscalYear,
        autoSyncEnabled: settings.autoSyncEnabled,
        autoSyncHour: settings.autoSyncHour,
        telegramEnabled,
        telegramChatId: telegramChatId.trim(),
        alertOnBelowTarget,
        alertWeeklyDigest,
        customEndpoints: settings.customEndpoints || {},
      });
      await onRefresh();
      onToast('success', 'บันทึกการตั้งค่าแจ้งเตือน Telegram เรียบร้อย');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถบันทึกการตั้งค่าได้');
    } finally {
      setSavingTelegram(false);
    }
  };

  const handleTestTelegram = async () => {
    setTestingTelegram(true);
    try {
      const headers = await getAuthHeader();
      const belowKpis = latestSnapshot
        ? kpis
            .filter((k) => {
              const m = latestSnapshot.districtMetrics[k.code];
              return (
                m &&
                evaluateKpiStatus(m.rate, k.targetPass, k.targetWarn, k.direction) === 'below'
              );
            })
            .map((k) => {
              const m = latestSnapshot.districtMetrics[k.code];
              return `• ${k.shortLabel}: ${m?.rate.toFixed(2)} ${k.unit} (เป้า ${k.targetPass})`;
            })
        : [];

      const message = [
        '🔔 ทดสอบการแจ้งเตือน — NCDs คปสอ. ดอนพุด จ.สระบุรี',
        `เวลาส่ง: ${new Date().toLocaleString('th-TH')}`,
        belowKpis.length > 0
          ? `\nตัวชี้วัดที่ต่ำกว่าเกณฑ์ปัจจุบัน (${belowKpis.length} ตัว):\n${belowKpis.join('\n')}`
          : '\nเชื่อมต่อระบบแจ้งเตือน Telegram Bot สำเร็จพร้อมใช้งาน',
      ].join('\n');

      const resp = await fetch('/api/telegram/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          chatId: telegramChatId.trim(),
          message,
        }),
      });
      const parsed = await safeReadJson<{ error?: string; ok?: boolean }>(resp);
      if (!resp.ok || !parsed.isJson || !parsed.data?.ok) {
        onToast('error', formatApiUnavailableError(parsed, 'ส่งข้อความทดสอบไม่สำเร็จ'));
        return;
      }
      onToast('success', 'ส่งข้อความทดสอบไปยัง Telegram เรียบร้อยแล้ว');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการส่ง Telegram');
    } finally {
      setTestingTelegram(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h2 className="text-xl font-semibold text-slate-900">
          ปรับเกณฑ์เป้าหมายตัวชี้วัด & แจ้งเตือน Telegram Bot
        </h2>
        <p className="text-xs text-slate-500 mt-1">
          การปรับเปลี่ยนเกณฑ์เป้าหมายจะมีผลทันทีกับกราฟ ตารางสรุป และการแจ้งเตือนทุกหน้า
        </p>
      </div>

      {/* Telegram Bot config */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">ตั้งค่าการแจ้งเตือน Telegram</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              เพื่อความปลอดภัย ระบบอ่านค่า <span className="font-mono">TELEGRAM_BOT_TOKEN</span>{' '}
              จากช่อง <strong>Settings &gt; Secrets</strong> บนเซิร์ฟเวอร์เท่านั้น
              · สถานะคีย์บนเซิร์ฟเวอร์:{' '}
              <span
                className={`font-medium ${
                  tokenConfigured === true
                    ? 'text-[#15803D]'
                    : tokenConfigured === false
                    ? 'text-[#B45309]'
                    : 'text-slate-500'
                }`}
              >
                {tokenConfigured === true
                  ? 'ตั้งค่าแล้ว'
                  : tokenConfigured === false
                  ? 'ยังไม่พบ TELEGRAM_BOT_TOKEN'
                  : 'กำลังตรวจสอบ'}
              </span>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => void handleTestTelegram()}
              disabled={testingTelegram}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 text-xs font-medium text-slate-800 rounded-lg hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {testingTelegram ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              ส่งข้อความทดสอบ
            </button>
            <button
              onClick={() => void handleSaveTelegram()}
              disabled={savingTelegram}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              {savingTelegram ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่า'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Telegram Chat ID (กลุ่ม คปสอ. หรือผู้บริหาร)
            </label>
            <input
              type="text"
              value={telegramChatId}
              onChange={(e) => setTelegramChatId(e.target.value)}
              placeholder="เช่น -1001234567890"
              className="w-full text-sm font-mono border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#0F766E]"
            />
          </div>
          <div className="flex flex-col justify-center gap-2 text-sm text-slate-800">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={telegramEnabled}
                onChange={(e) => setTelegramEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#0F766E]"
              />
              เปิดใช้งานการส่งแจ้งเตือนผ่าน Telegram
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={alertOnBelowTarget}
                onChange={(e) => setAlertOnBelowTarget(e.target.checked)}
                className="w-4 h-4 accent-[#0F766E]"
              />
              แจ้งเตือนเมื่อพบตัวชี้วัดต่ำกว่าเกณฑ์เป้าหมาย
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={alertWeeklyDigest}
                onChange={(e) => setAlertWeeklyDigest(e.target.checked)}
                className="w-4 h-4 accent-[#0F766E]"
              />
              รองรับส่งบทสรุปแนวโน้มประจำสัปดาห์เข้ากลุ่ม
            </label>
          </div>
        </div>
      </div>

      {/* Customizable KPI Threshold & Custom Endpoint Editor */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              กำหนดเกณฑ์เป้าหมายและลิงก์ HDC รายตัวชี้วัด ({kpis.length} ตัวชี้วัด)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              สามารถระบุลิงก์ API ระดับจังหวัด/เขต (<span className="font-mono">https://*.moph.go.th/...</span>) แยกเฉพาะตัวชี้วัด ทั้งงาน NCDs มาตรฐานและ Service Plan
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
            {(
              [
                { id: 'all', label: 'ทั้งหมด' },
                { id: 'core', label: 'NCDs หลัก' },
                { id: 'service_plan', label: 'Service Plan' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setKpiScope(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  kpiScope === opt.id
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
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-5">ตัวชี้วัด</th>
                <th className="py-3 px-3">ตาราง HDC</th>
                <th className="py-3 px-3">URL เฉพาะจังหวัด/เขต (ถ้ามี)</th>
                <th className="py-3 px-3">ทิศทาง</th>
                <th className="py-3 px-3 text-right">เกณฑ์ผ่าน</th>
                <th className="py-3 px-3 text-right">เกณฑ์เฝ้าระวัง</th>
                <th className="py-3 px-3 text-right">ค่าปัจจุบัน</th>
                <th className="py-3 px-5 text-right">บันทึก</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {kpis
                .filter((kpi) => {
                  if (kpiScope === 'core') return !isServicePlanGroup(kpi.group);
                  if (kpiScope === 'service_plan') return isServicePlanGroup(kpi.group);
                  return true;
                })
                .map((kpi) => {
                const draft = drafts[kpi.id];
                const cur = latestSnapshot?.districtMetrics[kpi.code];
                const isSupplemental = MISSING_CENTRAL_TABLES.has(kpi.code);
                const previewStatus =
                  cur && draft
                    ? evaluateKpiStatus(
                        cur.rate,
                        Number(draft.targetPass),
                        Number(draft.targetWarn),
                        draft.direction
                      )
                    : null;

                return (
                  <tr key={kpi.id} className="hover:bg-slate-50">
                    <td className="py-3 px-5">
                      <div className="font-medium text-slate-900">{kpi.titleTh}</div>
                      <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2">
                        <span>{KPI_GROUP_META[kpi.group].shortLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span>หน่วย {kpi.unit}</span>
                        {isSupplemental && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#B45309]">ไม่มีบน Open Data กลาง</span>
                          </>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <input
                        type="text"
                        value={draft?.hdcTable ?? kpi.hdcTable}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [kpi.id]: { ...prev[kpi.id], hdcTable: e.target.value },
                          }))
                        }
                        className="w-32 text-xs font-mono border border-slate-300 rounded px-2 py-1.5"
                      />
                    </td>
                    <td className="py-3 px-3">
                      <input
                        type="url"
                        value={draft?.customEndpoint ?? ''}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [kpi.id]: { ...prev[kpi.id], customEndpoint: e.target.value },
                          }))
                        }
                        placeholder="ใช้ค่าหลัก หรือ https://...moph.go.th"
                        className="w-52 text-xs font-mono border border-slate-300 rounded px-2 py-1.5 focus:outline-none focus:border-[#0F766E]"
                        aria-label={`URL เฉพาะสำหรับ ${kpi.shortLabel}`}
                      />
                    </td>
                    <td className="py-3 px-3">
                      <select
                        value={draft?.direction ?? kpi.direction}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [kpi.id]: {
                              ...prev[kpi.id],
                              direction: e.target.value as KpiDirection,
                            },
                          }))
                        }
                        className="text-xs border border-slate-300 rounded px-2 py-1.5 bg-white"
                      >
                        <option value="higher_better">สูงกว่ายิ่งดี</option>
                        <option value="lower_better">ต่ำกว่ายิ่งดี</option>
                      </select>
                    </td>
                    <td className="py-3 px-3 text-right">
                      <input
                        type="number"
                        step="0.1"
                        value={draft?.targetPass ?? String(kpi.targetPass)}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [kpi.id]: { ...prev[kpi.id], targetPass: e.target.value },
                          }))
                        }
                        className="w-20 text-right text-xs font-mono tabular-nums border border-slate-300 rounded px-2 py-1.5"
                      />
                    </td>
                    <td className="py-3 px-3 text-right">
                      <input
                        type="number"
                        step="0.1"
                        value={draft?.targetWarn ?? String(kpi.targetWarn)}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [kpi.id]: { ...prev[kpi.id], targetWarn: e.target.value },
                          }))
                        }
                        className="w-20 text-right text-xs font-mono tabular-nums border border-slate-300 rounded px-2 py-1.5"
                      />
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      {cur ? (
                        <div>
                          <div className="font-mono text-xs font-medium text-slate-900 tabular-nums">
                            {cur.rate.toFixed(2)} {kpi.unit}
                          </div>
                          {previewStatus && (
                            <div
                              className={`text-[11px] font-medium ${
                                previewStatus === 'pass'
                                  ? 'text-[#15803D]'
                                  : previewStatus === 'warn'
                                  ? 'text-[#B45309]'
                                  : 'text-[#B91C1C]'
                              }`}
                            >
                              {getStatusLabel(previewStatus)}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">-</span>
                      )}
                    </td>
                    <td className="py-3 px-5 text-right">
                      <button
                        onClick={() => void handleSaveKpi(kpi)}
                        disabled={savingKpiId === kpi.id}
                        className="px-3 py-1.5 border border-slate-300 text-xs font-medium text-slate-800 rounded-lg hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        {savingKpiId === kpi.id ? 'บันทึก...' : 'บันทึก'}
                      </button>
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
