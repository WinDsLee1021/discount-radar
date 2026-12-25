"""
饗省雷達 Discount Radar — 本機靜態與雙引擎真實門市 GPS 查詢伺服器
- 提供受限白名單的靜態網頁服務（支援 ES Modules，阻擋原始碼與隱藏檔／目錄列表）
- /api/nearby  ：結合台灣實景核對門市圖資 + 溫和序列即時 OSM 實景查詢（嚴控逾時與節流）
- /api/reverse ：zoom=18 精細反向地理編碼（精準至村里與道路）
- /api/geocode ：輸入台灣地名／村里／路名／地標快速精準定位（含 120s 快取與限流旗標）
- /api/logo    ：品牌實際 LOGO 白名單本機快取代理（重定向複驗、MIME 驗證、大小上限與負快取 TTL）
"""
from collections import OrderedDict
import http.server
import json
import math
import os
import posixpath
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime


def parse_port(argv, default=8765):
    for arg in argv[1:]:
        if arg.startswith("-"):
            continue
        try:
            p = int(arg)
            if 1 <= p <= 65535:
                return p
        except ValueError:
            pass
    return default


PORT = parse_port(sys.argv, 8765)
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
REAL_STORES_PATH = os.path.join(BASE_DIR, "data", "real_stores.json")

CACHE_LOCK = threading.Lock()
POI_CACHE = OrderedDict()
MAX_POI_CACHE_SIZE = 200
CACHE_TTL_SECONDS = 300

LOGO_CACHE = OrderedDict()
MAX_LOGO_CACHE_SIZE = 128
LOGO_POS_TTL_SECONDS = 86400
LOGO_NEG_TTL_SECONDS = 60
MAX_LOGO_BYTES = 512 * 1024
ALLOWED_LOGO_HOSTS = ("t2.gstatic.com", "icons.duckduckgo.com")

GEOCODE_CACHE = OrderedDict()
MAX_GEOCODE_CACHE_SIZE = 200
GEOCODE_CACHE_TTL_SECONDS = 120

NOMINATIM_PACE_LOCK = threading.Lock()
LAST_NOMINATIM_MONO = 0.0
NOMINATIM_MIN_INTERVAL = 1.05

ALLOWED_STATIC_EXACT = {"/", "/index.html", "/styles.css", "/manifest.json"}
ALLOWED_STATIC_PREFIXES = ("/assets/", "/js/", "/data/")


def cache_get(store, key):
    with CACHE_LOCK:
        entry = store.get(key)
        if entry is not None:
            store.move_to_end(key)
        return entry


def cache_set(store, key, value, max_size):
    with CACHE_LOCK:
        store[key] = value
        store.move_to_end(key)
        while len(store) > max_size:
            store.popitem(last=False)


def pace_nominatim(deadline=None):
    """以溫和間隔（>=1.05s）排隊發送 Nominatim 請求，降低觸發 HTTP 429/629 限流機率。"""
    global LAST_NOMINATIM_MONO
    with NOMINATIM_PACE_LOCK:
        now = time.monotonic()
        wait = NOMINATIM_MIN_INTERVAL - (now - LAST_NOMINATIM_MONO)
        if wait > 0:
            if deadline is not None and now + wait >= deadline:
                return False
            LAST_NOMINATIM_MONO = now + wait
        else:
            wait = 0.0
            LAST_NOMINATIM_MONO = now
    if wait > 0:
        time.sleep(wait)
    return True


def load_verified_stores():
    try:
        with open(REAL_STORES_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, list) else []
    except Exception:
        return []


VERIFIED_STORES = load_verified_stores()


def calc_distance_m(lat1, lng1, lat2, lng2):
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(r * 2 * math.atan2(math.sqrt(max(0.0, a)), math.sqrt(max(0.0, 1.0 - a))))


def parse_finite_float(raw_value):
    val = float(raw_value)
    if not math.isfinite(val):
        raise ValueError("non-finite float")
    return val


def validate_lat_lng(lat, lng):
    return -90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0


