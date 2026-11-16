import { Workbook } from 'exceljs';
import { parseCollectedProductExcel } from './ali1688-excel-import';

async function toBuffer(rows: Array<Array<string | number>>): Promise<Buffer> {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('商品');
  rows.forEach((row) => sheet.addRow(row));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

describe('parseCollectedProductExcel', () => {
  it('按标准表头解析，商品 ID 从链接推导，价格取第一个数字', async () => {
    const buffer = await toBuffer([
      ['商品标题', '商品链接', '主图链接', '批发价'],
      ['折叠硅胶沥水架', 'https://detail.1688.com/offer/978208775883.html', 'https://cbu01.alicdn.com/a.jpg', '¥12.50-15.8'],
    ]);

    const result = await parseCollectedProductExcel(buffer);

    expect(result.headerRow).toBe(1);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      offerId: '978208775883',
      title: '折叠硅胶沥水架',
      detailUrl: 'https://detail.1688.com/offer/978208775883.html',
      imageUrl: 'https://cbu01.alicdn.com/a.jpg',
      price: 12.5,
    });
  });

  it('表头不在第一行时向下扫描找到列名', async () => {
    const buffer = await toBuffer([
      ['采购助手导出', '', ''],
      ['导出时间：2026-11-16', '', ''],
      ['商品名称', '商品URL', '商品ID'],
      ['塑料收纳盒', 'detail.1688.com/offer/123456789.html', '123456789'],
    ]);

    const result = await parseCollectedProductExcel(buffer);

    expect(result.headerRow).toBe(3);
    expect(result.rows[0]).toMatchObject({ title: '塑料收纳盒', offerId: '123456789' });
    // 缺协议时补 https
    expect(result.rows[0].detailUrl).toBe('https://detail.1688.com/offer/123456789.html');
  });

  it('只有商品 ID 时推导详情链接', async () => {
    const buffer = await toBuffer([
      ['标题', '商品 ID'],
      ['宠物玩具球', 654321987],
    ]);

    const result = await parseCollectedProductExcel(buffer);

    expect(result.rows[0].detailUrl).toBe('https://detail.1688.com/offer/654321987.html');
  });

  it('非 1688 链接与缺标题的行进入跳过列表', async () => {
    const buffer = await toBuffer([
      ['标题', '链接'],
      ['淘宝商品', 'https://item.taobao.com/item.htm?id=1'],
      ['', 'https://detail.1688.com/offer/111222333.html'],
      ['正常商品', 'https://detail.1688.com/offer/444555666.html'],
    ]);

    const result = await parseCollectedProductExcel(buffer);

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].title).toBe('正常商品');
    expect(result.skipped.map((item) => item.reason)).toEqual(['不是 1688 商品链接', '缺少商品标题']);
  });

  it('找不到表头时给出明确原因', async () => {
    const buffer = await toBuffer([
      ['随便一列', '另一列'],
      ['数据', '数据'],
    ]);

    const result = await parseCollectedProductExcel(buffer);

    expect(result.headerRow).toBe(0);
    expect(result.rows).toHaveLength(0);
    expect(result.skipped[0].reason).toContain('没有找到表头');
  });

  it('空行不计入错误', async () => {
    const buffer = await toBuffer([
      ['标题', '链接'],
      ['商品 A', 'https://detail.1688.com/offer/111111111.html'],
      ['', ''],
      ['商品 B', 'https://detail.1688.com/offer/222222222.html'],
    ]);

    const result = await parseCollectedProductExcel(buffer);

    expect(result.rows).toHaveLength(2);
    expect(result.skipped).toHaveLength(0);
  });
});
