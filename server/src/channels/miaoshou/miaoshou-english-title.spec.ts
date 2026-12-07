import { MiaoshouTemuFullService } from './miaoshou-temu-full.service';

/**
 * 英文标题兜底：模型经常直接照抄中文原标题（模板里的标题要求本身是中文写的）。
 * 这里只测这条兜底链路，不碰妙手接口。
 */
function buildService(callChat: jest.Mock) {
  return new MiaoshouTemuFullService(
    {} as never,
    {} as never,
    { callChat } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

describe('MiaoshouTemuFullService.ensureEnglishTitle', () => {
  it('已经是英文标题时不再调用模型', async () => {
    const callChat = jest.fn();
    const info: Record<string, unknown> = { title: 'Ergonomic Memory Foam Neck Pillow' };
    await (buildService(callChat) as unknown as { ensureEnglishTitle: Function }).ensureEnglishTitle(info, {}, {});
    expect(callChat).not.toHaveBeenCalled();
    expect(info.title).toBe('Ergonomic Memory Foam Neck Pillow');
  });

  it('中文标题会改写成英文并去掉引号', async () => {
    const callChat = jest.fn().mockResolvedValue({
      isSuccess: true,
      answer: '"Ergonomic Memory Foam Neck Pillow with Washable Cover"\n',
    });
    const info: Record<string, unknown> = { title: '肩部支撑枕，人体工学设计，可调节，透气' };
    await (buildService(callChat) as unknown as { ensureEnglishTitle: Function }).ensureEnglishTitle(
      info,
      {},
      { titleRule: '必须包含材质与用途', titleLength: [40, 80] },
    );
    expect(callChat).toHaveBeenCalledTimes(1);
    expect(info.title).toBe('Ergonomic Memory Foam Neck Pillow with Washable Cover');
    // 标题要求与长度限制要带进改写指令，避免改写后超出站点限制
    const question = String((callChat.mock.calls[0][0] as { question: string }).question);
    expect(question).toContain('必须包含材质与用途');
    expect(question).toContain('40-80');
  });

  it('模型仍返回中文时保留原标题，不把结果写坏', async () => {
    const callChat = jest.fn().mockResolvedValue({ isSuccess: true, answer: '护颈枕 人体工学' });
    const info: Record<string, unknown> = { title: '肩部支撑枕' };
    await (buildService(callChat) as unknown as { ensureEnglishTitle: Function }).ensureEnglishTitle(info, {}, {});
    expect(info.title).toBe('肩部支撑枕');
  });

  it('调用失败不影响主流程', async () => {
    const callChat = jest.fn().mockRejectedValue(new Error('quota'));
    const info: Record<string, unknown> = { title: '肩部支撑枕' };
    await expect(
      (buildService(callChat) as unknown as { ensureEnglishTitle: Function }).ensureEnglishTitle(info, {}, {}),
    ).resolves.toBeUndefined();
    expect(info.title).toBe('肩部支撑枕');
  });
});
