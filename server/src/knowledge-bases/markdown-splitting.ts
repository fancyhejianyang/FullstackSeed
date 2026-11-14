import { BadRequestException } from '@nestjs/common';
import type { KnowledgeChunkConfig } from '../knowledge-chunk-configs/entities/knowledge-chunk-config.entity';
import type { KnowledgeBaseCategory } from './entities/knowledge-base-category.entity';

/**
 * 知识库 Markdown 分片：全部是无状态的纯函数。
 * 从 knowledge-bases.service.ts 抽出，便于单独测试与复用。
 */

export type KnowledgeChunkBlockType =
  | 'paragraph'
  | 'list'
  | 'table'
  | 'mixed'
  | 'manual';

export interface MarkdownStructureBlock {
  sectionPath: string[];
  blockType: Exclude<KnowledgeChunkBlockType, 'manual'>;
  content: string;
}

export interface StructuredKnowledgeChunk {
  title: string;
  sectionPath: string | null;
  blockType: KnowledgeChunkBlockType;
  content: string;
  coreContent: string;
}

export const STRUCTURED_DOCUMENT_PARSE_INSTRUCTIONS = [
  '你是企业知识库文档结构化解析助手。输出必须是可直接用于知识库分片的 Markdown 正文。',
  '只保留原文中能够被事实依据支持的内容，不得补充、猜测或编造。',
  '必须使用 #、##、### 表示清晰的标题层级；标题应简洁准确，正文紧跟所属标题。',
  '保留完整的列表、表格、问答、数值、单位、条件、例外和链接；不要把表格改写为无结构长段落。',
  '原文没有标题时，可根据原文明确主题补充必要标题；无法可靠判断时仅保留一个文档总标题。',
  '不要输出 JSON、HTML、XML、解释、前言、总结说明或 ```markdown 代码围栏。',
].join('\n');

export function splitMarkdown(
  content: string,
  config: KnowledgeChunkConfig,
  deadline: number,
  documentTitle: string,
): StructuredKnowledgeChunk[] {
  const text = normalizeKnowledgeMarkdown(content, documentTitle);
  if (!text) return [];
  const chunkSize = config.chunkSize || 1200;
  const overlap = Math.min(config.chunkOverlap || 0, chunkSize - 1);
  const blocks = extractMarkdownStructureBlocks(text, deadline);
  if (!blocks.length) return [];

  const chunks: StructuredKnowledgeChunk[] = [];
  let current: MarkdownStructureBlock | null = null;
  const flushCurrent = () => {
    if (!current?.content.trim()) return;
    const pieces = splitStructuredBlock(
      current,
      chunkSize,
      overlap,
      deadline,
    );
    const sectionPath = current.sectionPath.join(' > ').slice(0, 500) || null;
    const title =
      sectionPath && sectionPath !== documentTitle
        ? `${documentTitle} · ${sectionPath}`
        : documentTitle;
    pieces.forEach((coreContent, index) => {
      const previous = chunks[chunks.length - 1];
      const shouldCarryOverlap =
        overlap > 0 &&
        index === 0 &&
        previous?.sectionPath === sectionPath &&
        previous.coreContent.length > 0;
      const overlapContent = shouldCarryOverlap
        ? `${previous.coreContent.slice(-overlap)}\n`
        : '';
      const heading =
        config.preserveHeading && sectionPath
          ? `### ${current!.sectionPath[current!.sectionPath.length - 1]}\n\n`
          : '';
      chunks.push({
        title,
        sectionPath,
        blockType: current!.blockType,
        content: `${heading}${overlapContent}${coreContent}`.trim(),
        coreContent,
      });
    });
    current = null;
  };

  for (const block of blocks) {
    assertChunkDeadline(deadline);
    if (!current) {
      current = { ...block };
      continue;
    }
    const sameSection =
      current.sectionPath.join(' > ') === block.sectionPath.join(' > ');
    const mergedContent: string = `${current.content}\n\n${block.content}`;
    const mergedBlockType: MarkdownStructureBlock['blockType'] =
      current.blockType === block.blockType
        ? current.blockType
        : ('mixed' as const);
    const canMerge =
      sameSection &&
      current.blockType !== 'table' &&
      block.blockType !== 'table' &&
      mergedContent.length <= chunkSize;
    if (canMerge) {
      current = {
        sectionPath: current.sectionPath,
        blockType: mergedBlockType,
        content: mergedContent,
      };
      continue;
    }
    flushCurrent();
    current = { ...block };
  }
  flushCurrent();
  return chunks.filter((chunk) => chunk.content.trim());
}

export function extractMarkdownStructureBlocks(
  content: string,
  deadline: number,
) {
  const blocks: MarkdownStructureBlock[] = [];
  const headings: string[] = [];
  let currentLines: string[] = [];
  let currentBlockType: MarkdownStructureBlock['blockType'] = 'paragraph';
  const flush = () => {
    const blockContent = currentLines.join('\n').trim();
    if (blockContent) {
      blocks.push({
        sectionPath: headings.filter(Boolean),
        blockType: currentBlockType,
        content: blockContent,
      });
    }
    currentLines = [];
    currentBlockType = 'paragraph';
  };

  for (const line of content.split('\n')) {
    assertChunkDeadline(deadline);
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      flush();
      const level = heading[1].length;
      headings.length = level - 1;
      headings[level - 1] = heading[2].trim();
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const lineBlockType = resolveMarkdownLineBlockType(line);
    if (currentLines.length && lineBlockType !== currentBlockType) {
      flush();
    }
    currentBlockType = lineBlockType;
    currentLines.push(line);
  }
  flush();
  return blocks;
}

