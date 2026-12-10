const express = require('express');
const cors = require('cors');
const path = require('path');
const Parser = require('rss-parser');

const app = express();
const parser = new Parser();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.static(path.join(__dirname)));

// Lebanese news RSS feeds & X/Twitter API integration
const RSS_SOURCES = [
  { name: 'MTV Lebanon', url: 'https://www.mtv.com.lb/RSS/News' },
  { name: 'LBCI Lebanon', url: 'https://www.lbcgroup.tv/Rss/Latest-News/ar' },
  { name: 'جريدة النهار', url: 'https://www.annahar.com/rss' }
];

// Optional X.com (Twitter) v2 Bearer Token for @tmclebanon, @LBCI_NEWS, @MTVLebanonNews, @ALJADEEDNEWS
const X_BEARER_TOKEN = process.env.X_BEARER_TOKEN || '';

let cachedRoads = [];
let lastFetchTime = null;

function classifyRegion(text) {
  if (/بيروت|الحمرا|الرينغ|الأشرفية|الطيونة|بشارة الخوري|وسط بيروت|كليمنصو|زقاق البلاط|الكولا|المزرعة/.test(text)) return 'بيروت';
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
  const roadKeywords = /(قطع طريق|طرق مقطوعة|الطرقات المقطوعة|طريق .* مقطوعة|التحكم المروري|أوتوستراد|مستديرة|تقاطع|جسر الرينغ|ضهر البيدر)/;

  // 1. Poll RSS feeds from Lebanese outlets
  for (const src of RSS_SOURCES) {
    try {
      const feed = await parser.parseURL(src.url);
      for (const item of (feed.items || []).slice(0, 25)) {
        const text = `${item.title || ''} ${item.contentSnippet || ''}`;
        if (roadKeywords.test(text)) {
          results.push({
            id: `rss-${src.name}-${Buffer.from(item.title || '').toString('base64').slice(0, 10)}`,
            name: (item.title || '').trim(),
            area: classifyRegion(text),
            region: classifyRegion(text),
            status: classifyStatus(text),
            cause: classifyCause(text),
            closedAt: item.isoDate || new Date().toISOString(),
            source: src.name
          });
        }
      }
    } catch (err) {
      console.warn(`RSS fetch skipped for ${src.name}:`, err.message);
    }
  }

  // 2. Poll X.com recent search API if X_BEARER_TOKEN is configured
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

  if (results.length > 0) {
    cachedRoads = results;
  }
  lastFetchTime = new Date().toISOString();
}

// Poll every 2 minutes (120,000 ms)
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