def format_nominatim_address(item):
    addr = item.get("address") or {}
    district = addr.get("town") or addr.get("city_district") or addr.get("district") or addr.get("suburb") or ""
    road = addr.get("road") or addr.get("pedestrian") or ""
    house = addr.get("house_number") or ""
    if road and house:
        h = house if str(house).endswith("號") else f"{house}號"
        return f"{district}{road}{h}"
    if road:
        return f"{district}{road}"
    return district or "鄰近街道真實門市"


def query_nominatim_gentle(term, viewbox_str, timeout_sec=2.6):
    url = (
        "https://nominatim.openstreetmap.org/search?"
        f"format=jsonv2&q={urllib.parse.quote(term)}"
        f"&bounded=1&viewbox={viewbox_str}&limit=20&addressdetails=1&accept-language=zh-TW"
    )
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "DiscountRadar/2.5 (Taiwan Nearby Food Deals; local)",
            "Accept": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            arr = json.loads(resp.read().decode("utf-8"))
            if not isinstance(arr, list):
                return [], False
            out = []
            for item in arr:
                cls = (item.get("category") or item.get("class") or "").lower()
                typ = (item.get("type") or "").lower()
                name = (item.get("name") or "").strip()
                if not name or len(name) < 2:
                    continue
                if cls not in ("amenity", "shop"):
                    continue
                if cls == "amenity" and typ not in ("restaurant", "cafe", "fast_food", "food_court", "ice_cream"):
                    continue
                if cls == "shop" and typ not in ("tea", "beverages", "coffee", "bakery", "pastry", "ice_cream"):
                    continue
                try:
                    plat = parse_finite_float(item["lat"])
                    plng = parse_finite_float(item["lon"])
                except (KeyError, TypeError, ValueError):
                    continue
                out.append(
                    {
                        "id": f"{item.get('osm_type','')}-{item.get('osm_id','')}",
                        "name": name,
                        "lat": plat,
                        "lng": plng,
                        "osmClass": cls,
                        "osmType": typ,
                        "address": format_nominatim_address(item),
                        "matchedBy": term,
                    }
                )
            return out, False
    except urllib.error.HTTPError as e:
        return [], e.code in (429, 629)
    except Exception:
        return [], False


def recompute_pois_for_origin(pois, lat, lng, radius_m):
    recomputed = []
    for p in pois:
        dist = calc_distance_m(lat, lng, p["lat"], p["lng"])
        if dist <= radius_m:
            recomputed.append({**p, "distance": dist})
    recomputed.sort(key=lambda item: item["distance"])
    return recomputed


