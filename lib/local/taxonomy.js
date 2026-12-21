// 分類用的英文描述（模型看英文最準）與對應的中文名稱、類別、保暖度、正式度。
export const CATEGORIES = ['上衣', '下身', '洋裝連身', '外套', '鞋子', '包包', '配件', '內衣'];

// warmth：1 很薄 ~ 5 很保暖；formality：1 居家運動 ~ 5 正式
// extra：
//   style    這類品項本身就帶的風格（例如羅莉塔裙一定是羅莉塔風）
//   visible  內衣類可以外露、能出現在穿搭裡（運動內衣、bralette…）
//   ask      不和其他品項一起比，另外單獨問（一起比時蛋糕裙常輸給羅莉塔裙）
//   base     打底的貼身衣物（發熱衣），冷天會建議加在最裡層
const S = (text, zh, category, warmth, formality, seasons, extra = {}) => ({ text, zh, category, warmth, formality, seasons, ...extra });
const ALL = ['春', '夏', '秋', '冬'];
const WARM = ['春', '夏'];
const MILD = ['春', '秋'];
const COOL = ['秋', '冬'];
const NOTWINTER = ['春', '夏', '秋'];
const NOTSUMMER = ['春', '秋', '冬'];

export const SUBCATEGORIES = [
  // ── 上衣
  S('a t-shirt', 'T恤', '上衣', 1, 1, NOTWINTER),
  S('a folded t-shirt', 'T恤', '上衣', 1, 1, NOTWINTER),
  S('a graphic print t-shirt with logo', '印花T恤', '上衣', 1, 1, NOTWINTER, { style: '街頭' }),
  S('a long sleeve t-shirt', '長袖T恤', '上衣', 2, 1, MILD),
  S('a turtleneck long sleeve top', '高領上衣', '上衣', 2, 2, NOTSUMMER),
  S('a mock neck long sleeve top', '高領上衣', '上衣', 2, 2, NOTSUMMER),
  S('a button-up shirt', '襯衫', '上衣', 2, 3, ALL),
  S('an oxford dress shirt', '牛津襯衫', '上衣', 2, 4, ALL),
  S('a plaid flannel shirt', '格紋法蘭絨襯衫', '上衣', 3, 2, COOL),
  S('a thin chambray denim button shirt', '牛仔襯衫', '上衣', 2, 2, ALL),
  S('a hawaiian aloha shirt', '夏威夷襯衫', '上衣', 1, 1, ['夏']),
  S('a short sleeve camp collar bowling shirt', '古巴領短袖襯衫', '上衣', 1, 2, WARM),
  S('a blouse', '女衫', '上衣', 2, 3, NOTWINTER),
  S('a ruffled lace blouse with frills', '荷葉邊蕾絲襯衫', '上衣', 2, 3, NOTWINTER, { style: '甜美' }),
  S('a sailor collar blouse', '水手領上衣', '上衣', 2, 2, NOTWINTER, { style: '學院' }),
  S('a polo shirt', 'POLO衫', '上衣', 1, 2, WARM),
  S('a rugby shirt', '橄欖球衫', '上衣', 2, 1, MILD, { style: '學院' }),
  S('a henley shirt', '亨利領上衣', '上衣', 2, 1, MILD),
  S('a tank top', '背心', '上衣', 1, 1, ['夏']),
  S('a camisole top', '細肩帶上衣', '上衣', 1, 2, ['夏']),
  S('a crop top', '短版上衣', '上衣', 1, 1, ['夏']),
  S('an off-shoulder top', '露肩上衣', '上衣', 1, 2, ['夏']),
  S('a tube top', '平口上衣', '上衣', 1, 2, ['夏']),
  S('a corset top', '馬甲上衣', '上衣', 1, 3, NOTWINTER),
  S('a fitted bodysuit', '連身衣', '上衣', 1, 2, ALL),
  S('a knit sweater', '毛衣', '上衣', 4, 2, COOL),
  S('a folded chunky knit sweater', '毛衣', '上衣', 4, 2, COOL),
  S('a cable knit wool pullover', '毛衣', '上衣', 4, 2, COOL),
  S('a turtleneck sweater', '高領毛衣', '上衣', 4, 3, COOL),
  S('a knit sweater vest', '針織背心', '上衣', 3, 3, MILD, { style: '學院' }),
  S('a hoodie', '帽T', '上衣', 3, 1, NOTSUMMER),
  S('a crewneck sweatshirt', '大學T', '上衣', 3, 1, NOTSUMMER),
  S('a sports jersey', '球衣', '上衣', 1, 1, ALL, { style: '運動' }),
  S('an athletic workout top', '運動上衣', '上衣', 1, 1, ALL, { style: '運動' }),

  // ── 下身
  S('jeans', '牛仔褲', '下身', 3, 2, ALL),
  S('skinny jeans', '窄管牛仔褲', '下身', 3, 2, ALL),
  S('wide-leg baggy jeans', '寬版牛仔褲', '下身', 3, 1, ALL, { style: '街頭' }),
  S('ripped distressed jeans', '刷破牛仔褲', '下身', 2, 1, NOTWINTER),
  S('trousers', '長褲', '下身', 3, 3, ALL),
  S('tailored dress pants', '西裝褲', '下身', 3, 4, ALL),
  S('khaki chino pants', '卡其褲', '下身', 3, 3, ALL),
  S('cargo pants with pockets', '工裝褲', '下身', 3, 1, ALL, { style: '工裝' }),
  S('wide-leg pants', '寬褲', '下身', 2, 2, ALL),
  S('sweatpants', '棉質運動褲', '下身', 3, 1, NOTSUMMER),
  S('nylon track pants with drawstring', '運動長褲', '下身', 2, 1, ALL, { style: '運動' }),
  S('jogger pants', '縮口褲', '下身', 3, 1, ALL),
  S('leggings', '內搭褲', '下身', 2, 1, ALL),
  S('shorts', '短褲', '下身', 1, 1, ['夏']),
  S('denim shorts', '牛仔短褲', '下身', 1, 1, ['夏']),
  S('culottes', '寬褲裙', '下身', 2, 2, NOTWINTER),
  S('denim overalls', '吊帶褲', '下身', 3, 1, ALL),
  S('a mini skirt', '短裙', '下身', 1, 2, NOTWINTER),
  S('a midi skirt', '中長裙', '下身', 2, 3, ALL),
  S('a long maxi skirt', '長裙', '下身', 2, 3, ALL),
  S('a pleated skirt', '百褶裙', '下身', 2, 3, ALL),
  S('a denim skirt', '牛仔裙', '下身', 2, 2, NOTWINTER),
  S('a pencil skirt', '窄裙', '下身', 2, 4, ALL),
  S('a tulle tutu skirt', '紗裙', '下身', 1, 3, NOTWINTER, { style: '甜美' }),
  S('a tiered ruffle mini skirt with lace trim', '蛋糕裙', '下身', 2, 2, ALL, { style: '甜美', ask: true }),
  S('a lolita skirt with petticoat and lace trim', '羅莉塔裙', '下身', 2, 3, ALL, { style: '羅莉塔' }),
  S('a tennis skirt', '網球裙', '下身', 1, 1, WARM, { style: '運動' }),

  // ── 洋裝連身
  S('a dress', '洋裝', '洋裝連身', 2, 3, NOTWINTER),
  S('a long maxi dress', '長洋裝', '洋裝連身', 2, 3, WARM),
  S('a summer sundress', '夏日洋裝', '洋裝連身', 1, 2, ['夏']),
  S('a slip dress', '細肩帶洋裝', '洋裝連身', 1, 3, ['夏']),
  S('a shirt dress', '襯衫洋裝', '洋裝連身', 2, 3, NOTWINTER),
  S('a knit sweater dress', '針織洋裝', '洋裝連身', 4, 3, COOL),
  S('a bodycon dress', '貼身洋裝', '洋裝連身', 1, 3, NOTWINTER, { style: '性感' }),
  S('a jumpsuit', '連身褲', '洋裝連身', 2, 2, NOTWINTER),
  S('a romper playsuit', '連身短褲', '洋裝連身', 1, 2, ['夏']),
  S('a qipao cheongsam dress', '旗袍', '洋裝連身', 2, 4, NOTWINTER),
  S('an evening gown', '晚禮服', '洋裝連身', 2, 5, ALL, { style: '正式' }),
  S('a lolita jumper skirt dress with bows and lace', '羅莉塔 JSK', '洋裝連身', 2, 3, ALL, { style: '羅莉塔' }),
  S('a lolita one-piece dress with puff sleeves and frills', '羅莉塔 OP', '洋裝連身', 2, 3, ALL, { style: '羅莉塔' }),
  S('a japanese kimono or yukata', '和服浴衣', '洋裝連身', 2, 4, ALL, { style: '民族風' }),
  S('a traditional chinese hanfu', '漢服', '洋裝連身', 2, 4, ALL, { style: '民族風' }),
  S('a school uniform', '制服', '洋裝連身', 2, 3, ALL, { style: '學院' }),

  // ── 外套
  S('a denim jacket', '牛仔外套', '外套', 3, 2, MILD),
  S('a leather jacket', '皮衣外套', '外套', 4, 2, COOL),
  S('a blazer', '西裝外套', '外套', 3, 4, ALL),
  S('a trench coat', '風衣', '外套', 3, 3, MILD),
  S('a wool coat', '大衣', '外套', 5, 4, ['冬']),
  S('a puffer down jacket', '羽絨外套', '外套', 5, 1, ['冬']),
  S('a puffer down vest', '羽絨背心', '外套', 3, 1, COOL),
  S('a knit cardigan', '針織外套', '外套', 3, 2, MILD),
  S('a bomber jacket', '飛行外套', '外套', 3, 1, MILD),
  S('a varsity baseball letterman jacket with embroidered patches', '棒球外套', '外套', 4, 1, COOL, { style: '街頭' }),
  S('a hooded windbreaker jacket', '防風外套', '外套', 3, 1, NOTSUMMER),
  S('a waterproof outdoor hardshell jacket', '衝鋒衣', '外套', 3, 1, NOTSUMMER, { style: '機能' }),
  S('a coach jacket', '教練外套', '外套', 2, 1, MILD, { style: '街頭' }),
  S('a track jacket with zipper', '運動外套', '外套', 2, 1, MILD, { style: '運動' }),
  S('a fleece jacket', '刷毛外套', '外套', 4, 1, COOL),
  S('a shacket shirt jacket', '襯衫外套', '外套', 3, 2, MILD),
  S('a parka coat with fur hood', '派克大衣', '外套', 5, 2, ['冬']),

  // ── 鞋子
  S('sneakers', '休閒鞋', '鞋子', 2, 1, ALL),
  S('running shoes', '慢跑鞋', '鞋子', 2, 1, ALL, { style: '運動' }),
  S('chunky dad sneakers', '老爹鞋', '鞋子', 2, 1, ALL, { style: '街頭' }),
  S('canvas shoes', '帆布鞋', '鞋子', 2, 1, NOTWINTER),
  S('boots', '靴子', '鞋子', 4, 2, COOL),
  S('ankle boots', '短靴', '鞋子', 4, 3, COOL),
  S('knee-high boots', '長靴', '鞋子', 4, 3, ['冬']),
  S('lace-up combat martin boots', '馬汀靴', '鞋子', 4, 2, COOL),
  S('rain boots', '雨靴', '鞋子', 2, 1, ALL),
  S('loafers', '樂福鞋', '鞋子', 2, 3, ALL),
  S('leather dress shoes', '皮鞋', '鞋子', 2, 4, ALL),
  S('high heels', '高跟鞋', '鞋子', 1, 4, ALL),
  S('mary jane shoes with strap', '瑪莉珍鞋', '鞋子', 2, 3, ALL),
  S('platform shoes', '厚底鞋', '鞋子', 2, 2, ALL),
  S('sandals', '涼鞋', '鞋子', 1, 1, ['夏']),
  S('slide slippers', '拖鞋', '鞋子', 1, 1, ['夏']),
  S('flip flops', '夾腳拖', '鞋子', 1, 1, ['夏']),
  S('ballet flats', '平底鞋', '鞋子', 1, 3, NOTWINTER),
  S('mules', '穆勒鞋', '鞋子', 1, 3, NOTWINTER),

  // ── 包包
  S('a handbag', '手提包', '包包', 2, 3, ALL),
  S('a tote bag', '托特包', '包包', 2, 2, ALL),
  S('a canvas tote bag', '帆布袋', '包包', 2, 1, ALL),
  S('a backpack', '後背包', '包包', 2, 1, ALL),
  S('a crossbody bag', '斜背包', '包包', 2, 2, ALL),
  S('a shoulder bag', '肩背包', '包包', 2, 3, ALL),
  S('a clutch bag', '手拿包', '包包', 2, 5, ALL),
  S('a bucket bag', '水桶包', '包包', 2, 2, ALL),
  S('a belt bag fanny pack', '腰包', '包包', 2, 1, ALL),
  S('a messenger bag', '郵差包', '包包', 2, 2, ALL),
  S('a woven straw bag', '草編包', '包包', 2, 2, WARM),
  S('a leather duffel bag', '旅行袋', '包包', 2, 2, ALL),
  S('a wallet', '皮夾', '包包', 2, 3, ALL),

  // ── 配件
  S('a hat', '帽子', '配件', 2, 2, ALL),
  S('a baseball cap', '棒球帽', '配件', 2, 1, ALL),
  S('a bucket hat', '漁夫帽', '配件', 2, 1, ALL),
  S('a beanie', '毛帽', '配件', 4, 1, ['冬']),
  S('a beret', '貝蕾帽', '配件', 3, 2, COOL),
  S('a straw sun hat', '草帽', '配件', 1, 2, ['夏']),
  S('a hair bow headdress', '髮飾', '配件', 1, 2, ALL),
  S('sunglasses', '太陽眼鏡', '配件', 1, 2, ALL),
  S('eyeglasses', '眼鏡', '配件', 1, 3, ALL),
  S('a leather belt', '皮帶', '配件', 2, 3, ALL),
  S('a wristwatch', '手錶', '配件', 2, 3, ALL),
  S('a scarf', '圍巾', '配件', 4, 2, COOL),
  S('a necktie', '領帶', '配件', 2, 5, ALL),
  S('a bow tie', '領結', '配件', 2, 4, ALL),
  S('a necklace', '項鍊', '配件', 1, 3, ALL),
  S('earrings', '耳環', '配件', 1, 3, ALL),
  S('a bracelet', '手環', '配件', 1, 3, ALL),
  S('socks', '襪子', '配件', 2, 1, ALL),
  S('over-the-knee thigh high socks on legs', '過膝襪', '配件', 2, 2, NOTSUMMER),
  S('sheer black pantyhose tights', '褲襪', '配件', 2, 3, NOTSUMMER),
  S('gloves', '手套', '配件', 4, 2, ['冬']),

  // ── 內衣（visible：可以外露、會出現在穿搭推薦裡）
  S('a bra lingerie', '胸罩', '內衣', 1, 1, ALL),
  S('a padded underwire bra', '胸罩', '內衣', 1, 1, ALL),
  S('a sports bra', '運動內衣', '內衣', 1, 1, ALL, { visible: true, style: '運動' }),
  S('a lace bralette', '蕾絲 bralette', '內衣', 1, 2, ALL, { visible: true }),
  S('women panties underwear', '內褲', '內衣', 1, 1, ALL),
  S('men boxer briefs underwear', '四角褲', '內衣', 1, 1, ALL),
  S('a thermal base layer undershirt', '發熱衣', '內衣', 3, 1, ['冬'], { base: true }),
  S('a thin turtleneck thermal base layer top', '高領發熱衣', '內衣', 3, 1, COOL, { base: true }),
  S('pajamas sleepwear', '睡衣', '內衣', 2, 1, ALL),
];

