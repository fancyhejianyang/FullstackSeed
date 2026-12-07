import { MiaoshouOriginService } from './miaoshou-origin.service';

/**
 * 制造地只收国家两位短码。
 *
 * 线上真实故障：AI 把「广东省」写进 manufacturingLocationRegionShortNameList，
 * 妙手直接拒绝建品并报「制造地存在无效国家」。这组断言锁住折算规则。
 */
describe('MiaoshouOriginService.resolveManufacturingCountries', () => {
  const service = new MiaoshouOriginService({ post: jest.fn() } as never);

  const countries = [
    { code: '43', name: 'China', shortName: 'CN', chineseName: '中国大陆' },
    { code: '228', name: 'United States', shortName: 'US', chineseName: '美国' },
  ];

  it('省份名不会被当成国家写进去，退回产地国家', () => {
    expect(service.resolveManufacturingCountries(countries, ['广东省'], 'CN')).toEqual(['CN']);
  });

  it('中文国名折成两位短码', () => {
    expect(service.resolveManufacturingCountries(countries, ['中国'], '')).toEqual(['CN']);
  });

  it('已经是短码的原样保留，并去重', () => {
    expect(service.resolveManufacturingCountries(countries, ['CN', 'cn', 'US'], '')).toEqual(['CN', 'US']);
  });

  it('全是无效值时退回商品产地国家', () => {
    expect(service.resolveManufacturingCountries(countries, ['未知地区'], 'United States')).toEqual(['US']);
  });

  it('产地也认不出来时返回空数组，不写脏值', () => {
    expect(service.resolveManufacturingCountries(countries, ['火星'], '')).toEqual([]);
  });
});
