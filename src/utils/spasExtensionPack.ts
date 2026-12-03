/**
 * Builds an installable Chrome MV3 Extension (.zip) that automatically intercepts
 * SPAS SalesVatRegister / DetailSalesVatRegister (.xls / .xlsx / .csv) downloads
 * and streams them directly into AutoVAT Nepal's matching Petrol Pump Sales Register.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/**
 * Pure TypeScript ZIP builder (STORE / uncompressed) — zero external dependencies
 */
export function buildZipArchive(entries: ZipEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes = entry.data;
    const crc = crc32(dataBytes);

    // Local file header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed to extract
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression method: 0 (STORE)
    lv.setUint16(10, 0, true); // Last mod file time
    lv.setUint16(12, 0x5421, true); // Last mod file date
    lv.setUint32(14, crc, true); // CRC-32
    lv.setUint32(18, dataBytes.length, true); // Compressed size
    lv.setUint32(22, dataBytes.length, true); // Uncompressed size
    lv.setUint16(26, nameBytes.length, true); // Filename length
    lv.setUint16(28, 0, true); // Extra field length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    // Central directory header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true); // Version made by
    cv.setUint16(6, 20, true); // Version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // Compression method: 0 (STORE)
    cv.setUint16(12, 0, true); // Mod time
    cv.setUint16(14, 0x5421, true); // Mod date
    cv.setUint32(16, crc, true); // CRC-32
    cv.setUint32(20, dataBytes.length, true); // Compressed size
    cv.setUint32(24, dataBytes.length, true); // Uncompressed size
    cv.setUint16(28, nameBytes.length, true); // Filename length
    cv.setUint16(30, 0, true); // Extra length
    cv.setUint16(32, 0, true); // Comment length
    cv.setUint16(34, 0, true); // Disk number start
    cv.setUint16(36, 0, true); // Internal attrs
    cv.setUint32(38, 0, true); // External attrs
    cv.setUint32(42, offset, true); // Relative offset of local header
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const endRecord = new Uint8Array(22);
  const ev = new DataView(endRecord.buffer);
  ev.setUint32(0, 0x06054b50, true); // End of central directory signature
  ev.setUint16(4, 0, true); // Disk number
  ev.setUint16(6, 0, true); // Central dir start disk
  ev.setUint16(8, entries.length, true); // Entries on this disk
  ev.setUint16(10, entries.length, true); // Total entries
  ev.setUint32(12, centralSize, true); // Central dir size
  ev.setUint32(16, offset, true); // Central dir offset
  ev.setUint16(20, 0, true); // Comment length

  const totalSize = offset + centralSize + endRecord.length;
  const output = new Uint8Array(totalSize);
  let ptr = 0;
  for (const part of localParts) {
    output.set(part, ptr);
    ptr += part.length;
  }
  for (const part of centralParts) {
    output.set(part, ptr);
    ptr += part.length;
  }
  output.set(endRecord, ptr);
  return output;
}

