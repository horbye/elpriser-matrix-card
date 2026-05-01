class ElpriserMatrixCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = {};
    this._hass = null;
    this._selectedCells = new Set();
    this._selectedRows = new Set();
    this._selectedCols = new Set();
  }

  setConfig(config) {
    if (!config.entity) {
      throw new Error("Du skal angive entity, fx sensor.elpriser_matrix_view");
    }
    this._config = {
      title: "Elpriser Matrix",
      ...config,
    };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  getCardSize() {
    return 8;
  }

  _cellKey(r, c) {
    return `${r}:${c}`;
  }

  _toggleCell(r, c) {
    const key = this._cellKey(r, c);
    if (this._selectedCells.has(key)) {
      this._selectedCells.delete(key);
    } else {
      this._selectedCells.add(key);
    }
    this._render();
  }

  _toggleRow(r) {
    if (this._selectedRows.has(r)) {
      this._selectedRows.delete(r);
    } else {
      this._selectedRows.add(r);
    }
    this._render();
  }

  _toggleCol(c) {
    if (this._selectedCols.has(c)) {
      this._selectedCols.delete(c);
    } else {
      this._selectedCols.add(c);
    }
    this._render();
  }

  _safeArray(value) {
    return Array.isArray(value) ? value : [];
  }

  _weekdayLabel(dateStr) {
    const map = ["sø", "ma", "ti", "on", "to", "fr", "lø"];
    const d = new Date(dateStr + "T00:00:00");
    return map[d.getDay()] ?? "";
  }

  _todayStr() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  _currentRowLabel() {
    const now = new Date();
    const h = now.getHours();
    const next = (h + 1) % 24;
    return `${String(h).padStart(2, "0")}-${String(next).padStart(2, "0")}`;
  }

  _fmtPrice(v) {
    return Number(v).toFixed(2).replace(".", ",");
  }

  _hasAnySelection() {
    return (
      this._selectedCells.size > 0 ||
      this._selectedRows.size > 0 ||
      this._selectedCols.size > 0
    );
  }

  _isSelected(r, c) {
    return (
      this._selectedCells.has(this._cellKey(r, c)) ||
      this._selectedRows.has(r) ||
      this._selectedCols.has(c)
    );
  }

  _minPrice(rows) {
    let min = Infinity;
    for (const row of rows) {
      const values = row?.values || [];
      const priceList = Array.isArray(values) ? values : Object.values(values);
      for (const p of priceList) {
        const price = (p && typeof p === 'object') ? p.price : p;
        if (typeof price === "number" && price < min) {
          min = price;
        }
      }
    }
    return Number.isFinite(min) ? min : null;
  }

  _getPriceRange(rows) {
    let min = Infinity;
    let max = -Infinity;

    for (const row of rows) {
      const values = row?.values || [];
      const priceList = Array.isArray(values) ? values : Object.values(values);
      for (const p of priceList) {
        const price = (p && typeof p === 'object') ? p.price : p;
        if (typeof price === "number") {
          if (price < min) min = price;
          if (price > max) max = price;
        }
      }
    }

    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      return { min: 0, max: 1 };
    }
    return { min, max };
  }

  _colorFromPrice(price, min, max) {
    if (!Number.isFinite(price)) {
      return { bg: "transparent", fg: "var(--primary-text-color)" };
    }
    if (max <= min) {
      return { bg: "#1f8f2e", fg: "#2F2F2F" };
    }
    const t = Math.max(0, Math.min(1, (price - min) / (max - min)));
    const stops = [
      { t: 0.0, color: [20, 122, 34] },
      { t: 0.5, color: [220, 190, 20] },
      { t: 1.0, color: [210, 30, 30] }
    ];
    let a = stops[0];
    let b = stops[1];
    if (t > 0.5) { a = stops[1]; b = stops[2]; }
    const localT = (t - a.t) / (b.t - a.t);
    const r = Math.round(a.color[0] + (b.color[0] - a.color[0]) * localT);
    const g = Math.round(a.color[1] + (b.color[1] - a.color[1]) * localT);
    const bl = Math.round(a.color[2] + (b.color[2] - a.color[2]) * localT);
    return { bg: `rgb(${r}, ${g}, ${bl})`, fg: "#2F2F2F" };
  }

  _fmtDateTime(value) {
    if (!value) return "ukendt";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    const dd = String(d.getDate()).padStart(2, "0");
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const yyyy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2, "0");
    const mi = String(d.getMinutes()).padStart(2, "0");
    return `${dd}-${mm}-${yyyy} ${hh}:${mi}`;
  }  

  _render() {
    if (!this.shadowRoot) return;
    const hass = this._hass;
    const config = this._config || {};
    const entityId = config.entity;

    if (!hass || !entityId) {
      this.shadowRoot.innerHTML = `<ha-card><div class="pad">Waiting for data...</div></ha-card>`;
      return;
    }

    const stateObj = hass.states[entityId];
    if (!stateObj) {
      this.shadowRoot.innerHTML = `<ha-card><div class="pad">Entity not found: <b>${entityId}</b></div></ha-card>`;
      return;
    }

    const allDays = this._safeArray(stateObj.attributes.days);
    const today = this._todayStr();
    const todayIdx = allDays.indexOf(today);
    
    let days;
    if (todayIdx !== -1) {
      days = allDays.slice(Math.max(0, todayIdx - 5), todayIdx + 3);
    } else {
      days = allDays.slice(-(config.display_days || 8));
    }

    const rows = this._safeArray(stateObj.attributes.rows);
    const currentRow = this._currentRowLabel();
    const minPrice = this._minPrice(rows);
    const { min: minPriceAll, max: maxPriceAll } = this._getPriceRange(rows);
    const hasSelection = this._hasAnySelection();

    // Check data age (25 hour rule)
    const lastUpdateStr = stateObj.last_updated;
    const lastUpdateDate = new Date(lastUpdateStr);
    const hoursOld = (new Date() - lastUpdateDate) / 3600000;
    const isOld = hoursOld > 25;

    const titleHtml = config.title ? `<div class="title">${config.title}</div>` : "";

    const headDayCols = days.map((d, i) => {
      const label = String(Number(d.slice(8, 10))); 
      const selected = this._selectedCols.has(i);
      return `<th class="headcell selectable ${selected ? "selectedhead" : ""}" data-col="${i}">${label}</th>`;
    }).join("");

    const headWeekCols = days.map((d, i) => {
      const selected = this._selectedCols.has(i);
      return `<th class="headcell selectable ${selected ? "selectedhead" : ""}" data-col="${i}">${this._weekdayLabel(d)}</th>`;
    }).join("");

    const bodyRows = rows.map((row, rIdx) => {
      const timeLabel = row.time ?? "";
      const rowHeadSelected = this._selectedRows.has(rIdx);
      const valueMap = row?.values || {};

      const cells = days.map((day, cIdx) => {
        const cellRaw = Array.isArray(valueMap) ? valueMap[allDays.indexOf(day)] : valueMap[day];
        const cell = (cellRaw && typeof cellRaw === 'object') ? cellRaw.price : cellRaw;
        
        const selected = this._isSelected(rIdx, cIdx);
        const faded = hasSelection && !selected;
        const isNowHour = timeLabel === currentRow;
        const isToday = day === today;
        const isNowCell = isToday && isNowHour;

        if (typeof cell !== "number") {
          return `<td class="price empty ${faded ? "faded" : ""}"></td>`;
        }

        const { bg, fg } = this._colorFromPrice(cell, minPriceAll, maxPriceAll);
        const isMin = minPrice !== null && cell === minPrice;

        const style = [
          `background:${bg}`,
          `color:${isNowCell ? "#FFFFFF" : fg}`,
          isMin ? "font-weight:900" : "font-weight:400",
          isMin ? "font-style:italic" : "font-style:normal",
          selected ? "filter:brightness(0.88)" : "",
          isNowCell ? "box-shadow: inset 0 0 0 2px #FFFFFF" : "", 
          "z-index: 1",
          isNowCell ? "position: relative" : "",
        ].filter(Boolean).join(";");

        return `
          <td
            class="price ${faded ? "faded" : ""} ${selected ? "selected" : ""}"
            style="${style}"
            data-r="${rIdx}"
            data-c="${cIdx}"
            title="${day || ""} ${timeLabel} - ${this._fmtPrice(cell)}"
          >${this._fmtPrice(cell)}</td>
        `;
      }).join("");

      return `<tr><td class="timecol selectable ${rowHeadSelected ? "selectedhead" : ""}" data-row="${rIdx}">${timeLabel}</td>${cells}</tr>`;
    }).join("");

    this.shadowRoot.innerHTML = `
      <style>
        :host { display:block; }
        ha-card { overflow:hidden; }
        .wrap { padding:4px; }
        .title { padding:8px 10px 2px 10px; font-size:1.1rem; font-weight:600; color:var(--primary-text-color); }
        table { width: 100%; border-collapse: separate; border-spacing: 0; text-align: center; font-size: 15px; line-height: 1.15; }
        th, td { box-sizing:border-box; }
        .headleft, .timecol { text-align:left; background:var(--card-background-color); color:var(--primary-text-color); white-space:nowrap; }
        .headleft, .headcell { padding: 3px 5px; font-weight: 500; border-right: 1px solid rgba(0, 0, 0, 0.55); border-bottom: 1px solid rgba(0, 0, 0, 0.55); }
        .headcell { color:var(--primary-text-color); }
        .timecol { padding: 4px 5px; font-weight: 500; border-right: 1px solid rgba(0, 0, 0, 0.55); border-bottom: 1px solid rgba(0, 0, 0, 0.55); }
        .price { padding: 4px 6px; cursor: pointer; user-select: none; transition: filter 120ms ease, opacity 120ms ease; border-right: 1px solid rgba(0, 0, 0, 0.55); border-bottom: 1px solid rgba(0, 0, 0, 0.55); }
        .price:hover { filter: brightness(0.92); }
        .price.faded { opacity: 0.30; }
        .price.empty { background: transparent; border-right: 1px solid rgba(0, 0, 0, 0.55); border-bottom: 1px solid rgba(0, 0, 0, 0.55); }
        .selectable { cursor: pointer; }
        .selectedhead { background: rgba(255,255,255,0.03); }
        .hint { padding:6px 10px 10px 10px; color:var(--secondary-text-color); font-size:0.85rem; }
        .last-update-text {
          color: ${isOld ? '#ff4444' : 'var(--secondary-text-color)'};
          font-weight: ${isOld ? 'bold' : 'normal'};
        }
      </style>
      <ha-card>
        ${titleHtml}
        <div class="wrap">
          <table>
            <thead>
              <tr><th class="headleft">Dag</th>${headDayCols}</tr>
              <tr><th class="headleft">Time</th>${headWeekCols}</tr>
            </thead>
            <tbody>${bodyRows}</tbody>
          </table>
        </div>
        <div class="footer">
          <div class="hint">
            Last update: <span class="last-update-text">${this._fmtDateTime(lastUpdateStr)}</span>
            ${isOld ? ' (GAMMEL DATA!)' : ''}
          </div>
        </div>
      </ha-card>
    `;

    this.shadowRoot.querySelectorAll("td.price").forEach((td) => {
      if (td.classList.contains("empty")) return;
      td.addEventListener("click", () => this._toggleCell(Number(td.dataset.r), Number(td.dataset.c)));
    });
    this.shadowRoot.querySelectorAll("[data-row]").forEach((el) => {
      el.addEventListener("click", () => this._toggleRow(Number(el.dataset.row)));
    });
    this.shadowRoot.querySelectorAll("[data-col]").forEach((el) => {
      el.addEventListener("click", () => this._toggleCol(Number(el.dataset.col)));
    });
  }  
}

customElements.define("elpriser-matrix-card", ElpriserMatrixCard);