def fetch_real_nearby_pois(lat, lng, radius_m, force_refresh=False):
    cache_key = f"{round(lat, 3)}:{round(lng, 3)}:{int(radius_m)}"
    now = time.time()

    cached_entry = cache_get(POI_CACHE, cache_key)
    if not force_refresh and cached_entry:
        ts, cached_payload = cached_entry
        if now - ts < CACHE_TTL_SECONDS:
            recomputed = recompute_pois_for_origin(cached_payload["pois"], lat, lng, radius_m)
            return {
                **cached_payload,
                "pois": recomputed,
                "count": len(recomputed),
                "cached": True,
            }

    merged = []
    seen_name_pos = []

    def add_poi(poi):
        dist = calc_distance_m(lat, lng, poi["lat"], poi["lng"])
        if dist > radius_m:
            return
        name = poi["name"].strip()
        for prev_name, prev_lat, prev_lng in seen_name_pos:
            if prev_name == name and calc_distance_m(prev_lat, prev_lng, poi["lat"], poi["lng"]) < 40:
                return
        seen_name_pos.append((name, poi["lat"], poi["lng"]))
        merged.append({**poi, "distance": dist})

    for store in VERIFIED_STORES:
        add_poi(store)

    pad_radius = min(max(radius_m, 400), 3500) * 1.02
    dlat = pad_radius / 111320.0
    dlng = pad_radius / max(111320.0 * math.cos(math.radians(lat)), 1000.0)
    viewbox_str = f"{lng - dlng:.6f},{lat + dlat:.6f},{lng + dlng:.6f},{lat - dlat:.6f}"

    live_count = 0
    rate_limited = False
    deadline = time.monotonic() + 5.2
    for term in ("fast_food", "cafe", "tea", "restaurant"):
        remaining = deadline - time.monotonic()
        if remaining < 0.8:
            break
        if not pace_nominatim(deadline=deadline):
            break
        remaining = deadline - time.monotonic()
        if remaining < 0.6:
            break
        items, hit_limit = query_nominatim_gentle(term, viewbox_str, timeout_sec=min(2.6, remaining))
        if hit_limit:
            rate_limited = True
            break
        for item in items:
            before = len(merged)
            add_poi(item)
            if len(merged) > before:
                live_count += 1

    merged.sort(key=lambda p: p["distance"])

    if len(merged) == 0 and cached_entry:
        _, prev_payload = cached_entry
        recomputed = recompute_pois_for_origin(prev_payload["pois"], lat, lng, radius_m)
        return {
            **prev_payload,
            "pois": recomputed,
            "count": len(recomputed),
            "cached": True,
            "rateLimited": rate_limited,
        }

    payload = {
        "pois": merged,
        "count": len(merged),
        "liveAdded": live_count,
        "fetchedAt": datetime.now().strftime("%H:%M:%S"),
        "source": "verified_plus_osm_live",
        "cached": False,
        "rateLimited": rate_limited,
    }
    if len(merged) > 0:
        cache_set(POI_CACHE, cache_key, (now, payload), MAX_POI_CACHE_SIZE)
    return payload


def reverse_geocode_server(lat, lng):
    try:
        pace_nominatim(deadline=time.monotonic() + 3.0)
        url = (
            "https://nominatim.openstreetmap.org/reverse?"
            f"format=jsonv2&lat={lat:.6f}&lon={lng:.6f}&zoom=18&addressdetails=1&accept-language=zh-TW"
        )
        req = urllib.request.Request(url, headers={"User-Agent": "DiscountRadar/2.5 (local)"})
        with urllib.request.urlopen(req, timeout=3.5) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            addr = data.get("address") or {}
            city = addr.get("city") or addr.get("county") or addr.get("state") or ""
            district = addr.get("town") or addr.get("city_district") or addr.get("district") or ""
            village = addr.get("suburb") or addr.get("village") or addr.get("neighbourhood") or ""
            road = addr.get("road") or ""

            parts = []
            for p in (city, district, village):
                if p and p not in parts:
                    parts.append(p)
            short_name = "".join(parts[-2:]) if len(parts) >= 2 else ("".join(parts) or "目前位置")
            dedup_detail = []
            for p in (city, district, village, road):
                if p and p not in dedup_detail:
                    dedup_detail.append(p)
            detail_str = " ".join(dedup_detail) or f"{lat:.5f}, {lng:.5f}"
            return {
                "shortName": short_name,
                "detail": detail_str,
                "city": city,
                "district": district or village,
                "village": village,
                "road": road,
            }
    except Exception:
        pass

    return {
        "shortName": "目前定位位置",
        "detail": f"{lat:.5f}, {lng:.5f}",
        "city": "",
        "district": "",
        "village": "",
        "road": "",
    }


