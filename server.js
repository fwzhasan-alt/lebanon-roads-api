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
    .replace(/^.*?(قطع طريق|إقفال|اقفال|
