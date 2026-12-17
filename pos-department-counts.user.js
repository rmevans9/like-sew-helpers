// ==UserScript==
// @name         LikeSew POS Department Counts
// @namespace    https://creativepursuitsquilting.com/
// @version      1.0.0
// @description  Shows compact department counts: one cut per yardage line, quantity for other products.
// @match        https://*.rainadmin.com/pos-app/*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==

(async () => {
    "use strict";
    window.likeSewCountPreview?.stop();
    window.likeSewDepartmentCounts?.stop();
    // The POS mounts asynchronously and can replace its cart during navigation.
    while (!document.querySelector('[data-cy="tillTable"]') || !window.angular) {
        await new Promise((resolve) => setTimeout(resolve, 500));
    }
    const table = document.querySelector('[data-cy="tillTable"]');
    const response = await fetch("/api/department/all", { credentials: "same-origin", headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`Department request failed: ${response.status}`);
    const body = await response.json();
    if (!Array.isArray(body.data)) throw new Error("Unexpected department response.");
    const departments = new Map(body.data.map((d) => [String(d.department_id), d.title]));
    const style = document.createElement("style");
    style.textContent = `
      .ls-count-preview { box-sizing:border-box; padding:5px 0; color:#666; font:12px/1.4 Arial,sans-serif; }
      .ls-count-preview .ls-count-chips { display:flex; flex-wrap:wrap; gap:6px; }
      .ls-count-preview .ls-count-chip { background:#f5f5f5; border:1px solid #e8e8e8; border-radius:3px; padding:2px 7px; }
      .ls-count-strip { margin:3px 0 7px; }
    `;
    document.head.append(style);
    let timer;
    let stopped = false;
    const panels = [];
    const stop = () => {
        stopped = true;
        clearInterval(timer);
        panels.forEach((p) => p.remove());
        style.remove();
    };
    window.likeSewDepartmentCounts = { stop };
    const strip = document.createElement("section");
    strip.className = "ls-count-preview ls-count-strip";
    strip.setAttribute("aria-label", "Department counts");
    const chips = document.createElement("div");
    chips.className = "ls-count-chips";
    chips.setAttribute("aria-live", "polite");
    strip.append(chips);
    panels.push(strip);
    table.before(strip);
    let previous = "";
    function update() {
        if (stopped) return;
        const currentTable = document.querySelector('[data-cy="tillTable"]');
        if (!currentTable) { strip.remove(); return; }
        if (strip.nextSibling !== currentTable) currentTable.before(strip);
        // Prefer the complete Angular cart array; fall back to rendered item objects.
        let lines;
        for (const element of currentTable ? [currentTable, ...currentTable.querySelectorAll('[data-cy="till-line"], [data-cy="regLineItem"]')] : []) {
            const wrapped = window.angular.element(element);
            for (const scope of [wrapped.scope?.(), wrapped.isolateScope?.()]) {
                if (Array.isArray(scope?.TillService?.till?.lines)) lines = scope.TillService.till.lines;
            }
            if (lines) break;
        }
        const complete = !!lines;
        if (!lines) {
            const seen = new Set();
            lines = [];
            for (const row of currentTable?.querySelectorAll('[data-cy="till-line"], [data-cy="regLineItem"]') || []) {
                const wrapped = window.angular.element(row);
                const item = wrapped.isolateScope?.()?.content || wrapped.scope?.()?.content;
                if (item && !seen.has(item)) { seen.add(item); lines.push(item); }
            }
        }
        const groups = new Map();
        let skipped = 0;
        for (const line of lines) {
            // Cart service lines may wrap their product content.
            const item = line?.content || line;
            if (!item) continue;
            const qty = Number(item.qty);
            if (!item.product_id || !Number.isFinite(qty)) { skipped++; continue; }
            if (qty === 0) continue;
            const yards = /^yards?$/i.test(String(item.qty_per_unit || "").trim());
            const name = departments.get(String(item.department_id)) || "Unassigned department";
            const key = `${name}|${yards ? "cuts" : "items"}`;
            const group = groups.get(key) || { name, unit: yards ? "cuts" : "items", count: 0 };
            group.count += yards ? Math.sign(qty) : qty;
            groups.set(key, group);
        }
        const state = JSON.stringify({ groups: [...groups.values()], complete, skipped });
        if (state === previous) return;
        previous = state;
        for (const node of panels) {
            const chips = node.querySelector(".ls-count-chips");
            chips.replaceChildren();
            for (const group of groups.values()) {
                const chip = document.createElement("span");
                chip.className = "ls-count-chip";
                chip.textContent = `${group.name}: ${Number(group.count.toFixed(4))} ${group.unit}`;
                chips.append(chip);
            }
            node.hidden = !groups.size;

        }
    }
    update();
    timer = setInterval(update, 500);
    console.info("[LikeSew Department Counts] Active.");
})().catch((error) => console.error("[LikeSew Department Counts]", error));
