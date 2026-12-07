/**
 * 把现有 AI 类目模板的提示词一次性升级到新版 Temu 规范（可重复运行）。
 *
 * 新版规范（Temu 图生图细化版，与文档附录《六图提示词模板正文》一致）：
 *   1. imagePrompt = 5 段式总纲：
 *      【Temu风格总纲】【主体与卖点】【限制词】【画面与规格】【材质提示】；
 *      核心是「基于参考产品、保真、一眼看懂、去瑕疵、光照一致、自然融合」。
 *      imagePrompt 会作为「类目生图总要求」拼到每条轮播提示词后。
 *   2. carouselPrompts = 6 张，顺序 封面→场景→细节→卖点→多角度→尺寸，各带 name，
 *      一张只完成一个销售任务；尺寸图只出「无字净底图」，长宽高数值与箭头由
 *      PIL 按 SKU 真实三围程序叠加（cm/in），AI 不画任何数字、文字、参照物。
 *
 * 运行：node scripts/upgrade-template-prompts.cjs
 * 运行前会把这 7 条的旧值备份到 scripts/backups/。
 */
const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');

const LIGHTING = {
  fabric:
    '布光按软质织物处理：漫射柔光＋两侧大面积柔光箱环绕照明，消除硬阴影的同时保留织物纹理、编织与走线细节',
  hard:
    '布光按硬表面与反光件处理：高位主光＋对侧补光＋背侧轮廓光，勾清边缘、控制高光不过曝',
};

/** 尺寸图统一口径：AI 只出净底图，数值/箭头由程序叠加（来自 Temu 细化标准） */
const SIZE_BASE =
  '产品正面完整居中、平视或俯拍，纯白无缝背景 RGB(255,255,255)、无投影无阴影、主体约占画面 60%-65%、四周留白充足，留白供后期程序叠加长宽高标注；不生成任何数字、刻度、箭头、文字或参照物，保持产品本体形状颜色结构不变';

