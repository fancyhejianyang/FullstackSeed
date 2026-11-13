import type { WriteRecord } from './types';

const LEDGER_KEY = 'miaoshou.temu.ledger.v1';
const MAX_RECORDS = 500;

export function loadRecords(): WriteRecord[] {
  try {
    const raw = localStorage.getItem(LEDGER_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as WriteRecord[]) : [];
  } catch {
    return [];
  }
}

function persist(records: WriteRecord[]) {
  localStorage.setItem(LEDGER_KEY, JSON.stringify(records.slice(0, MAX_RECORDS)));
}

export function appendRecord(record: WriteRecord): WriteRecord[] {
  const next = [record, ...loadRecords()].slice(0, MAX_RECORDS);
  persist(next);
  return next;
}

export function updateRecord(id: string, patch: Partial<WriteRecord>): WriteRecord[] {
  const next = loadRecords().map((record) => (record.id === id ? { ...record, ...patch } : record));
  persist(next);
  return next;
}

export function removeRecord(id: string): WriteRecord[] {
  const next = loadRecords().filter((record) => record.id !== id);
  persist(next);
  return next;
}

function startOfToday(): number {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

export interface LedgerStats {
  written: number;
  success: number;
  failed: number;
  images: number;
}

export function todayStats(records: WriteRecord[]): LedgerStats {
  const since = startOfToday();
  const today = records.filter((record) => record.at >= since);
  return {
    written: today.length,
    success: today.filter((record) => record.status === 'success').length,
    failed: today.filter((record) => record.status === 'failed').length,
    images: today.reduce((sum, record) => sum + record.generatedImages, 0),
  };
}
