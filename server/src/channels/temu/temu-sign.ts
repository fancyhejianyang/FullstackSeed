import { createHash } from 'node:crypto';

/**
 * Temu 开放平台请求签名。
 *
 * 官方规则（partner.temu.com「Signature Method for API request」）：
 * 1. 所有请求参数（公共参数 + 业务参数）按参数名首字母 ASCII 升序排列；
 * 2. 按 `参数名 + 参数值` 直接拼接（不带任何分隔符）；
 * 3. 拼成一条长串后，头部和尾部各拼一次 app_secret；
 * 4. 对结果做 MD5，转大写，即为 sign。
 *
 * 两个容易踩的点：
 * - 业务参数是「平铺到顶层」参与排序的，不会被包在 request 里再整体序列化。
 *   官方请求体是 { type, app_key, access_token, sign, timestamp, request: {...} }，
 *   但签名时 request 内部的字段会被提升到顶层逐个参与排序。
 * - 对象/数组类型的参数值取 JSON 紧凑序列化结果（不带空格），
 *   内层字段顺序保持调用方传入的顺序，不再二次排序。
 *
 * 注意：官方文档的嵌套示例在序列化后内层 key 顺序前后不一致（文档排版遗留），
 * 因此单测锁定的是「拼接规则」，而不是文档那个示例串的逐字内容。
 */
export type TemuParams = Record<string, unknown>;

export function stringifyTemuParamValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return JSON.stringify(value);
}

/**
 * 展平并排序：返回 [key, valueString] 数组。
 * undefined / null 会被丢弃（与官方 SDK 的 filter_none 行为一致），
 * 否则会出现 `keyundefined` 这种必然验签失败的结果。
 */
export function normalizeTemuParams(params: TemuParams): Array<[string, string]> {
  return Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]): [string, string] => [key, stringifyTemuParamValue(value)])
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
}

export function buildTemuCanonicalString(params: TemuParams): string {
  return normalizeTemuParams(params)
    .map(([key, value]) => `${key}${value}`)
    .join('');
}

export function signTemuParams(params: TemuParams, appSecret: string): string {
  if (!appSecret) {
    throw new Error('Temu app_secret 为空，无法签名');
  }
  const canonical = buildTemuCanonicalString(params);
  return createHash('md5')
    .update(`${appSecret}${canonical}${appSecret}`, 'utf8')
    .digest('hex')
    .toUpperCase();
}

export interface TemuSignInput {
  type: string;
  appKey: string;
  appSecret: string;
  accessToken: string;
  /** 业务参数：会被平铺到顶层参与排序 */
  request?: TemuParams;
  /** 10 位秒级时间戳，允许过期前后 300 秒 */
  timestamp?: number;
  dataType?: string;
  version?: string;
}

/**
 * 生成带签名的完整请求参数。
 * sign 必须在参数集合确定之后计算，且不参与自身的签名。
 */
export function buildSignedTemuParams(input: TemuSignInput): TemuParams {
  const base: TemuParams = {
    type: input.type,
    app_key: input.appKey,
    access_token: input.accessToken,
    timestamp: input.timestamp ?? Math.floor(Date.now() / 1000),
    data_type: input.dataType ?? 'JSON',
  };
  if (input.version) base.version = input.version;
  if (input.request) {
    for (const [key, value] of Object.entries(input.request)) {
      if (value === undefined) continue;
      base[key] = value;
    }
  }
  return { ...base, sign: signTemuParams(base, input.appSecret) };
}
