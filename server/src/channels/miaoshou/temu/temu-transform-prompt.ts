/**
 * Temu 全托「AI 转换」的提示词与任务载荷。
 *
 * 拆自 `MiaoshouTemuFullService.transformToTemu`。这段是纯字符串与纯对象组装，
 * 抽出来之后改提示词不用再翻服务代码，也能直接断言"模板备注有没有进指令"。
 */

/** 模板里的标题/生图/产地要求，拼成一句追加到指令末尾 */
export function buildTemplateNotes(input: {
  titleRule?: string;
  titleLength?: [number, number];
  imagePrompt?: string;
  originCountry?: string;
  originProvince?: string;
}): string {
  return [
    input.titleRule?.trim() ? `标题要求：${input.titleRule.trim()}` : '',
    Array.isArray(input.titleLength) && input.titleLength.length === 2
      ? `标题长度：${Number(input.titleLength[0])}-${Number(input.titleLength[1])} 个字符`
      : '',
    input.imagePrompt?.trim() ? `生图要求：${input.imagePrompt.trim()}` : '',
    input.originCountry?.trim() || input.originProvince?.trim()
      ? `默认产地：${[input.originCountry?.trim(), input.originProvince?.trim()].filter(Boolean).join(' / ')}；仅当资料无产地信息时使用`
      : '',
  ]
    .filter(Boolean)
    .join('；');
}

export function buildTransformInstruction(templateNotes: string): string {
  return `把输入的货源商品资料转换成妙手 Temu 全托采集箱的 siteCollectItemInfo 数据。只输出 JSON 对象，不要 Markdown。
【标题】title 是 Temu 站点上架展示的英文标题，必须用英文写：不得直接输出中文原标题（型号、数字、品牌名可保留），不得含中文标点；按【标题】要求与长度限制组织，先讲清品类词，再放材质/用途/关键卖点，不要堆同义词。
【ID 约束】attributes 的 pid/vid 只能取自 productAttributeRules，saleAttributes 的 parentSpecId 只能取自 saleAttributeRules；cid 已由系统选定，原样返回；collectBoxDetailShopList 由系统填写，可留空数组；skuMap 的键沿用货源商品 skuMap 的键格式。
【事实来源优先级】sourceData.sourceAttributes（商品属性表，键值对）> sourceData.sourceDescription（详情描述原文）> sourceData.skuMap 已有字段 > sourceData.specOptions / sourceSpecGroups（规格组合）> imageFacts（图片要点）。颜色、材质、尺寸、规格、风格、型号、产地这类事实必须先查上述资料；能确定就必须输出成官方属性（attributes）或 SKU 字段，不要留在 missingFields。
【SKU 尺寸重量】优先沿用货源同规格 SKU 的 length/width/height/weight/netWeight；没有分规格数据时，用属性表或详情里的商品尺寸、包装尺寸、净重、毛重；只有一个 SKU 时可用包装尺寸。长度统一 cm、重量统一 g（mm÷10、m×100、inch×2.54；kg×1000、斤×500），只输出数字，不带单位。
【包装估算】资料和图片都查不到包装尺寸重量时，按同类商品的常规包装给一个合理估值（例如抱枕类约 40×30×12cm、500g），写入该 SKU 的 length/width/height/weight，并在 estimatedFields 登记 skuMap.<skuKey>.<字段>；不要为了尺寸重量把商品卡在缺项上。
【产地】优先用属性表或 sourceSupplierLocation 里的省市，输出中文省名（如"浙江省"）；资料没有才留空。manufacturingLocationRegionShortNameList 是"制造地国家"，只填两位国家短码（中国=CN、美国=US），绝对不要填省份或中文国名；判断不出来就留空数组，系统会按产地国家补。
【必填枚举项】productAttributeRules 里 required 为 true 且带 values 的属性，必须给出取值：能从资料判断的按事实判断，资料已有答案时不得改成别的值。材质类要取资料里出现的那个词："100% 涤纶"就选"涤纶"，"100% 棉"就选"棉"，"100% 聚酯纤维"就选"聚酯纤维"；护理说明"机洗/手洗/干洗"直接对到"只能机洗/只能手洗/只能干洗"。判断不出来时，从 values 里选最贴近商品的一个并把这个属性名登记进 estimatedFields（例如 attributes.风格）。这类属性不要留在 missingFields——运营会在预览里看到估算标记再核对。
【禁止编造】不得编造商品事实：颜色、材质、图案、风格、型号等不在资料里的，一律按【必填枚举项】择近值并登记 estimatedFields，不要凭空写出 values 之外的取值。只有 values 为空的纯数值项（含绒量、面料平方克重、密度、乳胶含量等）确实无从推断时，才列入 missingFields；属性写 attributes.<属性名>，SKU 维度写 skuMap.<skuKey>.<字段>。
【电气项】必填属性里含"是否带电池""供电方式""工作电压""插头规格"等电气项时，若商品本身不具备该特征，请选择规则里明确表达的否定或中性选项（例如"否""无需接电使用"），这属于事实而非猜测，不要为此类属性填 missingFields。带 showCondition 的属性只在父属性取值命中时才需要填。
【模板】attributeDefaults 是运营在模板里定好的人工默认取值，资料判断不出来时直接采用，不要再列进 missingFields；templateSelectedPids 是模板勾选的重点属性，能判断的都要输出。
【价格】SKU 价格 price 暂填 0 并列入 priceFields，由人工补价，不要自行定价。
【图片】保留商品真实外观，图片只返回适合商品主图/轮播图的 URL，不得改变商品本体或添加误导性配件。${buildTailNotes(templateNotes)}`;
}

