/**
 * 台灣人氣餐飲與手搖飲近期優惠資料庫
 * 日期採用動態相對於今日的偏移天數，確保任何時間開啟皆能檢視近期有效活動，
 * 並附帶即時官方活動查核連結供現場核對。
 */

export const CATEGORIES = [
  { id: 'all', label: '全部', icon: 'sparkles', color: '#F05A37', bg: '#FFF1ED' },
  { id: 'boba', label: '手搖飲', icon: 'cup-soda', color: '#1E9B6B', bg: '#ECFDF5' },
  { id: 'coffee', label: '咖啡甜點', icon: 'coffee', color: '#B4692D', bg: '#FEF5EC' },
  { id: 'fastfood', label: '速食快餐', icon: 'sandwich', color: '#D97706', bg: '#FFFBEB' },
  { id: 'japanese', label: '日式', icon: 'utensils', color: '#E11D48', bg: '#FFF1F2' },
  { id: 'hotpot', label: '鍋物燒肉', icon: 'flame', color: '#DC2626', bg: '#FEF2F2' },
  { id: 'brunch', label: '早午餐', icon: 'croissant', color: '#0284C7', bg: '#F0F9FF' }
];

/**
 * 經實測驗證可取得高清實際品牌圖示的官網來源對照表（21 個台灣常見連鎖品牌）
 * 透過本機 /api/logo 快取代理載入；若店家未收錄或載入失敗，自動維持無文字雙色向量圖示配置
 */
export const BRAND_LOGO_RULES = [
  { keywords: ['星巴克', 'starbucks'], provider: 'gfv2', domain: 'starbucks.com' },
  { keywords: ['八方雲集'], provider: 'gfv2', domain: 'www.8way.com.tw' },
  { keywords: ['可不可', 'kebuke'], provider: 'gfv2', domain: 'kebuke.com' },
  { keywords: ['得正', 'dejeng', 'de zheng'], provider: 'gfv2', domain: 'dejeng.com' },
  { keywords: ['迷客夏', 'milksha'], provider: 'gfv2', domain: 'milksha.com' },
  { keywords: ['龜記', 'guiji'], provider: 'gfv2', domain: 'guiji-group.com' },
  { keywords: ['一沐日', 'aniceholiday'], provider: 'gfv2', domain: 'aniceholiday.com.tw' },
  { keywords: ['清心福全', 'chingshin'], provider: 'gfv2', domain: 'chingshin.tw' },
  { keywords: ['大苑子', 'dayungs'], provider: 'gfv2', domain: 'www.dayungs.com' },
  { keywords: ['珍煮丹', 'truedan'], provider: 'gfv2', domain: 'truedan.com.tw' },
  { keywords: ['comebuy'], provider: 'gfv2', domain: 'comebuy2002.com.tw' },
  { keywords: ['cama', '咖碼'], provider: 'gfv2', domain: 'camacafe.com' },
  { keywords: ['麥當勞', 'mcdonald'], provider: 'gfv2', domain: 'mcdonalds.com' },
  { keywords: ['肯德基', 'kfc'], provider: 'gfv2', domain: 'kfc.com' },
  { keywords: ['漢堡王', 'burger king'], provider: 'gfv2', domain: 'burgerking.com.tw' },
  { keywords: ['壽司郎', 'sushiro'], provider: 'gfv2', domain: 'sushiro.com.tw' },
  { keywords: ['爭鮮', 'sushi express', 'sushiexpress'], provider: 'gfv2', domain: 'sushiexpress.com.tw' },
  { keywords: ['藏壽司', 'kura sushi', 'kurasushi', 'くら寿司'], provider: 'gfv2', domain: 'kurasushi.tw' },
  { keywords: ['吉野家', 'yoshinoya'], provider: 'gfv2', domain: 'yoshinoya.com.tw' },
  { keywords: ['築間', 'jhujian'], provider: 'gfv2', domain: 'jhujian.com.tw' },
  { keywords: ['q burger', 'qburger', 'q-burger'], provider: 'gfv2', domain: 'qburger.com.tw' }
];

