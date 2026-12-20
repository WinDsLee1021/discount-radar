/**
 * 真實附近餐飲與手搖飲 GPS 門市探索引擎
 * 1. 優先透過本機 /api/nearby（整合 OpenStreetMap Nominatim 即時圖資）取得指定半徑內 100% 真實存在門市的精準 GPS 座標與地址
 * 2. 若於純靜態託管環境無後端，則自動切換為前端直連 Nominatim 查詢真實門市
 * 3. 自動比對 BRAND_DEALS 台灣人氣連鎖近期優惠，並將附近真實獨立手搖飲／咖啡／餐廳一併標記在精確位置
 */

import { BRAND_DEALS, resolveDealDates, resolveBrandLogoUrl } from '../data/deals.js';
import { calcDistanceMeters, estimateWalkMinutes } from './geo.js';

/**
 * 依據真實 POI 名稱與 OSM 標籤判斷所屬餐飲分類
 */
function inferCategoryFromPOI(poi) {
  const name = (poi.name || '').toLowerCase();
  const osmType = (poi.osmType || '').toLowerCase();
  const matchedBy = (poi.matchedBy || '').toLowerCase();

  if (
    osmType === 'tea' ||
    osmType === 'beverages' ||
    matchedBy === 'tea' ||
    /50嵐|五十嵐|可不可|得正|麻古|迷客夏|龜記|鶴茶樓|一沐日|清心|coco都可|五桐號|大苑子|珍煮丹|萬波|烏弄|鮮茶道|貢茶|再睡5分鐘|茶湯會|comebuy|茶魔|八曜|清原|手搖|茶飲|紅茶|綠茶|烏龍|奶茶|飲品|鮮茶|茗茶/i.test(
      name
    )
  ) {
    return 'boba';
  }
  if (
    osmType === 'coffee' ||
    osmType === 'bakery' ||
    osmType === 'pastry' ||
    osmType === 'ice_cream' ||
    /咖啡|cafe|café|coffee|星巴克|starbucks|路易莎|louisa|cama|85度c|85°c|多那之|甜點|烘焙|麵包|蛋糕|甜甜圈|krispy/i.test(
      name
    )
  ) {
    return 'coffee';
  }
  if (
    osmType === 'fast_food' ||
    /麥當勞|mcdonald|肯德基|kfc|摩斯|mos|漢堡王|必勝客|達美樂|頂呱呱|拿坡里|subway|賽百味|炸雞|漢堡|披薩|pizza|雞排|香香雞/i.test(
      name
    )
  ) {
    // 若八方雲集被 OSM 標成 fast_food，仍歸入在地小吃
    if (/八方雲集|四海遊龍|鍋貼|水餃|滷味|麵線|臭豆腐|便當/.test(name)) {
      return 'local';
    }
    return 'fastfood';
  }
  if (
    /拉麵|ramen|壽司|sushi|爭鮮|藏壽司|壽司郎|居酒屋|丼|定食|日料|烏龍麵|豬排|吉野家|松屋|すき家|sukiya|大戶屋|燒鳥|咖哩|壹番屋/i.test(
      name
    )
  ) {
    return 'japanese';
  }
  if (/火鍋|鍋物|涮涮鍋|鍋賣局|築間|石二鍋|錢都|肉多多|千葉|麻辣|燒肉|燒烤|原燒|薑母鴨|羊肉爐|王品|青花驕/i.test(name)) {
    return 'hotpot';
  }
  if (/早午餐|早餐|brunch|吐司|美芝城|美而美|麥味登|拉亞|弘爺|q burger|蛋餅|三明治/i.test(name)) {
    return 'brunch';
  }
  if (osmType === 'cafe') {
    return 'coffee';
  }
  return 'local';
}

/**
 * 以真實門市名稱比對台灣連鎖品牌優惠庫
 */