export function resolveMarkdownLineBlockType(
  line: string,
): MarkdownStructureBlock['blockType'] {
  if (/^\s*\|.*\|\s*$/.test(line)) return 'table';
  if (/^\s*(?:[-*+] |\d+[.)] )/.test(line)) return 'list';
  return 'paragraph';
}

export function splitStructuredBlock(
  block: MarkdownStructureBlock,
  chunkSize: number,
  overlap: number,
  deadline: number,
) {
  if (block.content.length <= chunkSize) return [block.content];
  if (block.blockType === 'paragraph') {
    return splitByParagraph(block.content, chunkSize, overlap, deadline);
  }
  return splitByLength(block.content, chunkSize, overlap, deadline);
}

export function buildStructuredChunkTitle(title: string, index: number) {
  const suffix = ` #${index}`;
  return `${title.slice(0, 200 - suffix.length)}${suffix}`;
}

export function buildDocumentParseSystemPrompt(
  customPrompt?: string | null,
) {
  return [customPrompt?.trim(), STRUCTURED_DOCUMENT_PARSE_INSTRUCTIONS]
    .filter(Boolean)
    .join('\n\n');
}

export function normalizeKnowledgeMarkdown(
  content: string,
  documentTitle?: string | null,
) {
  const normalized = normalizeParsedContent(content)
    .replace(/^```(?:markdown|md)?\s*\n?/i, '')
    .replace(/\n?```\s*$/, '')
    .trim();
  if (!normalized) return '';
  if (/^#{1,6}\s+/m.test(normalized)) return normalized;
  const title = documentTitle?.replace(/\s+/g, ' ').trim() || '知识库文档';
  return `# ${title}\n\n${normalized}`;
}

export function normalizeParsedContent(content: string) {
  return content
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function splitByLength(
  text: string,
  chunkSize: number,
  overlap: number,
  deadline: number,
): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    assertChunkDeadline(deadline);
    const end = Math.min(start + chunkSize, text.length);
    chunks.push(text.slice(start, end).trim());
    if (end >= text.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks.filter(Boolean);
}

export function splitByParagraph(
  text: string,
  chunkSize: number,
  overlap: number,
  deadline: number,
): string[] {
  assertChunkDeadline(deadline);
  const paragraphs = text
    .split(/\n{2,}/)
    .map((item) => item.trim())
    .filter(Boolean);
  if (!paragraphs.length) {
    return splitByLength(text, chunkSize, overlap, deadline);
  }
  const chunks: string[] = [];
  let current = '';
  for (const paragraph of paragraphs) {
    assertChunkDeadline(deadline);
    const next = current ? `${current}\n\n${paragraph}` : paragraph;
    if (next.length <= chunkSize) {
      current = next;
      continue;
    }
    if (current) chunks.push(current);
    if (paragraph.length > chunkSize) {
      chunks.push(...splitByLength(paragraph, chunkSize, overlap, deadline));
      current = '';
    } else {
      current = paragraph;
    }
  }
  if (current) chunks.push(current);
  if (!overlap) return chunks.filter(Boolean);
  return chunks.map((chunk, index) => {
    if (index === 0) return chunk;
    const prevTail = chunks[index - 1].slice(-overlap);
    return `${prevTail}\n${chunk}`.trim();
  });
}

export function resolveChunkDeadline(config: KnowledgeChunkConfig) {
  const minutes = Math.max(1, config.timeoutMinutes || 5);
  return Date.now() + minutes * 60 * 1000;
}

export function assertChunkDeadline(deadline: number) {
  if (Date.now() <= deadline) return;
  throw new BadRequestException('自动分片超时，请调大超时时间或改用手动分片');
}

export function assertSupportedDocumentFile(
  fileUrl: string,
  fileName?: string,
) {
  const supported = new Set([
    '.pdf',
    '.doc',
    '.docx',
    '.xls',
    '.xlsx',
    '.ppt',
    '.pptx',
    '.txt',
    '.md',
    '.png',
    '.jpg',
    '.jpeg',
    '.webp',
    '.bmp',
  ]);
  const name = (fileName || resolveFileName(fileUrl)).toLowerCase();
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')) : '';
  if (!supported.has(ext)) {
    throw new BadRequestException(
      '解析仅支持 .pdf .doc .docx .xls .xlsx .ppt .pptx .txt .md .png .jpg .jpeg .webp .bmp',
    );
  }
}

export function resolveFileName(fileUrl: string) {
  try {
    const pathname = new URL(fileUrl).pathname;
    return decodeURIComponent(pathname.split('/').pop() || '');
  } catch {
    return fileUrl.split('/').pop() || '';
  }
}

/** 分类树里找出某节点的全部后代 ID（用于级联删除/移动校验） */
export function collectDescendantIds(
  list: KnowledgeBaseCategory[],
  parentId: number,
) {
  const childrenMap = new Map<number, KnowledgeBaseCategory[]>();
  list.forEach((item) => {
    if (!item.parentId) return;
    const children = childrenMap.get(item.parentId) ?? [];
    children.push(item);
    childrenMap.set(item.parentId, children);
  });
  const ids: number[] = [];
  const stack = [...(childrenMap.get(parentId) ?? [])];
  while (stack.length) {
    const current = stack.pop()!;
    ids.push(current.id);
    stack.push(...(childrenMap.get(current.id) ?? []));
  }
  return ids;
}
