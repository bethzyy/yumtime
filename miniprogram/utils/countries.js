/**
 * countries.js —— 国家·城市静态表（v0.6 分享平台 · 两级手选，不读 GPS）
 * 口径：product-design-v0.6.html §02+（国家+城市两级手选 · 海内外一致 · 不收定位）
 * 覆盖：设计稿点亮墙 30 国全量 + 常用国补齐 ≈ 64 国；城市为常用代表（手选用，非全量）。
 * 格式：{code, zh, en, cities:[[zh,en],...]}；code 用 ISO 3166-1 alpha-2。
 */
'use strict';

var COUNTRIES = [
  { code: 'CN', zh: '中国', en: 'China', continent: 'asia', cities: [
    ['北京', 'Beijing'], ['上海', 'Shanghai'], ['广州', 'Guangzhou'], ['深圳', 'Shenzhen'],
    ['成都', 'Chengdu'], ['杭州', 'Hangzhou'], ['西安', 'Xi\'an'], ['武汉', 'Wuhan'],
    ['南京', 'Nanjing'], ['重庆', 'Chongqing'], ['长沙', 'Changsha'], ['厦门', 'Xiamen'],
    ['青岛', 'Qingdao'], ['苏州', 'Suzhou'], ['天津', 'Tianjin'], ['昆明', 'Kunming'],
    ['哈尔滨', 'Harbin'], ['大连', 'Dalian'], ['郑州', 'Zhengzhou'], ['济南', 'Jinan'],
    ['合肥', 'Hefei'], ['福州', 'Fuzhou'], ['香港', 'Hong Kong'], ['澳门', 'Macau'], ['台北', 'Taipei'],
  ]},
  { code: 'US', zh: '美国', en: 'United States', continent: 'americas', cities: [
    ['纽约', 'New York'], ['洛杉矶', 'Los Angeles'], ['旧金山', 'San Francisco'], ['芝加哥', 'Chicago'],
    ['西雅图', 'Seattle'], ['波士顿', 'Boston'], ['休斯顿', 'Houston'], ['奥斯汀', 'Austin'],
  ]},
  { code: 'JP', zh: '日本', en: 'Japan', continent: 'asia', cities: [
    ['东京', 'Tokyo'], ['大阪', 'Osaka'], ['京都', 'Kyoto'], ['名古屋', 'Nagoya'],
    ['札幌', 'Sapporo'], ['福冈', 'Fukuoka'], ['横滨', 'Yokohama'],
  ]},
  { code: 'KR', zh: '韩国', en: 'South Korea', continent: 'asia', cities: [
    ['首尔', 'Seoul'], ['釜山', 'Busan'], ['仁川', 'Incheon'], ['大邱', 'Daegu'], ['济州', 'Jeju'],
  ]},
  { code: 'GB', zh: '英国', en: 'United Kingdom', continent: 'europe', cities: [
    ['伦敦', 'London'], ['曼彻斯特', 'Manchester'], ['爱丁堡', 'Edinburgh'], ['伯明翰', 'Birmingham'],
    ['利兹', 'Leeds'], ['格拉斯哥', 'Glasgow'],
  ]},
  { code: 'FR', zh: '法国', en: 'France', continent: 'europe', cities: [
    ['巴黎', 'Paris'], ['里昂', 'Lyon'], ['马赛', 'Marseille'], ['图卢兹', 'Toulouse'], ['波尔多', 'Bordeaux'],
  ]},
  { code: 'DE', zh: '德国', en: 'Germany', continent: 'europe', cities: [
    ['柏林', 'Berlin'], ['慕尼黑', 'Munich'], ['汉堡', 'Hamburg'], ['法兰克福', 'Frankfurt'],
    ['科隆', 'Cologne'], ['斯图加特', 'Stuttgart'],
  ]},
  { code: 'IT', zh: '意大利', en: 'Italy', continent: 'europe', cities: [
    ['罗马', 'Rome'], ['米兰', 'Milan'], ['那不勒斯', 'Naples'], ['佛罗伦萨', 'Florence'], ['都灵', 'Turin'],
  ]},
  { code: 'TH', zh: '泰国', en: 'Thailand', continent: 'asia', cities: [
    ['曼谷', 'Bangkok'], ['清迈', 'Chiang Mai'], ['普吉', 'Phuket'], ['芭提雅', 'Pattaya'],
  ]},
  { code: 'AU', zh: '澳大利亚', en: 'Australia', continent: 'oceania', cities: [
    ['悉尼', 'Sydney'], ['墨尔本', 'Melbourne'], ['布里斯班', 'Brisbane'], ['珀斯', 'Perth'],
    ['阿德莱德', 'Adelaide'], ['堪培拉', 'Canberra'],
  ]},
  { code: 'CA', zh: '加拿大', en: 'Canada', continent: 'americas', cities: [
    ['多伦多', 'Toronto'], ['温哥华', 'Vancouver'], ['蒙特利尔', 'Montreal'], ['卡尔加里', 'Calgary'],
    ['渥太华', 'Ottawa'],
  ]},
  { code: 'NZ', zh: '新西兰', en: 'New Zealand', continent: 'oceania', cities: [
    ['奥克兰', 'Auckland'], ['惠灵顿', 'Wellington'], ['基督城', 'Christchurch'], ['汉密尔顿', 'Hamilton'],
  ]},
  { code: 'ES', zh: '西班牙', en: 'Spain', continent: 'europe', cities: [
    ['马德里', 'Madrid'], ['巴塞罗那', 'Barcelona'], ['瓦伦西亚', 'Valencia'], ['塞维利亚', 'Seville'],
  ]},
  { code: 'PT', zh: '葡萄牙', en: 'Portugal', continent: 'europe', cities: [
    ['里斯本', 'Lisbon'], ['波尔图', 'Porto'], ['布拉加', 'Braga'],
  ]},
  { code: 'RU', zh: '俄罗斯', en: 'Russia', continent: 'europe', cities: [
    ['莫斯科', 'Moscow'], ['圣彼得堡', 'Saint Petersburg'], ['新西伯利亚', 'Novosibirsk'], ['喀山', 'Kazan'],
  ]},
  { code: 'VN', zh: '越南', en: 'Vietnam', continent: 'asia', cities: [
    ['河内', 'Hanoi'], ['胡志明市', 'Ho Chi Minh City'], ['岘港', 'Da Nang'],
  ]},
  { code: 'IN', zh: '印度', en: 'India', continent: 'asia', cities: [
    ['新德里', 'New Delhi'], ['孟买', 'Mumbai'], ['班加罗尔', 'Bengaluru'], ['金奈', 'Chennai'],
    ['加尔各答', 'Kolkata'],
  ]},
  { code: 'PH', zh: '菲律宾', en: 'Philippines', continent: 'asia', cities: [
    ['马尼拉', 'Manila'], ['宿务', 'Cebu'], ['达沃', 'Davao'],
  ]},
  { code: 'MY', zh: '马来西亚', en: 'Malaysia', continent: 'asia', cities: [
    ['吉隆坡', 'Kuala Lumpur'], ['槟城', 'Penang'], ['新山', 'Johor Bahru'], ['亚庇', 'Kota Kinabalu'],
  ]},
  { code: 'NL', zh: '荷兰', en: 'Netherlands', continent: 'europe', cities: [
    ['阿姆斯特丹', 'Amsterdam'], ['鹿特丹', 'Rotterdam'], ['海牙', 'The Hague'], ['乌得勒支', 'Utrecht'],
  ]},
  { code: 'BR', zh: '巴西', en: 'Brazil', continent: 'americas', cities: [
    ['圣保罗', 'São Paulo'], ['里约热内卢', 'Rio de Janeiro'], ['巴西利亚', 'Brasília'], ['萨尔瓦多', 'Salvador'],
  ]},
  { code: 'MX', zh: '墨西哥', en: 'Mexico', continent: 'americas', cities: [
    ['墨西哥城', 'Mexico City'], ['瓜达拉哈拉', 'Guadalajara'], ['蒙特雷', 'Monterrey'], ['坎昆', 'Cancún'],
  ]},
  { code: 'AR', zh: '阿根廷', en: 'Argentina', continent: 'americas', cities: [
    ['布宜诺斯艾利斯', 'Buenos Aires'], ['罗萨里奥', 'Rosario'], ['门多萨', 'Mendoza'], ['科尔多瓦', 'Córdoba'],
  ]},
  { code: 'EG', zh: '埃及', en: 'Egypt', continent: 'africa', cities: [
    ['开罗', 'Cairo'], ['亚历山大', 'Alexandria'], ['卢克索', 'Luxor'],
  ]},
  { code: 'ID', zh: '印度尼西亚', en: 'Indonesia', continent: 'asia', cities: [
    ['雅加达', 'Jakarta'], ['泗水', 'Surabaya'], ['巴厘岛', 'Bali'], ['万隆', 'Bandung'],
  ]},
  { code: 'BE', zh: '比利时', en: 'Belgium', continent: 'europe', cities: [
    ['布鲁塞尔', 'Brussels'], ['安特卫普', 'Antwerp'], ['根特', 'Ghent'],
  ]},
  { code: 'CH', zh: '瑞士', en: 'Switzerland', continent: 'europe', cities: [
    ['苏黎世', 'Zurich'], ['日内瓦', 'Geneva'], ['巴塞尔', 'Basel'], ['伯尔尼', 'Bern'],
  ]},
  { code: 'PL', zh: '波兰', en: 'Poland', continent: 'europe', cities: [
    ['华沙', 'Warsaw'], ['克拉科夫', 'Kraków'], ['格但斯克', 'Gdańsk'],
  ]},
  { code: 'CZ', zh: '捷克', en: 'Czechia', continent: 'europe', cities: [
    ['布拉格', 'Prague'], ['布尔诺', 'Brno'], ['俄斯特拉发', 'Ostrava'],
  ]},
  { code: 'TR', zh: '土耳其', en: 'Türkiye', continent: 'asia', cities: [
    ['伊斯坦布尔', 'Istanbul'], ['安卡拉', 'Ankara'], ['伊兹密尔', 'Izmir'], ['安塔利亚', 'Antalya'],
  ]},
  { code: 'SG', zh: '新加坡', en: 'Singapore', continent: 'asia', cities: [
    ['新加坡', 'Singapore'],
  ]},
  { code: 'IE', zh: '爱尔兰', en: 'Ireland', continent: 'europe', cities: [
    ['都柏林', 'Dublin'], ['科克', 'Cork'], ['戈尔韦', 'Galway'],
  ]},
  { code: 'SE', zh: '瑞典', en: 'Sweden', continent: 'europe', cities: [
    ['斯德哥尔摩', 'Stockholm'], ['哥德堡', 'Gothenburg'], ['马尔默', 'Malmö'],
  ]},
  { code: 'NO', zh: '挪威', en: 'Norway', continent: 'europe', cities: [
    ['奥斯陆', 'Oslo'], ['卑尔根', 'Bergen'], ['特隆赫姆', 'Trondheim'],
  ]},
  { code: 'DK', zh: '丹麦', en: 'Denmark', continent: 'europe', cities: [
    ['哥本哈根', 'Copenhagen'], ['奥胡斯', 'Aarhus'], ['欧登塞', 'Odense'],
  ]},
  { code: 'FI', zh: '芬兰', en: 'Finland', continent: 'europe', cities: [
    ['赫尔辛基', 'Helsinki'], ['坦佩雷', 'Tampere'], ['图尔库', 'Turku'],
  ]},
  { code: 'AT', zh: '奥地利', en: 'Austria', continent: 'europe', cities: [
    ['维也纳', 'Vienna'], ['萨尔茨堡', 'Salzburg'], ['格拉茨', 'Graz'],
  ]},
  { code: 'GR', zh: '希腊', en: 'Greece', continent: 'europe', cities: [
    ['雅典', 'Athens'], ['塞萨洛尼基', 'Thessaloniki'], ['帕特雷', 'Patras'],
  ]},
  { code: 'UA', zh: '乌克兰', en: 'Ukraine', continent: 'europe', cities: [
    ['基辅', 'Kyiv'], ['利沃夫', 'Lviv'], ['敖德萨', 'Odesa'],
  ]},
  { code: 'RO', zh: '罗马尼亚', en: 'Romania', continent: 'europe', cities: [
    ['布加勒斯特', 'Bucharest'], ['克卢日', 'Cluj-Napoca'], ['蒂米什瓦拉', 'Timișoara'],
  ]},
  { code: 'HU', zh: '匈牙利', en: 'Hungary', continent: 'europe', cities: [
    ['布达佩斯', 'Budapest'], ['德布勒森', 'Debrecen'], ['塞格德', 'Szeged'],
  ]},
  { code: 'SA', zh: '沙特阿拉伯', en: 'Saudi Arabia', continent: 'asia', cities: [
    ['利雅得', 'Riyadh'], ['吉达', 'Jeddah'], ['麦加', 'Mecca'],
  ]},
  { code: 'AE', zh: '阿联酋', en: 'United Arab Emirates', continent: 'asia', cities: [
    ['迪拜', 'Dubai'], ['阿布扎比', 'Abu Dhabi'], ['沙迦', 'Sharjah'],
  ]},
  { code: 'IL', zh: '以色列', en: 'Israel', continent: 'asia', cities: [
    ['特拉维夫', 'Tel Aviv'], ['耶路撒冷', 'Jerusalem'], ['海法', 'Haifa'],
  ]},
  { code: 'PK', zh: '巴基斯坦', en: 'Pakistan', continent: 'asia', cities: [
    ['伊斯兰堡', 'Islamabad'], ['卡拉奇', 'Karachi'], ['拉合尔', 'Lahore'],
  ]},
  { code: 'BD', zh: '孟加拉国', en: 'Bangladesh', continent: 'asia', cities: [
    ['达卡', 'Dhaka'], ['吉大港', 'Chittagong'],
  ]},
  { code: 'LK', zh: '斯里兰卡', en: 'Sri Lanka', continent: 'asia', cities: [
    ['科伦坡', 'Colombo'], ['康提', 'Kandy'],
  ]},
  { code: 'NP', zh: '尼泊尔', en: 'Nepal', continent: 'asia', cities: [
    ['加德满都', 'Kathmandu'], ['博克拉', 'Pokhara'],
  ]},
  { code: 'KH', zh: '柬埔寨', en: 'Cambodia', continent: 'asia', cities: [
    ['金边', 'Phnom Penh'], ['暹粒', 'Siem Reap'],
  ]},
  { code: 'LA', zh: '老挝', en: 'Laos', continent: 'asia', cities: [
    ['万象', 'Vientiane'], ['琅勃拉邦', 'Luang Prabang'],
  ]},
  { code: 'MM', zh: '缅甸', en: 'Myanmar', continent: 'asia', cities: [
    ['仰光', 'Yangon'], ['曼德勒', 'Mandalay'],
  ]},
  { code: 'MN', zh: '蒙古', en: 'Mongolia', continent: 'asia', cities: [
    ['乌兰巴托', 'Ulaanbaatar'],
  ]},
  { code: 'KZ', zh: '哈萨克斯坦', en: 'Kazakhstan', continent: 'asia', cities: [
    ['阿斯塔纳', 'Astana'], ['阿拉木图', 'Almaty'],
  ]},
  { code: 'NG', zh: '尼日利亚', en: 'Nigeria', continent: 'africa', cities: [
    ['拉各斯', 'Lagos'], ['阿布贾', 'Abuja'], ['卡诺', 'Kano'],
  ]},
  { code: 'ZA', zh: '南非', en: 'South Africa', continent: 'africa', cities: [
    ['约翰内斯堡', 'Johannesburg'], ['开普敦', 'Cape Town'], ['德班', 'Durban'],
  ]},
  { code: 'KE', zh: '肯尼亚', en: 'Kenya', continent: 'africa', cities: [
    ['内罗毕', 'Nairobi'], ['蒙巴萨', 'Mombasa'],
  ]},
  { code: 'ET', zh: '埃塞俄比亚', en: 'Ethiopia', continent: 'africa', cities: [
    ['亚的斯亚贝巴', 'Addis Ababa'],
  ]},
  { code: 'MA', zh: '摩洛哥', en: 'Morocco', continent: 'africa', cities: [
    ['卡萨布兰卡', 'Casablanca'], ['拉巴特', 'Rabat'], ['马拉喀什', 'Marrakesh'],
  ]},
  { code: 'TZ', zh: '坦桑尼亚', en: 'Tanzania', continent: 'africa', cities: [
    ['达累斯萨拉姆', 'Dar es Salaam'], ['多多马', 'Dodoma'],
  ]},
  { code: 'CL', zh: '智利', en: 'Chile', continent: 'americas', cities: [
    ['圣地亚哥', 'Santiago'], ['瓦尔帕莱索', 'Valparaíso'],
  ]},
  { code: 'PE', zh: '秘鲁', en: 'Peru', continent: 'americas', cities: [
    ['利马', 'Lima'], ['库斯科', 'Cusco'],
  ]},
  { code: 'CO', zh: '哥伦比亚', en: 'Colombia', continent: 'americas', cities: [
    ['波哥大', 'Bogotá'], ['麦德林', 'Medellín'], ['卡利', 'Cali'],
  ]},
  { code: 'UY', zh: '乌拉圭', en: 'Uruguay', continent: 'americas', cities: [
    ['蒙得维的亚', 'Montevideo'],
  ]},
];

var BY_CODE = {};
var BY_ZH = {};
for (var i = 0; i < COUNTRIES.length; i++) {
  BY_CODE[COUNTRIES[i].code] = COUNTRIES[i];
  BY_ZH[COUNTRIES[i].zh] = COUNTRIES[i];
}

function findCountry(code) {
  return BY_CODE[code] || null;
}

/** 城市本地名（users.city 存本地名；en 用户查表回英文展示名） */
function cityName(countryCode, cityLocal) {
  var c = BY_CODE[countryCode];
  if (!c) return cityLocal;
  for (var j = 0; j < c.cities.length; j++) {
    if (c.cities[j][0] === cityLocal) return c.cities[j][1];
  }
  return cityLocal;
}

/** 国家展示名 */
function countryName(code, lang) {
  var c = BY_CODE[code];
  if (!c) return code;
  return lang === 'en' ? c.en : c.zh;
}

module.exports = {
  COUNTRIES: COUNTRIES,
  findCountry: findCountry,
  BY_CODE: BY_CODE,
  BY_ZH: BY_ZH,
  cityName: cityName,
  countryName: countryName,
};
