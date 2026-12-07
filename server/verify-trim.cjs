// 离线验证类目裁剪：实例化编译后的服务，注入桩件，测量发给模型的 prompt 体积
const path = require('node:path');
const fs = require('node:fs');
const { MiaoshouTemuFullService } = require('./dist/channels/miaoshou/miaoshou-temu-full.service.js');

const ART = 'C:/Users/Administrator/WorkBuddy/2026-11-12-16-43-18/miaoshou-test-artifacts';
const readArtifact = (name) => JSON.parse(fs.readFileSync(path.join(ART, name), 'utf8')).data;
const categoryBody = readArtifact('Temu类目树.json');
const optionsBody = readArtifact('商品选项.json');
const rulesBody = JSON.parse(fs.readFileSync(path.join(ART, '属性规则 cid=4.json'), 'utf8')).data ?? {};

const calls = [];
const aiProviders = {
  resolveVisionTarget: async () => ({ url: 'stub', secretKey: 'x', model: 'm' }),
  callVisionOcr: async () => ({ answer: '图片要点：不锈钢双层沥水架' }),
  callChat: async (payload) => {
    const text = JSON.stringify(payload.messages ?? payload.question);
    const system = payload.messages?.[0]?.content ?? '';
    calls.push({ kb: text.length / 1024, system: system.slice(0, 24) });
    if (system.includes('类目匹配')) {
      const user = JSON.parse(payload.messages[1].content);
      const groups = user.候选类目 ?? {};
      const flat = Object.entries(groups).flatMap(([group, items]) => items.map((it) => ({ ...it, group })));
      const hit = flat.find((it) => /沥水架|沥水/.test(it.name)) ?? flat[0];
      return { isSuccess: true, answer: JSON.stringify({ cid: String(hit?.cid ?? '0') }), errorMessage: null };
    }
    return {
      isSuccess: true,
      errorMessage: null,
      answer: JSON.stringify({
        siteCollectItemInfo: {
          title: 'Dish Drying Rack', cid: '53789', imgUrls: ['https://img.kwcdn.com/a.jpg'],
          attributes: [], saleAttributes: [], skuMap: { a: { price: '' } }, missingFields: ['weight'], priceFields: ['skuMap.*.price'],
        },
      }),
    };
  },
};
const aiConfigs = { findUsableContentCreationConfig: async () => ({ id: 1, providerId: 1, model: 'deepseek-flash', temperature: 0.2 }) };
const service = new MiaoshouTemuFullService({}, aiConfigs, aiProviders, {});
service.categories = async () => categoryBody;
service.itemOptions = async () => optionsBody;
service.categoryRules = async () => rulesBody;

const cases = [
  ['中文标题（关键词路径）', { title: '厨房台面式沥水架，可放置于水槽上方，大型双层沥水架套装，配有双层碗架、杯架和砧板' }],
  ['英文标题（层级下钻）', { editCommonCollectBoxDetail: { siteCollectItemInfo: { title: 'Dish Drying Rack for Kitchen Counter Over The Sink, Large 2-Tier Dish Rack Set' } }, ossMd5: 'x' }],
];

(async () => {
  console.log(`旧实现单次 prompt ≈ ${((fs.statSync(path.join(ART, 'Temu类目树.json')).size + fs.statSync(path.join(ART, '商品选项.json')).size) / 1024 / 1024).toFixed(2)} MB（类目树+选项全量）\n`);
  for (const [label, sourceData] of cases) {
    calls.length = 0;
    const t0 = Date.now();
    const result = await service.transformToTemu({ aiConfigId: 1, sourceData, imageUrls: [] });
    const ms = Date.now() - t0;
    const total = calls.reduce((sum, c) => sum + c.kb, 0);
    console.log(`### ${label}`);
    console.log(`   模型调用 ${calls.length} 次 | 各次 prompt: ${calls.map((c) => c.kb.toFixed(1) + 'KB').join(' + ')} | 合计 ${total.toFixed(1)}KB`);
    console.log(`   返回 siteCollectItemInfo: ${result.siteCollectItemInfo ? '是' : '否'} | 耗时 ${ms}ms`);
    console.log();
  }
})().catch((error) => { console.error('失败:', error?.message ?? error); process.exit(1); });