// 「不是衣物」的描述：偵測框落在這些東西上就丟掉
export const NEGATIVES = [
  'a human face', 'a person', 'bare skin', 'a hand', 'hair',
  'a book', 'a notebook', 'a smartphone', 'a camera', 'a laptop', 'a tablet',
  'a plant', 'a cup of coffee', 'food', 'a bottle', 'a chair', 'furniture', 'a wall', 'the floor',
  'a clothes hanger', 'a piano', 'grass', 'a building', 'the sky',
  'a mannequin', 'a white plastic mannequin torso', 'a bed sheet', 'a patterned bedspread', 'a blanket', 'a pillow', 'a towel', 'a curtain', 'a plastic bag', 'a rug',
].map((text) => ({ text, negative: true }));

export const PATTERNS = [
  { text: 'solid color plain fabric', zh: '素色' },
  { text: 'striped pattern', zh: '條紋' },
  { text: 'plaid checkered tartan pattern', zh: '格紋' },
  { text: 'polka dot pattern', zh: '圓點' },
  { text: 'graphic print with text or logo', zh: '印花' },
  { text: 'embroidered letters and patches', zh: '刺繡' },
  { text: 'floral print', zh: '花卉' },
  { text: 'animal print leopard pattern', zh: '動物紋' },
  { text: 'camouflage pattern', zh: '迷彩' },
  { text: 'color block patchwork', zh: '拼接' },
  { text: 'lace pattern', zh: '蕾絲' },
  { text: 'houndstooth pattern', zh: '千鳥格' },
  { text: 'tie-dye pattern', zh: '渲染' },
];

