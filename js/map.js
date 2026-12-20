/**
 * Leaflet 互動淺色地圖模組
 * - 採用 CartoDB Voyager 淺色極簡圖磚，與淺色 UI 完美融合
 * - 自訂 Airbnb 風格圓潤優惠標籤氣泡（Pill Markers）
 * - 支援定位雷達圈、卡片懸停聯動、拖曳後「搜尋此區域」觸發
 */

import { CATEGORIES, getFallbackIconSvg } from '../data/deals.js';
import { formatDistance } from './geo.js';

const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

export class DealMap {
  constructor(containerId, { onSelectDeal, onMapMoved, onMapClick }) {
    this.containerId = containerId;
    this.onSelectDeal = onSelectDeal;
    this.onMapMoved = onMapMoved;
    this.onMapClick = onMapClick;
    this.map = null;
    this.userMarker = null;
    this.radiusCircle = null;
    this.markers = new Map();
    this.activeDealId = null;
    this.hoveredDealId = null;
    this.suppressMoveEvent = false;
  }

  init(lat, lng, radiusMeters) {
    if (this.map) return;

    this.map = L.map(this.containerId, {
      center: [lat, lng],
      zoom: this.radiusToZoom(radiusMeters),
      zoomControl: false,
      attributionControl: true,
      scrollWheelZoom: false,
      touchZoom: true,
      dragging: true,
      tap: false
    });

    this.enableTwoFingerPan();

    // 採用免 API Key 的 OpenStreetMap 標準中文街道圖磚，搭配 CSS 淺色柔霧濾鏡呈現清透質感
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19
    }).addTo(this.map);

    L.control.zoom({ position: 'bottomright' }).addTo(this.map);

    this.map.on('moveend', () => {
      if (this.suppressMoveEvent) {
        this.suppressMoveEvent = false;
        return;
      }
      const center = this.map.getCenter();
      if (this.onMapMoved) {
        this.onMapMoved({ lat: center.lat, lng: center.lng });
      }
    });

    // 支援使用者直接點擊地圖任意空白位置，立即以該點查詢附近優惠
    this.map.on('click', (e) => {
      if (!e || !e.latlng) return;
      const target = e.originalEvent && e.originalEvent.target;
      if (target && target.closest && target.closest('.deal-pill, .leaflet-control')) {
        return;
      }
      const { lat, lng } = e.latlng;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      if (this.onMapClick) {
        this.onMapClick({ lat, lng });
      }
    });

    this.setUserLocation(lat, lng, radiusMeters, false);
  }

  /**
   * 完整支援雙指滑動移動地圖：
   * 1. 觸控板雙指滑動（wheel 事件）直接絲滑平移地圖；Ctrl/Pinch 雙指捏合則執行縮放
   * 2. 觸控螢幕雙指滑動（2-finger touchmove）追蹤雙指中心位移同步平移地圖
   */
  enableTwoFingerPan() {
    const container = this.map.getContainer();
    let wheelEndTimer = null;
    let lastZoomTime = 0;

    // 觸控板雙指滑動平移 / 雙指捏合縮放
    container.addEventListener(
      'wheel',
      (e) => {
        // 若事件發生在浮動預覽卡內則不攔截
        if (e.target && e.target.closest && e.target.closest('.map-preview-card')) {
          return;
        }
        e.preventDefault();

        // 觸控板雙指捏合縮放（瀏覽器會帶 ctrlKey=true）或按住 Ctrl/Cmd 滾輪縮放
        if (e.ctrlKey || e.metaKey) {
          const now = Date.now();
          if (now - lastZoomTime < 140) return;
          lastZoomTime = now;
          if (e.deltaY < 0) {
            this.map.zoomIn(1);
          } else if (e.deltaY > 0) {
            this.map.zoomOut(1);
          }
          return;
        }

        // 一般雙指滑動：依 deltaX / deltaY 即時平滑移動地圖
        const multiplier = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? 120 : 1;
        const dx = e.deltaX * multiplier;
        const dy = e.deltaY * multiplier;
        if (dx !== 0 || dy !== 0) {
          this.map.panBy([dx, dy], { animate: false });
          clearTimeout(wheelEndTimer);
          wheelEndTimer = setTimeout(() => {
            const center = this.map.getCenter();
            if (this.onMapMoved) {
              this.onMapMoved({ lat: center.lat, lng: center.lng });
            }
          }, 180);
        }
      },
      { passive: false }
    );

    // 觸控螢幕雙指同步滑動平移補強
    let prevTwoFingerMid = null;
    let prevTwoFingerDist = null;

    container.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length === 2) {
          const [t1, t2] = [e.touches[0], e.touches[1]];
          prevTwoFingerMid = {
            x: (t1.clientX + t2.clientX) / 2,
            y: (t1.clientY + t2.clientY) / 2
          };
          prevTwoFingerDist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
        } else {
          prevTwoFingerMid = null;
          prevTwoFingerDist = null;
        }
      },
      { passive: true }
    );

    container.addEventListener(
      'touchmove',
      (e) => {
        if (e.touches.length === 2 && prevTwoFingerMid) {
          const [t1, t2] = [e.touches[0], e.touches[1]];
          const mid = {
            x: (t1.clientX + t2.clientX) / 2,
            y: (t1.clientY + t2.clientY) / 2
          };
          const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
          const distDelta = Math.abs(dist - (prevTwoFingerDist || dist));
          const moveDx = prevTwoFingerMid.x - mid.x;
          const moveDy = prevTwoFingerMid.y - mid.y;

          // 若兩指間距變化極小（代表使用者在做雙指同向滑動平移而非捏合縮放），即時平移地圖
          if (distDelta < 10 && (Math.abs(moveDx) > 0.5 || Math.abs(moveDy) > 0.5)) {
            this.map.panBy([moveDx, moveDy], { animate: false });
          }

          prevTwoFingerMid = mid;
          prevTwoFingerDist = dist;
        }
      },
      { passive: true }
    );

    container.addEventListener(
      'touchend',
      () => {
        prevTwoFingerMid = null;
        prevTwoFingerDist = null;
      },
      { passive: true }
    );
  }

  radiusToZoom(radius) {
    if (radius <= 500) return 16;
    if (radius <= 1000) return 15;
    if (radius <= 2000) return 14;
    return 13;
  }

  setUserLocation(lat, lng, radiusMeters, animate = true) {
    if (!this.map) return;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

    this.lastTarget = { lat, lng, radiusMeters };

    if (this.userMarker) {
      this.userMarker.setLatLng([lat, lng]);
    } else {
      const userIcon = L.divIcon({
        className: 'user-location-marker',
        html: `
          <div class="user-dot-wrap" aria-label="目前位置">
            <span class="user-dot-pulse"></span>
            <span class="user-dot-core"></span>
          </div>
        `,
        iconSize: [28, 28],
        iconAnchor: [14, 14]
      });
      this.userMarker = L.marker([lat, lng], {
        icon: userIcon,
        zIndexOffset: 1000,
        interactive: false
      }).addTo(this.map);
    }

    if (this.radiusCircle) {
      this.radiusCircle.setLatLng([lat, lng]);
      this.radiusCircle.setRadius(radiusMeters);
    } else {
      this.radiusCircle = L.circle([lat, lng], {
        radius: radiusMeters,
        color: '#F05A37',
        weight: 1.5,
        opacity: 0.35,
        fillColor: '#F05A37',
        fillOpacity: 0.06,
        dashArray: '6 6',
        interactive: false
      }).addTo(this.map);
    }

    this.suppressMoveEvent = true;
    const zoom = this.radiusToZoom(radiusMeters);
    const size = this.map.getSize();
    const hasVisibleCanvas = size && size.x > 0 && size.y > 0;

    try {
      if (animate && hasVisibleCanvas) {
        this.map.flyTo([lat, lng], zoom, { duration: 0.65 });
      } else {
        this.map.setView([lat, lng], zoom, { animate: false });
      }
    } catch {
      this.map.setView([lat, lng], zoom, { animate: false });
    }
  }

  renderDeals(deals) {
    if (!this.map) return;

    // 清除既有標記
    this.markers.forEach((m) => this.map.removeLayer(m));
    this.markers.clear();

    deals.forEach((deal) => {
      const cat = CATEGORY_MAP[deal.category] || CATEGORY_MAP.all;
      const isSelected = deal.instanceId === this.activeDealId;
      const pillIcon = this.createPillIcon(deal, cat, isSelected, false);

      const marker = L.marker([deal.lat, deal.lng], {
        icon: pillIcon,
        zIndexOffset: isSelected ? 900 : 100
      }).addTo(this.map);

      marker._deal = deal;
      marker._cat = cat;

      marker.on('click', (e) => {
        if (e && e.originalEvent) {
          L.DomEvent.stopPropagation(e);
        }
        this.setActiveDeal(deal.instanceId, true);
        if (this.onSelectDeal) {
          this.onSelectDeal(deal);
        }
      });

      this.markers.set(deal.instanceId, marker);
    });
  }

  createPillIcon(deal, cat, isActive, isHovered) {
    const stateClass = isActive ? 'is-active' : isHovered ? 'is-hovered' : '';
    const urgentDot = deal.isUrgent ? '<span class="pin-urgent-dot"></span>' : '';
    const labelText = deal.pinLabel || deal.badge || '優惠';

    return L.divIcon({
      className: 'deal-pill-wrapper',
      html: `
        <button type="button" class="deal-pill ${stateClass}" style="--pin-accent:${cat.color}">
          <span class="pin-cat-dot"></span>
          <span class="pin-text">${this.escapeHtml(labelText)}</span>
          ${urgentDot}
        </button>
      `,
      iconSize: [null, null],
      iconAnchor: [38, 16]
    });
  }

  setActiveDeal(instanceId, panToMarker = false) {
    const prevId = this.activeDealId;
    this.activeDealId = instanceId;

    if (prevId && this.markers.has(prevId)) {
      this.refreshMarker(prevId);
    }
    if (instanceId && this.markers.has(instanceId)) {
      this.refreshMarker(instanceId);
      if (panToMarker) {
        const marker = this.markers.get(instanceId);
        this.suppressMoveEvent = true;
        this.map.panTo(marker.getLatLng(), { animate: true, duration: 0.45 });
      }
    }
  }

  setHoveredDeal(instanceId) {
    const prevId = this.hoveredDealId;
    this.hoveredDealId = instanceId;
    if (prevId && this.markers.has(prevId)) {
      this.refreshMarker(prevId);
    }
    if (instanceId && this.markers.has(instanceId)) {
      this.refreshMarker(instanceId);
    }
  }

  refreshMarker(instanceId) {
    const marker = this.markers.get(instanceId);
    if (!marker) return;
    const isActive = instanceId === this.activeDealId;
    const isHovered = instanceId === this.hoveredDealId;
    marker.setIcon(this.createPillIcon(marker._deal, marker._cat, isActive, isHovered));
    marker.setZIndexOffset(isActive ? 950 : isHovered ? 850 : 100);
  }

  focusDeal(deal) {
    if (!this.map || !deal) return;
    if (!Number.isFinite(deal.lat) || !Number.isFinite(deal.lng)) return;
    this.setActiveDeal(deal.instanceId, false);
    this.suppressMoveEvent = true;
    const size = this.map.getSize();
    const targetZoom = Math.max(this.map.getZoom() || 15, 15);
    try {
      if (size && size.x > 0 && size.y > 0) {
        this.map.flyTo([deal.lat, deal.lng], targetZoom, { duration: 0.55 });
      } else {
        this.map.setView([deal.lat, deal.lng], targetZoom, { animate: false });
      }
    } catch {
      this.map.setView([deal.lat, deal.lng], targetZoom, { animate: false });
    }
  }

  invalidateSize() {
    if (this.map) {
      setTimeout(() => {
        this.map.invalidateSize();
        if (this.lastTarget) {
          this.map.setView(
            [this.lastTarget.lat, this.lastTarget.lng],
            this.radiusToZoom(this.lastTarget.radiusMeters),
            { animate: false }
          );
        }
      }, 120);
    }
  }

  escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}

