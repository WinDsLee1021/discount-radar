/**
 * 地理位置與高精度定位工具
 * - 使用 watchPosition 短期多次採樣（maximumAge: 0, enableHighAccuracy: true），
 *   自動篩選誤差半徑（accuracy）最小的最精準位置，避免桌機瀏覽器回傳過期或漂移快取
 * - 透過本機 /api/reverse (zoom=18) 取得精確村里與路名；本機 API 不可用或純靜態環境自動優雅回退直連 Nominatim
 */

export function getCurrentPosition(options = {}) {
  const maxWaitMs = options.maxWaitMs ?? 3800;
  const targetAccuracyMeters = options.targetAccuracyMeters ?? 65;

  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('此瀏覽器不支援即時定位功能'));
      return;
    }

    let bestPos = null;
    let settled = false;
    let watchId = null;

    const finish = (pos, err) => {
      if (settled) return;
      settled = true;
      if (watchId !== null) {
        try {
          navigator.geolocation.clearWatch(watchId);
        } catch {
          // ignore
        }
      }
      clearTimeout(timer);

      if (pos) {
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 0)
        });
      } else {
        let msg = '無法取得目前位置';
        if (err && err.code === 1) msg = '您已拒絕位置權限，請切至地圖模式點選您的位置或允許定位';
        else if (err && err.code === 2) msg = '暫時偵測不到定位訊號，請於地圖點選您所在位置';
        else if (err && err.code === 3) msg = '定位逾時，請再試一次或於地圖直接點選位置';
        reject(new Error(msg));
      }
    };

    const timer = setTimeout(() => {
      if (bestPos) {
        finish(bestPos, null);
      } else {
        // 若 watchPosition 在窗口內未回來，退回一次標準 getCurrentPosition
        navigator.geolocation.getCurrentPosition(
          (p) => finish(p, null),
          (e) => finish(null, e),
          { enableHighAccuracy: true, timeout: 4500, maximumAge: 0 }
        );
      }
    }, maxWaitMs);

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (!bestPos || (pos.coords.accuracy || 99999) < (bestPos.coords.accuracy || 99999)) {
          bestPos = pos;
        }
        // 一旦達到高精準門檻（<= 65m），立即鎖定回傳不浪費時間
        if (pos.coords.accuracy && pos.coords.accuracy <= targetAccuracyMeters) {
          finish(bestPos, null);
        }
      },
      (err) => {
        if (bestPos) {
          finish(bestPos, null);
        } else if (err.code === 1) {
          finish(null, err);
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 7000,
        maximumAge: 0
      }
    );
  });
}

function isLocalServer() {
  return (
    typeof window !== 'undefined' &&
    (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')
  );
}

function makeGeocodeResultList(items, rateLimited = false) {
  const out = Array.isArray(items) ? [...items] : [];
  out.rateLimited = Boolean(rateLimited);
  return out;
}

/**
 * 精細反向地理編碼（zoom=18，精確至村里與道路）
 * 本機優先走 /api/reverse；若無後端或請求失敗則自動回退直連 Nominatim
 */
export async function reverseGeocode(lat, lng) {
  if (isLocalServer()) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const res = await fetch(`./api/reverse?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`, {
        signal: controller.signal,
        cache: 'no-store'
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        if (data && data.shortName) return data;
      }
    } catch {
      // fallback to direct Nominatim below
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}&zoom=18&addressdetails=1&accept-language=zh-TW`;
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      const addr = data.address || {};
      const city = addr.city || addr.county || addr.state || '';
      const district = addr.town || addr.city_district || addr.district || '';
      const village = addr.suburb || addr.village || addr.neighbourhood || '';
      const road = addr.road || '';
      const parts = [...new Set([city, district, village].filter(Boolean))];
      const shortName = parts.length >= 2 ? parts.slice(-2).join('') : parts.join('') || '目前位置';
      const detail =
        [...new Set([city, district, village, road].filter(Boolean))].join(' ') ||
        `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
      return { shortName, detail, city, district: district || village, village, road };
    }
  } catch {
    // ignore
  }

  return {
    shortName: '目前位置',
    detail: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
    city: '',
    district: '',
    village: '',
    road: ''
  };
}

/**
 * 台灣地名／村里／路名正向地理編碼
 * 本機優先走 /api/geocode；若無後端或失敗自動回退直連 Nominatim (countrycodes=tw)
 * 回傳值為結果陣列，並附加 `.rateLimited` 布林屬性供前端顯示友善提示
 */
export async function geocodeAddress(queryText) {
  const q = (queryText || '').trim();
  if (!q) return makeGeocodeResultList([], false);

  if (isLocalServer()) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(`./api/geocode?q=${encodeURIComponent(q)}`, {
        signal: controller.signal,
        cache: 'no-store'
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.results)) {
          return makeGeocodeResultList(data.results, Boolean(data.rateLimited));
        }
      }
    } catch {
      // fallback to direct Nominatim below
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(q)}&countrycodes=tw&limit=5&addressdetails=1&accept-language=zh-TW`;
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    clearTimeout(timer);
    if (res.status === 429 || res.status === 629) {
      return makeGeocodeResultList([], true);
    }
    if (!res.ok) return makeGeocodeResultList([], false);
    const arr = await res.json();
    if (!Array.isArray(arr)) return makeGeocodeResultList([], false);
    const results = arr
      .map((item) => {
        const lat = Number(item.lat);
        const lng = Number(item.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        const addr = item.address || {};
        const city = addr.city || addr.county || '';
        const district = addr.town || addr.city_district || addr.district || '';
        const village = addr.suburb || addr.village || addr.neighbourhood || '';
        const road = addr.road || '';
        const name = (item.name || '').trim();
        const shortParts = [...new Set([district, village, name].filter(Boolean))];
        const fullParts = [...new Set([city, district, village, road, name].filter(Boolean))];
        return {
          shortName: shortParts.slice(0, 2).join('') || name || q,
          detail: fullParts.join(' ') || item.display_name || q,
          lat,
          lng
        };
      })
      .filter(Boolean);
    return makeGeocodeResultList(results, false);
  } catch {
    return makeGeocodeResultList([], false);
  }
}

/**
 * 計算兩經緯度間距（公尺）
 */
export function calcDistanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(Math.max(0, a)), Math.sqrt(Math.max(0, 1 - a))));
}

export function formatDistance(meters) {
  if (meters < 1000) {
    return `${meters}m`;
  }
  return `${(meters / 1000).toFixed(1)}km`;
}

export function estimateWalkMinutes(meters) {
  return Math.max(1, Math.round(meters / 75));
}
