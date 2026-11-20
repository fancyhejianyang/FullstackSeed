import {
  AI_MATERIAL_VIDEO_DURATIONS,
  AI_MATERIAL_VIDEO_RATIOS,
  AI_MATERIAL_VIDEO_REFERENCE_LIMIT_BYTES,
  WARM_POSTER_TEMU_RULE,
  buildMaterialPrompt,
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

  it('暖调电商海报风格注入完整风格骨架并保留用户提示词', () => {
    const result = buildMaterialPrompt({
      prompt: '一只姜黄色长颈鹿毛绒玩具',
      styleKey: 'warmEcomPoster',
    });
    expect(result).toContain('一只姜黄色长颈鹿毛绒玩具');
    expect(result).toContain('画面风格：竖版4:5明亮蓝调居家电商产品海报');
    expect(result).toContain('英文');
    expect(result).toContain('宝蓝');
    expect(result).toContain('炭黑');
    expect(result).toContain('阳光光斑');
  });

  it('Temu 非尺寸图注入暖调海报标准，且置于原分镜提示词之前', () => {
    const prompt = '【Temu风格总纲】基于参考产品图生成封面图，产品完整露出';
    expect(shouldApplyWarmPoster(prompt)).toBe(true);
    const result = buildMaterialPrompt({ prompt, styleKey: 'original' });
    expect(result).toContain(WARM_POSTER_TEMU_RULE);
    expect(result.indexOf(WARM_POSTER_TEMU_RULE)).toBeLessThan(result.indexOf(prompt));
  });

  it('Temu 尺寸图保留白底口径，不注入暖调海报标准', () => {
    const prompt = '基于参考产品图生成 Temu 尺寸净底图：纯白无缝背景，长宽高数值由程序叠加';
    expect(shouldApplyWarmPoster(prompt)).toBe(false);
    const result = buildMaterialPrompt({ prompt, styleKey: 'original' });
    expect(result).not.toContain(WARM_POSTER_TEMU_RULE);
    expect(result).toContain('尺寸净底图');
  });

  it('普通素材提示词（非 Temu）不受暖调注入影响', () => {
    expect(shouldApplyWarmPoster('一只站在山顶的猫')).toBe(false);
    expect(buildMaterialPrompt({ prompt: '一只站在山顶的猫', styleKey: 'original' })).toBe('一只站在山顶的猫');
  });

  it('Temu 兜底总纲话术同样注入暖调海报标准', () => {
    const prompt = '白底商品图，保留商品真实外观与颜色';
    expect(shouldApplyWarmPoster(prompt)).toBe(true);
    expect(buildMaterialPrompt({ prompt, styleKey: 'original' })).toContain(WARM_POSTER_TEMU_RULE);
  });
});