export function getSpasExtensionFiles(): Record<string, string> {
  const manifestJson = JSON.stringify(
    {
      manifest_version: 3,
      name: 'AutoVAT Nepal - SPAS Download Catcher',
      version: '2.2.9',
      description:
        'Automatically logs into SPAS ERP, navigates to Sales VAT Register, fills filters from the 1st of the running Nepali month, downloads Itemwise Register, and loads it into AutoVAT Nepal.',
      permissions: ['downloads', 'storage', 'tabs', 'activeTab', 'scripting'],
      host_permissions: [
        '*://spas.taradigitalsolution.com.np/*',
        'https://*.run.app/*',
        'https://*.ai.studio/*',
        'https://aistudio.google.com/*',
        'https://*.googleusercontent.com/*',
        'https://*.usercontent.goog/*',
        'http://localhost:*/*',
      ],
      background: {
        service_worker: 'background.js',
      },
      content_scripts: [
        {
          matches: ['*://spas.taradigitalsolution.com.np/*'],
          js: ['spas-page-hook.js'],
          run_at: 'document_start',
          world: 'MAIN',
          all_frames: true,
        },
        {
          matches: ['*://spas.taradigitalsolution.com.np/*'],
          js: ['spas-relay.js'],
          run_at: 'document_start',
          world: 'ISOLATED',
          all_frames: true,
        },
        {
          matches: [
            'https://*.run.app/*',
            'https://*.ai.studio/*',
            'https://aistudio.google.com/*',
            'https://*.googleusercontent.com/*',
            'https://*.usercontent.goog/*',
            'http://localhost:*/*',
          ],
          js: ['app-bridge.js'],
          run_at: 'document_idle',
          world: 'ISOLATED',
          all_frames: true,
        },
      ],
      action: {
        default_popup: 'popup.html',
        default_title: 'AutoVAT SPAS Download Catcher',
      },
    },
    null,
    2
  );

  const spasPageHookJs = `// Runs in MAIN world on SPAS pages to auto-fill filters, download Itemwise Register, & capture Excel
(function () {
  if (window.__autovatSpasHookInstalled) return;
  window.__autovatSpasHookInstalled = true;

  const origFetch = window.fetch.bind(window);
  const blobRegistry = new Map();
  const sentSignatures = new Map();
  const capturedReturnRefMap = {};
  let badgeEl = null;
  let statusTextEl = null;
  let dotEl = null;
  let autoFillBtnEl = null;
  let syncItemwiseBtnEl = null;
  let lastAutoFilledRoute = '';
  let autoFillInProgress = false;
  let pendingSyncJob = null;
  let lastHandledJobKey = '';
  let stationCreds = null;
  let syncJobRunning = false;
  let loginInProgress = false;
  let postLoginNavRunning = false;

  function recordReturnRefPair(billNo, refNo) {
    const b = String(billNo || '').trim().toUpperCase();
    const r = String(refNo || '').trim().toUpperCase();
    if (/^(SRI|SR|CN|CRN|RET)[-A-Z0-9/]+$/i.test(b) && /^(SI|INV)[-A-Z0-9/]+$/i.test(r)) {
      capturedReturnRefMap[b] = r;
    }
  }

  function extractRefsFromJsonNode(node, depth) {
    if (!node || typeof node !== 'object' || (depth || 0) > 5) return;
    if (Array.isArray(node)) {
      for (let i = 0; i < Math.min(node.length, 5000); i++) {
        extractRefsFromJsonNode(node[i], (depth || 0) + 1);
      }
      return;
    }
    const billCandidate =
      node.invoiceNo ||
      node.InvoiceNo ||
      node.billNo ||
      node.BillNo ||
      node.voucherNo ||
      node.VoucherNo ||
      '';
    const refCandidate =
      node.refNo ||
      node.RefNo ||
      node.referenceNo ||
      node.ReferenceNo ||
      node.refInvoiceNo ||
      node.RefInvoiceNo ||
      node.originalInvoiceNo ||
      node.OriginalInvoiceNo ||
      node.refBillNo ||
      '';
    if (billCandidate && refCandidate) {
      recordReturnRefPair(billCandidate, refCandidate);
    }
    const keys = Object.keys(node);
    for (const k of keys) {
      if (node[k] && typeof node[k] === 'object') {
        extractRefsFromJsonNode(node[k], (depth || 0) + 1);
      }
    }
  }

  function scanDomTableReturnRefs() {
    try {
      const rows = document.querySelectorAll('table tbody tr, mat-table mat-row, .mat-table .mat-row');
      rows.forEach((row) => {
        const cells = Array.from(row.querySelectorAll('td, mat-cell, .mat-cell')).map((c) =>
          (c.innerText || c.textContent || '').trim()
        );
        const returnBill = cells.find((t) => /^(SRI|SR|CN|CRN)\d{2,4}[-/]\d+$/i.test(t));
        const refBill = cells.find((t) => /^(SI|INV)\d{2,4}[-/]\d+$/i.test(t));
        if (returnBill && refBill) {
          recordReturnRefPair(returnBill, refBill);
        }
      });
    } catch {}
    return { ...capturedReturnRefMap };
  }

  try {
    const origXhrOpen = XMLHttpRequest.prototype.open;
    const origXhrSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (_method, url) {
      this.__autovatUrl = String(url || '');
      return origXhrOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function () {
      this.addEventListener('load', function () {
        try {
          if (
            this.responseType &&
            this.responseType !== '' &&
            this.responseType !== 'text' &&
            this.responseType !== 'json'
          ) {
            return;
          }
          const trimmed = typeof this.responseText === 'string' ? this.responseText.trim() : '';
          const payload =
            this.responseType === 'json'
              ? this.response
              : trimmed.startsWith('{') || trimmed.startsWith('[')
                ? JSON.parse(trimmed)
                : null;
          if (payload) extractRefsFromJsonNode(payload, 0);
        } catch {}
      });
      return origXhrSend.apply(this, arguments);
    };
  } catch {}

  function computeDefaultFyConfig() {
    const nst = new Date(Date.now() + 345 * 60000);
    const todayIso = nst.toISOString().slice(0, 10);
    const months = [
      { s: '2026-07-17', e: '2026-08-16', bs: '2083.04.01' },
      { s: '2026-08-17', e: '2026-09-16', bs: '2083.05.01' },
      { s: '2026-09-17', e: '2026-10-17', bs: '2083.06.01' },
      { s: '2026-10-18', e: '2026-11-16', bs: '2083.07.01' },
      { s: '2026-11-17', e: '2026-12-16', bs: '2083.08.01' },
      { s: '2026-12-17', e: '2027-01-15', bs: '2083.09.01' },
      { s: '2027-01-16', e: '2027-02-13', bs: '2083.10.01' },
      { s: '2027-02-14', e: '2027-03-15', bs: '2083.11.01' },
      { s: '2027-03-16', e: '2027-04-14', bs: '2083.12.01' },
      { s: '2027-04-15', e: '2027-05-15', bs: '2084.01.01' },
      { s: '2027-05-16', e: '2027-06-16', bs: '2084.02.01' },
      { s: '2027-06-17', e: '2027-07-16', bs: '2084.03.01' }
    ];
    const matched = months.find(function (mm) { return todayIso >= mm.s && todayIso <= mm.e; });
    const startAd = matched ? matched.s : '2026-11-17';
    return {
      fiscalYear: 'FY 2083-084 (Current)',
      startBsYear: 2083,
      startAd: startAd,
      endAd: todayIso,
      adEndFull: todayIso,
    };
  }

  let activeFyConfig = computeDefaultFyConfig();

  function isSalesRegisterPage() {
    if (!/salesvatregister|detailsalesvatregister/i.test(location.href)) return false;
    if (/\\/(login|signin|sign-in|auth)(\\/|\\?|$)/i.test(location.pathname + location.hash)) return false;
    if (findVisiblePasswordInput()) return false;
    return true;
  }

  function ensureBadge() {
    if (!document.body) return;
    if (!badgeEl) {
      badgeEl = document.createElement('div');
      badgeEl.id = 'autovat-spas-catcher-badge';
      badgeEl.style.cssText =
        'position:fixed;bottom:14px;left:14px;z-index:2147483647;background:#0b1523;color:#f8fafc;border:1px solid #334155;border-radius:999px;padding:5px 8px 5px 12px;font-family:system-ui,-apple-system,sans-serif;font-size:11px;font-weight:700;display:flex;align-items:center;gap:6px;box-shadow:0 8px 24px rgba(0,0,0,0.28);pointer-events:auto;';

      dotEl = document.createElement('span');
      dotEl.style.cssText = 'width:8px;height:8px;border-radius:999px;background:#10b981;display:inline-block;flex-shrink:0;';

      statusTextEl = document.createElement('span');
      statusTextEl.textContent = 'AutoVAT Catcher: ON';

      autoFillBtnEl = document.createElement('button');
      autoFillBtnEl.type = 'button';
      autoFillBtnEl.textContent = 'Auto-Fill FY Filter';
      autoFillBtnEl.style.cssText =
        'background:#10b981;color:#022c22;border:0;border-radius:999px;padding:3px 10px;font-size:10px;font-weight:800;cursor:pointer;line-height:1.4;white-space:nowrap;';
      autoFillBtnEl.addEventListener('click', function () {
        runSpasAutoFill(true, false);
      });

      syncItemwiseBtnEl = document.createElement('button');
      syncItemwiseBtnEl.type = 'button';
      syncItemwiseBtnEl.textContent = 'Sync Itemwise';
      syncItemwiseBtnEl.style.cssText =
        'background:#0ea5e9;color:#ffffff;border:0;border-radius:999px;padding:3px 10px;font-size:10px;font-weight:800;cursor:pointer;line-height:1.4;white-space:nowrap;';
      syncItemwiseBtnEl.addEventListener('click', function () {
        runSpasAutoFill(true, true);
      });

      badgeEl.appendChild(dotEl);
      badgeEl.appendChild(statusTextEl);
      badgeEl.appendChild(autoFillBtnEl);
      badgeEl.appendChild(syncItemwiseBtnEl);
      document.body.appendChild(badgeEl);
    }

    const onRegister = isSalesRegisterPage();
    if (autoFillBtnEl) {
      autoFillBtnEl.style.display = onRegister ? 'inline-block' : 'none';
      autoFillBtnEl.textContent = (activeFyConfig && activeFyConfig.monthName)
        ? 'Auto-Fill ' + activeFyConfig.monthName
        : 'Auto-Fill Running Month';
    }
    if (syncItemwiseBtnEl) {
      syncItemwiseBtnEl.style.display = onRegister ? 'inline-block' : 'none';
    }
  }

  function flashBadge(text, isSuccess) {
    ensureBadge();
    if (!badgeEl || !statusTextEl || !dotEl) return;
    badgeEl.style.background = isSuccess ? '#065f46' : '#0b1523';
    badgeEl.style.borderColor = isSuccess ? '#34d399' : '#334155';
    dotEl.style.background = isSuccess ? '#6ee7b7' : '#10b981';
    statusTextEl.textContent = text;
    setTimeout(() => {
      if (!badgeEl || !statusTextEl || !dotEl) return;
      badgeEl.style.background = '#0b1523';
      badgeEl.style.borderColor = '#334155';
      dotEl.style.background = '#10b981';
      statusTextEl.textContent = 'AutoVAT Catcher: ON';
    }, 4500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ensureBadge);
  } else {
    ensureBadge();
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function formatIsoToSpasDate(isoDate, referenceInput) {
    const parts = String(isoDate || '').split('-');
    if (parts.length !== 3) return '';
    const y = parts[0];
    const mNum = parseInt(parts[1], 10);
    const dNum = parseInt(parts[2], 10);
    const existing = referenceInput && referenceInput.value ? referenceInput.value.trim() : '';
    const usesZeroPad = /^\\d{2}\\/0\\d\\/\\d{4}$/.test(existing) || /^0\\d\\/\\d{2}\\/\\d{4}$/.test(existing);
    const dStr = usesZeroPad ? String(dNum).padStart(2, '0') : String(dNum);
    const mStr = usesZeroPad ? String(mNum).padStart(2, '0') : String(mNum);
    return dStr + '/' + mStr + '/' + y;
  }

  function findFormFieldByLabel(labelRegex) {
    const containers = document.querySelectorAll('mat-form-field, .mat-form-field, .mat-mdc-form-field, .form-group');
    for (const box of containers) {
      const lbl = box.querySelector('mat-label, label, .mat-form-field-label, .mdc-floating-label');
      const txt = ((lbl && lbl.textContent) || box.textContent || '').replace(/\\s+/g, ' ').trim();
      if (labelRegex.test(txt)) {
        return box;
      }
    }
    return null;
  }

  function findDateInput(labelRegex) {
    const box = findFormFieldByLabel(labelRegex);
    if (box) {
      const inp = box.querySelector('input');
      if (inp) return inp;
    }
    const allInputs = document.querySelectorAll('input');
    for (const inp of allInputs) {
      const hint = (
        (inp.getAttribute('placeholder') || '') + ' ' +
        (inp.getAttribute('aria-label') || '') + ' ' +
        (inp.getAttribute('name') || '')
      ).trim();
      if (labelRegex.test(hint)) return inp;
    }
    return null;
  }

  function setAngularInputValue(input, nextVal, forceSet) {
    if (!input || !nextVal) return false;
    const current = (input.value || '').trim();
    if (!forceSet && current === nextVal) return false;
    const wasReadonly = input.hasAttribute('readonly');
    if (wasReadonly) input.removeAttribute('readonly');
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    if (setter) {
      setter.call(input, nextVal);
    } else {
      input.value = nextVal;
    }
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: nextVal, inputType: 'insertText' }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new Event('dateInput', { bubbles: true }));
    input.dispatchEvent(new Event('dateChange', { bubbles: true }));
    input.blur();
    if (wasReadonly) input.setAttribute('readonly', '');
    return true;
  }

  function isMatOptionSelected(opt) {
    if (!opt) return false;
    if (opt.getAttribute('aria-selected') === 'true') return true;
    if (opt.classList.contains('mat-selected') || opt.classList.contains('mdc-list-item--selected')) return true;
    return !!opt.querySelector(
      'input[type="checkbox"]:checked, .mat-checkbox-checked, .mdc-checkbox--selected, mat-pseudo-checkbox.mat-pseudo-checkbox-checked'
    );
  }

  function closeCdkOverlay() {
    const backdrop = document.querySelector('.cdk-overlay-backdrop');
    if (backdrop) {
      backdrop.click();
    }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true })
      );
    }
  }

  function getDocTypeSelectedText(docField) {
    if (!docField) return '';
    const valueEl =
      docField.querySelector('.mat-mdc-select-value-text, .mat-select-value-text, .mat-mdc-select-min-line, .mat-select-min-line') ||
      docField.querySelector('mat-select, [role="combobox"], .mat-mdc-select-trigger, .mat-select-trigger') ||
      docField;
    return (valueEl.innerText || valueEl.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase();
  }

  function hasInvoiceAndReturnSelected(docField) {
    const txt = getDocTypeSelectedText(docField);
    return /\\binvoice\\b/i.test(txt) && /\\breturn\\b/i.test(txt);
  }

  async function waitForDocTypeOptions(maxWaitMs) {
    const start = Date.now();
    while (Date.now() - start < (maxWaitMs || 2000)) {
      const opts = Array.from(
        document.querySelectorAll('.cdk-overlay-pane mat-option, .cdk-overlay-pane [role="option"]')
      ).filter((opt) => {
        const r = opt.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      if (opts.length > 0) return opts;
      await sleep(100);
    }
    return [];
  }

  async function ensureInvoiceAndReturnSelected() {
    const docField = findFormFieldByLabel(/document\\s*type/i);
    if (!docField) return { ok: false, changed: false };

    if (hasInvoiceAndReturnSelected(docField)) {
      return { ok: true, changed: false };
    }

    let anyChanged = false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      // Close any leftover datepicker or overlay before opening Document Type dropdown
      closeCdkOverlay();
      await sleep(140);

      const triggerCandidates = [
        docField.querySelector('.mat-mdc-select-trigger, .mat-select-trigger'),
        docField.querySelector('mat-select, [role="combobox"]'),
        docField.querySelector('.mat-form-field-infix, .mat-mdc-form-field-infix'),
        docField,
      ].filter(Boolean);

      let options = [];
      for (const trig of triggerCandidates) {
        try {
          trig.scrollIntoView({ block: 'nearest' });
        } catch {}
        trig.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        trig.click();
        options = await waitForDocTypeOptions(1400);
        if (options.length > 0) break;
        trig.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        options = await waitForDocTypeOptions(900);
        if (options.length > 0) break;
      }

      if (options.length > 0) {
        for (const opt of options) {
          const label = (opt.innerText || opt.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase();
          if (label === 'invoice' || label === 'return' || /^invoice\\b/.test(label) || /^return\\b/.test(label)) {
            if (!isMatOptionSelected(opt)) {
              opt.click();
              anyChanged = true;
              await sleep(120);
              if (!isMatOptionSelected(opt)) {
                const innerTarget = opt.querySelector('mat-pseudo-checkbox, .mdc-list-item__primary-text, span') || opt;
                innerTarget.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                await sleep(100);
              }
            }
          }
        }
      }

      await sleep(160);
      closeCdkOverlay();
      await sleep(220);

      if (hasInvoiceAndReturnSelected(docField)) {
        return { ok: true, changed: anyChanged || true };
      }

      await sleep(250);
    }

    return { ok: hasInvoiceAndReturnSelected(docField), changed: anyChanged };
  }

  function findApplyFilterButton() {
    const candidates = Array.from(document.querySelectorAll('button, a, [role="button"], span, div'));
    const matched = candidates.filter((el) => {
      const txt = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase();
      return txt === 'apply filter' || (txt.includes('apply filter') && txt.length < 30);
    });
    matched.sort((a, b) => a.children.length - b.children.length || (a.innerText || '').length - (b.innerText || '').length);
    const best = matched[0] || null;
    return best ? (best.closest('button, a, [role="button"]') || best) : null;
  }

  function findItemwiseMenuItemInOverlay() {
    const items = Array.from(
      document.querySelectorAll(
        '.cdk-overlay-pane [role="menuitem"], .cdk-overlay-pane button, .cdk-overlay-pane a, .cdk-overlay-pane .mat-menu-item, .cdk-overlay-pane .mat-mdc-menu-item, .cdk-overlay-pane li, .cdk-overlay-pane div, .cdk-overlay-pane span'
      )
    );
    const matched = items.filter((el) => {
      const txt = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase();
      return /itemwise\\s*register/i.test(txt) && txt.length < 40;
    });
    matched.sort((a, b) => {
      const aMenu = a.matches('[role="menuitem"], button, a, .mat-menu-item, .mat-mdc-menu-item') ? 0 : 1;
      const bMenu = b.matches('[role="menuitem"], button, a, .mat-menu-item, .mat-mdc-menu-item') ? 0 : 1;
      if (aMenu !== bMenu) return aMenu - bMenu;
      return a.children.length - b.children.length;
    });
    return matched[0] || null;
  }

  function findSpasActionMenuTrigger() {
    // 1. Direct MatMenu trigger in content header (below top purple bar, right half of screen)
    const allTriggers = Array.from(
      document.querySelectorAll(
        'button[aria-haspopup="menu"], button.mat-menu-trigger, button.mat-mdc-menu-trigger, [matmenu-trigger-for], [class*="menu-trigger"]'
      )
    ).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 10 && r.height > 10 && r.top >= 50 && r.top <= 260 && r.left >= window.innerWidth * 0.5;
    });
    if (allTriggers.length > 0) {
      allTriggers.sort((a, b) => b.getBoundingClientRect().left - a.getBoundingClientRect().left);
      return allTriggers[0];
    }

    // 2. Look for the "<" back button in the top-right content header and grab its adjacent menu button
    const headerBtns = Array.from(document.querySelectorAll('button, [role="button"]')).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 15 && r.height > 15 && r.top >= 50 && r.top <= 240 && r.left >= window.innerWidth * 0.65;
    });
    if (headerBtns.length >= 2) {
      headerBtns.sort((a, b) => b.getBoundingClientRect().left - a.getBoundingClientRect().left);
      // Rightmost button next to "<" is the list/export menu button
      return headerBtns[0];
    }

    // 3. Fallback: icon containing list/menu/toc/format_list_bulleted in top-right content area
    const icons = Array.from(document.querySelectorAll('mat-icon, i, svg')).filter((ic) => {
      const r = ic.getBoundingClientRect();
      if (r.top < 50 || r.top > 240 || r.left < window.innerWidth * 0.65) return false;
      const t = (ic.textContent || ic.className || '').toLowerCase();
      return /list|menu|toc|more|export|download/.test(t);
    });
    for (const ic of icons) {
      const btn = ic.closest('button, a, [role="button"]');
      if (btn) return btn;
    }

    return headerBtns[0] || null;
  }

  async function waitForRegisterTableReady(timeoutMs) {
    const startWait = Date.now();
    await sleep(1100);
    while (Date.now() - startWait < timeoutMs) {
      const spinner = document.querySelector(
        'mat-spinner, mat-progress-bar, .mat-progress-spinner, .loading-spinner, ngx-spinner .la-ball-spin-clockwise, .ngx-spinner-overlay'
      );
      const rows = document.querySelectorAll('table tbody tr, mat-table mat-row, .mat-table .mat-row');
      if (!spinner && rows.length > 0) {
        await sleep(350);
        return true;
      }
      if (!spinner && Date.now() - startWait > 3500) {
        return true;
      }
      await sleep(300);
    }
    return false;
  }

  function findReportFormatDialog() {
    const containers = Array.from(
      document.querySelectorAll(
        'mat-dialog-container, .mat-mdc-dialog-container, [role="dialog"], .cdk-overlay-pane'
      )
    );
    for (const box of containers) {
      const rect = box.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 80) continue;
      const txt = (box.innerText || box.textContent || '').replace(/\\s+/g, ' ').trim();
      if (/report\\s*format\\s*selection/i.test(txt) || (/export\\s*excel/i.test(txt) && /submit/i.test(txt))) {
        return box;
      }
    }
    return null;
  }

  async function confirmReportFormatSelectionAndSubmit(timeoutMs) {
    const startWait = Date.now();
    let dialog = null;
    while (Date.now() - startWait < (timeoutMs || 5000)) {
      dialog = findReportFormatDialog();
      if (dialog) break;
      await sleep(150);
    }
    if (!dialog) return false;

    // Ensure "Export Excel" radio button is selected
    const excelRadio = Array.from(
      dialog.querySelectorAll('mat-radio-button, .mat-mdc-radio-button, label, [role="radio"]')
    ).find((el) => /export\\s*excel/i.test((el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim()));

    if (excelRadio) {
      const nativeRadio = excelRadio.querySelector('input[type="radio"]') ||
        (excelRadio.tagName === 'INPUT' ? excelRadio : null);
      const isChecked =
        excelRadio.classList.contains('mat-radio-checked') ||
        excelRadio.classList.contains('mat-mdc-radio-checked') ||
        excelRadio.getAttribute('aria-checked') === 'true' ||
        Boolean(nativeRadio && nativeRadio.checked);
      if (!isChecked) {
        const clickable = excelRadio.querySelector('label, .mat-radio-label, .mdc-form-field') || excelRadio;
        clickable.click();
        await sleep(150);
      }
    }

    // Find and click the blue "Submit" button inside the modal
    const submitBtn = Array.from(
      dialog.querySelectorAll('button, [role="button"], input[type="submit"], a')
    ).find((el) => {
      const txt = (el.innerText || el.textContent || el.value || '').replace(/\\s+/g, ' ').trim();
      return /^submit$/i.test(txt) || (/submit/i.test(txt) && txt.length < 20);
    });

    if (!submitBtn) {
      flashBadge('Report Format dialog open — Submit button not found', false);
      return false;
    }

    flashBadge('Submitting Export Excel...', true);
    await sleep(120);
    submitBtn.click();
    return true;
  }

  async function triggerItemwiseRegisterDownload() {
    // If Report Format Selection modal is already open, submit it directly
    if (findReportFormatDialog()) {
      return await confirmReportFormatSelectionAndSubmit(2000);
    }

    flashBadge('Opening Itemwise Register...', true);

    let itemwiseBtn = findItemwiseMenuItemInOverlay();
    if (!itemwiseBtn) {
      const trigger = findSpasActionMenuTrigger();
      if (!trigger) {
        flashBadge('Could not locate SPAS export menu button', false);
        return false;
      }
      trigger.click();
      await sleep(300);
      itemwiseBtn = findItemwiseMenuItemInOverlay();
      if (!itemwiseBtn) {
        trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await sleep(350);
        itemwiseBtn = findItemwiseMenuItemInOverlay();
      }
    }

    if (!itemwiseBtn) {
      flashBadge('Itemwise Register option not found in menu', false);
      return false;
    }

    flashBadge('Selecting Itemwise Register...', true);
    itemwiseBtn.click();

    // SPAS opens "Report Format Selection" modal with Export Excel + Submit button
    await sleep(250);
    const submitted = await confirmReportFormatSelectionAndSubmit(5000);
    if (submitted) {
      flashBadge('Downloading Itemwise Register...', true);
    }
    return true;
  }

  async function runSpasAutoFill(forceRun, andDownloadItemwise) {
    if (!isSalesRegisterPage() || autoFillInProgress) return false;
    const startInput = findDateInput(/starting\\s*date|from\\s*date/i);
    const endInput = findDateInput(/ending\\s*date|to\\s*date/i);
    if (!startInput || !endInput) return false;

    const currentRouteKey =
      location.pathname +
      '|' +
      (activeFyConfig.fiscalYear || '') +
      '|' +
      (activeFyConfig.startAd || '') +
      '|' +
      (activeFyConfig.endAd || '');
    if (!forceRun && !andDownloadItemwise && lastAutoFilledRoute === currentRouteKey) return true;

    autoFillInProgress = true;
    try {
      const cfg = activeFyConfig || computeDefaultFyConfig();
      const targetStart = formatIsoToSpasDate(cfg.startAd, startInput);
      const targetEnd = formatIsoToSpasDate(cfg.endAd, endInput);

      const startChanged = setAngularInputValue(startInput, targetStart, !!andDownloadItemwise);
      await sleep(80);
      const endChanged = setAngularInputValue(endInput, targetEnd, !!andDownloadItemwise);
      await sleep(150);
      closeCdkOverlay();
      await sleep(120);

      const docResult = await ensureInvoiceAndReturnSelected();
      const docChanged = docResult.changed;
      if (!docResult.ok) {
        flashBadge('Document Type (Invoice + Return) not ready — click Sync Itemwise again', false);
        return false;
      }

      lastAutoFilledRoute = currentRouteKey;

      const shouldApply = forceRun || startChanged || endChanged || docChanged || andDownloadItemwise;
      if (shouldApply) {
        const applyBtn = findApplyFilterButton();
        if (applyBtn) {
          applyBtn.click();
        }
        flashBadge('Auto-filled ' + targetStart + ' – ' + targetEnd + ' (Invoice + Return)', true);
      }

      if (andDownloadItemwise) {
        await waitForRegisterTableReady(10000);
        await triggerItemwiseRegisterDownload();
      }

      return true;
    } catch {
      return false;
    } finally {
      autoFillInProgress = false;
    }
  }

  function extractSlugFromUrl(rawUrl) {
    try {
      const u = new URL(String(rawUrl || '').startsWith('http') ? rawUrl : 'http://' + rawUrl);
      const first = (u.pathname.split('/').filter(Boolean)[0] || '').toLowerCase();
      if (!first || /^(login|signin|dashboard|ft|irdcompliance|salesvatregister)$/i.test(first)) return '';
      return first;
    } catch {
      return '';
    }
  }

  function getCurrentSpasSlug() {
    return extractSlugFromUrl(location.href);
  }

  function isElementVisible(el) {
    if (!el) return false;
    try {
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
      const r = el.getBoundingClientRect();
      return r.width > 16 && r.height > 10;
    } catch {
      return false;
    }
  }

  function findVisiblePasswordInput() {
    const passInputs = Array.from(document.querySelectorAll('input[type="password"]')).filter(isElementVisible);
    if (passInputs.length > 0) return passInputs[0];

    const fields = document.querySelectorAll('mat-form-field, .mat-form-field, .mat-mdc-form-field, .form-group');
    for (const box of fields) {
      const lbl = box.querySelector('mat-label, label, .mat-form-field-label, .mdc-floating-label');
      const txt = ((lbl && lbl.textContent) || '').replace(/\\s+/g, ' ').trim();
      if (/password|pass\\b/i.test(txt)) {
        const inp = box.querySelector('input');
        if (isElementVisible(inp)) return inp;
      }
    }
    return null;
  }

  function findVisibleUsernameInput(passInput) {
    const allInputs = Array.from(
      document.querySelectorAll('input:not([type="password"]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"])')
    ).filter(isElementVisible);

    const byAttr = allInputs.find((inp) => {
      const hint = (
        (inp.getAttribute('formcontrolname') || '') + ' ' +
        (inp.getAttribute('name') || '') + ' ' +
        (inp.getAttribute('id') || '') + ' ' +
        (inp.getAttribute('placeholder') || '') + ' ' +
        (inp.getAttribute('aria-label') || '')
      ).trim();
      return /user|login\\s*id|uname|email/i.test(hint);
    });
    if (byAttr) return byAttr;

    const fields = document.querySelectorAll('mat-form-field, .mat-form-field, .mat-mdc-form-field, .form-group');
    for (const box of fields) {
      const lbl = box.querySelector('mat-label, label, .mat-form-field-label, .mdc-floating-label');
      const txt = ((lbl && lbl.textContent) || '').replace(/\\s+/g, ' ').trim();
      if (/user\\s*name|user\\s*id|login/i.test(txt)) {
        const inp = box.querySelector('input:not([type="password"])');
        if (isElementVisible(inp)) return inp;
      }
    }

    if (passInput) {
      const scope = passInput.closest('form, mat-card, .card, .login-box, .login-container') || document;
      const scopedInputs = Array.from(
        scope.querySelectorAll('input:not([type="password"]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"])')
      ).filter(isElementVisible);
      if (scopedInputs.length > 0) return scopedInputs[0];
    }

    return allInputs[0] || null;
  }

  function pickLoginButtonIn(container) {
    if (!container) return null;
    const candidates = Array.from(
      container.querySelectorAll('button, input[type="submit"], [role="button"], a')
    ).filter(isElementVisible);
    if (candidates.length === 0) return null;

    const getBtnText = (el) =>
      (el.innerText || el.textContent || el.value || el.getAttribute('aria-label') || '')
        .replace(/\\s+/g, ' ')
        .trim();

    const exact = candidates.find((el) => /^(login|log\\s*in|sign\\s*in)$/i.test(getBtnText(el)));
    if (exact) return exact;

    const submitType = candidates.find(
      (el) => el.getAttribute('type') === 'submit' || el.type === 'submit'
    );
    if (submitType) return submitType;

    const partial = candidates.find((el) => {
      const txt = getBtnText(el);
      return /login|sign\\s*in|submit/i.test(txt) && txt.length < 25;
    });
    return partial || null;
  }

  function findVisibleLoginButton(passInput) {
    const formScope = passInput && passInput.closest('form');
    const cardScope = passInput && passInput.closest('mat-card, .card, .login-box, .login-container, .login-card, [class*="login"]');
    return (
      pickLoginButtonIn(formScope) ||
      pickLoginButtonIn(cardScope) ||
      pickLoginButtonIn(document)
    );
  }

  function isLoginScreenVisible() {
    if (/\\/(login|signin|sign-in|auth)(\\/|\\?|$)/i.test(location.pathname + location.hash)) return true;
    return Boolean(findVisiblePasswordInput());
  }

  function resolveCredentialsForCurrentPage() {
    const currentSlug = getCurrentSpasSlug();
    if (pendingSyncJob && pendingSyncJob.username && pendingSyncJob.password) {
      const jobSlug = extractSlugFromUrl(pendingSyncJob.targetUrl);
      if (!jobSlug || !currentSlug || jobSlug === currentSlug) {
        return {
          username: pendingSyncJob.username,
          password: pendingSyncJob.password,
          targetUrl: pendingSyncJob.targetUrl || '',
          fromJob: true,
        };
      }
    }

    const stations = stationCreds && Array.isArray(stationCreds.stations) ? stationCreds.stations : [];
    if (stations.length > 0) {
      if (currentSlug) {
        const bySlug = stations.find(
          (s) => s && s.username && s.password && extractSlugFromUrl(s.targetUrl) === currentSlug
        );
        if (bySlug) {
          return {
            username: bySlug.username,
            password: bySlug.password,
            targetUrl: bySlug.targetUrl || '',
            fromJob: false,
          };
        }
      }
      if (stationCreds.activeCompanyId) {
        const byActive = stations.find(
          (s) => s && s.companyId === stationCreds.activeCompanyId && s.username && s.password
        );
        if (byActive) {
          return {
            username: byActive.username,
            password: byActive.password,
            targetUrl: byActive.targetUrl || '',
            fromJob: false,
          };
        }
      }
      const fallbackSpas = stations.find(
        (s) => s && s.username && s.password && String(s.targetUrl || '').toLowerCase().includes('spas.')
      );
      if (fallbackSpas) {
        return {
          username: fallbackSpas.username,
          password: fallbackSpas.password,
          targetUrl: fallbackSpas.targetUrl || '',
          fromJob: false,
        };
      }
    }

    return null;
  }

  function resolveSalesRegisterUrl(targetUrlHint) {
    const currentSlug = getCurrentSpasSlug();
    let subPath = '/ft/irdcompliance/salesvatregister';
    const hint = String(targetUrlHint || '').trim();
    const hintSlug = extractSlugFromUrl(hint);
    if (/salesvatregister/i.test(hint)) {
      try {
        const u = new URL(hint.startsWith('http') ? hint : 'http://' + hint);
        const parts = u.pathname.split('/').filter(Boolean);
        const regIdx = parts.findIndex((p) => /ft|irdcompliance|salesvatregister/i.test(p));
        if (regIdx >= 0) {
          subPath = '/' + parts.slice(regIdx).join('/');
        }
      } catch {}
    }
    const resolvedSlug = hintSlug || currentSlug;
    if (resolvedSlug) {
      return location.origin + '/' + resolvedSlug + subPath;
    }
    if (hint) {
      const normalized = (hint.startsWith('http') ? hint : 'http://' + hint).replace(/\\/+$/, '');
      if (/salesvatregister/i.test(normalized)) return normalized;
      return normalized + subPath;
    }
    return '';
  }

  function applyLoginFieldValue(input, nextVal) {
    if (!input || !nextVal) return;
    try {
      input.click();
    } catch {}
    input.focus();
    input.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    if (setter) {
      setter.call(input, nextVal);
    } else {
      input.value = nextVal;
    }
    try {
      input.dispatchEvent(new InputEvent('input', { bubbles: true, data: nextVal, inputType: 'insertText' }));
    } catch {
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'a' }));
    input.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
    input.blur();
  }

  function hasLoginErrorBanner() {
    const els = document.querySelectorAll('.toast-error, .mat-snack-bar-container, .mdc-snackbar, .alert-danger, [role="alert"]');
    for (const el of els) {
      if (!isElementVisible(el)) continue;
      const t = (el.innerText || el.textContent || '').toLowerCase();
      if (/invalid|incorrect|wrong|unauthorized|failed|not\\s*found/i.test(t)) return true;
    }
    return false;
  }

  function clearLoginAttemptGuards() {
    try {
      const slugKey = getCurrentSpasSlug() || 'default';
      sessionStorage.removeItem('autovat_spas_login_try_' + slugKey);
    } catch {}
  }

  async function tryAutoLoginWithPolling(maxWaitMs) {
    if (loginInProgress || isSalesRegisterPage()) return false;
    const creds = resolveCredentialsForCurrentPage();
    if (!creds || !creds.username || !creds.password) {
      if (pendingSyncJob && isLoginScreenVisible()) {
        flashBadge('Add SPAS username/password in Settings', false);
      }
      return false;
    }

    const slugKey = getCurrentSpasSlug() || 'default';
    const tryStorageKey = 'autovat_spas_login_try_' + slugKey;
    const navStorageKey = 'autovat_post_login_nav_' + slugKey;
    const isFreshJob = Boolean(pendingSyncJob && Date.now() - (pendingSyncJob.createdAt || 0) < 45000);

    try {
      const lastTry = Number(sessionStorage.getItem(tryStorageKey) || '0');
      if (lastTry && Date.now() - lastTry < 15000 && !isFreshJob) {
        return false;
      }
    } catch {}

    loginInProgress = true;
    try {
      const deadline = Date.now() + (maxWaitMs || 12000);
      while (Date.now() < deadline) {
        if (isSalesRegisterPage()) return false;
        if (!isLoginScreenVisible() && !findVisiblePasswordInput()) {
          await sleep(200);
          continue;
        }

        const passInput = findVisiblePasswordInput();
        const userInput = findVisibleUsernameInput(passInput);
        if (passInput && userInput) {
          const latestCreds = resolveCredentialsForCurrentPage() || creds;
          if (!latestCreds || !latestCreds.username || !latestCreds.password) return false;

          await sleep(150);

          if (!isFreshJob && hasLoginErrorBanner()) {
            flashBadge('SPAS login failed — check Settings credentials', false);
            return false;
          }

          flashBadge('Filling SPAS login...', true);
          applyLoginFieldValue(userInput, latestCreds.username);
          await sleep(80);
          applyLoginFieldValue(passInput, latestCreds.password);
          await sleep(120);

          // Re-verify in case browser autofill or Angular initialization cleared a field
          if (userInput.value !== latestCreds.username) {
            applyLoginFieldValue(userInput, latestCreds.username);
            await sleep(60);
          }
          if (passInput.value !== latestCreds.password) {
            applyLoginFieldValue(passInput, latestCreds.password);
            await sleep(80);
          }

          try {
            sessionStorage.setItem(tryStorageKey, String(Date.now()));
            sessionStorage.setItem(
              navStorageKey,
              JSON.stringify({
                ts: Date.now(),
                targetUrl: latestCreds.targetUrl || '',
              })
            );
          } catch {}

          // Wait briefly for Angular form validation to enable LOGIN button
          const isBtnDisabled = (btn) =>
            !btn ||
            btn.disabled ||
            btn.hasAttribute('disabled') ||
            btn.getAttribute('aria-disabled') === 'true' ||
            btn.classList.contains('mat-button-disabled') ||
            btn.classList.contains('mat-mdc-button-disabled');

          let loginBtn = findVisibleLoginButton(passInput);
          const btnDeadline = Date.now() + 2500;
          while (Date.now() < btnDeadline) {
            loginBtn = findVisibleLoginButton(passInput);
            if (loginBtn && !isBtnDisabled(loginBtn)) {
              break;
            }
            if (Date.now() + 1200 > btnDeadline && loginBtn && isBtnDisabled(loginBtn)) {
              applyLoginFieldValue(userInput, latestCreds.username);
              applyLoginFieldValue(passInput, latestCreds.password);
            }
            await sleep(120);
          }

          if (loginBtn) {
            flashBadge('Signing into SPAS...', true);
            try {
              loginBtn.scrollIntoView({ block: 'center' });
            } catch {}
            try {
              loginBtn.focus();
            } catch {}
            loginBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
            loginBtn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
            loginBtn.click();

            await sleep(900);
            if (isLoginScreenVisible() && !hasLoginErrorBanner()) {
              // Fallback if Angular listens to Enter key or ngSubmit / inner label
              passInput.focus();
              passInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
              passInput.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
              passInput.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));

              const form = passInput.closest('form') || loginBtn.closest('form');
              if (form && typeof form.requestSubmit === 'function') {
                try {
                  form.requestSubmit(loginBtn.type === 'submit' ? loginBtn : undefined);
                } catch {}
              } else {
                const innerTarget = loginBtn.querySelector('.mat-button-wrapper, .mdc-button__label, span') || loginBtn;
                innerTarget.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
              }
            }
            return true;
          }
          flashBadge('LOGIN button not found on page', false);
          return false;
        }
        await sleep(200);
      }
      return false;
    } finally {
      loginInProgress = false;
    }
  }

  async function tryNavigateToSalesRegisterAfterLogin() {
    if (postLoginNavRunning || isSalesRegisterPage() || isLoginScreenVisible()) return false;
    const slugKey = getCurrentSpasSlug() || 'default';
    const navStorageKey = 'autovat_post_login_nav_' + slugKey;
    const navTryKey = 'autovat_spas_nav_try_' + slugKey;

    let navInfo = null;
    try {
      const raw = sessionStorage.getItem(navStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Date.now() - (parsed.ts || 0) < 90000) {
          navInfo = parsed;
        } else {
          sessionStorage.removeItem(navStorageKey);
        }
      }
    } catch {}

    if (!pendingSyncJob && !navInfo) return false;

    try {
      const lastNavTry = Number(sessionStorage.getItem(navTryKey) || '0');
      if (lastNavTry && Date.now() - lastNavTry < 15000 && !(pendingSyncJob && Date.now() - (pendingSyncJob.createdAt || 0) < 45000)) {
        return false;
      }
    } catch {}

    postLoginNavRunning = true;
    try {
      // Wait for post-login app shell / auth storage to settle before navigating
      const waitEnd = Date.now() + 5000;
      while (Date.now() < waitEnd) {
        if (isSalesRegisterPage()) return true;
        if (isLoginScreenVisible()) return false;
        const shell = document.querySelector('aside, nav, .sidebar, mat-sidenav, .main-panel, a[href*="salesvatregister" i]');
        if (shell) break;
        await sleep(250);
      }

      await sleep(350);
      if (isSalesRegisterPage() || isLoginScreenVisible()) return false;

      const targetRegUrl = resolveSalesRegisterUrl(
        (pendingSyncJob && pendingSyncJob.targetUrl) || (navInfo && navInfo.targetUrl) || ''
      );

      try {
        sessionStorage.setItem(navTryKey, String(Date.now()));
        sessionStorage.removeItem(navStorageKey);
      } catch {}

      const navLink = Array.from(document.querySelectorAll('a[href*="salesvatregister" i]')).find(isElementVisible);
      if (navLink) {
        flashBadge('Opening Sales VAT Register...', true);
        navLink.click();
        return true;
      }

      if (targetRegUrl) {
        flashBadge('Opening Sales VAT Register...', true);
        window.location.assign(targetRegUrl);
        return true;
      }
      return false;
    } finally {
      postLoginNavRunning = false;
    }
  }

  async function executePendingSyncJob() {
    if (!pendingSyncJob || syncJobRunning) return;
    if (Date.now() - (pendingSyncJob.createdAt || 0) > 180000) {
      pendingSyncJob = null;
      return;
    }

    syncJobRunning = true;
    try {
      if (pendingSyncJob.fyConfig) {
        activeFyConfig = pendingSyncJob.fyConfig;
        ensureBadge();
      }

      const jobSlug = extractSlugFromUrl(pendingSyncJob.targetUrl);
      const curSlug = getCurrentSpasSlug();
      if (jobSlug && curSlug && jobSlug !== curSlug) {
        const dest = resolveSalesRegisterUrl(pendingSyncJob.targetUrl);
        if (dest && location.href !== dest) {
          flashBadge('Opening ' + jobSlug + '...', true);
          window.location.assign(dest);
          return;
        }
        flashBadge('Wrong SPAS station open (' + curSlug + ' != ' + jobSlug + ')', false);
        return;
      }

      if (!isSalesRegisterPage()) {
        if (isLoginScreenVisible()) {
          await tryAutoLoginWithPolling(12000);
        } else {
          await tryNavigateToSalesRegisterAfterLogin();
        }
        return;
      }

      clearLoginAttemptGuards();

      // Poll until Sales VAT Register filter inputs mount in Angular — abort immediately if redirected to login
      for (let i = 0; i < 60; i++) {
        if (isLoginScreenVisible()) {
          await tryAutoLoginWithPolling(12000);
          return;
        }
        if (!isSalesRegisterPage()) {
          await tryNavigateToSalesRegisterAfterLogin();
          return;
        }
        const startInput = findDateInput(/starting\\s*date|from\\s*date/i);
        const endInput = findDateInput(/ending\\s*date|to\\s*date/i);
        if (startInput && endInput) {
          const jobRef = pendingSyncJob;
          pendingSyncJob = null;
          window.postMessage({ __autovatClearSyncJob: true }, '*');
          await runSpasAutoFill(true, jobRef.autoDownloadItemwise !== false);
          return;
        }
        await sleep(200);
      }
    } finally {
      syncJobRunning = false;
    }
  }

  function scheduleAutoFillOnPage() {
    if (pendingSyncJob) {
      executePendingSyncJob();
      return;
    }
    if (isLoginScreenVisible()) {
      tryAutoLoginWithPolling(12000);
      return;
    }
    if (!isSalesRegisterPage()) {
      clearLoginAttemptGuards();
      tryNavigateToSalesRegisterAfterLogin();
      return;
    }
    clearLoginAttemptGuards();
    let attempts = 0;
    const timer = setInterval(async () => {
      attempts++;
      if (pendingSyncJob) {
        clearInterval(timer);
        executePendingSyncJob();
        return;
      }
      const done = await runSpasAutoFill(false, false);
      if (done || attempts >= 25) {
        clearInterval(timer);
      }
    }, 500);
  }

  window.addEventListener('message', function (event) {
    if (event.source !== window || !event.data) return;
    if (event.data.__autovatStationCreds) {
      stationCreds = event.data.__autovatStationCreds;
      if (isLoginScreenVisible() && !loginInProgress) {
        tryAutoLoginWithPolling(12000);
      }
    }
    if (event.data.__autovatFyConfig) {
      activeFyConfig = event.data.__autovatFyConfig;
      ensureBadge();
      if (event.data.triggerDownloadItemwise) {
        runSpasAutoFill(true, true);
      } else if (event.data.triggerNow) {
        runSpasAutoFill(true, false);
      } else {
        scheduleAutoFillOnPage();
      }
    }
    if (event.data.__autovatSyncJob) {
      const incomingJob = event.data.__autovatSyncJob;
      const incomingKey = String(incomingJob.createdAt || '') + '|' + String(incomingJob.targetUrl || '');
      if (incomingKey === lastHandledJobKey && (pendingSyncJob || syncJobRunning || loginInProgress)) {
        return;
      }
      lastHandledJobKey = incomingKey;
      pendingSyncJob = incomingJob;
      clearLoginAttemptGuards();
      executePendingSyncJob();
    }
    if (event.data.__autovatRequestReturnRefs) {
      const refMap = scanDomTableReturnRefs();
      window.postMessage(
        {
          __autovatReturnRefsResponse: true,
          requestId: event.data.requestId || '',
          refMap: refMap,
        },
        '*'
      );
    }
  });

  // Watch Angular SPA navigation inside SPAS (handles login -> dashboard -> salesvatregister transitions)
  let lastSeenHref = location.href;
  setInterval(() => {
    if (location.href !== lastSeenHref) {
      lastSeenHref = location.href;
      ensureBadge();
      scheduleAutoFillOnPage();
    } else if (pendingSyncJob && !syncJobRunning && !loginInProgress && !postLoginNavRunning && !isSalesRegisterPage()) {
      executePendingSyncJob();
    }
  }, 500);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      window.postMessage({ __autovatRequestRelayState: true }, '*');
      scheduleAutoFillOnPage();
    });
  } else {
    window.postMessage({ __autovatRequestRelayState: true }, '*');
    scheduleAutoFillOnPage();
  }

  function isSpreadsheetNameOrType(fileName, mimeType) {
    const f = String(fileName || '').toLowerCase();
    const m = String(mimeType || '').toLowerCase();
    if (/\\.(xls|xlsx|csv)$/i.test(f)) return true;
    if (/salesvatregister|detailsales|itemwise|vatregister/i.test(f)) return true;
    if (
      m.includes('excel') ||
      m.includes('spreadsheet') ||
      m.includes('csv') ||
      m.includes('ms-excel')
    ) {
      return true;
    }
    return false;
  }

  function extractSpasCompanyHint() {
    try {
      const candidates = [];
      const selectors = [
        'aside',
        '.sidebar',
        '.brand',
        '.navbar',
        'header',
        '.company-name',
        '[class*="company"]',
        '[class*="store"]',
      ];
      for (const sel of selectors) {
        document.querySelectorAll(sel).forEach((el) => {
          const txt = (el.innerText || '').trim();
          if (txt && txt.length < 200) candidates.push(txt);
        });
      }
      const urlPart = location.pathname.split('/').filter(Boolean)[0] || '';
      if (urlPart) candidates.push(urlPart);
      return candidates.join(' | ').slice(0, 500);
    } catch {
      return location.pathname;
    }
  }

  function dispatchCapturedBlob(blob, fileName) {
    if (!blob || blob.size === 0) return;
    const safeName = fileName || 'DetailSalesVatRegister-' + Date.now() + '.xls';
    const sig = safeName + ':' + blob.size;
    const prev = sentSignatures.get(sig) || 0;
    if (Date.now() - prev < 5000) return;
    sentSignatures.set(sig, Date.now());

    const reader = new FileReader();
    reader.onload = function () {
      const dataUrl = reader.result;
      if (typeof dataUrl !== 'string') return;
      const returnRefMap = scanDomTableReturnRefs();
      window.postMessage(
        {
          __autovatSpasHook: true,
          captureId: 'cap-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
          fileName: safeName,
          mimeType: blob.type || 'application/vnd.ms-excel',
          size: blob.size,
          sourceUrl: location.href,
          pageTitle: document.title,
          hintCompanyName: extractSpasCompanyHint(),
          returnRefMap: returnRefMap,
          dataUrl: dataUrl,
        },
        '*'
      );
      flashBadge('Captured ' + safeName, true);
    };
    reader.readAsDataURL(blob);
  }

  // 1. Intercept URL.createObjectURL & delayed revokeObjectURL
  const origCreateObjectURL = URL.createObjectURL.bind(URL);
  const origRevokeObjectURL = URL.revokeObjectURL.bind(URL);

  URL.createObjectURL = function (obj) {
    const url = origCreateObjectURL(obj);
    if (obj instanceof Blob) {
      blobRegistry.set(url, obj);
    }
    return url;
  };

  URL.revokeObjectURL = function (url) {
    setTimeout(() => blobRegistry.delete(url), 30000);
    return origRevokeObjectURL(url);
  };

  // 2. Intercept navigator.msSaveOrOpenBlob / msSaveBlob
  if (typeof navigator.msSaveOrOpenBlob === 'function') {
    const origMsSave = navigator.msSaveOrOpenBlob.bind(navigator);
    navigator.msSaveOrOpenBlob = function (blob, name) {
      if (isSpreadsheetNameOrType(name, blob && blob.type)) {
        dispatchCapturedBlob(blob, name);
      }
      return origMsSave(blob, name);
    };
  }

  // 3. Intercept <a download="..."> clicks (including programmatic clicks not appended to DOM)
  function handleAnchorDownload(anchor) {
    if (!anchor) return;
    const href = anchor.getAttribute('href') || anchor.href || '';
    const downloadName = anchor.getAttribute('download') || anchor.download || '';
    if (!href) return;
    if (!downloadName && !href.startsWith('blob:') && !href.startsWith('data:')) return;
    if (!isSpreadsheetNameOrType(downloadName, '') && !href.startsWith('data:application/vnd.ms-excel')) {
      const regBlob = blobRegistry.get(href);
      if (!regBlob || !isSpreadsheetNameOrType(downloadName, regBlob.type)) {
        return;
      }
    }

    const trackedBlob = blobRegistry.get(href);
    if (trackedBlob) {
      dispatchCapturedBlob(trackedBlob, downloadName || 'DetailSalesVatRegister.xls');
      return;
    }

    if (href.startsWith('blob:') || href.startsWith('data:')) {
      origFetch(href)
        .then((r) => r.blob())
        .then((b) => dispatchCapturedBlob(b, downloadName || 'DetailSalesVatRegister.xls'))
        .catch(() => {});
    }
  }

  const origAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    try {
      handleAnchorDownload(this);
    } catch {}
    return origAnchorClick.apply(this, arguments);
  };

  const origDispatchEvent = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function (ev) {
    try {
      if (this instanceof HTMLAnchorElement && ev && ev.type === 'click') {
        handleAnchorDownload(this);
      }
    } catch {}
    return origDispatchEvent.apply(this, arguments);
  };

  document.addEventListener(
    'click',
    function (ev) {
      const target = ev.target && ev.target.closest ? ev.target.closest('a') : null;
      if (target) handleAnchorDownload(target);
    },
    true
  );

  // 4. Intercept fetch responses that directly return Excel/CSV downloads
  window.fetch = async function () {
    const res = await origFetch.apply(this, arguments);
    try {
      const disp = res.headers.get('content-disposition') || '';
      const ctype = res.headers.get('content-type') || '';
      const reqUrl = typeof arguments[0] === 'string' ? arguments[0] : (arguments[0] && arguments[0].url) || '';
      const fnMatch = disp.match(/filename[^;=\\n]*=((['"]).*?\\2|[^;\\n]*)/i);
      const fileName = fnMatch ? fnMatch[1].replace(/['"]/g, '').trim() : reqUrl.split('/').pop().split('?')[0];
      if (disp.toLowerCase().includes('attachment') && isSpreadsheetNameOrType(fileName, ctype)) {
        const cloned = res.clone();
        cloned.blob().then((b) => dispatchCapturedBlob(b, fileName || 'DetailSalesVatRegister.xls')).catch(() => {});
      }
    } catch {}
    return res;
  };
})();
`;

  const spasRelayJs = `// Relays captured downloads to background and forwards AutoVAT Fiscal Year & Sync jobs to MAIN world
function pushFyConfigToPage(config, triggerNow, triggerDownloadItemwise) {
  if (!config) return;
  window.postMessage(
    {
      __autovatFyConfig: config,
      triggerNow: !!triggerNow,
      triggerDownloadItemwise: !!triggerDownloadItemwise,
    },
    '*'
  );
}

function pushSyncJobToPage(job) {
  if (!job) return;
  window.postMessage({ __autovatSyncJob: job }, '*');
}

function pushCredsToPage(creds) {
  if (!creds) return;
  window.postMessage({ __autovatStationCreds: creds }, '*');
}

function pullAndPushRelayState() {
  try {
    chrome.runtime.sendMessage({ type: 'AUTOVAT_GET_RELAY_STATE' }, function (res) {
      if (chrome.runtime.lastError || !res) return;
      if (res.autovatStationCredentials) {
        pushCredsToPage(res.autovatStationCredentials);
      }
      if (res.autovatFyConfig) {
        pushFyConfigToPage(res.autovatFyConfig, false, false);
      }
      if (res.autovatPendingSyncJob) {
        pushSyncJobToPage(res.autovatPendingSyncJob);
      }
    });
  } catch {}
}

pullAndPushRelayState();
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', pullAndPushRelayState);
}

try {
  chrome.storage.onChanged.addListener(function (changes, areaName) {
    if (areaName !== 'local') return;
    if (changes.autovatStationCredentials && changes.autovatStationCredentials.newValue) {
      pushCredsToPage(changes.autovatStationCredentials.newValue);
    }
    if (changes.autovatFyConfig && changes.autovatFyConfig.newValue) {
      pushFyConfigToPage(changes.autovatFyConfig.newValue, false, false);
    }
    if (changes.autovatPendingSyncJob && changes.autovatPendingSyncJob.newValue) {
      pullAndPushRelayState();
    }
  });

  chrome.runtime.onMessage.addListener(function (msg, _sender, sendResponse) {
    if (!msg) return;
    if (msg.type === 'AUTOVAT_APPLY_FY_CONFIG' && msg.config) {
      pushFyConfigToPage(msg.config, !!msg.triggerNow, !!msg.triggerDownloadItemwise);
      sendResponse({ ok: true });
    } else if (msg.type === 'AUTOVAT_RUN_SYNC_JOB' && msg.job) {
      pushSyncJobToPage(msg.job);
      sendResponse({ ok: true });
    } else if (msg.type === 'AUTOVAT_SCAN_RETURN_REFS') {
      const reqId = 'ref-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
      let finished = false;
      function onRefReply(ev) {
        if (ev.source !== window || !ev.data || !ev.data.__autovatReturnRefsResponse) return;
        if (ev.data.requestId && ev.data.requestId !== reqId) return;
        if (finished) return;
        finished = true;
        window.removeEventListener('message', onRefReply);
        sendResponse({ ok: true, refMap: ev.data.refMap || {} });
      }
      window.addEventListener('message', onRefReply);
      window.postMessage({ __autovatRequestReturnRefs: true, requestId: reqId }, '*');
      setTimeout(function () {
        if (finished) return;
        finished = true;
        window.removeEventListener('message', onRefReply);
        sendResponse({ ok: true, refMap: {} });
      }, 1000);
      return true;
    }
  });
} catch {}

window.addEventListener('message', function (event) {
  if (event.source !== window || !event.data) return;
  if (event.data.__autovatRequestRelayState) {
    pullAndPushRelayState();
    return;
  }
  if (event.data.__autovatClearSyncJob) {
    try {
      chrome.runtime.sendMessage({ type: 'AUTOVAT_CLEAR_SYNC_JOB' });
    } catch {}
    return;
  }
  if (!event.data.__autovatSpasHook) return;
  try {
    chrome.runtime.sendMessage({
      type: 'SPAS_CAPTURED_FILE',
      payload: {
        captureId: event.data.captureId,
        fileName: event.data.fileName,
        mimeType: event.data.mimeType,
        size: event.data.size,
        sourceUrl: event.data.sourceUrl,
        pageTitle: event.data.pageTitle,
        hintCompanyName: event.data.hintCompanyName,
        returnRefMap: event.data.returnRefMap || {},
        dataUrl: event.data.dataUrl,
        capturedAt: Date.now(),
      },
    });
  } catch (e) {
    // Ignore extension context invalidation on reload
  }
});
`;

  const backgroundJs = `// Coordinates captured SPAS downloads, FY sync, and Itemwise Register sync between AutoVAT and SPAS
const STORAGE_KEY = 'autovatPendingDownloads';
const FY_CONFIG_KEY = 'autovatFyConfig';
const SYNC_JOB_KEY = 'autovatPendingSyncJob';
const CREDENTIALS_KEY = 'autovatStationCredentials';
const APP_URL_PATTERNS = [
  'https://*.run.app/*',
  'https://*.ai.studio/*',
  'https://aistudio.google.com/*',
  'https://*.googleusercontent.com/*',
  'https://*.usercontent.goog/*',
  'http://localhost:*/*'
];
const SPAS_URL_PATTERNS = ['*://spas.taradigitalsolution.com.np/*'];
const DEFAULT_APP_URL = 'https://fuelvatstock.ai.studio/';
const recentCaptures = new Map();

function isRecentDuplicate(fileName, size) {
  const key = String(fileName || '') + ':' + String(size || 0);
  const now = Date.now();
  const prev = recentCaptures.get(key) || 0;
  if (now - prev < 8000) return true;
  recentCaptures.set(key, now);
  return false;
}

async function updateBadgeCount() {
  const res = await chrome.storage.local.get(STORAGE_KEY);
  const list = Array.isArray(res[STORAGE_KEY]) ? res[STORAGE_KEY] : [];
  chrome.action.setBadgeText({ text: list.length > 0 ? String(list.length) : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#10b981' });
}

function pickBestAutoVatTab(tabs, preferredUrl) {
  if (!tabs || tabs.length === 0) return null;
  if (preferredUrl) {
    try {
      const prefHost = new URL(preferredUrl).host;
      const byHost = tabs.find((t) => t.url && t.url.includes(prefHost));
      if (byHost) return byHost;
    } catch {}
  }
  const standalone = tabs.find((t) => t.url && (t.url.includes('.ai.studio/') || t.url.includes('.run.app/')));
  return standalone || tabs[0];
}

async function deliverAndFocusAutoVatTab(item) {
  const store = await chrome.storage.local.get('autovatAppUrl');
  const tabs = await chrome.tabs.query({ url: APP_URL_PATTERNS });

  if (!tabs || tabs.length === 0) {
    await chrome.tabs.create({ url: store.autovatAppUrl || DEFAULT_APP_URL, active: true });
    return;
  }

  for (const tab of tabs) {
    if (!tab.id) continue;
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['app-bridge.js'] }).catch(() => {});
      await chrome.tabs.sendMessage(tab.id, { type: 'AUTOVAT_PUSH_DOWNLOAD', payload: item });
    } catch {}
  }

  const targetTab = pickBestAutoVatTab(tabs, store.autovatAppUrl);
  if (targetTab && targetTab.id) {
    try {
      if (targetTab.windowId) {
        await chrome.windows.update(targetTab.windowId, { focused: true });
      }
      await chrome.tabs.update(targetTab.id, { active: true });
      setTimeout(() => {
        chrome.tabs.sendMessage(targetTab.id, { type: 'AUTOVAT_PUSH_DOWNLOAD', payload: item }).catch(() => {});
      }, 250);
    } catch {}
  }
}

async function broadcastFyToSpasTabs(config, triggerNow, triggerDownloadItemwise) {
  if (!config) return;
  const spasTabs = await chrome.tabs.query({ url: SPAS_URL_PATTERNS });
  for (const tab of spasTabs) {
    if (!tab.id) continue;
    try {
      await chrome.tabs.sendMessage(tab.id, {
        type: 'AUTOVAT_APPLY_FY_CONFIG',
        config: config,
        triggerNow: !!triggerNow,
        triggerDownloadItemwise: !!triggerDownloadItemwise,
      });
    } catch {}
  }
}

function buildSalesRegisterUrl(rawUrl, overrideOrigin) {
  try {
    const u = new URL(String(rawUrl).startsWith('http') ? rawUrl : 'http://' + rawUrl);
    const origin = overrideOrigin || u.origin;
    const parts = u.pathname.split('/').filter(Boolean);
    const slug = parts[0] || '';
    if (/salesvatregister/i.test(u.pathname)) {
      return origin + u.pathname;
    }
    if (u.hostname.includes('spas.taradigitalsolution.com.np') && slug) {
      return origin + '/' + slug + '/ft/irdcompliance/salesvatregister';
    }
    return origin + u.pathname;
  } catch {
    return String(rawUrl || '');
  }
}

function isJobForTab(job, tabId) {
  if (!job || !job.targetUrl) return false;
  if (Date.now() - (job.createdAt || 0) > 180000) return false;
  if (job.targetTabId && tabId) {
    return job.targetTabId === tabId;
  }
  return true;
}

async function startSpasItemwiseSync(job) {
  if (!job || !job.targetUrl) return;
  if (job.fyConfig) {
    await chrome.storage.local.set({ [FY_CONFIG_KEY]: job.fyConfig });
  }
  await chrome.storage.local.remove(SYNC_JOB_KEY);

  const destUrl = buildSalesRegisterUrl(job.targetUrl);
  const createdTab = await chrome.tabs.create({ url: destUrl, active: true });
  if (createdTab && createdTab.windowId) {
    try {
      await chrome.windows.update(createdTab.windowId, { focused: true });
    } catch {}
  }

  const enrichedJob = {
    ...job,
    targetTabId: createdTab && createdTab.id ? createdTab.id : undefined,
    autoDownloadItemwise: true,
    createdAt: Date.now(),
  };
  await chrome.storage.local.set({ [SYNC_JOB_KEY]: enrichedJob });

  if (createdTab && createdTab.id) {
    const targetId = createdTab.id;
    const onUpdated = (tabId, changeInfo) => {
      if (tabId !== targetId || changeInfo.status !== 'complete') return;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.sendMessage(targetId, { type: 'AUTOVAT_RUN_SYNC_JOB', job: enrichedJob }).catch(() => {});
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    setTimeout(() => {
      try {
        chrome.tabs.onUpdated.removeListener(onUpdated);
      } catch {}
    }, 30000);
  }
}

async function enqueueAndBroadcast(item, senderTabId) {
  if (!item || !item.dataUrl) return;
  if (isRecentDuplicate(item.fileName, item.size)) return;

  const res = await chrome.storage.local.get([STORAGE_KEY, SYNC_JOB_KEY]);
  const list = Array.isArray(res[STORAGE_KEY]) ? res[STORAGE_KEY] : [];
  const nextList = [item, ...list].slice(0, 15);
  const pendingJob = res[SYNC_JOB_KEY];
  const shouldClearJob =
    !pendingJob || !pendingJob.targetTabId || !senderTabId || pendingJob.targetTabId === senderTabId;
  const payload = {
    [STORAGE_KEY]: nextList,
    autovatLastCapture: { fileName: item.fileName, sourceUrl: item.sourceUrl, capturedAt: item.capturedAt },
  };
  if (shouldClearJob) {
    payload[SYNC_JOB_KEY] = null;
  }
  await chrome.storage.local.set(payload);
  await updateBadgeCount();
  await deliverAndFocusAutoVatTab(item);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return;

  if (msg.type === 'SPAS_CAPTURED_FILE' && msg.payload) {
    const senderTabId = sender && sender.tab ? sender.tab.id : undefined;
    enqueueAndBroadcast(msg.payload, senderTabId).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === 'AUTOVAT_GET_RELAY_STATE') {
    chrome.storage.local.get([FY_CONFIG_KEY, SYNC_JOB_KEY, CREDENTIALS_KEY]).then((res) => {
      const senderTabId = sender && sender.tab ? sender.tab.id : undefined;
      const rawJob = res ? res[SYNC_JOB_KEY] : null;
      sendResponse({
        autovatStationCredentials: res ? res[CREDENTIALS_KEY] || null : null,
        autovatFyConfig: res ? res[FY_CONFIG_KEY] || null : null,
        autovatPendingSyncJob: isJobForTab(rawJob, senderTabId) ? rawJob : null,
      });
    });
    return true;
  }

  if (msg.type === 'AUTOVAT_SAVE_FY_CONFIG' && msg.config) {
    chrome.storage.local.set({ [FY_CONFIG_KEY]: msg.config }).then(async () => {
      await broadcastFyToSpasTabs(msg.config, false, false);
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.type === 'AUTOVAT_SAVE_CREDENTIALS' && msg.credentials) {
    chrome.storage.local.set({ [CREDENTIALS_KEY]: msg.credentials }).then(() => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.type === 'AUTOVAT_START_SPAS_SYNC' && msg.job) {
    sendResponse({ ok: true });
    startSpasItemwiseSync(msg.job).catch(() => {});
    return false;
  }

  if (msg.type === 'AUTOVAT_CLEAR_SYNC_JOB') {
    chrome.storage.local.get(SYNC_JOB_KEY).then(async (res) => {
      const rawJob = res ? res[SYNC_JOB_KEY] : null;
      const senderTabId = sender && sender.tab ? sender.tab.id : undefined;
      if (!rawJob || !rawJob.targetTabId || !senderTabId || rawJob.targetTabId === senderTabId) {
        await chrome.storage.local.remove(SYNC_JOB_KEY);
      }
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.type === 'AUTOVAT_TRIGGER_SPAS_AUTOFILL') {
    chrome.storage.local.get(FY_CONFIG_KEY).then(async (res) => {
      const nst = new Date(Date.now() + 345 * 60000);
      const todayIso = nst.toISOString().slice(0, 10);
      const months = [
        { s: '2026-07-17', e: '2026-08-16' },
        { s: '2026-08-17', e: '2026-09-16' },
        { s: '2026-09-17', e: '2026-10-17' },
        { s: '2026-10-18', e: '2026-11-16' },
        { s: '2026-11-17', e: '2026-12-16' },
        { s: '2026-12-17', e: '2027-01-15' },
        { s: '2027-01-16', e: '2027-02-13' },
        { s: '2027-02-14', e: '2027-03-15' },
        { s: '2027-03-16', e: '2027-04-14' },
        { s: '2027-04-15', e: '2027-05-15' },
        { s: '2027-05-16', e: '2027-06-16' },
        { s: '2027-06-17', e: '2027-07-16' }
      ];
      const matched = months.find((mm) => todayIso >= mm.s && todayIso <= mm.e);
      const cfg = res[FY_CONFIG_KEY] || {
        fiscalYear: 'FY 2083-084 (Current)',
        startBsYear: 2083,
        startAd: matched ? matched.s : '2026-11-17',
        endAd: todayIso,
      };
      await broadcastFyToSpasTabs(cfg, true, !!msg.downloadItemwise);
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.type === 'AUTOVAT_REGISTER_TAB' && msg.url) {
    chrome.storage.local.set({ autovatAppUrl: msg.url }).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === 'AUTOVAT_GET_PENDING') {
    chrome.storage.local.get(STORAGE_KEY).then((res) => {
      sendResponse({ items: Array.isArray(res[STORAGE_KEY]) ? res[STORAGE_KEY] : [] });
    });
    return true;
  }

  if (msg.type === 'AUTOVAT_ACK_CAPTURE' && msg.captureId) {
    chrome.storage.local.get(STORAGE_KEY).then(async (res) => {
      const list = Array.isArray(res[STORAGE_KEY]) ? res[STORAGE_KEY] : [];
      const filtered = list.filter((i) => i.captureId !== msg.captureId);
      await chrome.storage.local.set({ [STORAGE_KEY]: filtered });
      await updateBadgeCount();
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.type === 'AUTOVAT_CLEAR_PENDING') {
    chrome.storage.local.set({ [STORAGE_KEY]: [] }).then(async () => {
      await updateBadgeCount();
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.type === 'AUTOVAT_FETCH_RETURN_REFS') {
    chrome.tabs.query({ url: SPAS_URL_PATTERNS }).then(async (spasTabs) => {
      const combined = {};
      for (const tab of spasTabs) {
        if (!tab.id) continue;
        try {
          const res = await chrome.tabs.sendMessage(tab.id, { type: 'AUTOVAT_SCAN_RETURN_REFS' });
          if (res && res.refMap && typeof res.refMap === 'object') {
            Object.assign(combined, res.refMap);
          }
        } catch {}
      }
      sendResponse({ ok: true, refMap: combined });
    });
    return true;
  }
});

// Fallback: Catch direct server HTTP(S) downloads from SPAS via chrome.downloads
chrome.downloads.onChanged.addListener(async (delta) => {
  if (!delta.state || delta.state.current !== 'complete') return;
  try {
    const [dl] = await chrome.downloads.search({ id: delta.id });
    if (!dl || !dl.url) return;
    const rawName = (dl.filename || '').split(/[\\\\/]/).pop() || '';
    const refUrl = dl.referrer || dl.url || '';
    const fromSpas = refUrl.includes('spas.taradigitalsolution.com.np') || /SalesVatRegister|DetailSalesVatRegister|Itemwise/i.test(rawName);
    if (!fromSpas || !/\\.(xls|xlsx|csv)$/i.test(rawName)) return;
    if (!dl.url.startsWith('http://') && !dl.url.startsWith('https://')) return;

    const resp = await fetch(dl.url, { credentials: 'include' });
    if (!resp.ok) return;
    const buf = await resp.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = '';
    const chunkSize = 8192;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    const dataUrl = 'data:application/vnd.ms-excel;base64,' + btoa(bin);

    let sourceUrlWithSlug = refUrl;
    let dlTabId = typeof dl.tabId === 'number' && dl.tabId >= 0 ? dl.tabId : undefined;
    if (dlTabId !== undefined) {
      try {
        const dlTab = await chrome.tabs.get(dlTabId);
        if (dlTab && dlTab.url) sourceUrlWithSlug = dlTab.url;
      } catch {}
    }

    await enqueueAndBroadcast(
      {
        captureId: 'dl-' + dl.id + '-' + Date.now(),
        fileName: rawName || 'DetailSalesVatRegister.xls',
        mimeType: dl.mime || 'application/vnd.ms-excel',
        size: bytes.length,
        sourceUrl: sourceUrlWithSlug,
        hintCompanyName: '',
        dataUrl,
        capturedAt: Date.now(),
      },
      dlTabId
    );
  } catch {
    // Blob downloads are already captured by spas-page-hook.js
  }
});
`;

  const appBridgeJs = `// Bridges captured SPAS files, FY config, & Itemwise sync triggers between AutoVAT app and extension
(function () {
  if (window.__autovatBridgeInstalled) return;
  window.__autovatBridgeInstalled = true;
  const ackedIds = new Set();

  function forwardToPage(item, force) {
    if (!item || !item.captureId) return;
    if (!force && ackedIds.has(item.captureId)) return;
    window.postMessage(
      {
        type: 'AUTOVAT_SPAS_DOWNLOAD',
        payload: item,
      },
      '*'
    );
  }

  function pullPending(force) {
    try {
      chrome.runtime.sendMessage({ type: 'AUTOVAT_GET_PENDING' }, (res) => {
        if (chrome.runtime.lastError || !res || !Array.isArray(res.items)) return;
        for (let i = res.items.length - 1; i >= 0; i--) {
          forwardToPage(res.items[i], force);
        }
      });
    } catch {}
  }

  // Receive live background pushes
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'AUTOVAT_PUSH_DOWNLOAD' && msg.payload) {
      forwardToPage(msg.payload, true);
      sendResponse({ ok: true });
    }
  });

  // Listen to AutoVAT page events (ACK, FY config, Start SPAS Itemwise Sync)
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data) return;
    if (event.data.type === 'AUTOVAT_SPAS_ACK' && event.data.captureId) {
      ackedIds.add(event.data.captureId);
      try {
        chrome.runtime.sendMessage({ type: 'AUTOVAT_ACK_CAPTURE', captureId: event.data.captureId });
      } catch {}
    } else if (event.data.type === 'AUTOVAT_APP_READY') {
      window.postMessage({ type: 'AUTOVAT_EXTENSION_HELLO', version: '2.2.9' }, '*');
      pullPending(true);
    } else if (event.data.type === 'AUTOVAT_FY_CONFIG' && event.data.config) {
      try {
        if (chrome.runtime && chrome.runtime.id) {
          chrome.runtime.sendMessage({ type: 'AUTOVAT_SAVE_FY_CONFIG', config: event.data.config });
        }
      } catch {}
    } else if (event.data.type === 'AUTOVAT_SAVE_CREDENTIALS' && event.data.payload) {
      try {
        if (chrome.runtime && chrome.runtime.id) {
          chrome.runtime.sendMessage({ type: 'AUTOVAT_SAVE_CREDENTIALS', credentials: event.data.payload });
        }
      } catch {}
    } else if (event.data.type === 'AUTOVAT_START_SPAS_SYNC' && event.data.payload) {
      try {
        if (!chrome.runtime || !chrome.runtime.id) {
          window.postMessage({ type: 'AUTOVAT_SYNC_ERROR', reason: 'context_invalidated' }, '*');
          return;
        }
        chrome.runtime.sendMessage({ type: 'AUTOVAT_START_SPAS_SYNC', job: event.data.payload }, () => {
          if (chrome.runtime.lastError) {
            window.postMessage({ type: 'AUTOVAT_SYNC_ERROR', reason: chrome.runtime.lastError.message || 'runtime_error' }, '*');
            return;
          }
          window.postMessage({ type: 'AUTOVAT_SYNC_ACK' }, '*');
        });
      } catch {
        window.postMessage({ type: 'AUTOVAT_SYNC_ERROR', reason: 'context_invalidated' }, '*');
      }
    } else if (event.data.type === 'AUTOVAT_FETCH_RETURN_REFS') {
      try {
        chrome.runtime.sendMessage({ type: 'AUTOVAT_FETCH_RETURN_REFS', payload: event.data.payload || {} }, (res) => {
          const refMap = (res && res.refMap) || {};
          window.postMessage(
            {
              type: 'AUTOVAT_RETURN_REFS_RESULT',
              refMap: refMap,
              count: Object.keys(refMap).length,
            },
            '*'
          );
        });
      } catch {}
    }
  });

  if (window === window.top && /^https?:/i.test(location.href)) {
    try {
      chrome.runtime.sendMessage({ type: 'AUTOVAT_REGISTER_TAB', url: location.href });
    } catch {}
  }

  window.postMessage({ type: 'AUTOVAT_EXTENSION_HELLO', version: '2.2.9' }, '*');
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) pullPending(false);
  });
  window.addEventListener('focus', () => pullPending(false));
  setTimeout(() => pullPending(true), 500);
})();
`;

  const popupHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; width: 320px; margin: 0; padding: 14px; background: #0b1523; color: #f8fafc; }
    .hdr { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
    .dot { width: 10px; height: 10px; border-radius: 999px; background: #10b981; }
    h1 { font-size: 13px; margin: 0; }
    .card { background: #132238; border: 1px solid #263954; border-radius: 10px; padding: 10px; font-size: 11px; line-height: 1.45; margin-bottom: 10px; word-break: break-word; }
    .muted { color: #94a3b8; font-size: 10px; }
    .btn { width: 100%; background: #10b981; color: #022c22; border: 0; border-radius: 8px; padding: 8px 10px; font-weight: 700; font-size: 11px; cursor: pointer; margin-bottom: 6px; }
    .btn:hover { background: #34d399; }
    .btn-blue { width: 100%; background: #0284c7; color: #ffffff; border: 0; border-radius: 8px; padding: 8px 10px; font-weight: 700; font-size: 11px; cursor: pointer; margin-bottom: 6px; }
    .btn-blue:hover { background: #0ea5e9; }
    .btn-amber { width: 100%; background: #f59e0b; color: #0b1523; border: 0; border-radius: 8px; padding: 8px 10px; font-weight: 800; font-size: 11px; cursor: pointer; margin-bottom: 6px; }
    .btn-amber:hover { background: #fbbf24; }
    .btn-clear { width: 100%; background: transparent; color: #94a3b8; border: 1px solid #263954; border-radius: 8px; padding: 6px 10px; font-weight: 600; font-size: 10px; cursor: pointer; }
    .btn-clear:hover { color: #f8fafc; border-color: #475569; }
  </style>
</head>
<body>
  <div class="hdr">
    <span class="dot"></span>
    <h1>AutoVAT SPAS Download Catcher</h1>
  </div>
  <div class="card" id="fyBox"></div>
  <div class="card" id="statusBox">
    Checking queued SPAS downloads...
  </div>
  <button class="btn-amber" id="itemwiseBtn">Auto-Fill &amp; Download Itemwise Register</button>
  <button class="btn-blue" id="fillBtn">Auto-Fill Date &amp; Invoice/Return Only</button>
  <button class="btn" id="syncBtn">Push Queued Files to AutoVAT Tab</button>
  <button class="btn-clear" id="clearBtn">Clear Queued Files</button>
  <script src="popup.js"></script>
</body>
</html>
`;

  const popupJs = `const STORAGE_KEY = 'autovatPendingDownloads';
const FY_CONFIG_KEY = 'autovatFyConfig';
const APP_URL_PATTERNS = [
  'https://*.run.app/*',
  'https://*.ai.studio/*',
  'https://aistudio.google.com/*',
  'https://*.googleusercontent.com/*',
  'https://*.usercontent.goog/*',
  'http://localhost:*/*'
];
const fyBox = document.getElementById('fyBox');
const statusBox = document.getElementById('statusBox');
const itemwiseBtn = document.getElementById('itemwiseBtn');
const fillBtn = document.getElementById('fillBtn');
const syncBtn = document.getElementById('syncBtn');
const clearBtn = document.getElementById('clearBtn');

function fmtIso(iso) {
  const p = String(iso || '').split('-');
  if (p.length !== 3) return iso || '';
  return Number(p[2]) + '/' + Number(p[1]) + '/' + p[0];
}

async function renderStatus() {
  const res = await chrome.storage.local.get([STORAGE_KEY, 'autovatLastCapture', FY_CONFIG_KEY]);
  const nst = new Date(Date.now() + 345 * 60000);
  const todayIso = nst.toISOString().slice(0, 10);
  const fyCfg = res[FY_CONFIG_KEY] || {
    fiscalYear: 'FY 2083-084 (Current)',
    startAd: '2026-11-17',
    endAd: todayIso,
  };
  fyBox.innerHTML = '<strong>Active Filter Target:</strong> ' + (fyCfg.monthName || fyCfg.fiscalYear) +
    '<div class="muted">Dates: ' + fmtIso(fyCfg.startAd) + ' – ' + fmtIso(fyCfg.endAd) + ' · Invoice & Return</div>';

  const pending = Array.isArray(res[STORAGE_KEY]) ? res[STORAGE_KEY] : [];
  const last = res.autovatLastCapture;
  if (pending.length > 0) {
    statusBox.innerHTML = '<strong>' + pending.length + ' file(s) ready to load:</strong><br/>' +
      pending.map((p) => p.fileName).join('<br/>');
  } else if (last) {
    statusBox.innerHTML = '<strong>Last captured:</strong><br/>' + last.fileName +
      '<div class="muted">Synced to AutoVAT tab</div>';
  } else {
    statusBox.innerHTML = 'Listening on SPAS portal.<br/><span class="muted">Auto-fills filters, downloads Itemwise Register, and opens it in AutoVAT for verification.</span>';
  }
}

itemwiseBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'AUTOVAT_TRIGGER_SPAS_AUTOFILL', downloadItemwise: true });
  itemwiseBtn.textContent = 'Downloading Itemwise Register...';
  setTimeout(() => { itemwiseBtn.textContent = 'Auto-Fill & Download Itemwise Register'; }, 2500);
});

fillBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'AUTOVAT_TRIGGER_SPAS_AUTOFILL', downloadItemwise: false });
  fillBtn.textContent = 'Applied Filter on SPAS!';
  setTimeout(() => { fillBtn.textContent = 'Auto-Fill Date & Invoice/Return Only'; }, 2000);
});

syncBtn.addEventListener('click', async () => {
  const res = await chrome.storage.local.get(STORAGE_KEY);
  const pending = Array.isArray(res[STORAGE_KEY]) ? res[STORAGE_KEY] : [];
  if (pending.length === 0) {
    syncBtn.textContent = 'No queued files';
    setTimeout(() => { syncBtn.textContent = 'Push Queued Files to AutoVAT Tab'; }, 2000);
    return;
  }

  const matchedTabs = await chrome.tabs.query({ url: APP_URL_PATTERNS });
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const tabMap = new Map();
  for (const t of matchedTabs) { if (t.id) tabMap.set(t.id, t); }
  if (activeTab && activeTab.id && !/^chrome/i.test(activeTab.url || '')) {
    tabMap.set(activeTab.id, activeTab);
  }

  let deliveredTabs = 0;
  for (const tab of tabMap.values()) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['app-bridge.js'] }).catch(() => {});
      for (const item of pending) {
        await chrome.tabs.sendMessage(tab.id, { type: 'AUTOVAT_PUSH_DOWNLOAD', payload: item });
      }
      deliveredTabs++;
    } catch {
      if (activeTab && tab.id === activeTab.id) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id, allFrames: true },
            func: (items) => {
              items.forEach((item) => window.postMessage({ type: 'AUTOVAT_SPAS_DOWNLOAD', payload: item }, '*'));
            },
            args: [pending],
          });
          deliveredTabs++;
        } catch {}
      }
    }
  }

  syncBtn.textContent = deliveredTabs > 0 ? 'Pushed to AutoVAT tab!' : 'Open AutoVAT tab first';
  setTimeout(() => {
    syncBtn.textContent = 'Push Queued Files to AutoVAT Tab';
    renderStatus();
  }, 2000);
});

clearBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'AUTOVAT_CLEAR_PENDING' });
  await renderStatus();
});

renderStatus();
`;

  return {
    'manifest.json': manifestJson,
    'spas-page-hook.js': spasPageHookJs,
    'spas-relay.js': spasRelayJs,
    'background.js': backgroundJs,
    'app-bridge.js': appBridgeJs,
    'popup.html': popupHtml,
    'popup.js': popupJs,
  };
}

export function buildSpasExtensionZip(): Uint8Array {
  const encoder = new TextEncoder();
  const files = getSpasExtensionFiles();
  const entries: ZipEntry[] = Object.entries(files).map(([name, content]) => ({
    name: `autovat-spas-extension/${name}`,
    data: encoder.encode(content),
  }));
  return buildZipArchive(entries);
}

export function downloadSpasExtensionZip(): void {
  const zipBytes = buildSpasExtensionZip();
  const blob = new Blob([zipBytes.slice().buffer], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'AutoVAT-SPAS-Download-Catcher.zip';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
