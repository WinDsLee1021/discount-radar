"""
饗省雷達 Discount Radar — 本機靜態與雙引擎真實門市 GPS 查詢伺服器
- 提供靜態網頁服務（支援 ES Modules）
- /api/nearby  ：結合台灣實景核對門市圖資 + 溫和低頻即時 OSM 實景查詢（嚴控短逾時、永不歸零）
- /api/reverse ：zoom=18 精細反向地理編碼（精準至村里與道路）
- /api/geocode ：輸入台灣地名／村里／路名／地標快速精準定位
- /api/logo    ：品牌實際 LOGO 白名單本機快取代理（高速、零破圖、過濾無效佔位圖）
"""
import concurrent.futures
import http.server
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
REAL_STORES_PATH = os.path.join(BASE_DIR, "data", "real_stores.json")

POI_CACHE = {}
CACHE_TTL_SECONDS = 300
LOGO_CACHE = {}
ALLOWED_LOGO_HOSTS = ("t2.gstatic.com", "icons.duckduckgo.com")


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
    return round(r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a)))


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


def query_nominatim_gentle(term, viewbox_str):
    url = (
        "https://nominatim.openstreetmap.org/search?"
        f"format=jsonv2&q={urllib.parse.quote(term)}"
        f"&bounded=1&viewbox={viewbox_str}&limit=20&addressdetails=1&accept-language=zh-TW"
    )
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "DiscountRadar/2.4 (Taiwan Nearby Food Deals; local)",
            "Accept": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=3.2) as resp:
            arr = json.loads(resp.read().decode("utf-8"))
            if not isinstance(arr, list):
                return []
            out = []
            for item in arr:
                cls = (item.get("class") or "").lower()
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
                    plat = float(item["lat"])
                    plng = float(item["lon"])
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
            return out
    except Exception:
        return []


def fetch_real_nearby_pois(lat, lng, radius_m, force_refresh=False):
    cache_key = f"{round(lat, 3)}:{round(lng, 3)}:{int(radius_m)}"
    now = time.time()

    cached_entry = POI_CACHE.get(cache_key)
    if not force_refresh and cached_entry:
        ts, cached_payload = cached_entry
        if now - ts < CACHE_TTL_SECONDS:
            return {**cached_payload, "cached": True}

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
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
            futs = [
                executor.submit(query_nominatim_gentle, term, viewbox_str)
                for term in ("restaurant", "cafe", "fast_food", "tea")
            ]
            done, _ = concurrent.futures.wait(futs, timeout=4.2)
            for fut in done:
                try:
                    for item in fut.result():
                        before = len(merged)
                        add_poi(item)
                        if len(merged) > before:
                            live_count += 1
                except Exception:
                    pass
    except Exception:
        pass

    merged.sort(key=lambda p: p["distance"])

    if len(merged) == 0 and cached_entry:
        _, prev_payload = cached_entry
        return {
            **prev_payload,
            "fetchedAt": datetime.now().strftime("%H:%M:%S"),
            "cached": True,
        }

    payload = {
        "pois": merged,
        "count": len(merged),
        "liveAdded": live_count,
        "fetchedAt": datetime.now().strftime("%H:%M:%S"),
        "source": "verified_plus_osm_live",
        "cached": False,
    }
    if len(merged) > 0:
        POI_CACHE[cache_key] = (now, payload)
    return payload


def reverse_geocode_server(lat, lng):
    try:
        url = (
            "https://nominatim.openstreetmap.org/reverse?"
            f"format=jsonv2&lat={lat:.6f}&lon={lng:.6f}&zoom=18&addressdetails=1&accept-language=zh-TW"
        )
        req = urllib.request.Request(url, headers={"User-Agent": "DiscountRadar/2.4 (local)"})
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
        return []
    try:
        url = (
            "https://nominatim.openstreetmap.org/search?"
            f"format=jsonv2&q={urllib.parse.quote(q)}&countrycodes=tw&limit=5&addressdetails=1&accept-language=zh-TW"
        )
        req = urllib.request.Request(url, headers={"User-Agent": "DiscountRadar/2.4 (local)"})
        with urllib.request.urlopen(req, timeout=4.5) as resp:
            arr = json.loads(resp.read().decode("utf-8"))
            if not isinstance(arr, list):
                return []
            results = []
            for item in arr:
                try:
                    lat = float(item["lat"])
                    lng = float(item["lon"])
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
            return results
    except Exception:
        return []


def fetch_cached_logo(target_url):
    parsed = urllib.parse.urlparse(target_url)
    if parsed.scheme not in ("https", "http") or parsed.hostname not in ALLOWED_LOGO_HOSTS:
        return None
    if target_url in LOGO_CACHE:
        return LOGO_CACHE[target_url]
    try:
        req = urllib.request.Request(target_url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=4.0) as resp:
            raw = resp.read()
            ctype = resp.headers.get("Content-Type", "image/png")
            # 過濾小於 750 bytes 的無效預設空白／地球佔位圖
            if len(raw) < 750:
                LOGO_CACHE[target_url] = None
                return None
            result = (raw, ctype)
            LOGO_CACHE[target_url] = result
            return result
    except Exception:
        LOGO_CACHE[target_url] = None
        return None


class DiscountRadarHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(parsed.query)

        if parsed.path == "/api/nearby":
            try:
                lat = float(qs.get("lat", [25.05229])[0])
                lng = float(qs.get("lng", [121.38744])[0])
                radius = float(qs.get("radius", [1500])[0])
                refresh = qs.get("refresh", ["0"])[0] in ("1", "true", "yes")
            except ValueError:
                self.send_json({"error": "invalid coordinates"}, status=400)
                return
            payload = fetch_real_nearby_pois(lat, lng, radius, force_refresh=refresh)
            self.send_json(payload, status=200)
            return

        if parsed.path == "/api/reverse":
            try:
                lat = float(qs.get("lat", [25.05229])[0])
                lng = float(qs.get("lng", [121.38744])[0])
            except ValueError:
                self.send_json({"error": "invalid coordinates"}, status=400)
                return
            self.send_json(reverse_geocode_server(lat, lng), status=200)
            return

        if parsed.path == "/api/geocode":
            q = qs.get("q", [""])[0]
            results = forward_geocode_server(q)
            self.send_json({"results": results}, status=200)
            return

        if parsed.path == "/api/logo":
            target_url = qs.get("u", [""])[0]
            hit = fetch_cached_logo(target_url)
            if not hit:
                self.send_response(404)
                self.end_headers()
                return
            raw, ctype = hit
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Cache-Control", "public, max-age=86400")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return

        super().do_GET()

    def send_json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format, *args):
        if "/api/" in (args[0] if args else "") and "/api/logo" not in (args[0] if args else ""):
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
