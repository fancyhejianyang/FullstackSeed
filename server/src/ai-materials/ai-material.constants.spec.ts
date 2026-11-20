import {
  AI_MATERIAL_VIDEO_DURATIONS,
  AI_MATERIAL_VIDEO_RATIOS,
  AI_MATERIAL_VIDEO_REFERENCE_LIMIT_BYTES,
  WARM_POSTER_TEMU_RULE_HEAD,
  buildMaterialPrompt,
  buildWarmPosterTemuRule,
  pickEcomPosterStyle,
  shouldApplyWarmPoster,
} from './ai-material.constants';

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

  it('Temu 非尺寸图按主体注入对应海报风格总纲，且置于原分镜提示词之前', () => {
    const prompt = '【Temu风格总纲】基于参考产品图生成封面图，胡桃木边几产品完整露出';
    expect(shouldApplyWarmPoster(prompt)).toBe(true);
    const result = buildMaterialPrompt({ prompt, styleKey: 'original' });
    const rule = buildWarmPosterTemuRule(prompt);
    expect(result).toContain(WARM_POSTER_TEMU_RULE_HEAD);
    expect(result).toContain(rule);
    expect(result).toContain('赤陶橙');
    expect(result.indexOf(WARM_POSTER_TEMU_RULE_HEAD)).toBeLessThan(result.indexOf(prompt));
  });

  it('Temu 尺寸图保留白底口径，不注入暖调海报标准', () => {
    const prompt = '基于参考产品图生成 Temu 尺寸净底图：纯白无缝背景，长宽高数值由程序叠加';
    expect(shouldApplyWarmPoster(prompt)).toBe(false);
    const result = buildMaterialPrompt({ prompt, styleKey: 'original' });
    expect(result).not.toContain(WARM_POSTER_TEMU_RULE_HEAD);
    expect(result).toContain('尺寸净底图');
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
});
