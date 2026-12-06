// ==UserScript==
// @name         RainPOS Invoice and Transaction Modal Class Date
// @namespace    http://tampermonkey.net/
// @version      0.3
// @description  This script adds a date badge to the items row in the transaction and invoice modals since RainPOS does not show the dates currently.
// @match        https://*.rainadmin.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(() => {
  "use strict";

  /*******************
   * Config (both modals)
   *******************/
  const DEBUG = false; // Set false after troubleshooting.
  const ENABLED = { transaction: true, invoice: true };

  // Shared badge visuals
  const BADGE_CLASS = "__tm-start-date-badge";
  const makeDisplay = (text) => (text ? `Date: ${text}` : "");

  // Modal definitions (selectors + per-row accessors)
  const MODALS = {
    transaction: {
      enabled: ENABLED.transaction,
      name: "txn",
      modalSel: "#tran_dialog",
      tableSel: ".modal-body table.table-striped", // unique to txn modal per your DOM
      rowSels: ['tr[ng-repeat*="transaction.classes"]'], // only classes rows
      getLine: (tr) => safeScope(tr)?.line,
      getDate: (line) =>
        line?.start_date ||
        line?.section_info?.start_date ||
        line?.first_start_date ||
        line?.item_details?.start_date ||
        line?.date,
    },
    invoice: {
      enabled: ENABLED.invoice,
      name: "inv",
      modalSel: "#invoice_dialog",
      tableSel: ".modal-body table.table", // adjust if your invoice table differs
      // keep it tight on classes so we don't tag product/repair rows
      rowSels: ['tr[ng-repeat*="invoice.sorted_items.classes"]'],
      getLine: (tr) => safeScope(tr)?.line,
      getDate: (line) =>
        line?.start_date ||
        line?.section_info?.start_date ||
        line?.first_start_date ||
        line?.item_details?.start_date ||
        line?.date,
    },
  };

  /*******************
   * Small utilities
   *******************/
  const log = (m, ...a) => console.log("[start-date]", m, ...a);

  const debugStates = new Map();
  function debug(key, details) {
    if (!DEBUG) return;
    const state = JSON.stringify(details);
    if (debugStates.get(key) === state) return;
    debugStates.set(key, state);
    log(key, state);
  }

  // ng scope helper (won’t throw on missing)
  function safeScope(el) {
    try {
      const $ = angular.element(el);
      return (
        ($.isolateScope && $.isolateScope()) || ($.scope && $.scope()) || null
      );
    } catch (_) {
      return null;
    }
  }

  // Format: "Oct 10th" or "Oct 10th 2026" if not current year
  function fmt(raw) {
    if (!raw) return "";

    const d = new Date(String(raw).replace(" ", "T"));
    if (isNaN(d)) return String(raw).trim();

    const monthNames = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];

    const month = monthNames[d.getMonth()];
    const day = d.getDate();

    // Determine ordinal suffix
    const suffix =
      day % 10 === 1 && day !== 11
        ? "st"
        : day % 10 === 2 && day !== 12
        ? "nd"
        : day % 10 === 3 && day !== 13
        ? "rd"
        : "th";

    const currentYear = new Date().getFullYear();
    const year = d.getFullYear();

    // Include year only if it's not the current one
    return `${month} ${day}${suffix}${year !== currentYear ? " " + year : ""}`;
  }

  // Create/update the inline chip in the row’s first (Items) cell
  function upsertBadgeInItemsCell(row, displayText, target = null) {
    const td = target ||
      row.querySelector(":scope > td:first-child") ||
      row.querySelector("td.ng-binding");
    if (!td) return;

    let chip = td.querySelector("." + BADGE_CLASS);
    if (!displayText) {
      chip?.remove();
      return;
    }
    if (!chip) {
      chip = document.createElement("span");
      chip.className = BADGE_CLASS;
      // Inline "pill" styling — minimal + unobtrusive
      chip.style.display = "inline-block";
      chip.style.marginLeft = "8px";
      chip.style.padding = "2px 6px";
      chip.style.borderRadius = "8px";
      chip.style.fontSize = "11px";
      chip.style.lineHeight = "1.2";
      chip.style.verticalAlign = "baseline";
      chip.style.background = "rgba(0,0,0,0.08)";
      chip.style.color = "#333";
      chip.style.whiteSpace = "nowrap";
      chip.style.pointerEvents = "none";
      td.appendChild(chip);
      // Try to avoid clipping
      td.style.overflow = "visible";
    }
    if (chip.textContent !== displayText) {
      chip.textContent = displayText;
      chip.title = displayText;
    }
  }

  // Only retain the class fields needed to display dates, never customer data.
  const invoices = new Map();
  function invoiceRequest(url) {
    try {
      const parsed = new URL(url, location.href);
      return parsed.origin === location.origin &&
        /^\/api\/invoice\/\d+\/?$/.test(parsed.pathname);
    } catch {
      return false;
    }
  }

  function captureInvoice(data) {
    if (!data?.invoice_number || !Array.isArray(data.sorted_items?.classes)) {
      debug("response shape mismatch", {
        hasInvoiceNumber: !!data?.invoice_number,
        hasClasses: Array.isArray(data?.sorted_items?.classes),
      });
      return;
    }
    debug("invoice captured", {
      invoiceNumber: String(data.invoice_number),
      classes: data.sorted_items.classes.length,
      classesWithDates: data.sorted_items.classes.filter(line => MODALS.invoice.getDate(line)).length,
    });
    invoices.set(String(data.invoice_number), data.sorted_items.classes.map(line => ({
      title: String(line.title || "").trim(),
      date: MODALS.invoice.getDate(line),
    })));
    if (invoices.size > 20) invoices.delete(invoices.keys().next().value);
    schedule();
  }

  // Observe the application's existing requests without issuing extra requests.
  if (ENABLED.invoice) {
    const originalFetch = window.fetch;
    if (originalFetch) window.fetch = function (...args) {
      const result = originalFetch.apply(this, args);
      if (invoiceRequest(args[0]?.url || args[0])) {
        debug("fetch invoice request", { path: new URL(args[0]?.url || args[0], location.href).pathname });
        result.then(response => {
          debug("fetch invoice response", { status: response.status, ok: response.ok });
          if (response.ok) return response.clone().json().then(captureInvoice);
        }).catch(error => debug("fetch capture failed", { error: error.name }));
      }
      return result;
    };

    const originalOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      this.removeEventListener("load", onInvoiceLoad);
      if (invoiceRequest(url)) {
        debug("XHR invoice request", { path: new URL(url, location.href).pathname });
        this.addEventListener("load", onInvoiceLoad);
      }
      return originalOpen.call(this, method, url, ...rest);
    };
    function onInvoiceLoad() {
      debug("XHR invoice response", { status: this.status, responseType: this.responseType });
      if (this.status < 200 || this.status >= 300) return;
      try {
        captureInvoice(this.responseType === "json" ? this.response :
          JSON.parse(this.responseText));
      } catch (error) {
        debug("XHR capture failed", { error: error.name });
      }
    }
  }

  function processVueInvoice(modal) {
    const number = modal.querySelector('[data-cy="invoiceModalNumber"]')
      ?.textContent.match(/Invoice\s*#\s*(\d+)/i)?.[1];
    const lines = invoices.get(number) || [];
    const labels = [...modal.querySelectorAll('[data-cy="invoiceModalClassRow"]')];
    const rowStates = [];
    labels.forEach(label => {
      // Read only Vue's text, excluding any badge left on a recycled row.
      const title = [...label.childNodes]
        .filter(node => node.nodeType !== 8 && !node.classList?.contains(BADGE_CLASS))
        .map(node => node.textContent).join("").trim();
      const matches = lines.filter(line => line.title === title);
      const dates = new Set(matches.map(line => line.date));
      // Titles alone cannot distinguish different sessions of the same class.
      // Omit ambiguous dates rather than attach a date to the wrong session.
      const date = dates.size === 1 ? matches[0].date : null;
      const row = label.closest('[role="row"]');
      if (row) upsertBadgeInItemsCell(row, makeDisplay(fmt(date)), label);
      const chip = label.querySelector("." + BADGE_CLASS);
      rowStates.push({
        matches: matches.length, distinctDates: dates.size,
        hasDate: !!date, hasRow: !!row, hasBadge: !!chip,
        badgeVisible: chip?.getClientRects ? !!chip.getClientRects().length : null,
      });
    });
    debug("invoice render", {
      invoiceNumber: number || null, cached: invoices.has(number),
      cachedClasses: lines.length, visibleClassRows: labels.length, rows: rowStates,
    });
  }

  function processModal(modal, cfg) {
    const table = modal.querySelector(cfg.tableSel);
    if (!table) return;
    cfg.rowSels.forEach(selector => {
      table.querySelectorAll(selector).forEach(row => {
        upsertBadgeInItemsCell(row, makeDisplay(fmt(cfg.getDate(cfg.getLine(row)))));
      });
    });
  }

  let pending = false;
  function schedule() {
    if (pending) return;
    pending = true;
    setTimeout(() => {
      pending = false;
      Object.values(MODALS).forEach(cfg => {
        if (!cfg.enabled) return;
        const modal = document.querySelector(cfg.modalSel);
        if (cfg === MODALS.invoice) debug("invoice modal", { found: !!modal });
        if (!modal) return;
        processModal(modal, cfg);
        if (cfg === MODALS.invoice) processVueInvoice(modal);
      });
    }, 0);
  }

  // One observer also handles modals mounted after startup and recycled grid rows.
  const observer = new MutationObserver(mutations => {
    if (mutations.some(mutation => {
      const target = mutation.target.nodeType === 1 ?
        mutation.target : mutation.target.parentElement;
      if (target?.closest("." + BADGE_CLASS)) return false;
      const changed = [...mutation.addedNodes, ...mutation.removedNodes];
      if (mutation.type === "childList" && changed.length && changed.every(
        node => node.nodeType === 1 && node.classList.contains(BADGE_CLASS)
      )) return false;
      return true;
    })) schedule();
  });
  observer.observe(document, {
    childList: true, subtree: true, characterData: true,
    attributes: true, attributeFilter: ["aria-label", "aria-hidden", "class"],
  });
  schedule();
  log("Start Date Chip v0.3 loaded", {
    debug: DEBUG, fetchHook: !!window.fetch, xhrHook: true,
  });
})();
