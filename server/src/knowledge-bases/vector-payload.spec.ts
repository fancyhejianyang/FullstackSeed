import {
  buildChunkVectorId,
  buildContentHash,
  buildVectorDocumentText,
  buildVectorMetadata,
} from './vector-payload';
import type { KnowledgeBase } from './entities/knowledge-base.entity';
import type { KnowledgeBaseDocument } from './entities/knowledge-base-document.entity';
import type { KnowledgeBaseChunk } from './entities/knowledge-base-chunk.entity';

const base = {
  id: 7,
  name: '产品手册',
  contentType: 'md',
  fileName: 'manual.md',
  fileUrl: 'https://files/manual.md',
} as KnowledgeBase;

const document = {
  id: 12,
  title: '安装指南',
  sourceName: '安装指南（第三版）',
} as KnowledgeBaseDocument;

const chunk = {
  id: 99,
  knowledgeBaseId: 7,
  documentId: 12,
  chunkIndex: 3,
  sort: 30,
  title: '安装步骤',
  content: '第一步…',
  sectionPath: '安装 > 步骤',
  blockType: 'paragraph',
  categoryId: 5,
  manualStartOffset: 10,
  manualEndOffset: 40,
} as KnowledgeBaseChunk;

describe('vector-payload', () => {
  it('向量 ID 编入 base/doc/chunk 三级定位', () => {
    expect(buildChunkVectorId(chunk)).toBe('kb:7:doc:12:chunk:99');
  });

  it('内容哈希稳定且为 sha256', () => {
    const hash = buildContentHash('第一步…');
    expect(hash).toHaveLength(64);
    expect(hash).toBe(buildContentHash('第一步…'));
    expect(hash).not.toBe(buildContentHash('第二步…'));
  });

  it('拼接文本按「标题/知识库/来源/章节/正文」组织，缺项自动省略', () => {
    const text = buildVectorDocumentText(base, document, chunk);
    expect(text).toContain('标题：安装步骤');
    expect(text).toContain('知识库：产品手册');
    expect(text).toContain('来源：安装指南（第三版）');
    expect(text).toContain('章节路径：安装 > 步骤');
    expect(text).toContain('正文：\n第一步…');

    const minimal = buildVectorDocumentText(base, undefined, {
      ...chunk,
      title: '',
      sectionPath: null,
      blockType: null,
    } as KnowledgeBaseChunk);
    expect(minimal).toContain('标题：产品手册');
    expect(minimal).not.toContain('来源：');
    expect(minimal).not.toContain('章节路径：');
  });

  it('元数据字段齐全，缺失值给安全默认', () => {
    const metadata = buildVectorMetadata(base, document, chunk);
    expect(metadata).toMatchObject({
      knowledgeBaseId: 7,
      knowledgeBaseName: '产品手册',
      documentId: 12,
      chunkId: 99,
      title: '安装步骤',
      sectionPath: '安装 > 步骤',
      blockType: 'paragraph',
      manualStartOffset: 10,
    });

    const fallback = buildVectorMetadata(base, undefined, {
      ...chunk,
      categoryId: null,
      title: '',
      sectionPath: null,
      blockType: null,
      manualStartOffset: null,
      manualEndOffset: null,
    } as KnowledgeBaseChunk);
    expect(fallback).toMatchObject({
      categoryId: 0,
      title: '产品手册',
      sourceName: '产品手册',
      sectionPath: '',
      blockType: 'paragraph',
      manualStartOffset: -1,
      manualEndOffset: -1,
      fileName: 'manual.md',
    });
  });
});