def forward_geocode_server(query_text):
    q = (query_text or "").strip()
    if not q:
        return [], False

    cache_key = q.lower()
    now = time.time()
    cached = cache_get(GEOCODE_CACHE, cache_key)
    if cached:
        ts, cached_results = cached
        if now - ts < GEOCODE_CACHE_TTL_SECONDS:
            return cached_results, False

    try:
        pace_nominatim(deadline=time.monotonic() + 3.5)
        url = (
            "https://nominatim.openstreetmap.org/search?"
            f"format=jsonv2&q={urllib.parse.quote(q)}&countrycodes=tw&limit=5&addressdetails=1&accept-language=zh-TW"
        )
        req = urllib.request.Request(url, headers={"User-Agent": "DiscountRadar/2.5 (local)"})
        with urllib.request.urlopen(req, timeout=4.5) as resp:
            arr = json.loads(resp.read().decode("utf-8"))
            if not isinstance(arr, list):
                return [], False
            results = []
            for item in arr:
                try:
                    lat = parse_finite_float(item["lat"])
                    lng = parse_finite_float(item["lon"])
                except (KeyError, TypeError, ValueError):
                    continue
                addr = item.get("address") or {}
                city = addr.get("city") or addr.get("county") or ""
                district = addr.get("town") or addr.get("city_district") or addr.get("district") or ""
                village = addr.get("suburb") or addr.get("village") or addr.get("neighbourhood") or ""
                road = addr.get("road") or ""
                name = (item.get("name") or "").strip()

                short_parts = []
                for p in (district, village, name):
                    if p and p not in short_parts:
                        short_parts.append(p)
                short_label = "".join(short_parts[:2]) or name or q

                full_parts = []
                for p in (city, district, village, road, name):
                    if p and p not in full_parts:
                        full_parts.append(p)
                full_label = " ".join(full_parts) or item.get("display_name") or q

                results.append(
                    {
                        "shortName": short_label,
                        "detail": full_label,
                        "lat": lat,
                        "lng": lng,
                    }
                )
            cache_set(GEOCODE_CACHE, cache_key, (now, results), MAX_GEOCODE_CACHE_SIZE)
            return results, False
    except urllib.error.HTTPError as e:
        if e.code in (429, 629):
            return [], True
        return [], False
    except Exception:
        return [], False


def is_allowed_logo_url(url):
    try:
        parsed = urllib.parse.urlparse(url)
        port = parsed.port
    except ValueError:
        return False
    if parsed.scheme not in ("https", "http"):
        return False
    if parsed.username is not None or parsed.password is not None:
        return False
    if parsed.hostname not in ALLOWED_LOGO_HOSTS:
        return False
    if port not in (None, 80, 443):
        return False
    return True


class SafeLogoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        resolved = urllib.parse.urljoin(req.full_url, newurl)
        if not is_allowed_logo_url(resolved):
            raise urllib.error.HTTPError(resolved, 403, "Disallowed redirect target", headers, fp)
        return super().redirect_request(req, fp, code, msg, headers, resolved)


LOGO_OPENER = urllib.request.build_opener(SafeLogoRedirectHandler())


def fetch_cached_logo(target_url):
    if not target_url or not is_allowed_logo_url(target_url):
        return None

    now = time.time()
    cached = cache_get(LOGO_CACHE, target_url)
    if cached is not None:
        ts, val = cached
        ttl = LOGO_POS_TTL_SECONDS if val is not None else LOGO_NEG_TTL_SECONDS
        if now - ts < ttl:
            return val

    try:
        req = urllib.request.Request(target_url, headers={"User-Agent": "Mozilla/5.0"})
        with LOGO_OPENER.open(req, timeout=4.0) as resp:
            ctype_raw = resp.headers.get("Content-Type", "")
            mime = ctype_raw.split(";")[0].strip().lower()
            if not mime.startswith("image/") or "svg" in mime:
                cache_set(LOGO_CACHE, target_url, (now, None), MAX_LOGO_CACHE_SIZE)
                return None

            raw = resp.read(MAX_LOGO_BYTES + 1)
            # 過濾小於 750 bytes 的無效預設空白／地球佔位圖，並限制最大 512KB
            if len(raw) < 750 or len(raw) > MAX_LOGO_BYTES:
                cache_set(LOGO_CACHE, target_url, (now, None), MAX_LOGO_CACHE_SIZE)
                return None

            result = (raw, mime)
            cache_set(LOGO_CACHE, target_url, (now, result), MAX_LOGO_CACHE_SIZE)
            return result
    except Exception:
        cache_set(LOGO_CACHE, target_url, (now, None), MAX_LOGO_CACHE_SIZE)
        return None