/**
 * 模板要求（标题规则/长度/生图/产地）拼在指令最后。
 * 模板里的标题要求几乎都是中文写的，模型很容易顺着它写中文标题，
 * 所以这里固定补一句语言约束，避免被模板备注带偏。
 */
export function buildTailNotes(templateNotes: string): string {
  const languageLock = '无论上面的标题要求用什么语言描述，title 一律输出英文（Temu 站点展示语言），不要输出中文标题。';
  return templateNotes ? `${templateNotes}；${languageLock}` : languageLock;
}

/** 模型要照着填的目标结构，只用于告诉它字段名与量纲 */
export const TEMU_ITEM_TARGET_SHAPE = {
  siteCollectItemInfo: {
    collectBoxDetailShopList: [{ shopId: 'number', site: 'string' }],
    /// 英文标题（Temu 站点展示用），不是中文原标题
    title: 'string (English)',
    multiLanguageTitleMap: {},
    itemNum: 'string',
    productOriginCountry: 'string',
    productOriginProvince: 'string|null',
    imgUrls: ['https URL'],
    isBasePlate: '0|1|2',
    outerPackageShape: 'enum',
    outerPackageType: 'enum',
    outerPackageImgUrls: ['https URL'],
    goodsLayerDecorationReqs: [{ type: 'image|text', content: {} }],
    cid: 'string',
    attributes: [],
    saleAttributes: [],
    skuMap: {
      '<sku-key>': {
        itemNum: 'string',
        length: 'cm',
        width: 'cm',
        height: 'cm',
        imgUrl: 'https URL',
        price: '',
        weight: 'grams',
        netWeight: 'grams|null',
      },
    },
    manufacturingLocationRegionShortNameList: ['国家两位短码（如 CN、US），不是省份'],
    missingFields: ['string'],
    /** 推断/估算出来的取值：枚举属性择近值、包装尺寸重量估值，前台会标成"待核对" */
    estimatedFields: ['attributes.<属性名> | skuMap.<skuKey>.<字段>'],
    priceFields: ['skuMap.*.price'],
  },
} as const;

export type TransformTaskContext = {
  instruction: string;
  sourceData: Record<string, unknown>;
  categoryId: string;
  categoryRules: unknown;
  itemOptions: unknown;
  imageUrls: string[];
  imageFacts: string;
  templateNotes: string;
  attributeDefaults?: Array<{ pid: number; vid: number }>;
  selectedPids?: number[];
};

export function buildTransformTask(context: TransformTaskContext) {
  return {
    instruction: context.instruction,
    targetShape: TEMU_ITEM_TARGET_SHAPE,
    sourceData: context.sourceData,
    selectedCategoryId: context.categoryId,
    categoryRules: context.categoryRules,
    itemOptions: context.itemOptions,
    images: context.imageUrls,
    imageFacts: context.imageFacts,
    templateNotes: context.templateNotes || undefined,
    attributeDefaults: context.attributeDefaults?.length
      ? context.attributeDefaults
      : undefined,
    templateSelectedPids: context.selectedPids?.length
      ? context.selectedPids
      : undefined,
  };
}
