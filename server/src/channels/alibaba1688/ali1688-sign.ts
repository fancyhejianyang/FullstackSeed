import { createHmac } from 'node:crypto';

/**
 * 1688 开放平台请求签名。
 *
 * 官方规则（open.1688.com/doc/signature.htm「API签名串组装规则」）：
 * 1. 取 urlPath：从 `param2` 开始截取到 `?` 为止，**不带前导斜杠**。
 *    形如 `param2/1/{namespace}/{apiName}/{appKey}`；
 * 2. 每个参数的 key 与 value 直接拼在一起（`b2`、`a1`），
 *    再按参数名首字母 ASCII 升序排序，依次拼接；
 * 3. 合并两个签名因子：`s = urlPath + 拼装参数串`；
 * 4. `sign = uppercase(hex(hmac_sha1(s, appSecret)))`。
 *
 * 官方给出的基准用例（本文件单测锁定）：
 *   urlPath = param2/1/system/currentTime/1000000
 *   params  = { b: 2, a: 1 }
 *   secret  = test123
 *   => 33E54F4F7B989E3E0E912D3FBD2F1A03CA7CCE88
 *
 * 三个最容易写错的地方：
 * - **urlPath 参与签名**。漏掉它签名永远对不上，而网关只回一句 "sign error"，
 *   看不出任何原因。这是 1688 和淘宝 TOP 最大的区别（TOP 的 secret 两端包夹 MD5）。
 * - 结果是 **hex 后转大写**，不是 Base64。网上不少文章写成 Base64，是错的。
 * - 系统级参数 `_aop_signature` / `_aop_timestamp` **不参与**签名；
 *   但 `access_token` 属于业务参数，**参与**签名。
 */
export const ALI1688_NAMESPACE = 'com.alibaba.fenxiao.crossborder';

export const ALI1688_GATEWAY = 'https://gw.open.1688.com/openapi';

/** 签名时排除了系统级参数，它们是在签名计算完成之后才追加的。 */
export const ALI1688_SYSTEM_PARAMS = ['_aop_signature', '_aop_timestamp', '_aop_responseFormat'];

export type Ali1688ParamValue = string | number | boolean | null | undefined;
export type Ali1688Params = Record<string, Ali1688ParamValue>;

/** 对象与数组按紧凑 JSON 序列化，与平台侧对复合参数的期望一致。 */
export function stringifyAli1688Value(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return JSON.stringify(value);
}

/**
 * 过滤空值：undefined / null 直接丢弃（否则会出现 `pageNonull` 这种必然验签失败的串），
 * 空字符串也丢弃，因为平台把它等价于「未传」。
 */
export function normalizeAli1688Params(params: Ali1688Params): Array<[string, string]> {
  return Object.entries(params)
    .filter(([key, value]) => {
      if (ALI1688_SYSTEM_PARAMS.includes(key)) return false;
      if (value === undefined || value === null) return false;
      if (typeof value === 'string' && value.trim() === '') return false;
      return true;
    })
    .map(([key, value]): [string, string] => [key, stringifyAli1688Value(value)])
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
}

export function buildAli1688UrlPath(
  apiName: string,
  appKey: string,
  namespace: string = ALI1688_NAMESPACE,
): string {
  return `param2/1/${namespace}/${apiName}/${appKey}`;
}

export function buildAli1688CanonicalString(urlPath: string, params: Ali1688Params): string {
  const canonical = normalizeAli1688Params(params)
    .map(([key, value]) => `${key}${value}`)
    .join('');
  return `${urlPath}${canonical}`;
}

export function signAli1688(urlPath: string, params: Ali1688Params, appSecret: string): string {
  if (!appSecret) {
    throw new Error('1688 app_secret 为空，无法签名');
  }
  const raw = buildAli1688CanonicalString(urlPath, params);
  return createHmac('sha1', appSecret).update(raw, 'utf8').digest('hex').toUpperCase();
}

export interface Ali1688SignInput {
  apiName: string;
  appKey: string;
  appSecret: string;
  /** 业务参数（含 access_token 时要放进来，它参与签名） */
  params?: Ali1688Params;
  /** 毫秒时间戳，官方要求毫秒；传秒会一直验签失败 */
  timestamp?: number;
  namespace?: string;
}

export interface Ali1688SignedRequest {
  /** 形如 param2/1/com.alibaba.fenxiao.crossborder/xxx/{appKey}，可直接拼到网关域名后 */
  urlPath: string;
  /** 完整请求地址 */
  url: string;
  /** 待提交的表单体（业务参数 + _aop_signature + _aop_timestamp） */
  form: Record<string, string>;
  sign: string;
}

export function buildSignedAli1688Request(input: Ali1688SignInput): Ali1688SignedRequest {
  const urlPath = buildAli1688UrlPath(input.apiName, input.appKey, input.namespace);
  const params = input.params ?? {};
  const sign = signAli1688(urlPath, params, input.appSecret);

  const form: Record<string, string> = {};
  for (const [key, value] of normalizeAli1688Params(params)) {
    form[key] = value;
  }
  form._aop_signature = sign;
  form._aop_timestamp = String(input.timestamp ?? Date.now());

  return {
    urlPath,
    url: `${ALI1688_GATEWAY}/${urlPath}`,
    form,
    sign,
  };
}
