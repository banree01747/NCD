import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Read public Firebase projectId for ID token verification (no IAM required)
let firebaseProjectId = process.env.GOOGLE_CLOUD_PROJECT || '';
try {
  const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as { projectId?: string };
    if (raw.projectId) firebaseProjectId = raw.projectId;
  }
} catch (err) {
  console.warn('Could not read firebase-applet-config.json:', err instanceof Error ? err.message : String(err));
}

if (getApps().length === 0) {
  initializeApp(firebaseProjectId ? { projectId: firebaseProjectId } : undefined);
}
const adminAuth = getAuth();

// Shared Gemini AI client (Interactions API)
const getGeminiClient = () => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
};

// Official MOPH Don Phut District 5-digit Hospcodes (verified from opendata.moph.go.th amphur 1907)
const DON_PHUT_HOSPCODES = new Set([
  '10812', // โรงพยาบาลดอนพุด (001081200)
  '77731', // ศูนย์สุขภาพชุมชนตำบลดอนพุด
  '01746', // รพ.สต.ไผ่หลิ่ว
  '01747', // รพ.สต.บ้านรี
  '01748', // รพ.สต.บ้านหลวง
  '01749', // รพ.สต.บ้านหนองมน
  '01750', // รพ.สต.ดงตะงาว
]);

const LEGACY_TABLE_ALIASES: Record<string, string> = {
  s_cvd_risk: 's_kpi_cvd_risk',
  s_ckd_screen: 's_kpi_ckd_screen',
  s_dm_new: 's_dm_incidence',
};

const DEFAULT_HDC_TABLES: Array<{ kpiCode: string; table: string; label: string }> = [
  { kpiCode: 'dm_screen', table: 's_dm_screen', label: 'คัดกรองเบาหวานอายุ 35 ปีขึ้นไป' },
  { kpiCode: 'ht_screen', table: 's_ht_screen', label: 'คัดกรองความดันโลหิตสูงอายุ 35 ปีขึ้นไป' },
  { kpiCode: 'dm_suspected_fu', table: 's_dm_followup', label: 'ติดตามกลุ่มสงสัยป่วยเบาหวาน' },
  { kpiCode: 'ht_suspected_fu', table: 's_ht_followup', label: 'ติดตามกลุ่มสงสัยป่วยความดันโลหิตสูง' },
  { kpiCode: 'dm_hba1c_ctrl', table: 's_dm_control', label: 'ผู้ป่วยเบาหวานควบคุม HbA1c < 7%' },
  { kpiCode: 'ht_bp_ctrl', table: 's_ht_control', label: 'ผู้ป่วยความดันควบคุม BP < 140/90' },
  { kpiCode: 'cvd_risk_screen', table: 's_kpi_cvd_risk', label: 'คัดกรองความเสี่ยง CVD' },
  { kpiCode: 'ckd_screen', table: 's_kpi_ckd_screen', label: 'คัดกรองภาวะไตเสื่อม CKD' },
  { kpiCode: 'new_dm_incidence', table: 's_dm_incidence', label: 'ผู้ป่วยเบาหวานรายใหม่' },
  { kpiCode: 'ncd_mortality', table: 's_ncd_death', label: 'อัตราการเสียชีวิตจาก NCDs' },
];

// Verified live Service Plan tables on https://opendata.moph.go.th/api/report_data
const SERVICE_PLAN_NEW_TABLES: Array<{ kpiCode: string; table: string; label: string }> = [
  { kpiCode: 'sp_dm_foot', table: 's_dm_foot', label: 'ผู้ป่วยเบาหวานได้รับการตรวจเท้า' },
  { kpiCode: 'sp_ht_incidence', table: 's_ht_incidence', label: 'ผู้ป่วยความดันโลหิตสูงรายใหม่' },
  { kpiCode: 'sp_dm_ckd', table: 's_dm_ckd', label: 'ผู้ป่วยเบาหวานคัดกรองภาวะไตเสื่อม' },
  { kpiCode: 'sp_ckd_stage34', table: 's_kpi_ckd_screen', label: 'สัดส่วนผู้ป่วย CKD Stage 3-4' },
  { kpiCode: 'sp_cvd_high_risk', table: 's_cvd_risk_score', label: 'ความเสี่ยง CVD ระดับสูง (≥20%)' },
  { kpiCode: 'sp_breast_screen', table: 's_breast_screen', label: 'คัดกรองมะเร็งเต้านมด้วยตนเอง (30-70 ปี)' },
  { kpiCode: 'sp_colon_screen', table: 's_colon_screen', label: 'คัดกรองมะเร็งลำไส้ใหญ่ FIT Test (50-70 ปี)' },
  { kpiCode: 'sp_alcohol_care', table: 's_alcohol', label: 'ติดตาม/บำบัดผู้มีปัญหาการดื่มสุรา' },
];

