/**
 * 饗省雷達 Discount Radar — 主應用程式邏輯
 * 整合即時 GPS 定位、熱門商圈切換、真實門市 GPS 配對、多維度篩選排序、
 * 雙向互動地圖（含點擊即時查詢與地圖內即時更新）、收藏管理與社群優惠回報。
 */

import { CATEGORIES, PRESET_AREAS, resolveDealDates, resolveBrandLogoUrl, getFallbackIconSvg } from '../data/deals.js';
import {
  getCurrentPosition,
  reverseGeocode,
  geocodeAddress,
  calcDistanceMeters,
  formatDistance,
  estimateWalkMinutes
} from './geo.js';
import { fetchNearbyDeals } from './overpass.js';
import { DealMap, buildMapPreviewCardHtml } from './map.js';

const STORAGE_SAVED_KEY = 'tasteradar_saved_deals_v2';
const STORAGE_LEGACY_SAVED_KEY = 'tasteradar_saved_deals_v1';
const STORAGE_CUSTOM_KEY = 'tasteradar_custom_deals_v1';
const STORAGE_CALIBRATED_LOC_KEY = 'tasteradar_calibrated_loc_v1';

const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

const state = {
  location: {
    lat: PRESET_AREAS[0].lat,
    lng: PRESET_AREAS[0].lng,
    label: PRESET_AREAS[0].district,
    accuracy: 0,
    mode: 'gps', // 'gps' | 'calibrated' | 'map'
    presetId: ''
  },
  viewMode: 'grid', // 'grid' (首頁預設網格顯示) | 'map' (互動地圖模式)
  radius: 1500,
  category: 'all',
  onlyPromo: false,
  sortBy: 'distance',
  searchQuery: '',
  deals: [],
  customDeals: loadJsonStorage(STORAGE_CUSTOM_KEY, []),
  savedDealsMap: loadSavedDealsMap(),
  selectedDealId: null,
  scanMode: 'live_gps',
  liveOsmMatches: 0,
  matchedPromoCount: 0,
  lastUpdatedAt: '',
  isLoading: false,
  pendingMapCenter: null
};

function loadSavedDealsMap() {
  const v2 = loadJsonStorage(STORAGE_SAVED_KEY, null);
  if (v2 && typeof v2 === 'object' && !Array.isArray(v2)) {
    return v2;
  }
  // 清除無法跨區解析的舊版純 ID 收藏，避免角標與抽屜不一致
  try {
    localStorage.removeItem(STORAGE_LEGACY_SAVED_KEY);
  } catch {
    // ignore
  }
  return {};
}

let dealMap = null;
let toastTimer = null;
let loadRequestSeq = 0;

// DOM 參照
const el = {
  appSplash: document.getElementById('appSplash'),
  appShell: document.getElementById('appShell'),
  locationControl: document.getElementById('locationControl'),
  btnLocateMe: document.getElementById('btnLocateMe'),
  locateDot: document.getElementById('locateDot'),
  locationText: document.getElementById('locationText'),
  locationPopover: document.getElementById('locationPopover'),
  btnTriggerGps: document.getElementById('btnTriggerGps'),
  geocodeForm: document.getElementById('geocodeForm'),
  geocodeInput: document.getElementById('geocodeInput'),
  btnGeocodeSubmit: document.getElementById('btnGeocodeSubmit'),
  geocodeResults: document.getElementById('geocodeResults'),
  btnPickOnMap: document.getElementById('btnPickOnMap'),
  searchInput: document.getElementById('searchInput'),
  btnClearSearch: document.getElementById('btnClearSearch'),
  btnOpenReport: document.getElementById('btnOpenReport'),
  btnOpenSaved: document.getElementById('btnOpenSaved'),
  savedCountBadge: document.getElementById('savedCountBadge'),
  categoryTabs: document.getElementById('categoryTabs'),
  sortSelect: document.getElementById('sortSelect'),
  btnViewGrid: document.getElementById('btnViewGrid'),
  btnViewMap: document.getElementById('btnViewMap'),
  resultCount: document.getElementById('resultCount'),
  scanModeBadge: document.getElementById('scanModeBadge'),
  btnCalibrateLocation: document.getElementById('btnCalibrateLocation'),
  calibrateText: document.getElementById('calibrateText'),
  btnOnlyPromo: document.getElementById('btnOnlyPromo'),
  onlyPromoLabel: document.getElementById('onlyPromoLabel'),
  btnRescan: document.getElementById('btnRescan'),
  hotPicksSection: document.getElementById('hotPicksSection'),
  hotPicksGrid: document.getElementById('hotPicksGrid'),
  loadingSkeleton: document.getElementById('loadingSkeleton'),
  dealsGrid: document.getElementById('dealsGrid'),
  emptyState: document.getElementById('emptyState'),
  emptyTitle: document.getElementById('emptyTitle'),
  emptyDesc: document.getElementById('emptyDesc'),
  btnExpandRadius: document.getElementById('btnExpandRadius'),
  btnResetFilters: document.getElementById('btnResetFilters'),
  btnEmptyGoMap: document.getElementById('btnEmptyGoMap'),
  workspace: document.getElementById('workspace'),
  btnSearchArea: document.getElementById('btnSearchArea'),
  btnMapLiveRefresh: document.getElementById('btnMapLiveRefresh'),
  mapRefreshLabel: document.getElementById('mapRefreshLabel'),
  btnRecenterMap: document.getElementById('btnRecenterMap'),
  mapPreviewCard: document.getElementById('mapPreviewCard'),
  btnMobileToggleView: document.getElementById('btnMobileToggleView'),
  mobileToggleText: document.getElementById('mobileToggleText'),
  detailModal: document.getElementById('detailModal'),
  detailBrandHeader: document.getElementById('detailBrandHeader'),
  detailBody: document.getElementById('detailBody'),
  savedDrawer: document.getElementById('savedDrawer'),
  savedSummaryText: document.getElementById('savedSummaryText'),
  savedList: document.getElementById('savedList'),
  reportModal: document.getElementById('reportModal'),
  reportForm: document.getElementById('reportForm'),
  toast: document.getElementById('toast')
};

function loadJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJsonStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 忽略隱私模式儲存限制
  }
}

function refreshIcons() {
  if (window.lucide) {
    window.lucide.createIcons();
  }
}

function showToast(message) {
  el.toast.textContent = message;
  el.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.toast.classList.add('hidden');
  }, 2400);
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast(successMsg);
  }
}

