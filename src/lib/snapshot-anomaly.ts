import {
  DON_PHUT_UNITS,
  type KpiTargetRecord,
  type MetricValue,
  type NcdSnapshotRecord,
  type UnitSnapshotSummary,
} from './ncd-domain';

export type AnomalySeverity = 'critical' | 'warning';
export type AnomalyKind =
  | 'out_of_bounds'
  | 'rate_jump'
  | 'pop_shift'
  | 'missing_units'
  | 'zero_drop';

export interface SnapshotAnomalyItem {
  id: string;
  severity: AnomalySeverity;
  kind: AnomalyKind;
  scope: 'district' | 'unit';
  scopeLabel: string;
  kpiCode: string;
  kpiLabel: string;
  previousText: string;
  nextText: string;
  deltaText: string;
  reasonTh: string;
}

export interface SnapshotAnomalyReport {
  items: SnapshotAnomalyItem[];
  criticalCount: number;
  warningCount: number;
  hasAny: boolean;
}

export interface SnapshotCandidateInput {
  fiscalYear: string;
  snapshotDate: string;
  periodLabel: string;
  districtMetrics: Record<string, MetricValue>;
  unitSummaries: UnitSnapshotSummary[];
}

function formatValue(val: MetricValue | undefined, unit: string): string {
  if (!val) return 'ไม่มีข้อมูล';
  if (val.targetPop > 0) {
    return `${val.rate.toFixed(1)}${unit} (${val.resultCount.toLocaleString('th-TH')}/${val.targetPop.toLocaleString('th-TH')})`;
  }
  return `${val.rate.toFixed(1)}${unit}`;
}

