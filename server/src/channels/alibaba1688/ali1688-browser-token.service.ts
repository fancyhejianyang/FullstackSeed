import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'crypto';
import { Repository } from 'typeorm';
import { Ali1688BrowserToken } from './entities/ali1688-browser-token.entity';

@Injectable()
export class Ali1688BrowserTokenService {
  constructor(@InjectRepository(Ali1688BrowserToken) private readonly tokens: Repository<Ali1688BrowserToken>) {}

  async create(userId: number, name: string) {
    const secret = `fs1688_${randomBytes(32).toString('base64url')}`;
    const tokenPrefix = secret.slice(0, 12);
    const row = await this.tokens.save(this.tokens.create({
      userId, name, tokenHash: this.hash(secret), tokenPrefix, isActive: true,
      expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000), lastUsedAt: null,
    }));
    return { id: row.id, name: row.name, token: secret, tokenPrefix, expiresAt: row.expiresAt };
  }

  list(userId: number) {
    return this.tokens.find({ where: { userId }, select: ['id', 'name', 'tokenPrefix', 'isActive', 'expiresAt', 'lastUsedAt', 'createdAt'], order: { id: 'DESC' } });
  }

  async revoke(userId: number, id: number) {
    await this.tokens.update({ id, userId }, { isActive: false });
    return { success: true };
  }

  async authenticate(secret: string) {
    if (!secret || secret.length > 100) throw new UnauthorizedException('采集插件令牌无效');
    const row = await this.tokens.createQueryBuilder('t').addSelect('t.tokenHash')
      .where('t.tokenHash = :hash', { hash: this.hash(secret) }).getOne();
    if (!row || !row.isActive || row.expiresAt.getTime() <= Date.now()) throw new UnauthorizedException('采集插件令牌无效或已过期');
    await this.tokens.update(row.id, { lastUsedAt: new Date() });
    return row.userId;
  }

  private hash(value: string) { return createHash('sha256').update(value).digest('hex'); }
}
