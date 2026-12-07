import {
  build1688SuitePrompts,
  build1688SuiteRule,
  ensure1688SuitePrompts,
  is1688SuitePrompt,
  parse1688Slot,
  strip1688Marker,
  SUITE_1688_SIZE_MARKER,
} from './temu-1688-suite-presets';

describe('temu-1688-suite-presets', () => {
  it('默认输出 7 张 1688 槽位 + 1 张项目尺寸图', () => {
    const list = build1688SuitePrompts('护颈枕');
    expect(list).toHaveLength(8);
    expect(list.map((item) => item.name)).toEqual([
      '白底主图', '主图1', '主图2', '细节1', '细节2', '场景1', '场景2', '尺寸图',
    ]);
    expect(list.every((item) => item.ratio === '1:1')).toBe(true);
  });

  it('includeSize=false 时严格 7 张', () => {
    expect(build1688SuitePrompts('护颈枕', false)).toHaveLength(7);
  });

  it('七张生成槽位都带 1688 槽位标记，尺寸图带项目标记', () => {
    const list = build1688SuitePrompts('收纳盒');
    for (const item of list.slice(0, 7)) {
      expect(item.prompt).toMatch(/^【1688套图｜[a-z0-9_]+】/);
      expect(is1688SuitePrompt(item.prompt)).toBe(true);
    }
    expect(list[7].prompt.startsWith(SUITE_1688_SIZE_MARKER)).toBe(true);
    expect(is1688SuitePrompt(list[7].prompt)).toBe(false);
  });

  it('风格前缀 + 品类名进入主图/细节/场景，白底不重复描述品类', () => {
    const list = build1688SuitePrompts('香薰蜡烛');
    expect(list[0].prompt).not.toContain('香薰蜡烛');
    expect(list[1].prompt).toContain('香薰蜡烛');
    expect(list[1].prompt).toContain('极简静物摄影｜柔和窗光｜自然木纹质感');
    expect(list[2].prompt).toContain('侧后 45°');
    expect(list[3].prompt).toContain('微距');
    expect(list[5].prompt).toContain('窗台');
  });

  it('槽位标记可解析、可剥离', () => {
    const prompt = build1688SuitePrompts('笔筒')[1].prompt;
    expect(parse1688Slot(prompt)).toBe('main_1');
    expect(strip1688Marker(prompt)).not.toContain('【1688套图｜');
    expect(strip1688Marker(prompt)).toContain('完整展示图中的笔筒');
  });

  it('白底槽位与实景槽位的总纲方向相反', () => {
    const white = build1688SuitePrompts('笔筒')[0].prompt;
    const main = build1688SuitePrompts('笔筒')[1].prompt;
    expect(build1688SuiteRule(white)).toContain('保持纯白无缝背景');
    expect(build1688SuiteRule(main)).toContain('严禁纯白、白底、无缝影棚');
    expect(build1688SuiteRule(main)).toContain('同一套七张共用同一个风格前缀');
  });

  it('老 6 张 Temu 模板会被整套替换为 1688 预设', () => {
    const legacy = [
      { ratio: '1:1', name: '封面图', prompt: '基于参考产品图生成白底主图' },
      { ratio: '1:1', name: '场景图', prompt: '基于参考产品图生成场景图' },
    ];
    const list = ensure1688SuitePrompts(legacy, '收纳盒');
    expect(list).toHaveLength(8);
    expect(list[0].prompt).toContain('【1688套图｜white_background】');
    expect(list[7].prompt.startsWith(SUITE_1688_SIZE_MARKER)).toBe(true);
  });

  it('模型按新命名给出 7 张但没有槽位标记时，补标记并保留它的 prompt', () => {
    const named = [
      { ratio: '1:1', name: '白底主图', prompt: '纯白背景，产品居中' },
      { ratio: '1:1', name: '主图1', prompt: '正面平视，木纹桌面' },
      { ratio: '1:1', name: '主图2', prompt: '侧后 45°，展示背面' },
      { ratio: '1:1', name: '细节1', prompt: '微距拍纹理' },
      { ratio: '1:1', name: '细节2', prompt: '局部放大做工' },
      { ratio: '1:1', name: '场景1', prompt: '客厅使用场景' },
      { ratio: '1:1', name: '场景2', prompt: '窗边侧光场景' },
    ];
    const list = ensure1688SuitePrompts(named, '收纳盒');
    expect(list).toHaveLength(8);
    expect(list[1].prompt).toBe('【1688套图｜main_1】正面平视，木纹桌面');
    expect(list[6].prompt).toBe('【1688套图｜scene_2】窗边侧光场景');
    expect(list[7].name).toBe('尺寸图');
  });

  it('已是 1688 套图时只补缺槽位，不改已有 prompt', () => {
    const seven = build1688SuitePrompts('收纳盒', false);
    const withoutScene2 = seven.filter((item) => item.name !== '场景2');
    const list = ensure1688SuitePrompts(withoutScene2, '收纳盒', false);
    expect(list).toHaveLength(7);
    expect(list.filter((item) => item.name === '场景2')).toHaveLength(1);
    expect(list[0].prompt).toBe(seven[0].prompt);
  });
});
