(() => {
  "use strict";

  const STORAGE_KEY = "kpss_2026_3_user_data_v1";

  const state = {
    isStaticMode: false,
    positions: [],
    positionsByOsym: new Map(),
    metadata: null,
    userData: {
      favorites: [],
      preferences: [],
      scores: {},
      position_notes: {},
      preset_labels: ["2025", "2024", "2023", "2022", "2021", "2025/4", "2024/5", "2024/3"],
    },
    activeTab: "all", // 'all' | 'favorites' | 'preferences'
    showAnalytics: true,
    filters: {
      search: "",
      unvanlar: new Set(),
      iller: new Set(),
      nitelikler: new Set(),
      teskilat: "",
      onlyFav: false,
      onlyPref: false,
      onlyScored: false,
      descMode: "", // '' | 'has' | 'none'
      sortBy: "osym_asc",
    },
    filteredPositions: [],
    page: 1,
    pageSize: 50,
    openEditorOsym: null,
    openPrefEditorOsym: null,
    saveTimer: null,
    searchTimer: null,
    dragSrcIndex: null,
  };

  // ---------- Helpers ----------
  function trLower(str) {
    return (str || "").toLocaleLowerCase("tr-TR");
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatNumber(n) {
    return Number(n || 0).toLocaleString("tr-TR");
  }

  function parseScoreNumber(val) {
    if (val === null || val === undefined) return null;
    const cleaned = String(val).trim().replace(",", ".");
    if (!cleaned) return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }

  function labelNumericKey(lbl) {
    const m = String(lbl || "").trim().match(/^(\d{4})(?:[/.-](\d+))?/);
    if (!m) return -1;
    return Number(m[1]) * 100 + (m[2] ? Number(m[2]) : 99);
  }

  function getLatestNumericScore(osym) {
    const list = state.userData.scores[osym];
    if (!list || !list.length) return null;
    const sorted = [...list].sort((a, b) => {
      const ka = labelNumericKey(a.label);
      const kb = labelNumericKey(b.label);
      if (ka !== kb) return kb - ka;
      return String(b.label || "").localeCompare(String(a.label || ""), "tr");
    });
    for (const item of sorted) {
      const n = parseScoreNumber(item.score);
      if (n !== null) return n;
    }
    return null;
  }

  function showToast(msg, type = "info") {
    const container = document.getElementById("toastContainer");
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3200);
  }

  function setSaveStatus(statusText, isSaving = false) {
    const pill = document.getElementById("saveStatus");
    pill.textContent = statusText;
    pill.classList.toggle("saving", isSaving);
  }

  function scheduleSave(immediate = false) {
    setSaveStatus("Kaydediliyor...", true);
    if (state.saveTimer) clearTimeout(state.saveTimer);
    if (immediate) {
      persistUserData();
    } else {
      state.saveTimer = setTimeout(persistUserData, 300);
    }
  }

  function sanitizeUserData(data) {
    const clean = {
      favorites: [],
      preferences: [],
      scores: data && typeof data.scores === "object" && data.scores ? data.scores : {},
      position_notes: data && typeof data.position_notes === "object" && data.position_notes ? data.position_notes : {},
      preset_labels: Array.isArray(data?.preset_labels) && data.preset_labels.length
        ? data.preset_labels
        : ["2025/5", "2025/4", "2024/5", "2023/5", "2022/11", "2022/5", "2025", "2024", "2023", "2022", "2021"],
      updated_at: new Date().toISOString(),
    };
    const seenFav = new Set();
    for (const code of Array.isArray(data?.favorites) ? data.favorites : []) {
      if (state.positionsByOsym.has(code) && !seenFav.has(code)) {
        seenFav.add(code);
        clean.favorites.push(code);
      }
    }
    const seenPref = new Set();
    for (const code of Array.isArray(data?.preferences) ? data.preferences : []) {
      if (state.positionsByOsym.has(code) && !seenPref.has(code)) {
        seenPref.add(code);
        clean.preferences.push(code);
        if (clean.preferences.length >= 30) break;
      }
    }
    return clean;
  }

  async function persistUserData() {
    state.userData = sanitizeUserData(state.userData);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.userData));
    } catch (_) {}

    if (state.isStaticMode) {
      setSaveStatus("Tarayıcıda Kaydedildi ✓", false);
      return;
    }

    try {
      const res = await fetch("./api/user-data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(state.userData),
      });
      const json = await res.json();
      if (json.ok) {
        state.userData = json.data;
        setSaveStatus("Kaydedildi ✓", false);
      } else {
        setSaveStatus("Kayıt hatası!", true);
        showToast("Kayıt sırasında hata: " + (json.error || ""), "error");
      }
    } catch (err) {
      setSaveStatus("Tarayıcıda Kaydedildi ✓", false);
    }
  }

  function genBoxId() {
    return "s_" + Math.random().toString(36).slice(2, 10);
  }

  // ---------- Multi-Select Component ----------
  class MultiSelect {
    constructor(containerEl, placeholder, options, selectedSet, onChange) {
      this.container = containerEl;
      this.placeholder = placeholder;
      this.options = options; // [{ value, label, count }]
      this.selectedSet = selectedSet;
      this.onChange = onChange;
      this.isOpen = false;
      this.searchTerm = "";
      this.render();
      this.bindGlobalClose();
    }

    setOptions(options) {
      this.options = options;
      this.renderTrigger();
      if (this.isOpen) this.renderList();
    }

    render() {
      this.container.innerHTML = `
        <button type="button" class="ms-trigger">
          <span class="ms-trigger-text">${escapeHtml(this.placeholder)}</span>
          <span>▾</span>
        </button>
        <div class="ms-dropdown hidden">
          <input type="text" class="ms-search" placeholder="Listede ara...">
          <div class="ms-actions">
            <button type="button" data-ms-action="all">Görüneni Seç</button>
            <button type="button" data-ms-action="clear">Temizle</button>
          </div>
          <div class="ms-list"></div>
        </div>
      `;
      this.triggerBtn = this.container.querySelector(".ms-trigger");
      this.triggerText = this.container.querySelector(".ms-trigger-text");
      this.dropdownEl = this.container.querySelector(".ms-dropdown");
      this.searchInput = this.container.querySelector(".ms-search");
      this.listEl = this.container.querySelector(".ms-list");

      this.triggerBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const willOpen = this.dropdownEl.classList.contains("hidden");
        document.querySelectorAll(".ms-dropdown").forEach((d) => d.classList.add("hidden"));
        if (willOpen) {
          this.isOpen = true;
          this.dropdownEl.classList.remove("hidden");
          this.renderList();
          this.searchInput.focus();
        } else {
          this.isOpen = false;
        }
      });

      this.dropdownEl.addEventListener("click", (e) => e.stopPropagation());

      this.searchInput.addEventListener("input", () => {
        this.searchTerm = trLower(this.searchInput.value.trim());
        this.renderList();
      });

      this.container.querySelector('[data-ms-action="clear"]').addEventListener("click", () => {
        this.selectedSet.clear();
        this.renderTrigger();
        this.renderList();
        this.onChange();
      });

      this.container.querySelector('[data-ms-action="all"]').addEventListener("click", () => {
        this.getVisibleOptions().forEach((o) => this.selectedSet.add(o.value));
        this.renderTrigger();
        this.renderList();
        this.onChange();
      });

      this.renderTrigger();
    }

    bindGlobalClose() {
      document.addEventListener("click", () => {
        if (this.isOpen) {
          this.isOpen = false;
          this.dropdownEl.classList.add("hidden");
        }
      });
    }

    getVisibleOptions() {
      if (!this.searchTerm) return this.options;
      return this.options.filter((o) => trLower(o.label).includes(this.searchTerm));
    }

    renderTrigger() {
      const cnt = this.selectedSet.size;
      if (cnt === 0) {
        this.triggerText.textContent = this.placeholder;
        this.triggerBtn.classList.remove("has-value");
      } else if (cnt === 1) {
        const only = [...this.selectedSet][0];
        this.triggerText.textContent = only;
        this.triggerBtn.classList.add("has-value");
      } else {
        this.triggerText.textContent = `${cnt} seçili`;
        this.triggerBtn.classList.add("has-value");
      }
    }

    renderList() {
      const visible = this.getVisibleOptions();
      if (!visible.length) {
        this.listEl.innerHTML = `<div class="ms-option" style="color:#64748b">Sonuç bulunamadı</div>`;
        return;
      }
      this.listEl.innerHTML = visible
        .map((opt) => {
          const checked = this.selectedSet.has(opt.value) ? "checked" : "";
          return `
            <div class="ms-option">
              <label>
                <input type="checkbox" value="${escapeHtml(opt.value)}" ${checked}>
                <span>${escapeHtml(opt.label)}</span>
              </label>
              <span class="ms-count">${opt.count}</span>
            </div>
          `;
        })
        .join("");

      this.listEl.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
        cb.addEventListener("change", () => {
          if (cb.checked) this.selectedSet.add(cb.value);
          else this.selectedSet.delete(cb.value);
          this.renderTrigger();
          this.onChange();
        });
      });
    }
  }

  let msUnvan, msIl, msNitelik;

  async function fetchJsonSafe(url) {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ct = res.headers.get("content-type") || "";
    if (!ct.includes("application/json")) {
      // GitHub Pages or static server might still serve .json without explicit header, verify parse
      const txt = await res.text();
      return JSON.parse(txt);
    }
    return await res.json();
  }

  function computeMetadataFromPositions(positions) {
    const iller = [...new Set(positions.map((p) => p.il_adi))].sort((a, b) => a.localeCompare(b, "tr"));
    const unvanlar = [...new Set(positions.map((p) => p.pozisyon_unvani))].sort((a, b) => a.localeCompare(b, "tr"));
    const teskilatlar = [...new Set(positions.map((p) => p.teskilat))].sort((a, b) => a.localeCompare(b, "tr"));
    const nitelikler = [...new Set(positions.flatMap((p) => p.nitelikler || []))].sort();
    return {
      total_positions: positions.length,
      total_quota: positions.reduce((s, p) => s + (p.pozisyon_sayisi || 0), 0),
      iller,
      unvanlar,
      teskilatlar,
      nitelikler,
    };
  }

  // ---------- Initialization ----------
  async function init() {
    try {
      let positions = [];
      let metadata = null;
      let userPayload = null;

      try {
        const [posPayload, apiUser] = await Promise.all([
          fetchJsonSafe("./api/positions"),
          fetchJsonSafe("./api/user-data"),
        ]);
        if (!posPayload || !Array.isArray(posPayload.positions)) {
          throw new Error("Invalid API payload");
        }
        state.isStaticMode = false;
        positions = posPayload.positions;
        metadata = posPayload.metadata;
        userPayload = apiUser;
      } catch (_) {
        // Static mode (GitHub Pages / Firebase Hosting / static server)
        state.isStaticMode = true;
        positions = await fetchJsonSafe("./data/positions.json");
        metadata = computeMetadataFromPositions(positions);

        let localSaved = null;
        try {
          const rawLocal = localStorage.getItem(STORAGE_KEY);
          if (rawLocal) localSaved = JSON.parse(rawLocal);
        } catch (_) {}

        if (localSaved && typeof localSaved === "object") {
          userPayload = localSaved;
        } else {
          try {
            userPayload = await fetchJsonSafe("./data/user_data.json");
          } catch (seedErr) {
            console.warn("Seed user_data.json okunamadı:", seedErr);
            userPayload = {};
          }
        }
      }

      state.positions = positions;
      state.metadata = metadata;
      state.positions.forEach((p) => {
        p._searchBlob = trLower(
          `${p.osym_kodu} ${p.sb_kodu} ${p.kurum_adi} ${p.pozisyon_unvani} ${p.il_adi} ${p.teskilat} ${p.nitelikler.join(" ")} ${p.aciklamalar}`
        );
        state.positionsByOsym.set(p.osym_kodu, p);
      });

      state.userData = sanitizeUserData({
        ...state.userData,
        ...(userPayload || {}),
      });

      if (state.isStaticMode) {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(state.userData));
        } catch (_) {}
        const backupDesc = document.getElementById("backupDescText");
        if (backupDesc) {
          backupDesc.textContent = "GitHub üzerindeki varsayılan taban puanlar otomatik yüklendi. Bu cihazda yaptığınız favori, 30 tercih ve puan değişiklikleri tarayıcınıza kaydedilir; JSON yedeği ile başka cihaza aktarabilirsiniz.";
        }
      }

      initMultiSelects();
      bindEvents();
      applyFiltersAndRender();
      setSaveStatus(state.isStaticMode ? "Tarayıcı Modu ✓" : "Senkronize ✓", false);
    } catch (err) {
      console.error(err);
      showToast("Veriler yüklenirken hata oluştu.", "error");
    }
  }

  function buildFilterOptions() {
    const unvanCounts = new Map();
    const ilCounts = new Map();
    const nitCounts = new Map();

    for (const p of state.positions) {
      unvanCounts.set(p.pozisyon_unvani, (unvanCounts.get(p.pozisyon_unvani) || 0) + 1);
      ilCounts.set(p.il_adi, (ilCounts.get(p.il_adi) || 0) + 1);
      for (const n of p.nitelikler) {
        nitCounts.set(n, (nitCounts.get(n) || 0) + 1);
      }
    }

    const unvanOpts = (state.metadata.unvanlar || []).map((u) => ({
      value: u,
      label: u,
      count: `${unvanCounts.get(u) || 0}`,
    }));
    const ilOpts = (state.metadata.iller || []).map((il) => ({
      value: il,
      label: il,
      count: `${ilCounts.get(il) || 0}`,
    }));
    const nitOpts = (state.metadata.nitelikler || []).map((n) => ({
      value: n,
      label: n,
      count: `${nitCounts.get(n) || 0}`,
    }));

    return { unvanOpts, ilOpts, nitOpts };
  }

  function initMultiSelects() {
    const { unvanOpts, ilOpts, nitOpts } = buildFilterOptions();
    msUnvan = new MultiSelect(
      document.getElementById("msUnvan"),
      "Tüm Ünvanlar",
      unvanOpts,
      state.filters.unvanlar,
      () => {
        state.page = 1;
        applyFiltersAndRender();
      }
    );
    msIl = new MultiSelect(
      document.getElementById("msIl"),
      "Tüm İller",
      ilOpts,
      state.filters.iller,
      () => {
        state.page = 1;
        applyFiltersAndRender();
      }
    );
    msNitelik = new MultiSelect(
      document.getElementById("msNitelik"),
      "Tüm Nitelikler",
      nitOpts,
      state.filters.nitelikler,
      () => {
        state.page = 1;
        applyFiltersAndRender();
      }
    );
  }

  // ---------- Event Binding ----------
  function bindEvents() {
    // Tabs
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });
    document.querySelectorAll("[data-jump-tab]").forEach((card) => {
      card.addEventListener("click", () => switchTab(card.dataset.jumpTab));
    });

    // Analytics toggle
    const btnAnalytics = document.getElementById("btnToggleAnalytics");
    btnAnalytics.addEventListener("click", () => {
      state.showAnalytics = !state.showAnalytics;
      document.getElementById("analyticsSection").classList.toggle("hidden", !state.showAnalytics);
      btnAnalytics.textContent = state.showAnalytics
        ? "📊 Görsel Dağılımı Gizle"
        : "📊 Görsel Dağılımı Göster";
    });

    // Search
    const searchInput = document.getElementById("searchInput");
    const btnClearSearch = document.getElementById("btnClearSearch");
    searchInput.addEventListener("input", () => {
      btnClearSearch.classList.toggle("hidden", !searchInput.value);
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(() => {
        state.filters.search = searchInput.value.trim();
        state.page = 1;
        applyFiltersAndRender();
      }, 150);
    });
    btnClearSearch.addEventListener("click", () => {
      clearTimeout(state.searchTimer);
      searchInput.value = "";
      btnClearSearch.classList.add("hidden");
      state.filters.search = "";
      state.page = 1;
      applyFiltersAndRender();
    });

    // Selects
    document.getElementById("teskilatSelect").addEventListener("change", (e) => {
      state.filters.teskilat = e.target.value;
      state.page = 1;
      applyFiltersAndRender();
    });
    document.getElementById("sortSelect").addEventListener("change", (e) => {
      state.filters.sortBy = e.target.value;
      state.page = 1;
      applyFiltersAndRender();
    });

    // Quick toggle pills
    document.getElementById("pillOnlyFav").addEventListener("click", () => {
      state.filters.onlyFav = !state.filters.onlyFav;
      state.page = 1;
      applyFiltersAndRender();
    });
    document.getElementById("pillOnlyPref").addEventListener("click", () => {
      state.filters.onlyPref = !state.filters.onlyPref;
      state.page = 1;
      applyFiltersAndRender();
    });
    document.getElementById("pillOnlyScored").addEventListener("click", () => {
      state.filters.onlyScored = !state.filters.onlyScored;
      state.page = 1;
      applyFiltersAndRender();
    });
    document.getElementById("pillHasDesc").addEventListener("click", () => {
      state.filters.descMode = state.filters.descMode === "has" ? "" : "has";
      state.page = 1;
      applyFiltersAndRender();
    });
    document.getElementById("pillNoDesc").addEventListener("click", () => {
      state.filters.descMode = state.filters.descMode === "none" ? "" : "none";
      state.page = 1;
      applyFiltersAndRender();
    });

    document.getElementById("btnResetFilters").addEventListener("click", resetAllFilters);

    // Pagination
    document.getElementById("pageSizeSelect").addEventListener("change", (e) => {
      state.pageSize = Number(e.target.value) || 50;
      state.page = 1;
      renderTable();
    });
    const prevPage = () => {
      if (state.page > 1) {
        state.page--;
        renderTable();
        window.scrollTo({ top: 180, behavior: "smooth" });
      }
    };
    const nextPage = () => {
      const totalPages = Math.max(1, Math.ceil(state.filteredPositions.length / state.pageSize));
      if (state.page < totalPages) {
        state.page++;
        renderTable();
        window.scrollTo({ top: 180, behavior: "smooth" });
      }
    };
    document.getElementById("btnPrevPage").addEventListener("click", prevPage);
    document.getElementById("btnPrevPageBottom").addEventListener("click", prevPage);
    document.getElementById("btnNextPage").addEventListener("click", nextPage);
    document.getElementById("btnNextPageBottom").addEventListener("click", nextPage);

    // Drawer
    const drawer = document.getElementById("prefDrawer");
    const closeDrawer = () => drawer.classList.add("hidden");
    document.getElementById("btnToggleDrawer").addEventListener("click", () => {
      renderDrawer();
      drawer.classList.remove("hidden");
    });
    document.getElementById("btnCloseDrawer").addEventListener("click", closeDrawer);
    document.getElementById("drawerBackdrop").addEventListener("click", closeDrawer);
    document.getElementById("btnDrawerGoTab").addEventListener("click", () => {
      closeDrawer();
      switchTab("preferences");
    });

    // Clear preferences
    document.getElementById("btnClearPrefs").addEventListener("click", () => {
      if (!state.userData.preferences.length) return;
      if (confirm("30 tercih listenizdeki tüm pozisyonları temizlemek istediğinize emin misiniz?")) {
        state.userData.preferences = [];
        scheduleSave(true);
        applyFiltersAndRender();
        showToast("Tercih listesi temizlendi.");
      }
    });

    // Modals close
    document.querySelectorAll("[data-close-modal]").forEach((el) => {
      el.addEventListener("click", () => {
        document.getElementById(el.dataset.closeModal).classList.add("hidden");
      });
    });

    // Export modal
    document.getElementById("btnOpenExport").addEventListener("click", openExportModal);
    document.getElementById("btnPrefExportExcel").addEventListener("click", () => triggerExport("excel", "preferences"));
    document.getElementById("btnPrefExportPdf").addEventListener("click", () => triggerExport("pdf", "preferences"));

    document.querySelectorAll('input[name="exportScope"]').forEach((r) => {
      r.addEventListener("change", updateExportWarning);
    });

    document.getElementById("btnDoExportExcel").addEventListener("click", () => {
      const scope = document.querySelector('input[name="exportScope"]:checked').value;
      triggerExport("excel", scope);
    });
    document.getElementById("btnDoExportPdf").addEventListener("click", () => {
      const scope = document.querySelector('input[name="exportScope"]:checked').value;
      triggerExport("pdf", scope);
    });
    document.getElementById("btnDoPrintHtml").addEventListener("click", () => {
      const scope = document.querySelector('input[name="exportScope"]:checked').value;
      triggerPrintHtml(scope);
    });

    // Backup modal
    document.getElementById("btnOpenBackup").addEventListener("click", () => {
      renderPresetLabelsEditor();
      document.getElementById("backupModal").classList.remove("hidden");
    });
    document.getElementById("btnDownloadJson").addEventListener("click", downloadJsonBackup);
    document.getElementById("inputUploadJson").addEventListener("change", handleJsonRestore);
    document.getElementById("btnResetToRepoSeed").addEventListener("click", resetToRepoSeed);
    document.getElementById("btnAddPreset").addEventListener("click", addPresetLabel);
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll(".tab-btn").forEach((b) => {
      const isAct = b.dataset.tab === tabName;
      b.classList.toggle("active", isAct);
      b.setAttribute("aria-selected", isAct ? "true" : "false");
    });

    const isPref = tabName === "preferences";
    document.getElementById("filterSection").classList.toggle("hidden", isPref);
    document.getElementById("analyticsSection").classList.toggle("hidden", isPref || !state.showAnalytics);
    document.getElementById("tableSection").classList.toggle("hidden", isPref);
    document.getElementById("preferencesSection").classList.toggle("hidden", !isPref);
    document.getElementById("btnToggleAnalytics").classList.toggle("hidden", isPref);

    state.page = 1;
    applyFiltersAndRender();
  }

  function resetAllFilters() {
    clearTimeout(state.searchTimer);
    state.filters.search = "";
    document.getElementById("searchInput").value = "";
    document.getElementById("btnClearSearch").classList.add("hidden");
    state.filters.unvanlar.clear();
    state.filters.iller.clear();
    state.filters.nitelikler.clear();
    state.filters.teskilat = "";
    document.getElementById("teskilatSelect").value = "";
    state.filters.onlyFav = false;
    state.filters.onlyPref = false;
    state.filters.onlyScored = false;
    state.filters.descMode = "";
    msUnvan.renderTrigger();
    msIl.renderTrigger();
    msNitelik.renderTrigger();
    if (msUnvan.isOpen) msUnvan.renderList();
    if (msIl.isOpen) msIl.renderList();
    if (msNitelik.isOpen) msNitelik.renderList();
    state.page = 1;
    applyFiltersAndRender();
  }

  // ---------- Filtering & Sorting ----------
  function applyFiltersAndRender() {
    const favSet = new Set(state.userData.favorites);
    const prefSet = new Set(state.userData.preferences);
    const scoresMap = state.userData.scores;
    const notesMap = state.userData.position_notes;

    const searchTerms = trLower(state.filters.search)
      .split(/\s+/)
      .filter(Boolean);

    const list = [];
    for (const p of state.positions) {
      if (state.activeTab === "favorites" && !favSet.has(p.osym_kodu)) continue;
      if (state.filters.onlyFav && !favSet.has(p.osym_kodu)) continue;
      if (state.filters.onlyPref && !prefSet.has(p.osym_kodu)) continue;
      if (state.filters.onlyScored) {
        const hasScores = (scoresMap[p.osym_kodu] || []).length > 0;
        const hasNote = Boolean((notesMap[p.osym_kodu] || "").trim());
        if (!hasScores && !hasNote) continue;
      }
      if (state.filters.unvanlar.size > 0 && !state.filters.unvanlar.has(p.pozisyon_unvani)) continue;
      if (state.filters.iller.size > 0 && !state.filters.iller.has(p.il_adi)) continue;
      if (state.filters.nitelikler.size > 0) {
        const hasNit = p.nitelikler.some((n) => state.filters.nitelikler.has(n));
        if (!hasNit) continue;
      }
      if (state.filters.teskilat && p.teskilat !== state.filters.teskilat) continue;
      if (state.filters.descMode === "has" && !p.aciklamalar) continue;
      if (state.filters.descMode === "none" && p.aciklamalar) continue;
      if (searchTerms.length > 0) {
        let allMatch = true;
        for (const t of searchTerms) {
          if (!p._searchBlob.includes(t)) {
            allMatch = false;
            break;
          }
        }
        if (!allMatch) continue;
      }
      list.push(p);
    }

    // Sort
    const sortBy = state.filters.sortBy;
    list.sort((a, b) => {
      if (sortBy === "osym_asc") return a.osym_kodu.localeCompare(b.osym_kodu);
      if (sortBy === "il_asc") return a.il_adi.localeCompare(b.il_adi, "tr") || a.kurum_adi.localeCompare(b.kurum_adi, "tr");
      if (sortBy === "il_desc") return b.il_adi.localeCompare(a.il_adi, "tr");
      if (sortBy === "unvan_asc") return a.pozisyon_unvani.localeCompare(b.pozisyon_unvani, "tr") || a.il_adi.localeCompare(b.il_adi, "tr");
      if (sortBy === "quota_desc") return b.pozisyon_sayisi - a.pozisyon_sayisi;
      if (sortBy === "quota_asc") return a.pozisyon_sayisi - b.pozisyon_sayisi;
      if (sortBy === "score_desc" || sortBy === "score_asc") {
        const sa = getLatestNumericScore(a.osym_kodu);
        const sb = getLatestNumericScore(b.osym_kodu);
        if (sa === null && sb === null) return 0;
        if (sa === null) return 1;
        if (sb === null) return -1;
        return sortBy === "score_desc" ? sb - sa : sa - sb;
      }
      return 0;
    });

    state.filteredPositions = list;

    updateKPIs();
    updateQuickPillsUI();
    renderActiveFilterChips();
    if (state.activeTab !== "preferences") {
      if (state.showAnalytics) renderAnalytics();
      renderTable();
    } else {
      renderPreferencesTab();
    }
    if (!document.getElementById("prefDrawer").classList.contains("hidden")) {
      renderDrawer();
    }
  }

  function updateKPIs() {
    const filteredQuota = state.filteredPositions.reduce((s, p) => s + p.pozisyon_sayisi, 0);
    document.getElementById("kpiFilteredCount").textContent = formatNumber(state.filteredPositions.length);
    document.getElementById("kpiTotalCountSub").textContent = `Toplam: ${formatNumber(state.metadata.total_positions || 0)}`;
    document.getElementById("kpiFilteredQuota").textContent = formatNumber(filteredQuota);
    document.getElementById("kpiTotalQuotaSub").textContent = `Genel Toplam: ${formatNumber(state.metadata.total_quota || 0)}`;

    const favCount = state.userData.favorites.length;
    const favQuota = state.userData.favorites.reduce((s, code) => s + (state.positionsByOsym.get(code)?.pozisyon_sayisi || 0), 0);
    document.getElementById("kpiFavCount").textContent = formatNumber(favCount);
    document.getElementById("kpiFavQuota").textContent = `${formatNumber(favQuota)} kontenjan`;

    const prefCount = state.userData.preferences.length;
    const prefQuota = state.userData.preferences.reduce((s, code) => s + (state.positionsByOsym.get(code)?.pozisyon_sayisi || 0), 0);
    document.getElementById("kpiPrefCount").textContent = `${prefCount} / 30`;
    document.getElementById("kpiPrefQuota").textContent = `${formatNumber(prefQuota)} kontenjan`;

    const scoredSet = new Set();
    Object.entries(state.userData.scores).forEach(([k, arr]) => {
      if (arr && arr.length) scoredSet.add(k);
    });
    Object.entries(state.userData.position_notes).forEach(([k, v]) => {
      if (v && v.trim()) scoredSet.add(k);
    });
    document.getElementById("kpiScoredCount").textContent = formatNumber(scoredSet.size);

    // Tab & Drawer badges
    document.getElementById("tabAllBadge").textContent = formatNumber(state.positions.length);
    document.getElementById("tabFavBadge").textContent = formatNumber(favCount);
    document.getElementById("tabPrefBadge").textContent = `${prefCount}/30`;
    document.getElementById("drawerPrefCount").textContent = prefCount;
    document.getElementById("drawerTitleCount").textContent = prefCount;
  }

  function updateQuickPillsUI() {
    document.getElementById("pillOnlyFav").classList.toggle("active", state.filters.onlyFav);
    document.getElementById("pillOnlyPref").classList.toggle("active", state.filters.onlyPref);
    document.getElementById("pillOnlyScored").classList.toggle("active", state.filters.onlyScored);
    document.getElementById("pillHasDesc").classList.toggle("active", state.filters.descMode === "has");
    document.getElementById("pillNoDesc").classList.toggle("active", state.filters.descMode === "none");
  }

  function renderActiveFilterChips() {
    const container = document.getElementById("activeFilterChips");
    const chips = [];

    if (state.filters.search) {
      chips.push({ label: `Ara: "${state.filters.search}"`, onRemove: () => {
        clearTimeout(state.searchTimer);
        state.filters.search = "";
        document.getElementById("searchInput").value = "";
        document.getElementById("btnClearSearch").classList.add("hidden");
      }});
    }
    state.filters.unvanlar.forEach((u) => {
      chips.push({ label: `Ünvan: ${u}`, onRemove: () => {
        state.filters.unvanlar.delete(u);
        msUnvan.renderTrigger();
      }});
    });
    state.filters.iller.forEach((il) => {
      chips.push({ label: `İl: ${il}`, onRemove: () => {
        state.filters.iller.delete(il);
        msIl.renderTrigger();
      }});
    });
    state.filters.nitelikler.forEach((n) => {
      chips.push({ label: `Nitelik: ${n}`, onRemove: () => {
        state.filters.nitelikler.delete(n);
        msNitelik.renderTrigger();
      }});
    });
    if (state.filters.teskilat) {
      chips.push({ label: `Teşkilat: ${state.filters.teskilat}`, onRemove: () => {
        state.filters.teskilat = "";
        document.getElementById("teskilatSelect").value = "";
      }});
    }
    if (state.filters.onlyFav) chips.push({ label: "Sadece Favoriler", onRemove: () => { state.filters.onlyFav = false; } });
    if (state.filters.onlyPref) chips.push({ label: "Tercih Listemde", onRemove: () => { state.filters.onlyPref = false; } });
    if (state.filters.onlyScored) chips.push({ label: "Puan Girilmiş", onRemove: () => { state.filters.onlyScored = false; } });
    if (state.filters.descMode === "has") chips.push({ label: "Açıklamalı", onRemove: () => { state.filters.descMode = ""; } });
    if (state.filters.descMode === "none") chips.push({ label: "Açıklamasız", onRemove: () => { state.filters.descMode = ""; } });

    document.getElementById("btnResetFilters").classList.toggle("hidden", chips.length === 0);
    container.innerHTML = "";
    chips.forEach((c) => {
      const span = document.createElement("span");
      span.className = "filter-chip";
      span.innerHTML = `${escapeHtml(c.label)} <button type="button" title="Kaldır">×</button>`;
      span.querySelector("button").addEventListener("click", () => {
        c.onRemove();
        state.page = 1;
        applyFiltersAndRender();
      });
      container.appendChild(span);
    });
  }

  // ---------- Visual Analytics ----------
  function renderAnalytics() {
    const unvanAgg = new Map();
    const ilAgg = new Map();
    const nitAgg = new Map();
    const nitTitles = new Map();

    for (const p of state.filteredPositions) {
      const u = unvanAgg.get(p.pozisyon_unvani) || { count: 0, quota: 0 };
      u.count++;
      u.quota += p.pozisyon_sayisi;
      unvanAgg.set(p.pozisyon_unvani, u);

      const il = ilAgg.get(p.il_adi) || { count: 0, quota: 0 };
      il.count++;
      il.quota += p.pozisyon_sayisi;
      ilAgg.set(p.il_adi, il);

      for (const n of p.nitelikler) {
        const nt = nitAgg.get(n) || { count: 0, quota: 0 };
        nt.count++;
        nt.quota += p.pozisyon_sayisi;
        nitAgg.set(n, nt);
        if (!nitTitles.has(n)) nitTitles.set(n, new Set());
        nitTitles.get(n).add(p.pozisyon_unvani);
      }
    }

    renderBarList(
      document.getElementById("chartUnvan"),
      [...unvanAgg.entries()].sort((a, b) => b[1].quota - a[1].quota),
      state.filters.unvanlar,
      "",
      (key) => {
        if (state.filters.unvanlar.has(key)) state.filters.unvanlar.delete(key);
        else state.filters.unvanlar.add(key);
        msUnvan.renderTrigger();
        state.page = 1;
        applyFiltersAndRender();
      }
    );

    renderBarList(
      document.getElementById("chartIl"),
      [...ilAgg.entries()].sort((a, b) => b[1].quota - a[1].quota),
      state.filters.iller,
      "emerald",
      (key) => {
        if (state.filters.iller.has(key)) state.filters.iller.delete(key);
        else state.filters.iller.add(key);
        msIl.renderTrigger();
        state.page = 1;
        applyFiltersAndRender();
      }
    );

    const nitEntries = [...nitAgg.entries()].sort((a, b) => b[1].quota - a[1].quota);
    renderBarList(
      document.getElementById("chartNitelik"),
      nitEntries,
      state.filters.nitelikler,
      "amber",
      (key) => {
        if (state.filters.nitelikler.has(key)) state.filters.nitelikler.delete(key);
        else state.filters.nitelikler.add(key);
        msNitelik.renderTrigger();
        state.page = 1;
        applyFiltersAndRender();
      },
      (key) => {
        const titles = [...(nitTitles.get(key) || [])];
        const preview = titles.slice(0, 2).join(", ") + (titles.length > 2 ? ` +${titles.length - 2}` : "");
        return `${key} (${preview})`;
      }
    );
  }

  function renderBarList(container, entries, selectedSet, fillClass, onClickItem, formatNameFn) {
    if (!entries.length) {
      container.innerHTML = `<div style="color:#64748b;font-size:12px;padding:8px 0;">Eşleşen veri yok</div>`;
      return;
    }
    const maxQuota = Math.max(1, entries[0][1].quota);
    container.innerHTML = "";
    entries.forEach(([key, stats]) => {
      const pct = Math.max(3, Math.round((stats.quota / maxQuota) * 100));
      const div = document.createElement("div");
      div.className = "bar-item" + (selectedSet.has(key) ? " selected" : "");
      const label = formatNameFn ? formatNameFn(key) : key;
      div.innerHTML = `
        <div class="bar-meta">
          <span class="bar-name" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
          <span class="bar-num">${formatNumber(stats.quota)} kişi (${stats.count} kadro)</span>
        </div>
        <div class="bar-track">
          <div class="bar-fill ${fillClass}" style="width:${pct}%"></div>
        </div>
      `;
      div.addEventListener("click", () => onClickItem(key));
      container.appendChild(div);
    });
  }

  // ---------- Main Table Rendering ----------
  function renderTable() {
    const total = state.filteredPositions.length;
    const totalPages = Math.max(1, Math.ceil(total / state.pageSize));
    if (state.page > totalPages) state.page = totalPages;

    const startIdx = (state.page - 1) * state.pageSize;
    const endIdx = Math.min(total, startIdx + state.pageSize);
    const slice = state.filteredPositions.slice(startIdx, endIdx);

    const rangeText = total === 0
      ? "Filtrelerle eşleşen kadro bulunamadı."
      : `${formatNumber(total)} kadrodan ${formatNumber(startIdx + 1)}–${formatNumber(endIdx)} arası gösteriliyor`;
    document.getElementById("tableRangeInfo").textContent = rangeText;
    document.getElementById("tableFooterInfo").textContent = rangeText;
    document.getElementById("pageIndicator").textContent = `${state.page} / ${totalPages}`;
    document.getElementById("pageIndicatorBottom").textContent = `${state.page} / ${totalPages}`;

    const disablePrev = state.page <= 1;
    const disableNext = state.page >= totalPages;
    document.getElementById("btnPrevPage").disabled = disablePrev;
    document.getElementById("btnPrevPageBottom").disabled = disablePrev;
    document.getElementById("btnNextPage").disabled = disableNext;
    document.getElementById("btnNextPageBottom").disabled = disableNext;

    const tbody = document.getElementById("positionsTbody");
    if (!slice.length) {
      tbody.innerHTML = `<tr><td colspan="8" class="empty-cell">Seçili filtrelere uygun kadro bulunamadı. Filtreleri temizlemeyi deneyin.</td></tr>`;
      return;
    }

    const favSet = new Set(state.userData.favorites);
    const prefRankMap = new Map(state.userData.preferences.map((c, idx) => [c, idx + 1]));

    tbody.innerHTML = "";
    slice.forEach((p) => {
      const isFav = favSet.has(p.osym_kodu);
      const prefRank = prefRankMap.get(p.osym_kodu);
      const isEditorOpen = state.openEditorOsym === p.osym_kodu;

      const tr = document.createElement("tr");
      tr.className = "pos-row" + (prefRank ? " is-pref" : "") + (isEditorOpen ? " is-editor-open" : "");

      const scoreBadgesHtml = buildScoreBadgesHtml(p.osym_kodu);
      const scoresCount = (state.userData.scores[p.osym_kodu] || []).length;
      const descSnippet = p.aciklamalar
        ? `<div class="desc-snippet">${escapeHtml(p.aciklamalar)}</div><button type="button" class="btn-read-more">Tamamını oku</button>`
        : `<span style="color:#94a3b8;font-size:12px;">—</span>`;

      tr.innerHTML = `
        <td>
          <div class="action-stack">
            <button type="button" class="btn-fav ${isFav ? "active" : ""}">
              ${isFav ? "★ Favoride" : "☆ Favori"}
            </button>
            <button type="button" class="btn-pref ${prefRank ? "active" : ""}">
              ${prefRank ? `✓ Tercih #${prefRank}` : "+ Tercihe Ekle"}
            </button>
          </div>
        </td>
        <td>
          <div class="code-osym">${escapeHtml(p.osym_kodu)}</div>
          <div class="code-sb">SB: ${escapeHtml(p.sb_kodu)}</div>
        </td>
        <td>
          <div class="il-name">${escapeHtml(p.il_adi)}</div>
          <span class="teskilat-tag ${p.teskilat === "MERKEZ" ? "merkez" : ""}">${escapeHtml(p.teskilat)}</span>
        </td>
        <td>
          <div class="unvan-title">${escapeHtml(p.pozisyon_unvani)}</div>
          <div class="kurum-name">${escapeHtml(p.kurum_adi)}</div>
        </td>
        <td style="text-align:center;">
          <span class="quota-badge">${p.pozisyon_sayisi}</span>
        </td>
        <td>
          <div class="nitelik-chips">
            ${p.nitelikler.map((n) => `<span class="nit-chip">${escapeHtml(n)}</span>`).join("")}
          </div>
        </td>
        <td>
          <div class="score-cell-wrap">
            ${scoreBadgesHtml}
            <div class="score-btn-row">
              <button type="button" class="btn-score-open">
                ${isEditorOpen ? "▲ Kutucuğu Kapat" : (scoresCount ? `✏ Puan Düzenle (${scoresCount})` : "+ Puan Kutusu Aç")}
              </button>
            </div>
          </div>
        </td>
        <td>${descSnippet}</td>
      `;

      tr.querySelector(".btn-fav").addEventListener("click", () => toggleFavorite(p.osym_kodu));
      tr.querySelector(".btn-pref").addEventListener("click", () => togglePreference(p.osym_kodu));
      tr.querySelector(".btn-score-open").addEventListener("click", () => {
        state.openEditorOsym = state.openEditorOsym === p.osym_kodu ? null : p.osym_kodu;
        renderTable();
      });

      const readMoreBtn = tr.querySelector(".btn-read-more");
      if (readMoreBtn) {
        readMoreBtn.addEventListener("click", () => {
          document.getElementById("descModalTitle").textContent = `${p.osym_kodu} - ${p.pozisyon_unvani}`;
          document.getElementById("descModalBody").textContent = p.aciklamalar;
          document.getElementById("descModal").classList.remove("hidden");
        });
      }

      tbody.appendChild(tr);

      if (isEditorOpen) {
        const editorTr = buildInlineScoreEditorRow(p, 8, () => {
          state.openEditorOsym = null;
          renderTable();
        });
        tbody.appendChild(editorTr);
      }
    });
  }

  function buildScoreBadgesHtml(osym) {
    const scores = state.userData.scores[osym] || [];
    const personalNote = (state.userData.position_notes[osym] || "").trim();

    let html = "";
    if (scores.length) {
      html += `<div class="score-badges">` + scores.map((s) => {
        const lbl = escapeHtml(s.label || "Dönem");
        const sc = escapeHtml(s.score || "—");
        const nt = s.note ? ` <small>(${escapeHtml(s.note)})</small>` : "";
        return `<span class="score-badge"><b>${lbl}:</b> ${sc}${nt}</span>`;
      }).join("") + `</div>`;
    }
    if (personalNote) {
      html += `<div class="note-preview">📝 ${escapeHtml(personalNote)}</div>`;
    }
    return html;
  }

  // ---------- Flexible Historical Score Inline Editor ----------
  function buildInlineScoreEditorRow(pos, colSpan, onClose) {
    const osym = pos.osym_kodu;
    if (!state.userData.scores[osym]) state.userData.scores[osym] = [];
    const scores = state.userData.scores[osym];
    const personalNote = state.userData.position_notes[osym] || "";

    // Find matching positions by same SB Kodu + Pozisyon Ünvanı
    const sameSbMatches = state.positions.filter(
      (x) => x.osym_kodu !== osym && x.sb_kodu === pos.sb_kodu && x.pozisyon_unvani === pos.pozisyon_unvani
    );

    const tr = document.createElement("tr");
    tr.className = "editor-row";
    const td = document.createElement("td");
    td.colSpan = colSpan;

    const presets = state.userData.preset_labels || ["2025", "2024", "2023", "2022", "2021"];

    td.innerHTML = `
      <div class="score-editor-box">
        <div class="score-editor-head">
          <h4>🎯 Geçmiş KPSS Taban Puanları &amp; Not — ${escapeHtml(pos.kurum_adi)} (${escapeHtml(pos.osym_kodu)})</h4>
          <div class="score-quick-tools">
            <button type="button" class="btn btn-xs btn-emerald" data-ed-action="open5years">⚡ 5 Yılı Aç (2025–2021)</button>
            <button type="button" class="btn btn-xs btn-primary" data-ed-action="addbox">+ Yeni Puan Kutucuğu Ekle</button>
            <button type="button" class="btn btn-xs btn-ghost" data-ed-action="close">✕ Kapat</button>
          </div>
        </div>

        <div class="score-quick-tools" style="margin-bottom:10px;">
          <span style="font-size:11.5px;color:#475569;font-weight:600;">Tek tıkla dönem kutucuğu aç:</span>
          ${presets.map((lbl) => `<button type="button" class="preset-pill" data-preset="${escapeHtml(lbl)}">+ ${escapeHtml(lbl)}</button>`).join("")}
        </div>

        <div class="score-boxes-grid" data-boxes-container></div>

        <div class="editor-bottom-row">
          <div class="editor-note-wrap">
            <label>Kurum / Pozisyon Hakkında Kişisel Not</label>
            <input type="text" data-personal-note value="${escapeHtml(personalNote)}" placeholder="Örn: Ulaşımı kolay, hastane merkezi konumda, önceki alım yüksek kapatmış...">
          </div>
          <div class="editor-actions">
            ${sameSbMatches.length ? `<button type="button" class="btn btn-sm btn-outline" data-ed-action="copySameSb" title="Aynı SB Kodu ve Ünvandaki diğer kadrolara kopyala">📋 Aynı SB+Ünvana Kopyala (${sameSbMatches.length})</button>` : ""}
            <button type="button" class="btn btn-sm btn-primary" data-ed-action="done">Kaydet &amp; Kapat</button>
          </div>
        </div>
      </div>
    `;

    const boxesContainer = td.querySelector("[data-boxes-container]");

    function renderBoxes() {
      const currentScores = state.userData.scores[osym] || [];
      if (!currentScores.length) {
        boxesContainer.innerHTML = `<div style="font-size:12.5px;color:#64748b;padding:6px 2px;">Henüz puan kutucuğu eklenmedi. Yukarıdan <b>"⚡ 5 Yılı Aç"</b>, <b>"+ Yeni Puan Kutucuğu Ekle"</b> veya dönem etiketlerine tıklayın.</div>`;
        return;
      }

      boxesContainer.innerHTML = "";
      currentScores.forEach((item, idx) => {
        const box = document.createElement("div");
        box.className = "score-box-item";
        box.innerHTML = `
          <input type="text" data-field="label" value="${escapeHtml(item.label || "")}" placeholder="Yıl/Dönem (2025)" title="Yıl veya Atama Dönemi">
          <input type="text" data-field="score" value="${escapeHtml(item.score || "")}" placeholder="Puan (82,45)" title="Taban KPSS Puanı">
          <input type="text" data-field="note" value="${escapeHtml(item.note || "")}" placeholder="Kısa not (1. atama)" title="Opsiyonel not">
          <button type="button" class="btn-del-box" title="Kutucuğu sil">×</button>
        `;

        box.querySelector('[data-field="label"]').addEventListener("input", (e) => {
          item.label = e.target.value;
          scheduleSave(false);
          refreshBadgePreviewInRow(tr.previousElementSibling, osym);
        });
        box.querySelector('[data-field="score"]').addEventListener("input", (e) => {
          item.score = e.target.value;
          scheduleSave(false);
          refreshBadgePreviewInRow(tr.previousElementSibling, osym);
        });
        box.querySelector('[data-field="note"]').addEventListener("input", (e) => {
          item.note = e.target.value;
          scheduleSave(false);
          refreshBadgePreviewInRow(tr.previousElementSibling, osym);
        });
        box.querySelector(".btn-del-box").addEventListener("click", () => {
          state.userData.scores[osym].splice(idx, 1);
          if (!state.userData.scores[osym].length) delete state.userData.scores[osym];
          scheduleSave(true);
          renderBoxes();
          refreshBadgePreviewInRow(tr.previousElementSibling, osym);
          updateKPIs();
        });

        boxesContainer.appendChild(box);
      });
    }

    function addScoreBox(label = "", focusScore = false) {
      if (!state.userData.scores[osym]) state.userData.scores[osym] = [];
      state.userData.scores[osym].push({
        id: genBoxId(),
        label,
        score: "",
        note: "",
      });
      scheduleSave(false);
      renderBoxes();
      updateKPIs();
      const inputs = boxesContainer.querySelectorAll(".score-box-item");
      const last = inputs[inputs.length - 1];
      if (last) {
        const target = last.querySelector(focusScore ? '[data-field="score"]' : '[data-field="label"]');
        if (target) target.focus();
      }
    }

    td.querySelector('[data-ed-action="addbox"]').addEventListener("click", () => addScoreBox("", false));

    td.querySelector('[data-ed-action="open5years"]').addEventListener("click", () => {
      if (!state.userData.scores[osym]) state.userData.scores[osym] = [];
      const existingLabels = new Set(state.userData.scores[osym].map((x) => String(x.label).trim()));
      const years = ["2025", "2024", "2023", "2022", "2021"];
      let added = 0;
      years.forEach((yr) => {
        if (!existingLabels.has(yr)) {
          state.userData.scores[osym].push({ id: genBoxId(), label: yr, score: "", note: "" });
          added++;
        }
      });
      if (added > 0) {
        scheduleSave(false);
        renderBoxes();
        updateKPIs();
        showToast(`${added} yıl kutucuğu eklendi.`);
      } else {
        showToast("2025–2021 kutucukları zaten açık.");
      }
    });

    td.querySelectorAll(".preset-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        addScoreBox(btn.dataset.preset, true);
      });
    });

    const noteInput = td.querySelector("[data-personal-note]");
    noteInput.addEventListener("input", () => {
      const val = noteInput.value;
      if (val.trim()) state.userData.position_notes[osym] = val;
      else delete state.userData.position_notes[osym];
      scheduleSave(false);
      refreshBadgePreviewInRow(tr.previousElementSibling, osym);
      updateKPIs();
    });

    const copyBtn = td.querySelector('[data-ed-action="copySameSb"]');
    if (copyBtn) {
      copyBtn.addEventListener("click", () => {
        const srcScores = state.userData.scores[osym] || [];
        const srcNote = state.userData.position_notes[osym] || "";
        if (!srcScores.length && !srcNote) {
          showToast("Kopyalanacak puan veya not bulunmuyor.", "error");
          return;
        }
        sameSbMatches.forEach((m) => {
          if (srcScores.length) {
            state.userData.scores[m.osym_kodu] = srcScores.map((s) => ({ ...s, id: genBoxId() }));
          }
          if (srcNote) {
            state.userData.position_notes[m.osym_kodu] = srcNote;
          }
        });
        scheduleSave(true);
        applyFiltersAndRender();
        showToast(`${sameSbMatches.length} eşleşen kadroya kopyalandı.`, "success");
      });
    }

    const closeHandler = () => {
      // Clean completely empty score entries on close
      if (state.userData.scores[osym]) {
        state.userData.scores[osym] = state.userData.scores[osym].filter(
          (s) => (s.label || "").trim() || (s.score || "").trim() || (s.note || "").trim()
        );
        if (!state.userData.scores[osym].length) delete state.userData.scores[osym];
      }
      scheduleSave(true);
      onClose();
      updateKPIs();
    };

    td.querySelector('[data-ed-action="close"]').addEventListener("click", closeHandler);
    td.querySelector('[data-ed-action="done"]').addEventListener("click", closeHandler);

    renderBoxes();
    tr.appendChild(td);
    return tr;
  }

  function refreshBadgePreviewInRow(rowEl, osym) {
    if (!rowEl) return;
    const wrap = rowEl.querySelector(".score-cell-wrap");
    if (!wrap) return;
    const btnRow = wrap.querySelector(".score-btn-row");
    wrap.innerHTML = buildScoreBadgesHtml(osym);
    if (btnRow) wrap.appendChild(btnRow);
  }

  // ---------- Favorites & 30 Preferences ----------
  function toggleFavorite(osym) {
    const idx = state.userData.favorites.indexOf(osym);
    if (idx === -1) {
      state.userData.favorites.push(osym);
      showToast("Favorilere eklendi ★", "success");
    } else {
      state.userData.favorites.splice(idx, 1);
      showToast("Favorilerden çıkarıldı.");
    }
    scheduleSave(true);
    applyFiltersAndRender();
  }

  function togglePreference(osym) {
    const idx = state.userData.preferences.indexOf(osym);
    if (idx === -1) {
      if (state.userData.preferences.length >= 30) {
        showToast("30 tercih sınırına ulaştınız! Yeni eklemek için önce listeden bir tercih çıkarın.", "error");
        return;
      }
      state.userData.preferences.push(osym);
      showToast(`Tercih #${state.userData.preferences.length} olarak eklendi.`, "success");
    } else {
      state.userData.preferences.splice(idx, 1);
      showToast("Tercih listesinden çıkarıldı.");
    }
    scheduleSave(true);
    applyFiltersAndRender();
  }

  function movePreference(fromIdx, toIdx) {
    const prefs = state.userData.preferences;
    if (toIdx < 0 || toIdx >= prefs.length || fromIdx === toIdx) return;
    const [item] = prefs.splice(fromIdx, 1);
    prefs.splice(toIdx, 0, item);
    scheduleSave(true);
    applyFiltersAndRender();
  }

  function renderPreferencesTab() {
    const prefs = state.userData.preferences;
    const totalQuota = prefs.reduce((s, c) => s + (state.positionsByOsym.get(c)?.pozisyon_sayisi || 0), 0);
    document.getElementById("prefSummaryBadge").textContent = `${prefs.length} / 30 Tercih • ${formatNumber(totalQuota)} Kontenjan`;

    // City & title distribution pills
    const distBar = document.getElementById("prefDistributionBar");
    if (!prefs.length) {
      distBar.innerHTML = "";
    } else {
      const ilMap = new Map();
      const unvanMap = new Map();
      prefs.forEach((c) => {
        const p = state.positionsByOsym.get(c);
        if (!p) return;
        ilMap.set(p.il_adi, (ilMap.get(p.il_adi) || 0) + 1);
        unvanMap.set(p.pozisyon_unvani, (unvanMap.get(p.pozisyon_unvani) || 0) + 1);
      });
      const chips = [
        ...[...unvanMap.entries()].map(([k, v]) => `<span class="pref-stat-chip"><b>${escapeHtml(k)}:</b> ${v} tercih</span>`),
        ...[...ilMap.entries()].map(([k, v]) => `<span class="pref-stat-chip">📍 ${escapeHtml(k)}: ${v}</span>`),
      ];
      distBar.innerHTML = chips.join("");
    }

    const tbody = document.getElementById("preferencesTbody");
    if (!prefs.length) {
      tbody.innerHTML = `<tr><td colspan="8" class="empty-cell">Henüz 30 tercih listenize kadro eklemediniz. "Tüm Kadrolar" veya "Favorilerim" sekmesinden <b>+ Tercihe Ekle</b> butonunu kullanabilirsiniz.</td></tr>`;
      return;
    }

    tbody.innerHTML = "";
    prefs.forEach((osym, idx) => {
      const p = state.positionsByOsym.get(osym);
      if (!p) return;
      const isEditorOpen = state.openPrefEditorOsym === osym;
      const scoresCount = (state.userData.scores[osym] || []).length;

      const tr = document.createElement("tr");
      tr.draggable = true;
      tr.dataset.prefIdx = String(idx);
      if (isEditorOpen) tr.classList.add("is-editor-open");

      tr.innerHTML = `
        <td>
          <div class="pref-rank-cell">
            <span class="drag-handle" title="Sürükleyip bırakarak sıralayın">⋮⋮</span>
            <input type="number" class="rank-input" min="1" max="${prefs.length}" value="${idx + 1}" title="Sıra numarası yazıp Enter'a basın">
          </div>
        </td>
        <td>
          <div class="code-osym">${escapeHtml(p.osym_kodu)}</div>
          <div class="code-sb">SB: ${escapeHtml(p.sb_kodu)}</div>
        </td>
        <td>
          <div class="il-name">${escapeHtml(p.il_adi)}</div>
          <span class="teskilat-tag ${p.teskilat === "MERKEZ" ? "merkez" : ""}">${escapeHtml(p.teskilat)}</span>
        </td>
        <td>
          <div class="unvan-title">${escapeHtml(p.pozisyon_unvani)}</div>
          <div class="kurum-name">${escapeHtml(p.kurum_adi)}</div>
        </td>
        <td style="text-align:center;">
          <span class="quota-badge">${p.pozisyon_sayisi}</span>
        </td>
        <td>
          <div class="nitelik-chips">
            ${p.nitelikler.map((n) => `<span class="nit-chip">${escapeHtml(n)}</span>`).join("")}
          </div>
        </td>
        <td>
          <div class="score-cell-wrap">
            ${buildScoreBadgesHtml(osym)}
            <div class="score-btn-row">
              <button type="button" class="btn-score-open">
                ${isEditorOpen ? "▲ Kutucuğu Kapat" : (scoresCount ? `✏ Puan Düzenle (${scoresCount})` : "+ Puan Kutusu Aç")}
              </button>
            </div>
          </div>
        </td>
        <td>
          <div class="pref-move-btns">
            <button type="button" class="btn btn-xs btn-outline" data-move="up" ${idx === 0 ? "disabled" : ""} title="Yukarı taşı">▲</button>
            <button type="button" class="btn btn-xs btn-outline" data-move="down" ${idx === prefs.length - 1 ? "disabled" : ""} title="Aşağı taşı">▼</button>
            <button type="button" class="btn btn-xs btn-danger-outline" data-move="remove" title="Listeden çıkar">Sil</button>
          </div>
        </td>
      `;

      // Drag and drop events
      tr.addEventListener("dragstart", (e) => {
        state.dragSrcIndex = idx;
        tr.classList.add("dragging");
        e.dataTransfer.effectAllowed = "move";
      });
      tr.addEventListener("dragend", () => {
        tr.classList.remove("dragging");
        tbody.querySelectorAll("tr").forEach((r) => r.classList.remove("drag-over"));
      });
      tr.addEventListener("dragover", (e) => {
        e.preventDefault();
        tr.classList.add("drag-over");
      });
      tr.addEventListener("dragleave", () => {
        tr.classList.remove("drag-over");
      });
      tr.addEventListener("drop", (e) => {
        e.preventDefault();
        tr.classList.remove("drag-over");
        if (state.dragSrcIndex !== null && state.dragSrcIndex !== idx) {
          movePreference(state.dragSrcIndex, idx);
        }
        state.dragSrcIndex = null;
      });

      const rankInput = tr.querySelector(".rank-input");
      rankInput.addEventListener("change", () => {
        let targetRank = parseInt(rankInput.value, 10);
        if (!Number.isFinite(targetRank)) targetRank = idx + 1;
        targetRank = Math.max(1, Math.min(prefs.length, targetRank));
        movePreference(idx, targetRank - 1);
      });

      tr.querySelector('[data-move="up"]').addEventListener("click", () => movePreference(idx, idx - 1));
      tr.querySelector('[data-move="down"]').addEventListener("click", () => movePreference(idx, idx + 1));
      tr.querySelector('[data-move="remove"]').addEventListener("click", () => togglePreference(osym));
      tr.querySelector(".btn-score-open").addEventListener("click", () => {
        state.openPrefEditorOsym = state.openPrefEditorOsym === osym ? null : osym;
        renderPreferencesTab();
      });

      tbody.appendChild(tr);

      if (isEditorOpen) {
        const editorTr = buildInlineScoreEditorRow(p, 8, () => {
          state.openPrefEditorOsym = null;
          renderPreferencesTab();
        });
        tbody.appendChild(editorTr);
      }
    });
  }

  function renderDrawer() {
    const body = document.getElementById("drawerBody");
    const prefs = state.userData.preferences;
    if (!prefs.length) {
      body.innerHTML = `<div style="color:#64748b;text-align:center;padding:30px 10px;">Tercih sepetiniz henüz boş.</div>`;
      return;
    }
    body.innerHTML = "";
    prefs.forEach((osym, idx) => {
      const p = state.positionsByOsym.get(osym);
      if (!p) return;
      const div = document.createElement("div");
      div.className = "drawer-item";
      div.innerHTML = `
        <div>
          <div class="drawer-item-title">#${idx + 1} • ${escapeHtml(p.il_adi)} — ${escapeHtml(p.pozisyon_unvani)}</div>
          <div class="drawer-item-sub">${escapeHtml(p.kurum_adi)}</div>
          <div class="drawer-item-sub">ÖSYM: ${escapeHtml(p.osym_kodu)} | Kont: ${p.pozisyon_sayisi}</div>
        </div>
        <div class="drawer-item-btns">
          <button type="button" class="btn btn-xs btn-outline" data-d-up ${idx === 0 ? "disabled" : ""}>▲</button>
          <button type="button" class="btn btn-xs btn-outline" data-d-down ${idx === prefs.length - 1 ? "disabled" : ""}>▼</button>
          <button type="button" class="btn btn-xs btn-danger-outline" data-d-del>×</button>
        </div>
      `;
      div.querySelector("[data-d-up]").addEventListener("click", () => movePreference(idx, idx - 1));
      div.querySelector("[data-d-down]").addEventListener("click", () => movePreference(idx, idx + 1));
      div.querySelector("[data-d-del]").addEventListener("click", () => togglePreference(osym));
      body.appendChild(div);
    });
  }

  // ---------- Export & Print ----------
  function buildFilterSummaryText() {
    const parts = [];
    if (state.filters.search) parts.push(`Arama="${state.filters.search}"`);
    if (state.filters.unvanlar.size) parts.push(`Ünvan=${[...state.filters.unvanlar].join(", ")}`);
    if (state.filters.iller.size) parts.push(`İl=${[...state.filters.iller].join(", ")}`);
    if (state.filters.nitelikler.size) parts.push(`Nitelik=${[...state.filters.nitelikler].join(", ")}`);
    if (state.filters.teskilat) parts.push(`Teşkilat=${state.filters.teskilat}`);
    if (state.filters.onlyFav) parts.push("Sadece Favoriler");
    if (state.filters.onlyPref) parts.push("Tercih Listesi");
    if (state.filters.onlyScored) parts.push("Puan Girilmiş");
    return parts.join(" | ") || "Filtresiz (Tümü)";
  }

  function openExportModal() {
    document.getElementById("expCountPrefs").textContent = `${state.userData.preferences.length} kayıt`;
    document.getElementById("expCountFavs").textContent = `${state.userData.favorites.length} kayıt`;
    document.getElementById("expCountFiltered").textContent = `${state.filteredPositions.length} kayıt`;
    updateExportWarning();
    document.getElementById("exportModal").classList.remove("hidden");
  }

  function updateExportWarning() {
    const scope = document.querySelector('input[name="exportScope"]:checked').value;
    const warn = document.getElementById("exportWarning");
    if (scope === "filtered" && state.filteredPositions.length > 500) {
      warn.textContent = `Not: Şu an ${formatNumber(state.filteredPositions.length)} kadro seçili. Excel çıktısı anında iner; PDF çıktısı büyük tablolarda birkaç saniye sürebilir (filtreleyerek daraltabilirsiniz).`;
      warn.classList.remove("hidden");
    } else if (scope === "preferences" && state.userData.preferences.length === 0) {
      warn.textContent = "30 Tercih Listeniz şu an boş.";
      warn.classList.remove("hidden");
    } else if (scope === "favorites" && state.userData.favorites.length === 0) {
      warn.textContent = "Favoriler listeniz şu an boş.";
      warn.classList.remove("hidden");
    } else {
      warn.classList.add("hidden");
    }
  }

  function getScopePayload(scope) {
    const title = document.getElementById("exportTitleInput")?.value.trim() || "KPSS 2026-3 SB Tercih Rehberi";
    let scopeTitle = title;
    if (scope === "preferences") scopeTitle = `${title} — 30 Tercih Listesi`;
    else if (scope === "favorites") scopeTitle = `${title} — Favorilerim`;
    else scopeTitle = `${title} — Filtrelenmiş Kadrolar`;

    const osym_codes = scope === "filtered" ? state.filteredPositions.map((p) => p.osym_kodu) : [];
    const filter_summary = scope === "filtered"
      ? buildFilterSummaryText()
      : (scope === "preferences" ? "30 Tercih Listem" : "Favorilerim");

    return { scope, osym_codes, title: scopeTitle, filter_summary };
  }

  function prepareClientExportRows(scope, osymCodes) {
    const favSet = new Set(state.userData.favorites);
    const prefRank = new Map(state.userData.preferences.map((c, idx) => [c, idx + 1]));
    const scoresMap = state.userData.scores || {};
    const notesMap = state.userData.position_notes || {};

    let targetCodes = [];
    if (scope === "preferences") targetCodes = state.userData.preferences;
    else if (scope === "favorites") targetCodes = state.userData.favorites;
    else targetCodes = osymCodes || [];

    const seenLabels = new Set();
    const scoreLabels = [];
    const rows = [];

    for (const code of targetCodes) {
      const pos = state.positionsByOsym.get(code);
      if (!pos) continue;
      const posScores = scoresMap[code] || [];
      const scoreDict = {};
      for (const entry of posScores) {
        const lbl = String(entry.label || "").trim();
        if (!lbl) continue;
        const val = String(entry.score || "").trim();
        const note = String(entry.note || "").trim();
        const display = note ? `${val} (${note})` : val;
        scoreDict[lbl] = scoreDict[lbl] ? `${scoreDict[lbl]} | ${display}` : display;
        if (!seenLabels.has(lbl)) {
          seenLabels.add(lbl);
          scoreLabels.push(lbl);
        }
      }
      rows.push({
        rank: prefRank.get(code) || null,
        isFav: favSet.has(code),
        pos,
        scoreDict,
        scoresList: posScores,
        personalNote: notesMap[code] || "",
      });
    }

    scoreLabels.sort((a, b) => {
      const ka = labelNumericKey(a);
      const kb = labelNumericKey(b);
      if (ka !== kb) return kb - ka;
      return String(a).localeCompare(String(b), "tr");
    });

    return { rows, scoreLabels };
  }

  function exportExcelClient(payload) {
    if (typeof window.XLSX === "undefined") {
      showToast("Excel kütüphanesi yüklenemedi.", "error");
      return;
    }
    const { scope, osym_codes, title, filter_summary } = payload;
    const { rows, scoreLabels } = prepareClientExportRows(scope, osym_codes);
    const totalQuota = rows.reduce((s, r) => s + r.pos.pozisyon_sayisi, 0);
    const nowStr = new Date().toLocaleString("tr-TR");

    const headers = [];
    if (scope === "preferences") headers.push("Tercih Sırası");
    headers.push(
      "Favori",
      "ÖSYM Kodu",
      "SB Kodu",
      "İl Adı",
      "Pozisyon Ünvanı",
      "Kurum Adı",
      "Teşkilat",
      "Kontenjan",
      "Nitelik 1",
      "Nitelik 2"
    );
    scoreLabels.forEach((lbl) => headers.push(`Puan: ${lbl}`));
    headers.push("Kişisel Not", "Kılavuz Açıklaması");

    const aoa = [
      [title || "KPSS 2026-3 SB Tercih Rehberi"],
      [`Oluşturulma: ${nowStr} | Kayıt Sayısı: ${rows.length} | Toplam Kontenjan: ${totalQuota} | Filtre: ${filter_summary}`],
      [],
      headers,
    ];

    rows.forEach((r, idx) => {
      const p = r.pos;
      const rowArr = [];
      if (scope === "preferences") rowArr.push(r.rank || idx + 1);
      rowArr.push(
        r.isFav ? "★" : "",
        p.osym_kodu,
        p.sb_kodu,
        p.il_adi,
        p.pozisyon_unvani,
        p.kurum_adi,
        p.teskilat,
        p.pozisyon_sayisi,
        p.nitelik_1,
        p.nitelik_2
      );
      scoreLabels.forEach((lbl) => rowArr.push(r.scoreDict[lbl] || ""));
      rowArr.push(r.personalNote, p.aciklamalar);
      aoa.push(rowArr);
    });

    const wb = window.XLSX.utils.book_new();
    const ws = window.XLSX.utils.aoa_to_sheet(aoa);

    const widthMap = {
      "Tercih Sırası": 13,
      "Favori": 8,
      "ÖSYM Kodu": 14,
      "SB Kodu": 11,
      "İl Adı": 16,
      "Pozisyon Ünvanı": 24,
      "Kurum Adı": 42,
      "Teşkilat": 10,
      "Kontenjan": 11,
      "Nitelik 1": 10,
      "Nitelik 2": 10,
      "Kişisel Not": 28,
      "Kılavuz Açıklaması": 48,
    };
    ws["!cols"] = headers.map((h) => ({ wch: widthMap[h] || 16 }));
    const lastColLetter = window.XLSX.utils.encode_col(headers.length - 1);
    ws["!autofilter"] = { ref: `A4:${lastColLetter}${4 + rows.length}` };

    const sheetName = scope === "preferences" ? "Tercih Listesi" : (scope === "favorites" ? "Favoriler" : "Kadrolar");
    window.XLSX.utils.book_append_sheet(wb, ws, sheetName);
    window.XLSX.writeFile(wb, `kpss_2026_3_${scope}.xlsx`);
    showToast("XLSX indirildi ✓", "success");
  }

  function buildPrintHtmlClient(payload) {
    const { scope, osym_codes, title, filter_summary } = payload;
    const { rows } = prepareClientExportRows(scope, osym_codes);
    const totalQuota = rows.reduce((s, r) => s + r.pos.pozisyon_sayisi, 0);
    const nowStr = new Date().toLocaleString("tr-TR");
    const rankHeader = scope === "preferences" ? "<th>Tercih #</th>" : "<th>#</th>";

    const bodyRows = rows.map((r, idx) => {
      const p = r.pos;
      const badges = (r.scoresList || []).map((s) => {
        const nt = s.note ? ` <small>(${escapeHtml(s.note)})</small>` : "";
        return `<span class="badge"><b>${escapeHtml(s.label || "")}:</b> ${escapeHtml(s.score || "")}${nt}</span>`;
      }).join(" ");
      const scoresHtml = badges || '<span class="muted">—</span>';
      const noteBlock = r.personalNote ? `<div class="pnote">Not: ${escapeHtml(r.personalNote)}</div>` : "";
      let desc = p.aciklamalar || "";
      if (desc.length > 220) desc = desc.slice(0, 217) + "...";

      return `
        <tr>
          <td class="c bold">${scope === "preferences" ? (r.rank || idx + 1) : (idx + 1)}</td>
          <td class="c fav">${r.isFav ? "★" : ""}</td>
          <td class="c mono">${escapeHtml(p.osym_kodu)}</td>
          <td class="c mono">${escapeHtml(p.sb_kodu)}</td>
          <td>${escapeHtml(p.il_adi)}</td>
          <td><b>${escapeHtml(p.pozisyon_unvani)}</b></td>
          <td>${escapeHtml(p.kurum_adi)}</td>
          <td class="c bold">${p.pozisyon_sayisi}</td>
          <td class="c mono">${escapeHtml(p.nitelikler.join(", "))}</td>
          <td>${scoresHtml}${noteBlock}</td>
          <td class="desc">${escapeHtml(desc)}</td>
        </tr>
      `;
    }).join("");

    return `<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title || "KPSS 2026-3 SB Tercih Rehberi")}</title>
<style>
  @page { size: A4 landscape; margin: 10mm 9mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", Arial, sans-serif; color: #0f172a; margin: 0; font-size: 9pt; line-height: 1.35; }
  .print-bar { background: #0f4c81; color: #fff; padding: 10px 16px; display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
  .print-bar button { background: #fff; color: #0f4c81; border: none; border-radius: 6px; padding: 7px 14px; font-weight: 700; cursor: pointer; }
  @media print { .print-bar { display: none; } }
  .wrap { padding: 0 12px 16px; }
  @media print { .wrap { padding: 0; } }
  .header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0f4c81; padding-bottom: 6px; margin-bottom: 10px; }
  h1 { margin: 0; font-size: 14pt; color: #0f4c81; }
  .meta { font-size: 8.5pt; color: #475569; margin-top: 3px; }
  .stats { font-size: 9pt; font-weight: 600; color: #0f172a; text-align: right; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  th { background: #0f4c81; color: #fff; font-weight: 600; font-size: 8pt; padding: 5px 4px; border: 1px solid #0c3d68; text-align: left; }
  td { padding: 4px 5px; border: 1px solid #cbd5e1; vertical-align: top; font-size: 8pt; word-wrap: break-word; }
  tbody tr:nth-child(even) { background: #f8fafc; }
  .c { text-align: center; }
  .bold { font-weight: 700; }
  .mono { font-family: Consolas, monospace; font-size: 7.8pt; }
  .fav { color: #d97706; font-size: 10pt; }
  .muted { color: #94a3b8; }
  .badge { display: inline-block; background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; border-radius: 4px; padding: 1px 4px; margin: 1px 2px 1px 0; font-size: 7.5pt; }
  .pnote { margin-top: 2px; color: #1e40af; font-style: italic; font-size: 7.5pt; }
  .desc { font-size: 7.2pt; color: #475569; }
</style>
</head>
<body>
  <div class="print-bar">
    <span>PDF olarak kaydetmek için Yazdır penceresinde hedefi <b>"PDF olarak kaydet"</b> seçin.</span>
    <button type="button" onclick="window.print()">🖨 Yazdır / PDF Kaydet</button>
  </div>
  <div class="wrap">
    <div class="header">
      <div>
        <h1>${escapeHtml(title)}</h1>
        <div class="meta">Tarih: ${escapeHtml(nowStr)} &bull; Filtre / Kapsam: ${escapeHtml(filter_summary)}</div>
      </div>
      <div class="stats">Kadro Sayısı: ${rows.length} &nbsp;|&nbsp; Toplam Kontenjan: ${totalQuota}</div>
    </div>
    <table>
      <colgroup>
        <col style="width: 4%"><col style="width: 3%"><col style="width: 8%"><col style="width: 6%">
        <col style="width: 9%"><col style="width: 11%"><col style="width: 22%"><col style="width: 5%">
        <col style="width: 7%"><col style="width: 13%"><col style="width: 12%">
      </colgroup>
      <thead>
        <tr>
          ${rankHeader}<th class="c">Fav</th><th class="c">ÖSYM Kodu</th><th class="c">SB Kodu</th>
          <th>İl</th><th>Ünvan</th><th>Kurum Adı</th><th class="c">Kont.</th>
          <th class="c">Nitelik</th><th>Geçmiş Puanlar &amp; Not</th><th>Açıklama</th>
        </tr>
      </thead>
      <tbody>${bodyRows}</tbody>
    </table>
  </div>
</body>
</html>`;
  }

  async function triggerExport(format, scope) {
    const payload = getScopePayload(scope);
    if (scope === "preferences" && !state.userData.preferences.length) {
      showToast("30 Tercih listeniz boş.", "error");
      return;
    }
    if (scope === "favorites" && !state.userData.favorites.length) {
      showToast("Favoriler listeniz boş.", "error");
      return;
    }
    if (scope === "filtered" && !state.filteredPositions.length) {
      showToast("Dışa aktarılacak filtrelenmiş kadro yok.", "error");
      return;
    }

    if (state.isStaticMode) {
      if (format === "excel") {
        exportExcelClient(payload);
      } else {
        await triggerPrintHtml(scope);
      }
      return;
    }

    const endpoint = format === "excel" ? "./api/export/excel" : "./api/export/pdf";
    const ext = format === "excel" ? "xlsx" : "pdf";
    showToast(`${ext.toUpperCase()} dosyası hazırlanıyor...`);

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        if (format === "excel") {
          exportExcelClient(payload);
          return;
        }
        const errJson = await res.json().catch(() => ({}));
        showToast("Çıktı alınamadı: " + (errJson.error || res.statusText), "error");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kpss_2026_3_${scope}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast(`${ext.toUpperCase()} indirildi ✓`, "success");
    } catch (err) {
      if (format === "excel") {
        exportExcelClient(payload);
      } else {
        await triggerPrintHtml(scope);
      }
    }
  }

  async function triggerPrintHtml(scope) {
    const payload = getScopePayload(scope);
    let htmlText = "";
    if (!state.isStaticMode) {
      try {
        const res = await fetch("./api/export/print-html", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (res.ok) htmlText = await res.text();
      } catch (_) {}
    }
    if (!htmlText) {
      htmlText = buildPrintHtmlClient(payload);
    }
    const win = window.open("", "_blank");
    if (!win) {
      showToast("Tarayıcı yeni sekme açılmasını engelledi.", "error");
      return;
    }
    win.document.open();
    win.document.write(htmlText);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 400);
  }

  async function resetToRepoSeed() {
    if (!confirm("Depodaki (GitHub) varsayılan puan verileri yüklensin mi? Mevcut favori ve tercih listeniz bu veriyle değiştirilecektir (isterseniz önce JSON yedeği alabilirsiniz).")) {
      return;
    }
    try {
      const seedData = await fetchJsonSafe(`./data/user_data.json?t=${Date.now()}`);
      state.userData = sanitizeUserData(seedData);
      await persistUserData();
      renderPresetLabelsEditor();
      applyFiltersAndRender();
      showToast("Varsayılan puanlar yüklendi ✓", "success");
    } catch (err) {
      showToast("Varsayılan veri dosyası yüklenemedi.", "error");
    }
  }

  // ---------- Backup & Presets ----------
  function downloadJsonBackup() {
    const blob = new Blob([JSON.stringify(state.userData, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `kpss_tercih_yedek_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("JSON yedeği indirildi.", "success");
  }

  function handleJsonRestore(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || typeof parsed !== "object") throw new Error("Geçersiz JSON");
        state.userData = {
          ...state.userData,
          favorites: Array.isArray(parsed.favorites) ? parsed.favorites : [],
          preferences: Array.isArray(parsed.preferences) ? parsed.preferences : [],
          scores: parsed.scores && typeof parsed.scores === "object" ? parsed.scores : {},
          position_notes: parsed.position_notes && typeof parsed.position_notes === "object" ? parsed.position_notes : {},
          preset_labels: Array.isArray(parsed.preset_labels) && parsed.preset_labels.length ? parsed.preset_labels : state.userData.preset_labels,
        };
        scheduleSave(true);
        renderPresetLabelsEditor();
        applyFiltersAndRender();
        showToast("Yedek başarıyla geri yüklendi ✓", "success");
      } catch (err) {
        showToast("Yedek dosyası okunamadı: " + err.message, "error");
      } finally {
        e.target.value = "";
      }
    };
    reader.readAsText(file, "utf-8");
  }

  function renderPresetLabelsEditor() {
    const wrap = document.getElementById("presetLabelsEditor");
    const labels = state.userData.preset_labels || [];
    wrap.innerHTML = "";
    labels.forEach((lbl, idx) => {
      const span = document.createElement("span");
      span.className = "preset-chip-tag";
      span.innerHTML = `${escapeHtml(lbl)} <button type="button" title="Sil">×</button>`;
      span.querySelector("button").addEventListener("click", () => {
        state.userData.preset_labels.splice(idx, 1);
        scheduleSave(true);
        renderPresetLabelsEditor();
      });
      wrap.appendChild(span);
    });
  }

  function addPresetLabel() {
    const input = document.getElementById("newPresetInput");
    const val = input.value.trim();
    if (!val) return;
    if (!state.userData.preset_labels.includes(val)) {
      state.userData.preset_labels.push(val);
      scheduleSave(true);
      renderPresetLabelsEditor();
    }
    input.value = "";
  }

  document.addEventListener("DOMContentLoaded", init);
})();
