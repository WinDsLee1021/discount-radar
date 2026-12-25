/**
 * 真實附近餐飲與手搖飲 GPS 門市探索引擎
 * 1. 優先透過本機 /api/nearby（整合 OpenStreetMap Nominatim 即時圖資）取得指定半徑內 100% 真實存在門市的精準 GPS 座標與地址
 * 2. 若於純靜態託管環境無後端，則自動切換為前端直連 Nominatim 查詢真實門市（溫和序列節流防限流）
 * 3. 自動比對 BRAND_DEALS 台灣人氣連鎖近期優惠，並將附近真實連鎖手搖飲／咖啡／餐廳標記在精確位置
 */

import { BRAND_DEALS, resolveDealDates, resolveBrandLogoUrl } from '../data/deals.js';
import { calcDistanceMeters, estimateWalkMinutes } from './geo.js';

const ALLOWED_AMENITY_TYPES = new Set(['restaurant', 'cafe', 'fast_food', 'food_court', 'ice_cream']);
const ALLOWED_SHOP_TYPES = new Set(['tea', 'beverages', 'coffee', 'bakery', 'pastry', 'ice_cream']);

const ASCII_KW_REGEX_CACHE = new Map();
let cachedStaticStores = null;

function isAsciiKeyword(kw) {
  return /^[a-z0-9\s\-:']+$/i.test(kw);
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesKeyword(lowerName, kw) {
  const k = kw.toLowerCase();
  if (!k) return false;
  if (isAsciiKeyword(k)) {
    let rx = ASCII_KW_REGEX_CACHE.get(k);
    if (!rx) {
      rx = new RegExp(`(?<![a-z0-9])${escapeRegExp(k)}(?![a-z0-9])`, 'i');
      ASCII_KW_REGEX_CACHE.set(k, rx);
    }
    return rx.test(lowerName);
  }
  return lowerName.includes(k);
}

/**
 * 預先將所有 (品牌, 關鍵字) 依關鍵字長度降序排列，確保更具體的品牌（例如 CoCo壹番屋、壽司郎、清心福全）
 * 永遠優先於較短的關鍵字（例如 coco、清心）命中。
 */
const SORTED_BRAND_MATCHERS = BRAND_DEALS.flatMap((deal) =>
  (deal.matchKeywords || []).map((kw) => ({
    deal,
    kw,
    len: kw.length
  }))
).sort((a, b) => b.len - a.len);

/**
 * 多品牌共用模板時，將同一連鎖的別名歸一為同一個上限鍵，避免不同連鎖互相擠掉「最多 2 間」額度
 */
const ALIAS_CANONICAL_MAP = {
  'q burger': 'qburger',
  'q-burger': 'qburger',
  qburger: 'qburger',
  yoshinoya: '吉野家',
  sukiya: 'すき家',
  '三媽臭臭鍋': '三媽',
  '王品牛排': '王品',
  '王品集團': '王品',
  '聚北海道': '聚鍋物',
  '聚日式鍋物': '聚鍋物',
  'coco curry': 'coco壹番屋',
  'coco壱番屋': 'coco壹番屋',
  '壹番屋': 'coco壹番屋'
};

/**
 * 以真實門市名稱比對台灣連鎖品牌優惠庫
 * 回傳 { deal, matchedKeyword } 或 null
 */
function matchBrandDeal(storeName) {
  const lower = (storeName || '').toLowerCase();
  if (!lower) return null;

  for (const entry of SORTED_BRAND_MATCHERS) {
    if (!matchesKeyword(lower, entry.kw)) continue;
    const excludes = entry.deal.excludeKeywords;
    if (excludes && excludes.some((ex) => matchesKeyword(lower, ex))) {
      continue;
    }
    return { deal: entry.deal, matchedKeyword: entry.kw };
  }
  return null;
}

function getBrandCapKey(deal, matchedKeyword) {
  if (!deal.isMultiBrand) {
    return deal.id;
  }
  const normKw = (matchedKeyword || '').toLowerCase().trim();
  const canonical = ALIAS_CANONICAL_MAP[normKw] || normKw;
  return `${deal.id}:${canonical}`;
}

function isLocalServer() {
  return (
    typeof window !== 'undefined' &&
    (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')
  );
}

/**
 * 透過本機 /api/nearby 代理取得真實門市列表（僅在本機開發環境呼叫）
 */
async function fetchFromLocalApi(lat, lng, radius, forceRefresh) {
  if (!isLocalServer()) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    const url = `./api/nearby?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}&radius=${Math.round(radius)}&refresh=${forceRefresh ? '1' : '0'}`;
    const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    if (data && Array.isArray(data.pois)) {
      return data;
    }
  } catch {
    return null;
  }
  return null;
}

async function loadStaticVerifiedStores() {
  if (Array.isArray(cachedStaticStores)) {
    return cachedStaticStores;
  }
  try {
    const res = await fetch('./data/real_stores.json');
    if (res.ok) {
      const stores = await res.json();
      if (Array.isArray(stores)) {
        cachedStaticStores = stores;
        return cachedStaticStores;
      }
    }
  } catch {
    // ignore
  }
  return [];
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 純靜態環境（GitHub Pages HTTPS）：合併已核對台灣真實門市圖資與溫和序列即時 OSM 實景查詢
 */
async function fetchFromStaticAndLiveOSM(lat, lng, radius) {
  const merged = [];
  const seen = [];

  const addPoi = (p) => {
    const dist = calcDistanceMeters(lat, lng, p.lat, p.lng);
    if (dist > radius) return;
    const dup = seen.some((prev) => prev.name === p.name && calcDistanceMeters(prev.lat, prev.lng, p.lat, p.lng) < 40);
    if (dup) return;
    seen.push({ name: p.name, lat: p.lat, lng: p.lng });
    merged.push({ ...p, distance: dist });
  };

  const stores = await loadStaticVerifiedStores();
  stores.forEach(addPoi);

  // 於 GitHub Pages HTTPS 採序列節流補掃周邊真實餐飲門市（遵守 Nominatim 1 req/s 政策並完整涵蓋速食與手搖飲）
  const padRadius = minMax(radius, 400, 3500) * 1.02;
  const dlat = padRadius / 111320;
  const dlng = padRadius / Math.max(111320 * Math.cos((lat * Math.PI) / 180), 1000);
  const viewbox = `${(lng - dlng).toFixed(6)},${(lat + dlat).toFixed(6)},${(lng + dlng).toFixed(6)},${(lat - dlat).toFixed(6)}`;

  const terms = ['fast_food', 'cafe', 'tea', 'restaurant'];
  const deadline = Date.now() + 5500;
  let rateLimited = false;

  for (let i = 0; i < terms.length; i++) {
    if (i > 0) {
      const waitMs = Math.min(1050, deadline - Date.now() - 800);
      if (waitMs <= 0) break;
      await sleep(waitMs);
    }
    const remaining = deadline - Date.now();
    if (remaining < 700) break;

    const term = terms[i];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(2600, remaining));
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${term}&bounded=1&viewbox=${viewbox}&limit=20&addressdetails=1&accept-language=zh-TW`;
      const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
      clearTimeout(timer);
      if (res.status === 429 || res.status === 629) {
        rateLimited = true;
        break;
      }
      if (!res.ok) continue;
      const arr = await res.json();
      if (!Array.isArray(arr)) continue;

      for (const item of arr) {
        const cls = (item.category || item.class || '').toLowerCase();
        const typ = (item.type || '').toLowerCase();
        const name = (item.name || '').trim();
        const plat = Number(item.lat);
        const plng = Number(item.lon);
        if (!name || name.length < 2 || !Number.isFinite(plat) || !Number.isFinite(plng)) continue;
        if (cls === 'amenity' && !ALLOWED_AMENITY_TYPES.has(typ)) continue;
        if (cls === 'shop' && !ALLOWED_SHOP_TYPES.has(typ)) continue;
        if (cls !== 'amenity' && cls !== 'shop') continue;

        const addr = item.address || {};
        const district = addr.town || addr.city_district || addr.district || addr.suburb || '';
        const road = addr.road || addr.pedestrian || '';
        const house = addr.house_number
          ? String(addr.house_number).endsWith('號')
            ? addr.house_number
            : `${addr.house_number}號`
          : '';
        addPoi({
          id: `${item.osm_type || 'osm'}-${item.osm_id || `${plat.toFixed(5)}_${plng.toFixed(5)}`}`,
          name,
          lat: plat,
          lng: plng,
          osmClass: cls,
          osmType: typ,
          address: `${district}${road}${house}` || '鄰近街道真實門市'
        });
      }
    } catch {
      clearTimeout(timer);
    }
  }

  merged.sort((a, b) => a.distance - b.distance);
  return {
    pois: merged,
    count: merged.length,
    fetchedAt: new Date().toTimeString().slice(0, 8),
    source: 'static_plus_osm_live',
    cached: false,
    rateLimited
  };
}

function minMax(val, min, max) {
  return Math.min(Math.max(val, min), max);
}

/**
 * 將真實 GPS 門市轉換為完整優惠卡片清單
 */
function buildDealsFromRealPOIs(pois, centerLat, centerLng) {
  const items = [];
  const brandCount = new Map();
  let matchedPromoCount = 0;

  const sorted = [...pois].sort((a, b) => a.distance - b.distance);

  for (const poi of sorted) {
    const dist = calcDistanceMeters(centerLat, centerLng, poi.lat, poi.lng);
    const walkMinutes = estimateWalkMinutes(dist);
    const hit = matchBrandDeal(poi.name);

    if (!hit) {
      // 僅呈現真實存在的台灣連鎖品牌門市優惠
      continue;
    }

    const { deal: matched, matchedKeyword } = hit;

    // 單一連鎖品牌最多顯示最近的 2 間分店，多品牌模板則依個別連鎖分開計數
    const capKey = getBrandCapKey(matched, matchedKeyword);
    const count = brandCount.get(capKey) || 0;
    if (count >= 2) continue;
    brandCount.set(capKey, count + 1);
    matchedPromoCount++;

    const dates = resolveDealDates(matched);
    const displayStore =
      poi.address && !poi.name.includes(poi.address)
        ? `${poi.name}（${poi.address}）`
        : poi.name;

    items.push({
      ...matched,
      ...dates,
      instanceId: `gps-${poi.id}`,
      brand: poi.name,
      logoUrl: resolveBrandLogoUrl(poi.name),
      storeName: displayStore,
      address: poi.address || '真實定位街道門市',
      lat: poi.lat,
      lng: poi.lng,
      distance: dist,
      walkMinutes,
      hasOfficialPromo: true,
      sourceType: 'live_osm',
      sourceLabel: '連鎖真實 GPS 門市',
      searchQuery: `${poi.name} 最新優惠 活動`
    });
  }

  return { deals: items, matchedPromoCount };
}

/**
 * 查詢指定位置與半徑內的真實餐飲與手搖飲門市 GPS
 */
export async function fetchNearbyDeals({ lat, lng, radius = 1500, forceRefresh = false }) {
  let raw = await fetchFromLocalApi(lat, lng, radius, forceRefresh);
  // 僅當非本機或本機 /api/nearby 不可用（回傳 null）時才切換靜態＋直連 Nominatim；合法 0 筆不重複狂打上游
  if (!raw) {
    raw = await fetchFromStaticAndLiveOSM(lat, lng, radius);
  }

  const pois = raw?.pois || [];
  const { deals, matchedPromoCount } = buildDealsFromRealPOIs(pois, lat, lng);

  return {
    deals,
    liveOsmMatches: deals.length,
    matchedPromoCount,
    fetchedAt: raw?.fetchedAt || new Date().toTimeString().slice(0, 8),
    cached: Boolean(raw?.cached),
    rateLimited: Boolean(raw?.rateLimited),
    mode: deals.length > 0 ? 'live_gps' : 'empty'
  };
}