function matchLogoKeyword(lowerName, kw) {
  const k = kw.toLowerCase();
  if (/^[a-z0-9\s\-']+$/i.test(k)) {
    const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i').test(lowerName);
  }
  return lowerName.includes(k);
}

export function resolveBrandLogoUrl(storeName) {
  const lower = (storeName || '').toLowerCase();
  const isLocalDev =
    typeof window !== 'undefined' &&
    (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');

  for (const rule of BRAND_LOGO_RULES) {
    if (rule.keywords.some((kw) => matchLogoKeyword(lower, kw))) {
      const upstream =
        rule.provider === 'ddg'
          ? `https://icons.duckduckgo.com/ip3/${rule.domain}.ico`
          : `https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://${rule.domain}&size=128`;
      return isLocalDev ? `./api/logo?u=${encodeURIComponent(upstream)}` : upstream;
    }
  }
  return null;
}

/**
 * 依品牌特性與餐飲類別回傳無文字的精緻雙色食物／飲料向量圖示（供無官網圖片時顯示）
 */
export function getFallbackIconSvg(deal) {
  const name = (deal?.brand || deal?.storeName || '').toLowerCase();
  const cat = deal?.category || 'fastfood';

  // 細分特定餐飲類型讓每個品牌都有貼切圖示（絕不使用文字）
  let kind = cat;
  if (/炸雞|胖老爹|肯德基|kfc|頂呱呱|香香雞/.test(name)) {
    kind = 'chicken';
  } else if (/subway|賽百味|漢堡|burger|摩斯|麥當勞/.test(name)) {
    kind = 'burger';
  } else if (/排骨|梁社漢|便當|八方|水餃|鍋貼/.test(name)) {
    kind = 'bento';
  } else if (/壽司|sushi/.test(name)) {
    kind = 'sushi';
  }

  const svgs = {
    // 珍奶手搖杯
    boba: `<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="brand-fallback-svg" aria-hidden="true">
      <path d="M18.5 4.5 L16.5 14" />
      <path d="M8.5 10.5 H23.5" />
      <path d="M10.5 10.5 C11.5 7 20.5 7 21.5 10.5" />
      <path d="M10 10.5 L11.8 25 C12 26.7 13.4 27.5 15 27.5 H17 C18.6 27.5 20 26.7 20.2 25 L22 10.5" fill="currentColor" fill-opacity="0.14" />
      <circle cx="14" cy="23" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="17.8" cy="23.4" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="16" cy="20.2" r="1.1" fill="currentColor" stroke="none" />
    </svg>`,

    // 熱拿鐵咖啡杯
    coffee: `<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="brand-fallback-svg" aria-hidden="true">
      <path d="M7 13 H21 V20.5 C21 24.4 17.9 27 14 27 C10.1 27 7 24.4 7 20.5 V13 Z" fill="currentColor" fill-opacity="0.14" />
      <path d="M21 15 H23.2 C25 15 26 16.2 26 17.8 C26 19.4 25 20.5 23.2 20.5 H21" />
      <path d="M11 8.5 C11 6.8 12.2 6.6 12.2 5" />
      <path d="M16 8.5 C16 6.8 17.2 6.6 17.2 5" />
    </svg>`,

    // 漢堡／潛艇堡
    burger: `<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="brand-fallback-svg" aria-hidden="true">
      <path d="M6.5 15 C6.5 9.2 25.5 9.2 25.5 15 Z" fill="currentColor" fill-opacity="0.16" />
      <path d="M5.5 18.5 Q9 16.8 12.5 18.5 T19.5 18.5 T26.5 18.5" />
      <path d="M7 22 H25 V23.2 C25 25 23.5 26 21.5 26 H10.5 C8.5 26 7 25 7 23.2 V22 Z" fill="currentColor" fill-opacity="0.14" />
      <circle cx="13" cy="12" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="16.5" cy="11.2" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="19.8" cy="12.2" r="0.9" fill="currentColor" stroke="none" />
    </svg>`,

    // 酥脆炸雞腿
    chicken: `<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="brand-fallback-svg" aria-hidden="true">
      <path d="M19.5 6.5 C23.2 6.5 26 9.3 26 13 C26 16.5 23.2 19.2 19.6 19.5 L14.5 21.5 C13.2 22 11.7 21.5 11.1 20.3 L10.7 19.6 C10.1 18.4 10.6 16.9 11.8 16.3 L13.8 11.4 C14.5 8.5 16.8 6.5 19.5 6.5 Z" fill="currentColor" fill-opacity="0.16" />
      <path d="M11.2 20.6 L7.6 24.2" />
      <circle cx="6.8" cy="23.5" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="8.5" cy="25.2" r="1.4" fill="currentColor" stroke="none" />
    </svg>`,

    // 排骨便當／熱食碗
    bento: `<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="brand-fallback-svg" aria-hidden="true">
      <rect x="5.5" y="9" width="21" height="15" rx="4" fill="currentColor" fill-opacity="0.14" />
      <path d="M15 9 V24" />
      <path d="M15 16.5 H26.5" />
      <circle cx="10.2" cy="16.5" r="2.2" fill="currentColor" fill-opacity="0.35" stroke="none" />
    </svg>`,

    // 速食預設
    fastfood: `<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="brand-fallback-svg" aria-hidden="true">
      <path d="M6.5 15 C6.5 9.2 25.5 9.2 25.5 15 Z" fill="currentColor" fill-opacity="0.16" />
      <path d="M6 18.5 H26" />
      <path d="M7 22 H25 V23.2 C25 25 23.5 26 21.5 26 H10.5 C8.5 26 7 25 7 23.2 V22 Z" fill="currentColor" fill-opacity="0.14" />
    </svg>`,

    // 日式拉麵
    japanese: `<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="brand-fallback-svg" aria-hidden="true">
      <path d="M6 16 H26 C26 22 21.5 26 16 26 C10.5 26 6 22 6 16 Z" fill="currentColor" fill-opacity="0.15" />
      <path d="M12 26 H20" />
      <path d="M14 12 L25 7.5" />
      <path d="M15.5 14.2 L26 10.5" />
      <path d="M10 16 C11 12.8 15 12.8 16 16" />
    </svg>`,

    // 握壽司
    sushi: `<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="brand-fallback-svg" aria-hidden="true">
      <path d="M6.5 18 C6.5 12 25.5 12 25.5 18 C25.5 21.2 22.5 22.8 16 22.8 C9.5 22.8 6.5 21.2 6.5 18 Z" fill="currentColor" fill-opacity="0.16" />
      <path d="M13.5 13.2 V22.8 M18.5 13.2 V22.8" />
      <path d="M8.5 22.4 C8.5 25.2 23.5 25.2 23.5 22.4" />
    </svg>`,

    // 鍋物燒肉（冒煙小火鍋）
    hotpot: `<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="brand-fallback-svg" aria-hidden="true">
      <path d="M7.5 16 H24.5 V20.5 C24.5 24 21.5 26.5 16 26.5 C10.5 26.5 7.5 24 7.5 20.5 V16 Z" fill="currentColor" fill-opacity="0.16" />
      <path d="M5 17.5 H7.5 M24.5 17.5 H27" />
      <path d="M10 16 C11.2 12 20.8 12 22 16" />
      <path d="M13 9 C13 7.4 14 7.2 14 5.8 M18.5 9 C18.5 7.4 19.5 7.2 19.5 5.8" />
    </svg>`,

    // 早午餐（可頌）
    brunch: `<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="brand-fallback-svg" aria-hidden="true">
      <path d="M6 21 C5.2 14 11 10 16 10 C21 10 26.8 14 26 21 C25.2 23.5 22.2 23 20 20.8 C18 19 14 19 12 20.8 C9.8 23 6.8 23.5 6 21 Z" fill="currentColor" fill-opacity="0.16" />
      <path d="M12.2 11 L13.8 19.6 M19.8 11 L18.2 19.6" />
    </svg>`
  };

  return svgs[kind] || svgs.fastfood;
}

/**
 * 台灣熱門示範商圈（當未授權定位或想跨區預先查詢優惠時可一鍵切換）
 */
export const PRESET_AREAS = [
  {
    id: 'taipei_xinyi',
    name: '台北信義商圈',
    district: '台北市信義區',
    lat: 25.0360,
    lng: 121.5673
  },
  {
    id: 'taipei_gongguan',
    name: '台北公館手搖戰區',
    district: '台北市中正區',
    lat: 25.0149,
    lng: 121.5342
  },
  {
    id: 'taichung_qinmei',
    name: '台中勤美草悟道',
    district: '台中市西區',
    lat: 24.1510,
    lng: 120.6638
  },
  {
    id: 'tainan_guohua',
    name: '台南國華中西區',
    district: '台南市中西區',
    lat: 22.9936,
    lng: 120.1973
  },
  {
    id: 'kaohsiung_arena',
    name: '高雄巨蛋瑞豐商圈',
    district: '高雄市左營區',
    lat: 22.6660,
    lng: 120.3031
  },
  {
    id: 'hsinchu_bigcity',
    name: '新竹巨城商圈',
    district: '新竹市東區',
    lat: 24.8096,
    lng: 120.9748
  }
];

/**
 * 品牌與近期優惠主檔
 * matchKeywords 用於與 OpenStreetMap Overpass 抓到的真實附近店家自動比對
 */
export const BRAND_DEALS = [
  {
    id: 'deal-50lan',
    brand: '50嵐',
    shortMark: '50',
    brandColor: '#D97706',
    brandBg: '#FEF3C7',
    category: 'boba',
    dealType: 'member',
    badge: '滿5送1',
    pinLabel: '滿5送1',
    title: '門市外帶買五送一＋自備環保杯折 $5',
    summary: '經典四季春珍波椰、波霸奶茶系列外帶自取享買五送一，疊加環保杯再省。',
    savingAmount: 55,
    discountScore: 84,
    popularity: 98,
    code: null,
    howToUse: '門市現場點餐自取即享優惠，環保杯折扣可併用。',
    startOffsetDays: -10,
    endOffsetDays: 14,
    tags: ['珍珠奶茶', '四季春', '手搖人氣'],
    notes: [
      '贈送飲品以當筆消費最低價品項計算。',
      '部分百貨商場門市不適用買五送一，請依現場公告為準。',
      '自備環保杯每杯再現折 5 元。'
    ],
    matchKeywords: ['50嵐', '五十嵐', '50 lan', '50lan'],
    searchQuery: '50嵐 最新優惠 活動'
  },
  {
    id: 'deal-chingshin',
    brand: '清心福全',
    shortMark: '清',
    brandColor: '#15803D',
    brandBg: '#DCFCE7',
    category: 'boba',
    dealType: 'member',
    badge: '環保杯折$5',
    pinLabel: '折$5',
    title: '優多綠茶／烏龍綠茶系列自備環保杯現折 $5＋聯名加購',
    summary: '國民手搖經典優多綠、珍珠奶茶全門市適用環保杯折抵，指定聯名杯款限量供應。',
    savingAmount: 15,
    discountScore: 76,
    popularity: 92,
    code: null,
    howToUse: '門市現場點購攜帶環保杯折 $5，亦可至門市查詢當月聯名優惠。',
    startOffsetDays: -8,
    endOffsetDays: 18,
    tags: ['優多綠茶', '烏龍綠', '國民手搖'],
    notes: ['自備環保杯每杯再現折 5 元。'],
    matchKeywords: ['清心福全', '清心', 'chingshin'],
    excludeKeywords: ['素食', '蔬食', '養生', '餐廳', '麵', '飯'],
    searchQuery: '清心福全 最新優惠 活動'
  },
  {
    id: 'deal-coco',
    brand: 'CoCo都可',
    shortMark: 'Co',
    brandColor: '#EA580C',
    brandBg: '#FFEDD5',
    category: 'boba',
    dealType: 'bogo',
    badge: '週三好友日',
    pinLabel: '第2杯$0',
    title: '都可訂好友日！百香雙響炮／珍珠奶茶第二杯優惠價',
    summary: '透過「都可訂」線上領券，每週三指定人氣飲品享第二杯 0 元或 10 元超值優惠。',
    savingAmount: 55,
    discountScore: 93,
    popularity: 94,
    code: null,
    howToUse: '加入 CoCo 官方 LINE 進入「都可訂」領取當週好友日優惠券線上點餐。',
    startOffsetDays: -2,
    endOffsetDays: 5,
    tags: ['百香雙響炮', '都可訂', '好友日'],
    notes: ['每人每日限領兩張優惠券，限都可訂自取。'],
    matchKeywords: ['coco都可', '都可茶飲', '都可', 'coco'],
    excludeKeywords: ['壹番屋', '壱番屋', 'curry', '咖哩', 'bakery', '烘焙', '麵包', '甜點', '餐酒', 'bistro', 'bar', '咖啡', 'cafe', 'coffee', 'thai', '泰式'],
    searchQuery: 'CoCo都可 好友日 優惠'
  },
  {
    id: 'deal-wutea',
    brand: '五桐號 WooTEA',
    shortMark: '桐',
    brandColor: '#0F766E',
    brandBg: '#CCFBF1',
    category: 'boba',
    dealType: 'discount',
    badge: '免費加凍',
    pinLabel: '免加凍',
    title: '招牌杏仁凍五桐茶／綠茶凍系列會員折 $10',
    summary: '人氣手工茶凍系列指定品項享線上點餐折抵與免費加料活動。',
    savingAmount: 15,
    discountScore: 79,
    popularity: 91,
    code: null,
    howToUse: '透過五桐號官方 LINE 會員點餐領券折抵。',
    startOffsetDays: -3,
    endOffsetDays: 9,
    tags: ['杏仁凍', '綠茶凍', '人氣手搖'],
    notes: ['實際優惠以門市與官方 LINE 公告為準。'],
    matchKeywords: ['五桐號', 'wootea'],
    searchQuery: '五桐號 最新優惠 活動'
  },
  {
    id: 'deal-truedan',
    brand: '珍煮丹',
    shortMark: '珍',
    brandColor: '#92400E',
    brandBg: '#FEF3C7',
    category: 'boba',
    dealType: 'second_half',
    badge: '第2杯半價',
    pinLabel: '2杯半價',
    title: '黑糖珍珠鮮奶／泰泰厚奶茶會員指定日第二杯半價',
    summary: '經典手工炒黑糖珍珠系列，透過官方 LINE 會員領券享指定品項第二杯 5 折。',
    savingAmount: 35,
    discountScore: 86,
    popularity: 90,
    code: null,
    howToUse: '加入珍煮丹官方 LINE 會員領券，門市現場結帳出示兌換。',
    startOffsetDays: -3,
    endOffsetDays: 7,
    tags: ['黑糖珍奶', '連鎖手搖', '會員券'],
    notes: ['每人每日限兌換一組，自備環保杯再折 5 元。'],
    matchKeywords: ['珍煮丹', 'truedan'],
    searchQuery: '珍煮丹 最新優惠 第二杯半價'
  },
  {
    id: 'deal-dayungs',
    brand: '大苑子',
    shortMark: '苑',
    brandColor: '#15803D',
    brandBg: '#DCFCE7',
    category: 'boba',
    dealType: 'discount',
    badge: '鮮果折$15',
    pinLabel: '折$15',
    title: 'APP 行動支付點購當季鮮果茶系列折 $15',
    summary: '台灣鮮果現榨，翡翠檸檬、芭樂檸檬與草莓季限定飲品使用大苑子 APP 享會員折抵。',
    savingAmount: 15,
    discountScore: 78,
    popularity: 89,
    code: null,
    howToUse: '於大苑子 APP 領取當週鮮果折價券並出示條碼結帳。',
    startOffsetDays: -4,
    endOffsetDays: 10,
    tags: ['鮮果手搖', 'APP優惠', '環保杯折$5'],
    notes: ['季節限定飲品依各門市實際供應為準。'],
    matchKeywords: ['大苑子', 'dayungs'],
    searchQuery: '大苑子 APP 優惠 活動'
  },
  {
    id: 'deal-comebuy',
    brand: 'COMEBUY',
    shortMark: 'CB',
    brandColor: '#BE123C',
    brandBg: '#FFE4E6',
    category: 'boba',
    dealType: 'member',
    badge: '免費加晶球',
    pinLabel: '免加料',
    title: '海神／玩火系列現萃茶免費升級粉條或寒天晶球',
    summary: '現點現萃經典招牌茶飲，門市出示官方活動頁享免費加料或任兩杯折抵。',
    savingAmount: 15,
    discountScore: 77,
    popularity: 88,
    code: null,
    howToUse: '門市現場點購指定現萃茶系並搭配環保杯折抵更划算。',
    startOffsetDays: -2,
    endOffsetDays: 8,
    tags: ['海神奶茶', '現萃茶', '連鎖手搖'],
    notes: ['每杯限享一次加料優惠。'],
    matchKeywords: ['comebuy'],
    searchQuery: 'COMEBUY 最新優惠 活動'
  },
  {
    id: 'deal-kebuke',
    brand: '可不可熟成紅茶',
    shortMark: '可',
    brandColor: '#1E3A5F',
    brandBg: '#EBF2FA',
    category: 'boba',
    dealType: 'bogo',
    badge: '買一送一',
    pinLabel: '買1送1',
    title: '會員日指定熟成系列大杯買一送一',
    summary: '加入官方 LINE 會員領券，熟成紅茶、胭脂紅茶指定品項限時買一送一。',
    savingAmount: 45,
    discountScore: 95,
    popularity: 94,
    code: 'KEBUKE11',
    howToUse: '於官方 LINE 帳號領取優惠券，結帳出示條碼或輸入優惠碼。',
    startOffsetDays: -2,
    endOffsetDays: 3,
    tags: ['熟成紅茶', 'LINE會員', '限時必搶'],
    notes: [
      '每人每日限兌換一組，限同品項冰塊甜度。',
      '不與其他折扣優惠併用，外送平台不適用。',
      '每日限量兌換，建議於尖峰前前往。'
    ],
    matchKeywords: ['可不可', 'kebuke'],
    searchQuery: '可不可熟成紅茶 買一送一 優惠'
  },
  {
    id: 'deal-dezhen',
    brand: '得正 OOLONG TEA',
    shortMark: '正',
    brandColor: '#2563EB',
    brandBg: '#EFF6FF',
    category: 'boba',
    dealType: 'second_half',
    badge: '第2杯半價',
    pinLabel: '2杯半價',
    title: '焙烏龍奶茶＆芝士奶蓋系列第二杯半價',
    summary: '人氣春烏龍、輕烏龍與焙烏龍鮮奶第二杯享 5 折優惠，下午茶揪團首選。',
    savingAmount: 35,
    discountScore: 88,
    popularity: 96,
    code: 'OOLONG50',
    howToUse: '門市現場點購或線上點餐結帳輸入優惠碼即可折抵。',
    startOffsetDays: -3,
    endOffsetDays: 5,
    tags: ['烏龍茶', '奶蓋', '高人氣手搖'],
    notes: [
      '第二杯半價以價低者計，每人每次限購兩組。',
      '加料（凍類、珍珠）依原價另計。'
    ],
    matchKeywords: ['得正', 'dejeng', 'de zheng'],
    searchQuery: '得正 優惠 第二杯半價'
  },
  {
    id: 'deal-macu',
    brand: '麻古茶坊',
    shortMark: '麻',
    brandColor: '#DC2626',
    brandBg: '#FEF2F2',
    category: 'boba',
    dealType: 'coupon',
    badge: '現折 $20',
    pinLabel: '折$20',
    title: '果粒茶季節限定任選兩杯現折 $20',
    summary: '芝芝葡萄果粒、楊枝甘露、柳橙果粒茶任搭兩杯即享 $20 折扣。',
    savingAmount: 20,
    discountScore: 78,
    popularity: 92,
    code: 'MACU20',
    howToUse: '現場出示活動畫面或使用線上點餐系統結帳自動折抵。',
    startOffsetDays: -5,
    endOffsetDays: 7,
    tags: ['果粒茶', '芝芝系列', '鮮果手搖'],
    notes: [
      '限大杯果粒茶系列品項適用。',
      '可搭配自備環保杯每杯折 5 元。'
    ],
    matchKeywords: ['麻古', 'macu'],
    searchQuery: '麻古茶坊 優惠 折抵'
  },
  {
    id: 'deal-milksha',
    brand: '迷客夏 Milksha',
    shortMark: '迷',
    brandColor: '#15803D',
    brandBg: '#DCFCE7',
    category: 'boba',
    dealType: 'discount',
    badge: '任2杯88折',
    pinLabel: '88折',
    title: '綠光牧場鮮奶系列任選兩杯享 88 折',
    summary: '芋頭鮮奶、珍珠紅茶拿鐵與焙茶拿鐵，使用迷點下單享 88 折再集點。',
    savingAmount: 22,
    discountScore: 76,
    popularity: 91,
    code: 'MILK88',
    howToUse: '透過「迷點」線上點餐輸入優惠碼，免排隊直接取餐。',
    startOffsetDays: -4,
    endOffsetDays: 9,
    tags: ['鮮奶手搖', '芋頭鮮奶', '線上點餐'],
    notes: [
      '限迷點會員線上訂餐自取使用。',
      '不可與生日禮券同時使用。'
    ],
    matchKeywords: ['迷客夏', 'milksha'],
    searchQuery: '迷客夏 迷點 優惠碼'
  },
  {
    id: 'deal-guiji',
    brand: '龜記茗品',
    shortMark: '龜',
    brandColor: '#0F766E',
    brandBg: '#CCFBF1',
    category: 'boba',
    dealType: 'second_half',
    badge: '加購 $29',
    pinLabel: '加購$29',
    title: '買紅柚翡翠享三十三茶王加購價 $29',
    summary: '人氣招牌紅柚翡翠搭配古早味純茶組合，清爽解膩一次省下 $21。',
    savingAmount: 21,
    discountScore: 79,
    popularity: 90,
    code: null,
    howToUse: '門市現場點餐告知參與「招牌搭純茶」活動即可。',
    startOffsetDays: -1,
    endOffsetDays: 6,
    tags: ['紅柚翡翠', '古早味', '清爽茶飲'],
    notes: [
      '每杯紅柚翡翠限加購一杯純茶系列。',
      '每日紅柚果肉限量供應，售完為止。'
    ],
    matchKeywords: ['龜記', 'guiji'],
    searchQuery: '龜記茗品 最新優惠'
  },
  {
    id: 'deal-hechalou',
    brand: '鶴茶樓',
    shortMark: '鶴',
    brandColor: '#166534',
    brandBg: '#ECFDF5',
    category: 'boba',
    dealType: 'bogo',
    badge: '買一送一',
    pinLabel: '買1送1',
    title: '新品粉粿奶茶上市！同品項限時買一送一',
    summary: '復古茶香搭配手工芝麻／冬瓜粉粿，指定時段 13:00–17:00 門市限定。',
    savingAmount: 65,
    discountScore: 96,
    popularity: 93,
    code: null,
    howToUse: '活動時段至門市現場購買即享買一送一，每人限購一組。',
    startOffsetDays: -1,
    endOffsetDays: 2,
    tags: ['粉粿奶茶', '下午茶時段', '即將到期'],
    notes: [
      '限門市現場購買，不提供電話預約與外送。',
      '活動僅限每日 13:00–17:00。'
    ],
    matchKeywords: ['鶴茶樓', 'hechalou'],
    searchQuery: '鶴茶樓 買一送一 優惠'
  },
  {
    id: 'deal-aniceholiday',
    brand: '一沐日',
    shortMark: '沐',
    brandColor: '#3F6212',
    brandBg: '#ECFCCB',
    category: 'boba',
    dealType: 'member',
    badge: '免費加料',
    pinLabel: '免加料',
    title: '點購任一鮮奶茶免費升級草仔粿或粉粿',
    summary: '超人氣逮丸奶茶靈魂配料限時免費加料（原價 $15），口感控必喝。',
    savingAmount: 15,
    discountScore: 74,
    popularity: 95,
    code: null,
    howToUse: '加入官方會員出示畫面，點鮮奶茶系即免費加料一份。',
    startOffsetDays: -2,
    endOffsetDays: 8,
    tags: ['草仔粿', '粉粿', '咀嚼控'],
    notes: [
      '每日草仔粿現做限量，售完將改贈黃金粉粿。',
      '每杯限享一次免費加料。'
    ],
    matchKeywords: ['一沐日', 'aniceholiday'],
    searchQuery: '一沐日 優惠 活動'
  },
  {
    id: 'deal-starbucks',
    brand: '星巴克 Starbucks',
    shortMark: '星',
    brandColor: '#00704A',
    brandBg: '#E6F4EF',
    category: 'coffee',
    dealType: 'bogo',
    badge: '買一送一',
    pinLabel: '買1送1',
    title: '好友分享日！大杯以上飲料買一送一',
    summary: '11:00–20:00 購買兩杯大杯（含）以上容量／冰熱／口味皆一致的飲料，其中一杯由星巴克招待。',
    savingAmount: 150,
    discountScore: 99,
    popularity: 99,
    code: null,
    howToUse: '活動期間 11:00–20:00 至全台門市現場點購即享優惠。',
    startOffsetDays: 0,
    endOffsetDays: 2,
    tags: ['好友分享日', '那堤', '星冰樂'],
    notes: [
      '每人每次至多買二送二，飲料限當場一次領取。',
      '部分機場、高鐵、風景區門市與車道服務不適用。',
      '雲朵冰搖濃縮咖啡、罐裝飲料等不列入優惠品項。'
    ],
    matchKeywords: ['星巴克', 'starbucks'],
    searchQuery: '星巴克 買一送一 好友分享日'
  },
  {
    id: 'deal-louisa',
    brand: '路易莎咖啡 Louisa',
    shortMark: '路',
    brandColor: '#C2410C',
    brandBg: '#FFEDD5',
    category: 'coffee',
    dealType: 'discount',
    badge: '餐食85折',
    pinLabel: '85折',
    title: '黑卡會員上午 11 點前咖啡＋輕食餐盒 85 折',
    summary: '莊園美式、拿鐵搭配磚壓吐司或貝果超值組合，上班族與學生必備省錢方案。',
    savingAmount: 38,
    discountScore: 82,
    popularity: 91,
    code: null,
    howToUse: '出示路易莎黑卡（LINE 綁定）結帳即享餐點優惠價。',
    startOffsetDays: -15,
    endOffsetDays: 20,
    tags: ['黑卡優惠', '早餐咖啡', '輕食'],
    notes: [
      '限每日 11:00 前門市結帳使用。',
      '黑卡可於 LINE 官方帳號免費申辦。'
    ],
    matchKeywords: ['路易莎', 'louisa'],
    searchQuery: '路易莎 黑卡 優惠'
  },
  {
    id: 'deal-cama',
    brand: 'cama café',
    shortMark: 'ca',
    brandColor: '#CA8A04',
    brandBg: '#FEF9C3',
    category: 'coffee',
    dealType: 'second_half',
    badge: '第2杯7折',
    pinLabel: '2杯7折',
    title: '現烘拿鐵＆燕麥奶咖啡系列第二杯 7 折',
    summary: 'APP 寄杯同步開跑！現場購買大杯現烘咖啡享第二杯 7 折優惠。',
    savingAmount: 30,
    discountScore: 80,
    popularity: 85,
    code: 'CAMA70',
    howToUse: '於 cama APP 領券或門市結帳報會員手機號使用。',
    startOffsetDays: -3,
    endOffsetDays: 6,
    tags: ['現烘咖啡', '燕麥拿鐵', '寄杯'],
    notes: [
      '限大杯以上現做飲品，不含瓶裝飲料。'
    ],
    matchKeywords: ['cama', '咖碼'],
    searchQuery: 'cama cafe 優惠 折扣'
  },
  {
    id: 'deal-mcdonalds',
    brand: '麥當勞 McDonald\'s',
    shortMark: 'M',
    brandColor: '#DC2626',
    brandBg: '#FEF2F2',
    category: 'fastfood',
    dealType: 'bogo',
    badge: '買一送一',
    pinLabel: '買1送1',
    title: 'APP 全球版限定：四塊麥克鷄塊、大薯買一送一',
    summary: '本週優惠券更新！點購指定主餐送蘋果派，單點中薯／鷄塊加一元多一件或買一送一。',
    savingAmount: 66,
    discountScore: 94,
    popularity: 97,
    code: null,
    howToUse: '開啟麥當勞 APP「回饋優惠」專區兌換 QR Code，點餐機掃描使用。',
    startOffsetDays: -2,
    endOffsetDays: 4,
    tags: ['大薯買一送一', '麥克鷄塊', 'APP券'],
    notes: [
      '每張優惠券限兌換一次，適用自助點餐機與得來速。',
      '歡樂送與第三方外送平台不適用。'
    ],
    matchKeywords: ['麥當勞', 'mcdonald'],
    searchQuery: '麥當勞 APP 優惠券 買一送一'
  },
  {
    id: 'deal-kfc',
    brand: '肯德基 KFC',
    shortMark: 'K',
    brandColor: '#B91C1C',
    brandBg: '#FEE2E2',
    category: 'fastfood',
    dealType: 'coupon',
    badge: '神券 58折',
    pinLabel: '58折',
    title: '人氣優惠代碼：咔啦脆雞×2＋蛋撻×2＋中可只要 $199',
    summary: '輸入神級五碼優惠代碼直接現省 $145，外帶自取與線上預訂快取皆適用。',
    savingAmount: 145,
    discountScore: 97,
    popularity: 96,
    code: '40586',
    howToUse: '於肯德基官網／APP「優惠券」專區輸入代碼 40586 或自助點餐機輸入。',
    startOffsetDays: -7,
    endOffsetDays: 12,
    tags: ['優惠代碼', '原味蛋撻', '咔啦脆雞'],
    notes: [
      '正餐時段 10:30 後供應，限外帶或預訂快取。',
      '炸雞部位恕無法指定，蛋撻可加價升級口味。'
    ],
    matchKeywords: ['肯德基', 'kfc'],
    searchQuery: '肯德基 優惠代碼 最新'
  },
  {
    id: 'deal-mos',
    brand: '摩斯漢堡 MOS',
    shortMark: 'MOS',
    brandColor: '#15803D',
    brandBg: '#DCFCE7',
    category: 'fastfood',
    dealType: 'discount',
    badge: '雙人 $299',
    pinLabel: '$299餐',
    title: '海洋珍珠堡＋超級大麥薑燒珍珠堡雙人套餐 $299',
    summary: '附雙份大杯冰紅茶與方塊薯餅，摩斯大杯紅茶搭配環保杯還可折抵。',
    savingAmount: 75,
    discountScore: 86,
    popularity: 88,
    code: null,
    howToUse: '門市直接點購雙人優惠組合，或於 MOS Order APP 預約免等。',
    startOffsetDays: -4,
    endOffsetDays: 10,
    tags: ['米漢堡', '摩斯紅茶', '雙人分享'],
    notes: [
      '供應時間為上午 10:30 後。',
      '飲品可補差價更換玉米濃湯或咖啡。'
    ],
    matchKeywords: ['摩斯漢堡', '摩斯', 'mos burger', 'mosburger'],
    searchQuery: '摩斯漢堡 最新優惠 套餐'
  },
  {
    id: 'deal-subway',
    brand: 'Subway 賽百味',
    shortMark: 'SW',
    brandColor: '#15803D',
    brandBg: '#DCFCE7',
    category: 'fastfood',
    dealType: 'discount',
    badge: '套餐折$20',
    pinLabel: '折$20',
    title: '6 吋潛艇堡升級餅乾／飲品套餐現折 $20',
    summary: '嫩切雞肉、義大利經典與照燒雞肉人氣潛艇堡，點購指定套餐組合享超值折抵。',
    savingAmount: 20,
    discountScore: 80,
    popularity: 87,
    code: null,
    howToUse: '門市現場點購 6 吋或 12 吋潛艇堡加購套餐即享活動優惠。',
    startOffsetDays: -5,
    endOffsetDays: 12,
    tags: ['潛艇堡', '輕食快餐', '手工餅乾'],
    notes: ['實際適用堡款依各門市公告為準。'],
    matchKeywords: ['subway', '賽百味'],
    searchQuery: 'Subway 台灣 最新優惠 活動'
  },
  {
    id: 'deal-fatdaddy',
    brand: '胖老爹美式炸雞',
    shortMark: '胖',
    brandColor: '#D97706',
    brandBg: '#FEF3C7',
    category: 'fastfood',
    dealType: 'discount',
    badge: '分享餐省$45',
    pinLabel: '省$45',
    title: '5 號全家餐／8 塊炸雞桶附大瓶飲料超值特惠',
    summary: '現點現炸多汁美式奶香炸雞，聚會點分享桶餐比單點現省 $45 以上。',
    savingAmount: 45,
    discountScore: 84,
    popularity: 88,
    code: null,
    howToUse: '電話預約或現場點購分享餐組合，減少現場等候時間。',
    startOffsetDays: -6,
    endOffsetDays: 14,
    tags: ['現炸美式炸雞', '全家桶', '宵夜人氣'],
    notes: ['現炸約需等候 15–20 分鐘，建議先去電預訂。'],
    matchKeywords: ['胖老爹', 'fatdaddy', 'fat daddy'],
    searchQuery: '胖老爹美式炸雞 菜單 優惠'
  },
  {
    id: 'deal-liangshehan',
    brand: '梁社漢排骨',
    shortMark: '梁',
    brandColor: '#B45309',
    brandBg: '#FEF3C7',
    category: 'fastfood',
    dealType: 'discount',
    badge: '套餐折$15',
    pinLabel: '折$15',
    title: '招牌炸排骨／椒麻雞飯搭配冷泡茶或湯品現折 $15',
    summary: '八方雲集集團旗下人氣連鎖便當，自助點餐機下單快速取餐享套餐組合優惠。',
    savingAmount: 15,
    discountScore: 76,
    popularity: 89,
    code: null,
    howToUse: '透過門市自助點餐機或線上點餐選購超值套餐組合。',
    startOffsetDays: -4,
    endOffsetDays: 15,
    tags: ['炸排骨飯', '連鎖快餐', '自助點餐'],
    notes: ['限門市內用與外帶自取適用。'],
    matchKeywords: ['梁社漢'],
    searchQuery: '梁社漢排骨 優惠 套餐'
  },
  {
    id: 'deal-burgerking',
    brand: '漢堡王 Burger King',
    shortMark: 'BK',
    brandColor: '#EA580C',
    brandBg: '#FFEDD5',
    category: 'fastfood',
    dealType: 'bogo',
    badge: '買一送一',
    pinLabel: '買1送1',
    title: '官網激省優惠券：小華堡、洋蔥圈、脆洋蔥牛肉堡買一送一',
    summary: '火烤牛肉經典回歸！出示官網電子優惠券即可享多款人氣漢堡與點心買一送一。',
    savingAmount: 109,
    discountScore: 95,
    popularity: 93,
    code: null,
    howToUse: '於漢堡王官網優惠券專區或自助點餐機直接選擇優惠代碼。',
    startOffsetDays: -3,
    endOffsetDays: 11,
    tags: ['火烤華堡', '買一送一', '官網優惠券'],
    notes: ['部分機場與兒童樂園門市不適用。'],
    matchKeywords: ['漢堡王', 'burger king'],
    searchQuery: '漢堡王 優惠券 買一送一'
  },
  {
    id: 'deal-pizzahut',
    brand: '必勝客 Pizza Hut',
    shortMark: '必',
    brandColor: '#DC2626',
    brandBg: '#FEF2F2',
    category: 'fastfood',
    dealType: 'bogo',
    badge: '買大送大',
    pinLabel: '買大送大',
    title: '外帶大比薩買大送大＋PK APP 個人餐優惠券',
    summary: '外帶單點大比薩享買大送大，平日指定口味大比薩特價 $199，多人聚餐超省荷包。',
    savingAmount: 450,
    discountScore: 94,
    popularity: 94,
    code: null,
    howToUse: '透過必勝客官網、PK 雙饗卡 APP 或門市現場外帶點餐即享優惠。',
    startOffsetDays: -5,
    endOffsetDays: 14,
    tags: ['比薩優惠', '買大送大', 'PK雙饗卡'],
    notes: ['買大送大以價高者計價，部分限定口味依官網公告為準。'],
    matchKeywords: ['必勝客', 'pizza hut', 'pizzahut'],
    searchQuery: '必勝客 Pizza Hut 優惠代碼 最新活動'
  },
  {
    id: 'deal-sushiro',
    brand: '壽司郎 Sushiro',
    shortMark: '壽',
    brandColor: '#E11D48',
    brandBg: '#FFE4E6',
    category: 'japanese',
    dealType: 'discount',
    badge: '限定 $40',
    pinLabel: '紅盤$40',
    title: '期間限定極上鮭魚祭！炙燒鮭魚腹、特選鮪魚中腹優惠價',
    summary: '嚴選冬季肥美漁獲限時開吃，使用 APP 線上預約免排隊並可集點折現。',
    savingAmount: 60,
    discountScore: 83,
    popularity: 93,
    code: null,
    howToUse: '門市內用即享期間限定價，透過壽司郎 APP 預約可累積集點折抵。',
    startOffsetDays: -3,
    endOffsetDays: 11,
    tags: ['迴轉壽司', '鮭魚祭', '季節限定'],
    notes: [
      '限定食材數量有限，售完為止。',
      '部分餐點僅限內用，恕不提供外帶。'
    ],
    matchKeywords: ['壽司郎', 'sushiro'],
    searchQuery: '壽司郎 期間限定 優惠'
  },
  {
    id: 'deal-sushi-express',
    brand: '爭鮮迴轉壽司',
    shortMark: '爭',
    brandColor: '#E11D48',
    brandBg: '#FFE4E6',
    category: 'japanese',
    dealType: 'member',
    badge: '會員積點',
    pinLabel: '積點折現',
    title: '爭鮮 TW APP 會員消費累點換免費壽司與當月壽星禮',
    summary: '人氣平價迴轉壽司與外帶餐盒，綁定會員累點折抵並享不定期季節限定新品加量。',
    savingAmount: 30,
    discountScore: 80,
    popularity: 91,
    code: null,
    howToUse: '結帳出示爭鮮 TW APP 會員條碼即可累點並兌換當月優惠券。',
    startOffsetDays: -5,
    endOffsetDays: 15,
    tags: ['迴轉壽司', '平價日料', '會員優惠'],
    notes: ['各門市供應品項與優惠券規範依爭鮮 APP 公告為準。'],
    matchKeywords: ['爭鮮', 'sushi express', 'sushiexpress'],
    searchQuery: '爭鮮 優惠 活動 APP'
  },
  {
    id: 'deal-kurasushi',
    brand: '藏壽司 Kura Sushi',
    shortMark: '藏',
    brandColor: '#BE123C',
    brandBg: '#FFF1F2',
    category: 'japanese',
    dealType: 'member',
    badge: '滿額贈禮',
    pinLabel: '聯名扭蛋',
    title: '期間限定聯名扭蛋＋消費滿額打卡贈限量好禮',
    summary: '每 5 盤抽驚喜扭蛋，搭配季節限定鮪魚／鮭魚豪華握壽司，透過 E 排客預約免久候。',
    savingAmount: 40,
    discountScore: 81,
    popularity: 93,
    code: null,
    howToUse: '門市內用消費達指定門檻並追蹤官方粉專／IG 即可兌換當期限定贈品。',
    startOffsetDays: -4,
    endOffsetDays: 14,
    tags: ['迴轉壽司', '扭蛋聯名', 'E排客預約'],
    notes: ['贈品數量有限，送完為止，依各門市現場公告為準。'],
    matchKeywords: ['藏壽司', 'kura sushi', 'kurasushi', 'くら寿司'],
    searchQuery: '藏壽司 最新優惠 聯名扭蛋'
  },
  {
    id: 'deal-coco-ichibanya',
    brand: 'CoCo壹番屋',
    shortMark: '咖',
    brandColor: '#B45309',
    brandBg: '#FEF3C7',
    category: 'japanese',
    dealType: 'discount',
    badge: '套餐優惠',
    pinLabel: '加價升級',
    title: '點購任一咖哩飯加價升級沙拉／湯品／飲品超值套餐',
    summary: '人氣日式客製化咖哩飯，自由調整飯量與辣度，平日商業午餐與會員點數再享折抵。',
    savingAmount: 45,
    discountScore: 81,
    popularity: 88,
    code: null,
    howToUse: '門市內用或外帶自取點購主餐即可加價搭配套餐優惠。',
    startOffsetDays: -6,
    endOffsetDays: 16,
    tags: ['日式咖哩', '客製辣度', '套餐優惠'],
    notes: ['實際套餐組合與價格依各門市菜單公告為準。'],
    matchKeywords: ['coco壹番屋', 'coco壱番屋', 'coco curry', '壹番屋'],
    searchQuery: 'CoCo壹番屋 最新優惠 套餐'
  },
  {
    id: 'deal-ramen',
    brand: '連鎖日式拉麵',
    shortMark: '麵',
    brandColor: '#BE123C',
    brandBg: '#FFF1F2',
    category: 'japanese',
    dealType: 'member',
    isMultiBrand: true,
    badge: '免費加麵',
    pinLabel: '免加麵',
    title: '人氣連鎖拉麵：點購拉麵免費升級大碗或會員贈配料',
    summary: '濃郁豚骨與東京風拉麵，入座點餐享免費加大份量、加麵優惠或會員集點換溏心蛋。',
    savingAmount: 50,
    discountScore: 82,
    popularity: 88,
    code: null,
    howToUse: '入座點餐時告知服務人員欲升級大碗或出示品牌會員券即可享優惠。',
    startOffsetDays: -6,
    endOffsetDays: 15,
    tags: ['豚骨拉麵', '免費加大', '日式連鎖'],
    notes: ['各連鎖拉麵品牌實際加量與會員規範依門市現場公告為主。'],
    matchKeywords: ['屯京拉麵', '鬼匠拉麵', '一蘭', '花月嵐', '一風堂', '鷹流'],
    searchQuery: '屯京拉麵 一蘭 花月嵐 最新優惠'
  },
  {
    id: 'deal-gyudon',
    brand: '日式牛丼／定食連鎖',
    shortMark: '丼',
    brandColor: '#D97706',
    brandBg: '#FEF3C7',
    category: 'japanese',
    dealType: 'discount',
    isMultiBrand: true,
    badge: '套餐省$30',
    pinLabel: '省$30',
    title: '人氣牛丼／日式定食升級味噌湯＋小菜套餐現省 $30',
    summary: '快速飽足的平價日式牛丼、唐揚雞定食與親子丼，搭配官方 APP／LINE 優惠券更划算。',
    savingAmount: 30,
    discountScore: 81,
    popularity: 89,
    code: null,
    howToUse: '於門市直接選購超值套餐組合，或結帳出示品牌官方 LINE 優惠券。',
    startOffsetDays: -5,
    endOffsetDays: 15,
    tags: ['日式牛丼', '平價定食', '快速飽足'],
    notes: ['各品牌適用時段與品項依現場菜單為準。'],
    matchKeywords: ['吉野家', 'yoshinoya', '松屋', 'すき家', 'sukiya', '大戶屋'],
    searchQuery: '吉野家 すき家 大戶屋 最新優惠'
  },
  {
    id: 'deal-6owl',
    brand: '六扇門時尚湯鍋',
    shortMark: '六',
    brandColor: '#DC2626',
    brandBg: '#FEF2F2',
    category: 'hotpot',
    dealType: 'member',
    badge: '自助吧吃到飽',
    pinLabel: '自助吧',
    title: '百元個人鍋物含白飯、爆米花、杜老爺冰淇淋與飲品無限享用',
    summary: '高 CP 值人氣連鎖小火鍋，平日點購招牌原味／牛奶／麻辣鍋加肉再享加購特惠價。',
    savingAmount: 40,
    discountScore: 84,
    popularity: 90,
    code: null,
    howToUse: '內用開鍋即享完整自助吧無限供應，部分門市提供外帶折 $10。',
    startOffsetDays: -7,
    endOffsetDays: 20,
    tags: ['百元小火鍋', '自助吧', '高CP值'],
    notes: ['外帶自取折抵金額依各加盟門市現場公告為準。'],
    matchKeywords: ['六扇門'],
    searchQuery: '六扇門時尚湯鍋 優惠 活動'
  },
  {
    id: 'deal-chiba-hotpot',
    brand: '千葉火鍋',
    shortMark: '鍋',
    brandColor: '#B91C1C',
    brandBg: '#FEE2E2',
    category: 'hotpot',
    dealType: 'discount',
    badge: '壽星5折起',
    pinLabel: '壽星優惠',
    title: '當月壽星憑證享 75 折～5 折優惠＋豪華自助百匯吃到飽',
    summary: '持享味卡或當月壽星本人用餐享專屬折扣，現場供應多款湯底、現切肉品與甜點吧。',
    savingAmount: 150,
    discountScore: 90,
    popularity: 89,
    code: null,
    howToUse: '結帳前出示身分證件或千葉享味卡即可享有壽星／會員專屬折扣。',
    startOffsetDays: -5,
    endOffsetDays: 18,
    tags: ['壽星折扣', '火鍋吃到飽', '千葉火鍋'],
    notes: ['壽星優惠需出示正本證件並另計清潔服務費。'],
    matchKeywords: ['千葉火鍋', '享千葉'],
    searchQuery: '千葉火鍋 壽星 優惠 最新活動'
  },
  {
    id: 'deal-chain-hotpot',
    brand: '人氣連鎖涮涮鍋',
    shortMark: '涮',
    brandColor: '#DC2626',
    brandBg: '#FEF2F2',
    category: 'hotpot',
    dealType: 'member',
    isMultiBrand: true,
    badge: '會員贈肉',
    pinLabel: '贈肉盤',
    title: '開鍋享當月壽星／會員入會禮贈肉盤或副餐升級優惠',
    summary: '人氣連鎖涮涮鍋與特色湯底名店，加入官方會員即可累積點數換肉盤或享壽星加菜禮。',
    savingAmount: 120,
    discountScore: 87,
    popularity: 89,
    code: null,
    howToUse: '入座點餐時出示品牌官方 LINE 會員或當月壽星證件即可兌換。',
    startOffsetDays: -5,
    endOffsetDays: 18,
    tags: ['連鎖涮涮鍋', '會員加菜', '壽星優惠'],
    notes: ['各品牌贈送品項與開鍋低消規範請依門市現場公告為準。'],
    matchKeywords: ['火鍋世家', '22:02', '錢都', '肉多多'],
    searchQuery: '錢都 肉多多 火鍋世家 22:02 最新優惠'
  },
  {
    id: 'deal-mini-hotpot',
    brand: '連鎖百元個人鍋',
    shortMark: '鍋',
    brandColor: '#EA580C',
    brandBg: '#FFEDD5',
    category: 'hotpot',
    dealType: 'discount',
    isMultiBrand: true,
    badge: '加購省$20',
    pinLabel: '省$20',
    title: '點購招牌小火鍋享肉片／滷味小菜加購超值價＋內用白飯飲品',
    summary: '日常高 CP 值個人麻辣／臭臭鍋，現場開鍋搭配加料組合或外帶優惠超省荷包。',
    savingAmount: 25,
    discountScore: 80,
    popularity: 87,
    code: null,
    howToUse: '門市內用或外帶自取直接選購加價升級方案即可享優惠。',
    startOffsetDays: -6,
    endOffsetDays: 18,
    tags: ['平價小火鍋', '個人鍋', '高CP值'],
    notes: ['各加盟門市自助吧供應內容與外帶折抵依現場公告為準。'],
    matchKeywords: ['老先覺', '三媽臭臭鍋', '三媽'],
    searchQuery: '老先覺 三媽臭臭鍋 優惠 活動'
  },
  {
    id: 'deal-jhujian',
    brand: '築間幸福鍋物',
    shortMark: '築',
    brandColor: '#991B1B',
    brandBg: '#FEE2E2',
    category: 'hotpot',
    dealType: 'member',
    badge: '免費換肉盤',
    pinLabel: '送肉盤',
    title: '會員點數 5 點免費兌換牛五花／梅花豬／鮮蝦七選一',
    summary: '加入築間會員即贈入會點數，現場內用開鍋直接加菜，自助蔬食與明治冰淇淋吃到飽。',
    savingAmount: 160,
    discountScore: 91,
    popularity: 92,
    code: null,
    howToUse: '入座點餐前出示築間官方 LINE 會員點數券核銷兌換。',
    startOffsetDays: -10,
    endOffsetDays: 18,
    tags: ['個人鍋物', '入會禮', '蔬食自助吧'],
    notes: [
      '每鍋限兌換一份好禮，不可與商業午餐併用。',
      '需另計 10% 清潔服務費。'
    ],
    matchKeywords: ['築間', 'jhujian'],
    searchQuery: '築間幸福鍋物 會員 優惠'
  },
  {
    id: 'deal-wangsteak',
    brand: '王品集團（石二鍋／聚／原燒）',
    shortMark: '品',
    brandColor: '#B91C1C',
    brandBg: '#FEF2F2',
    category: 'hotpot',
    dealType: 'coupon',
    isMultiBrand: true,
    badge: '贈菜／現折',
    pinLabel: '贈菜券',
    title: '王品瘋美食 APP 當月壽星 88 折＋週三瘋點數加倍',
    summary: '聚餐省錢神卡！綁定指定信用卡享最高 6% 點數回饋，1 點折 1 元無上限。',
    savingAmount: 180,
    discountScore: 90,
    popularity: 89,
    code: null,
    howToUse: '結帳出示「王品瘋美食 APP」會員條碼累點與折抵。',
    startOffsetDays: -5,
    endOffsetDays: 16,
    tags: ['壽星優惠', '燒肉火鍋', '點數回饋'],
    notes: [
      '壽星折扣券需於生日前登入 APP 領取。',
      '各品牌門檻與適用餐點依王品瘋美食 APP 說明為主。'
    ],
    matchKeywords: ['王品牛排', '王品集團', '聚北海道', '聚日式鍋物', '原燒', '和牛涮', '青花驕', '陶板屋', '石二鍋', '西堤'],
    searchQuery: '王品瘋美食 優惠 壽星'
  },
  {
    id: 'deal-brunch-cafe',
    brand: '早安美芝城／Q Burger／人氣早午餐',
    shortMark: '早',
    brandColor: '#0284C7',
    brandBg: '#E0F2FE',
    category: 'brunch',
    dealType: 'discount',
    isMultiBrand: true,
    badge: '套餐 $89起',
    pinLabel: '$89餐',
    title: '晨間元氣套餐：吐司／蛋餅＋大杯鮮奶茶現省 $25',
    summary: '使用線上點餐預約取餐免排隊，加購薯餅或雞塊再享銅板價。',
    savingAmount: 25,
    discountScore: 77,
    popularity: 84,
    code: 'MORNING15',
    howToUse: '早上 10:30 前透過線上點餐或現場指定晨間套餐即可。',
    startOffsetDays: -4,
    endOffsetDays: 13,
    tags: ['早午餐', '蛋餅吐司', '銅板省錢'],
    notes: [
      '各門市供應品項略有不同，依現場菜單為準。'
    ],
    matchKeywords: ['美芝城', 'q burger', 'qburger', 'q-burger', '麥味登', '拉亞', '弘爺'],
    searchQuery: 'Q Burger 麥味登 早午餐 優惠'
  },
  {
    id: 'deal-bafang',
    brand: '八方雲集',
    shortMark: '八',
    brandColor: '#7C3AED',
    brandBg: '#F3E8FF',
    category: 'fastfood',
    dealType: 'discount',
    isMultiBrand: true,
    badge: '湯品折 $10',
    pinLabel: '省$10',
    title: '招牌鍋貼／水餃滿 10 顆加購酸辣湯或豆漿現折 $10',
    summary: '日常高 CP 值連鎖午晚餐首選，點滿指定顆數搭湯品飲品輕鬆省荷包。',
    savingAmount: 10,
    discountScore: 76,
    popularity: 90,
    code: null,
    howToUse: '點餐滿 10 顆主食即可用優惠價加購指定湯品或冷飲。',
    startOffsetDays: -8,
    endOffsetDays: 19,
    tags: ['鍋貼水餃', '連鎖快餐', '日常省錢'],
    notes: [
      '限門市內用與外帶自取適用。'
    ],
    matchKeywords: ['八方雲集', '四海遊龍'],
    searchQuery: '八方雲集 最新優惠 活動'
  }
];

/**
 * 將偏移天數轉成 YYYY/MM/DD 與 MM/DD 格式及剩餘天數
 */
export function resolveDealDates(deal) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const startDate = new Date(today);
  startDate.setDate(today.getDate() + (deal.startOffsetDays ?? -2));

  const endDate = new Date(today);
  endDate.setDate(today.getDate() + (deal.endOffsetDays ?? 7));

  const fmt = (d) => `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
  const daysLeft = Math.max(0, Math.round((endDate - today) / (1000 * 60 * 60 * 24)));

  return {
    startStr: fmt(startDate),
    endStr: fmt(endDate),
    dateRange: `${fmt(startDate)} – ${fmt(endDate)}`,
    daysLeft,
    isUrgent: daysLeft <= 3
  };
}