export function buildMapPreviewCardHtml(deal, isSaved) {
  const logoHtml = deal.logoUrl
    ? `<img class="brand-logo-img" src="${deal.logoUrl}" alt="" loading="lazy" onload="if(this.naturalWidth>=24){this.classList.add('is-loaded');this.parentElement.classList.add('has-logo');}" onerror="this.remove();" />`
    : '';
  return `
    <div class="map-preview-header">
      <div class="map-preview-brand">
        <span class="brand-badge-sm" style="background:${deal.brandBg};color:${deal.brandColor}">
          <span class="brand-fallback-mark">${getFallbackIconSvg(deal)}</span>
          ${logoHtml}
        </span>
        <div class="map-preview-titles">
          <h4>${deal.brand}</h4>
          <span class="map-preview-dist">${formatDistance(deal.distance)} · 步行約 ${deal.walkMinutes} 分鐘</span>
        </div>
      </div>
      <button type="button" class="icon-btn-close" data-action="close-preview" aria-label="關閉預覽">✕</button>
    </div>
    <div class="map-preview-body">
      <span class="deal-tag-pill" style="background:${deal.brandBg};color:${deal.brandColor}">${deal.badge}</span>
      <p class="map-preview-title">${deal.title}</p>
      <p class="map-preview-meta">${deal.address || ''}${deal.hasOfficialPromo && deal.endStr ? ` · 活動至 ${deal.endStr}` : ` · ${deal.dateRange}`}</p>
    </div>
    <div class="map-preview-actions">
      <button type="button" class="btn-primary-sm" data-action="open-detail" data-id="${deal.instanceId}">查看優惠詳情</button>
      <a class="btn-ghost-sm" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(deal.brand + ' ' + deal.lat + ',' + deal.lng)}" target="_blank" rel="noopener">導航</a>
      <button type="button" class="btn-icon-heart ${isSaved ? 'is-saved' : ''}" data-action="toggle-save" data-id="${deal.instanceId}" aria-label="收藏優惠">
        ${isSaved ? '♥' : '♡'}
      </button>
    </div>
  `;
}
