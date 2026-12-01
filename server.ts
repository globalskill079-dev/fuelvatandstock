import express from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { mapAdDateToBs, mapBsDateToAd, parseFiscalYearStartBsYear } from './src/utils/nepalCalendar.ts';
import type { FuelType, PurchaseRecord } from './src/types/index.ts';

const NOC_ORIGIN = 'https://eservice.nepaloil.org.np';
const PORT = 3000;

function getNepalTodayIso(): string {
  // Nepal Standard Time is UTC+5:45
  const now = new Date(Date.now() + (5 * 60 + 45) * 60 * 1000);
  return now.toISOString().slice(0, 10);
}

class CookieJar {
  private cookies = new Map<string, string>();

  ingest(headers: Headers): void {
    const getSetCookie = (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const rawList: string[] =
      typeof getSetCookie === 'function'
        ? getSetCookie.call(headers)
        : headers.get('set-cookie')
        ? [headers.get('set-cookie') as string]
        : [];

    for (const raw of rawList) {
      const firstPart = raw.split(';')[0]?.trim();
      if (!firstPart) continue;
      const eqIdx = firstPart.indexOf('=');
      if (eqIdx <= 0) continue;
      const name = firstPart.slice(0, eqIdx).trim();
      const val = firstPart.slice(eqIdx + 1).trim();
      if (name) {
        if (!val) {
          this.cookies.delete(name);
        } else {
          this.cookies.set(name, val);
        }
      }
    }
  }

  toHeader(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }
}

async function nocFetchWithRedirects(
  pathOrUrl: string,
  jar: CookieJar,
  init: RequestInit = {},
  maxRedirects = 6
): Promise<{ response: Response; finalUrl: string; bodyText: string }> {
  let currentUrl = pathOrUrl.startsWith('http')
    ? new URL(pathOrUrl)
    : new URL(pathOrUrl, NOC_ORIGIN);

  if (currentUrl.origin !== NOC_ORIGIN) {
    throw new Error('Blocked outbound request outside NOC portal origin.');
  }

  let method = (init.method || 'GET').toUpperCase();
  let body = init.body;
  let headers: Record<string, string> = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    ...(init.headers as Record<string, string> | undefined),
  };

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const cookieHeader = jar.toHeader();
    if (cookieHeader) {
      headers['Cookie'] = cookieHeader;
    }

    const res = await fetch(currentUrl.toString(), {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : body,
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
    });

    jar.ingest(res.headers);

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) {
        const text = await res.text();
        return { response: res, finalUrl: currentUrl.toString(), bodyText: text };
      }
      const nextUrl = new URL(loc, currentUrl);
      if (nextUrl.origin !== NOC_ORIGIN) {
        throw new Error('Unexpected redirect outside NOC portal.');
      }
      currentUrl = nextUrl;
      if (res.status === 301 || res.status === 302 || res.status === 303) {
        method = 'GET';
        body = undefined;
        delete headers['Content-Type'];
      }
      continue;
    }

    const bodyText = await res.text();
    return { response: res, finalUrl: currentUrl.toString(), bodyText };
  }

  throw new Error('Too many redirects from NOC Dealer Portal.');
}

function isCloudflareChallenge(res: Response, html: string): boolean {
  if (res.headers.get('cf-mitigated') === 'challenge') return true;
  if (
    res.status === 403 &&
    /just a moment|cf-browser-verification|challenge-platform|enable javascript and cookies/i.test(html)
  ) {
    return true;
  }
  return false;
}

function decodeHtml(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\s+/g, ' ')
    .trim();
}

function stripHtmlTags(input: string): string {
  return decodeHtml(input.replace(/<[^>]*>/g, ' '));
}

function getAttr(tag: string, attrName: string): string {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = tag.match(re);
  return decodeHtml(m?.[1] ?? m?.[2] ?? m?.[3] ?? '');
}

function extractInputValues(html: string): Array<{ name: string; value: string; type: string; id: string }> {
  const results: Array<{ name: string; value: string; type: string; id: string }> = [];
  const matches = html.matchAll(/<input\b[^>]*>/gi);
  for (const m of matches) {
    const tag = m[0];
    const name = getAttr(tag, 'name');
    if (!name) continue;
    results.push({
      name,
      value: getAttr(tag, 'value'),
      type: getAttr(tag, 'type').toLowerCase() || 'text',
      id: getAttr(tag, 'id'),
    });
  }
  return results;
}

