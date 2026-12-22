import React, { useMemo, useState } from 'react';
import { FileText, Loader2, Send, Sparkles } from 'lucide-react';
import { getAuthHeader } from '../lib/firebase';
import { formatApiUnavailableError, safeReadJson } from '../lib/hdc-client';
import { markReportTelegramSent, saveWeeklyReport } from '../lib/firestore-service';
import {
  evaluateKpiStatus,
  formatThaiDate,
  getStatusLabel,
  type AppSettingRecord,
  type KpiStatus,
  type KpiTargetRecord,
  type NcdSnapshotRecord,
  type WeeklyReportRecord,
  type WowHighlight,
} from '../lib/ncd-domain';

interface Props {
  uid: string;
  canEdit?: boolean;
  kpis: KpiTargetRecord[];
  latestSnapshot: NcdSnapshotRecord | null;
  prevSnapshot: NcdSnapshotRecord | null;
  reports: WeeklyReportRecord[];
  settings: AppSettingRecord | null;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error', message: string) => void;
}

const STATUS_COLOR: Record<KpiStatus, string> = {
  pass: 'text-[#15803D]',
  warn: 'text-[#B45309]',
  below: 'text-[#B91C1C]',
};

export const WeeklyAnalysisView: React.FC<Props> = ({
  uid,
  canEdit = true,
  kpis,
  latestSnapshot,
  prevSnapshot,
  reports,
  settings,
  onRefresh,
  onToast,
}) => {
  const [analyzing, setAnalyzing] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);

  const wowHighlights = useMemo<WowHighlight[]>(() => {
    if (!latestSnapshot) return [];
    return kpis
      .map((kpi) => {
        const cur = latestSnapshot.districtMetrics[kpi.code];
        const prev = prevSnapshot?.districtMetrics[kpi.code];
        if (!cur) return null;
        return {
          code: kpi.code,
          titleTh: kpi.titleTh,
          rate: cur.rate,
          prevRate: prev?.rate ?? null,
          delta: prev ? Number((cur.rate - prev.rate).toFixed(2)) : null,
          status: evaluateKpiStatus(cur.rate, kpi.targetPass, kpi.targetWarn, kpi.direction),
        };
      })
      .filter((x): x is WowHighlight => x !== null);
  }, [kpis, latestSnapshot, prevSnapshot]);

  const unitHighlights = useMemo(() => {
    if (!latestSnapshot) return [];
    return latestSnapshot.unitSummaries.map((u) => {
      let passCount = 0;
      let belowCount = 0;
      let weakestKpi = '-';
      let weakestScore = Infinity;
      let weakestRate: number | null = null;

      for (const kpi of kpis) {
        const m = u.metrics[kpi.code];
        if (!m) continue;
        const st = evaluateKpiStatus(m.rate, kpi.targetPass, kpi.targetWarn, kpi.direction);
        if (st === 'pass') passCount += 1;
        if (st === 'below') belowCount += 1;

        const normalizedGap =
          kpi.direction === 'higher_better'
            ? m.rate - kpi.targetPass
            : kpi.targetPass - m.rate;
        if (normalizedGap < weakestScore) {
          weakestScore = normalizedGap;
          weakestKpi = kpi.shortLabel;
          weakestRate = m.rate;
        }
      }

      return {
        hospcode: u.hospcode,
        name: u.name,
        tambon: u.tambon,
        passCount,
        belowCount,
        weakestKpi,
        weakestRate,
      };
    });
  }, [latestSnapshot, kpis]);

  const handleRunAiAnalysis = async () => {
    if (!latestSnapshot) {
      onToast('error', 'ยังไม่มีข้อมูล snapshot ล่าสุดสำหรับวิเคราะห์');
      return;
    }
    setAnalyzing(true);
    try {
      const authHeaders = await getAuthHeader();
      const kpiComparisons = kpis
        .map((kpi) => {
          const cur = latestSnapshot.districtMetrics[kpi.code];
          const prev = prevSnapshot?.districtMetrics[kpi.code];
          if (!cur) return null;
          return {
            code: kpi.code,
            titleTh: kpi.titleTh,
            group: kpi.group,
            rate: cur.rate,
            prevRate: prev?.rate ?? null,
            delta: prev ? Number((cur.rate - prev.rate).toFixed(2)) : null,
            targetPass: kpi.targetPass,
            direction: kpi.direction,
            unit: kpi.unit,
            status: evaluateKpiStatus(cur.rate, kpi.targetPass, kpi.targetWarn, kpi.direction),
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const resp = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          weekLabel: latestSnapshot.periodLabel,
          districtName: `${settings?.districtName || 'คปสอ. ดอนพุด'} จ.${settings?.provinceName || 'สระบุรี'}`,
          periodLabel: `ข้อมูล ณ ${formatThaiDate(latestSnapshot.snapshotDate)}`,
          sourceLabel: latestSnapshot.sourceLabel,
          kpiComparisons,
          unitHighlights,
        }),
      });
      const parsed = await safeReadJson<{
        error?: string;
        headlineTh?: string;
        summaryTh?: string;
        strengths?: string[];
        urgentUnits?: string[];
        actionPlan?: string[];
      }>(resp);
      const data = parsed.data || {};

      if (!resp.ok || !parsed.isJson || !data.summaryTh) {
        onToast(
          'error',
          formatApiUnavailableError(parsed, 'ไม่สามารถวิเคราะห์แนวโน้มด้วย AI ได้')
        );
        return;
      }

      await saveWeeklyReport(uid, {
        weekLabel: latestSnapshot.periodLabel,
        snapshotId: latestSnapshot.id,
        prevSnapshotId: prevSnapshot?.id || '',
        headlineTh: data.headlineTh || `สรุปแนวโน้ม ${latestSnapshot.periodLabel}`,
        summaryTh: data.summaryTh,
        strengths: data.strengths || [],
        urgentUnits: data.urgentUnits || [],
        actionPlan: data.actionPlan || [],
        wowHighlights,
        generatedBy: 'gemini_ai',
        telegramSent: false,
      });

      await onRefresh();
      onToast('success', 'วิเคราะห์แนวโน้มประจำสัปดาห์ด้วย AI และบันทึกลงฐานข้อมูลเรียบร้อย');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการวิเคราะห์');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSendTelegramReport = async (report: WeeklyReportRecord) => {
    setSendingId(report.id);
    try {
      const authHeaders = await getAuthHeader();
      const lines = [
        `📊 รายงานสรุปแนวโน้ม NCDs ประจำสัปดาห์ — คปสอ. ดอนพุด`,
        `รอบรายงาน: ${report.weekLabel}`,
        report.headlineTh ? `\n${report.headlineTh}` : '',
        `\n📝 สรุปผู้บริหาร:\n${report.summaryTh}`,
        report.urgentUnits.length > 0
          ? `\n⚠️ หน่วยบริการ/ประเด็นเร่งติดตาม:\n${report.urgentUnits.map((u) => `• ${u}`).join('\n')}`
          : '',
        report.actionPlan.length > 0
          ? `\n✅ แผนดำเนินการแนะนำ:\n${report.actionPlan.map((a) => `• ${a}`).join('\n')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');

      const resp = await fetch('/api/telegram/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          chatId: settings?.telegramChatId || '',
          message: lines,
        }),
      });
      const parsed = await safeReadJson<{ error?: string; ok?: boolean }>(resp);
      if (!resp.ok || !parsed.isJson || !parsed.data?.ok) {
        onToast('error', formatApiUnavailableError(parsed, 'ส่งข้อความผ่าน Telegram ไม่สำเร็จ'));
        return;
      }

      await markReportTelegramSent(report.id);
      await onRefresh();
      onToast('success', 'ส่งรายงานสรุปประจำสัปดาห์ไปยัง Telegram เรียบร้อยแล้ว');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถส่งข้อความ Telegram ได้');
    } finally {
      setSendingId(null);
    }
  };

  const latestReport = reports[0] || null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            วิเคราะห์แนวโน้มประจำสัปดาห์และบทสรุป AI ภาษาไทย
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            เปรียบเทียบการเปลี่ยนแปลงรายสัปดาห์ (WoW) พร้อมสร้างบทสรุปผู้บริหารสำหรับประชุม คปสอ. ดอนพุด
          </p>
        </div>
        {canEdit && (
          <button
            onClick={() => void handleRunAiAnalysis()}
            disabled={analyzing || !latestSnapshot}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#0F766E] text-white text-sm font-medium rounded-lg hover:bg-[#0D5E58] transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {analyzing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            {analyzing ? 'กำลังวิเคราะห์ด้วย AI...' : 'วิเคราะห์แนวโน้มด้วย AI'}
          </button>
        )}
      </div>

      {/* Latest executive report */}
      {latestReport ? (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <p className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2">
                <span>{latestReport.weekLabel}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {latestReport.generatedBy === 'gemini_ai' ? 'สรุปโดย Gemini AI' : 'คำนวณสถิติ'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {latestReport.telegramSent ? 'ส่ง Telegram แล้ว' : 'ยังไม่ส่ง Telegram'}
                </span>
              </p>
              <h3 className="text-lg font-semibold text-slate-900 mt-1">
                {latestReport.headlineTh || 'รายงานสรุปแนวโน้ม NCDs ประจำสัปดาห์'}
              </h3>
            </div>
            {canEdit && (
              <button
                onClick={() => void handleSendTelegramReport(latestReport)}
                disabled={sendingId === latestReport.id}
                className="inline-flex items-center gap-2 px-3.5 py-2 border border-slate-300 text-slate-800 text-xs font-medium rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {sendingId === latestReport.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                ส่งสรุปเข้า Telegram
              </button>
            )}
          </div>

          <p className="text-sm text-slate-700 leading-relaxed">{latestReport.summaryTh}</p>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pt-2">
            <div>
              <h4 className="text-xs font-semibold text-[#15803D] mb-2">จุดแข็งที่ผ่านเกณฑ์</h4>
              <ul className="space-y-2 text-sm text-slate-700 list-disc list-inside leading-relaxed">
                {latestReport.strengths.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
            <div>
              <h4 className="text-xs font-semibold text-[#B91C1C] mb-2">
                หน่วยบริการ/ประเด็นเร่งติดตาม
              </h4>
              <ul className="space-y-2 text-sm text-slate-700 list-disc list-inside leading-relaxed">
                {latestReport.urgentUnits.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
            <div>
              <h4 className="text-xs font-semibold text-[#0F766E] mb-2">ข้อเสนอแนะเชิงปฏิบัติ</h4>
              <ul className="space-y-2 text-sm text-slate-700 list-disc list-inside leading-relaxed">
                {latestReport.actionPlan.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
          <FileText className="w-6 h-6 text-slate-400 mx-auto mb-2" />
          <p className="text-sm text-slate-700 font-medium">
            ยังไม่มีรายงานวิเคราะห์แนวโน้มด้วย AI ในฐานข้อมูล
          </p>
          <p className="text-xs text-slate-500 mt-1">
            กดปุ่ม “วิเคราะห์แนวโน้มด้วย AI” ด้านบนเพื่อประมวลผลจากตัวชี้วัดรอบล่าสุดและบันทึกเก็บไว้ส่งประชุม คปสอ.
          </p>
        </div>
      )}

      {/* Statistical Week-over-Week comparison */}
      {latestSnapshot && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200">
            <h3 className="text-base font-semibold text-slate-900">
              ตารางสถิติการเปลี่ยนแปลงรายสัปดาห์ (Week-over-Week)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              รอบปัจจุบัน: {formatThaiDate(latestSnapshot.snapshotDate)}
              {prevSnapshot ? ` · เทียบกับรอบก่อนหน้า: ${formatThaiDate(prevSnapshot.snapshotDate)}` : ' · ยังไม่มีรอบก่อนหน้า'}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-3 px-5">ตัวชี้วัด</th>
                  <th className="py-3 px-3 text-right">สัปดาห์ก่อน</th>
                  <th className="py-3 px-3 text-right">สัปดาห์นี้</th>
                  <th className="py-3 px-3 text-right">เปลี่ยนแปลง</th>
                  <th className="py-3 px-5 text-right">สถานะ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {wowHighlights.map((h) => (
                  <tr key={h.code} className="h-11 hover:bg-slate-50">
                    <td className="py-2.5 px-5 text-slate-900 font-medium">{h.titleTh}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-600 tabular-nums">
                      {h.prevRate !== null ? h.prevRate.toFixed(2) : '-'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-medium text-slate-900 tabular-nums">
                      {h.rate.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums">
                      {h.delta === null
                        ? '-'
                        : h.delta > 0
                        ? `+${h.delta.toFixed(2)}`
                        : h.delta.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-5 text-right">
                      <span className={`text-xs font-medium ${STATUS_COLOR[h.status]}`}>
                        {getStatusLabel(h.status)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Historical saved AI reports */}
      {reports.length > 1 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200">
            <h3 className="text-base font-semibold text-slate-900">ประวัติบทวิเคราะห์ประจำสัปดาห์</h3>
          </div>
          <div className="divide-y divide-slate-100">
            {reports.slice(1).map((rep) => (
              <div key={rep.id} className="p-5 flex flex-col md:flex-row md:items-start justify-between gap-4">
                <div>
                  <p className="text-xs text-slate-500">
                    {rep.weekLabel} · {rep.telegramSent ? 'ส่ง Telegram แล้ว' : 'ยังไม่ส่ง Telegram'}
                  </p>
                  <h4 className="text-sm font-semibold text-slate-900 mt-0.5">
                    {rep.headlineTh || rep.weekLabel}
                  </h4>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed max-w-3xl">
                    {rep.summaryTh}
                  </p>
                </div>
                {canEdit && (
                  <button
                    onClick={() => void handleSendTelegramReport(rep)}
                    disabled={sendingId === rep.id}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 text-xs font-medium text-slate-700 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <Send className="w-3 h-3" />
                    ส่งซ้ำ
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
