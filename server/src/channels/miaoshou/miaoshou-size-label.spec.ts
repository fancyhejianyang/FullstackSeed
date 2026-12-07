import { cmToInches, formatSizeLabel } from './miaoshou-size-label.service';

/**
 * 尺寸标注的数字口径。
 *
 * temu-image-kit 规范：图片模型最不擅长数字，数字必须来自真实数据、禁止估算，
 * cm/in 换算要可预测。这里单测换算与格式化，确保前端传 cm、脚本画双单位时不失真。
 */
describe('MiaoshouSizeLabel 尺寸换算', () => {
  it('cm 换算英寸：1 位小数，符合 1 inch = 2.54 cm', () => {
    expect(cmToInches(2.54)).toBe(1);
    expect(cmToInches(13)).toBe(5.1);
    expect(cmToInches(14)).toBe(5.5);
    expect(cmToInches(30)).toBe(11.8);
  });

  it('格式化成 "13 cm / 5.1 in"，整数不带多余小数', () => {
    expect(formatSizeLabel(13)).toBe('13 cm / 5.1 in');
    expect(formatSizeLabel(14)).toBe('14 cm / 5.5 in');
    expect(formatSizeLabel(4)).toBe('4 cm / 1.6 in');
    expect(formatSizeLabel(7.5)).toBe('7.5 cm / 3 in');
  });

  it('换算与截图样例一致（14CM / 13CM / 4CM）', () => {
    const labels = [14, 13, 4].map(formatSizeLabel);
    expect(labels).toEqual(['14 cm / 5.5 in', '13 cm / 5.1 in', '4 cm / 1.6 in']);
  });

  // 薄件（挂画厚度、相框厚度常在 1cm 上下）1 位小数会把 0.8cm 写成 0.3in，与实物差一档
  it('薄件（< 2cm）保留 2 位小数', () => {
    expect(formatSizeLabel(0.8)).toBe('0.8 cm / 0.31 in');
    expect(formatSizeLabel(1.5)).toBe('1.5 cm / 0.59 in');
    expect(cmToInches(0.8, 2)).toBe(0.31);
  });
});
