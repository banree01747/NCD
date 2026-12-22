import { DON_PHUT_UNITS, type MetricValue } from './ncd-domain';

export interface SafeJsonResult<T> {
  ok: boolean;
  isJson: boolean;
  status: number;
  data: T | null;
  rawText: string;
}

/**
 * Safely parse fetch responses without throwing `Unexpected token ... is not valid JSON`
 * when a static preview host or upstream proxy returns HTML/plain text (e.g. "The page could not be found").
 */
export async function safeReadJson<T = Record<string, unknown>>(
  resp: Response
): Promise<SafeJsonResult<T>> {
  const rawText = await resp.text().catch(() => '');
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: resp.ok, isJson: false, status: resp.status, data: null, rawText };
  }
  try {
    const parsed = JSON.parse(trimmed) as T;
    return { ok: resp.ok, isJson: true, status: resp.status, data: parsed, rawText };
  } catch {
    return { ok: resp.ok, isJson: false, status: resp.status, data: null, rawText };
  }
}

export function formatApiUnavailableError(
  parsed: SafeJsonResult<{ error?: string }>,
  fallbackMessage: string
): string {
  if (parsed.isJson && parsed.data?.error) {
    return parsed.data.error;
  }
  if (
    parsed.status === 404 ||
    parsed.rawText.includes('The page could not be found') ||
    parsed.rawText.startsWith('<!')
  ) {
    return 'ไม่พบ API ฝั่งเซิร์ฟเวอร์ (อาจเปิดจากลิงก์แชร์แบบ Static) กรุณาเปิดผ่านลิงก์แอปหลัก (ais-dev) เพื่อใช้งานฟีเจอร์ AI / Telegram / ตั้งเวลาซิงค์';
  }
  return fallbackMessage;
}

const DON_PHUT_HOSPCODES = new Set(DON_PHUT_UNITS.map((u) => u.hospcode));

const LEGACY_TABLE_ALIASES: Record<string, string> = {
  s_cvd_risk: 's_kpi_cvd_risk',
  s_ckd_screen: 's_kpi_ckd_screen',
  s_dm_new: 's_dm_incidence',
};

export interface HdcTableTarget {
  kpiCode: string;
  table: string;
  label?: string;
}

export interface HdcTableSyncReport {
  kpiCode: string;
  table: string;
  url: string;
  ok: boolean;
  detail: string;
  matchedRows: number;
}

export const CORE_LIVE_HDC_TABLES: HdcTableTarget[] = [
  { kpiCode: 'dm_screen', table: 's_dm_screen', label: 'คัดกรองเบาหวานอายุ 35 ปีขึ้นไป' },
  { kpiCode: 'ht_screen', table: 's_ht_screen', label: 'คัดกรองความดันโลหิตสูงอายุ 35 ปีขึ้นไป' },
  { kpiCode: 'dm_hba1c_ctrl', table: 's_dm_control', label: 'ผู้ป่วยเบาหวานควบคุม HbA1c < 7%' },
  { kpiCode: 'ht_bp_ctrl', table: 's_ht_control', label: 'ผู้ป่วยความดันควบคุม BP < 140/90' },
  { kpiCode: 'cvd_risk_screen', table: 's_kpi_cvd_risk', label: 'คัดกรองความเสี่ยง CVD' },
  { kpiCode: 'ckd_screen', table: 's_kpi_ckd_screen', label: 'คัดกรองภาวะไตเสื่อม CKD' },
  { kpiCode: 'new_dm_incidence', table: 's_dm_incidence', label: 'ผู้ป่วยเบาหวานรายใหม่' },
];