export const MATERIALS = [
  { text: 'cotton', zh: '棉' },
  { text: 'denim', zh: '丹寧' },
  { text: 'knitted wool', zh: '針織' },
  { text: 'ribbed knit fabric', zh: '羅紋' },
  { text: 'wool felt', zh: '毛呢' },
  { text: 'genuine leather', zh: '皮革' },
  { text: 'suede', zh: '麂皮' },
  { text: 'silk satin', zh: '緞面' },
  { text: 'chiffon', zh: '雪紡' },
  { text: 'linen', zh: '亞麻' },
  { text: 'nylon sportswear fabric', zh: '機能布料' },
  { text: 'corduroy', zh: '燈芯絨' },
  { text: 'velvet', zh: '絲絨' },
  { text: 'tweed', zh: '粗花呢' },
  { text: 'heavy stiff canvas', zh: '帆布' },
  { text: 'polyester', zh: '聚酯纖維' },
  { text: 'smooth stretch nylon spandex', zh: '彈性布料' },
  { text: 'foam rubber', zh: '橡膠' },
  { text: 'fleece', zh: '刷毛' },
  { text: 'lace', zh: '蕾絲' },
  { text: 'tulle mesh', zh: '網紗' },
  { text: 'straw', zh: '草編' },
  { text: 'metal', zh: '金屬' },
];

