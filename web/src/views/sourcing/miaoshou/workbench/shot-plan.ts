/**
 * 套图分镜计划：给同一件商品的每张生成图分配不同的机位、景别与附加元素。
 *
 * 为什么需要：图生图默认会"照着参考图再拍一张"，6 张出来只是换了文案的同角度图。
 * 模板里的分镜名字（封面/立体/场景/细节…）只说"这是什么图"，没约束"镜头在哪"，
 * 所以这里补上明确的机位与差异化要求，并告诉模型这是第几张、同套还有几张。
 */

export interface ShotPlanItem {
  /** 模板里的分镜名，如「封面图」「45° 立体图」 */
  name?: string;
  /** 分镜原始提示词，名字缺失时用来兜底判断 */
  prompt?: string;
  index: number;
  total: number;
}

type ShotRole = 'hero' | 'angle45' | 'lifestyle' | 'macro' | 'flatlay' | 'auto';

/** 机位池：兜底按顺序轮换，保证同套内不重复 */
const ANGLE_POOL = [
  '正面平视（镜头与产品中心同高）',
  '45° 斜侧机位（能看到正面与侧面两个面）',
  '俯视 55°-70° 高机位',
  '低角度仰视（镜头贴桌面/地面）',
  '正侧面平视（强调厚度与轮廓）',
  '微距特写（产品局部占满画面）',
];

/** 附加元素：不能替代主体，只在前中景补一层，避免每张都"干净得像白底" */
const DETAIL_TASKS = [
  '画面右上角或右侧加一个圆形局部放大图（inset），把材质纹理或结构细节放大呈现，用细线与主体对应位置相连',
  '让真人的一只手（或该品类常见的宠物）进入画面与产品互动，只做局部入镜、不喧宾夺主',
  '加 2-3 个功能图标 + 一条细箭头指引，指向产品上对应的按键、开口或结构',
  '前景放一件虚化道具（绿植叶片、织物、咖啡豆、书角等）制造纵深，主体仍保持最清晰',
  '产品旁摆同系列配件或使用所需的小物，交代使用情境，但不改变产品本身的件数与颜色',
];

/** 场景图的附加元素：保持"生活切片"的质感，不要在这里塞功能箭头变成信息图 */
const LIFESTYLE_DETAILS = [
  '左上或右上再加 1-2 个米白胶囊卖点标签（图标 + 2-3 个英文单词），不要遮挡人物面部和产品',
  '让该品类常见的宠物（猫或狗）也出现在场景里，与人物或产品有一点轻微互动',
  '画面一侧加一个细边圆形放大镜，只放大产品最关键的材质或结构，其余保持实景',
  '前景再压一层虚化的织物或植物叶片，把纵深拉开',
];

/**
 * 适用场景库：生活场景图要交代"这是一个什么家"，而不是一块模糊的暖色背景。
 * 按品类粗粒度选，命中不到就用客餐厅通用布置。元素数量写死 6 件以上——
 * 参考图的背景都塞满了书架、窗帘、绿植、地毯、挂画这类东西。
 */
const SCENES: Array<{ test: RegExp; scene: string; use: string }> = [
  {
    test: /咖啡|磨豆|茶|杯|碗|盘|食器|餐|厨房|coffee|grinder|mug|bowl|kitchen|tableware/i,
    scene: '厨房或餐边柜旁的实木餐桌：背景有橱柜、开放式置物架、玻璃罐、绿植、白色窗纱；桌面有面包板、亚麻餐巾、另一只杯子和一小碟配菜',
    use: '正餐或下午茶时段，在家自己吃/喝',
  },
  {
    test: /宠物|猫|狗|pet|cat|dog|窝|垫|饮水|fountain/i,
    scene: '客厅地毯与沙发之间：背景有布艺沙发、针织盖毯、木边几、大叶绿植、窗帘和墙面挂画；地毯上有玩具、毛毯和一小块阳光',
    use: '在家陪宠物待着的日常时段',
  },
  {
    test: /首饰|珠宝|化妆|香水|梳妆|jewelry|makeup|perfume|cosmetic/i,
    scene: '卧室梳妆台：背景有金边圆镜（镜中能映出人物侧影）、白色花束、香水瓶、化妆刷筒、衣帽间门与纱帘',
    use: '出门前收拾打扮的几分钟',
  },
  {
    test: /扫地|吸尘|清洁|净化|电器|vacuum|robot|appliance|humidifier/i,
    scene: '客厅木地板与地毯交界处：背景有书桌与椅子、书架、落地灯、绿植、窗帘；地面有地毯纹理与少量碎屑',
    use: '在家办公或休息时它自己干活',
  },
  {
    test: /家具|边几|桌|椅|柜|收纳|架|furniture|table|shelf|storage/i,
    scene: '客厅沙发旁：背景有布艺沙发、针织盖毯、书架、大叶绿植、白色窗帘、木地板与地毯',
    use: '窝在沙发上随手拿放东西',
  },
];
const DEFAULT_SCENE = {
  scene: '家里客厅：背景有布艺沙发、针织盖毯、书架、大叶绿植、白色窗帘、木地板与地毯',
  use: '居家日常使用',
};

function sceneFor(text: string) {
  return SCENES.find((item) => item.test.test(text)) || DEFAULT_SCENE;
}

/**
 * 生活场景图：参考图都是"真人在家用它"的完整生活切片。
 * 三个关键点——真人半身入画并真的在做动作、场景要说清是什么空间、背景元素要多但要有层次。
 */
