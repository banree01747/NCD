import React, { useMemo, useState } from 'react';
import { Download, FileSpreadsheet, Printer } from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  computeDistrictMetricsFromUnits,
  computeKpiGapInfo,
  DON_PHUT_UNITS,
  evaluateKpiStatus,
  formatThaiDate,
  formatThaiNumber,
  getStatusLabel,
  isServicePlanGroup,
  KPI_GROUP_META,
  type AppSettingRecord,
  type KpiTargetRecord,
  type MeetingMinuteRecord,
  type MetricValue,
  type NcdSnapshotRecord,
  type WeeklyReportRecord,
} from '../lib/ncd-domain';

interface Props {
  kpis: KpiTargetRecord[];
  latestSnapshot: NcdSnapshotRecord | null;
  prevSnapshot: NcdSnapshotRecord | null;
  latestReport: WeeklyReportRecord | null;
  latestMeetingMinute?: MeetingMinuteRecord | null;
  settings: AppSettingRecord | null;
  headlessPrintOnly?: boolean;
}

type ReportScopeMode = 'district' | 'tambon' | 'unit';

export const ReportPrintView: React.FC<Props> = ({
  kpis,
  latestSnapshot,
  prevSnapshot,
  latestReport,
  latestMeetingMinute = null,
  settings,
  headlessPrintOnly = false,
}) => {
  const [scopeMode, setScopeMode] = useState<ReportScopeMode>('district');
  const [selectedTambon, setSelectedTambon] = useState<string>('ดอนพุด');
  const [selectedHospcode, setSelectedHospcode] = useState<string>(
    DON_PHUT_UNITS[0]?.hospcode || '10812'
  );

  const coreKpis = useMemo(
    () => kpis.filter((k) => !isServicePlanGroup(k.group)),
    [kpis]
  );
  const servicePlanKpis = useMemo(
    () => kpis.filter((k) => isServicePlanGroup(k.group)),
    [kpis]
  );

  const tambons = useMemo(
    () => Array.from(new Set(DON_PHUT_UNITS.map((u) => u.tambon))),
    []
  );

  const unitOptions = useMemo(() => {
    const map = new Map(
      DON_PHUT_UNITS.map((u) => [
        u.hospcode,
        { hospcode: u.hospcode, name: u.name, shortName: u.shortName, tambon: u.tambon },
      ])
    );
    for (const u of latestSnapshot?.unitSummaries || []) {
      if (!map.has(u.hospcode)) {
        map.set(u.hospcode, {
          hospcode: u.hospcode,
          name: u.name,
          shortName: u.name,
          tambon: u.tambon,
        });
      }
    }
    return Array.from(map.values());
  }, [latestSnapshot]);

  const selectedUnit = useMemo(
    () => unitOptions.find((u) => u.hospcode === selectedHospcode) || unitOptions[0] || null,
    [unitOptions, selectedHospcode]
  );

  const scopedUnits = useMemo(() => {
    if (!latestSnapshot) return [];
    if (scopeMode === 'tambon') {
      return latestSnapshot.unitSummaries.filter((u) => u.tambon === selectedTambon);
    }
    return latestSnapshot.unitSummaries;
  }, [latestSnapshot, scopeMode, selectedTambon]);

  const scopedMetrics = useMemo<Record<string, MetricValue>>(() => {
    if (!latestSnapshot) return {};
    if (scopeMode === 'district') return latestSnapshot.districtMetrics;
    if (scopeMode === 'tambon') {
      return computeDistrictMetricsFromUnits(
        scopedUnits,
        kpis.map((k) => k.code)
      );
    }
    return (
      latestSnapshot.unitSummaries.find((u) => u.hospcode === selectedHospcode)?.metrics || {}
    );
  }, [latestSnapshot, scopeMode, scopedUnits, kpis, selectedHospcode]);

  const prevScopedMetrics = useMemo<Record<string, MetricValue> | null>(() => {
    if (!prevSnapshot) return null;
    if (scopeMode === 'district') return prevSnapshot.districtMetrics;
    if (scopeMode === 'tambon') {
      const prevTambonUnits = prevSnapshot.unitSummaries.filter(
        (u) => u.tambon === selectedTambon
      );
      return computeDistrictMetricsFromUnits(
        prevTambonUnits,
        kpis.map((k) => k.code)
      );
    }
    return (
      prevSnapshot.unitSummaries.find((u) => u.hospcode === selectedHospcode)?.metrics || null
    );
  }, [prevSnapshot, scopeMode, selectedTambon, kpis, selectedHospcode]);

  const handlePrintPdf = () => {
    window.print();
  };

  const escapeCsvCell = (value: string | number): string => {
    const str = String(value);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replaceAll('"', '""')}"`;
    }
    return str;
  };

  const getScopeSuffix = () =>
    scopeMode === 'district'
      ? 'AllUnits'
      : scopeMode === 'tambon'
      ? `Tambon_${selectedTambon}`
      : `Unit_${selectedHospcode}`;

  const handleExportCsv = () => {
    if (!latestSnapshot) return;
    const exportUnits =
      scopeMode === 'unit'
        ? latestSnapshot.unitSummaries.filter((u) => u.hospcode === selectedHospcode)
        : scopedUnits;
    const header = ['hospcode', 'unit_name', 'tambon', ...kpis.map((k) => k.code)];
    const rows = exportUnits.map((u) => [
      u.hospcode,
      u.name,
      u.tambon,
      ...kpis.map((k) => u.metrics[k.code]?.rate?.toFixed(2) ?? ''),
    ]);
    const csv = [header, ...rows]
      .map((r) => r.map((cell) => escapeCsvCell(cell)).join(','))
      .join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `NCDs_DonPhut_${getScopeSuffix()}_${latestSnapshot.snapshotDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportXlsx = () => {
    if (!latestSnapshot) return;

    const buildKpiRows = (list: KpiTargetRecord[]) =>
      list.map((kpi) => {
        const cur = scopedMetrics[kpi.code];
        const dist = latestSnapshot.districtMetrics[kpi.code];
        const prev = prevScopedMetrics?.[kpi.code];
        const delta = cur && prev ? Number((cur.rate - prev.rate).toFixed(2)) : null;
        const gap = computeKpiGapInfo(cur, kpi);
        const status = gap?.status ?? null;
        const row: Record<string, string | number> = {
          'รหัสตัวชี้วัด': kpi.code,
          'ตัวชี้วัด': kpi.titleTh,
          'กลุ่ม/สาขา': KPI_GROUP_META[kpi.group].shortLabel,
          'ตาราง HDC': kpi.hdcTable,
          'เป้าหมาย (คน)': cur && cur.targetPop > 0 ? cur.targetPop : '',
          'ผลงาน (คน)': cur && cur.targetPop > 0 ? cur.resultCount : '',
          'อัตรา/ค่า': cur ? Number(cur.rate.toFixed(2)) : '',
          'หน่วย': kpi.unit,
        };
        if (scopeMode !== 'district') {
          row['เฉลี่ยอำเภอ'] = dist ? Number(dist.rate.toFixed(2)) : '';
        }
        row['เกณฑ์ผ่าน'] = `${kpi.direction === 'higher_better' ? '≥' : '≤'} ${kpi.targetPass}`;
        row['ต้องทำเพิ่ม'] = gap ? gap.label : '';
        row['เปลี่ยนแปลง (WoW)'] = delta !== null ? delta : '';
        row['สถานะ'] = status ? getStatusLabel(status) : 'ไม่มีข้อมูล';
        return row;
      });

    const wb = XLSX.utils.book_new();

    const coreRows = buildKpiRows(coreKpis);
    const wsCore = XLSX.utils.json_to_sheet(coreRows);
    wsCore['!cols'] = [
      { wch: 18 },
      { wch: 46 },
      { wch: 18 },
      { wch: 18 },
      { wch: 14 },
      { wch: 14 },
      { wch: 12 },
      { wch: 8 },
      ...(scopeMode !== 'district' ? [{ wch: 13 }] : []),
      { wch: 12 },
      { wch: 22 },
      { wch: 16 },
      { wch: 14 },
    ];
    XLSX.utils.book_append_sheet(wb, wsCore, 'สรุปตัวชี้วัดหลัก');

    if (servicePlanKpis.length > 0) {
      const spRows = buildKpiRows(servicePlanKpis);
      const wsSp = XLSX.utils.json_to_sheet(spRows);
      wsSp['!cols'] = wsCore['!cols'];
      XLSX.utils.book_append_sheet(wb, wsSp, 'Service Plan');
    }

    const exportUnits =
      scopeMode === 'unit'
        ? latestSnapshot.unitSummaries.filter((u) => u.hospcode === selectedHospcode)
        : scopedUnits;
    const unitMatrixRows = exportUnits.map((u) => {
      const row: Record<string, string | number> = {
        'รหัสหน่วยบริการ': u.hospcode,
        'ชื่อหน่วยบริการ': u.name,
        'ตำบล': u.tambon,
      };
      for (const k of kpis) {
        const m = u.metrics[k.code];
        row[`${k.shortLabel} (${k.unit})`] = m ? Number(m.rate.toFixed(2)) : '';
      }
      return row;
    });
    const wsUnits = XLSX.utils.json_to_sheet(unitMatrixRows);
    wsUnits['!cols'] = [
      { wch: 16 },
      { wch: 30 },
      { wch: 14 },
      ...kpis.map(() => ({ wch: 16 })),
    ];
    XLSX.utils.book_append_sheet(wb, wsUnits, 'รายหน่วยบริการ');

    if (latestReport) {
      const summaryRows: Array<{ หัวข้อ: string; รายละเอียด: string }> = [
        { หัวข้อ: 'รอบข้อมูล', รายละเอียด: `${latestSnapshot.periodLabel} (ณ ${formatThaiDate(latestSnapshot.snapshotDate)})` },
        { หัวข้อ: 'แหล่งข้อมูล', รายละเอียด: latestSnapshot.sourceLabel },
        { หัวข้อ: 'หัวข้อสรุป', รายละเอียด: latestReport.headlineTh || '' },
        { หัวข้อ: 'บทสรุปผู้บริหาร', รายละเอียด: latestReport.summaryTh },
        { หัวข้อ: 'จุดแข็ง/ผ่านเกณฑ์', รายละเอียด: latestReport.strengths.join(' | ') },
        { หัวข้อ: 'ประเด็น/หน่วยเร่งติดตาม', รายละเอียด: latestReport.urgentUnits.join(' | ') },
        { หัวข้อ: 'ข้อเสนอแนะเชิงปฏิบัติ', รายละเอียด: latestReport.actionPlan.join(' | ') },
      ];
      const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
      wsSummary['!cols'] = [{ wch: 24 }, { wch: 90 }];
      XLSX.utils.book_append_sheet(wb, wsSummary, 'บทสรุปผู้บริหาร');
    }

    if (latestMeetingMinute && latestMeetingMinute.resolutions.length > 0) {
      const minuteRows = latestMeetingMinute.resolutions.map((r, idx) => ({
        'ลำดับ': idx + 1,
        'การประชุม': latestMeetingMinute.title,
        'วันที่ประชุม': formatThaiDate(latestMeetingMinute.meetingDate),
        'มติ / ข้อสั่งการ': r.text,
        'หน่วยรับผิดชอบ': r.unitName,
        'ผู้ติดตาม': r.ownerName || '',
        'กำหนดส่ง': formatThaiDate(r.dueDate),
        'เชื่อมแผนแก้ไข': r.linkedPlanId ? 'สร้างแล้ว' : 'ยังไม่สร้าง',
      }));
      const wsMin = XLSX.utils.json_to_sheet(minuteRows);
      wsMin['!cols'] = [
        { wch: 8 },
        { wch: 30 },
        { wch: 16 },
        { wch: 46 },
        { wch: 22 },
        { wch: 20 },
        { wch: 16 },
        { wch: 14 },
      ];
      XLSX.utils.book_append_sheet(wb, wsMin, 'มติประชุม คปสอ.');
    }

    XLSX.writeFile(wb, `NCDs_DonPhut_${getScopeSuffix()}_${latestSnapshot.snapshotDate}.xlsx`);
  };

  if (!latestSnapshot) {
    if (headlessPrintOnly) return null;
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-600">
        ยังไม่มีข้อมูลสำหรับการออกรายงาน PDF ภาษาไทย กรุณาซิงค์ข้อมูลหรือนำเข้าไฟล์ CSV ก่อน
      </div>
    );
  }

  const scopeHeading =
    scopeMode === 'district'
      ? 'รายงานติดตามตัวชี้วัดโรคไม่ติดต่อเรื้อรัง (NCDs)'
      : scopeMode === 'tambon'
      ? `รายงานติดตามตัวชี้วัด NCDs · เฉพาะตำบล${selectedTambon}`
      : `รายงานติดตามตัวชี้วัด NCDs · ${selectedUnit?.name || ''}`;

  const scopeSubheading =
    scopeMode === 'district'
      ? `${settings?.districtName || 'คปสอ. ดอนพุด'} จังหวัด${settings?.provinceName || 'สระบุรี'} (รหัสอำเภอ ${settings?.amphurCode || '1907'})`
      : scopeMode === 'tambon'
      ? `ตำบล${selectedTambon} (${scopedUnits.length} หน่วยบริการ) · ${settings?.districtName || 'คปสอ. ดอนพุด'} จ.${settings?.provinceName || 'สระบุรี'}`
      : `รหัสหน่วยบริการ ${selectedUnit?.hospcode || ''} · ตำบล${selectedUnit?.tambon || ''} · ${settings?.districtName || 'คปสอ. ดอนพุด'} จ.${settings?.provinceName || 'สระบุรี'}`;

  return (
    <div className={headlessPrintOnly ? 'print-only' : 'space-y-5'}>
      {/* Toolbar hidden when printing */}
      {!headlessPrintOnly && (
      <div className="no-print flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            ตัวอย่างรายงาน PDF ภาษาไทย (ขนาด A4)
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            เลือกขอบเขตระดับอำเภอ ตำบล หรือรายหน่วยบริการ แล้วกด “บันทึกเป็น PDF / พิมพ์” เพื่อออกรายงานภาษาไทยที่คมชัด 100%
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={scopeMode}
            onChange={(e) => setScopeMode(e.target.value as ReportScopeMode)}
            className="text-xs font-medium border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-800 focus:outline-none focus:border-[#0F766E]"
            aria-label="เลือกรูปแบบขอบเขตรายงาน"
          >
            <option value="district">ภาพรวมทั้งอำเภอ (7 แห่ง)</option>
            <option value="tambon">แยกตามตำบล</option>
            <option value="unit">เฉพาะรายหน่วยบริการ</option>
          </select>

          {scopeMode === 'tambon' && (
            <select
              value={selectedTambon}
              onChange={(e) => setSelectedTambon(e.target.value)}
              className="text-xs font-medium border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-800 focus:outline-none focus:border-[#0F766E]"
              aria-label="เลือกตำบลสำหรับรายงาน"
            >
              {tambons.map((t) => (
                <option key={t} value={t}>
                  ตำบล{t}
                </option>
              ))}
            </select>
          )}

          {scopeMode === 'unit' && (
            <select
              value={selectedHospcode}
              onChange={(e) => setSelectedHospcode(e.target.value)}
              className="text-xs font-medium border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-800 focus:outline-none focus:border-[#0F766E]"
              aria-label="เลือกหน่วยบริการสำหรับรายงาน"
            >
              {unitOptions.map((u) => (
                <option key={u.hospcode} value={u.hospcode}>
                  {u.hospcode} · {u.name}
                </option>
              ))}
            </select>
          )}

          <button
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 bg-white text-slate-800 text-xs font-medium rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            ส่งออก CSV
          </button>
          <button
            onClick={handleExportXlsx}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#0F766E] bg-white text-[#0F766E] text-xs font-medium rounded-lg hover:bg-[#F0FDFA] whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            ส่งออก Excel (.xlsx)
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
      )}

      {/* Printable A4 Sheet */}
      <div className="print-container bg-white border border-slate-200 rounded-xl p-8 md:p-10 max-w-4xl mx-auto space-y-6">
        <div className="border-b-2 border-slate-900 pb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-600">
              คณะกรรมการประสานงานสาธารณสุขระดับอำเภอ (คปสอ.) · เขตสุขภาพที่{' '}
              {settings?.healthRegion || '4'}
            </p>
            <h1 className="text-2xl font-bold text-slate-900 mt-1">{scopeHeading}</h1>
            <p className="text-sm text-slate-700 mt-0.5">{scopeSubheading}</p>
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
              1. บทสรุปผู้บริหารและแนวโน้มประจำสัปดาห์ (ระดับอำเภอ)
            </h2>
            {latestReport.headlineTh && (
              <p className="text-sm font-medium text-[#0F766E]">{latestReport.headlineTh}</p>
            )}
            <p className="text-xs text-slate-700 leading-relaxed">{latestReport.summaryTh}</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 text-xs text-slate-700">
              <div>
                <div className="font-semibold text-slate-900 mb-1">
                  ประเด็น/หน่วยบริการที่ต้องเร่งติดตาม
                </div>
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

        {/* Scoped KPI Summary Table */}
        <section className="print-break-inside-avoid space-y-2">
          <h2 className="text-sm font-semibold text-slate-900">
            {latestReport ? '2.' : '1.'}{' '}
            {scopeMode === 'district'
              ? 'สรุปผลการดำเนินงานตัวชี้วัดระดับอำเภอ'
              : scopeMode === 'tambon'
              ? `สรุปผลการดำเนินงานตัวชี้วัดตำบล${selectedTambon}`
              : `สรุปผลการดำเนินงานตัวชี้วัด · ${selectedUnit?.name || ''}`}
          </h2>
          <table className="w-full text-left border-collapse text-xs border border-slate-300">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-300 text-slate-700">
                <th className="py-2 px-2.5 border-r border-slate-300">ตัวชี้วัด</th>
                <th className="py-2 px-2 border-r border-slate-300 text-right">เป้าหมาย</th>
                <th className="py-2 px-2 border-r border-slate-300 text-right">ผลงาน</th>
                <th className="py-2 px-2 border-r border-slate-300 text-right">ร้อยละ/ค่า</th>
                {scopeMode !== 'district' && (
                  <th className="py-2 px-2 border-r border-slate-300 text-right whitespace-nowrap">
                    เฉลี่ยอำเภอ
                  </th>
                )}
                <th className="py-2 px-2 border-r border-slate-300 text-right">เกณฑ์เป้า</th>
                <th className="py-2 px-2 border-r border-slate-300 text-right whitespace-nowrap">
                  ต้องทำเพิ่ม
                </th>
                <th className="py-2 px-2 border-r border-slate-300 text-right">WoW</th>
                <th className="py-2 px-2 text-center">สถานะ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {coreKpis.map((kpi) => {
                const cur = scopedMetrics[kpi.code];
                const dist = latestSnapshot.districtMetrics[kpi.code];
                const prev = prevScopedMetrics?.[kpi.code];
                const delta = cur && prev ? cur.rate - prev.rate : null;
                const gap = computeKpiGapInfo(cur, kpi);
                const status = gap?.status ?? null;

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
                    <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                      {cur ? `${cur.rate.toFixed(2)} ${kpi.unit}` : '-'}
                    </td>
                    {scopeMode !== 'district' && (
                      <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono text-slate-500 tabular-nums whitespace-nowrap">
                        {dist ? `${dist.rate.toFixed(2)} ${kpi.unit}` : '-'}
                      </td>
                    )}
                    <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono tabular-nums whitespace-nowrap">
                      {kpi.direction === 'higher_better' ? '≥' : '≤'} {kpi.targetPass}
                    </td>
                    <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono tabular-nums whitespace-nowrap">
                      {gap ? gap.label : '-'}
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
            {latestReport ? '3.' : '2.'}{' '}
            {scopeMode === 'tambon'
              ? `ตารางเปรียบเทียบผลงานหน่วยบริการในตำบล${selectedTambon} (${scopedUnits.length} แห่ง)`
              : `ตารางเปรียบเทียบผลงานรายหน่วยบริการ (${scopedUnits.length} แห่ง)`}
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px] border border-slate-300">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-300 text-slate-700">
                  <th className="py-1.5 px-2 border-r border-slate-300">หน่วยบริการ</th>
                  <th className="py-1.5 px-2 border-r border-slate-300">ตำบล</th>
                  {coreKpis.slice(0, 6).map((k) => (
                    <th key={k.code} className="py-1.5 px-1.5 border-r border-slate-300 text-right">
                      {k.shortLabel}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {scopedUnits.map((u) => {
                  const isFocused = scopeMode === 'unit' && u.hospcode === selectedHospcode;
                  return (
                    <tr key={u.hospcode} className={isFocused ? 'bg-slate-100 font-semibold' : ''}>
                      <td className="py-1.5 px-2 border-r border-slate-200 font-medium text-slate-900 whitespace-nowrap">
                        {u.name}
                      </td>
                      <td className="py-1.5 px-2 border-r border-slate-200 text-slate-600 whitespace-nowrap">
                        {u.tambon}
                      </td>
                      {coreKpis.slice(0, 6).map((k) => {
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
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Service Plan Appendix */}
        {servicePlanKpis.length > 0 && (
          <section className="print-break-inside-avoid space-y-3 pt-4 border-t border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">
              ภาคผนวก: ข้อมูลตอบสนอง Service Plan 4 สาขา (อ้างอิง HDC Open Data จริง)
            </h2>
            <table className="w-full text-left border-collapse text-xs border border-slate-300">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-300 text-slate-700">
                  <th className="py-2 px-2.5 border-r border-slate-300">ตัวชี้วัด Service Plan</th>
                  <th className="py-2 px-2 border-r border-slate-300 text-right">เป้าหมาย</th>
                  <th className="py-2 px-2 border-r border-slate-300 text-right">ผลงาน</th>
                  <th className="py-2 px-2 border-r border-slate-300 text-right">ร้อยละ/ค่า</th>
                  <th className="py-2 px-2 border-r border-slate-300 text-right">เกณฑ์เป้า</th>
                  <th className="py-2 px-2 border-r border-slate-300 text-right whitespace-nowrap">
                    ต้องทำเพิ่ม
                  </th>
                  <th className="py-2 px-2 text-center">สถานะ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {servicePlanKpis.map((kpi) => {
                  const cur = scopedMetrics[kpi.code];
                  const gap = computeKpiGapInfo(cur, kpi);
                  const status = gap?.status ?? null;
                  return (
                    <tr key={kpi.code}>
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
                      <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                        {cur ? `${cur.rate.toFixed(2)} ${kpi.unit}` : '-'}
                      </td>
                      <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono tabular-nums whitespace-nowrap">
                        {kpi.direction === 'higher_better' ? '≥' : '≤'} {kpi.targetPass}
                      </td>
                      <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono tabular-nums whitespace-nowrap">
                        {gap ? gap.label : '-'}
                      </td>
                      <td
                        className={`py-1.5 px-2 text-center font-medium whitespace-nowrap ${
                          status === 'pass'
                            ? 'text-[#15803D]'
                            : status === 'warn'
                            ? 'text-[#B45309]'
                            : status === 'below'
                            ? 'text-[#B91C1C]'
                            : 'text-slate-400'
                        }`}
                      >
                        {status ? getStatusLabel(status) : 'รอซิงค์'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {scopedUnits.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[11px] border border-slate-300">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-300 text-slate-700">
                      <th className="py-1.5 px-2 border-r border-slate-300">หน่วยบริการ (Service Plan)</th>
                      {servicePlanKpis.map((k) => (
                        <th key={k.code} className="py-1.5 px-1.5 border-r border-slate-300 text-right">
                          {k.shortLabel}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {scopedUnits.map((u) => (
                      <tr key={u.hospcode}>
                        <td className="py-1.5 px-2 border-r border-slate-200 font-medium text-slate-900 whitespace-nowrap">
                          {u.name}
                        </td>
                        {servicePlanKpis.map((k) => {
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
                                  : st === 'pass'
                                  ? 'text-slate-800'
                                  : 'text-slate-400'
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
            )}
          </section>
        )}

        {/* Executive Meeting Minutes & Resolutions Appendix */}
        {latestMeetingMinute && (
          <section className="print-break-inside-avoid space-y-2.5 pt-4 border-t border-slate-200">
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="text-sm font-semibold text-slate-900">
                ภาคผนวก: มติที่ประชุมและข้อสั่งการ คปสอ. ดอนพุด ล่าสุด
              </h2>
              <span className="text-[11px] text-slate-500">
                {formatThaiDate(latestMeetingMinute.meetingDate)} ·{' '}
                {latestMeetingMinute.status === 'approved' ? 'รับรองมติแล้ว' : 'ร่างบันทึก'}
              </span>
            </div>
            <div className="text-xs text-slate-700">
              <strong className="text-slate-900">{latestMeetingMinute.title}</strong>
              {latestMeetingMinute.chairperson ? ` · ประธาน: ${latestMeetingMinute.chairperson}` : ''}
              {latestMeetingMinute.location ? ` · ${latestMeetingMinute.location}` : ''}
            </div>
            {latestMeetingMinute.summary && (
              <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-line">
                {latestMeetingMinute.summary}
              </p>
            )}
            {latestMeetingMinute.resolutions.length > 0 && (
              <table className="w-full text-left border-collapse text-[11px] border border-slate-300">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-300 text-slate-700">
                    <th className="py-1.5 px-2 border-r border-slate-300 w-10 text-center">ข้อ</th>
                    <th className="py-1.5 px-2 border-r border-slate-300">มติ / ข้อสั่งการ</th>
                    <th className="py-1.5 px-2 border-r border-slate-300">หน่วยรับผิดชอบ</th>
                    <th className="py-1.5 px-2 border-r border-slate-300">ผู้ติดตาม</th>
                    <th className="py-1.5 px-2 text-center">กำหนดส่ง</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {latestMeetingMinute.resolutions.map((r, i) => (
                    <tr key={r.id}>
                      <td className="py-1.5 px-2 border-r border-slate-200 text-center font-mono">
                        {i + 1}
                      </td>
                      <td className="py-1.5 px-2 border-r border-slate-200 text-slate-900">{r.text}</td>
                      <td className="py-1.5 px-2 border-r border-slate-200 whitespace-nowrap">
                        {r.unitName}
                      </td>
                      <td className="py-1.5 px-2 border-r border-slate-200">{r.ownerName || '-'}</td>
                      <td className="py-1.5 px-2 text-center font-mono whitespace-nowrap">
                        {formatThaiDate(r.dueDate)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        )}

        {/* Formal Signature Footer */}
        <div className="print-break-inside-avoid pt-8 flex flex-col sm:flex-row justify-between gap-8 text-xs text-slate-700">
          <div className="space-y-6 text-center w-64">
            <div>ผู้จัดทำรายงาน</div>
            <div className="border-b border-dotted border-slate-400 pt-4" />
            <div>
              {scopeMode === 'unit' && selectedUnit
                ? `ผู้รับผิดชอบงาน NCDs · ${selectedUnit.shortName}`
                : 'ผู้รับผิดชอบงาน NCDs คปสอ. ดอนพุด'}
            </div>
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