/** 每个模板自身的商品信息；改某一个后重跑本脚本即可只更新它的提示词 */
const TEMPLATES = [
  {
    id: 'auto-k-2b64c9c84450',
    subject: '肩部支撑枕',
    lighting: 'fabric',
    scene:
      '放进床头或沙发休憩环境，展现颈部与肩部被支撑的真实使用姿态；环境只提供尺度与用途语境，主体仍是画面唯一主角且不小于 65%',
    detail:
      '微距只放大参考图中真实可见的透气网孔、面料编织与走线、可调节卡扣或绑带，浅景深、光线克制，不虚构不可见的内部填充结构',
    selling:
      '只表达一个可由结构验证的卖点：人体工学曲线贴合颈肩，用侧面轮廓与真实使用场景说明，不写数字、不夸大功效',
    sizeRef: `平视或俯拍，${SIZE_BASE}`,
  },
  {
    id: 'auto-13885',
    subject: '圣诞老人与雪人门把手套',
    lighting: 'fabric',
    scene:
      '套在入户门或室内门把手上，配圣诞家居氛围；环境只提供用途语境，主体仍是画面唯一主角且不小于 65%',
    detail:
      '微距只放大参考图中真实可见的毛绒/布料纹理、底部松紧带收口与缝线，浅景深、光线克制，不虚构不可见的结构',
    selling:
      '只表达一个可由结构验证的卖点：松紧带收口便于套挂，用安装过程说明，不写数字、不添加参考图之外的圣诞摆件',
    sizeRef: `以套挂状态展示，${SIZE_BASE}`,
  },
  {
    id: 'auto-1558',
    subject: '猫咪梳理按摩刷',
    lighting: 'hard',
    scene:
      '主人手持按摩刷为猫咪梳理毛发，展现真实梳理动作；猫咪与环境只提供用途语境，刷子是画面唯一主角且不小于 65%，不刻画人物面部与手部细节',
    detail:
      '微距只放大参考图中真实可见的刷齿圆润末端、刷面纹理与手柄握持部分，浅景深、光线克制，不虚构不可见的结构',
    selling:
      '只表达一个可由结构验证的卖点：圆润刷齿贴合宠物皮肤，用刷齿特写与梳理动作说明，不写数字、不夸大疗效',
    sizeRef: `手持姿态但只呈现产品本体，${SIZE_BASE}`,
  },
  {
    id: 'auto-1560',
    subject: '猫咪按摩梳',
    lighting: 'hard',
    scene:
      '主人手持按摩梳为猫咪梳理毛发，展现去浮毛与按摩的真实体验；环境与猫咪只提供用途语境，梳子是画面唯一主角且不小于 65%，不刻画人物面部与手部细节',
    detail:
      '微距只放大参考图中真实可见的圆润梳齿与手柄握持细节，浅景深、光线克制，不虚构不可见的结构或功效',
    selling:
      '只表达一个可由结构验证的卖点：圆润梳齿按摩不刮肤，用梳齿特写与梳理动作说明，不写数字、不夸大功效',
    sizeRef: `手持姿态但只呈现产品本体，${SIZE_BASE}`,
  },
  {
    id: 'auto-25691',
    subject: '青蛙平衡树叠叠乐游戏',
    lighting: 'hard',
    scene:
      '儿童在桌面或地板上叠放青蛙组件，展现真实拼搭玩法；儿童与环境只提供尺度语境，玩具是画面唯一主角且不小于 65%，不刻画人物面部与手部细节',
    detail:
      '微距只放大参考图中真实可见的青蛙组件圆润边缘、树干卡槽与堆叠接口，浅景深、光线克制，不虚构不可见的内部结构',
    selling:
      '只表达一个可由结构验证的卖点：叠放平衡的拼搭玩法，用搭建动作说明，不写数字、不夸大教育功效',
    sizeRef: `完整套装平铺或俯拍，${SIZE_BASE}`,
  },
  {
    id: 'auto-25832',
    subject: '充气驯鹿角投掷游戏套装',
    lighting: 'hard',
    scene:
      '家庭后院或泳池派对中佩戴充气驯鹿角进行投掷互动；人物与环境只提供用途语境，套装是画面唯一主角且不小于 65%，不刻画人物面部与手部细节',
    detail:
      '微距只放大参考图中真实可见的充气材质纹理、充气阀门与接缝，浅景深、光线克制，不虚构不可见的结构',
    selling:
      '只表达一个可由结构验证的卖点：充气便携易收纳，用充气与收纳动作说明，不写数字、不夸大玩法',
    sizeRef: `单件充气状态展示，${SIZE_BASE}`,
  },
  {
    id: 'auto-53812',
    subject: '理发披风与附带梳子',
    lighting: 'fabric',
    scene:
      '沙龙内为顾客披上理发围布、整理领口的真实场景；人物与环境只提供用途语境，围布与梳子是画面唯一主角且不小于 65%，不刻画人物面部与手部细节',
    detail:
      '微距只放大参考图中真实可见的领口按扣、面料质感与可折叠收纳状态，浅景深、光线克制，不虚构不可见的结构',
    selling:
      '只表达一个可由结构验证的卖点：领口按扣可调且可折叠收纳，用按扣特写与折叠动作说明，不写数字、不夸大功效',
    sizeRef: `披挂或折叠状态展示，${SIZE_BASE}`,
  },
];

function buildImagePrompt(t) {
  // 5 段式 Temu 总纲；末尾按品类补事实与保真锁（图生图无重绘强度参数，保真全靠文字）
  return [
    '【Temu风格总纲】基于参考产品图生成 Temu 跨境电商商品图，图生图而非海报：产品清楚、卖点直接、手机端一眼看懂；画面简洁明亮、背景干净不抢产品，主体放大完整露出，信息区留白便于后期排版；',
    `【主体与卖点】${t.subject}完整露出、占画面主体不拍小；只讲一个最贴合本品的可验证卖点（结构/材质/收纳/便携/使用场景里选一个），不堆元素、不做海报式排版；`,
    '【限制词】以输入参考图为唯一事实，严格保持产品形状、颜色、结构、比例、Logo/标签位置与配件数量不变；不得重绘、变形、增减配件，不得生成参考图里没有的文字、品牌、认证标识；只允许改变背景、布光、机位与构图；',
    '【画面与规格】清除指纹、灰尘与瑕疵，产品干净崭新、边缘清晰锐利；光线柔和均匀，产品与场景光照一致、色温亮度饱和度协调、高光阴影真实、无生硬接缝、自然融合不留痕迹；主图 1:1 纯白 RGB(255,255,255) 无缝背景、主体居中占 85%-90%、长边≥1600px；禁止文字、水印、Logo、边框、价格标签、促销符号、拼贴与模特；',
    `【材质提示】${LIGHTING[t.lighting]}，一句话即可、不堆专业摄影参数。`,
  ].join('');
}