export const SERVICE_PLAN_LIVE_HDC_TABLES: HdcTableTarget[] = [
  { kpiCode: 'sp_dm_foot', table: 's_dm_foot', label: 'ผู้ป่วยเบาหวานได้รับการตรวจเท้า' },
  { kpiCode: 'sp_ht_incidence', table: 's_ht_incidence', label: 'ผู้ป่วยความดันโลหิตสูงรายใหม่' },
  { kpiCode: 'sp_dm_ckd', table: 's_dm_ckd', label: 'ผู้ป่วยเบาหวานคัดกรองภาวะไตเสื่อม' },
  { kpiCode: 'sp_ckd_stage34', table: 's_kpi_ckd_screen', label: 'สัดส่วนผู้ป่วย CKD Stage 3-4' },
  { kpiCode: 'sp_cvd_high_risk', table: 's_cvd_risk_score', label: 'ความเสี่ยง CVD ระดับสูง (≥20%)' },
  { kpiCode: 'sp_breast_screen', table: 's_breast_screen', label: 'คัดกรองมะเร็งเต้านมด้วยตนเอง (30-70 ปี)' },
  { kpiCode: 'sp_colon_screen', table: 's_colon_screen', label: 'คัดกรองมะเร็งลำไส้ใหญ่ FIT Test (50-70 ปี)' },
  { kpiCode: 'sp_alcohol_care', table: 's_alcohol', label: 'ติดตาม/บำบัดผู้มีปัญหาการดื่มสุรา' },
];

export function validateMophHttpsUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host === 'localhost') {
      return null;
    }
    if (host === 'moph.go.th' || host.endsWith('.moph.go.th')) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function resolveReportDataEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  return clean.endsWith('/api/report_data') ? clean : `${clean}/api/report_data`;
}

function extractRows(payload: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(payload)) {
    return payload.filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object');
  }
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.data)) return extractRows(obj.data);
    if (Array.isArray(obj.rows)) return extractRows(obj.rows);
    if (Array.isArray(obj.records)) return extractRows(obj.records);
    if (Array.isArray(obj.items)) return extractRows(obj.items);
  }
  return [];
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.replaceAll(',', '').trim();
    if (cleaned === '') return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function extractRowNumbers(
  row: Record<string, unknown>,
  kpiCode?: string
): { target: number | null; result: number | null; directRate: number | null } {
  if (kpiCode === 'sp_colon_screen') {
    const target = toFiniteNumber(row.target);
    const result =
      (toFiniteNumber(row.fitposq1) ?? 0) +
      (toFiniteNumber(row.fitposq2) ?? 0) +
      (toFiniteNumber(row.fitposq3) ?? 0) +
      (toFiniteNumber(row.fitposq4) ?? 0) +
      (toFiniteNumber(row.fitnegq1) ?? 0) +
      (toFiniteNumber(row.fitnegq2) ?? 0) +
      (toFiniteNumber(row.fitnegq3) ?? 0) +
      (toFiniteNumber(row.fitnegq4) ?? 0);
    return { target, result, directRate: null };
  }
  if (kpiCode === 'sp_cvd_high_risk') {
    const target = toFiniteNumber(row.total);
    const result =
      (toFiniteNumber(row.result3) ?? 0) +
      (toFiniteNumber(row.result4) ?? 0) +
      (toFiniteNumber(row.result5) ?? 0);
    return { target, result, directRate: null };
  }
  if (kpiCode === 'sp_ckd_stage34') {
    const screened = toFiniteNumber(row.result);
    const stage34 = (toFiniteNumber(row.result3) ?? 0) + (toFiniteNumber(row.result4) ?? 0);
    return {
      target: screened !== null && screened > 0 ? screened : null,
      result: screened !== null && screened > 0 ? stage34 : null,
      directRate: null,
    };
  }

  const primaryTarget =
    toFiniteNumber(row.target) ??
    toFiniteNumber(row.target_pop) ??
    toFiniteNumber(row.denominator) ??
    toFiniteNumber(row.b_year_target) ??
    toFiniteNumber(row.pop_target) ??
    toFiniteNumber(row.n_target);
  const primaryResult =
    toFiniteNumber(row.result) ??
    toFiniteNumber(row.numerator) ??
    toFiniteNumber(row.outcome) ??
    toFiniteNumber(row.screened) ??
    toFiniteNumber(row.controlled) ??
    toFiniteNumber(row.n_result);

  const target =
    primaryTarget !== null && primaryTarget > 0
      ? primaryTarget
      : toFiniteNumber(row.target1) ?? primaryTarget;
  const result =
    primaryTarget !== null && primaryTarget > 0
      ? primaryResult
      : toFiniteNumber(row.result1) ?? primaryResult;

  const directRate =
    toFiniteNumber(row.rate) ??
    toFiniteNumber(row.percent) ??
    toFiniteNumber(row.pct) ??
    toFiniteNumber(row.kpi_value);

  return { target, result, directRate };
}