const ALL_LIVE_HDC_TABLES: Array<{ kpiCode: string; table: string; label: string }> = [
  ...DEFAULT_HDC_TABLES.filter(
    (t) => !['dm_suspected_fu', 'ht_suspected_fu', 'ncd_mortality'].includes(t.kpiCode)
  ),
  ...SERVICE_PLAN_NEW_TABLES,
];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// SSRF Guard: Strictly allow HTTPS requests to official *.moph.go.th domains only
function validateMophUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    // Block IP literals, localhost, private/metadata hosts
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

interface AuthedRequest extends express.Request {
  user?: { uid: string; email?: string; emailVerified?: boolean };
}

async function requireAuth(
  req: AuthedRequest,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      res.status(401).json({ error: 'กรุณาเข้าสู่ระบบก่อนใช้งานคำสั่งนี้' });
      return;
    }
    const decoded = await adminAuth.verifyIdToken(match[1]);
    if (!decoded.email_verified) {
      res.status(403).json({ error: 'บัญชีอีเมลนี้ยังไม่ได้รับการยืนยัน' });
      return;
    }
    req.user = {
      uid: decoded.uid,
      email: decoded.email,
      emailVerified: decoded.email_verified,
    };
    next();
  } catch (err) {
    console.error('Auth verification failed:', err instanceof Error ? err.message : String(err));
    res.status(401).json({ error: 'โทเคนยืนยันตัวตนไม่ถูกต้องหรือหมดอายุ' });
  }
}

