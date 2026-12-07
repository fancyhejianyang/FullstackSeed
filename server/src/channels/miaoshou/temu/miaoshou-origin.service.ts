import { Injectable } from '@nestjs/common';
import { MiaoshouClientService } from '../miaoshou-client.service';
import { MIAOSHOU_FULL } from '../miaoshou-endpoints';

export type OriginProvince = {
  code: string;
  name?: string;
  chineseName?: string;
};
export type OriginCountry = {
  code?: string;
  shortName?: string;
  chineseName?: string;
  name?: string;
  province?: OriginProvince[];
};

/** 产地字典缓存有效期（与类目树一致，10 分钟） */
const ORIGIN_CACHE_TTL = 10 * 60 * 1000;

/**
 * 产地解析。
 *
 * 妙手的 `productOriginProvince` 既不收中文名也不收行政区划码，
 * 只收它自己的地区 ID（例如广东省 = 43000000000006），这份表只能从接口取。
 * 所以「中文省份名 → 地区 ID」的换算必须有字典，认不出来要返回空串让上层记缺项，不能猜。
 */
@Injectable()
export class MiaoshouOriginService {
  private cache: { at: number; countries: OriginCountry[] } | null = null;

  constructor(private readonly client: MiaoshouClientService) {}

  /** 产地字典。 */
  async loadOriginCountries(): Promise<OriginCountry[]> {
    const cached = this.cache;
    if (cached && Date.now() - cached.at < ORIGIN_CACHE_TTL) {
      return cached.countries;
    }
    const raw = await this.client.post<Record<string, unknown>>(
      MIAOSHOU_FULL.originOptions,
      {},
    );
    const envelope = (raw ?? {}) as Record<string, unknown>;
    const data = (envelope.data ?? envelope) as Record<string, unknown>;
    const payload = (
      data.data && typeof data.data === 'object' ? data.data : data
    ) as Record<string, unknown>;
    const countries = (
      Array.isArray(payload.productOriginCountries)
        ? payload.productOriginCountries
        : []
    ) as OriginCountry[];
    this.cache = { at: Date.now(), countries };
    return countries;
  }

  /** 前端/模板用的产地选项：国家 + 省份的 code/名称，去掉空节点。 */
  async optionList() {
    const countries = await this.loadOriginCountries();
    return countries
      .map((country) => ({
        code: String(country.shortName ?? country.code ?? ''),
        name: String(country.chineseName ?? country.name ?? ''),
        provinces: (Array.isArray(country.province) ? country.province : [])
          .map((province) => ({
            code: String(province.code ?? ''),
            name: String(province.chineseName ?? province.name ?? ''),
          }))
          .filter((province) => province.code && province.name),
      }))
      .filter((country) => country.code);
  }

  /** Temu 平台规则：产地为中国时必须选到省份，否则写入直接被驳回。 */
  requiresChinaProvince(info: Record<string, unknown>): boolean {
    const country = String(info.productOriginCountry ?? '');
    const province = String(info.productOriginProvince ?? '').trim();
    return /中国|china|cn$/i.test(country) && !province;
  }

  /**
   * 把 "广东省 / 广东 / Guangdong / 43000000000006" 统一折成妙手认的地区 ID。
   * 认不出来返回空串，交给上层记 missingFields，不要瞎猜一个值写进去。
   */
  resolveProvinceCode(
    countries: OriginCountry[],
    countryValue: unknown,
    provinceValue: unknown,
  ): string {
    const text = String(provinceValue ?? '').trim();
    if (!text) return '';
    if (/^\d{8,}$/.test(text)) return text;
    const country = this.normalizeCountry(countryValue) || 'CN';
    const node =
      countries.find(
        (item) => String(item.shortName ?? '').toUpperCase() === country,
      ) ??
      (/CN/.test(country)
        ? countries.find(
            (item) => String(item.shortName ?? '').toUpperCase() === 'CN',
          )
        : undefined);
    const provinces = Array.isArray(node?.province)
      ? (node!.province as OriginProvince[])
      : [];
    if (!provinces.length) return '';
    const exact = provinces.find(
      (province) =>
        String(province.code) === text ||
        String(province.chineseName ?? '') === text ||
        String(province.name ?? '').toLowerCase() === text.toLowerCase(),
    );
    if (exact) return String(exact.code);
    const target = this.bareRegionName(text);
    const loose = provinces.find(
      (province) =>
        this.bareRegionName(province.chineseName) === target ||
        this.bareRegionName(province.name) === target,
    );
    return loose ? String(loose.code) : '';
  }

  normalizeCountry(value: unknown): string {
    const text = String(value ?? '').trim();
    if (!text) return '';
    if (/^(中国|中国大陆|china|cn|中国内地)$/i.test(text)) return 'CN';
    if (/^[A-Za-z]{2}$/.test(text)) return text.toUpperCase();
    return text;
  }

  /**
   * 制造地（manufacturingLocationRegionShortNameList）只收国家的两位短码。
   *
   * AI 很容易把产地省份（"广东省"）写进这个字段，妙手直接报「制造地存在无效国家」并拒绝建品。
   * 这里按国家字典把能认的值折成 shortName（CN/US…），认不出来的丢弃；
   * 全空时退回商品产地国家，保证不会把省份写进去。
   */
  resolveManufacturingCountries(
    countries: OriginCountry[],
    values: unknown,
    countryValue: unknown,
  ): string[] {
    const list = Array.isArray(values) ? values : [];
    const picked: string[] = [];
    for (const item of list) {
      const code = this.matchCountryCode(countries, item);
      if (code && !picked.includes(code)) picked.push(code);
    }
    if (picked.length) return picked;
    const fallback =
      this.matchCountryCode(countries, countryValue) || this.normalizeCountry(countryValue);
    return /^[A-Z]{2}$/.test(fallback) ? [fallback] : [];
  }

  /** 值 → 国家两位短码；认不出返回空串（省份名会落到这里）。 */
  private matchCountryCode(countries: OriginCountry[], value: unknown): string {
    const text = String(value ?? '').trim();
    if (!text) return '';
    const upper = text.toUpperCase();
    const byShort = countries.find(
      (country) => String(country.shortName ?? '').toUpperCase() === upper,
    );
    if (byShort) return upper;
    const lower = text.toLowerCase();
    const byName = countries.find((country) =>
      [country.name, country.chineseName].some(
        (name) => String(name ?? '').trim().toLowerCase() === lower,
      ),
    );
    if (byName) return String(byName.shortName ?? '').toUpperCase();
    // 只写了"中国"这类简称时，normalizeCountry 能给出 CN
    const normalized = this.normalizeCountry(text);
    return /^[A-Z]{2}$/.test(normalized) ? normalized : '';
  }

  /** 省份"省/市/自治区/壮族…"后缀在字典里是有的，比对时两侧都去掉。 */
  private bareRegionName(value: unknown): string {
    return String(value ?? '')
      .replace(/[（(][^)）]*[)）]/g, '')
      .replace(/(特别行政区|维吾尔自治区|壮族自治区|回族自治区|自治区|省|市)/g, '')
      .replace(/\s+/g, '')
      .trim()
      .toLowerCase();
  }
}