/* ==========================================================================
   初始化控制項與事件綁定
   ========================================================================== */
function bindEvents() {
  // 點擊定位膠囊開關「設定查詢位置」彈層（可重抓 GPS 或輸入地名精準搜尋）
  el.btnLocateMe.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = el.locationPopover.classList.contains('hidden');
    el.locationPopover.classList.toggle('hidden', !isHidden);
    if (isHidden) {
      el.geocodeInput.focus();
      refreshIcons();
    }
  });

  // 彈層內點擊「重抓目前 GPS」
  el.btnTriggerGps.addEventListener('click', () => {
    el.locationPopover.classList.add('hidden');
    locateUser(true, true);
  });

  // 彈層內輸入地名／路名精準搜尋
  el.geocodeForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = el.geocodeInput.value.trim();
    if (!q) return;
    el.btnGeocodeSubmit.textContent = '搜尋中…';
    el.btnGeocodeSubmit.disabled = true;
    const results = await geocodeAddress(q);
    el.btnGeocodeSubmit.textContent = '搜尋';
    el.btnGeocodeSubmit.disabled = false;

    if (results.length === 0) {
      el.geocodeResults.innerHTML = `<div class="loc-result-detail" style="padding:8px 4px;">找不到「${escapeHtml(q)}」，請試試加上縣市或路名（如：桃園市龜山區長樂里）</div>`;
      el.geocodeResults.classList.remove('hidden');
      return;
    }

    el.geocodeResults.innerHTML = results
      .map(
        (r, i) => `
        <button type="button" class="loc-result-item" data-geo-idx="${i}">
          <div class="loc-result-name">${escapeHtml(r.shortName)}</div>
          <div class="loc-result-detail">${escapeHtml(r.detail)}</div>
        </button>
      `
      )
      .join('');
    el.geocodeResults.classList.remove('hidden');

    el.geocodeResults.querySelectorAll('[data-geo-idx]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const picked = results[Number(btn.dataset.geoIdx)];
        if (!picked) return;
        el.locationPopover.classList.add('hidden');
        el.geocodeInput.value = '';
        el.geocodeResults.classList.add('hidden');
        state.location = {
          lat: picked.lat,
          lng: picked.lng,
          label: picked.shortName,
          accuracy: 10,
          mode: 'calibrated',
          presetId: ''
        };
        el.locationText.textContent = picked.shortName;
        updateCalibrateBadge(10, 'calibrated');
        saveJsonStorage(STORAGE_CALIBRATED_LOC_KEY, {
          lat: picked.lat,
          lng: picked.lng,
          label: picked.shortName,
          display: picked.shortName
        });
        showToast(`已精準切換至：${picked.detail}`);
        await loadDealsForCurrentLocation(true, false);
      });
    });
  });

  // 彈層內點擊「直接到地圖上點選精確位置」
  el.btnPickOnMap.addEventListener('click', () => {
    el.locationPopover.classList.add('hidden');
    setViewMode('map');
    showToast('請直接點擊地圖上您所在的精確位置，即可立即鎖定！');
  });

  // 點擊彈層外部關閉
  document.addEventListener('click', (e) => {
    if (el.locationControl && !el.locationControl.contains(e.target)) {
      el.locationPopover.classList.add('hidden');
    }
  });

  // 搜尋關鍵字
  el.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value.trim();
    el.btnClearSearch.classList.toggle('hidden', !state.searchQuery);
    renderAllViews();
  });

  el.btnClearSearch.addEventListener('click', () => {
    state.searchQuery = '';
    el.searchInput.value = '';
    el.btnClearSearch.classList.add('hidden');
    el.searchInput.focus();
    renderAllViews();
  });

  // 分類切換
  el.categoryTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-category]');
    if (!btn) return;
    state.category = btn.dataset.category;
    renderAllViews();
  });

  // 搜尋半徑
  document.querySelectorAll('[data-radius]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-radius]').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      state.radius = Number(btn.dataset.radius);
      loadDealsForCurrentLocation();
    });
  });

  // 排序
  el.sortSelect.addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    renderAllViews();
  });

  // 「僅看優惠」開關（若存在才綁定）
  if (el.btnOnlyPromo) {
    el.btnOnlyPromo.addEventListener('click', () => {
      state.onlyPromo = !state.onlyPromo;
      el.btnOnlyPromo.classList.toggle('is-active', state.onlyPromo);
      el.btnOnlyPromo.setAttribute('aria-pressed', String(state.onlyPromo));
      renderAllViews();
    });
  }

  // 重新掃描（清單頂部按鈕）
  el.btnRescan.addEventListener('click', () => {
    triggerLiveRefresh();
  });

  // 地圖模式內「即時更新」按鈕
  el.btnMapLiveRefresh.addEventListener('click', () => {
    triggerLiveRefresh();
  });

  // 空狀態：擴大搜尋半徑
  el.btnExpandRadius.addEventListener('click', () => {
    const nextRadius = state.radius < 1500 ? 1500 : 3000;
    state.radius = nextRadius;
    document.querySelectorAll('[data-radius]').forEach((b) => {
      b.classList.toggle('is-active', Number(b.dataset.radius) === nextRadius);
    });
    loadDealsForCurrentLocation();
    showToast(`已擴大搜尋範圍至 ${nextRadius >= 1000 ? `${nextRadius / 1000}km` : `${nextRadius}m`}`);
  });

  // 空狀態：前往地圖點選
  el.btnEmptyGoMap.addEventListener('click', () => {
    setViewMode('map');
    showToast('請在地圖上雙指滑動或直接點擊其他區域查詢！');
  });

  // 重設篩選
  el.btnResetFilters.addEventListener('click', () => {
    state.category = 'all';
    state.onlyPromo = false;
    if (el.btnOnlyPromo) {
      el.btnOnlyPromo.classList.remove('is-active');
      el.btnOnlyPromo.setAttribute('aria-pressed', 'false');
    }
    state.searchQuery = '';
    el.searchInput.value = '';
    el.btnClearSearch.classList.add('hidden');
    renderAllViews();
  });

  // 地圖「以此區域重新查詢」
  el.btnSearchArea.addEventListener('click', async () => {
    if (!state.pendingMapCenter) return;
    const { lat, lng } = state.pendingMapCenter;
    await queryAtMapPoint(lat, lng, false);
  });

  // 地圖回到目前定位
  el.btnRecenterMap.addEventListener('click', () => {
    if (dealMap) {
      dealMap.setUserLocation(state.location.lat, state.location.lng, state.radius, true);
      el.btnSearchArea.classList.add('hidden');
    }
  });

  // 網格／地圖顯示模式切換
  if (el.btnViewGrid) {
    el.btnViewGrid.addEventListener('click', () => setViewMode('grid'));
  }
  if (el.btnViewMap) {
    el.btnViewMap.addEventListener('click', () => setViewMode('map'));
  }

  // 定位誤差手動校準提示按鈕 -> 直接切至地圖模式並引導點一下精確位置
  if (el.btnCalibrateLocation) {
    el.btnCalibrateLocation.addEventListener('click', () => {
      setViewMode('map');
      showToast('請直接點擊地圖上您目前所在的精確位置，即可立即鎖定！');
    });
  }

  // 手機版地圖／清單切換
  el.btnMobileToggleView.addEventListener('click', () => {
    setViewMode(state.viewMode === 'map' ? 'grid' : 'map');
  });

  // 地圖預覽卡互動
  el.mapPreviewCard.addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-action="close-preview"]');
    if (closeBtn) {
      hideMapPreview();
      return;
    }
    const detailBtn = e.target.closest('[data-action="open-detail"]');
    if (detailBtn) {
      const deal = getAllMergedDeals().find((d) => d.instanceId === detailBtn.dataset.id);
      if (deal) openDetailModal(deal);
      return;
    }
    const saveBtn = e.target.closest('[data-action="toggle-save"]');
    if (saveBtn) {
      toggleSaveDeal(saveBtn.dataset.id);
      const deal = getAllMergedDeals().find((d) => d.instanceId === saveBtn.dataset.id);
      if (deal) showMapPreview(deal);
    }
  });

  // 開啟收藏抽屜與回報彈窗
  el.btnOpenSaved.addEventListener('click', openSavedDrawer);
  el.btnOpenReport.addEventListener('click', () => {
    el.reportModal.classList.remove('hidden');
    document.getElementById('repStore').focus();
  });

  // 關閉 Modal / Drawer
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.closeModal).classList.add('hidden');
    });
  });

  [el.detailModal, el.savedDrawer, el.reportModal].forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.classList.add('hidden');
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      el.locationPopover.classList.add('hidden');
      el.detailModal.classList.add('hidden');
      el.savedDrawer.classList.add('hidden');
      el.reportModal.classList.add('hidden');
    }
  });

  // 提交社群回報優惠
  el.reportForm.addEventListener('submit', handleReportSubmit);
}

