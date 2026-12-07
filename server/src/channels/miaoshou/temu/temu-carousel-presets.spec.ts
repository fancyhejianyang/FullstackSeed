import { buildTemuCarouselPrompts, ensureSixCarouselPrompts } from './temu-carousel-presets';

/**
 * 一套 = 6 张，是「AI 处理完要出 6 张商品图」这条规则的服务端保证：
 * 少一条就少生成一张，用户看到的就是「只生成了 3 张」。
 */
describe('temu-carousel-presets', () => {
  it('固定输出 6 张，名字按 封面/场景/细节/卖点/多角度/尺寸 排序', () => {
    const list = buildTemuCarouselPrompts('护颈枕');
    expect(list).toHaveLength(6);
    expect(list.map((item) => item.name)).toEqual(['封面图', '场景图', '细节图', '卖点图', '多角度图', '尺寸图']);
    expect(list.every((item) => item.ratio === '1:1')).toBe(true);
  });

  it('图生图：品类名只用于场景图的环境描述，封面图不再重复描述商品长相', () => {
    // 封面/细节/卖点/多角/尺寸都以参考图里的商品为准，不再写品类名
    expect(buildTemuCarouselPrompts('护颈枕')[0].prompt).not.toContain('护颈枕');
    // 场景图要靠品类名找对使用环境，缺品类时退化成「该商品」
    expect(buildTemuCarouselPrompts('护颈枕')[1].prompt).toContain('护颈枕');
    expect(buildTemuCarouselPrompts('')[1].prompt).toContain('该商品');
  });

  it('Temu 简洁风格：每条基于参考产品、产品放大完整露出、锁住本体', () => {
    const list = buildTemuCarouselPrompts('收纳盒');
    for (const item of list) {
      expect(item.prompt.length).toBeGreaterThan(40);
      // 图生图：每条都以「基于参考产品」开头，锁住颜色/结构/材质/数量
      expect(item.prompt).toMatch(/^基于参考产品/);
      expect(item.prompt).toMatch(/不改变产品|不改变颜色|完整露出|产品是唯一主角|产品清楚|只放大参考图|产品放大|信息区域明确|一眼看懂/);
    }
    expect(list[0].prompt).toContain('纯白');
    expect(list[0].prompt).toContain('85%-90%');
    // 用户要求：不堆专业摄影参数；Temu 图一眼看懂，不是海报
    expect(list[0].prompt).not.toContain('3/4');
    expect(list[0].prompt).not.toContain('接触阴影');
    expect(list[0].prompt).not.toContain('漫射光帐篷');
    // 溶图融合 + 精修：封面去瑕疵、场景光照一致无接缝（来自候选提示词④①⑤）
    expect(list[0].prompt).toContain('清除瑕疵');
    expect(list[1].prompt).toContain('光照一致');
    expect(list[1].prompt).toContain('无生硬接缝');
    expect(list[2].prompt).toContain('边缘清晰锐利');
    expect(list[3].prompt).toContain('1 个卖点');
    expect(list[5].prompt).toContain('不生成任何数字');
  });

  it('老模板只有 3 条时补到 6 条，已有条目一个字都不改', () => {
    const legacy = [
      { ratio: '1:1', prompt: '白底主图：完整展示外形' },
      { ratio: '1:1', prompt: '场景图：放在真实使用位置' },
      { ratio: '1:1', prompt: '细节图：拍缝线' },
    ];
    const list = ensureSixCarouselPrompts(legacy, '护颈枕');
    expect(list).toHaveLength(6);
    expect(list.slice(0, 3).map((item) => item.prompt)).toEqual(legacy.map((item) => item.prompt));
    expect(list.slice(3).map((item) => item.name)).toEqual(['卖点图', '多角度图', '尺寸图']);
  });

  it('已有 6 条或更多时原样返回，不重复插同一张', () => {
    const six = buildTemuCarouselPrompts('笔筒');
    expect(ensureSixCarouselPrompts(six, '笔筒')).toHaveLength(6);
    const seven = [...six, { ratio: '1:1', name: '套装图', prompt: '套装全家福' }];
    expect(ensureSixCarouselPrompts(seven, '笔筒')).toHaveLength(7);
  });

  it('只缺其中一张时按名字补缺，不改变其它张的顺序', () => {
    const six = buildTemuCarouselPrompts('笔筒');
    const withoutDetail = six.filter((item) => item.name !== '细节图');
    const list = ensureSixCarouselPrompts(withoutDetail, '笔筒');
    expect(list).toHaveLength(6);
    expect(list.filter((item) => item.name === '细节图')).toHaveLength(1);
    expect(list[0].name).toBe('封面图');
  });

  it('空模板直接给完整 6 张', () => {
    expect(ensureSixCarouselPrompts([], '书架')).toHaveLength(6);
    expect(ensureSixCarouselPrompts(null, '书架')).toHaveLength(6);
  });
});
