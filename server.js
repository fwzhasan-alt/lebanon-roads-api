const express = require('express');
const cors = require('cors');
const path = require('path');
const Parser = require('rss-parser');

const app = express();
const parser = new Parser({ timeout: 8000 });
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname)));

const RSS_SOURCES = [
  { name: 'MTV Lebanon', url: 'https://www.mtv.com.lb/RSS/News' },
  { name: 'LBCI Lebanon', url: 'https://www.lbcgroup.tv/Rss/Latest-News/ar' },
  { name: 'جريدة النهار', url: 'https://www.annahar.com/rss' },
  { name: 'قناة المنار', url: 'https://www.almanar.com.lb/rss' },
  { name: 'صوت بيروت إنترناشونال', url: 'https://www.sawtbeirut.com/feed/' },
  {
    name: 'إعلام لبنان',
    url: 'https://news.google.com/rss/search?q=(%22%D9%82%D8%B7%D8%B9+%D8%B7%D8%B1%D9%8A%D9%82%22+OR+%22%D8%A5%D8%B9%D8%A7%D8%AF%D8%A9+%D9%81%D8%AA%D8%AD%22+OR+%22%D9%81%D8%AA%D8%AD+%D8%B7%D8%B1%D9%8A%D9%82%22+OR+%22%D8%A7%D9%84%D8%AA%D8%AD%D9%83%D9%85+%D8%A7%D9%84%D9%85%D8%B1%D9%88%D8%B1%D9%8A%22+OR+%22%D8%A7%D9%84%D8%B7%D8%B1%D9%82%D8%A7%D8%AA+%D8%A7%D9%84%D9%85%D9%82%D8%B7%D9%88%D8%B9%D8%A9%22)+%D9%84%D8%A8%D9%86%D8%A7%D9%86+when:1d&hl=ar&gl=LB&ceid=LB:ar'
  },
  {
    name: 'أخبار الطرقات والثلوج',
    url: 'https://news.google.com/rss/search?q=(%22%D8%B7%D8%B1%D9%8A%D9%82+%D8%B6%D9%87%D8%B1+%D8%A7%D9%84%D8%A8%D9%8A%D8%AF%D8%B1%22+OR+%22%D8%B7%D8%B1%D9%8A%D9%82+%D8%A7%D9%84%D9%85%D8%B7%D8%A7%D8%B1%22+OR+%22%D8%AC%D8%B3%D8%B1+%D8%A7%D9%84%D8%B1%D9%8A%D9%86%D8%BA%22)+%D9%84%D8%A8%D9%86%D8%A7%D9%86+when:1d&hl=ar&gl=LB&ceid=LB:ar'
  }
];

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const MAX_AGE_MS = 4 * 60 * 60 * 1000;

let cachedRoads = [];
let pendingReports = [];
let approvedReports = [];
let lastFetchTime = null;

function classifyRegion(text) {
  if (/بيروت|الحمرا|الرينغ|الأشرفية|الطيونة|بشارة الخوري|وسط بيروت|كليمنصو|زقاق البلاط|الكولا|المزرعة|سليم سلام/.test(text)) return 'بيروت';
  if (/خلدة|الضاحية|المطار|جبل لبنان|عاليه|الشوف|المتن|كسروان|جبيل|انطلياس|جل الديب|ضهر البيدر/.test(text)) return 'جبل لبنان';
  if (/البقاع|زحلة|شتورا|بعلبك|الهرمل|رياق|طليا|المصنع/.test(text)) return 'البقاع';
  if (/طرابلس|عكار|الشمال|البترون|بشري|الأرز|الضنية|حلبا|القبيات/.test(text)) return 'الشمال';
  if (/صيدا|صور|النبطية|الجنوب|مرجعيون|بنت جبيل/.test(text)) return 'الجنوب';
  return 'بيروت';
}

function classifyCause(text) {
  if (/ثلج|ثلوج|عاصفة|انزلاق/.test(text)) return 'ثلوج';
  if (/أشغال|صيانة|حفريات/.test(text)) return 'أشغال';
  return 'احتجاجات';
}

function classifyStatus(text) {
  if (/إعادة فتح|اعادة فتح|أعيد فتح|سالكة|طبيعية/.test(text)) return 'open';
  if (/جزئياً|جزئيا/.test(text)) return 'partial';
  return 'closed';
}