// Parse generic MOPH Open Data report_data rows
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
): {
  target: number | null;
  result: number | null;
  directRate: number | null;
} {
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

  // District hospitals (e.g., 10812 in s_dm_control / s_ht_control) report clinic totals in target1 / result1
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
  unitBreakdown: Record<string, { targetPop: number; resultCount: number; rate: number }>;
  provinceMetric: { targetPop: number; resultCount: number; rate: number } | null;
  amphurBreakdown: Record<string, { targetPop: number; resultCount: number; rate: number }>;
} | null {
  // Compute province-wide & per-amphur aggregates across all amphurs in the province payload
  let provTargetSum = 0;
  let provResultSum = 0;
  const provRates: number[] = [];
  const amphurBuckets = new Map<string, { target: number; result: number; rates: number[] }>();

  const filtered: Array<Record<string, unknown>> = [];

  for (const row of rows) {
    const rowAmp = extractAmphurCode(row, changwatCode);
    const area = String(row.areacode ?? row.area_code ?? row.ampur ?? row.amphur ?? '');
    const hosp = String(row.hospcode ?? row.hcode ?? row.hosp_code ?? '').trim();
    const isTargetDistrict = area.startsWith(amphurCode) || DON_PHUT_HOSPCODES.has(hosp);
    if (isTargetDistrict) {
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

  const amphurBreakdown: Record<string, { targetPop: number; resultCount: number; rate: number }> = {};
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

  const provinceMetric =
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

  const unitBreakdown: Record<string, { targetPop: number; resultCount: number; rate: number }> = {};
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

interface HdcSyncParams {
  baseUrl: string;
  changwatCode: string;
  amphurCode: string;
  fiscalYear: string;
  customEndpoints?: Record<string, string>;
  kpiTables?: Record<string, string>;
  tablesList?: Array<{ kpiCode: string; table: string; label: string }>;
}

async function fetchHdcReport(
  validatedUrl: URL,
  usePostReportData: boolean,
  bodyPayload: { tableName: string; year: string; province: string }
): Promise<Response> {
  const attempt = async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      if (usePostReportData) {
        return await fetch(validatedUrl.toString(), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': 'DonPhut-NCDs-Dashboard/1.0',
          },
          body: JSON.stringify({
            tableName: bodyPayload.tableName,
            year: bodyPayload.year,
            province: bodyPayload.province,
            type: 'json',
            limit: 5000,
            offset: 0,
          }),
          signal: controller.signal,
        });
      }
      return await fetch(validatedUrl.toString(), {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'DonPhut-NCDs-Dashboard/1.0',
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
  };

  let resp = await attempt();
  const ctype = resp.headers.get('content-type') || '';
  if (resp.status === 429 || resp.status === 403 || (resp.ok && !ctype.includes('json'))) {
    await sleep(3200);
    resp = await attempt();
  }
  return resp;
}

async function runHdcSync(params: HdcSyncParams) {
  const targetTables = params.tablesList || DEFAULT_HDC_TABLES;
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const baseCheck = validateMophUrl(cleanBase);
  if (!baseCheck) {
    return {
      status: 'failed' as const,
      tablesChecked: 0,
      recordsUpdated: 0,
      parsedMetrics: {} as Record<string, { targetPop: number; resultCount: number; rate: number }>,
      unitMetrics: {} as Record<string, Record<string, { targetPop: number; resultCount: number; rate: number }>>,
      provinceMetrics: {} as Record<string, { targetPop: number; resultCount: number; rate: number }>,
      amphurMetrics: {} as Record<string, Record<string, { targetPop: number; resultCount: number; rate: number }>>,
      tableReports: [] as Array<{ kpiCode: string; table: string; url: string; ok: boolean; detail: string; matchedRows: number }>,
      message: 'URL ของระบบ HDC ต้องขึ้นต้นด้วย https:// และเป็นโดเมนทางการ *.moph.go.th เท่านั้น',
    };
  }

  const parsedMetrics: Record<string, { targetPop: number; resultCount: number; rate: number }> = {};
  const unitMetrics: Record<string, Record<string, { targetPop: number; resultCount: number; rate: number }>> = {};
  const provinceMetrics: Record<string, { targetPop: number; resultCount: number; rate: number }> = {};
  const amphurMetrics: Record<string, Record<string, { targetPop: number; resultCount: number; rate: number }>> = {};
  const tableReports: Array<{
    kpiCode: string;
    table: string;
    url: string;
    ok: boolean;
    detail: string;
    matchedRows: number;
  }> = [];

  const rowCache = new Map<string, Array<Record<string, unknown>>>();
  let successCount = 0;
  let totalMatchedRows = 0;
  let networkCallCount = 0;

  for (let i = 0; i < targetTables.length; i++) {
    const item = targetTables[i];
    const requestedTable = params.kpiTables?.[item.kpiCode]?.trim() || item.table;
    const effectiveTable = LEGACY_TABLE_ALIASES[requestedTable] || requestedTable;
    const overrideUrl = params.customEndpoints?.[item.kpiCode]?.trim();

    const postEndpoint = cleanBase.endsWith('/api/report_data')
      ? cleanBase
      : `${cleanBase}/api/report_data`;
    const candidateUrl = overrideUrl || postEndpoint;
    const usePostReportData = !overrideUrl;

    const validated = validateMophUrl(candidateUrl);
    if (!validated) {
      tableReports.push({
        kpiCode: item.kpiCode,
        table: effectiveTable,
        url: candidateUrl,
        ok: false,
        detail: 'ไม่อนุญาต URL นอกโดเมน *.moph.go.th',
        matchedRows: 0,
      });
      continue;
    }

    const cacheKey = `${validated.toString()}::${effectiveTable}`;
    let rows: Array<Record<string, unknown>> | null = rowCache.get(cacheKey) ?? null;

    if (!rows) {
      // Polite throttling for opendata.moph.go.th Cloudflare rate limits
      if (networkCallCount > 0 && usePostReportData) {
        await sleep(1350);
      }
      networkCallCount += 1;

      try {
        const resp = await fetchHdcReport(validated, usePostReportData, {
          tableName: effectiveTable,
          year: params.fiscalYear,
          province: params.changwatCode,
        });

        if (!resp.ok) {
          const errBody = await resp.text().catch(() => '');
          let detailMsg = `HTTP ${resp.status} จากเซิร์ฟเวอร์ต้นทาง`;
          try {
            const errJson = JSON.parse(errBody) as { message?: string };
            if (errJson.message) detailMsg = `${errJson.message} (HTTP ${resp.status})`;
          } catch {
            if (resp.status === 429) detailMsg = 'ต้นทางจำกัดความถี่ชั่วคราว (HTTP 429)';
          }
          tableReports.push({
            kpiCode: item.kpiCode,
            table: effectiveTable,
            url: validated.toString(),
            ok: false,
            detail: detailMsg,
            matchedRows: 0,
          });
          continue;
        }

        const contentType = resp.headers.get('content-type') || '';
        if (!contentType.includes('json')) {
          tableReports.push({
            kpiCode: item.kpiCode,
            table: effectiveTable,
            url: validated.toString(),
            ok: false,
            detail: 'รูปแบบตอบกลับไม่ใช่ JSON (อาจถูกจำกัดความถี่ชั่วคราวหรือปิดปรับปรุง)',
            matchedRows: 0,
          });
          continue;
        }

        const json = (await resp.json()) as unknown;
        rows = extractRows(json);
        rowCache.set(cacheKey, rows);
      } catch (err) {
        const isTimeout = err instanceof Error && err.name === 'AbortError';
        tableReports.push({
          kpiCode: item.kpiCode,
          table: effectiveTable,
          url: validated.toString(),
          ok: false,
          detail: isTimeout ? 'หมดเวลาเชื่อมต่อ (Timeout 12 วินาที)' : 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ HDC ต้นทางได้',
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
    successCount === targetTables.length
      ? 'success'
      : successCount > 0
      ? 'partial'
      : 'failed';

  const message =
    status === 'success'
      ? `ซิงค์ข้อมูลจาก HDC Open Data สำเร็จครบทั้ง ${successCount} ตัวชี้วัด (${totalMatchedRows} แถว)`
      : status === 'partial'
      ? `ซิงค์สำเร็จจาก HDC Open Data ${successCount}/${targetTables.length} ตัวชี้วัด (${totalMatchedRows} แถว) — อีก ${targetTables.length - successCount} ตารางไม่มีบน Open Data กลาง สามารถเสริมด้วยไฟล์ CSV ได้`
      : `ไม่สามารถดึงข้อมูลจาก HDC Open Data ได้ (${targetTables.length} ตารางไม่ตอบสนอง) กรุณาตรวจสอบ Endpoint ของจังหวัด/เขต หรือใช้การนำเข้าไฟล์ CSV/JSON สำรอง`;

  return {
    status,
    tablesChecked: targetTables.length,
    recordsUpdated: totalMatchedRows,
    parsedMetrics,
    unitMetrics,
    provinceMetrics,
    amphurMetrics,
    tableReports,
    message,
  };
}

// Telegram Bot dispatcher (token read strictly from server env)
async function sendTelegramMessage(
  chatIdInput: string | undefined,
  text: string
): Promise<{ ok: boolean; status: number; error?: string; messageId?: number }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) {
    return {
      ok: false,
      status: 503,
      error: 'ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN ใน Settings > Secrets ของเซิร์ฟเวอร์',
    };
  }
  const chatId = (chatIdInput || process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!chatId) {
    return {
      ok: false,
      status: 400,
      error: 'กรุณาระบุ Telegram Chat ID ก่อนส่งข้อความ',
    };
  }

  try {
    const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: text.slice(0, 4000),
        disable_web_page_preview: true,
      }),
    });
    const data = (await resp.json()) as {
      ok?: boolean;
      description?: string;
      result?: { message_id?: number };
    };
    if (!resp.ok || !data.ok) {
      return {
        ok: false,
        status: resp.status === 401 ? 401 : 502,
        error: data.description || `Telegram API ส่งกลับ HTTP ${resp.status}`,
      };
    }
    return {
      ok: true,
      status: 200,
      messageId: data.result?.message_id,
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? err.message : 'ไม่สามารถเชื่อมต่อ Telegram API ได้',
    };
  }
}

// In-memory daily auto-sync scheduler (Asia/Bangkok)
interface SchedulerState {
  enabled: boolean;
  hour: number;
  baseUrl: string;
  changwatCode: string;
  amphurCode: string;
  fiscalYear: string;
  telegramEnabled: boolean;
  telegramChatId: string;
  customEndpoints: Record<string, string>;
  lastRunDate: string | null;
  lastRunAt: string | null;
  lastRunStatus: 'idle' | 'success' | 'partial' | 'failed';
  lastRunMessage: string;
}

const schedulerState: SchedulerState = {
  enabled: false,
  hour: 7,
  baseUrl: 'https://opendata.moph.go.th',
  changwatCode: '19',
  amphurCode: '1907',
  fiscalYear: '2569',
  telegramEnabled: false,
  telegramChatId: process.env.TELEGRAM_CHAT_ID || '',
  customEndpoints: {},
  lastRunDate: null,
  lastRunAt: null,
  lastRunStatus: 'idle',
  lastRunMessage: 'ยังไม่มีประวัติการรันซิงค์อัตโนมัติในเซสชันนี้',
};

function getBangkokDateTime() {
  const now = new Date();
  const dateFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const hourFmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    hour: '2-digit',
    hour12: false,
  });
  return {
    dateStr: dateFmt.format(now),
    hour: Number(hourFmt.format(now)),
    iso: now.toISOString(),
  };
}