function extractAmphurCode(row: Record<string, unknown>, changwatCode = '19'): string {
  const rawArea = String(row.areacode ?? row.area_code ?? '').trim();
  if (rawArea.length >= 4 && rawArea.startsWith(changwatCode)) {
    return rawArea.slice(0, 4);
  }
  const rawAmp = String(row.ampur ?? row.amphur ?? row.ampurcode ?? '').trim();
  if (rawAmp.length >= 4 && rawAmp.startsWith(changwatCode)) {
    return rawAmp.slice(0, 4);
  }
  if (/^\d{2}$/.test(rawAmp)) {
    return `${changwatCode}${rawAmp}`;
  }
  const hosp = String(row.hospcode ?? row.hcode ?? row.hosp_code ?? '').trim();
  if (DON_PHUT_HOSPCODES.has(hosp)) {
    return '1907';
  }
  return '';
}

function aggregateRowsForDistrict(
  rows: Array<Record<string, unknown>>,
  amphurCode: string,
  kpiCode?: string,
  changwatCode = '19'
): {
  targetPop: number;
  resultCount: number;
  rate: number;
  matchedRows: number;
  unitBreakdown: Record<string, MetricValue>;
  provinceMetric: MetricValue | null;
  amphurBreakdown: Record<string, MetricValue>;
} | null {
  let provTargetSum = 0;
  let provResultSum = 0;
  const provRates: number[] = [];
  const amphurBuckets = new Map<string, { target: number; result: number; rates: number[] }>();
  const filtered: Array<Record<string, unknown>> = [];

  for (const row of rows) {
    const rowAmp = extractAmphurCode(row, changwatCode);
    const area = String(row.areacode ?? row.area_code ?? row.ampur ?? row.amphur ?? '');
    const hosp = String(row.hospcode ?? row.hcode ?? row.hosp_code ?? '').trim();
    if (area.startsWith(amphurCode) || DON_PHUT_HOSPCODES.has(hosp)) {
      filtered.push(row);
    }

    if (rowAmp && /^\d{4}$/.test(rowAmp)) {
      const { target, result, directRate } = extractRowNumbers(row, kpiCode);
      if (!amphurBuckets.has(rowAmp)) {
        amphurBuckets.set(rowAmp, { target: 0, result: 0, rates: [] });
      }
      const ampBucket = amphurBuckets.get(rowAmp)!;
      if (target !== null && result !== null && target > 0) {
        provTargetSum += target;
        provResultSum += result;
        ampBucket.target += target;
        ampBucket.result += result;
      } else if (directRate !== null) {
        provRates.push(directRate);
        ampBucket.rates.push(directRate);
      }
    }
  }

  if (filtered.length === 0) return null;

  const amphurBreakdown: Record<string, MetricValue> = {};
  for (const [amp, b] of amphurBuckets.entries()) {
    if (b.target > 0) {
      amphurBreakdown[amp] = {
        targetPop: Math.round(b.target),
        resultCount: Math.round(b.result),
        rate: Number(((b.result / b.target) * 100).toFixed(2)),
      };
    } else if (b.rates.length > 0) {
      const avg = b.rates.reduce((x, y) => x + y, 0) / b.rates.length;
      amphurBreakdown[amp] = {
        targetPop: 0,
        resultCount: 0,
        rate: Number(avg.toFixed(2)),
      };
    }
  }

  const provinceMetric: MetricValue | null =
    provTargetSum > 0
      ? {
          targetPop: Math.round(provTargetSum),
          resultCount: Math.round(provResultSum),
          rate: Number(((provResultSum / provTargetSum) * 100).toFixed(2)),
        }
      : provRates.length > 0
        ? {
            targetPop: 0,
            resultCount: 0,
            rate: Number((provRates.reduce((a, b) => a + b, 0) / provRates.length).toFixed(2)),
          }
        : null;

  let targetSum = 0;
  let resultSum = 0;
  const rateOnlyValues: number[] = [];
  const unitBuckets = new Map<string, { target: number; result: number; rates: number[] }>();

  for (const row of filtered) {
    const { target, result, directRate } = extractRowNumbers(row, kpiCode);
    const hosp = String(row.hospcode ?? row.hcode ?? row.hosp_code ?? '').trim();

    if (hosp && !unitBuckets.has(hosp)) {
      unitBuckets.set(hosp, { target: 0, result: 0, rates: [] });
    }
    const bucket = hosp ? unitBuckets.get(hosp)! : null;

    if (target !== null && result !== null && target > 0) {
      targetSum += target;
      resultSum += result;
      if (bucket) {
        bucket.target += target;
        bucket.result += result;
      }
    } else if (directRate !== null) {
      rateOnlyValues.push(directRate);
      if (bucket) {
        bucket.rates.push(directRate);
      }
    }
  }

  const unitBreakdown: Record<string, MetricValue> = {};
  for (const [hosp, b] of unitBuckets.entries()) {
    if (b.target > 0) {
      unitBreakdown[hosp] = {
        targetPop: Math.round(b.target),
        resultCount: Math.round(b.result),
        rate: Number(((b.result / b.target) * 100).toFixed(2)),
      };
    } else if (b.rates.length > 0) {
      const avg = b.rates.reduce((x, y) => x + y, 0) / b.rates.length;
      unitBreakdown[hosp] = {
        targetPop: 0,
        resultCount: 0,
        rate: Number(avg.toFixed(2)),
      };
    }
  }

  if (targetSum > 0) {
    return {
      targetPop: Math.round(targetSum),
      resultCount: Math.round(resultSum),
      rate: Number(((resultSum / targetSum) * 100).toFixed(2)),
      matchedRows: filtered.length,
      unitBreakdown,
      provinceMetric,
      amphurBreakdown,
    };
  }
  if (rateOnlyValues.length > 0) {
    const avg = rateOnlyValues.reduce((a, b) => a + b, 0) / rateOnlyValues.length;
    return {
      targetPop: 0,
      resultCount: 0,
      rate: Number(avg.toFixed(2)),
      matchedRows: filtered.length,
      unitBreakdown,
      provinceMetric,
      amphurBreakdown,
    };
  }
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function testHdcDirectBrowser(params: {
  baseUrl: string;
  changwatCode: string;
  amphurCode: string;
  fiscalYear: string;
}): Promise<{ ok: boolean; message: string; hospcodes?: string[] }> {
  const endpoint = resolveReportDataEndpoint(params.baseUrl);
  const validated = validateMophHttpsUrl(endpoint);
  if (!validated) {
    return {
      ok: false,
      message: 'URL ของระบบ HDC ต้องขึ้นต้นด้วย https:// และเป็นโดเมนทางการ *.moph.go.th เท่านั้น',
    };
  }

  try {
    const resp = await fetch(validated.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        tableName: 's_dm_screen',
        year: params.fiscalYear,
        province: params.changwatCode,
        type: 'json',
        limit: 5000,
        offset: 0,
      }),
    });
    const parsed = await safeReadJson<unknown>(resp);
    if (!resp.ok) {
      return { ok: false, message: `เซิร์ฟเวอร์ HDC ตอบกลับ HTTP ${resp.status}` };
    }
    if (!parsed.isJson) {
      return {
        ok: false,
        message: 'URL ปลายทางไม่ส่งคืนข้อมูล JSON กรุณาตรวจสอบ Base URL (ค่าเริ่มต้น: https://opendata.moph.go.th)',
      };
    }
    const rows = extractRows(parsed.data);
    const agg = aggregateRowsForDistrict(rows, params.amphurCode);
    return {
      ok: Boolean(agg),
      hospcodes: agg ? Object.keys(agg.unitBreakdown) : [],
      message: agg
        ? `เชื่อมต่อตรงผ่านเบราว์เซอร์สำเร็จ · พบข้อมูลจังหวัด ${rows.length.toLocaleString()} แถว · อำเภอ ${params.amphurCode} จำนวน ${agg.matchedRows} แถว (${Object.keys(agg.unitBreakdown).length} หน่วยบริการ)`
        : `เชื่อมต่อได้ (${rows.length} แถว) แต่ไม่พบข้อมูลอำเภอ ${params.amphurCode} ในปี ${params.fiscalYear}`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `ไม่สามารถเชื่อมต่อตรงจากเบราว์เซอร์ไปยัง ${validated.hostname} ได้ (${err instanceof Error ? err.message : 'Network/CORS error'})`,
    };
  }
}