function extractForms(html: string) {
  const forms: Array<{
    id: string;
    action: string;
    method: string;
    inputs: Array<{ name: string; value: string; type: string; id: string }>;
  }> = [];
  const formMatches = html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi);
  for (const m of formMatches) {
    const openAttrs = `<form ${m[1]}>`;
    forms.push({
      id: getAttr(openAttrs, 'id'),
      action: getAttr(openAttrs, 'action'),
      method: (getAttr(openAttrs, 'method') || 'get').toLowerCase(),
      inputs: extractInputValues(m[2]),
    });
  }
  return forms;
}

function extractHtmlTables(html: string): Array<{ headers: string[]; rows: string[][] }> {
  const tables: Array<{ headers: string[]; rows: string[][] }> = [];
  const tableMatches = html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi);
  for (const tm of tableMatches) {
    const tableBody = tm[1];
    const headers: string[] = [];
    const rows: string[][] = [];

    const trMatches = tableBody.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi);
    for (const trm of trMatches) {
      const rowHtml = trm[1];
      const ths = Array.from(rowHtml.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)).map((c) =>
        stripHtmlTags(c[1])
      );
      if (ths.length > 0 && headers.length === 0) {
        headers.push(...ths);
        continue;
      }
      const tds = Array.from(rowHtml.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)).map((c) =>
        stripHtmlTags(c[1])
      );
      if (tds.length > 0) {
        rows.push(tds);
      }
    }

    if (rows.length > 0) {
      tables.push({ headers, rows });
    }
  }
  return tables;
}