let schedulerRunning = false;
setInterval(async () => {
  if (!schedulerState.enabled || schedulerRunning) return;
  const { dateStr, hour, iso } = getBangkokDateTime();
  if (hour === schedulerState.hour && schedulerState.lastRunDate !== dateStr) {
    schedulerRunning = true;
    schedulerState.lastRunDate = dateStr;
    schedulerState.lastRunAt = iso;
    try {
      const result = await runHdcSync({
        baseUrl: schedulerState.baseUrl,
        changwatCode: schedulerState.changwatCode,
        amphurCode: schedulerState.amphurCode,
        fiscalYear: schedulerState.fiscalYear,
        customEndpoints: schedulerState.customEndpoints,
      });
      schedulerState.lastRunStatus = result.status;
      schedulerState.lastRunMessage = result.message;

      if (schedulerState.telegramEnabled && schedulerState.telegramChatId) {
        const msg = [
          `[ซิงค์อัตโนมัติรายวัน] NCDs คปสอ. ดอนพุด`,
          `วันที่: ${dateStr} (เวลา ${String(schedulerState.hour).padStart(2, '0')}:00 น.)`,
          `สถานะ: ${result.status.toUpperCase()}`,
          `รายละเอียด: ${result.message}`,
        ].join('\n');
        await sendTelegramMessage(schedulerState.telegramChatId, msg);
      }
    } catch (err) {
      schedulerState.lastRunStatus = 'failed';
      schedulerState.lastRunMessage = err instanceof Error ? err.message : String(err);
    } finally {
      schedulerRunning = false;
    }
  }
}, 60_000);

