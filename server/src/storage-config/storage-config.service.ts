import { Injectable } from '@nestjs/common';
import OSS from 'ali-oss';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import type {
  StorageProvider,
  UpdateStorageConfigDto,
} from './dto/storage-config.dto';

export interface StorageConfig {
  enabled: boolean;
  provider: StorageProvider;
  publicBaseUrl: string;
  bucket: string;
  region: string;
  endpoint: string;
  accessKeyId: string;
  accessKeySecret: string;
  uploadDir: string;
  updatedAt: string;
}

export function publicStorageConfig(config: StorageConfig) {
  return {
    ...config,
    accessKeyId: '',
    accessKeySecret: '',
    accessKeyIdSet: !!config.accessKeyId,
    accessKeySecretSet: !!config.accessKeySecret,
  };
}

export function mergeStorageCredentials(
  current: StorageConfig,
  dto: UpdateStorageConfigDto,
) {
  return {
    accessKeyId: dto.clearCredentials
      ? ''
      : dto.accessKeyId?.trim() || current.accessKeyId,
    accessKeySecret: dto.clearCredentials
      ? ''
      : dto.accessKeySecret?.trim() || current.accessKeySecret,
  };
}

@Injectable()
export class StorageConfigService {
  private readonly configPath = join(
    process.cwd(),
    'storage',
    'storage-config.json',
  );

  constructor(private readonly configService: ConfigService) {}

  /**
   * 生效优先级：环境变量 > storage-config.json > 默认值。
   *
   * 之前是反过来的（文件覆盖环境变量），结果「改了 .env、重启了，地址还是旧的」——
   * 文件只在后台保存过存储配置时才写入，写过一次就永久压住环境变量。
   * 公网前缀属于部署参数，必须由 .env 掌管；OSS 凭据等其余字段仍在文件里维护。
   */
  async getConfig(): Promise<StorageConfig> {
    const defaults = this.getDefaultConfig();
    let merged = defaults;
    try {
      const content = await fs.readFile(this.configPath, 'utf8');
      const saved = JSON.parse(content) as Partial<StorageConfig>;
      merged = this.normalizeConfig({ ...defaults, ...saved });
    } catch {
      merged = defaults;
    }
    return this.applyEnvOverrides(merged);
  }

  /** 供接口与排障使用：当前 publicBaseUrl 到底来自哪里 */
  async getPublicBaseUrlSource(): Promise<'env' | 'file' | 'none'> {
    if (this.envPublicBaseUrl()) return 'env';
    try {
      const content = await fs.readFile(this.configPath, 'utf8');
      const saved = JSON.parse(content) as Partial<StorageConfig>;
      return this.trimUrl(saved.publicBaseUrl) ? 'file' : 'none';
    } catch {
      return 'none';
    }
  }

  async updateConfig(dto: UpdateStorageConfigDto): Promise<StorageConfig> {
    const current = await this.getConfig();
    const merged = this.normalizeConfig({
      ...current,
      ...dto,
      ...mergeStorageCredentials(current, dto),
      updatedAt: new Date().toISOString(),
    });
    // 环境变量存在时以它为准，文件里也落同一个值，避免两份数据长期不一致
    const next = this.applyEnvOverrides(merged);
    await fs.mkdir(join(process.cwd(), 'storage'), { recursive: true });
    await fs.writeFile(this.configPath, JSON.stringify(next, null, 2), 'utf8');
    return next;
  }

  async resolveReadableUrl(fileUrl: string, expiresSeconds = 3600) {
    const config = await this.getConfig();
    if (config.enabled && config.provider === 'aliyun-oss') {
      const objectKey = this.resolveAliyunObjectKey(fileUrl, config);
      if (objectKey) {
        this.assertAliyunOssConfig(config);
        const client = new OSS({
          region: config.region,
          endpoint: config.endpoint,
          accessKeyId: config.accessKeyId,
          accessKeySecret: config.accessKeySecret,
          bucket: config.bucket,
          secure: true,
        });
        return client.signatureUrl(objectKey, {
          expires: expiresSeconds,
          method: 'GET',
        });
      }
    }
    return fileUrl;
  }