function setViewMode(mode) {
  const next = mode === 'map' ? 'map' : 'grid';
  state.viewMode = next;
  el.workspace.classList.toggle('is-grid-mode', next === 'grid');
  el.workspace.classList.toggle('is-map-mode', next === 'map');

  if (el.btnViewGrid) el.btnViewGrid.classList.toggle('is-active', next === 'grid');
  if (el.btnViewMap) el.btnViewMap.classList.toggle('is-active', next === 'map');

  if (el.mobileToggleText) {
    el.mobileToggleText.textContent = next === 'map' ? '返回網格' : '展開地圖';
  }
  const iconEl = document.getElementById('mobileToggleIcon');
  if (iconEl) {
    iconEl.setAttribute('data-lucide', next === 'map' ? 'layout-grid' : 'map');
    refreshIcons();
  }

  if (next === 'map' && dealMap) {
    dealMap.invalidateSize();
    setTimeout(() => {
      dealMap.renderDeals(getFilteredDeals());
    }, 150);
  }
}

function updateCalibrateBadge(accuracy, mode) {
  if (!el.btnCalibrateLocation) return;
  if (mode === 'gps' && accuracy > 250) {
    el.calibrateText.textContent = `誤差約 ±${accuracy}m · 點地圖校準`;
    el.btnCalibrateLocation.classList.remove('hidden');
  } else {
    el.btnCalibrateLocation.classList.add('hidden');
  }
}

/* ==========================================================================
   即時定位與資料載入
   ========================================================================== */
async function locateUser(showFeedback = false, clearSavedCalibration = false) {
  if (clearSavedCalibration) {
    try {
      localStorage.removeItem(STORAGE_CALIBRATED_LOC_KEY);
    } catch {
      // ignore
    }
  } else {
    // 若使用者先前在地圖上手動精準校準過位置（例如長樂里），開啟時優先沿用該精準座標
    const saved = loadJsonStorage(STORAGE_CALIBRATED_LOC_KEY, null);
    if (saved && Number.isFinite(saved.lat) && Number.isFinite(saved.lng)) {
      state.location = {
        lat: saved.lat,
        lng: saved.lng,
        label: saved.label || '已校準位置',
        accuracy: 10,
        mode: 'calibrated',
        presetId: ''
      };
      el.locationText.textContent = saved.display || saved.label || '已校準位置';
      updateCalibrateBadge(10, 'calibrated');
      await loadDealsForCurrentLocation();
      return;
    }
  }

  el.locateDot.classList.add('is-loading');
  el.locationText.textContent = '精準定位中…';

  try {
    const pos = await getCurrentPosition();
    const geo = await reverseGeocode(pos.lat, pos.lng);
    state.location = {
      lat: pos.lat,
      lng: pos.lng,
      label: geo.shortName,
      accuracy: pos.accuracy || 0,
      mode: 'gps',
      presetId: ''
    };
    el.locationText.textContent = geo.shortName;
    el.locateDot.classList.remove('is-loading');
    el.btnSearchArea.classList.add('hidden');
    updateCalibrateBadge(pos.accuracy || 0, 'gps');

    if (showFeedback) {
      if (pos.accuracy && pos.accuracy > 250) {
        showToast(`已定位至 ${geo.detail}（網路估算誤差約 ±${pos.accuracy}m，可切至地圖點一下精準校準）`);
      } else {
        showToast(`已精準定位至 ${geo.detail}`);
      }
    }
    await loadDealsForCurrentLocation();
  } catch (err) {
    el.locateDot.classList.remove('is-loading');
    const fallback = PRESET_AREAS[0];
    state.location = {
      lat: fallback.lat,
      lng: fallback.lng,
      label: fallback.district,
      accuracy: 999,
      mode: 'gps',
      presetId: ''
    };
    el.locationText.textContent = `${fallback.name}（預設）`;
    updateCalibrateBadge(999, 'gps');
    if (showFeedback) {
      showToast(err.message);
    }
    await loadDealsForCurrentLocation();
  }
}

