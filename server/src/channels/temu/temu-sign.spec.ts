import {
  buildSignedTemuParams,
  buildTemuCanonicalString,
  normalizeTemuParams,
  signTemuParams,
  stringifyTemuParamValue,
} from './temu-sign';

/**
 * 黄金用例：期望值由官方文档的拼接规则独立手算得出，用来锁死签名实现，
 * 防止后续重构改错排序方式或漏掉 app_secret 首尾拼接。
 */
describe('Temu 请求签名', () => {
  const appSecret = 'secret';

  describe('canonical string 拼接', () => {
    it('按参数名 ASCII 升序拼接 参数名+参数值', () => {
      const canonical = buildTemuCanonicalString({
        access_token: 'tk',
        app_key: 'ak',
        data_type: 'JSON',
        sendType: 0,
        timestamp: '1711009072',
        type: 'bg.logistics.shipment.confirm',
      });

      expect(canonical).toBe(
        'access_token' +
          'tk' +
          'app_key' +
          'ak' +
          'data_type' +
          'JSON' +
          'sendType' +
          '0' +
          'timestamp' +
          '1711009072' +
          'type' +
          'bg.logistics.shipment.confirm',
      );
    });

    it('对象/数组参数取 JSON 紧凑序列化，内层顺序保持传入顺序', () => {
      const canonical = buildTemuCanonicalString({
        app_key: 'ak',
        sendRequestList: [{ trackingNumber: '270324232756', carrierId: '699272611' }],
        sendType: 0,
      });

      expect(canonical).toBe(
        'app_keyak' +
          'sendRequestList[{"trackingNumber":"270324232756","carrierId":"699272611"}]' +
          'sendType0',
      );
    });

    it('丢弃 undefined / null 参数，避免出现 keyundefined', () => {
      const entries = normalizeTemuParams({ a: 1, b: undefined, c: null, d: '' });
      expect(entries).toEqual([
        ['a', '1'],
        ['d', ''],
      ]);
    });

    it('数字与布尔值不转成 JSON 字面量', () => {
      expect(stringifyTemuParamValue(12)).toBe('12');
      expect(stringifyTemuParamValue(true)).toBe('true');
      expect(stringifyTemuParamValue('x')).toBe('x');
    });
  });

  describe('sign 计算', () => {
    it('匹配独立手算的黄金值（扁平参数）', () => {
      const sign = signTemuParams(
        {
          access_token: 'tk',
          app_key: 'ak',
          data_type: 'JSON',
          sendType: 0,
          timestamp: '1711009072',
          type: 'bg.logistics.shipment.confirm',
        },
        appSecret,
      );
      expect(sign).toBe('87604F3E919296DBE23CA88F1923D78B');
    });

    it('匹配独立手算的黄金值（含嵌套参数）', () => {
      const sign = signTemuParams(
        {
          app_key: 'ak',
          sendRequestList: [{ trackingNumber: '270324232756', carrierId: '699272611' }],
          sendType: 0,
        },
        appSecret,
      );
      expect(sign).toBe('24432035C4283BF94A18C4C8750568D8');
    });

    it('输出 32 位大写十六进制', () => {
      const sign = signTemuParams({ a: 1 }, appSecret);
      expect(sign).toMatch(/^[0-9A-F]{32}$/);
    });

    it('app_secret 不同则签名不同', () => {
      const first = signTemuParams({ a: 1 }, 'secret-a');
      const second = signTemuParams({ a: 1 }, 'secret-b');
      expect(first).not.toBe(second);
    });

    it('缺少 app_secret 时直接报错，而不是静默产生错误签名', () => {
      expect(() => signTemuParams({ a: 1 }, '')).toThrow('app_secret');
    });
  });

  describe('完整请求参数组装', () => {
    it('业务参数平铺到顶层并带上公共参数与 sign', () => {
      const payload = buildSignedTemuParams({
        type: 'bg.order.list.v2.get',
        appKey: 'ak',
        appSecret,
        accessToken: 'tk',
        timestamp: 1711009072,
        request: { pageNumber: 1, pageSize: 20 },
      });

      expect(payload.type).toBe('bg.order.list.v2.get');
      expect(payload.app_key).toBe('ak');
      expect(payload.access_token).toBe('tk');
      expect(payload.timestamp).toBe(1711009072);
      expect(payload.data_type).toBe('JSON');
      expect(payload.pageNumber).toBe(1);
      expect(payload.pageSize).toBe(20);
      expect(String(payload.sign)).toMatch(/^[0-9A-F]{32}$/);
    });

    it('sign 不参与自身签名：与手工按同一参数集计算结果一致', () => {
      const payload = buildSignedTemuParams({
        type: 'bg.order.list.v2.get',
        appKey: 'ak',
        appSecret,
        accessToken: 'tk',
        timestamp: 1711009072,
        request: { pageSize: 20 },
      });

      const manual = signTemuParams(
        {
          type: 'bg.order.list.v2.get',
          app_key: 'ak',
          access_token: 'tk',
          timestamp: 1711009072,
          data_type: 'JSON',
          pageSize: 20,
        },
        appSecret,
      );

      expect(payload.sign).toBe(manual);
    });
  });
});
