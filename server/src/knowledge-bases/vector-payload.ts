import { createHash } from 'crypto';
import type { Metadata } from 'chromadb';
import type { KnowledgeBase } from './entities/knowledge-base.entity';
import type { KnowledgeBaseDocument } from './entities/knowledge-base-document.entity';
import type { KnowledgeBaseChunk } from './entities/knowledge-base-chunk.entity';

/**
 * 知识库向量库的 ID / 文本 / 元数据拼装，纯函数。
 * 向量 ID 里编入了 base/doc/chunk 三级定位，删除时按前缀条件清理。
 */

export function buildChunkVectorId(chunk: KnowledgeBaseChunk) {
  return `kb:${chunk.knowledgeBaseId}:doc:${chunk.documentId}:chunk:${chunk.id}`;
}

export function buildContentHash(value: string) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** 送入 embedding 的拼接文本：标题与来源信息在前，正文在后 */
export function buildVectorDocumentText(
  base: KnowledgeBase,
  document: KnowledgeBaseDocument | undefined,
  chunk: KnowledgeBaseChunk,
) {
  return [
    `标题：${chunk.title || document?.title || base.name}`,
    `知识库：${base.name}`,
    document?.sourceName ? `来源：${document.sourceName}` : '',
    chunk.sectionPath ? `章节路径：${chunk.sectionPath}` : '',
    chunk.blockType ? `内容块：${chunk.blockType}` : '',
    '正文：',
    chunk.content,
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildVectorMetadata(
  base: KnowledgeBase,
  document: KnowledgeBaseDocument | undefined,
  chunk: KnowledgeBaseChunk,
): Metadata {
  return {
    knowledgeBaseId: chunk.knowledgeBaseId,
    knowledgeBaseName: base.name,
    categoryId: chunk.categoryId ?? 0,
    documentId: chunk.documentId,
    chunkId: chunk.id,
    chunkIndex: chunk.chunkIndex,
    sort: chunk.sort,
    title: chunk.title || document?.title || base.name,
    sourceName: document?.sourceName || base.name,
    contentType: base.contentType,
    fileName: base.fileName || '',
    fileUrl: base.fileUrl || '',
    sectionPath: chunk.sectionPath || '',
    blockType: chunk.blockType || 'paragraph',
    manualStartOffset: chunk.manualStartOffset ?? -1,
    manualEndOffset: chunk.manualEndOffset ?? -1,
  };
}