/**
 * 地圖模式或清單觸發即時強制重新抓取真實門市 GPS 與優惠
 */
async function triggerLiveRefresh() {
  if (state.isLoading) return;
  // 若使用者剛剛拖曳地圖到新區域，直接以當前地圖畫面中心點刷新
  if (state.pendingMapCenter) {
    const { lat, lng } = state.pendingMapCenter;
    state.pendingMapCenter = null;
    await queryAtMapPoint(lat, lng, false, true);
    return;
  }
  showToast('正在即時掃描最新真實門市 GPS 與優惠…');
  await loadDealsForCurrentLocation(false, true);
  showToast(`已即時更新：找到 ${state.liveOsmMatches} 間附近真實門市`);
}

/**
 * 以地圖上指定座標（點擊地圖或拖曳區域查詢）立即更新位置並查詢附近優惠
 * 若是由使用者直接點擊地圖（saveCalibration=true），自動記住此精準位置以解決桌機網路定位漂移
 */
async function queryAtMapPoint(lat, lng, animateMap = true, forceRefresh = false, saveCalibration = false) {
  el.btnSearchArea.classList.add('hidden');
  el.locateDot.classList.add('is-loading');

  state.location = {
    lat,
    lng,
    label: '地圖選取位置',
    accuracy: 10,
    mode: saveCalibration ? 'calibrated' : 'map',
    presetId: ''
  };
  el.locationText.textContent = '查詢此地點中…';
  updateCalibrateBadge(10, 'calibrated');

  const loadPromise = loadDealsForCurrentLocation(animateMap, forceRefresh);

  const geo = await reverseGeocode(lat, lng);
  if (state.location.lat === lat && state.location.lng === lng) {
    const label = geo.road ? `${geo.shortName} · ${geo.road}` : geo.shortName;
    state.location.label = geo.shortName;
    el.locationText.textContent = label;
    if (saveCalibration) {
      saveJsonStorage(STORAGE_CALIBRATED_LOC_KEY, {
        lat,
        lng,
        label: geo.shortName,
        display: label
      });
    }
    showToast(`已精準鎖定查詢位置：${geo.detail}`);
  }
  el.locateDot.classList.remove('is-loading');
  await loadPromise;
}

function setMapRefreshLoading(loading) {
  if (!el.btnMapLiveRefresh) return;
  el.btnMapLiveRefresh.classList.toggle('is-loading', loading);
  if (el.mapRefreshLabel) {
    el.mapRefreshLabel.textContent = loading ? '更新中…' : '即時更新';
  }
}

async function loadDealsForCurrentLocation(animateMap = true, forceRefresh = false) {
  const reqId = ++loadRequestSeq;
  state.isLoading = true;
  setMapRefreshLoading(true);
  hideMapPreview();

  if (dealMap) {
    dealMap.setUserLocation(state.location.lat, state.location.lng, state.radius, animateMap);
  }

  // 若尚無清單或主動切換位置時，顯示輕量骨架與掃描提示，確保只呈現真實 GPS 門市
  el.loadingSkeleton.classList.remove('hidden');
  el.dealsGrid.innerHTML = '';
  el.emptyState.classList.add('hidden');
  el.hotPicksSection.classList.add('hidden');
  el.scanModeBadge.textContent = '正在精準掃描周邊真實門市 GPS…';
  el.scanModeBadge.classList.remove('is-curated');

  try {
    const result = await fetchNearbyDeals({
      lat: state.location.lat,
      lng: state.location.lng,
      radius: state.radius,
      forceRefresh
    });

    if (reqId !== loadRequestSeq) return;
    state.deals = result.deals;
    state.scanMode = result.mode;
    state.liveOsmMatches = result.liveOsmMatches;
    state.matchedPromoCount = result.matchedPromoCount || 0;
    state.lastUpdatedAt = result.fetchedAt || '';
  } finally {
    if (reqId === loadRequestSeq) {
      state.isLoading = false;
      setMapRefreshLoading(false);
      el.loadingSkeleton.classList.add('hidden');
      renderAllViews();
    }
  }
}

/* ==========================================================================
   合併資料、篩選與排序
   ========================================================================== */
function getAllMergedDeals() {
  const customEnriched = state.customDeals.map((d) => {
    const dist = calcDistanceMeters(state.location.lat, state.location.lng, d.lat, d.lng);
    const dates = resolveDealDates({ startOffsetDays: 0, endOffsetDays: d.endOffsetDays || 7 });
    return {
      ...d,
      ...dates,
      distance: dist,
      walkMinutes: estimateWalkMinutes(dist)
    };
  });

  // 合併系統掃描優惠與使用者自建優惠，並依半徑篩選（使用者剛新增的一定保留顯示）
  return [...customEnriched, ...state.deals].filter(
    (d) => d.sourceType === 'community' || d.distance <= state.radius + 150
  );
}

