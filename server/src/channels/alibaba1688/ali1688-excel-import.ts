import { Workbook, type Row } from 'exceljs';

/**
 * 1688 采集库 Excel 导入解析。
 *
 * 来源是人工整理的表格（1688 官方采购助手导出的商品表、运营自己维护的选品表），
 * 列名不固定，所以按别名表匹配表头，不要求固定列顺序；表头也不一定在第一行
 * （很多导出前面有标题行、说明行），扫描前 20 行找第一个能同时认出「标题」和
 * 「链接 / 商品 ID」的行作为表头。
 *
 * 只做解析与归一化，入库统一走 collectFromBrowser，保证和浏览器插件同一条路径、
 * 同一套去重规则（按 offerId upsert）。
 */

export const EXCEL_IMPORT_MAX_ROWS = 2000;
/** 表头最多往下找 20 行 */
const HEADER_SCAN_ROWS = 20;

export interface ExcelImportRow {
  offerId: string;
  title: string;
  detailUrl: string;
  imageUrl?: string;
  price?: number;
}

export interface ExcelImportSkip {
  row: number;
  reason: string;
}

export interface ExcelImportParseResult {
  rows: ExcelImportRow[];
  skipped: ExcelImportSkip[];
  /** 表头所在行号（1 基），没找到表头时为 0 */
  headerRow: number;
}

const COLUMN_ALIASES = {
  title: ['商品标题', '标题', '商品名称', '产品名称', '品名', 'title', 'name', 'productname'],
  detailUrl: ['商品链接', '详情链接', '商品地址', '商品url', '链接', 'url', 'detailurl', '1688链接', 'offerurl'],
  offerId: ['商品id', '商品编号', '货品id', 'offerid', 'id'],
  imageUrl: ['主图', '主图链接', '图片', '图片地址', '图片链接', 'imageurl', 'imgurl', 'image'],
  price: ['批发价', '采购价', '成本价', '单价', '价格', 'price'],
} as const;

type ColumnKey = keyof typeof COLUMN_ALIASES;

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\s_\-:：()（）[\]]/g, '')
    .trim();
}

/** 表头 → 列号（1 基）。同一列名出现多次时先命中的生效。 */
function mapHeaderRow(row: Row): Partial<Record<ColumnKey, number>> {
  const mapping: Partial<Record<ColumnKey, number>> = {};
  row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const text = normalizeHeader(cellText(cell));
    if (!text) return;
    for (const key of Object.keys(COLUMN_ALIASES) as ColumnKey[]) {
      if (mapping[key]) continue;
      if (COLUMN_ALIASES[key].some((alias) => text === alias || text.includes(alias))) {
        mapping[key] = colNumber;
        return;
      }
    }
  });
  return mapping;
}

/** 单元格转文本：富文本取拼接结果，公式取结果值，超链接取文本或地址。 */
function cellText(cell: { value: unknown }): string {
  const value = cell.value as any;
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map((part: any) => String(part?.text ?? '')).join('');
    if (value.text !== undefined) return String(value.text ?? '');
    if (value.hyperlink) return String(value.text || value.hyperlink);
    if (value.result !== undefined) return String(value.result ?? '');
  }
  return String(value);
}

function cellValue(cell: { value: unknown }): unknown {
  const value = cell.value as any;
  if (value && typeof value === 'object') {
    if (value.hyperlink) return value.hyperlink;
    if (value.result !== undefined) return value.result;
    if (value.text !== undefined) return value.text;
  }
  return value;
}

/** 链接归一化：补协议、去掉追踪参数之外的空白；非 1688 链接交给上游过滤。 */
function normalizeUrl(raw: string): string {
  const text = raw.trim();
  if (!text) return '';
  const withScheme = text.startsWith('//') ? `https:${text}` : text;
  return /^https?:\/\//i.test(withScheme) ? withScheme : `https://${withScheme}`;
}

function parseOfferId(raw: string): string {
  const match = raw.match(/\d{6,}/);
  return match ? match[0] : '';
}

/** 「¥12.50」「12.5-15.8 元」「12.5/件」都取第一个价格数字。 */
function parsePrice(raw: string): number | undefined {
  const match = raw.replace(/,/g, '').match(/\d+(?:\.\d+)?/);
  if (!match) return undefined;
  const value = Number(match[0]);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

export async function parseCollectedProductExcel(buffer: Buffer): Promise<ExcelImportParseResult> {
  const workbook = new Workbook();
  await workbook.xlsx.load(buffer as never);
  const sheet = workbook.worksheets[0];
  if (!sheet) return { rows: [], skipped: [{ row: 0, reason: '文件里没有工作表' }], headerRow: 0 };

  let headerRow = 0;
  let mapping: Partial<Record<ColumnKey, number>> = {};
  const scanLimit = Math.min(sheet.rowCount || 0, HEADER_SCAN_ROWS);
  for (let rowNumber = 1; rowNumber <= scanLimit; rowNumber += 1) {
    const candidate = mapHeaderRow(sheet.getRow(rowNumber));
    if (candidate.title && (candidate.detailUrl || candidate.offerId)) {
      headerRow = rowNumber;
      mapping = candidate;
      break;
    }
  }
  if (!headerRow) {
    return {
      rows: [],
      skipped: [{ row: 0, reason: '没有找到表头：需要「商品标题」列，以及「商品链接」或「商品 ID」列' }],
      headerRow: 0,
    };
  }

  const rows: ExcelImportRow[] = [];
  const skipped: ExcelImportSkip[] = [];
  const lastRow = Math.min(sheet.rowCount || 0, headerRow + EXCEL_IMPORT_MAX_ROWS);
  for (let rowNumber = headerRow + 1; rowNumber <= lastRow; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const read = (key: ColumnKey) => (mapping[key] ? cellText(row.getCell(mapping[key]!)) : '');
    const rawTitle = read('title').trim();
    const rawUrl = normalizeUrl(read('detailUrl'));
    const rawOfferId = parseOfferId(read('offerId') || rawUrl);
    if (!rawTitle && !rawUrl && !rawOfferId) continue; // 空行直接跳过，不算错误
    if (!rawTitle) {
      skipped.push({ row: rowNumber, reason: '缺少商品标题' });
      continue;
    }
    const detailUrl = rawUrl || (rawOfferId ? `https://detail.1688.com/offer/${rawOfferId}.html` : '');
    if (!detailUrl) {
      skipped.push({ row: rowNumber, reason: '缺少商品链接，且无法从商品 ID 推导' });
      continue;
    }
    if (!/^https:\/\/(?:[^/]+\.)?1688\.com\//i.test(detailUrl)) {
      skipped.push({ row: rowNumber, reason: '不是 1688 商品链接' });
      continue;
    }
    const offerId = rawOfferId || parseOfferId(detailUrl);
    if (!offerId) {
      skipped.push({ row: rowNumber, reason: '链接里没有商品 ID' });
      continue;
    }
    const imageRaw = read('imageUrl').trim();
    const imageUrl = imageRaw ? normalizeUrl(imageRaw) : undefined;
    rows.push({
      offerId,
      title: rawTitle,
      detailUrl,
      ...(imageUrl && /^https:\/\//i.test(imageUrl) ? { imageUrl } : {}),
      ...(parsePrice(read('price')) !== undefined ? { price: parsePrice(read('price')) } : {}),
    });
  }

  return { rows, skipped, headerRow };
}

/** 生成一份可直接交给官方采购助手对照的模板表头（供前端下载空模板）。 */
export const EXCEL_IMPORT_TEMPLATE_HEADERS = ['商品标题', '商品链接', '商品 ID', '主图链接', '批发价'] as const;