// Request validation schemas
const HdcSyncSchema = z.object({
  baseUrl: z.string().min(8).max(300),
  changwatCode: z.string().regex(/^\d{2,4}$/).default('19'),
  amphurCode: z.string().regex(/^\d{4,6}$/).default('1907'),
  fiscalYear: z.string().min(4).max(10).default('2569'),
  customEndpoints: z.record(z.string(), z.string().max(300)).optional(),
  kpiTables: z.record(z.string(), z.string().max(80)).optional(),
  mode: z.enum(['sp_only', 'all_live']).optional(),
});

const TelegramSendSchema = z.object({
  chatId: z.string().max(64).optional(),
  message: z.string().min(1).max(3800),
});

const ScheduleConfigSchema = z.object({
  enabled: z.boolean(),
  hour: z.number().int().min(0).max(23),
  baseUrl: z.string().max(300),
  changwatCode: z.string().regex(/^\d{2,4}$/),
  amphurCode: z.string().regex(/^\d{4,6}$/),
  fiscalYear: z.string().min(4).max(10),
  telegramEnabled: z.boolean(),
  telegramChatId: z.string().max(64),
  customEndpoints: z.record(z.string(), z.string().max(300)).optional(),
});

const AiAnalyzeSchema = z.object({
  weekLabel: z.string().min(1).max(100),
  districtName: z.string().min(1).max(120).default('คปสอ. ดอนพุด จ.สระบุรี'),
  periodLabel: z.string().min(1).max(80),
  sourceLabel: z.string().max(160),
  kpiComparisons: z
    .array(
      z.object({
        code: z.string().max(64),
        titleTh: z.string().max(200),
        group: z.string().max(40),
        rate: z.number(),
        prevRate: z.number().nullable(),
        delta: z.number().nullable(),
        targetPass: z.number(),
        direction: z.enum(['higher_better', 'lower_better']),
        unit: z.string().max(40),
        status: z.enum(['pass', 'warn', 'below']),
      })
    )
    .min(1)
    .max(30),
  unitHighlights: z
    .array(
      z.object({
        hospcode: z.string().max(20),
        name: z.string().max(120),
        tambon: z.string().max(80),
        passCount: z.number(),
        belowCount: z.number(),
        weakestKpi: z.string().max(120),
        weakestRate: z.number().nullable(),
      })
    )
    .max(20),
});

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'donphut-ncds-dashboard' });
  });

  // Telegram config status (never exposes token)
  app.get('/api/telegram/status', requireAuth, (_req, res) => {
    res.json({
      tokenConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
      hasDefaultChatId: Boolean(process.env.TELEGRAM_CHAT_ID?.trim()),
    });
  });

  // Send real Telegram Bot notification
  app.post('/api/telegram/send', requireAuth, async (req, res) => {
    const parsed = TelegramSendSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'ข้อมูลข้อความ Telegram ไม่ถูกต้อง' });
      return;
    }
    const result = await sendTelegramMessage(parsed.data.chatId, parsed.data.message);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, messageId: result.messageId });
  });

  // Fast single-table HDC Open Data connection test
  app.post('/api/hdc/test', requireAuth, async (req, res) => {
    const parsed = HdcSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'ค่าพารามิเตอร์ HDC Open Data ไม่ถูกต้อง' });
      return;
    }
    const cleanBase = parsed.data.baseUrl.replace(/\/+$/, '');
    const postEndpoint = cleanBase.endsWith('/api/report_data')
      ? cleanBase
      : `${cleanBase}/api/report_data`;
    const validated = validateMophUrl(postEndpoint);
    if (!validated) {
      res.status(400).json({ error: 'URL ของระบบ HDC ต้องขึ้นต้นด้วย https:// และเป็นโดเมนทางการ *.moph.go.th เท่านั้น' });
      return;
    }

    try {
      const resp = await fetchHdcReport(validated, true, {
        tableName: 's_dm_screen',
        year: parsed.data.fiscalYear,
        province: parsed.data.changwatCode,
      });
      if (!resp.ok) {
        res.status(502).json({ ok: false, error: `เซิร์ฟเวอร์ HDC ตอบกลับ HTTP ${resp.status}` });
        return;
      }
      const rawText = await resp.text();
      let json: unknown;
      try {
        json = JSON.parse(rawText);
      } catch {
        res.status(502).json({
          ok: false,
          error:
            'เซิร์ฟเวอร์ HDC ปลายทางไม่ส่งคืนข้อมูล JSON (กรุณาตรวจสอบ Base URL เช่น https://opendata.moph.go.th หรือระบบต้นทางอาจปิดปรับปรุงชั่วคราว)',
        });
        return;
      }
      const rows = extractRows(json);
      const agg = aggregateRowsForDistrict(rows, parsed.data.amphurCode);
      res.json({
        ok: Boolean(agg),
        totalRows: rows.length,
        matchedRows: agg?.matchedRows ?? 0,
        hospcodes: agg ? Object.keys(agg.unitBreakdown) : [],
        sampleRate: agg?.rate ?? null,
        message: agg
          ? `เชื่อมต่อสำเร็จ · พบข้อมูลจังหวัด ${rows.length.toLocaleString()} แถว · อำเภอ ${parsed.data.amphurCode} จำนวน ${agg.matchedRows} แถว (${Object.keys(agg.unitBreakdown).length} หน่วยบริการ)`
          : `เชื่อมต่อได้ (${rows.length} แถว) แต่ไม่พบข้อมูลอำเภอ ${parsed.data.amphurCode} ในปี ${parsed.data.fiscalYear}`,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'ไม่สามารถเชื่อมต่อ HDC Open Data ได้',
      });
    }
  });

  // HDC Open Data real proxy sync
  app.post('/api/hdc/sync', requireAuth, async (req, res) => {
    const parsed = HdcSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'ค่าพารามิเตอร์ HDC Open Data ไม่ถูกต้อง' });
      return;
    }
    const result = await runHdcSync(parsed.data);
    res.json(result);
  });

  // Service Plan verified live HDC Open Data sync
  app.post('/api/hdc/service-plan-sync', requireAuth, async (req, res) => {
    const parsed = HdcSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'ค่าพารามิเตอร์ HDC Open Data ไม่ถูกต้อง' });
      return;
    }
    const tablesList =
      parsed.data.mode === 'all_live' ? ALL_LIVE_HDC_TABLES : SERVICE_PLAN_NEW_TABLES;
    const result = await runHdcSync({
      ...parsed.data,
      tablesList,
    });
    res.json(result);
  });

  // Daily auto-sync scheduler endpoints
  app.get('/api/schedule/status', requireAuth, (_req, res) => {
    res.json({
      enabled: schedulerState.enabled,
      hour: schedulerState.hour,
      lastRunDate: schedulerState.lastRunDate,
      lastRunAt: schedulerState.lastRunAt,
      lastRunStatus: schedulerState.lastRunStatus,
      lastRunMessage: schedulerState.lastRunMessage,
      serverTimeBkk: getBangkokDateTime().iso,
    });
  });

  app.post('/api/schedule/config', requireAuth, (req, res) => {
    const parsed = ScheduleConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'การตั้งค่าตารางเวลาซิงค์ไม่ถูกต้อง' });
      return;
    }
    if (parsed.data.baseUrl && !validateMophUrl(parsed.data.baseUrl)) {
      res.status(400).json({ error: 'URL ของระบบ HDC ต้องเป็น https://*.moph.go.th เท่านั้น' });
      return;
    }
    schedulerState.enabled = parsed.data.enabled;
    schedulerState.hour = parsed.data.hour;
    schedulerState.baseUrl = parsed.data.baseUrl;
    schedulerState.changwatCode = parsed.data.changwatCode;
    schedulerState.amphurCode = parsed.data.amphurCode;
    schedulerState.fiscalYear = parsed.data.fiscalYear;
    schedulerState.telegramEnabled = parsed.data.telegramEnabled;
    schedulerState.telegramChatId = parsed.data.telegramChatId;
    schedulerState.customEndpoints = parsed.data.customEndpoints || {};
    res.json({ ok: true, enabled: schedulerState.enabled, hour: schedulerState.hour });
  });

  // Weekly trend executive analysis via Gemini AI (Interactions API)
  app.post('/api/ai/analyze', requireAuth, async (req, res) => {
    const parsed = AiAnalyzeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'ข้อมูลตัวชี้วัดสำหรับวิเคราะห์ไม่ครบถ้วน' });
      return;
    }
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'ไม่พบ GEMINI_API_KEY บนเซิร์ฟเวอร์ กรุณาตรวจสอบค่าคีย์ใน Settings > Secrets',
      });
      return;
    }

    const promptLines = [
      `วิเคราะห์ผลการดำเนินงานโรคไม่ติดต่อเรื้อรัง (NCDs) ประจำสัปดาห์ สำหรับ ${parsed.data.districtName}`,
      `ช่วงเวลา: ${parsed.data.weekLabel} (${parsed.data.periodLabel}) · แหล่งข้อมูล: ${parsed.data.sourceLabel}`,
      '',
      'สรุปตัวชี้วัดระดับอำเภอ (เทียบเกณฑ์เป้าหมายและสัปดาห์ก่อนหน้า):',
      ...parsed.data.kpiComparisons.map((k) => {
        const deltaText =
          k.delta === null
            ? 'ยังไม่มีข้อมูลสัปดาห์ก่อน'
            : `${k.delta >= 0 ? '+' : ''}${k.delta.toFixed(2)} ${k.unit}`;
        const dirText = k.direction === 'higher_better' ? 'สูงกว่ายิ่งดี' : 'ต่ำกว่ายิ่งดี';
        return `- ${k.titleTh}: ${k.rate.toFixed(2)} ${k.unit} (เป้า ${k.targetPass} ${k.unit}, ${dirText}, เปลี่ยนแปลง ${deltaText}, สถานะ ${k.status})`;
      }),
      '',
      'สรุปรายหน่วยบริการ (รพ.แม่ข่าย / รพ.สต.):',
      ...parsed.data.unitHighlights.map(
        (u) =>
          `- ${u.name} (ต.${u.tambon}, ${u.hospcode}): ผ่านเกณฑ์ ${u.passCount} ตัว, ต่ำกว่าเกณฑ์ ${u.belowCount} ตัว, จุดอ่อนที่สุดคือ ${u.weakestKpi} (${u.weakestRate ?? '-'})`
      ),
      '',
      'กรุณาเขียนรายงานสรุปผู้บริหารภาษาไทยที่กระชับ เป็นทางการ เหมาะสำหรับใช้ในที่ประชุม คปสอ. ดอนพุด โดยระบุชื่อหน่วยบริการและตัวเลขจริงจากข้อมูลข้างต้นเท่านั้น ห้ามแต่งตัวเลขเพิ่มเติม',
    ].join('\n');

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'คุณคือนักวิเคราะห์ข้อมูลสาธารณสุขระดับอำเภอ ตอบกลับเป็น JSON ภาษาไทยที่ชัดเจน ตรงประเด็น อ้างอิงตัวเลขจากข้อมูลที่ส่งมาเท่านั้น',
        input: promptLines,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              headlineTh: {
                type: 'string',
                description: 'หัวข้อสรุปสถานการณ์ประจำสัปดาห์ 1 ประโยคสั้นๆ',
              },
              summaryTh: {
                type: 'string',
                description: 'บทวิเคราะห์ภาพรวมผู้บริหาร 2-4 ประโยค ระบุตัวเลขสำคัญและแนวโน้มเปลี่ยนแปลง',
              },
              strengths: {
                type: 'array',
                items: { type: 'string' },
                description: 'จุดแข็งหรือตัวชี้วัดที่ผ่านเกณฑ์โดดเด่น 2-4 ข้อ',
              },
              urgentUnits: {
                type: 'array',
                items: { type: 'string' },
                description: 'หน่วยบริการหรือประเด็นที่ต้องเร่งติดตามสัปดาห์นี้ 2-4 ข้อ',
              },
              actionPlan: {
                type: 'array',
                items: { type: 'string' },
                description: 'ข้อเสนอแนะเชิงปฏิบัติสำหรับทีม คปสอ. และ รพ.สต. 3-5 ข้อ',
              },
            },
            required: ['headlineTh', 'summaryTh', 'strengths', 'urgentUnits', 'actionPlan'],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'AI ไม่ได้ส่งข้อความวิเคราะห์กลับมา กรุณาลองใหม่อีกครั้ง' });
        return;
      }

      const result = JSON.parse(rawText) as {
        headlineTh: string;
        summaryTh: string;
        strengths: string[];
        urgentUnits: string[];
        actionPlan: string[];
      };

      res.json({
        headlineTh: String(result.headlineTh || '').slice(0, 240),
        summaryTh: String(result.summaryTh || '').slice(0, 4000),
        strengths: Array.isArray(result.strengths) ? result.strengths.slice(0, 8).map(String) : [],
        urgentUnits: Array.isArray(result.urgentUnits) ? result.urgentUnits.slice(0, 8).map(String) : [],
        actionPlan: Array.isArray(result.actionPlan) ? result.actionPlan.slice(0, 8).map(String) : [],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('Gemini analyze error:', msg);
      res.status(502).json({
        error: `เกิดข้อผิดพลาดในการวิเคราะห์ด้วย AI: ${msg.slice(0, 200)}`,
      });
    }
  });

  // Mount Vite middleware in development or static dist in production
  const distDir = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.join(distDir, 'index.html'));

  if (isProd) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const PORT = Number(process.env.PORT || 3000);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NCDs Don Phut Dashboard server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