export function detectSnapshotAnomalies(
  candidate: SnapshotCandidateInput,
  previous: NcdSnapshotRecord | null,
  kpis: KpiTargetRecord[]
): SnapshotAnomalyReport {
  const items: SnapshotAnomalyItem[] = [];
  const kpiMap = new Map<string, KpiTargetRecord>(kpis.map((k) => [k.code, k]));

  // Helper to evaluate a single metric pair
  const checkMetricPair = (
    scope: 'district' | 'unit',
    scopeKey: string,
    scopeLabel: string,
    code: string,
    nextVal: MetricValue,
    prevVal: MetricValue | undefined
  ) => {
    const kpi = kpiMap.get(code);
    const kpiLabel = kpi?.shortLabel || code;
    const unit = kpi?.unit || '%';
    const isPct = unit === '%';

    // 1. Out-of-bounds / impossible numbers
    if (
      !Number.isFinite(nextVal.rate) ||
      nextVal.rate < 0 ||
      (isPct && nextVal.rate > 100.5)
    ) {
      items.push({
        id: `oob_${scopeKey}_${code}`,
        severity: 'critical',
        kind: 'out_of_bounds',
        scope,
        scopeLabel,
        kpiCode: code,
        kpiLabel,
        previousText: formatValue(prevVal, unit),
        nextText: formatValue(nextVal, unit),
        deltaText: 'นอกช่วง',
        reasonTh: isPct
          ? `ค่าร้อยละ ${nextVal.rate.toFixed(1)}% อยู่นอกขอบเขต 0–100%`
          : `ค่าตัวชี้วัดติดลบหรือผิดรูปแบบ (${nextVal.rate})`,
      });
    } else if (
      nextVal.targetPop === 0 &&
      nextVal.resultCount > 0
    ) {
      items.push({
        id: `zero_pop_${scopeKey}_${code}`,
        severity: 'critical',
        kind: 'out_of_bounds',
        scope,
        scopeLabel,
        kpiCode: code,
        kpiLabel,
        previousText: formatValue(prevVal, unit),
        nextText: formatValue(nextVal, unit),
        deltaText: 'เป้า=0',
        reasonTh: `มีผลงาน ${nextVal.resultCount.toLocaleString('th-TH')} ราย แต่กลุ่มเป้าหมายเป็น 0`,
      });
    } else if (
      isPct &&
      nextVal.targetPop > 0 &&
      nextVal.resultCount > nextVal.targetPop * 1.01
    ) {
      items.push({
        id: `gt_pop_${scopeKey}_${code}`,
        severity: 'critical',
        kind: 'out_of_bounds',
        scope,
        scopeLabel,
        kpiCode: code,
        kpiLabel,
        previousText: formatValue(prevVal, unit),
        nextText: formatValue(nextVal, unit),
        deltaText: 'เกินเป้า',
        reasonTh: `ผลงาน (${nextVal.resultCount.toLocaleString('th-TH')}) มากกว่ากลุ่มเป้าหมาย (${nextVal.targetPop.toLocaleString('th-TH')})`,
      });
    }

    if (!prevVal) return;

    // 2. Sudden drop to zero where previous snapshot had meaningful data
    if (
      prevVal.rate > 5 &&
      nextVal.rate === 0 &&
      nextVal.resultCount === 0
    ) {
      items.push({
        id: `zdrop_${scopeKey}_${code}`,
        severity: 'critical',
        kind: 'zero_drop',
        scope,
        scopeLabel,
        kpiCode: code,
        kpiLabel,
        previousText: formatValue(prevVal, unit),
        nextText: formatValue(nextVal, unit),
        deltaText: `-${prevVal.rate.toFixed(1)}${unit}`,
        reasonTh: 'ยอดตกลงเป็น 0 ทั้งที่รอบก่อนมีข้อมูล อาจดึงข้อมูลไม่ครบหรือส่งไฟล์ผิด',
      });
      return;
    }

    // 3. Large rate jump or drop
    const absDelta = nextVal.rate - prevVal.rate;
    if (isPct) {
      if (Math.abs(absDelta) >= 15) {
        items.push({
          id: `jump_${scopeKey}_${code}`,
          severity: Math.abs(absDelta) >= 25 ? 'critical' : 'warning',
          kind: 'rate_jump',
          scope,
          scopeLabel,
          kpiCode: code,
          kpiLabel,
          previousText: formatValue(prevVal, unit),
          nextText: formatValue(nextVal, unit),
          deltaText: `${absDelta > 0 ? '+' : ''}${absDelta.toFixed(1)} pp`,
          reasonTh: `อัตราเปลี่ยนแรงเกิน ${Math.abs(absDelta) >= 25 ? '25' : '15'} จุดเปอร์เซ็นต์จากรอบก่อน`,
        });
      }
    } else if (prevVal.rate > 0) {
      const relPct = (absDelta / prevVal.rate) * 100;
      if (Math.abs(relPct) >= 25 && Math.abs(absDelta) >= 1) {
        items.push({
          id: `jump_${scopeKey}_${code}`,
          severity: Math.abs(relPct) >= 50 ? 'critical' : 'warning',
          kind: 'rate_jump',
          scope,
          scopeLabel,
          kpiCode: code,
          kpiLabel,
          previousText: formatValue(prevVal, unit),
          nextText: formatValue(nextVal, unit),
          deltaText: `${absDelta > 0 ? '+' : ''}${relPct.toFixed(0)}%`,
          reasonTh: `ค่าตัวชี้วัดกระโดด ${Math.abs(relPct).toFixed(0)}% เทียบกับรอบก่อน`,
        });
      }
    }

    // 4. Target population sudden shift
    if (prevVal.targetPop >= 50 && nextVal.targetPop > 0) {
      const popDiff = nextVal.targetPop - prevVal.targetPop;
      const popRel = Math.abs(popDiff) / prevVal.targetPop;
      if (popRel >= 0.2 && Math.abs(popDiff) >= 20) {
        items.push({
          id: `pop_${scopeKey}_${code}`,
          severity: popRel >= 0.4 ? 'critical' : 'warning',
          kind: 'pop_shift',
          scope,
          scopeLabel,
          kpiCode: code,
          kpiLabel,
          previousText: `${prevVal.targetPop.toLocaleString('th-TH')} คน`,
          nextText: `${nextVal.targetPop.toLocaleString('th-TH')} คน`,
          deltaText: `${popDiff > 0 ? '+' : ''}${((popDiff / prevVal.targetPop) * 100).toFixed(0)}%`,
          reasonTh: 'จำนวนประชากรกลุ่มเป้าหมายเปลี่ยนแรงเกิน 20% อาจผิดรหัสหน่วยหรือเงื่อนไขคัดออก',
        });
      }
    }
  };

  // Check district metrics
  for (const [code, nextVal] of Object.entries(candidate.districtMetrics)) {
    checkMetricPair(
      'district',
      'district',
      'ภาพรวมอำเภอ',
      code,
      nextVal,
      previous?.districtMetrics?.[code]
    );
  }

  // Check per-unit metrics (focus on high-signal anomalies so dialog stays concise)
  const unitMetaMap = new Map(DON_PHUT_UNITS.map((u) => [u.hospcode, u.shortName]));
  const unitsWithData = candidate.unitSummaries.filter(
    (u) => Object.keys(u.metrics || {}).length > 0
  );

  if (previous && unitsWithData.length < DON_PHUT_UNITS.length) {
    const prevUnitsWithData = previous.unitSummaries.filter(
      (u) => Object.keys(u.metrics || {}).length > 0
    );
    if (prevUnitsWithData.length > unitsWithData.length) {
      items.push({
        id: 'missing_units',
        severity: unitsWithData.length <= 4 ? 'critical' : 'warning',
        kind: 'missing_units',
        scope: 'district',
        scopeLabel: 'ภาพรวม 7 หน่วยบริการ',
        kpiCode: 'coverage',
        kpiLabel: 'จำนวนหน่วยบริการที่มีข้อมูล',
        previousText: `${prevUnitsWithData.length} แห่ง`,
        nextText: `${unitsWithData.length} แห่ง`,
        deltaText: `${unitsWithData.length - prevUnitsWithData.length} แห่ง`,
        reasonTh: 'ข้อมูลรอบใหม่มีจำนวนหน่วยบริการน้อยกว่ารอบก่อนหน้า',
      });
    }
  }

  for (const unit of candidate.unitSummaries) {
    const prevUnit = previous?.unitSummaries.find((u) => u.hospcode === unit.hospcode);
    const label = unitMetaMap.get(unit.hospcode) || unit.name;
    for (const [code, nextVal] of Object.entries(unit.metrics || {})) {
      checkMetricPair('unit', unit.hospcode, label, code, nextVal, prevUnit?.metrics?.[code]);
    }
  }

  // Sort: critical first, district first
  items.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
    if (a.scope !== b.scope) return a.scope === 'district' ? -1 : 1;
    return a.kpiLabel.localeCompare(b.kpiLabel, 'th');
  });

  const criticalCount = items.filter((i) => i.severity === 'critical').length;
  const warningCount = items.filter((i) => i.severity === 'warning').length;

  return {
    items,
    criticalCount,
    warningCount,
    hasAny: items.length > 0,
  };
}
