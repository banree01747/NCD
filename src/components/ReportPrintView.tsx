import React from 'react';
import { Download, Printer } from 'lucide-react';
import {
  evaluateKpiStatus,
  formatThaiDate,
  formatThaiNumber,
  getStatusLabel,
  KPI_GROUP_META,
  type AppSettingRecord,
  type KpiTargetRecord,
  type NcdSnapshotRecord,
  type WeeklyReportRecord,
} from '../lib/ncd-domain';

interface Props {
  kpis: KpiTargetRecord[];
  latestSnapshot: NcdSnapshotRecord | null;
  prevSnapshot: NcdSnapshotRecord | null;
  latestReport: WeeklyReportRecord | null;
  settings: AppSettingRecord | null;
}

export const ReportPrintView: React.FC<Props> = ({
  kpis,
  latestSnapshot,
  prevSnapshot,
  latestReport,
  settings,
}) => {
  const handlePrintPdf = () => {
    window.print();
  };

  const handleExportCsv = () => {
    if (!latestSnapshot) return;
    const header = ['hospcode', 'unit_name', 'tambon', ...kpis.map((k) => k.code)];
    const rows = latestSnapshot.unitSummaries.map((u) => [
      u.hospcode,
      `"${u.name}"`,
      u.tambon,
      ...kpis.map((k) => u.metrics[k.code]?.rate?.toFixed(2) ?? ''),
    ]);
    const csv = [header, ...rows].map((r) => r.join(',')).join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `NCDs_DonPhut_${latestSnapshot.snapshotDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!latestSnapshot) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-600">
        ยังไม่มีข้อมูลสำหรับการออกรายงาน PDF ภาษาไทย กรุณาซิงค์ข้อมูลหรือนำเข้าไฟล์ CSV ก่อน
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Toolbar hidden when printing */}
      <div className="no-print flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            ตัวอย่างรายงาน PDF ภาษาไทย (ขนาด A4)
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            ใช้ปุ่ม “บันทึกเป็น PDF / พิมพ์” และเลือกปลายทางเป็น Save as PDF เพื่อความคมชัดของสระและวรรณยุกต์ภาษาไทย 100%
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 bg-white text-slate-800 text-xs font-medium rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            ส่งออก CSV
          </button>
          <button
            onClick={handlePrintPdf}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#0F766E] text-white text-xs font-medium rounded-lg hover:bg-[#0D5E58] whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            บันทึกเป็น PDF / พิมพ์
          </button>
        </div>
      </div>

      {/* Printable A4 Sheet */}
      <div className="print-container bg-white border border-slate-200 rounded-xl p-8 md:p-10 max-w-4xl mx-auto space-y-6">
        <div className="border-b-2 border-slate-900 pb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-600">
              คณะกรรมการประสานงานสาธารณสุขระดับอำเภอ (คปสอ.) · เขตสุขภาพที่{' '}
              {settings?.healthRegion || '4'}
            </p>
            <h1 className="text-2xl font-bold text-slate-900 mt-1">
              รายงานติดตามตัวชี้วัดโรคไม่ติดต่อเรื้อรัง (NCDs)
            </h1>
            <p className="text-sm text-slate-700 mt-0.5">
              {settings?.districtName || 'คปสอ. ดอนพุด'} จังหวัด{settings?.provinceName || 'สระบุรี'}{' '}
              (รหัสอำเภอ {settings?.amphurCode || '1907'})
            </p>
          </div>
          <div className="text-left sm:text-right text-xs text-slate-600 space-y-0.5 font-mono tabular-nums">
            <div>ปีงบประมาณ {latestSnapshot.fiscalYear}</div>
            <div>ข้อมูล ณ {formatThaiDate(latestSnapshot.snapshotDate)}</div>
            <div className="font-sans">{latestSnapshot.periodLabel}</div>
            <div className="font-sans">แหล่งข้อมูล: {latestSnapshot.sourceLabel}</div>
          </div>
        </div>

        {/* Executive AI Summary Block */}
        {latestReport && (
          <section className="print-break-inside-avoid border border-slate-200 rounded-lg p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              1. บทสรุปผู้บริหารและแนวโน้มประจำสัปดาห์
            </h2>
            {latestReport.headlineTh && (
              <p className="text-sm font-medium text-[#0F766E]">{latestReport.headlineTh}</p>
            )}
            <p className="text-xs text-slate-700 leading-relaxed">{latestReport.summaryTh}</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 text-xs text-slate-700">
              <div>
                <div className="font-semibold text-slate-900 mb-1">ประเด็น/หน่วยบริการที่ต้องเร่งติดตาม</div>
                <ul className="list-disc list-inside space-y-1">
                  {latestReport.urgentUnits.map((u, i) => (
                    <li key={i}>{u}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-slate-900 mb-1">ข้อเสนอแนะเชิงปฏิบัติ</div>
                <ul className="list-disc list-inside space-y-1">
                  {latestReport.actionPlan.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              </div>
            </div>
          </section>
        )}

        {/* District KPI Summary Table */}
        <section className="print-break-inside-avoid space-y-2">
          <h2 className="text-sm font-semibold text-slate-900">
            {latestReport ? '2.' : '1.'} สรุปผลการดำเนินงานตัวชี้วัดระดับอำเภอ
          </h2>
          <table className="w-full text-left border-collapse text-xs border border-slate-300">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-300 text-slate-700">
                <th className="py-2 px-2.5 border-r border-slate-300">ตัวชี้วัด</th>
                <th className="py-2 px-2 border-r border-slate-300 text-right">เป้าหมาย</th>
                <th className="py-2 px-2 border-r border-slate-300 text-right">ผลงาน</th>
                <th className="py-2 px-2 border-r border-slate-300 text-right">ร้อยละ/ค่า</th>
                <th className="py-2 px-2 border-r border-slate-300 text-right">เกณฑ์เป้า</th>
                <th className="py-2 px-2 border-r border-slate-300 text-right">WoW</th>
                <th className="py-2 px-2 text-center">สถานะ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {kpis.map((kpi) => {
                const cur = latestSnapshot.districtMetrics[kpi.code];
                const prev = prevSnapshot?.districtMetrics[kpi.code];
                const delta = cur && prev ? cur.rate - prev.rate : null;
                const status = cur
                  ? evaluateKpiStatus(cur.rate, kpi.targetPass, kpi.targetWarn, kpi.direction)
                  : null;
                return (
                  <tr key={kpi.id}>
                    <td className="py-1.5 px-2.5 border-r border-slate-200">
                      <div className="font-medium text-slate-900">{kpi.titleTh}</div>
                      <div className="text-[10px] text-slate-500">
                        {KPI_GROUP_META[kpi.group].shortLabel} · {kpi.hdcTable}
                      </div>
                    </td>
                    <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono tabular-nums">
                      {cur && cur.targetPop > 0 ? formatThaiNumber(cur.targetPop) : '-'}
                    </td>
                    <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono tabular-nums">
                      {cur && cur.targetPop > 0 ? formatThaiNumber(cur.resultCount) : '-'}
                    </td>
                    <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono font-semibold tabular-nums">
                      {cur ? `${cur.rate.toFixed(2)} ${kpi.unit}` : '-'}
                    </td>
                    <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono tabular-nums">
                      {kpi.direction === 'higher_better' ? '≥' : '≤'} {kpi.targetPass}
                    </td>
                    <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono tabular-nums">
                      {delta === null ? '-' : delta > 0 ? `+${delta.toFixed(2)}` : delta.toFixed(2)}
                    </td>
                    <td
                      className={`py-1.5 px-2 text-center font-medium whitespace-nowrap ${
                        status === 'pass'
                          ? 'text-[#15803D]'
                          : status === 'warn'
                          ? 'text-[#B45309]'
                          : 'text-[#B91C1C]'
                      }`}
                    >
                      {status ? getStatusLabel(status) : '-'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        {/* Unit Matrix Table */}
        <section className="print-break-inside-avoid space-y-2 pt-2">
          <h2 className="text-sm font-semibold text-slate-900">
            {latestReport ? '3.' : '2.'} ตารางเปรียบเทียบผลงานรายหน่วยบริการ (7 แห่ง)
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px] border border-slate-300">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-300 text-slate-700">
                  <th className="py-1.5 px-2 border-r border-slate-300">หน่วยบริการ</th>
                  {kpis.slice(0, 6).map((k) => (
                    <th key={k.code} className="py-1.5 px-1.5 border-r border-slate-300 text-right">
                      {k.shortLabel}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {latestSnapshot.unitSummaries.map((u) => (
                  <tr key={u.hospcode}>
                    <td className="py-1.5 px-2 border-r border-slate-200 font-medium text-slate-900 whitespace-nowrap">
                      {u.name}
                    </td>
                    {kpis.slice(0, 6).map((k) => {
                      const m = u.metrics[k.code];
                      const st = m
                        ? evaluateKpiStatus(m.rate, k.targetPass, k.targetWarn, k.direction)
                        : null;
                      return (
                        <td
                          key={k.code}
                          className={`py-1.5 px-1.5 border-r border-slate-200 text-right font-mono tabular-nums ${
                            st === 'below'
                              ? 'text-[#B91C1C] font-semibold'
                              : st === 'warn'
                              ? 'text-[#B45309]'
                              : 'text-slate-800'
                          }`}
                        >
                          {m ? m.rate.toFixed(1) : '-'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Formal Signature Footer */}
        <div className="print-break-inside-avoid pt-8 flex flex-col sm:flex-row justify-between gap-8 text-xs text-slate-700">
          <div className="space-y-6 text-center w-64">
            <div>ผู้จัดทำรายงาน</div>
            <div className="border-b border-dotted border-slate-400 pt-4" />
            <div>ผู้รับผิดชอบงาน NCDs คปสอ. ดอนพุด</div>
          </div>
          <div className="space-y-6 text-center w-64">
            <div>ผู้รับทราบรายงาน</div>
            <div className="border-b border-dotted border-slate-400 pt-4" />
            <div>ประธาน คปสอ. ดอนพุด / ผู้อำนวยการโรงพยาบาลดอนพุด</div>
          </div>
        </div>
      </div>
    </div>
  );
};