export async function syncHdcDirectBrowser(params: {
  baseUrl: string;
  changwatCode: string;
  amphurCode: string;
  fiscalYear: string;
  customEndpoints?: Record<string, string>;
  kpiTables?: Record<string, string>;
  tablesList: HdcTableTarget[];
}): Promise<{
  status: 'success' | 'partial' | 'failed';
  tablesChecked: number;
  recordsUpdated: number;
  parsedMetrics: Record<string, MetricValue>;
  unitMetrics: Record<string, Record<string, MetricValue>>;
  provinceMetrics: Record<string, MetricValue>;
  amphurMetrics: Record<string, Record<string, MetricValue>>;
  tableReports: HdcTableSyncReport[];
  message: string;
}> {
  const endpoint = resolveReportDataEndpoint(params.baseUrl);
  const baseValid = validateMophHttpsUrl(endpoint);
  if (!baseValid) {
    return {
      status: 'failed',
      tablesChecked: 0,
      recordsUpdated: 0,
      parsedMetrics: {},
      unitMetrics: {},
      provinceMetrics: {},
      amphurMetrics: {},
      tableReports: [],
      message: 'URL ของระบบ HDC ต้องขึ้นต้นด้วย https:// และเป็นโดเมนทางการ *.moph.go.th เท่านั้น',
    };
  }

  const parsedMetrics: Record<string, MetricValue> = {};
  const unitMetrics: Record<string, Record<string, MetricValue>> = {};
  const provinceMetrics: Record<string, MetricValue> = {};
  const amphurMetrics: Record<string, Record<string, MetricValue>> = {};
  const tableReports: HdcTableSyncReport[] = [];
  const rowCache = new Map<string, Array<Record<string, unknown>>>();

  let successCount = 0;
  let totalMatchedRows = 0;
  let netCalls = 0;

  for (const item of params.tablesList) {
    const requestedTable = params.kpiTables?.[item.kpiCode]?.trim() || item.table;
    const effectiveTable = LEGACY_TABLE_ALIASES[requestedTable] || requestedTable;
    const overrideUrl = params.customEndpoints?.[item.kpiCode]?.trim();
    const targetUrl = overrideUrl || endpoint;
    const validated = validateMophHttpsUrl(targetUrl);
    if (!validated) {
      tableReports.push({
        kpiCode: item.kpiCode,
        table: effectiveTable,
        url: targetUrl,
        ok: false,
        detail: 'ไม่อนุญาต URL นอกโดเมน *.moph.go.th',
        matchedRows: 0,
      });
      continue;
    }

    const cacheKey = `${validated.toString()}::${effectiveTable}`;
    let rows = rowCache.get(cacheKey) ?? null;

    if (!rows) {
      if (netCalls > 0 && !overrideUrl) {
        await sleep(1100);
      }
      netCalls += 1;

      try {
        const resp = await fetch(
          validated.toString(),
          overrideUrl
            ? { method: 'GET', headers: { Accept: 'application/json' } }
            : {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({
                  tableName: effectiveTable,
                  year: params.fiscalYear,
                  province: params.changwatCode,
                  type: 'json',
                  limit: 5000,
                  offset: 0,
                }),
              }
        );
        const parsed = await safeReadJson<unknown>(resp);
        if (!resp.ok || !parsed.isJson) {
          tableReports.push({
            kpiCode: item.kpiCode,
            table: effectiveTable,
            url: validated.toString(),
            ok: false,
            detail: !resp.ok
              ? `HTTP ${resp.status} จากเซิร์ฟเวอร์ต้นทาง`
              : 'รูปแบบตอบกลับไม่ใช่ JSON',
            matchedRows: 0,
          });
          continue;
        }
        rows = extractRows(parsed.data);
        rowCache.set(cacheKey, rows);
      } catch {
        tableReports.push({
          kpiCode: item.kpiCode,
          table: effectiveTable,
          url: validated.toString(),
          ok: false,
          detail: 'ไม่สามารถเชื่อมต่อตรงไปยังเซิร์ฟเวอร์ HDC ได้',
          matchedRows: 0,
        });
        continue;
      }
    }

    const agg = aggregateRowsForDistrict(rows, params.amphurCode, item.kpiCode, params.changwatCode);
    if (!agg) {
      tableReports.push({
        kpiCode: item.kpiCode,
        table: effectiveTable,
        url: validated.toString(),
        ok: false,
        detail: `ดึง JSON ได้ ${rows.length} แถว แต่ไม่พบข้อมูลรหัสอำเภอ ${params.amphurCode}`,
        matchedRows: 0,
      });
      continue;
    }

    successCount += 1;
    totalMatchedRows += agg.matchedRows;
    parsedMetrics[item.kpiCode] = {
      targetPop: agg.targetPop,
      resultCount: agg.resultCount,
      rate: agg.rate,
    };
    for (const [hosp, metric] of Object.entries(agg.unitBreakdown)) {
      if (!unitMetrics[hosp]) unitMetrics[hosp] = {};
      unitMetrics[hosp][item.kpiCode] = metric;
    }
    if (agg.provinceMetric) {
      provinceMetrics[item.kpiCode] = agg.provinceMetric;
    }
    for (const [amp, metric] of Object.entries(agg.amphurBreakdown)) {
      if (!amphurMetrics[amp]) amphurMetrics[amp] = {};
      amphurMetrics[amp][item.kpiCode] = metric;
    }

    tableReports.push({
      kpiCode: item.kpiCode,
      table: effectiveTable,
      url: validated.toString(),
      ok: true,
      detail: `พบ ${agg.matchedRows} แถว · ${Object.keys(agg.unitBreakdown).length} หน่วยบริการ (อัตรา ${agg.rate}%${agg.provinceMetric ? ` · เฉลี่ยจังหวัด ${agg.provinceMetric.rate}%` : ''})`,
      matchedRows: agg.matchedRows,
    });
  }

  const status: 'success' | 'partial' | 'failed' =
    successCount === params.tablesList.length
      ? 'success'
      : successCount > 0
      ? 'partial'
      : 'failed';

  const message =
    status === 'success'
      ? `ซิงค์ข้อมูลตรงจาก HDC Open Data สำเร็จทั้ง ${successCount} ตัวชี้วัด (${totalMatchedRows} แถว)`
      : status === 'partial'
      ? `ซิงค์ตรงจาก HDC Open Data สำเร็จ ${successCount}/${params.tablesList.length} ตัวชี้วัด (${totalMatchedRows} แถว)`
      : `ไม่สามารถดึงข้อมูลจาก HDC Open Data ได้ (${params.tablesList.length} ตารางไม่ตอบสนอง)`;

  return {
    status,
    tablesChecked: params.tablesList.length,
    recordsUpdated: totalMatchedRows,
    parsedMetrics,
    unitMetrics,
    provinceMetrics,
    amphurMetrics,
    tableReports,
    message,
  };
}
