import {
  buildAli1688CanonicalString,
  buildAli1688UrlPath,
  buildSignedAli1688Request,
  normalizeAli1688Params,
  signAli1688,
} from './ali1688-sign';

/**
 * 锁定 1688 官方文档给出的基准签名，防止后续改动破坏签名规则。
 * 官方文档：open.1688.com/doc/signature.htm「API签名串组装规则」
 */
const OFFICIAL_GOLDEN_SIGN = '33E54F4F7B989E3E0E912D3FBD2F1A03CA7CCE88';
const OFFICIAL_URL_PATH = 'param2/1/system/currentTime/1000000';
const OFFICIAL_SECRET = 'test123';

describe('1688 签名', () => {
  describe('官方基准用例', () => {
    it('待签串与官方描述一致：urlPath + 按首字母排序的 keyvalue', () => {
      // 官方：参数 b=2&a=1 -> 拼成 b2 和 a1 -> 排序得 a1, b2 -> 拼成 a1b2
      expect(buildAli1688CanonicalString(OFFICIAL_URL_PATH, { b: '2', a: '1' })).toBe(
        'param2/1/system/currentTime/1000000a1b2',
      );
    });

    it('签名结果等于官方文档给出的 33E54F4F...', () => {
      expect(signAli1688(OFFICIAL_URL_PATH, { b: '2', a: '1' }, OFFICIAL_SECRET)).toBe(
        OFFICIAL_GOLDEN_SIGN,
      );
    });
  });

  describe('URL path 组装', () => {
    it('不带前导斜杠，且以 appKey 结尾', () => {
      const path = buildAli1688UrlPath('product.search.keywordQuery', '1000000');
      expect(path).toBe(
        'param2/1/com.alibaba.fenxiao.crossborder/product.search.keywordQuery/1000000',
      );
      expect(path.startsWith('/')).toBe(false);
    });

    it('可以指定其他命名空间', () => {
      expect(buildAli1688UrlPath('category.search', 'ak', 'cn.alibaba.open')).toBe(
        'param2/1/cn.alibaba.open/category.search/ak',
      );
    });
  });

  describe('参数归一化', () => {
    it('丢弃 undefined / null / 空字符串', () => {
      const normalized = normalizeAli1688Params({
        pageNo: 1,
        pageSize: undefined,
        keyword: null,
        country: '   ',
        offerId: 0,
      });
      expect(normalized).toEqual([
        ['offerId', '0'],
        ['pageNo', '1'],
      ]);
    });

    it('系统级参数不参与签名', () => {
      const normalized = normalizeAli1688Params({
        pageNo: 1,
        _aop_signature: 'SHOULD_BE_IGNORED',
        _aop_timestamp: '1700000000000',
      });
      expect(normalized).toEqual([['pageNo', '1']]);
    });

    it('按 key ASCII 升序排列', () => {
      const keys = normalizeAli1688Params({
        pageSize: 20,
        country: 'en',
        beginPage: 1,
        categoryId: 9,
      }).map(([key]) => key);
      expect(keys).toEqual(['beginPage', 'categoryId', 'country', 'pageSize']);
    });

    it('布尔与数字转字符串', () => {
      expect(normalizeAli1688Params({ a: true, b: 0, c: false })).toEqual([
        ['a', 'true'],
        ['b', '0'],
        ['c', 'false'],
      ]);
    });
  });

  describe('完整请求构造', () => {
    it('生成 urlPath / url / 表单与签名', () => {
      const signed = buildSignedAli1688Request({
        apiName: 'product.search.keywordQuery',
        appKey: '1000000',
        appSecret: 'test123',
        params: { keyword: 'dress', country: 'en', beginPage: 1, pageSize: 20 },
        timestamp: 1700000000000,
      });

      expect(signed.urlPath).toBe(
        'param2/1/com.alibaba.fenxiao.crossborder/product.search.keywordQuery/1000000',
      );
      expect(signed.url).toBe(
        `https://gw.open.1688.com/openapi/${signed.urlPath}`,
      );
      expect(signed.form._aop_timestamp).toBe('1700000000000');
      expect(signed.form.keyword).toBe('dress');
      // 签名必须能被独立复算出来
      expect(
        signAli1688(
          signed.urlPath,
          { keyword: 'dress', country: 'en', beginPage: 1, pageSize: 20 },
          'test123',
        ),
      ).toBe(signed.sign);
    });

    it('access_token 参与签名', () => {
      const base = { keyword: 'dress' };
      const withoutToken = buildSignedAli1688Request({
        apiName: 'product.search.keywordQuery',
        appKey: 'ak',
        appSecret: 'sk',
        params: base,
        timestamp: 1700000000000,
      });
      const withToken = buildSignedAli1688Request({
        apiName: 'product.search.keywordQuery',
        appKey: 'ak',
        appSecret: 'sk',
        params: { ...base, access_token: 'tok' },
        timestamp: 1700000000000,
      });
      expect(withToken.sign).not.toBe(withoutToken.sign);
      expect(withToken.form.access_token).toBe('tok');
    });

    it('app_secret 为空时直接报错，不发请求', () => {
      expect(() =>
        buildSignedAli1688Request({
          apiName: 'product.search.keywordQuery',
          appKey: 'ak',
          appSecret: '',
        }),
      ).toThrow('app_secret 为空');
    });

    it('时间戳默认是毫秒级', () => {
      const before = Date.now();
      const signed = buildSignedAli1688Request({
        apiName: 'product.search.keywordQuery',
        appKey: 'ak',
        appSecret: 'sk',
      });
      const ts = Number(signed.form._aop_timestamp);
      expect(ts).toBeGreaterThanOrEqual(before);
      // 13 位毫秒时间戳，不是 10 位秒
      expect(String(ts)).toHaveLength(13);
    });
  });
});