function getFilteredDeals() {
  const all = getAllMergedDeals();
  const q = state.searchQuery.toLowerCase();

  const filtered = all.filter((deal) => {
    if (state.category !== 'all' && deal.category !== state.category) return false;
    if (state.onlyPromo && !deal.hasOfficialPromo) return false;
    if (q) {
      const hay = [
        deal.brand,
        deal.storeName,
        deal.title,
        deal.summary,
        deal.badge,
        deal.code || '',
        ...(deal.tags || [])
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // 排序
  filtered.sort((a, b) => {
    if (state.sortBy === 'discount') {
      return (b.discountScore || 0) - (a.discountScore || 0) || a.distance - b.distance;
    }
    if (state.sortBy === 'expiring') {
      return a.daysLeft - b.daysLeft || a.distance - b.distance;
    }
    if (state.sortBy === 'popular') {
      return (b.popularity || 0) - (a.popularity || 0) || a.distance - b.distance;
    }
    return a.distance - b.distance;
  });

  return filtered;
}

/* ==========================================================================
   渲染 UI：分類列、精選、卡片、地圖
   ========================================================================== */
function renderAllViews() {
  const allNearby = getAllMergedDeals();
  const filtered = getFilteredDeals();

  renderCategoryTabs(allNearby);
  renderScanStatus(filtered.length);
  renderHotPicks(filtered);
  renderDealsGrid(filtered);
  updateSavedBadge();

  if (dealMap) {
    dealMap.renderDeals(filtered);
  }
  refreshIcons();
}

function renderCategoryTabs(allNearby) {
  const counts = { all: allNearby.length };
  allNearby.forEach((d) => {
    counts[d.category] = (counts[d.category] || 0) + 1;
  });

  el.categoryTabs.innerHTML = CATEGORIES.map((cat) => {
    const active = state.category === cat.id ? 'is-active' : '';
    const count = counts[cat.id] || 0;
    return `
      <button type="button" class="cat-tab ${active}" data-category="${cat.id}" role="tab" aria-selected="${Boolean(active)}" style="--cat-color:${cat.color}">
        <i data-lucide="${cat.icon}" class="cat-icon"></i>
        <span>${cat.label}</span>
        <span class="cat-count">${count}</span>
      </button>
    `;
  }).join('');
}

function renderScanStatus(count) {
  el.resultCount.textContent = String(count);
  const timeSuffix = state.lastUpdatedAt ? ` · ${state.lastUpdatedAt.slice(0, 5)} 更新` : '';
  if (state.liveOsmMatches > 0) {
    el.scanModeBadge.textContent = `連鎖真實 GPS 門市${timeSuffix}`;
    el.scanModeBadge.classList.remove('is-curated');
  } else {
    el.scanModeBadge.textContent = '此範圍暫無連鎖品牌門市，請擴大範圍或切至地圖點選';
    el.scanModeBadge.classList.add('is-curated');
  }
}

function renderHotPicks(filtered) {
  // 今日必搶精選：僅收錄真正有明確檔期優惠（買一送一／折扣碼／連鎖活動）的門市，不把一般在地小店混入
  if (state.searchQuery) {
    el.hotPicksSection.classList.add('hidden');
    return;
  }

  const officialPromos = filtered.filter((d) => d.hasOfficialPromo);
  if (officialPromos.length < 2) {
    el.hotPicksSection.classList.add('hidden');
    return;
  }

  const picks = [...officialPromos]
    .sort((a, b) => {
      const scoreA = (a.dealType === 'bogo' ? 20 : 0) + (a.isUrgent ? 15 : 0) + (a.discountScore || 0);
      const scoreB = (b.dealType === 'bogo' ? 20 : 0) + (b.isUrgent ? 15 : 0) + (b.discountScore || 0);
      return scoreB - scoreA;
    })
    .slice(0, 3);

  el.hotPicksSection.classList.remove('hidden');
  el.hotPicksGrid.innerHTML = picks
    .map(
      (deal) => `
      <button type="button" class="hot-mini-card" data-hot-id="${deal.instanceId}">
        <div class="hot-mini-top">
          <span class="hot-mini-brand">${escapeHtml(deal.brand)}</span>
          <span class="hot-mini-badge">${escapeHtml(deal.badge)}</span>
        </div>
        <p class="hot-mini-title">${escapeHtml(deal.title)}</p>
        <div class="hot-mini-foot">
          <span>${formatDistance(deal.distance)}</span>
          <span>${deal.isUrgent ? `🔥 剩 ${deal.daysLeft} 天` : `至 ${deal.endStr}`}</span>
        </div>
      </button>
    `
    )
    .join('');

  el.hotPicksGrid.querySelectorAll('[data-hot-id]').forEach((card) => {
    card.addEventListener('click', () => {
      const deal = picks.find((d) => d.instanceId === card.dataset.hotId);
      if (deal) {
        selectDealOnMapAndList(deal);
        openDetailModal(deal);
      }
    });
  });
}

function buildBrandAvatarInner(deal) {
  const logoHtml = deal.logoUrl
    ? `<img class="brand-logo-img" src="${escapeHtml(deal.logoUrl)}" alt="" loading="lazy" onload="if(this.naturalWidth>=24){this.classList.add('is-loaded');this.parentElement.classList.add('has-logo');}" onerror="this.remove();" />`
    : '';
  return `<span class="brand-fallback-mark">${getFallbackIconSvg(deal)}</span>${logoHtml}`;
}

function renderDealsGrid(filtered) {
  if (filtered.length === 0) {
    el.dealsGrid.innerHTML = '';
    // 動態調整空狀態智慧按鈕（擴大半徑／顯示全部）
    if (state.radius < 3000) {
      const nextLabel = state.radius < 1500 ? '1.5km' : '3km';
      el.btnExpandRadius.textContent = `擴大至 ${nextLabel} 搜尋`;
      el.btnExpandRadius.classList.remove('hidden');
    } else {
      el.btnExpandRadius.classList.add('hidden');
    }
    const hasFilter = state.category !== 'all' || state.onlyPromo || Boolean(state.searchQuery);
    el.btnResetFilters.classList.toggle('hidden', !hasFilter);
    el.emptyTitle.textContent = state.onlyPromo
      ? '此範圍暫無符合的連鎖檔期優惠'
      : '此條件下暫時沒有符合的附近門市';
    el.emptyDesc.textContent = state.onlyPromo
      ? '您可以擴大搜尋半徑，或關閉「僅看優惠」瀏覽附近所有真實在地餐飲與手搖好店！'
      : '試試擴大搜尋半徑、清除篩選條件，或切至地圖點選鄰近商圈位置。';
    el.emptyState.classList.remove('hidden');
    return;
  }

  el.emptyState.classList.add('hidden');
  el.dealsGrid.innerHTML = filtered
    .map((deal, idx) => {
      const isSaved = Boolean(state.savedDealsMap[deal.instanceId]);
      const isSelected = state.selectedDealId === deal.instanceId;
      const cat = CATEGORY_MAP[deal.category] || CATEGORY_MAP.all;
      const staggerMs = Math.min(idx, 7) * 38;

      const statusBadgeHtml = deal.hasOfficialPromo
        ? deal.isUrgent
          ? `<span class="urgent-badge">倒數 ${deal.daysLeft === 0 ? '最後一天' : `${deal.daysLeft} 天`}</span>`
          : `<span class="normal-days-badge">剩 ${deal.daysLeft} 天</span>`
        : `<span class="normal-days-badge">現場公告</span>`;

      const footerLeftText = deal.hasOfficialPromo
        ? `期間 ${deal.dateRange}`
        : deal.address || '附近實景門市';

      return `
        <article class="deal-card is-animated-in ${isSelected ? 'is-selected' : ''}" data-deal-id="${deal.instanceId}" style="--stagger-delay:${staggerMs}ms">
          <div class="card-head">
            <div class="card-brand-wrap">
              <div class="brand-avatar" style="background:${deal.brandBg};color:${deal.brandColor}">
                ${buildBrandAvatarInner(deal)}
              </div>
              <div class="card-store-info">
                <h2 class="card-brand-name">${escapeHtml(deal.brand)}</h2>
                <div class="card-distance-line">
                  <span class="card-distance-strong">${formatDistance(deal.distance)}</span>
                  <span>· 步行 ${deal.walkMinutes} 分</span>
                  <span>· ${cat.label}</span>
                </div>
              </div>
            </div>
            <div class="card-head-right">
              <button
                type="button"
                class="btn-heart ${isSaved ? 'is-saved' : ''}"
                data-action="save"
                title="${isSaved ? '取消收藏' : '收藏優惠'}"
                aria-label="${isSaved ? '取消收藏' : '收藏優惠'}"
              >
                ${isSaved ? '♥' : '♡'}
              </button>
            </div>
          </div>

          <div class="card-badges-row">
            <span class="deal-highlight-badge" style="background:${deal.brandBg};color:${deal.brandColor}">
              ${escapeHtml(deal.badge)}
            </span>
            ${statusBadgeHtml}
            ${
              deal.sourceType === 'community'
                ? `<span class="live-dot-tag">我分享的</span>`
                : deal.hasOfficialPromo
                ? `<span class="live-dot-tag">實景優惠</span>`
                : ''
            }
          </div>

          <h3 class="card-title">${escapeHtml(deal.title)}</h3>
          <p class="card-summary">${escapeHtml(deal.summary)}</p>

          <div class="card-tags">
            ${(deal.tags || [])
              .slice(0, 3)
              .map((t) => `<span class="mini-tag">#${escapeHtml(t)}</span>`)
              .join('')}
          </div>

          <div class="card-footer">
            <span class="card-period" title="${escapeHtml(footerLeftText)}">${escapeHtml(footerLeftText)}</span>
            <div class="card-actions">
              <button type="button" class="btn-pin-locate" data-action="locate-pin" title="在地圖上檢視" aria-label="在地圖上檢視">
                <i data-lucide="map-pin" class="icon-xs"></i>
              </button>
              ${
                deal.code
                  ? `<button type="button" class="btn-copy-code" data-action="copy-code" title="點擊複製優惠碼">
                      <i data-lucide="copy" class="icon-xs"></i>
                      <span>${escapeHtml(deal.code)}</span>
                    </button>`
                  : `<button type="button" class="btn-card-detail" data-action="detail">${deal.hasOfficialPromo ? '看領取方式' : '詳情與導航'}</button>`
              }
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  // 綁定卡片交互與地圖聯動
  el.dealsGrid.querySelectorAll('.deal-card').forEach((cardEl) => {
    const id = cardEl.dataset.dealId;
    const deal = filtered.find((d) => d.instanceId === id);
    if (!deal) return;

    cardEl.addEventListener('mouseenter', () => {
      if (dealMap) dealMap.setHoveredDeal(id);
    });
    cardEl.addEventListener('mouseleave', () => {
      if (dealMap) dealMap.setHoveredDeal(null);
    });

    cardEl.addEventListener('click', (e) => {
      const saveBtn = e.target.closest('[data-action="save"]');
      if (saveBtn) {
        e.stopPropagation();
        toggleSaveDeal(id);
        return;
      }

      const copyBtn = e.target.closest('[data-action="copy-code"]');
      if (copyBtn) {
        e.stopPropagation();
        copyText(deal.code, `已複製優惠碼「${deal.code}」`);
        return;
      }

      const pinBtn = e.target.closest('[data-action="locate-pin"]');
      if (pinBtn) {
        e.stopPropagation();
        if (state.viewMode !== 'map') {
          setViewMode('map');
          setTimeout(() => selectDealOnMapAndList(deal), 180);
        } else {
          selectDealOnMapAndList(deal);
        }
        return;
      }

      selectDealOnMapAndList(deal);
      openDetailModal(deal);
    });
  });
}

/* ==========================================================================
   地圖選取與預覽卡
   ========================================================================== */
function selectDealOnMapAndList(deal) {
  state.selectedDealId = deal.instanceId;
  if (dealMap) {
    dealMap.focusDeal(deal);
  }
  showMapPreview(deal);

  el.dealsGrid.querySelectorAll('.deal-card').forEach((c) => {
    c.classList.toggle('is-selected', c.dataset.dealId === deal.instanceId);
  });
}

function showMapPreview(deal) {
  const isSaved = Boolean(state.savedDealsMap[deal.instanceId]);
  el.mapPreviewCard.innerHTML = buildMapPreviewCardHtml(deal, isSaved);
  el.mapPreviewCard.classList.remove('hidden');
}

function hideMapPreview() {
  el.mapPreviewCard.classList.add('hidden');
  state.selectedDealId = null;
  if (dealMap) {
    dealMap.setActiveDeal(null, false);
  }
}

/* ==========================================================================
   詳情 Modal
   ========================================================================== */
function openDetailModal(deal) {
  // 開啟詳情彈窗時自動收起背景地圖預覽氣泡，避免兩個對話框重疊
  el.mapPreviewCard.classList.add('hidden');
  const isSaved = Boolean(state.savedDealsMap[deal.instanceId]);
  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `${deal.brand} ${deal.lat},${deal.lng}`
  )}`;
  const searchOfficialUrl = `https://www.google.com/search?q=${encodeURIComponent(
    deal.searchQuery || `${deal.brand} 最新優惠`
  )}`;

  const statusPillHtml = deal.hasOfficialPromo
    ? `<span class="${deal.isUrgent ? 'urgent-badge' : 'normal-days-badge'}">${deal.daysLeft === 0 ? '今日截止' : `剩餘 ${deal.daysLeft} 天`}</span>`
    : `<span class="normal-days-badge">依門市現場公告</span>`;

  const savingCellText = deal.savingAmount > 0 ? `約 $${deal.savingAmount} 元` : '依現場菜單優惠';

  el.detailBrandHeader.innerHTML = `
    <div class="detail-brand-avatar" style="background:${deal.brandBg};color:${deal.brandColor}">
      ${buildBrandAvatarInner(deal)}
    </div>
    <div>
      <h2 id="detailTitle" class="detail-store-title">${escapeHtml(deal.storeName || deal.brand)}</h2>
      <p class="detail-store-sub">
        ${formatDistance(deal.distance)} · 步行約 ${deal.walkMinutes} 分鐘 · ${escapeHtml(deal.sourceLabel)}
      </p>
    </div>
  `;

  el.detailBody.innerHTML = `
    <div class="detail-hero-box">
      <div class="card-badges-row">
        <span class="deal-highlight-badge" style="background:${deal.brandBg};color:${deal.brandColor}">
          ${escapeHtml(deal.badge)}
        </span>
        ${statusPillHtml}
      </div>
      <h3 class="detail-hero-title">${escapeHtml(deal.title)}</h3>
      <p class="detail-hero-desc">${escapeHtml(deal.summary)}</p>
    </div>

    ${
      deal.code
        ? `
      <div class="detail-code-box">
        <div>
          <div class="code-label">優惠代碼（點右側一鍵複製）</div>
          <div class="code-value">${escapeHtml(deal.code)}</div>
        </div>
        <button type="button" id="btnDetailCopy" class="btn-primary-pill">
          <i data-lucide="copy" class="icon-sm"></i>
          <span>複製代碼</span>
        </button>
      </div>
    `
        : ''
    }

    <div class="detail-info-grid">
      <div class="info-cell">
        <div class="info-cell-label">活動期間</div>
        <div class="info-cell-value">${deal.dateRange}</div>
      </div>
      <div class="info-cell">
        <div class="info-cell-label">預估可省</div>
        <div class="info-cell-value">${savingCellText}</div>
      </div>
      <div class="info-cell" style="grid-column: span 2;">
        <div class="info-cell-label">使用與領取方式</div>
        <div class="info-cell-value">${escapeHtml(deal.howToUse || '門市現場點餐即享優惠')}</div>
      </div>
      <div class="info-cell" style="grid-column: span 2;">
        <div class="info-cell-label">門市參考位置</div>
        <div class="info-cell-value">${escapeHtml(deal.address || '定位周邊門市')}</div>
      </div>
    </div>

    <h4 class="detail-section-title">注意事項與細則</h4>
    <ul class="detail-notes">
      ${(deal.notes || ['實際優惠內容與供應狀況請以門市現場或品牌官方公告為準。'])
        .map((n) => `<li>${escapeHtml(n)}</li>`)
        .join('')}
    </ul>

    <div class="detail-action-row">
      <a href="${mapsUrl}" target="_blank" rel="noopener" class="btn-primary-pill">
        <i data-lucide="navigation" class="icon-sm"></i>
        <span>Google 地圖導航</span>
      </a>
      <a href="${searchOfficialUrl}" target="_blank" rel="noopener" class="btn-secondary-pill">
        <i data-lucide="external-link" class="icon-sm"></i>
        <span>查核最新官方公告</span>
      </a>
    </div>

    <div class="detail-sub-actions">
      <button type="button" id="btnDetailSave" class="btn-ghost" style="flex:1">
        ${isSaved ? '♥ 已收藏至省錢清單' : '♡ 加入我的收藏'}
      </button>
      <button type="button" id="btnDetailShare" class="btn-ghost" style="flex:1">
        分享優惠給朋友
      </button>
    </div>
  `;

  el.detailModal.classList.remove('hidden');
  refreshIcons();

  const btnCopy = document.getElementById('btnDetailCopy');
  if (btnCopy) {
    btnCopy.addEventListener('click', () => copyText(deal.code, `已複製優惠碼「${deal.code}」`));
  }

  document.getElementById('btnDetailSave').addEventListener('click', () => {
    toggleSaveDeal(deal.instanceId, deal);
    openDetailModal(deal);
  });

  document.getElementById('btnDetailShare').addEventListener('click', () => {
    const shareText = `【附近優惠分享】${deal.brand}｜${deal.badge}\n${deal.title}\n地址：${deal.address}\n期間：${deal.dateRange}${
      deal.code ? `\n優惠碼：${deal.code}` : ''
    }\n（來自 饗省雷達 Discount Radar）`;
    copyText(shareText, '已複製優惠分享文案，貼上即可傳給朋友！');
  });
}

/* ==========================================================================
   我的收藏抽屜（跨地點持久化保存完整優惠快照，切換地區永不消失）
   ========================================================================== */
function toggleSaveDeal(instanceId, dealObj = null) {
  if (state.savedDealsMap[instanceId]) {
    delete state.savedDealsMap[instanceId];
    showToast('已從收藏清單移除');
  } else {
    const found = dealObj || getAllMergedDeals().find((d) => d.instanceId === instanceId);
    if (!found) return;
    state.savedDealsMap[instanceId] = {
      ...found,
      savedAt: Date.now()
    };
    showToast('已加入我的省錢收藏 ♥');
  }
  saveJsonStorage(STORAGE_SAVED_KEY, state.savedDealsMap);
  renderAllViews();
}

function updateSavedBadge() {
  const count = Object.keys(state.savedDealsMap).length;
  el.savedCountBadge.textContent = String(count);
  el.savedCountBadge.classList.toggle('hidden', count === 0);
}

function openSavedDrawer() {
  // 直接從持久化快照取出所有收藏，並依目前所在位置即時重算最新距離
  const savedDeals = Object.values(state.savedDealsMap)
    .map((d) => {
      const dist =
        Number.isFinite(d.lat) && Number.isFinite(d.lng)
          ? calcDistanceMeters(state.location.lat, state.location.lng, d.lat, d.lng)
          : d.distance || 0;
      return {
        ...d,
        distance: dist,
        walkMinutes: estimateWalkMinutes(dist)
      };
    })
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));

  const totalSaving = savedDeals.reduce((sum, d) => sum + (d.savingAmount || 0), 0);

  el.savedSummaryText.textContent =
    savedDeals.length > 0
      ? totalSaving > 0
        ? `共收藏 ${savedDeals.length} 間門市 · 預估可省約 $${totalSaving}`
        : `共收藏 ${savedDeals.length} 間關注門市（跨區皆可查看）`
      : '點擊卡片右上角愛心即可收藏想吃的優惠';

  if (savedDeals.length === 0) {
    el.savedList.innerHTML = `
      <div class="empty-state" style="padding:34px 16px;">
        <p style="margin:0;">目前還沒有收藏的優惠喔！<br/>逛逛附近手搖與餐廳優惠，把喜歡的存起來吧。</p>
      </div>
    `;
  } else {
    el.savedList.innerHTML = savedDeals
      .map(
        (deal) => `
        <div class="saved-item">
          <div class="saved-item-top">
            <span class="saved-item-brand">${escapeHtml(deal.brand)}</span>
            <span class="deal-highlight-badge" style="background:${deal.brandBg};color:${deal.brandColor}">
              ${escapeHtml(deal.badge)}
            </span>
          </div>
          <p class="saved-item-title">${escapeHtml(deal.title)}</p>
          <div class="saved-item-foot">
            <span class="card-period">${formatDistance(deal.distance)} · ${escapeHtml(deal.address || deal.dateRange)}</span>
            <div style="display:flex;gap:6px;">
              <button type="button" class="btn-card-detail" data-saved-open="${deal.instanceId}">看詳情</button>
              <button type="button" class="btn-ghost" style="height:32px;padding:0 10px;font-size:12px;" data-saved-remove="${deal.instanceId}">移除</button>
            </div>
          </div>
        </div>
      `
      )
      .join('');

    el.savedList.querySelectorAll('[data-saved-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const deal = savedDeals.find((d) => d.instanceId === btn.dataset.savedOpen);
        if (deal) {
          el.savedDrawer.classList.add('hidden');
          openDetailModal(deal);
        }
      });
    });

    el.savedList.querySelectorAll('[data-saved-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        toggleSaveDeal(btn.dataset.savedRemove);
        openSavedDrawer();
      });
    });
  }

  el.savedDrawer.classList.remove('hidden');
}

/* ==========================================================================
   回報附近優惠表單提交
   ========================================================================== */
function handleReportSubmit(e) {
  e.preventDefault();
  const store = document.getElementById('repStore').value.trim();
  const category = document.getElementById('repCategory').value;
  const dealType = 'discount';
  const badge = document.getElementById('repBadge').value.trim();
  const savingAmount = Number(document.getElementById('repSaving').value) || 30;
  const title = document.getElementById('repTitle').value.trim();
  const code = document.getElementById('repCode').value.trim() || null;
  const days = Math.max(1, Number(document.getElementById('repDays').value) || 7);
  const desc =
    document.getElementById('repDesc').value.trim() ||
    '由使用者分享的附近實地優惠情報，前往消費前請確認門市現場公告。';

  if (!store || !badge || !title) return;

  const cat = CATEGORY_MAP[category] || CATEGORY_MAP.all;
  // 稍微偏移一點點座標，避免跟使用者定位藍點完全重疊
  const lat = state.location.lat + (Math.random() - 0.5) * 0.0022;
  const lng = state.location.lng + (Math.random() - 0.5) * 0.0022;

  const newDeal = {
    id: `custom-${Date.now()}`,
    instanceId: `custom-${Date.now()}`,
    brand: store,
    logoUrl: resolveBrandLogoUrl(store),
    storeName: store,
    shortMark: store.slice(0, 1),
    brandColor: cat.color,
    brandBg: cat.bg,
    category,
    dealType,
    badge,
    pinLabel: badge.slice(0, 6),
    title,
    summary: desc,
    savingAmount,
    discountScore: 92,
    popularity: 90,
    code,
    howToUse: code ? `結帳時輸入或出示優惠碼 ${code}` : '現場消費出示或告知活動即可享優惠',
    startOffsetDays: 0,
    endOffsetDays: days,
    tags: ['在地情報', '使用者回報'],
    notes: ['此優惠由您手動新增並儲存在本機瀏覽器中。'],
    address: `${state.location.label}附近（社群回報點位）`,
    lat,
    lng,
    hasOfficialPromo: true,
    sourceType: 'community',
    sourceLabel: '社群回報優惠',
    searchQuery: `${store} 優惠`
  };

  state.customDeals.unshift(newDeal);
  saveJsonStorage(STORAGE_CUSTOM_KEY, state.customDeals);

  el.reportForm.reset();
  el.reportModal.classList.add('hidden');
  state.category = 'all';
  renderAllViews();
  selectDealOnMapAndList(newDeal);
  showToast(`已成功發布「${store}」優惠到附近地圖！`);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ==========================================================================
   進入 APP 開場動畫控制（約 1.45 秒優雅淡出，支援點擊略過與無障礙降動）
   ========================================================================== */
function initSplashIntro() {
  if (!el.appSplash) return;

  let dismissed = false;
  const dismissSplash = (instant = false) => {
    if (dismissed) return;
    dismissed = true;
    if (el.appShell) {
      el.appShell.classList.remove('is-entering');
      el.appShell.classList.add('is-revealed');
    }
    if (instant) {
      el.appSplash.classList.add('is-done');
      return;
    }
    el.appSplash.classList.add('is-leaving');
    setTimeout(() => {
      el.appSplash.classList.add('is-done');
    }, 500);
  };

  // 若系統啟用減少動態效果，迅速平滑淡出
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    setTimeout(() => dismissSplash(true), 220);
    return;
  }

  // 點擊任意處可立即略過開場動畫
  el.appSplash.addEventListener('click', () => dismissSplash(false), { once: true });

  // 約 1.48 秒完整播完雷達掃描與品牌亮相後，流暢揭開主畫面
  setTimeout(() => dismissSplash(false), 1480);
}

/* ==========================================================================
   啟動主程式
   ========================================================================== */
function bootstrap() {
  initSplashIntro();
  bindEvents();
  refreshIcons();

  dealMap = new DealMap('dealMap', {
    onSelectDeal: (deal) => {
      state.selectedDealId = deal.instanceId;
      showMapPreview(deal);
      const card = el.dealsGrid.querySelector(`[data-deal-id="${deal.instanceId}"]`);
      if (card) {
        el.dealsGrid.querySelectorAll('.deal-card').forEach((c) => c.classList.remove('is-selected'));
        card.classList.add('is-selected');
        card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    },
    onMapMoved: (center) => {
      const movedDist = calcDistanceMeters(state.location.lat, state.location.lng, center.lat, center.lng);
      if (movedDist > 220) {
        state.pendingMapCenter = center;
        el.btnSearchArea.classList.remove('hidden');
      }
    },
    onMapClick: ({ lat, lng }) => {
      queryAtMapPoint(lat, lng, true, false, true);
    }
  });

  dealMap.init(state.location.lat, state.location.lng, state.radius);
  setViewMode('grid');

  // 開啟時自動嘗試高精度即時 GPS 定位（若曾於地圖校準則沿用精準位置）
  locateUser(false);
}

bootstrap();
