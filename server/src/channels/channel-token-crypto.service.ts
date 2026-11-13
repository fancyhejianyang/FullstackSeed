import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * 渠道凭据加解密（AES-256-GCM）。
 *
 * app_secret 和 access_token 能直接操作卖家店铺，属于最高敏感级别数据，
 * 绝不能明文入库、也绝不能返回给前端。落库前加密，使用时解密。
 */
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const PAYLOAD_VERSION = 'v1';
const KEY_ENV = 'CHANNEL_TOKEN_ENCRYPTION_KEY';

@Injectable()
export class ChannelTokenCryptoService {
  constructor(private readonly config: ConfigService) {}

  encrypt(plain: string): string {
    const key = this.resolveKey();
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv(ALGORITHM, key, iv);
    const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [
      PAYLOAD_VERSION,
      iv.toString('base64'),
      tag.toString('base64'),
      encrypted.toString('base64'),
    ].join(':');
  }

  decrypt(payload: string): string {
    const parts = payload.split(':');
    if (parts.length !== 4 || parts[0] !== PAYLOAD_VERSION) {
      throw new Error('渠道凭据密文格式不正确，请重新保存该店铺的 app_secret / access_token');
    }
    const key = this.resolveKey();
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const data = Buffer.from(parts[3], 'base64');
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }

  private resolveKey(): Buffer {
    const raw = this.config.get<string>(KEY_ENV)?.trim();
    if (!raw) {
      throw new Error(
        `缺少 ${KEY_ENV}：请生成 32 字节随机密钥的 Base64（openssl rand -base64 32）后写入环境变量`,
      );
    }
    const key = Buffer.from(raw, 'base64');
    if (key.length !== 32) {
      throw new Error(`${KEY_ENV} 必须是 32 字节随机密钥的 Base64 编码，当前解码为 ${key.length} 字节`);
    }
    return key;
  }
}