def is_allowed_static_path(raw_path):
    if not raw_path or "\x00" in raw_path or "\\" in raw_path:
        return False
    decoded = urllib.parse.unquote(raw_path)
    if "\x00" in decoded or "\\" in decoded:
        return False
    segments = [seg for seg in decoded.split("/") if seg]
    for seg in segments:
        if seg in (".", "..") or seg.startswith("."):
            return False
    norm = posixpath.normpath(decoded)
    if decoded.endswith("/") and norm != "/":
        norm += "/"
    if norm in ALLOWED_STATIC_EXACT:
        return True
    if any(norm.startswith(prefix) for prefix in ALLOWED_STATIC_PREFIXES):
        if norm.endswith("/"):
            return False
        fs_path = os.path.realpath(os.path.join(BASE_DIR, norm.lstrip("/")))
        try:
            if os.path.commonpath([os.path.realpath(BASE_DIR), fs_path]) != os.path.realpath(BASE_DIR):
                return False
        except ValueError:
            return False
        if os.path.isdir(fs_path):
            return False
        return True
    return False


class DiscountRadarHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)

    def list_directory(self, path):
        self.send_error(404, "Not Found")
        return None

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)

        if parsed.path == "/api/nearby":
            try:
                lat = parse_finite_float(qs.get("lat", ["25.05229"])[0])
                lng = parse_finite_float(qs.get("lng", ["121.38744"])[0])
                radius = parse_finite_float(qs.get("radius", ["1500"])[0])
                refresh = qs.get("refresh", ["0"])[0] in ("1", "true", "yes")
            except ValueError:
                self.send_json({"error": "invalid coordinates"}, status=400)
                return
            if not validate_lat_lng(lat, lng) or not (100.0 <= radius <= 10000.0):
                self.send_json({"error": "coordinates or radius out of range"}, status=400)
                return
            payload = fetch_real_nearby_pois(lat, lng, radius, force_refresh=refresh)
            self.send_json(payload, status=200)
            return

        if parsed.path == "/api/reverse":
            try:
                lat = parse_finite_float(qs.get("lat", ["25.05229"])[0])
                lng = parse_finite_float(qs.get("lng", ["121.38744"])[0])
            except ValueError:
                self.send_json({"error": "invalid coordinates"}, status=400)
                return
            if not validate_lat_lng(lat, lng):
                self.send_json({"error": "coordinates out of range"}, status=400)
                return
            self.send_json(reverse_geocode_server(lat, lng), status=200)
            return

        if parsed.path == "/api/geocode":
            q = qs.get("q", [""])[0]
            results, rate_limited = forward_geocode_server(q)
            self.send_json({"results": results, "rateLimited": rate_limited}, status=200)
            return

        if parsed.path == "/api/logo":
            target_url = qs.get("u", [""])[0]
            hit = fetch_cached_logo(target_url)
            if not hit:
                self.send_response(404)
                self.send_header("X-Content-Type-Options", "nosniff")
                self.end_headers()
                return
            raw, ctype = hit
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "public, max-age=86400")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return

        if not is_allowed_static_path(parsed.path):
            self.send_error(404, "Not Found")
            return

        super().do_GET()

    def send_json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format, *args):
        first = str(args[0]) if args else ""
        if "/api/" in first and "/api/logo" not in first:
            super().log_message(format, *args)


class ThreadedTCPServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True


if __name__ == "__main__":
    os.chdir(BASE_DIR)
    with ThreadedTCPServer(("127.0.0.1", PORT), DiscountRadarHandler) as httpd:
        url = f"http://127.0.0.1:{PORT}/"
        print(f"饗省雷達 Discount Radar 已啟動：{url}（已載入 {len(VERIFIED_STORES)} 間台灣真實核對門市）")
        if "--no-browser" not in sys.argv:
            try:
                import webbrowser
                webbrowser.open(url)
            except Exception:
                pass
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\n伺服器已停止。")
