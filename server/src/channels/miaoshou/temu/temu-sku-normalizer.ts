import { Injectable } from '@nestjs/common';

type ChosenAttribute = { pid: number; vid: number; name?: string; value?: string };

/**
 * Temu 全托 SKU / 属性的纯数据整形。
 *
 * 从 `MiaoshouTemuFullService` 拆出来的第一块：这些方法只依赖入参，
 * 不碰仓库、不碰 HTTP、不碰 AI，是最容易出错又最容易单测的一层。
 *
 * 妙手对 create 的字段要求没有公开文档，这里的规则都是靠接口报错反推的，
 * 改动前请先看对应方法的注释和 `temu-sku-normalizer.spec.ts`。
 */
@Injectable()
export class TemuSkuNormalizer {
  /**
   * SKU 尺寸重量统一口径：妙手只收纯数字，长度 cm、重量 g。
   * 模型和人手都可能填 "12cm"、"1.2kg"、"350 克"，写入前一律折成数字字符串，
   * 否则会出现「12cm 被当成 12 米」这类物流计费偏差。
   */
  normalizeSkuMeasures(
    skuMap: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(skuMap ?? {})) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        out[key] = value;
        continue;
      }
      const row = { ...(value as Record<string, unknown>) };
      for (const field of ['length', 'width', 'height']) {
        if (row[field] !== undefined) row[field] = this.toMeasure(row[field], 'cm');
      }
      for (const field of ['weight', 'netWeight']) {
        if (row[field] !== undefined && row[field] !== null) {
          row[field] = this.toMeasure(row[field], 'g');
        }
      }
      out[key] = row;
    }
    return out;
  }

  /** 规格文本去掉价格、库存等非规格片段，过长时截断。 */
  cleanSpecText(value: unknown): string {
    return String(value ?? '')
      .replace(/[¥￥]\s*\d+(?:\.\d+)?/g, ' ')
      .replace(/库存\s*\d+\s*个?/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
  }

  /**
   * 模板默认包装尺寸重量兜底。
   *
   * 只填空值，不覆盖模型或采集资料已经给出的真实值；
   * 返回被兜底的字段名，供 `defaultedFields` 逐条记账（例如 `skuMap.0:1.weight`）。
   */
  fillPackageDefaults(
    skuMap: Record<string, unknown>,
    input: {
      length?: number;
      width?: number;
      height?: number;
      weight?: number;
    } | null,
  ): string[] {
    if (!input) return [];
    const fields: string[] = [];
    for (const [key, value] of Object.entries(skuMap ?? {})) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const row = value as Record<string, unknown>;
      for (const field of ['length', 'width', 'height', 'weight'] as const) {
        const fallback = Number(input[field]);
        if (!Number.isFinite(fallback) || fallback <= 0) continue;
        if (String(row[field] ?? '').trim() !== '') continue;
        row[field] = String(fallback);
        fields.push(`skuMap.${key}.${field}`);
      }
    }
    return fields;
  }

  /** 把带单位的度量折成目标单位下的数字字符串；认不出来返回空串，不猜。 */
  toMeasure(value: unknown, target: 'cm' | 'g'): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number') {
      return Number.isFinite(value) && value > 0
        ? String(Math.round(value * 100) / 100)
        : '';
    }
    let text = String(value).replace(/\s+/g, '').toLowerCase();
    if (!text) return '';
    text = text
      .replace(/厘米|公分/g, 'cm')
      .replace(/毫米/g, 'mm')
      .replace(/英寸/g, 'inch')
      .replace(/米/g, 'm')
      .replace(/千克|公斤/g, 'kg')
      .replace(/克/g, 'g')
      .replace(/斤/g, 'jin')
      .replace(/磅/g, 'lb')
      .replace(/盎司/g, 'oz');
    const match = text.match(/(\d+(?:\.\d+)?)(mm|cm|m|inch|in|g|kg|jin|lb|oz)?/);
    if (!match) return '';
    let amount = Number(match[1]);
    if (!Number.isFinite(amount) || amount <= 0) return '';
    const unit = match[2] ?? target;
    if (target === 'cm') {
      if (unit === 'mm') amount /= 10;
      else if (unit === 'm') amount *= 100;
      else if (unit === 'inch' || unit === 'in') amount *= 2.54;
    } else if (unit === 'kg') amount *= 1000;
    else if (unit === 'jin') amount *= 500;
    else if (unit === 'lb') amount *= 453.6;
    else if (unit === 'oz') amount *= 28.35;
    return String(Math.round(amount * 100) / 100);
  }

  /**
   * skuMap 只留妙手认识的字段。归一化时为了在前台显示规格加过 specText 一类的辅助字段，
   * 混进 create 载荷有可能被判成非法参数，写入前统一剔掉。
   */
  stripSkuExtras(skuMap: unknown): Record<string, Record<string, unknown>> {
    // 这些是妙手 create 认的 SKU 字段，多一个少一个都可能被判非法或缺必填
    const allowed = [
      'itemNum',
      'imgUrl',
      'price',
      'suggestedPrice',
      'suggestedPriceCurrencyType',
      'barCode',
      'barCodeType',
      'skuClassification',
      'numberOfPieces',
      'pieceUnitCode',
      'numberOfPiecesNew',
      'pieceNewUnitCode',
      'individuallyPacked',
      'mixedType',
      'totalNetContentNumber',
      'totalNetContentUnitCode',
      'netContentNumber',
      'netContentUnitCode',
      'isSensitive',
      'sensitiveTypes',
      'sensitiveLimit',
      'length',
      'width',
      'height',
      'weight',
      'netWeight',
      'productSkuAccessories',
      'sameReferUrl',
    ];
    const source = (
      skuMap && typeof skuMap === 'object' ? skuMap : {}
    ) as Record<string, unknown>;
    const out: Record<string, Record<string, unknown>> = {};
    for (const [key, value] of Object.entries(source)) {
      if (!value || typeof value !== 'object') continue;
      const row = value as Record<string, unknown>;
      out[key] = Object.fromEntries(
        allowed
          .filter((field) => row[field] !== undefined)
          .map((field) => [field, row[field]]),
      );
    }
    return out;
  }

  /**
   * 条件属性是双向的，而且妙手把依赖挂在**属性值**上而不是 showCondition 里：
   * 「与食品接触部位材质 = 不锈钢」这个 value 自带 `parentVidList: [67313]`，
   * 67313 正是「是否可用于食品接触 = 是」的 vid。只填子属性不填父属性，create 会回：
   * 「属性【与食品接触部位材质】选择【不锈钢】时，父属性【是否可用于食品接触】必须选择【是】」。
   *
   * 所以这里反向遍历：选中值若有 parentVidList，就把对应父属性补到那个值上；
   * 父属性自己可能还有父属性，循环几轮直到稳定。补了什么交给调用方记进 defaultedFields。
   */
  ensureParentAttributes(
    attributes: ChosenAttribute[],
    rules: Array<Record<string, any>>,
  ): { attributes: ChosenAttribute[]; added: string[] } {
    // vid → 它属于哪个属性、叫什么、还要求哪些父取值
    const vidIndex = new Map<
      number,
      { pid: number; ruleName: string; valueName: string; parentVids: number[] }
    >();
    for (const rule of rules) {
      for (const value of Array.isArray(rule.values) ? rule.values : []) {
        vidIndex.set(Number(value.vid), {
          pid: Number(rule.pid),
          ruleName: String(rule.name ?? ''),
          valueName: String(value.name ?? ''),
          parentVids: Array.isArray(value.parentVidList)
            ? (value.parentVidList as unknown[]).map(Number)
            : [],
        });
      }
    }

    const chosen = new Map<number, ChosenAttribute>(
      attributes.map((item) => [Number(item.pid), { ...item }]),
    );
    const added: string[] = [];
    for (let round = 0; round < 4; round += 1) {
      let changed = false;
      for (const attribute of [...chosen.values()]) {
        const info = vidIndex.get(Number(attribute.vid));
        if (!info?.parentVids.length) continue;
        for (const parentVid of info.parentVids) {
          const parent = vidIndex.get(parentVid);
          if (!parent) continue;
          const current = chosen.get(parent.pid);
          if (current && Number(current.vid) === parentVid) continue;
          // 父属性已经有取值、且这个取值也满足本条依赖时保留不动。
          // 依赖列表里常常同时允许"涤纶"和"超细纤维"，无脑取第一个会把资料里写明的材质改掉。
          if (current && info.parentVids.includes(Number(current.vid))) continue;
          chosen.set(parent.pid, {
            pid: parent.pid,
            vid: parentVid,
            name: parent.ruleName,
            value: parent.valueName,
          });
          // 同一父属性被多个子属性同时依赖时只记一次，否则「模板兜底」会显示成"内衬材质 ×20"
          const marker = `attributes.${parent.ruleName}`;
          if (!added.includes(marker)) added.push(marker);
          changed = true;
        }
      }
      if (!changed) break;
    }
    return { attributes: [...chosen.values()], added };
  }

  /**
   * SKU 契约（靠 create 的报错逐层试出来的，妙手没有公开文档）：
   *
   * 1. `saleAttributes[].values[].skuKey` 必填，格式是 `${parentSpecId}:${序号}`；
   * 2. `skuMap` 的键必须等于对应的 skuKey，否则报「商品规格名称不能为空」；
   * 3. 每个 SKU 还要带一组整数枚举，缺一个就报「请设置SKU分类…」：
   *    skuClassification（1=单品，2=同款多件装，3=混合套装）、numberOfPieces + pieceUnitCode
   *    （单品件数与单位，单位只认 1=件 / 2=双 / 3=包，15 会报「单件单位不合法」）、
   *    numberOfPiecesNew + pieceNewUnitCode（共计内含，单位编码只认 1=件，15 会被拒）；
   * 4. 轮播图至少 5 张，少于 5 张直接拒。
   *
   * 这里只做“必要的补全”：已经带了的值不动，缺的按单品默认填，并把补了什么返回给调用方留痕。
   */
  ensureSkuContract(
    skuMap: Record<string, unknown>,
    saleRules: Array<Record<string, any>>,
    specOptions: string[] = [],
  ): {
    skuMap: Record<string, unknown>;
    saleAttributes: Record<string, unknown>[];
    added: string[];
  } {
    const keys = Object.keys(skuMap ?? {});
    if (!keys.length) return { skuMap: skuMap ?? {}, saleAttributes: [], added: [] };

    const filled: Record<string, Record<string, unknown>> = {};
    const added: string[] = [];
    for (const key of keys) {
      const row = { ...((skuMap[key] as Record<string, unknown>) ?? {}) };
      // 枚举值可能来自旧结果/AI 输出（历史上默认填过 15），写入前统一纠正，
      // 否则妙手 create 会直接报「单件单位不合法」。
      const classification = Number(row.skuClassification);
      if (![1, 2, 3].includes(classification)) {
        row.skuClassification = 1;
        if (!added.includes('skuClassification')) added.push('skuClassification');
      }
      const pieces = Number(row.numberOfPieces);
      if (!Number.isInteger(pieces) || pieces < 1) row.numberOfPieces = 1;
      const unitCode = Number(row.pieceUnitCode);
      // 妙手 skuPieceUnitCodeList：1=件、2=双、3=包
      if (![1, 2, 3].includes(unitCode)) {
        row.pieceUnitCode = 1;
        if (!added.includes('pieceUnitCode')) added.push('pieceUnitCode');
      }
      const piecesNew = Number(row.numberOfPiecesNew);
      if (!Number.isInteger(piecesNew) || piecesNew < 1) row.numberOfPiecesNew = 1;
      // pieceNewUnitCodeList 只有 1=件
      if (Number(row.pieceNewUnitCode) !== 1) row.pieceNewUnitCode = 1;
      filled[key] = row;
    }

    // 类目定义了销售属性就必须给规格名，否则 create 直接拒
    const rule =
      saleRules.find((item) => /规格|款式|型号|品类/.test(String(item.name))) ??
      saleRules[0];
    const specId = Number(rule?.parentSpecId) || 0;
    if (!specId) return { skuMap: filled, saleAttributes: [], added };

    const names = keys.map((key, index) => {
      const row = filled[key];
      const text = String((row as Record<string, unknown>).specText ?? '').trim();
      return text || specOptions[index] || (keys.length > 1 ? `规格${index + 1}` : '标准');
    });

    const remapped: Record<string, unknown> = {};
    const values = keys.map((key, index) => {
      const skuKey = `${specId}:${index + 1}`;
      const row = { ...filled[key] };
      delete (row as Record<string, unknown>).specText;
      remapped[skuKey] = row;
      return { skuKey, vid: index + 1, name: names[index] };
    });

    return {
      skuMap: remapped,
      saleAttributes: [
        { name: String(rule?.name ?? '规格'), parentSpecId: specId, values },
      ],
      added,
    };
  }

  /** 把 `{pid, vid}` 还原成妙手要的「完整规则对象 + 选中的 values」 */
  toOfficialAttributes(
    attributes: unknown,
    rules: Record<string, any>[],
  ): Record<string, unknown>[] {
    const index = new Map<number, Record<string, any>>();
    for (const rule of rules) index.set(Number(rule.pid), rule);
    const output: Record<string, unknown>[] = [];
    for (const attribute of Array.isArray(attributes) ? attributes : []) {
      const pid = Number((attribute as Record<string, unknown>)?.pid);
      const vid = Number((attribute as Record<string, unknown>)?.vid);
      const rule = index.get(pid);
      if (!rule) continue;
      const values = (Array.isArray(rule.values) ? rule.values : []).filter(
        (value: Record<string, unknown>) => Number(value.vid) === vid,
      );
      if (!values.length) continue;
      output.push({ ...rule, values });
    }
    return output;
  }
}
