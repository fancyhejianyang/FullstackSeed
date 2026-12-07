import { BadGatewayException } from '@nestjs/common';
import { MiaoshouCategoryService } from './miaoshou-category.service';

/**
 * 类目树缓存的健壮性：树是 ~4.5 万节点的静态数据，刷新撞上妙手抖动时
 * 必须沿用旧缓存，否则一次 fetch failed 就会让整条 AI 转换 502 失败。
 */
function build() {
  const client = {
    post: jest.fn(),
  };
  const aiProviders = { callChat: jest.fn() };
  const service = new MiaoshouCategoryService(client as never, aiProviders as never);
  return { service, client };
}

const TREE = {
  data: {
    cateTree: {
      root: {
        cid: '1',
        nameChinese: '根节点',
        children: {
          child: { cid: '2', nameChinese: '末级类目' },
        },
      },
    },
  },
};

describe('MiaoshouCategoryService.loadNodes 缓存降级', () => {
  it('首次加载成功并写入缓存', async () => {
    const { service, client } = build();
    client.post.mockResolvedValue(TREE);

    const nodes = await service.loadNodes();

    expect(nodes.size).toBe(2);
    expect(client.post).toHaveBeenCalledTimes(1);
  });

  it('缓存有效期内不重复拉取', async () => {
    const { service, client } = build();
    client.post.mockResolvedValue(TREE);

    await service.loadNodes();
    await service.loadNodes();

    expect(client.post).toHaveBeenCalledTimes(1);
  });

  it('刷新失败但已有旧缓存时沿用旧版本，不抛错', async () => {
    const { service, client } = build();
    client.post
      .mockResolvedValueOnce(TREE)
      .mockRejectedValueOnce(new BadGatewayException({ message: '妙手 API 暂时不可用' }));

    // 第一次成功建立缓存；把缓存时间改旧以模拟 TTL 过期
    await service.loadNodes();
    (service as any).categoryCache.at = Date.now() - 11 * 60 * 1000;

    const nodes = await service.loadNodes();

    expect(nodes.size).toBe(2); // 拿到的是旧缓存
    expect(client.post).toHaveBeenCalledTimes(2); // 确实尝试刷新过
  });

  it('首次加载就失败且无缓存时按原样抛错', async () => {
    const { service, client } = build();
    client.post.mockRejectedValue(new BadGatewayException({ message: '妙手 API 暂时不可用' }));

    await expect(service.loadNodes()).rejects.toThrow(/妙手 API/);
  });
});
