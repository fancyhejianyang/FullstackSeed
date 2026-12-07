import { BadRequestException } from '@nestjs/common';
import { MemoryKeyValueStore } from '../../common/runtime/key-value.store';
import { setRuntimeStore } from '../../common/runtime/runtime-store';
import { MiaoshouAiPrecheckService } from './miaoshou-ai-precheck.service';

const ARREARAGE = '模型接口调用失败：400 {"error":{"code":"Arrearage","message":"Access denied"}}';
const BALANCE = '模型接口调用失败：402 {"error":{"message":"Insufficient Balance"}}';
const transient = '模型接口调用失败：fetch failed';

function build(testImpl: jest.Mock) {
  setRuntimeStore(new MemoryKeyValueStore({ sweepIntervalMs: 0 }));
  const service = new MiaoshouAiPrecheckService({ test: testImpl } as never);
  return service;
}

describe('MiaoshouAiPrecheckService', () => {
  afterEach(() => setRuntimeStore(null));

  it('模型可用时静默通过', async () => {
    const test = jest.fn().mockResolvedValue({ isSuccess: true });
    const service = build(test);

    await expect(
      service.assertUsable({ providerId: 4, model: 'qwen3.7-plus', providerName: '野禾阿里' }),
    ).resolves.toBeUndefined();
    expect(test).toHaveBeenCalledWith(expect.objectContaining({ id: 4, model: 'qwen3.7-plus' }));
  });

  it('账号欠费时抛出带账号与模型的可读错误', async () => {
    const service = build(jest.fn().mockResolvedValue({ isSuccess: false, errorMessage: ARREARAGE }));

    await expect(
      service.assertUsable({ providerId: 4, model: 'qwen3.7-plus', providerName: '野禾阿里' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.assertUsable({ providerId: 4, model: 'qwen3.7-plus', providerName: '野禾阿里' }),
    ).rejects.toThrow(/野禾阿里 \/ qwen3.7-plus.*欠费/);
  });

  it('成功结果缓存，第二个商品不再重复探活', async () => {
    const test = jest.fn().mockResolvedValue({ isSuccess: true });
    const service = build(test);

    await service.assertUsable({ providerId: 1, model: 'deepseek-flash' });
    await service.assertUsable({ providerId: 1, model: 'deepseek-flash' });
    expect(test).toHaveBeenCalledTimes(1);
  });

  it('账号级失败缓存 1 分钟内不重复打接口，但充值后失效', async () => {
    const test = jest.fn().mockResolvedValue({ isSuccess: false, errorMessage: BALANCE });
    const service = build(test);

    await expect(service.assertUsable({ providerId: 2, model: 'deepseek-flash' })).rejects.toThrow(/余额不足/);
    await expect(service.assertUsable({ providerId: 2, model: 'deepseek-flash' })).rejects.toThrow(/余额不足/);
    expect(test).toHaveBeenCalledTimes(1);

    // 充值或改配置后调用 invalidate，下一次立刻重新探活
    await service.invalidate({ providerId: 2, model: 'deepseek-flash' });
    test.mockResolvedValue({ isSuccess: true });
    await expect(service.assertUsable({ providerId: 2, model: 'deepseek-flash' })).resolves.toBeUndefined();
    expect(test).toHaveBeenCalledTimes(2);
  });

  it('网络抖动不缓存，下次仍会重试', async () => {
    const test = jest.fn().mockResolvedValue({ isSuccess: false, errorMessage: transient });
    const service = build(test);

    await expect(service.assertUsable({ providerId: 1, model: 'deepseek-flash' })).rejects.toThrow(/暂时不可用/);
    await expect(service.assertUsable({ providerId: 1, model: 'deepseek-flash' })).rejects.toThrow(/暂时不可用/);
    expect(test).toHaveBeenCalledTimes(2);
  });

  it('缺少账号或模型时放行，由调用链自己报错', async () => {
    const test = jest.fn();
    const service = build(test);

    await expect(service.assertUsable({ providerId: null, model: 'x' })).resolves.toBeUndefined();
    await expect(service.assertUsable({ providerId: 1, model: '  ' })).resolves.toBeUndefined();
    expect(test).not.toHaveBeenCalled();
  });
});
