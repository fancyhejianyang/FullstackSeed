import {
  AI_MATERIAL_VIDEO_DURATIONS,
  AI_MATERIAL_VIDEO_RATIOS,
  AI_MATERIAL_VIDEO_REFERENCE_LIMIT_BYTES,
  WARM_POSTER_TEMU_RULE_HEAD,
  WARM_POSTER_TEMU_RULE_HEAD_SIZE,
  buildMaterialPrompt,
  buildWarmPosterTemuRule,
  isSizeShotPrompt,
  pickEcomPosterStyle,
  shouldApplyWarmPoster,
} from './ai-material.constants';
import { build1688SuitePrompts } from '../channels/miaoshou/temu/temu-1688-suite-presets';

describe('buildMaterialPrompt', () => {
  it('同步 Wan 3.0 的视频画幅、时长和参考图上限', () => {
    expect(AI_MATERIAL_VIDEO_RATIOS).toContain('21:9');
    expect(AI_MATERIAL_VIDEO_DURATIONS).toEqual([
      -1,
      ...Array.from({ length: 29 }, (_, index) => index + 2),
    ]);
    expect(AI_MATERIAL_VIDEO_REFERENCE_LIMIT_BYTES).toBe(20 * 1024 * 1024);
  });

  it('按默认要求、用户提示词和风格组合且不执行额外润色', () => {
    expect(
      buildMaterialPrompt({
        prompt: '一只站在山顶的猫',
        styleKey: 'cinematic',
        defaultRequirement: '无文字、无水印',
      }),
    ).toBe(
      '无文字、无水印\n一只站在山顶的猫\n画面风格：电影级构图，戏剧化光影，层次丰富，氛围感强',
    );
  });

  it('自定义风格只使用用户保存的风格描述', () => {
    expect(
      buildMaterialPrompt({
        prompt: '海边日落',
        styleKey: 'custom',
        customStyle: '复古丝网印刷',
      }),
    ).toBe('海边日落\n画面风格：复古丝网印刷');
  });

  it('暖调电商海报风格按主体自动选风格并保留用户提示词', () => {
    // 宠物软品（默认）→ 暖棕琥珀金
    const plush = buildMaterialPrompt({
      prompt: '一只姜黄色长颈鹿毛绒玩具',
      styleKey: 'warmEcomPoster',
    });
    expect(plush).toContain('一只姜黄色长颈鹿毛绒玩具');
    expect(plush).toContain('画面风格：竖版4:5暖棕琥珀金居家电商海报');
    expect(plush).toContain('琥珀金');

    // 小家电 → 宝蓝明亮
    const appliance = buildMaterialPrompt({
      prompt: '一款无线宠物饮水机，3L 容量',
      styleKey: 'warmEcomPoster',
    });
    expect(appliance).toContain('画面风格：竖版4:5宝蓝明亮居家电商海报');
    expect(appliance).toContain('宝蓝');

    // 木质家具 → 暖木陶土
    const furniture = buildMaterialPrompt({
      prompt: '胡桃木双层边几，黑色钢架',
      styleKey: 'warmEcomPoster',
    });
    expect(furniture).toContain('画面风格：竖版4:5暖木陶土居家电商海报');
    expect(furniture).toContain('赤陶橙');

    // 首饰收纳 → 雅致奶油轻奢
    const jewelry = buildMaterialPrompt({
      prompt: '三层旋转首饰收纳盒，透明 PET 材质',
      styleKey: 'warmEcomPoster',
    });
    expect(jewelry).toContain('画面风格：竖版4:5雅致奶油轻奢电商海报');
    expect(jewelry).toContain('衬线体单色大标题');

    // 咖啡器具 → 暖棕咖啡手作
    const coffee = buildMaterialPrompt({
      prompt: '手摇咖啡磨豆机，实木机身陶瓷磨芯',
      styleKey: 'warmEcomPoster',
    });
    expect(coffee).toContain('画面风格：竖版4:5暖棕咖啡手作电商海报');
    expect(coffee).toContain('cm + 英寸双单位');
  });

  it('pickEcomPosterStyle 对五类主体做粗粒度路由', () => {
    expect(pickEcomPosterStyle('藤编收纳筐')).toBe('woodTerracotta');
    expect(pickEcomPosterStyle('智能扫地机器人')).toBe('blueBright');
    expect(pickEcomPosterStyle('陶瓷碗')).toBe('amberCream');
    expect(pickEcomPosterStyle('三层旋转首饰盒')).toBe('elegantCream');
    expect(pickEcomPosterStyle('手摇咖啡磨豆机')).toBe('coffeeCraft');
    expect(pickEcomPosterStyle('未知品类')).toBe('amberCream');
  });

  it('Temu 非尺寸图按主体注入对应海报风格总纲，且追加在原分镜提示词之后', () => {
    const prompt = '【Temu风格总纲】基于参考产品图生成封面图，胡桃木边几产品完整露出';
    expect(shouldApplyWarmPoster(prompt)).toBe(true);
    const result = buildMaterialPrompt({ prompt, styleKey: 'original' });
    const rule = buildWarmPosterTemuRule(prompt);
    expect(result).toContain(WARM_POSTER_TEMU_RULE_HEAD);
    expect(result).toContain(rule);
    expect(result).toContain('赤陶橙');
    // 总纲必须排在原分镜之后：模型对靠后的指令权重更高，放前面会被白底指令压过
    expect(result.indexOf(WARM_POSTER_TEMU_RULE_HEAD)).toBeGreaterThan(
      result.indexOf('胡桃木边几产品完整露出'),
    );
    expect(result).toContain('严禁纯白');
  });

  it('海报总纲要求画出标题与图标条版式，不能退化成静物商品摄影', () => {
    // 曾经的写法只要求"画面留白、不生成文字"，实测生成结果是纯场景摄影，
    // 与参考图的大标题 + 图标条 + 信息卡完全不同，这里锁死版式要求。
    expect(WARM_POSTER_TEMU_RULE_HEAD).toContain('必须是一张已经排好版的电商海报');
    expect(WARM_POSTER_TEMU_RULE_HEAD).toContain('超大英文标题');
    expect(WARM_POSTER_TEMU_RULE_HEAD).toContain('信息卡');
    expect(WARM_POSTER_TEMU_RULE_HEAD).toContain('拼写正确');
    expect(WARM_POSTER_TEMU_RULE_HEAD).not.toContain('留白供后期排版');
  });

  it('Temu 分镜里写死的白底/禁文字/非海报指令会被改写，不与海报总纲打架', () => {
    // 真实线上 prompt（厨房工具套装模板的分镜），一条里「纯白」出现多次
    const prompt = [
      '【Temu风格总纲】基于参考产品图生成 Temu 跨境电商商品图，图生图而非海报：产品清楚、卖点直接；',
      '【主体与卖点】厨房工具套装完整露出、占画面主体不拍小；不堆元素、不做海报式排版；',
      '【限制词】严格保持商品形状、颜色、材质、数量不变；不重绘、不增减配件；',
      '【画面与规格】主图 1:1 纯白 RGB(255,255,255) 无缝背景、主体居中占 85%-90%；',
      '禁止文字、水印、Logo、边框、价格标签、促销符号、拼贴与模特；【材质提示】按主材质补一句布光即可。',
    ].join('');
    const result = buildMaterialPrompt({ prompt, styleKey: 'original' });
    const head = result.slice(0, result.indexOf(WARM_POSTER_TEMU_RULE_HEAD));
    // 分镜部分不能再残留白底与"非海报/禁文字"口径
    expect(head).not.toContain('纯白');
    expect(head).not.toContain('图生图而非海报');
    expect(head).not.toContain('不做海报式排版');
    expect(head).not.toContain('禁止文字');
    expect(head).not.toContain('信息区留白');
    expect(head).toContain('暖调实景背景');
    expect(head).toContain('必须按电商海报版式排好标题与图标条');
    // 海报统一竖版 4:5，主体不再按白底图的 85%-90% 塞满
    expect(head).toContain('主图 4:5');
    expect(head).not.toContain('85%-90%');
    // 产品保真要求必须还在
    expect(head).toContain('严格保持商品形状');
    expect(head).toContain('禁止水印');
  });

  it('"禁止文字、水印、Logo"改写后不能把水印变成被允许的东西', () => {
    // 上一版只替换"禁止文字"四个字，会产出「只允许英文标题、水印、Logo、边框」——语义反转
    const prompt =
      '基于参考产品图生成封面图，纯白背景 RGB(255,255,255)，禁止文字、水印、Logo、边框、价格标签。';
    const result = buildMaterialPrompt({ prompt, styleKey: 'original' });
    const head = result.slice(0, result.indexOf(WARM_POSTER_TEMU_RULE_HEAD));
    expect(head).toContain('禁止水印、Logo、边框、价格标签');
    expect(head).not.toContain('标题与短标签、水印');
    // 白底色值必须一起清掉，不能留下「暖调实景背景 RGB(255,255,255)」
    expect(head).not.toContain('RGB(255,255,255)');
    expect(head).toContain('暖调实景背景');
  });

  it('"不加道具"改写成可加场景道具，但不放开件数与颜色', () => {
    const prompt = '基于参考产品图生成 Temu 白底主图：每件完整入画、展示材质与配色，不加道具，不改变件数与颜色。';
    const result = buildMaterialPrompt({ prompt, styleKey: 'original' });
    expect(result).toContain('可加场景道具烘托氛围，但不改变产品件数与颜色');
    expect(result).not.toContain('不加道具，不改变件数与颜色');
  });

  it('Temu 尺寸图也走海报场景，但不生成数字、保持 1:1', () => {
    const prompt = [
      '基于参考产品图生成尺寸净底图：产品正面完整居中、平视或俯拍，纯白无缝背景 RGB(255,255,255)、无投影无阴影、',
      '主体约占画面 60%-65%、四周留白充足，留白供程序按 SKU 真实尺寸叠加长宽高；',
      '不生成任何数字、刻度、箭头、文字或参照物，不改变产品本体。',
      '主图 1:1 纯白 RGB(255,255,255) 无缝背景。',
    ].join('');
    expect(shouldApplyWarmPoster(prompt)).toBe(true);
    expect(isSizeShotPrompt(prompt)).toBe(true);
    const result = buildMaterialPrompt({ prompt, styleKey: 'original' });
    const head = result.slice(0, result.indexOf(WARM_POSTER_TEMU_RULE_HEAD_SIZE));
    // 分镜段：白底换成实景，但仍禁数字；尺寸图不能被改成 4:5
    expect(head).not.toContain('纯白');
    expect(head).toContain('暖调实景背景');
    expect(head).toContain('柔和自然投影');
    expect(head).toContain('不生成任何数字、刻度、箭头或参照物');
    expect(head).toContain('主图 1:1');
    expect(head).not.toContain('主图 4:5');
    // 用尺寸图专用总纲头（版式让位给标注），且必须留出干净留白区
    expect(result).toContain(WARM_POSTER_TEMU_RULE_HEAD_SIZE);
    expect(WARM_POSTER_TEMU_RULE_HEAD_SIZE).toContain('干净、无杂物、无高对比纹理的留白区');
    expect(WARM_POSTER_TEMU_RULE_HEAD_SIZE).toContain('严禁生成任何数字');
    expect(result).not.toContain(WARM_POSTER_TEMU_RULE_HEAD);
  });

  it('普通素材提示词（非 Temu）不受暖调注入影响', () => {
    expect(shouldApplyWarmPoster('一只站在山顶的猫')).toBe(false);
    expect(buildMaterialPrompt({ prompt: '一只站在山顶的猫', styleKey: 'original' })).toBe('一只站在山顶的猫');
  });

  it('Temu 兜底总纲话术同样注入暖调海报标准', () => {
    const prompt = '白底商品图，保留商品真实外观与颜色';
    expect(shouldApplyWarmPoster(prompt)).toBe(true);
    expect(buildMaterialPrompt({ prompt, styleKey: 'original' })).toContain(WARM_POSTER_TEMU_RULE_HEAD);
  });

  it('1688 七槽套图不注入暖调海报总纲，改走 1688 槽位总纲', () => {
    const prompt = build1688SuitePrompts('香薰蜡烛')[1].prompt;
    expect(shouldApplyWarmPoster(prompt)).toBe(false);
    const result = buildMaterialPrompt({
      prompt,
      styleKey: 'original',
      defaultRequirement: '无文字、无水印',
    });
    expect(result).not.toContain(WARM_POSTER_TEMU_RULE_HEAD);
    expect(result).toContain('【1688套图总纲');
    expect(result).toContain('严禁纯白、白底、无缝影棚');
    // 内部槽位标记要剥掉，不能原样送给模型
    expect(result).not.toContain('【1688套图｜main_1】');
    expect(result).toContain('完整展示图中的香薰蜡烛');
  });
});
