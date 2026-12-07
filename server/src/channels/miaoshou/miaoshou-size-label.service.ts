import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { isIP } from 'node:net';
import { execFile } from 'node:child_process';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { UploadsService } from '../../uploads/uploads.service';

const execFileAsync = promisify(execFile);

/**
 * cm → 英寸，默认保留 1 位小数（与标注脚本一致，方便单测核对）。
 * 薄件（< 2cm）传 places=2：0.8cm 取 1 位会变成 0.3in，与实物差一档。
 */
export function cmToInches(cm: number, places = 1): number {
  const scale = Math.pow(10, places);
  return Math.round((cm / 2.54) * scale) / scale;
}

/**
 * 生成 "13 cm / 5.1 in"（cm 与 in 必须同一行，采购/比价时两边一起看）。
 * 整数不带小数点；薄件保留 2 位小数，例如 0.8cm → "0.8 cm / 0.31 in"。
 */
export function formatSizeLabel(cm: number): string {
  const places = cm < 2 ? 2 : 1;
  const inch = cmToInches(cm, places);
  const text = String(cm);
  const inchText = Number.isInteger(inch) ? String(inch) : inch.toFixed(places);
  return `${text} cm / ${inchText} in`;
}

/**
 * 商品尺寸图标注：把真实尺寸（来自 SKU 的 length/width/height）用箭头虚线画到图上。
 *
 * 设计原则（见 temu-image-kit 规范）：图片模型最不擅长数字，所以数字绝不交给 AI 生成，
 * 一律由调用方传入真实值，脚本只负责渲染；cm/in 双单位由脚本换算，保证逐位准确。
 */
@Injectable()
export class MiaoshouSizeLabelService {
  private readonly logger = new Logger(MiaoshouSizeLabelService.name);
  private readonly script = resolve(process.cwd(), 'scripts/annotate_size.py');

  constructor(private readonly uploads: UploadsService) {}

  async annotate(payload: {
    imageUrl: string;
    length?: number;
    width?: number;
    height?: number;
    labelLength?: string;
    labelWidth?: string;
    labelHeight?: string;
    requestOrigin?: string;
  }): Promise<{ url: string }> {
    const { buffer } = await this.loadImage(payload.imageUrl);
    const num = (value: unknown): number | undefined => {
      const n = Number(value);
      return Number.isFinite(n) && n > 0 ? n : undefined;
    };
    // TODO(no-estimate): 尺寸为空时由前端跳过标注；这里只渲染传入值，绝不估算。
    const length = num(payload.length);
    const width = num(payload.width);
    const height = num(payload.height);
    if (!length && !width && !height && !payload.labelLength && !payload.labelWidth && !payload.labelHeight) {
      throw new BadRequestException('没有可用的尺寸数据：请先在 SKU与包装 里填长宽高');
    }

    const id = randomUUID();
    const tmpBase = join(tmpdir(), `size-label-${id}`);
    const inPath = `${tmpBase}-in.png`;
    const outPath = `${tmpBase}-out.png`;
    const args: string[] = [this.script, inPath, outPath];
    // 对齐尺寸图版式标准（见 scripts/annotate_size.py 头注释）：
    // width→底部横线(宽)、height→左侧竖线(高，文字旋转90°)、length→宽度线内侧另排一行(厚/深，按真实比例缩短)
    if (width || payload.labelWidth) args.push('--width', String(width ?? 0));
    if (height || payload.labelHeight) args.push('--height', String(height ?? 0));
    if (length || payload.labelLength) args.push('--depth', String(length ?? 0));
    if (payload.labelWidth) args.push('--label-width', String(payload.labelWidth));
    if (payload.labelHeight) args.push('--label-height', String(payload.labelHeight));
    if (payload.labelLength) args.push('--label-depth', String(payload.labelLength));

    try {
      await writeFile(inPath, buffer);
      await execFileAsync('python', args, { timeout: 30000, maxBuffer: 1024 * 1024 });
      const out = await readFile(outPath);
      // 复用 upload 服务：本地落盘拼公网域名，OSS 场景走 OSS
      const result = await this.uploads.saveFile(
        {
          originalname: `size-labeled-${id}.png`,
          mimetype: 'image/png',
          size: out.length,
          buffer: out,
        },
        payload.requestOrigin ?? '',
      );
      return { url: result.url };
    } catch (error) {
      this.logger.warn(`尺寸标注失败: ${(error as Error).message}`);
      throw new BadRequestException('尺寸图标注失败，请重试');
    } finally {
      await Promise.all([unlink(inPath).catch(() => {}), unlink(outPath).catch(() => {})]);
    }
  }

  /** 取底图字节：公网 https 走 fetch；本站 /uploads 直接读盘（与生图链路一致） */
  private async loadImage(imageUrl: string): Promise<{ buffer: Buffer; mime: string }> {
    const raw = String(imageUrl ?? '').trim();
    if (raw.startsWith('/uploads/')) return this.readLocal(raw);
    let url: URL;
    try { url = new URL(raw); } catch { throw new BadRequestException('图片地址无效'); }
    const host = url.hostname.toLowerCase();
    const loopback = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    if (loopback && url.pathname.startsWith('/uploads/')) return this.readLocal(url.pathname);
    if (url.protocol !== 'https:' || loopback || host.endsWith('.local') || isIP(host)) {
      throw new BadRequestException('仅支持公网 HTTPS 图片或本站 /uploads 图片');
    }
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new BadRequestException('无法读取底图');
    const mime = response.headers.get('content-type')?.split(';')[0] ?? '';
    if (!/^image\/(png|jpeg|webp)$/.test(mime)) throw new BadRequestException('底图仅支持 PNG/JPEG/WEBP');
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > 10 * 1024 * 1024) throw new BadRequestException('底图不能超过 10 MB');
    return { buffer, mime };
  }

  private async readLocal(pathname: string): Promise<{ buffer: Buffer; mime: string }> {
    const root = resolve(process.cwd(), 'uploads');
    const target = resolve(root, decodeURIComponent(pathname.slice('/uploads/'.length)));
    if (target !== root && !target.startsWith(root + sep)) throw new BadRequestException('图片地址无效');
    let buffer: Buffer;
    try { buffer = await readFile(target); } catch { throw new BadRequestException('无法读取底图'); }
    const ext = target.slice(target.lastIndexOf('.') + 1).toLowerCase();
    const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    if (!/^image\/(png|jpeg|webp)$/.test(mime)) throw new BadRequestException('底图仅支持 PNG/JPEG/WEBP');
    if (buffer.length > 10 * 1024 * 1024) throw new BadRequestException('底图不能超过 10 MB');
    return { buffer, mime };
  }
}
