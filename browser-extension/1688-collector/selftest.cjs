/**
 * 离线自检：用最小 DOM 桩跑一遍 extractor 的真实代码。
 * 运行：node browser-extension/1688-collector/selftest.cjs（改了提取规则后先跑这个）
 * 只验证「结构化 SKU / 包装三围 / 类目」这三条新路径，不追求还原整个页面。
 */
const fs = require('node:fs');
const path = require('node:path');

const code = fs.readFileSync(path.join(__dirname, 'extractor.js'), 'utf8');

// 模拟 1688 详情页内嵌的 JSON：结构按页面真实形态
const initData = {
  globalData: {
    tempModel: { offerId: '1017520098347', categoryId: 124264001 },
    skuModel: {
      skuProps: [
        { prop: '颜色', value: [{ name: '深空灰', imageUrl: 'https://cbu01.alicdn.com/img/ibank/gray.jpg' }, { name: '骑士黑' }] },
        { prop: '款式', value: [{ name: '折叠升降' }, { name: '自由旋转' }] },
      ],
      skuInfoMap: {
        '深空灰&gt;折叠升降': { specId: 's1', price: '6.80', canBookCount: 99994, imageUrl: 'https://cbu01.alicdn.com/img/ibank/g1.jpg' },
        '骑士黑&gt;自由旋转': { specId: 's2', price: '7.20', canBookCount: 320 },
      },
    },
    productPackInfo: { length: 18, width: 12, height: 6, weight: 0.35 },
    categoryName: '手机支架',
    cateList: ['数码、电脑', '手机配件', '手机支架'],
  },
};

const documentElement = {
  innerHTML: `<html><body><script>window.__INIT_DATA__ = ${JSON.stringify(initData)};</script></body></html>`,
};

const document = {
  title: '加重加稳全金属手机支架 - 阿里巴巴',
  documentElement,
  querySelector: () => null,
  querySelectorAll: () => [],
};

global.window = { __INIT_DATA__: initData };
global.document = document;
global.location = { pathname: '/offer/1017520098347.html', href: 'https://detail.1688.com/offer/1017520098347.html' };

const out = eval(code);
const item = out[0];

console.log('offerId:', item.offerId);
console.log('title:', item.title);
console.log('price:', item.price, '(应取 SKU 最低价 6.8)');
console.log('snapshot 键:', Object.keys(item.sourceSnapshot).join(', '));

const skuInfo = item.sourceSnapshot.skuInfo || [];
console.log('\nskuInfo 条数:', skuInfo.length);
skuInfo.forEach((sku, i) => console.log(`  [${i}]`, JSON.stringify(sku)));

console.log('\nskuGroups:', JSON.stringify(item.sourceSnapshot.skuGroups));
console.log('packageInfo:', JSON.stringify(item.sourceSnapshot.packageInfo));
console.log('cateList:', JSON.stringify(item.sourceSnapshot.cateList));

// 第二轮：页面里的重量上限（实测遇到过 99999）必须被当成「没采到」，不能写进包装三围
initData.globalData.productPackInfo = { length: 18, width: 12, height: 6, weight: 99999 };
global.window = { __INIT_DATA__: initData };
documentElement.innerHTML = `<html><body><script>window.__INIT_DATA__ = ${JSON.stringify(initData)};</script></body></html>`;
const outCapped = eval(code);
const cappedPack = outCapped[0]?.sourceSnapshot?.packageInfo || {};

// 第三轮：JSON 里没有包装信息，只有页面文字「包装尺寸 30×20×10 / 毛重 99999g」
delete initData.globalData.productPackInfo;
global.window = { __INIT_DATA__: initData };
documentElement.innerHTML = `<html><body><script>window.__INIT_DATA__ = ${JSON.stringify(initData)};</script></body></html>`;
document.body = { innerText: '包装尺寸：30×20×10cm 毛重：99999' };
const outDom = eval(code);
const domPack = outDom[0]?.sourceSnapshot?.packageInfo || {};

// 第四轮：SKU 规格名里写「尺寸【8*13*9cm】」——实测 1688 商品最常见的情况
const initSpec = { globalData: { skuModel: {
  skuProps: [{ prop: '颜色', value: [{ name: '白色三层抽拉' }] }],
  skuInfoMap: { '白色三层抽拉>尺寸【8*13*9cm】': { price: '2.00', canBookCount: 10 } },
} } };
global.window = { __INIT_DATA__: initSpec };
documentElement.innerHTML = `<html><body><script>window.__INIT_DATA__ = ${JSON.stringify(initSpec)};</script></body></html>`;
document.body = { innerText: '' };
const outSpec = eval(code);
const specSku = outSpec[0]?.sourceSnapshot?.skuInfo?.[0] || {};

const checks = [
  ['结构化 SKU 数量正确', skuInfo.length === 2],
  ['SKU 价格解析', skuInfo[0]?.price === 6.8 && skuInfo[1]?.price === 7.2],
  ['SKU 库存解析', skuInfo[0]?.stock === 99994],
  ['规格名还原(&gt;→>)', skuInfo[0]?.specAttrs === '深空灰>折叠升降'],
  ['SKU 图转绝对地址', String(skuInfo[0]?.imageUrl || '').startsWith('https://cbu01.alicdn.com/')],
  ['包装三围采到', item.sourceSnapshot.packageInfo?.length === 18 && item.sourceSnapshot.packageInfo?.weight === 0.35],
  ['规格分组拍平前结构', item.sourceSnapshot.skuGroups?.[0]?.values?.[0]?.name === '深空灰'],
  ['类目路径采到', (item.sourceSnapshot.cateList || []).includes('手机配件')],
  ['卡片价取最低 SKU 价', item.price === 6.8],
  ['超上限的重量视为没采到', cappedPack.weight === undefined],
  ['DOM 文字里的三围可采', domPack.length === 30 && domPack.width === 20 && domPack.height === 10],
  ['DOM 超限重量被拒', domPack.weight === undefined],
  ['规格名里的尺寸写进 SKU', specSku.length === 8 && specSku.width === 13 && specSku.height === 9],
  ['超上限不影响其它三围', cappedPack.length === 18 && cappedPack.width === 12 && cappedPack.height === 6],
];

console.log('\n--- 断言 ---');
let failed = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (!ok) failed += 1;
}
console.log(failed ? `\n${failed} 项失败` : '\n全部通过');
process.exit(failed ? 1 : 0);
