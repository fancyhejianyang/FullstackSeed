import request from '@/utils/request';

export interface ChannelShop {
  id: number;
  name: string;
  channel: 'temu';
  region: 'us' | 'eu' | 'global';
  regionLabel: string;
  mallId: string | null;
  appKey: string | null;
  status: string;
  statusLabel: string;
  hasAppSecret: boolean;
  hasAccessToken: boolean;
  isEnabled: boolean;
  lastCheckedAt: string | null;
  lastError: string | null;
}

export interface ChannelShopForm {
  name: string;
  region: 'us' | 'eu' | 'global';
  mallId?: string;
  appKey?: string;
  appSecret?: string;
  accessToken?: string;
  remark?: string;
}

export function getShops() {
  return request.get<unknown, ChannelShop[]>('/shops');
}

export function createShop(data: ChannelShopForm) {
  return request.post<unknown, ChannelShop>('/shops', data);
}

export function updateShop(id: number, data: Partial<ChannelShopForm> & { isEnabled?: boolean }) {
  return request.patch<unknown, ChannelShop>(`/shops/${id}`, data);
}

export function testShopConnection(id: number) {
  return request.post<unknown, { ok: boolean; type: string }>(`/shops/${id}/test-connection`, {});
}
