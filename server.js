const express = require('express');
const cors = require('cors');
const path = require('path');
const Parser = require('rss-parser');

const app = express();
const parser = new Parser({ timeout: 8000 });
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.static(path.join(__dirname)));

const RSS_SOURCES = [
  { name: 'MTV Lebanon', url: 'https://www.mtv.com.lb/RSS/News' },
  { name: 'LBCI Lebanon', url: 'https://www.lbcgroup.tv/Rss/Latest-News/ar' },
  { name: 'جريدة النهار', url: 'https://www.annahar.com/rss' },
  { name: 'قناة المنار', url: 'https://www.almanar.com.lb/rss' },
  { name: 'صوت بيروت إنترناشونال', url: 'https://www.sawtbeirut.com/feed/' },
  {
    name: 'إعلام لبنان (تلفزيون لبنان / NBN / الأخبار / الجديد / الوكالة الوطنية)',
    url: 'https://news.google.com/rss/search?q=(%22%D9%82%D8%B7%D8%B9+%D8%B7%D8%B1%D9%8A%D9%82%22+OR+%22%D8%A7%D9%84%D8%AA%D8%AD%D9%83%D9%85+%D8%A7%D9%84%D9%85%D8%B1%D9%88%D8%B1%D9%8A%22+OR+%22%D8%A7%D9%84%D8%B7%D8%B1%D9%82%D8%A7%D8%AA+%D8%A7%D9%84%D9%85%D9%82%D8%B7%D9%88%D8%B9%D8%A9%22+OR+%22%D8%B7%D8%B1%D9%82+%D9%85%D9%82%D8%B7%D9%88%D8%B9%D8%A9%22)+%D9%84%D8%A8%D9%86%D8%A7%D9%86+when:1d&hl=ar&gl=LB&ceid=LB:ar'
  },
  {
    name: 'أخبار الطرقات والثلوج (لبنان 24 / النشرة / المدن)',
    url: 'https://news.google.com/rss/search?q=(%22%D8%B7%D8%B1%D9%8A%D9%82+%D8%B6%D9%87%D8%B1+%D8%A7%D9%84%D8%A8%D9%8A%D8%AF%D8%B1%22+OR+%22%D8%B7%D8%B1%D9%8A%D9%82+%D8%A7%D9%84%D9%85%D8%B7%D8%A7%D8%B1%22+OR+%22%D8%AC%D8%B3%D8%B1+%D8%A7%D9%84%D8%B1%D9%8A%D9%86%D8%BA%22+OR+%22%D8%B7%D8%B1%D9%82+%D8%AC%D8%A8%D9%84%D9%8A%D8%A9+%D9%85%D9%82%D8%B7%D9%88%D8%B9%D8%A9%22)+%D9%84%D8%A8%D9%86%D8%A7%D9%86+when:1d&hl=ar&gl=LB&ceid=LB:ar'
  }
];

const X_BEARER_TOKEN = process.env.X_BEARER_TOKEN || '';

let cachedRoads = [];
let lastFetchTime = null;

function classifyRegion(text) {
  if (/بيروت|الحمرا|الرينغ|الأشرفية|الطيونة|بشارة الخوري|وسط بيروت|كليمنصو|زقاق البلاط|الكولا|المزرعة|سليم سلام/.test(text)) return 'بيروت';
  if (/خلدة|الضاحية|المطار|جبل لبنان|عاليه|الشوف|المتن|كسروان|جبيل|انطلياس|جل الديب|ضهر البيدر/.test(text)) return 'جبل لبنان';
  if (/البقاع|زحلة|شتورا|بعلبك|الهرمل|رياق|المصنع/.test(text)) return 'البقاع';
  if (/طرابلس|عكار|الشمال|البترون|بشري|الأرز|الضنية|حلبا|القبيات/.test(text)) return 'الشمال';
  if (/صيدا|صور|النبطية|الجنوب|مرجعيون|بنت جبيل/.test(text)) return 'الجنوب';
  return 'بيروت';
}

function classifyCause(text) {
  if (/ثلج|ثلوج|عاصفة|انزلاق/.test(text)) return 'ثلوج';
  if (/أشغال|صيانة|حادث|حفريات/.test(text)) return 'أشغال';
  return 'احتجاجات';
}

