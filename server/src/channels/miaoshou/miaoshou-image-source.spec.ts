import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { BadRequestException } from '@nestjs/common';
import { MiaoshouTemuFullService } from './miaoshou-temu-full.service';

/**
 * 图生图的基准图来源。
 *
 * 生成出来的图存在本机 /uploads/...，用户拿它再生成变体是正常操作；
 * 以前只认公网 https，本机一定报「仅支持公网 HTTPS 商品图片地址」。
 */
describe('MiaoshouTemuFullService.startImageToImage 取图', () => {
  const dir = resolve(process.cwd(), 'uploads', '__image-source-test__');
  const filename = join(dir, 'tiny.png');

  // create 的第三个参数是上传文件；显式声明成 any 方便断言传进去的 buffer
  const create = jest.fn(async (_dto: any, _userId: number, _file?: any) => ({ id: 7, version: 1 }));
  const aiMaterials = {
    create,
    submit: jest.fn(async () => ({ taskId: 'task-1' })),
  };

  const service = new MiaoshouTemuFullService(
    {} as never, {} as never, {} as never, {} as never,
    aiMaterials as never,
    {} as never, {} as never, {} as never, {} as never,
    {} as never, {} as never, {} as never,
    {} as never,
  );

  const call = (imageUrl: string) => service.startImageToImage({ imageUrl, aiConfigId: 1, prompt: '白底' }, 1);

  beforeAll(async () => {
    await mkdir(dir, { recursive: true });
    await writeFile(filename, Buffer.from('fake-png-bytes'));
  });
  afterAll(async () => { await rm(dir, { recursive: true, force: true }); });
  beforeEach(() => { aiMaterials.create.mockClear(); aiMaterials.submit.mockClear(); });

  it('接受本站 /uploads 相对地址：直接读磁盘，不要求公网', async () => {
    const result = await call('/uploads/__image-source-test__/tiny.png');
    expect(result.materialId).toBe(7);
    const file = create.mock.calls[0][2] as { mimetype: string; buffer: Buffer };
    expect(file.mimetype).toBe('image/png');
    expect(file.buffer.toString()).toBe('fake-png-bytes');
  });

  it('接受页面上的本机绝对地址（http://127.0.0.1:5173/uploads/...）', async () => {
    await call('http://127.0.0.1:5173/uploads/__image-source-test__/tiny.png');
    expect(aiMaterials.create).toHaveBeenCalledTimes(1);
  });

  it('公网 http 仍然拒绝，避免把内网/明文地址送出去', async () => {
    await expect(call('http://example.com/a.png')).rejects.toBeInstanceOf(BadRequestException);
    await expect(call('http://example.com/a.png')).rejects.toThrow(/公网 HTTPS/);
  });

  it('本机地址指向 /uploads 以外不读磁盘（防目录穿越与探内网）', async () => {
    await expect(call('/uploads/../package.json')).rejects.toThrow(/图片地址无效/);
    await expect(call('http://127.0.0.1:4000/api/health')).rejects.toThrow(/公网 HTTPS/);
  });

  it('不支持的扩展名按格式拒绝', async () => {
    await writeFile(join(dir, 'note.txt'), 'x');
    await expect(call('/uploads/__image-source-test__/note.txt')).rejects.toThrow(/PNG、JPEG 或 WEBP/);
  });
});