function extractRoadName(rawTitle) {
  const ignore = /(قتلى|جرحى|حوادث سير|تحذير|هيكل|سياسيين|فيديوهات|أخبار سياسية|إليكم الطرقات|اليكم الطرقات|بدء التجمعات|قضية|متفجّرات|متفجرات|تحقيق|المجلس العدلي|مجلس الوزراء|اليونيفيل|مسرحية|تشكيلة|الانتخابات|في كل لبنان|في بيروت|الطرقات ليلاً|باندلاع حرب|اندلاع حرب|والبدائل|البدائل|رحلات|ألغيت|الغيت|موقتا|مؤقتا|طيران|\.\.\.|…)/;
  if (ignore.test(rawTitle)) return null;

  const action = /(قطع طريق|إقفال|اقفال|إعادة فتح|اعادة فتح|فتح طريق|يقطعون)/;
  if (!action.test(rawTitle)) return null;

  let cleaned = rawTitle
    .replace(/\|.*$/, '')
    .replace(/^.*?(قطع طريق|إقفال|اقفال|إعادة فتح|اعادة فتح|فتح طريق|يقطعون)\s+/, '')
    .replace(/^(بالفيديو|بالصورة|بالصور|فيديو|صورة|عاجل)\s*[:\-–]?\s*/g, '')
    .replace(/\s+(بالإطارات|بالاطارات|بالفيديو|بالصورة|بالصور|ضمن|دفاعا|دفاعاً|احتجاجا|احتجاجاً|رفضا|رفضاً|تنديدا|تضامنا|للمطالبة|وتجمع|وتجمّع|بسبب|في بيروت|قرب\s+|أمام\s+|مقابل\s+|خلال\s+|وسط\s+|أو\s+).*$/, '')
    .replace(/["«»:]/g, '')
    .trim();

  if (!cleaned || cleaned.length < 4 || cleaned.length > 50) return null;
  if (/^(بالفيديو|بالصورة|بالصور|فيديو|صورة|صور|عاجل|الطرقات|طرقات|الطرق|طرق|السير|الحركة|لبنان|المناطق)/.test(cleaned)) return null;

  if (!/^(طريق|أوتوستراد|اوتوستراد|جسر|مستديرة|تقاطع|شارع|نفق|كورنيش)/.test(cleaned)) {
    cleaned = 'طريق ' + cleaned;
  }
  return cleaned;
}

function canonicalizeRoad(roadName) {
  if (/المطار/.test(roadName) && /القديم/.test(roadName)) {
    return { key: 'airport-old', name: 'طريق المطار القديم' };
  }
  if (/المطار|زياد الرحباني|الرحباني/.test(roadName)) {
    return { key: 'airport-main', name: 'طريق المطار الرئيسي (زياد الرحباني)' };
  }
  if (/الرينغ/.test(roadName)) {
    return { key: 'ring-bridge', name: 'جسر الرينغ' };
  }
  const cleanName = roadName.replace(/\s+في العاصمة.*$/, '').trim();
  const key = cleanName
    .replace(/^(طريق|أوتوستراد|اوتوستراد|جسر|مستديرة|تقاطع|شارع|نفق|كورنيش)\s+/, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
  return { key, name: cleanName };
}

function normalizeKey(roadName) {
  return canonicalizeRoad(roadName).key;
}

async function fetchLebaneseMediaAndX() {
  const roadMap = new Map();

  for (const src of RSS_SOURCES) {
    try {
      const feed = await parser.parseURL(src.url);
      for (const item of (feed.items || []).slice(0, 25)) {
        let rawTitle = (item.title || '').trim();
        let sourceName = src.name;

        if (src.url.includes('news.google.com') && rawTitle.includes(' - ')) {
          const parts = rawTitle.split(' - ');
          sourceName = parts.pop().trim();
          rawTitle = parts.join(' - ').trim();
        }

        const extracted = extractRoadName(rawTitle);
        if (!extracted) continue;

        const { key, name: roadName } = canonicalizeRoad(extracted);
        const itemDate = item.isoDate || new Date().toISOString();

        if (roadMap.has(key)) {
          const existing = roadMap.get(key);
          if (!existing.sources.includes(sourceName)) {
            existing.sources.push(sourceName);
            existing.source = existing.sources.join(' • ');
          }
          if (new Date(itemDate) > new Date(existing.closedAt)) {
            existing.closedAt = itemDate;
            existing.status = classifyStatus(rawTitle);
          }
        } else {
          roadMap.set(key, {
            id: `road-${Buffer.from(key).toString('base64').slice(0, 12)}`,
            name: roadName,
            area: classifyRegion(roadName),
            region: classifyRegion(roadName),
            status: classifyStatus(rawTitle),
            cause: classifyCause(rawTitle),
            closedAt: itemDate,
            sources: [sourceName],
            source: sourceName
          });
        }
      }
    } catch (err) {
      console.warn(`RSS fetch skipped for ${src.name}:`, err.message);
    }
  }

  const cutoff = Date.now() - MAX_AGE_MS;
  cachedRoads = Array.from(roadMap.values())
    .filter(r => new Date(r.closedAt).getTime() >= cutoff)
    .map(({ sources, ...rest }) => rest);

  approvedReports = approvedReports.filter(r => new Date(r.closedAt).getTime() >= cutoff);
  lastFetchTime = new Date().toISOString();
}

fetchLebaneseMediaAndX();
setInterval(fetchLebaneseMediaAndX, 2 * 60 * 1000);

app.get('/api/roads', (req, res) => {
  const merged = new Map();
  for (const r of [...cachedRoads, ...approvedReports]) {
    const key = normalizeKey(r.name);
    const existing = merged.get(key);
    if (!existing || new Date(r.closedAt) > new Date(existing.closedAt)) {
      merged.set(key, r);
    }
  }
  const roads = Array.from(merged.values());
  res.json({ updatedAt: lastFetchTime, count: roads.length, roads });
});

app.post('/api/report', (req, res) => {
  const { name, region, status, cause, photo } = req.body || {};
  if (!name || !photo || typeof photo !== 'string' || !photo.startsWith('data:image/')) {
    return res.status(400).json({ error: 'Road name and photo proof are required.' });
  }
  const report = {
    id: 'rep-' + Date.now(),
    name: String(name).trim().slice(0, 80),
    area: String(region || 'بيروت'),
    region: String(region || 'بيروت'),
    status: ['closed', 'partial', 'open'].includes(status) ? status : 'closed',
    cause: String(cause || 'احتجاجات'),
    closedAt: new Date().toISOString(),
    source: 'تبليغ مواطن (موثّق بصورة)',
    photo
  };
  pendingReports.unshift(report);
  if (pendingReports.length > 50) pendingReports.pop();
  res.json({ ok: true, message: 'Submitted for admin approval' });
});

function checkAdmin(req, res, next) {
  if (!ADMIN_PASSWORD) return res.status(503).json({ error: 'ADMIN_PASSWORD not set on Render' });
  if (req.headers['x-admin-password'] !== ADMIN_PASSWORD) return res.status(401).json({ error: 'Unauthorized' });
  next();
}

app.get('/api/admin/pending', checkAdmin, (req, res) => res.json({ pending: pendingReports }));

app.post('/api/admin/approve/:id', checkAdmin, (req, res) => {
  const idx = pendingReports.findIndex(r => r.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  const [item] = pendingReports.splice(idx, 1);
  const { photo, ...publicRoad } = item;
  approvedReports.unshift(publicRoad);
  res.json({ ok: true });
});

app.post('/api/admin/reject/:id', checkAdmin, (req, res) => {
  pendingReports = pendingReports.filter(r => r.id !== req.params.id);
  res.json({ ok: true });
});

const ADMIN_HTML = [
  '<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8">',
  '<meta name="viewport" content="width=device-width,initial-scale=1">',
  '<title>إدارة تبليغات الطرقات</title>',
  '<script src="https://cdn.tailwindcss.com/3.4.17"></script></head>',
  '<body class="bg-slate-50 p-4 font-sans"><div class="mx-auto max-w-2xl">',
  '<h1 class="text-xl font-bold text-slate-900 mb-3">مراجعة تبليغات المواطنين</h1>',
  '<div id="loginBox" class="bg-white p-4 rounded-xl border mb-4 flex gap-2">',
  '<input id="pw" type="password" placeholder="أدخل كلمة سر الإدارة (ADMIN_PASSWORD)" class="flex-1 border rounded-lg px-3 py-2 text-sm">',
  '<button onclick="loadPending()" class="bg-slate-900 text-white px-4 py-2 rounded-lg text-sm font-bold">دخول</button></div>',
  '<div id="list" class="space-y-3"></div></div><script>',
  'let pass="";',
  'async function loadPending(){',
  '  pass=document.getElementById("pw").value;',
  '  const r=await fetch("/api/admin/pending",{headers:{"x-admin-password":pass}});',
  '  if(!r.ok){alert("كلمة السر غير صحيحة");return;}',
  '  document.getElementById("loginBox").style.display="none";',
  '  const d=await r.json();',
  '  const list=document.getElementById("list");',
  '  if(!d.pending.length){list.innerHTML="<p class=\\"bg-white p-6 rounded-xl border text-center text-sm text-slate-500\\">لا توجد تبليغات بانتظار الموافقة</p>";return;}',
  '  list.innerHTML=d.pending.map(function(p){',
  '    return "<div class=\\"bg-white p-4 rounded-xl border space-y-2\\">"+',
  '      "<div class=\\"flex justify-between items-center\\"><strong class=\\"text-base\\">"+p.name+"</strong>"+',
  '      "<span class=\\"text-xs bg-slate-100 px-2 py-1 rounded\\">"+p.region+" • "+p.status+"</span></div>"+',
  '      "<img src=\\""+p.photo+"\\" class=\\"max-h-72 rounded-lg border\\">"+',
  '      "<div class=\\"flex gap-2 pt-2\\">"+',
  '      "<button onclick=\\"act(\'"+p.id+"\',\'approve\')\\" class=\\"bg-emerald-600 text-white px-4 py-1.5 rounded-lg text-xs font-bold\\">موافقة ونشر</button>"+',
  '      "<button onclick=\\"act(\'"+p.id+"\',\'reject\')\\" class=\\"bg-red-600 text-white px-4 py-1.5 rounded-lg text-xs font-bold\\">رفض</button>"+',
  '      "</div></div>";',
  '  }).join("");',
  '}',
  'async function act(id,type){',
  '  await fetch("/api/admin/"+type+"/"+id,{method:"POST",headers:{"x-admin-password":pass}});',
  '  loadPending();',
  '}',
  '</script></body></html>'
].join('\n');

app.get('/admin', (req, res) => {
  res.send(ADMIN_HTML);
});

app.listen(PORT, () => console.log('Lebanon Roads Tracker running on port ' + PORT));