  async isConfiguredPublicUrl(fileUrl: string) {
    const config = await this.getConfig();
    return !!this.resolveAliyunObjectKey(fileUrl, config);
  }

  /**
   * 把本站 `/uploads/...` 地址换成「当前公网前缀」。
   *
   * 生成图落盘时记的是当时的绝对地址，可能是已经失效的临时隧道域名（*.trycloudflare.com）。
   * 妙手写入时要去公网抓这些图，域名一换就抓不到，所以写入前统一改成当前配置值。
   * 非本站资源（妙手图床、Temu CDN）原样返回。
   */
  async toPublicUrls(fileUrls: string[]): Promise<string[]> {
    if (!Array.isArray(fileUrls) || !fileUrls.length) return [];
    const config = await this.getConfig();
    const base = config.publicBaseUrl ? this.withProtocol(config.publicBaseUrl) : '';
    return fileUrls.map((item) => {
      const value = String(item ?? '').trim();
      if (!value) return '';
      const at = value.indexOf('/uploads/');
      if (at < 0 || !base) return value;
      return `${base.replace(/\/+$/, '')}${value.slice(at)}`;
    });
  }

  private getDefaultConfig(): StorageConfig {
    return {
      enabled: false,
      provider: 'local',
      publicBaseUrl: this.envPublicBaseUrl(),
      bucket: '',
      region: '',
      endpoint: '',
      accessKeyId: '',
      accessKeySecret: '',
      uploadDir: 'uploads',
      updatedAt: '',
    };
  }

  /** 部署参数，只从环境变量取；为空表示没有配置公网前缀 */
  private envPublicBaseUrl() {
    return this.trimUrl(
      this.configService.get<string>('UPLOAD_PUBLIC_BASE_URL', ''),
    );
  }

  private applyEnvOverrides(config: StorageConfig): StorageConfig {
    const fromEnv = this.envPublicBaseUrl();
    if (!fromEnv || config.publicBaseUrl === fromEnv) return config;
    return { ...config, publicBaseUrl: fromEnv };
  }

  private normalizeConfig(config: StorageConfig): StorageConfig {
    return {
      enabled: !!config.enabled,
      provider: config.provider || 'local',
      publicBaseUrl: this.trimUrl(config.publicBaseUrl),
      bucket: config.bucket?.trim() ?? '',
      region: config.region?.trim() ?? '',
      endpoint: this.trimUrl(config.endpoint),
      accessKeyId: config.accessKeyId?.trim() ?? '',
      accessKeySecret: config.accessKeySecret?.trim() ?? '',
      uploadDir: config.uploadDir?.trim() || 'uploads',
      updatedAt: config.updatedAt || '',
    };
  }

  private resolveAliyunObjectKey(fileUrl: string, config: StorageConfig) {
    if (!config.publicBaseUrl) return '';
    let url: URL;
    try {
      url = new URL(fileUrl);
    } catch {
      return '';
    }
    const publicBaseUrl = this.withProtocol(config.publicBaseUrl);
    let publicUrl: URL;
    try {
      publicUrl = new URL(publicBaseUrl);
    } catch {
      return '';
    }
    if (url.hostname !== publicUrl.hostname) return '';
    return decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  }

  private assertAliyunOssConfig(config: StorageConfig) {
    const missingFields = [
      ['Bucket', config.bucket],
      ['Region', config.region],
      ['Endpoint', config.endpoint],
      ['AccessKey', config.accessKeyId],
      ['Secret', config.accessKeySecret],
    ]
      .filter(([, value]) => !value)
      .map(([label]) => label);
    if (missingFields.length) {
      throw new Error(`阿里云 OSS 配置不完整：${missingFields.join('、')}`);
    }
  }

  private withProtocol(value: string) {
    const text = value.trim();
    if (/^https?:\/\//i.test(text)) return text;
    return `https://${text}`;
  }

  private trimUrl(value: string | undefined) {
    return (value ?? '').trim().replace(/\/+$/, '');
  }
}