export const STYLES = [
  { text: 'casual everyday', zh: '休閒' },
  { text: 'minimalist clean', zh: '極簡' },
  { text: 'formal elegant evening', zh: '正式' },
  { text: 'business office', zh: '商務' },
  { text: 'streetwear', zh: '街頭' },
  { text: 'sporty athletic', zh: '運動' },
  { text: 'sweet feminine cute', zh: '甜美' },
  { text: 'elegant chic', zh: '優雅' },
  { text: 'vintage retro', zh: '復古' },
  { text: 'sexy', zh: '性感' },
  { text: 'androgynous unisex', zh: '中性' },
  { text: 'bohemian ethnic', zh: '民族風' },
  { text: 'lolita fashion with frills and bows', zh: '羅莉塔' },
  { text: 'gothic dark', zh: '哥德' },
  { text: 'punk rock', zh: '龐克' },
  { text: 'preppy school academic', zh: '學院' },
  { text: 'workwear utility', zh: '工裝' },
  { text: 'outdoor gorpcore technical', zh: '機能' },
  { text: 'y2k', zh: 'Y2K' },
  { text: 'japanese style', zh: '日系' },
  { text: 'korean style', zh: '韓系' },
  { text: 'old money tailored luxury', zh: '老錢' },
];

export const SLEEVES = [
  { text: 'sleeveless', zh: '無袖' },
  { text: 'short sleeves', zh: '短袖' },
  { text: 'long sleeves', zh: '長袖' },
];

export const STYLE_NAMES = STYLES.map((s) => s.zh);
export const PATTERN_NAMES = PATTERNS.map((p) => p.zh);
export const MATERIAL_NAMES = MATERIALS.map((m) => m.zh);
export const OCCASIONS = ['日常', '上班', '約會', '聚會', '運動', '旅行', '正式場合', '居家'];
export const SEASONS = ['春', '夏', '秋', '冬'];

/** 依正式度、風格推場合。 */
export function occasionsFor(formality, styles, category) {
  const o = new Set();
  if (category === '內衣') return ['居家'];
  if (formality <= 2) o.add('日常');
  if (formality <= 1 || styles.includes('運動')) o.add('運動');
  if (formality >= 3 && formality <= 4) { o.add('上班'); o.add('約會'); }
  if (formality >= 4) o.add('正式場合');
  if (['甜美', '優雅', '性感', '羅莉塔'].some((s) => styles.includes(s))) o.add('約會');
  if (['街頭', '休閒', '羅莉塔', 'Y2K'].some((s) => styles.includes(s))) { o.add('日常'); o.add('聚會'); }
  if (category === '包包' || formality <= 2) o.add('旅行');
  if (!o.size) o.add('日常');
  return [...o];
}