function extractAjaxReportEndpoints(html: string): string[] {
  const found = new Set<string>();
  const urlMatches = html.matchAll(
    /(?:url\s*:|ajax\s*:|fetch\s*\()\s*["']([^"']*(?:SalesInvoice|Invoice|Report|Sales)[^"']*)["']/gi
  );
  for (const m of urlMatches) {
    const candidate = (m[1] || '').trim();
    if (candidate && candidate.startsWith('/') && !candidate.startsWith('//')) {
      found.add(candidate);
    }
  }
  return Array.from(found);
}

function parseNumber(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const cleaned = String(val ?? '')
    .replace(/Rs\.?|NPR|,/gi, '')
    .trim();
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : 0;
}

function normalizeNocDate(rawDate: unknown): { adDate: string; bsDate: string; month: string } | null {
  const raw = String(rawDate ?? '').trim();
  if (!raw) return null;

  // Handle ASP.NET JSON /Date(1784419200000)/ in Nepal Time (+05:45)
  const msMatch = raw.match(/\/Date\((\d+)\)\//);
  if (msMatch) {
    const adDate = new Date(Number(msMatch[1]) + (5 * 60 + 45) * 60 * 1000).toISOString().slice(0, 10);
    const bs = mapAdDateToBs(adDate);
    return { adDate, bsDate: bs.bsDate, month: bs.shortMonth.toUpperCase() };
  }

  // Extract date prefix before time if ISO datetime or US datetime ("12/1/2026 5:45:00 AM")
  const dateOnly = raw.split('T')[0].split(' ')[0].trim();

  // YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD
  const ymd = dateOnly.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/);
  if (ymd) {
    const y = Number(ymd[1]);
    const m = String(Number(ymd[2])).padStart(2, '0');
    const d = String(Number(ymd[3])).padStart(2, '0');
    if (y >= 2070) {
      const bsDate = `${y}.${m}.${d}`;
      const adDate = mapBsDateToAd(bsDate);
      const bs = mapAdDateToBs(adDate);
      return { adDate, bsDate, month: bs.shortMonth.toUpperCase() };
    }
    const adDate = `${y}-${m}-${d}`;
    const bs = mapAdDateToBs(adDate);
    return { adDate, bsDate: bs.bsDate, month: bs.shortMonth.toUpperCase() };
  }

  // NOC Dealer Portal AD strings use US format M/D/YYYY (e.g. "12/1/2026" = Dec 1, 2026; "11/9/2026" = Nov 9, 2026)
  // BS strings (>= 2070) use DD/MM/YYYY if ever encountered.
  const slashDate = dateOnly.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (slashDate) {
    const p1 = Number(slashDate[1]);
    const p2 = Number(slashDate[2]);
    const y = Number(slashDate[3]);
    if (y >= 2070) {
      const monthNum = p2 > 12 ? p1 : p1 > 12 ? p2 : p2;
      const dayNum = p2 > 12 ? p2 : p1 > 12 ? p1 : p1;
      const bsDate = `${y}.${String(monthNum).padStart(2, '0')}.${String(dayNum).padStart(2, '0')}`;
      const adDate = mapBsDateToAd(bsDate);
      const bs = mapAdDateToBs(adDate);
      return { adDate, bsDate, month: bs.shortMonth.toUpperCase() };
    }
    const monthNum = p1 > 12 ? p2 : p1;
    const dayNum = p1 > 12 ? p1 : p2;
    if (monthNum < 1 || monthNum > 12 || dayNum < 1 || dayNum > 31) return null;
    const adDate = `${y}-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
    const bs = mapAdDateToBs(adDate);
    return { adDate, bsDate: bs.bsDate, month: bs.shortMonth.toUpperCase() };
  }

  return null;
}

function mapNocItemToProduct(itemText: string): { product: FuelType; category: 'fuel' | 'other'; detail?: string } {
  const upper = itemText.toUpperCase();
  if (upper.includes('PETROL') || /\bMS\b/.test(upper)) {
    return { product: 'Petrol', category: 'fuel' };
  }
  if (upper.includes('DIESEL') || /\bHSD\b/.test(upper)) {
    return { product: 'Diesel', category: 'fuel' };
  }
  return { product: 'Other', category: 'other', detail: itemText.trim() || undefined };
}

function computeVerifiedLineAmounts(
  taxableInput: number,
  rawVatInput: number,
  rawNetInput: number
): {
  taxableAmount: number;
  vatAmount: number;
  grossPurchase: number;
  rawVatAmount: number;
  rawNetAmount: number;
  isSplitTankerAdjusted: boolean;
} {
  let taxableAmount = Number(taxableInput.toFixed(2));
  const rawVatAmount = Number(rawVatInput.toFixed(2));
  const rawNetAmount = Number(rawNetInput.toFixed(2));

  if (taxableAmount === 0 && rawNetAmount > 0) {
    taxableAmount = Number((rawNetAmount / 1.13).toFixed(2));
  }

  let vatAmount = rawVatAmount;
  let grossPurchase = rawNetAmount;
  let isSplitTankerAdjusted = false;

  if (taxableAmount > 0) {
    // NOC SalesInvoiceReport duplicates combined tanker VAT & Net onto each row of split-compartment tankers
    // (e.g. 6KL Petrol + 6KL Diesel both show total tanker VAT ~2,66,920 & Net ~23,20,157).
    // Allocate exact 13% line VAT & Net matching PartyLedgers AR Invoice lines.
    const expectedVat = Number((taxableAmount * 0.13).toFixed(2));
    if (vatAmount <= 0 || Math.abs(vatAmount - expectedVat) > 1) {
      vatAmount = expectedVat;
      isSplitTankerAdjusted = rawVatAmount > 0 && Math.abs(rawVatAmount - expectedVat) > 1;
    }
    const expectedNet = Number((taxableAmount + vatAmount).toFixed(2));
    if (grossPurchase <= 0 || Math.abs(grossPurchase - expectedNet) > 1) {
      grossPurchase = expectedNet;
      if (rawNetAmount > 0 && Math.abs(rawNetAmount - expectedNet) > 1) {
        isSplitTankerAdjusted = true;
      }
    }
  } else if (grossPurchase > 0 && vatAmount === 0) {
    vatAmount = Number((grossPurchase - taxableAmount).toFixed(2));
  }

  return {
    taxableAmount,
    vatAmount,
    grossPurchase,
    rawVatAmount,
    rawNetAmount,
    isSplitTankerAdjusted,
  };
}

interface NocPortalInvoiceRow {
  branch: string;
  rawDate: string;
  adDate: string;
  bsDate: string;
  item: string;
  rate: number;
  quantity: number;
  taxableAmount: number;
  vatAmount: number;
  netAmount: number;
  rawVatAmount: number;
  rawNetAmount: number;
  isSplitTankerAdjusted: boolean;
}

interface NocPartyLedgerRow {
  rawDate: string;
  adDate: string;
  bsDate: string;
  description: string;
  item: string;
  taxableAmount: number;
  taxAmount: number;
  debit: number;
  credit: number;
  balance: number;
}

interface NocPartyLedgerPayload {
  customerCode: string;
  customerName: string;
  panNumber: string;
  customerType: string;
  address: string;
  currentBalance: number;
  debitEntries: number;
  creditEntries: number;
  openingBalance: number;
  closingBalance: number;
  rows: NocPartyLedgerRow[];
}

function normalizeRawObjectsToPurchases(
  rawItems: Array<Record<string, unknown>>,
  fiscalYear: string,
  defaultDepot: string
): { records: PurchaseRecord[]; invoiceRows: NocPortalInvoiceRow[] } {
  const records: PurchaseRecord[] = [];
  const invoiceRows: NocPortalInvoiceRow[] = [];
  const seenNamedBills = new Set<string>();
  const occurrenceCounters = new Map<string, number>();

  rawItems.forEach((raw) => {
    const norm: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) {
      norm[k.toLowerCase().replace(/[^a-z0-9]/g, '')] = v;
    }

    const branch = String(
      norm.branch || norm.branchname || norm.depot || norm.office || defaultDepot || 'Bagmati Provincial Office (Thankot)'
    ).trim();
    const rawDate = norm.date || norm.invoicedate || norm.salesdate || norm.billdate || norm.createddate;
    const parsedDate = normalizeNocDate(rawDate);
    if (!parsedDate) return;

    const itemText = String(norm.item || norm.itemname || norm.product || norm.productname || '').trim();
    const rate = parseNumber(norm.rate || norm.unitrate || norm.baserate);
    const quantityL = parseNumber(norm.quantity || norm.qty || norm.liters || norm.volume);
    const rawTaxable = parseNumber(norm.taxableamount || norm.taxable || norm.amountbeforevat);
    const rawVat = parseNumber(norm.vatamount || norm.vat || norm.vat13);
    const rawNet = parseNumber(norm.netamount || norm.net || norm.total || norm.grossamount || norm.totalamount);

    const {
      taxableAmount,
      vatAmount,
      grossPurchase,
      rawVatAmount,
      rawNetAmount,
      isSplitTankerAdjusted,
    } = computeVerifiedLineAmounts(rawTaxable, rawVat, rawNet);

    if (quantityL <= 0 && taxableAmount <= 0 && grossPurchase <= 0) return;

    const { product, category, detail } = mapNocItemToProduct(itemText);
    const billNo = String(norm.invoiceno || norm.chalanno || norm.billno || '').trim();

    if (billNo && billNo !== '-') {
      const billKey = `${parsedDate.adDate}|${product}|${Math.round(quantityL * 100)}|${billNo.toUpperCase()}`;
      if (seenNamedBills.has(billKey)) return;
      seenNamedBills.add(billKey);
    }

    const occKey = `${parsedDate.adDate}|${product.toLowerCase()}|${Math.round(quantityL)}`;
    const occ = (occurrenceCounters.get(occKey) || 0) + 1;
    occurrenceCounters.set(occKey, occ);

    invoiceRows.push({
      branch,
      rawDate: String(rawDate ?? '').trim(),
      adDate: parsedDate.adDate,
      bsDate: parsedDate.bsDate,
      item: itemText || product,
      rate: rate || (quantityL > 0 ? Number((taxableAmount / quantityL).toFixed(4)) : 0),
      quantity: quantityL,
      taxableAmount,
      vatAmount,
      netAmount: grossPurchase,
      rawVatAmount,
      rawNetAmount,
      isSplitTankerAdjusted,
    });

    records.push({
      id: `noc-live-${parsedDate.adDate}-${product.toLowerCase()}-${Math.round(quantityL)}-${occ}`,
      stationId: '1',
      fiscalYear,
      chalanNo: billNo,
      nocInvoiceNo: billNo,
      month: parsedDate.month,
      supplier: 'Nepal Oil Corporation',
      pan: '300047060',
      date: parsedDate.adDate,
      nepaliDate: parsedDate.bsDate,
      depot: branch,
      product,
      productDetail: detail && detail.toLowerCase() !== product.toLowerCase() ? detail : undefined,
      category,
      quantityKl: Number((quantityL / 1000).toFixed(3)),
      quantityL,
      baseRate: rate || (quantityL > 0 ? Number((taxableAmount / quantityL).toFixed(4)) : 0),
      grossPurchase,
      taxableAmount,
      vatAmount,
      tankerNo: '',
      source: 'portal_sync',
      notes: `NOC Sales Invoice (${product}) - Branch: ${branch}`,
    });
  });

  records.sort((a, b) => a.date.localeCompare(b.date));
  return { records, invoiceRows };
}

function parseTablesToRecords(
  tables: Array<{ headers: string[]; rows: string[][] }>,
  fiscalYear: string,
  defaultDepot: string
): { records: PurchaseRecord[]; invoiceRows: NocPortalInvoiceRow[] } {
  let bestRows: Array<Record<string, unknown>> = [];

  for (const table of tables) {
    const hdrs = table.headers.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
    const hasNocShape =
      hdrs.some((h) => h.includes('item') || h.includes('product')) &&
      hdrs.some((h) => h.includes('taxable') || h.includes('netamount') || h.includes('quantity'));

    if (!hasNocShape && (table.rows[0]?.length || 0) < 7) continue;

    const tableObjRows: Array<Record<string, unknown>> = [];
    for (const cells of table.rows) {
      if (cells.length < 6) continue;
      if (cells.some((c) => /^total$/i.test(c.trim()))) continue;

      if (hdrs.length >= 6 && hasNocShape) {
        const obj: Record<string, unknown> = {};
        hdrs.forEach((h, i) => {
          if (h && i < cells.length) obj[h] = cells[i];
        });
        tableObjRows.push(obj);
      } else if (cells.length >= 8) {
        const offset = /^\d+$/.test(cells[0]) ? 1 : 0;
        if (cells.length - offset >= 8) {
          tableObjRows.push({
            branch: cells[offset],
            date: cells[offset + 1],
            item: cells[offset + 2],
            rate: cells[offset + 3],
            quantity: cells[offset + 4],
            taxableamount: cells[offset + 5],
            vatamount: cells[offset + 6],
            netamount: cells[offset + 7],
          });
        }
      }
    }

    if (tableObjRows.length > bestRows.length) {
      bestRows = tableObjRows;
    }
  }

  return normalizeRawObjectsToPurchases(bestRows, fiscalYear, defaultDepot);
}

function extractReportArrayFromJson(payload: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(payload)) {
    return payload.filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'));
  }
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    for (const key of ['data', 'rows', 'records', 'items', 'result', 'Result', 'Data']) {
      if (Array.isArray(obj[key])) {
        return (obj[key] as unknown[]).filter(
          (r): r is Record<string, unknown> => Boolean(r && typeof r === 'object')
        );
      }
    }
  }
  return [];
}

async function authenticateNocSession(username: string, password: string): Promise<CookieJar> {
  const jar = new CookieJar();

  // 1. Fetch login page & antiforgery token
  const loginGet = await nocFetchWithRedirects('/', jar);
  if (isCloudflareChallenge(loginGet.response, loginGet.bodyText)) {
    throw new Error(
      'NOC Dealer Portal (eservice.nepaloil.org.np) returned a Cloudflare security challenge to the server. Export the Excel report from your browser session on NOC Portal and upload it via Import > Upload File.'
    );
  }

  const loginInputs = extractInputValues(loginGet.bodyText);
  const csrfToken = loginInputs.find((i) => i.name === '__RequestVerificationToken')?.value;

  const formBody = new URLSearchParams();
  formBody.set('UserName', username);
  formBody.set('Password', password);
  formBody.set('IsAgent', 'false');
  if (csrfToken) {
    formBody.set('__RequestVerificationToken', csrfToken);
  }

  // 2. Submit login form
  const loginPost = await nocFetchWithRedirects('/', jar, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Origin: NOC_ORIGIN,
      Referer: `${NOC_ORIGIN}/`,
    },
    body: formBody.toString(),
  });

  if (isCloudflareChallenge(loginPost.response, loginPost.bodyText)) {
    throw new Error(
      'NOC Dealer Portal blocked the automated server login behind Cloudflare. Please download the SalesInvoiceReport Excel from NOC Portal in Chrome and import it directly.'
    );
  }

  if (/id=["']login-form["']/i.test(loginPost.bodyText) && /Please login/i.test(loginPost.bodyText)) {
    const errMatch = loginPost.bodyText.match(/class=["'][^"']*text-danger[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    const errMsg = errMatch ? stripHtmlTags(errMatch[1]) : '';
    throw new Error(errMsg || 'NOC Dealer Portal rejected the Customer Code or Password.');
  }

  return jar;
}

async function fetchSalesInvoicesFromSession(
  jar: CookieJar,
  params: {
    fiscalYear: string;
    startAd: string;
    endAd: string;
    depot?: string;
  }
): Promise<{ records: PurchaseRecord[]; invoiceRows: NocPortalInvoiceRow[] }> {
  const defaultDepot = params.depot || 'Bagmati Provincial Office (Thankot)';
  const reportGet = await nocFetchWithRedirects('/Home/SalesInvoiceReport', jar, {
    headers: { Referer: `${NOC_ORIGIN}/` },
  });

  if (/id=["']login-form["']/i.test(reportGet.bodyText) && /Please login/i.test(reportGet.bodyText)) {
    throw new Error('NOC Portal session did not persist to /Home/SalesInvoiceReport (login rejected or expired).');
  }

  let parsed = parseTablesToRecords(extractHtmlTables(reportGet.bodyText), params.fiscalYear, defaultDepot);

  const reportForms = extractForms(reportGet.bodyText);
  for (const form of reportForms) {
    const hasDateInput = form.inputs.some((inp) => /date|from|to|start|end/i.test(inp.name));
    if (!hasDateInput && !/SalesInvoiceReport/i.test(form.action || '')) continue;

    const queryParams = new URLSearchParams();
    for (const inp of form.inputs) {
      const lowerName = inp.name.toLowerCase();
      if (lowerName.includes('from') || lowerName.includes('start')) {
        queryParams.set(inp.name, params.startAd);
      } else if (lowerName.includes('to') || lowerName.includes('end')) {
        queryParams.set(inp.name, params.endAd);
      } else if (inp.value) {
        queryParams.set(inp.name, inp.value);
      }
    }

    const actionPath = form.action || '/Home/SalesInvoiceReport';
    const targetUrl =
      form.method === 'post'
        ? actionPath
        : `${actionPath}${actionPath.includes('?') ? '&' : '?'}${queryParams.toString()}`;

    const filteredRes = await nocFetchWithRedirects(
      targetUrl,
      jar,
      form.method === 'post'
        ? {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              Origin: NOC_ORIGIN,
              Referer: `${NOC_ORIGIN}/Home/SalesInvoiceReport`,
            },
            body: queryParams.toString(),
          }
        : {
            method: 'GET',
            headers: { Referer: `${NOC_ORIGIN}/Home/SalesInvoiceReport` },
          }
    );

    const formParsed = parseTablesToRecords(
      extractHtmlTables(filteredRes.bodyText),
      params.fiscalYear,
      defaultDepot
    );
    if (formParsed.records.length >= parsed.records.length) {
      parsed = formParsed;
    }
  }

  const ajaxEndpoints = extractAjaxReportEndpoints(reportGet.bodyText);
  for (const endpoint of ajaxEndpoints) {
    try {
      const qs = new URLSearchParams({
        fromDate: params.startAd,
        toDate: params.endAd,
        startDate: params.startAd,
        endDate: params.endAd,
        FromDate: params.startAd,
        ToDate: params.endAd,
      });
      const ajaxRes = await nocFetchWithRedirects(
        `${endpoint}${endpoint.includes('?') ? '&' : '?'}${qs.toString()}`,
        jar,
        {
          headers: {
            Accept: 'application/json, text/javascript, */*; q=0.01',
            'X-Requested-With': 'XMLHttpRequest',
            Referer: `${NOC_ORIGIN}/Home/SalesInvoiceReport`,
          },
        }
      );

      if (ajaxRes.bodyText.trim().startsWith('{') || ajaxRes.bodyText.trim().startsWith('[')) {
        const json = JSON.parse(ajaxRes.bodyText);
        const rows = extractReportArrayFromJson(json);
        const ajaxParsed = normalizeRawObjectsToPurchases(rows, params.fiscalYear, defaultDepot);
        if (ajaxParsed.records.length > parsed.records.length) {
          parsed = ajaxParsed;
        }
      } else {
        const htmlParsed = parseTablesToRecords(
          extractHtmlTables(ajaxRes.bodyText),
          params.fiscalYear,
          defaultDepot
        );
        if (htmlParsed.records.length > parsed.records.length) {
          parsed = htmlParsed;
        }
      }
    } catch {
      // Ignore auxiliary endpoint errors
    }
  }

  return {
    records: parsed.records.filter((r) => r.date >= params.startAd && r.date <= params.endAd),
    invoiceRows: parsed.invoiceRows.filter((r) => r.adDate >= params.startAd && r.adDate <= params.endAd),
  };
}

async function fetchPartyLedgerFromSession(
  jar: CookieJar,
  startAd: string,
  endAd: string
): Promise<NocPartyLedgerPayload> {
  const plGet = await nocFetchWithRedirects('/ReportsConnection/PartyLedgers', jar, {
    headers: { Referer: `${NOC_ORIGIN}/` },
  });

  if (/id=["']login-form["']/i.test(plGet.bodyText) && /Please login/i.test(plGet.bodyText)) {
    throw new Error('NOC Portal session did not persist to /ReportsConnection/PartyLedgers.');
  }

  const inputs = extractInputValues(plGet.bodyText);
  const csrfToken = inputs.find((i) => i.name === '__RequestVerificationToken')?.value || '';

  const formBody = new URLSearchParams();
  formBody.set('fromdate', startAd);
  formBody.set('todate', endAd);
  if (csrfToken) {
    formBody.set('__RequestVerificationToken', csrfToken);
  }

  const plPost = await nocFetchWithRedirects('/ReportsConnection/PartyLedgers', jar, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Origin: NOC_ORIGIN,
      Referer: `${NOC_ORIGIN}/ReportsConnection/PartyLedgers`,
    },
    body: formBody.toString(),
  });

  const tables = extractHtmlTables(plPost.bodyText);
  const kvMap = new Map<string, string>();
  for (const t of tables) {
    if (t.headers.length <= 2 && t.rows.length <= 4) {
      for (const row of t.rows) {
        if (row.length >= 2) {
          const k = row[0].toLowerCase().replace(/[^a-z0-9]/g, '');
          kvMap.set(k, row[1].trim());
        }
      }
    }
  }

  // Locate ledger entries table by headers
  const ledgerTable =
    tables.find((t) => {
      const hdrs = t.headers.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
      return hdrs.includes('description') && hdrs.includes('debit') && hdrs.includes('credit');
    }) || tables[2];

  const rows: NocPartyLedgerRow[] = [];
  if (ledgerTable) {
    const hdrs = ledgerTable.headers.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
    const idxDate = Math.max(0, hdrs.indexOf('date'));
    const idxDesc = hdrs.indexOf('description') >= 0 ? hdrs.indexOf('description') : 1;
    const idxItem = hdrs.indexOf('item') >= 0 ? hdrs.indexOf('item') : 2;
    const idxTaxable = hdrs.indexOf('taxableamount') >= 0 ? hdrs.indexOf('taxableamount') : 3;
    const idxTax = hdrs.indexOf('taxamount') >= 0 ? hdrs.indexOf('taxamount') : 4;
    const idxDebit = hdrs.indexOf('debit') >= 0 ? hdrs.indexOf('debit') : 5;
    const idxCredit = hdrs.indexOf('credit') >= 0 ? hdrs.indexOf('credit') : 6;
    const idxBalance = hdrs.indexOf('balance') >= 0 ? hdrs.indexOf('balance') : 7;

    for (const cells of ledgerTable.rows) {
      if (cells.length < 7) continue;
      const rawDate = (cells[idxDate] || '').trim();
      const parsedDate = normalizeNocDate(rawDate);
      if (!parsedDate) continue;

      rows.push({
        rawDate,
        adDate: parsedDate.adDate,
        bsDate: parsedDate.bsDate,
        description: (cells[idxDesc] || '').trim(),
        item: (cells[idxItem] || '').trim(),
        taxableAmount: parseNumber(cells[idxTaxable]),
        taxAmount: parseNumber(cells[idxTax]),
        debit: parseNumber(cells[idxDebit]),
        credit: parseNumber(cells[idxCredit]),
        balance: parseNumber(cells[idxBalance]),
      });
    }
  }

  return {
    customerCode: kvMap.get('customercode') || '',
    customerName: kvMap.get('customername') || '',
    panNumber: (kvMap.get('pannumber') || '').replace(/\.+$/, ''),
    customerType: kvMap.get('customertype') || '',
    address: kvMap.get('address') || '',
    currentBalance: parseNumber(kvMap.get('balance')),
    debitEntries: parseNumber(kvMap.get('debitentries')),
    creditEntries: parseNumber(kvMap.get('creditentries')),
    openingBalance: parseNumber(kvMap.get('opening')),
    closingBalance: parseNumber(kvMap.get('closingbalance')),
    rows,
  };
}

async function fetchLiveNocPurchases(params: {
  username: string;
  password: string;
  fiscalYear: string;
  startAd: string;
  endAd: string;
  depot?: string;
}): Promise<PurchaseRecord[]> {
  const jar = await authenticateNocSession(params.username, params.password);
  const { records } = await fetchSalesInvoicesFromSession(jar, params);
  return records;
}

function resolveNocRequestDates(body: Record<string, unknown>): {
  fiscalYear: string;
  startAd: string;
  endAd: string;
  effectiveStartAd: string;
  scope: 'full_fy' | 'recent';
  depot?: string;
} {
  const fiscalYear =
    typeof body.fiscalYear === 'string' && body.fiscalYear.trim()
      ? body.fiscalYear.trim()
      : 'FY 2083-084 (Current)';
  const scope = body.scope === 'recent' ? 'recent' : 'full_fy';
  const depot = typeof body.depot === 'string' ? body.depot.trim() : undefined;

  const todayAd = getNepalTodayIso();
  const fyStartBsYear = parseFiscalYearStartBsYear(fiscalYear) || 2083;
  const defaultFyStartAd = fyStartBsYear === 2083 ? '2026-07-17' : mapBsDateToAd(`${fyStartBsYear}.04.01`);
  const defaultFyEndAd =
    fyStartBsYear === 2083
      ? todayAd < '2027-07-16'
        ? todayAd
        : '2027-07-16'
      : mapBsDateToAd(`${fyStartBsYear + 1}.03.32`);

  const requestedStartAd =
    typeof body.startAd === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.startAd)
      ? body.startAd
      : defaultFyStartAd;
  const requestedEndAd =
    typeof body.endAd === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.endAd)
      ? body.endAd
      : defaultFyEndAd;

  const startMs = Date.parse(`${requestedStartAd}T12:00:00Z`);
  const endMs = Date.parse(`${requestedEndAd}T12:00:00Z`);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || requestedStartAd > requestedEndAd) {
    throw new Error('Invalid date range supplied for NOC portal sync.');
  }

  const effectiveStartAd =
    scope === 'recent'
      ? new Date(endMs - 45 * 86400000).toISOString().slice(0, 10)
      : requestedStartAd;

  return { fiscalYear, startAd: requestedStartAd, endAd: requestedEndAd, effectiveStartAd, scope, depot };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.post('/api/noc-sync', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!username || username.length > 100 || !password || password.length > 200) {
      res.status(400).json({ ok: false, error: 'Valid NOC Customer Code and Password are required.' });
      return;
    }

    let range;
    try {
      range = resolveNocRequestDates(body);
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Invalid date range.' });
      return;
    }

    try {
      const records = await fetchLiveNocPurchases({
        username,
        password,
        fiscalYear: range.fiscalYear,
        startAd: range.effectiveStartAd,
        endAd: range.endAd,
        depot: range.depot,
      });

      if (records.length === 0) {
        res.status(404).json({
          ok: false,
          error: `Connected to NOC Portal, but 0 purchase rows were returned between ${range.effectiveStartAd} and ${range.endAd}.`,
        });
        return;
      }

      const latest = records[records.length - 1];
      res.json({
        ok: true,
        source: 'live_portal',
        count: records.length,
        startAd: range.effectiveStartAd,
        endAd: range.endAd,
        latestDateAd: latest.date,
        latestDateBs: latest.nepaliDate,
        records,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to sync from NOC Dealer Portal.';
      res.status(502).json({
        ok: false,
        source: 'live_portal_error',
        error: message,
      });
    }
  });

  app.post('/api/noc-portal-data', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!username || username.length > 100 || !password || password.length > 200) {
      res.status(400).json({ ok: false, error: 'Valid NOC Customer Code and Password are required.' });
      return;
    }

    let range;
    try {
      range = resolveNocRequestDates(body);
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Invalid date range.' });
      return;
    }

    try {
      const jar = await authenticateNocSession(username, password);
      const [{ invoiceRows }, partyLedger] = await Promise.all([
        fetchSalesInvoicesFromSession(jar, {
          fiscalYear: range.fiscalYear,
          startAd: range.effectiveStartAd,
          endAd: range.endAd,
          depot: range.depot,
        }),
        fetchPartyLedgerFromSession(jar, range.effectiveStartAd, range.endAd),
      ]);

      res.json({
        ok: true,
        source: 'live_portal',
        startAd: range.effectiveStartAd,
        endAd: range.endAd,
        salesInvoices: invoiceRows,
        partyLedger,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to fetch data from NOC Dealer Portal.';
      res.status(502).json({
        ok: false,
        error: message,
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(import.meta.dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Auto-VAT Nepal server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});