function classifyStatus(text) {
  if (/إعادة فتح|أعيد فتح|سالكة|طبيعية/.test(text)) return 'open';
  if (/جزئياً|جزئيا/.test(text)) return 'partial';
  return 'closed';
}

async function fetchLebaneseMediaAndX() {
  const results = [];
  const seenTitles = new Set();
  const roadKeywords = /(قطع طريق|قطع السير|طرق مقطوعة|الطرقات المقطوعة|طرق جبلية مقطوعة|إعادة فتح طريق|فتح طريق|التحكم المروري|حركة المرور|حركة السير|طريق\s+\S+.*(مقطوعة|سالكة)|أوتوستراد.*(مقطوع|سالك)|مستديرة.*(مقطوعة|سالكة)|تقاطع.*(مقطوع|سالك)|جسر الرينغ)/;
  const ignoreKeywords = /(قضية|متفجّرات|متفجرات|تحقيق|المجلس العدلي|مجلس الوزراء|اليونيفيل|مسرحية|تشكيلة|الانتخابات)/;

  for (const src of RSS_SOURCES) {
    try {
      const feed = await parser.parseURL(src.url);
      for (const item of (feed.items || []).slice(0, 25)) {
        const rawTitle = (item.title || '').trim();
        let sourceName = src.name;
        let cleanTitle = rawTitle;

        // Google News headlines end with " - Outlet Name"
        if (src.url.includes('news.google.com') && rawTitle.includes(' - ')) {
          const parts = rawTitle.split(' - ');
          sourceName = parts.pop().trim();
          cleanTitle = parts.join(' - ').trim();
        }

        const dedupeKey = cleanTitle.slice(0, 45);
        if (roadKeywords.test(cleanTitle) && !ignoreKeywords.test(cleanTitle) && !seenTitles.has(dedupeKey)) {
          seenTitles.add(dedupeKey);
          results.push({
            id: `rss-${Buffer.from(cleanTitle).toString('base64').slice(0, 12)}`,
            name: cleanTitle,
            area: classifyRegion(cleanTitle),
            region: classifyRegion(cleanTitle),
            status: classifyStatus(cleanTitle),
            cause: classifyCause(cleanTitle),
            closedAt: item.isoDate || new Date().toISOString(),
            source: sourceName
          });
        }
      }
    } catch (err) {
      console.warn(`RSS fetch skipped for ${src.name}:`, err.message);
    }
  }

  if (X_BEARER_TOKEN) {
    try {
      const query = encodeURIComponent('(from:tmclebanon OR from:LBCI_NEWS OR from:MTVLebanonNews OR from:ALJADEEDNEWS) (مقطوعة OR "قطع طريق" OR سالكة) -is:retweet');
      const res = await fetch(`https://api.x.com/2/tweets/search/recent?query=${query}&max_results=20&tweet.fields=created_at,author_id`, {
        headers: { Authorization: `Bearer ${X_BEARER_TOKEN}` }
      });
      if (res.ok) {
        const json = await res.json();
        for (const tweet of (json.data || [])) {
          results.push({
            id: `x-${tweet.id}`,
            name: tweet.text.split('\n')[0].slice(0, 140),
            area: classifyRegion(tweet.text),
            region: classifyRegion(tweet.text),
            status: classifyStatus(tweet.text),
            cause: classifyCause(tweet.text),
            closedAt: tweet.created_at || new Date().toISOString(),
            source: 'X.com (التحكم المروري / إعلام)'
          });
        }
      }
    } catch (err) {
      console.warn('X.com API fetch skipped:', err.message);
    }
  }

  cachedRoads = results;
  lastFetchTime = new Date().toISOString();
}

fetchLebaneseMediaAndX();
setInterval(fetchLebaneseMediaAndX, 2 * 60 * 1000);

app.get('/api/roads', (req, res) => {
  res.json({
    updatedAt: lastFetchTime,
    count: cachedRoads.length,
    roads: cachedRoads
  });
});

app.listen(PORT, () => {
  console.log(`Lebanon Roads Tracker running on http://localhost:${PORT}`);
});