function lifestyleRule(text: string): string {
  const { scene, use } = sceneFor(text);
  return [
    '本张是生活场景图，要让人一眼看出「这件东西在什么家用、怎么用」',
    '一位真人半身或大半身入画，正在自然地使用这件产品：手上有真实动作（端起、摇动、按下、放置、擦拭、抚摸），表情放松，穿居家针织衫或家居服',
    '人物不要正面看镜头、不要挡住产品；产品在中景保持最清晰，占画面 25%-35%，人物占 30%-45%',
    `场景：${scene}`,
    `用途交代：${use}；背景与道具至少 6 件，全部虚化处理只做氛围衬托，任何一件都不能比产品更清晰`,
    '前景再压一两件虚化元素（毛毯边、绿植叶片、书本一角）把画面分出前中后三层',
  ].join('；');
}

function roleOf(text: string): ShotRole {
  if (/尺寸|dimension/i.test(text)) return 'auto';
  if (/封面|主图|首图|cover/i.test(text)) return 'hero';
  if (/立体|45|斜侧|角度图/i.test(text)) return 'angle45';
  if (/细节|材质|微距|特写|detail|close/i.test(text)) return 'macro';
  if (/场景|使用|生活|lifestyle|scene/i.test(text)) return 'lifestyle';
  if (/收纳|组合|套装|全家福|平铺|flatlay/i.test(text)) return 'flatlay';
  return 'auto';
}

const ROLE_RULES: Record<ShotRole, string> = {
  hero: '本张是主图：正面平视、产品居中占画面 40%-55%，相机与产品中心同高，轮廓和正面细节完全可见；背景保持干净、只留少量虚化元素；不要拍到产品背面或底面',
  angle45: '本张是 45° 立体图：镜头在产品左前或右前方约 45°，同时看到正面与一个侧面，能读出厚度和立体结构；机位略高于产品中心',
  lifestyle: '',
  macro: '本张是材质特写：镜头贴近产品，只取一个有信息量的局部（纹理、接口、缝线、磨芯、按键区）占满画面 60% 以上，浅景深、侧光突出质感；不要拍整件产品',
  flatlay: '本张是俯视平铺：镜头垂直向下俯拍，产品与配件按使用顺序或大小排列，间距均匀、互不遮挡，能看到全部件数与配色',
  auto: '',
};

/**
 * 生成这一张的机位指令：模板语义优先，语义不明确的按序号轮换机位。
 * 同时给出"本套共 N 张、这是第 i 张"以及差异化要求——模型不知道别张长什么样，
 * 只能靠这句约束它换机位、换场景角落。
 */
export function shotDirectiveFor(item: ShotPlanItem): string {
  const text = `${item.name ?? ''} ${item.prompt ?? ''}`;
  const role = roleOf(text);
  const total = Math.max(1, item.total);
  const index = Math.min(Math.max(item.index, 0), total - 1);
  const angle = role === 'auto' ? ANGLE_POOL[index % ANGLE_POOL.length] : '';
  const pointer = `【本张定位】本套共 ${total} 张，这是第 ${index + 1} 张。`;
  const differ = '机位、景别、场景角落必须与同套其他张明显不同：不要沿用上一张的相机高度和背景区域，换一个方向或换一处场景。';
  const detail = role === 'hero'
    // 主图要干净，叠加放大图/图标会让首图变乱；差异化靠机位，不靠元素
    ? '画面保持干净：不加圆形放大图、不加图标条（主图不叠加信息）'
    : role === 'lifestyle'
      ? LIFESTYLE_DETAILS[index % LIFESTYLE_DETAILS.length]
      : DETAIL_TASKS[index % DETAIL_TASKS.length];
  const body = role === 'auto'
    ? `本张机位：${angle}；${detail}`
    : role === 'lifestyle'
      ? `${lifestyleRule(text)}；${detail}`
      : `${ROLE_RULES[role]}；${detail}`;
  return `${pointer}${body}；${differ}`;
}

/**
 * 判断这一张是不是生活场景图。
 *
 * 只看分镜名，不看完整 prompt：模板里的「卖点图」提示词也常写「使用场景」，
 * 用整段文本判断会把它误判成场景图，套上「真人 + 客厅」的场景约束。
 */
export function isLifestyleShot(item: { name?: string; prompt?: string }): boolean {
  const name = String(item.name ?? '').trim();
  if (name) return /场景|使用|生活|lifestyle|scene/i.test(name);
  return /场景|使用|生活|lifestyle|scene/i.test(String(item.prompt ?? ''));
}

/**
 * 场景图专用的收尾约束。
 *
 * 不能直接拼模板的 `imagePrompt`：那是主图总要求（1:1 纯白、主体占 85%-90%、
 * 禁止模特），拼到场景图上会把「真人 + 厨房/客厅」压回白底棚拍——这正是
 * 「场景图没有使用场景」的直接原因。这里只保留保真、光照、无文字三类约束。
 */
export const LIFESTYLE_TAIL =
  '以参考产品图为唯一事实：外形、比例、颜色、材质、结构、配件数量保持不变，不重绘、不增减配件；只允许改变背景、布光、机位与构图；场景与产品光照一致、色温亮度饱和度协调、高光阴影真实、无生硬接缝、自然融合；背景必须是真实生活空间，不要纯白影棚背景；允许人物或宠物自然入镜，但不要正面看镜头、不要遮挡产品；不生成文字、水印、Logo、品牌与认证标识。';