function matchBrandDeal(storeName) {
  const lower = (storeName || '').toLowerCase();
  for (const deal of BRAND_DEALS) {
    if (deal.matchKeywords.some((kw) => lower.includes(kw.toLowerCase()))) {
      return deal;
    }
  }
  return null;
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

/**
 * 純靜態環境（GitHub Pages HTTPS）：合併已核對台灣真實門市圖資與溫和即時 OSM 實景查詢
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

  try {
    const res = await fetch('./data/real_stores.json', { cache: 'no-store' });
    if (res.ok) {
      const stores = await res.json();
      if (Array.isArray(stores)) stores.forEach(addPoi);
    }
  } catch {
    // ignore
  }

  // 於 GitHub Pages HTTPS 同步溫和補掃周邊真實餐廳與咖啡飲料門市（限 2 筆不觸發限流）
  const padRadius = minMax(radius, 400, 3500) * 1.02;
  const dlat = padRadius / 111320;
  const dlng = padRadius / Math.max(111320 * Math.cos((lat * Math.PI) / 180), 1000);
  const viewbox = `${(lng - dlng).toFixed(6)},${(lat + dlat).toFixed(6)},${(lng + dlng).toFixed(6)},${(lat - dlat).toFixed(6)}`;

  const liveResults = await Promise.allSettled(
    ['restaurant', 'cafe'].map(async (term) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${term}&bounded=1&viewbox=${viewbox}&limit=20&addressdetails=1&accept-language=zh-TW`;
      const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
      clearTimeout(timer);
      if (!res.ok) return [];
      const arr = await res.json();
      return Array.isArray(arr) ? arr : [];
    })
  );

  for (const r of liveResults) {
    if (r.status !== 'fulfilled') continue;
    for (const item of r.value) {
      const cls = (item.class || '').toLowerCase();
      const typ = (item.type || '').toLowerCase();
      const name = (item.name || '').trim();
      const plat = Number(item.lat);
      const plng = Number(item.lon);
      if (!name || name.length < 2 || !Number.isFinite(plat) || !Number.isFinite(plng)) continue;
      if (cls !== 'amenity' && cls !== 'shop') continue;
      const addr = item.address || {};
      const district = addr.town || addr.city_district || addr.district || addr.suburb || '';
      const road = addr.road || addr.pedestrian || '';
      const house = addr.house_number ? (String(addr.house_number).endsWith('號') ? addr.house_number : `${addr.house_number}號`) : '';
      addPoi({
        id: `${item.osm_type}-${item.osm_id}`,
        name,
        lat: plat,
        lng: plng,
        osmClass: cls,
        osmType: typ,
        address: `${district}${road}${house}` || '鄰近街道真實門市'
      });
    }
  }

  merged.sort((a, b) => a.distance - b.distance);
  return {
    pois: merged,
    count: merged.length,
    fetchedAt: new Date().toTimeString().slice(0, 8),
    source: 'static_plus_osm_live',
    cached: false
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

  // 先分組：能命中品牌近期優惠的真實門市優先，其次納入各類別距離最近的真實好店
  const sorted = [...pois].sort((a, b) => a.distance - b.distance);

  for (const poi of sorted) {
    const dist = calcDistanceMeters(centerLat, centerLng, poi.lat, poi.lng);
    const walkMinutes = estimateWalkMinutes(dist);
    const matched = matchBrandDeal(poi.name);

    if (!matched) {
      // 取消顯示非連鎖獨立餐廳與在地小吃，僅呈現真實存在的台灣連鎖品牌門市優惠
      continue;
    }

    // 同品牌最多顯示最近的 2 間分店，讓地圖乾淨又具選擇性
    const count = brandCount.get(matched.id) || 0;
    if (count >= 2) continue;
    brandCount.set(matched.id, count + 1);
    matchedPromoCount++;

    const dates = resolveDealDates(matched);
    // 保留真實門市名（例如「50嵐」或「路易莎咖啡」），附帶真實街道名以便區分分店
    const displayStore = poi.address && !poi.name.includes(poi.address)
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
  if (!raw || raw.pois.length === 0) {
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
    mode: deals.length > 0 ? 'live_gps' : 'empty'
  };
}