function buildCarousels(t) {
  // scene 分号后是通用的「主体占65%」说明；这里只取分号前的具体场景
  const scene = String(t.scene ?? '').split('；')[0];
  return [
    {
      ratio: '1:1',
      name: '封面图',
      prompt:
        '基于参考产品图生成 Temu 白底主图：产品主体放大、完整露出并居中占画面 85%-90%，不裁切、不拍小；纯白无缝背景 RGB(255,255,255)，清除指纹灰尘与瑕疵、边缘清晰锐利，画面简洁明亮，产品是唯一焦点，四周留白便于后期排版；严格保持产品形状、颜色、结构、比例、Logo 与配件数量不变，不生成文字、水印、Logo、边框与价格标签。',
    },
    {
      ratio: '1:1',
      name: '场景图',
      prompt: `基于参考产品图生成真实使用场景图：${scene}；产品主体放大、完整露出且是唯一主角，产品与场景光照一致、色温亮度饱和度协调、高光阴影真实、无生硬接缝、自然融合不留痕迹，背景干净不抢产品，留信息区便于排版、手机端一眼看懂；保持产品本体形状颜色结构不变，不加第三方品牌。`,
    },
    {
      ratio: '1:1',
      name: '细节图',
      prompt: `基于参考产品图做细节特写：镜头推进，${t.detail}；画面清楚、边缘清晰锐利、背景干净，不出现文字水印，不改变产品颜色与材质、不虚构参考图看不到的结构。`,
    },
    {
      ratio: '1:1',
      name: '卖点图',
      prompt: `基于参考产品图生成卖点图：只表达 1 个卖点，${t.selling}；产品放大展示、背景干净、信息区域明确、手机端一眼看懂，不生成文字与数字、不夸大功效，标注区留白由程序叠加。`,
    },
    {
      ratio: '1:1',
      name: '多角度图',
      prompt:
        '基于参考产品图生成多角度图：正面、侧面、背面同框，产品主体完整露出，三个视角的形状、颜色、比例、Logo 位置与部件数量一致，背景干净统一、光线一致；不改变产品结构与数量。',
    },
    {
      ratio: '1:1',
      name: '尺寸图',
      prompt: `基于参考产品图生成尺寸净底图：${t.sizeRef}；产品清楚、背景干净、信息区明确；不生成任何数字、刻度、箭头或文字，不改变产品本体，长宽高数值由程序按 SKU 真实尺寸叠加。`,
    },
  ];
}

(async () => {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASS || '',
    database: process.env.DB_NAME || 'fullstack_seed',
    charset: 'utf8mb4',
  });
  try {
    const ids = TEMPLATES.map((t) => t.id);
    const [rows] = await conn.execute(
      `SELECT id, name, imagePrompt, carouselPrompts FROM miaoshou_temu_templates WHERE id IN (${ids.map(() => '?').join(',')})`,
      ids,
    );
    const backupDir = path.join(__dirname, 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const backupFile = path.join(backupDir, `templates-before-upgrade-${Date.now()}.json`);
    fs.writeFileSync(backupFile, JSON.stringify(rows, null, 2), 'utf8');
    console.log('已备份旧提示词 →', backupFile);

    for (const t of TEMPLATES) {
      const imagePrompt = buildImagePrompt(t);
      const carousels = buildCarousels(t);
      await conn.execute(
        'UPDATE miaoshou_temu_templates SET imagePrompt = ?, carouselPrompts = ?, updatedAt = NOW() WHERE id = ?',
        [imagePrompt, JSON.stringify(carousels), t.id],
      );
      console.log(`已升级 ${t.id}｜总要求 ${imagePrompt.length} 字｜轮播 ${carousels.length} 张`);
    }

    const [check] = await conn.execute(
      `SELECT id, LENGTH(imagePrompt) AS len, JSON_LENGTH(carouselPrompts) AS cnt FROM miaoshou_temu_templates WHERE id IN (${ids.map(() => '?').join(',')})`,
      ids,
    );
    console.log('校验结果：');
    for (const row of check) console.log(`  ${row.id}  len=${row.len}  cnt=${row.cnt}`);
  } finally {
    await conn.end();
  }
})().catch((err) => {
  console.error('升级失败：', err);
  process.exit(1);
});
