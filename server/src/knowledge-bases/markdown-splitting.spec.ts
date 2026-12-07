import { BadRequestException } from '@nestjs/common';
import type { KnowledgeChunkConfig } from '../knowledge-chunk-configs/entities/knowledge-chunk-config.entity';
import {
  assertChunkDeadline,
  assertSupportedDocumentFile,
  buildDocumentParseSystemPrompt,
  collectDescendantIds,
  normalizeKnowledgeMarkdown,
  normalizeParsedContent,
  resolveChunkDeadline,
  resolveFileName,
  splitByLength,
  splitByParagraph,
  splitMarkdown,
  type KnowledgeBaseCategory,
} from './markdown-splitting';

const config = (overrides: Partial<KnowledgeChunkConfig> = {}) =>
  ({
    chunkSize: 100,
    chunkOverlap: 0,
    separator: 'paragraph',
    preserveHeading: false,
    timeoutMinutes: 5,
    ...overrides,
  }) as KnowledgeChunkConfig;

describe('markdown-splitting', () => {
  describe('splitMarkdown', () => {
    it('按标题层级给分片标注章节路径', () => {
      const chunks = splitMarkdown(
        ['# 售后服务', '', '## 退货退款', '', '七日内可申请。'].join('\n'),
        config(),
        Date.now() + 1_000,
        '客服资料',
      );
      expect(chunks).toHaveLength(1);
      expect(chunks[0]).toMatchObject({
        title: '客服资料 · 售后服务 > 退货退款',
        sectionPath: '售后服务 > 退货退款',
        blockType: 'paragraph',
        content: '七日内可申请。',
      });
    });

    it('表格块不与相邻内容合并', () => {
      const chunks = splitMarkdown(
        [
          '前言内容。',
          '',
          '| 条件 | 要求 |',
          '| --- | --- |',
          '| 时间 | 七日内 |',
        ].join('\n'),
        config({ chunkSize: 500 }),
        Date.now() + 1_000,
        '文档',
      );
      expect(chunks.map((chunk) => chunk.blockType)).toEqual([
        'paragraph',
        'table',
      ]);
    });

    it('开启 overlap 时相邻分片携带上一片结尾', () => {
      // 单段长文本走定长切分，每个边界都携带 overlap
      const body = 'x'.repeat(300);
      const chunks = splitMarkdown(
        body,
        config({ chunkSize: 100, chunkOverlap: 20 }),
        Date.now() + 1_000,
        '文档',
      );
      expect(chunks.length).toBeGreaterThan(1);
      for (let i = 1; i < chunks.length; i += 1) {
        expect(chunks[i].coreContent).toContain(
          chunks[i - 1].coreContent.slice(-20),
        );
      }
    });

    it('超时立即抛错而不是无限切片', () => {
      expect(() =>
        splitMarkdown('# 标题\n\n内容', config(), Date.now() - 1, '文档'),
      ).toThrow(BadRequestException);
    });

    it('空内容返回空数组', () => {
      expect(splitMarkdown('', config(), Date.now() + 1_000, '文档')).toEqual(
        [],
      );
    });
  });

  describe('normalizeKnowledgeMarkdown', () => {
    it('无标题的正文自动补文档总标题', () => {
      expect(normalizeKnowledgeMarkdown('第一段内容', '产品手册')).toBe(
        '# 产品手册\n\n第一段内容',
      );
    });

    it('剥掉模型输出里的 markdown 代码围栏', () => {
      const output = '```markdown\n# 已有标题\n\n正文\n```';
      expect(normalizeKnowledgeMarkdown(output, '文档')).toBe(
        '# 已有标题\n\n正文',
      );
    });
  });

  describe('normalizeParsedContent', () => {
    it('统一换行、去不间断空格、压缩空行', () => {
      expect(normalizeParsedContent('a\u00a0b\r\nc\n\n\n\nd  \n')).toBe(
        'a b\nc\n\nd',
      );
    });
  });

  describe('splitByLength / splitByParagraph', () => {
    it('定长切分带重叠', () => {
      const text = 'x'.repeat(250);
      const chunks = splitByLength(text, 100, 20, Date.now() + 1_000);
      expect(chunks).toHaveLength(3);
      // 相邻片重叠 20 字符
      expect(chunks[1].length).toBeGreaterThanOrEqual(100);
    });

    it('段落切分优先按空行，超长段落回退定长', () => {
      const text = `${'a'.repeat(80)}\n\n${'b'.repeat(250)}`;
      const chunks = splitByParagraph(text, 100, 0, Date.now() + 1_000);
      expect(chunks[0]).toBe('a'.repeat(80));
      // 250 字符的段落按 100 切成 3 片
      expect(chunks.slice(1)).toHaveLength(3);
    });
  });

  describe('deadline 工具', () => {
    it('resolveChunkDeadline 至少给 1 分钟', () => {
      const deadline = resolveChunkDeadline({ timeoutMinutes: 0 } as KnowledgeChunkConfig);
      expect(deadline).toBeGreaterThan(Date.now() + 50_000);
    });

    it('assertChunkDeadline 过期抛错', () => {
      expect(() => assertChunkDeadline(Date.now() - 1)).toThrow(
        BadRequestException,
      );
      expect(() => assertChunkDeadline(Date.now() + 1_000)).not.toThrow();
    });
  });

  describe('文件校验', () => {
    it('支持的后缀通过', () => {
      expect(() => assertSupportedDocumentFile('https://x/a.PDF')).not.toThrow();
      expect(() =>
        assertSupportedDocumentFile('https://x/raw', '手册.docx'),
      ).not.toThrow();
    });

    it('不支持的后缀抛错并列举支持范围', () => {
      expect(() => assertSupportedDocumentFile('https://x/a.exe')).toThrow(
        /解析仅支持/,
      );
    });

    it('resolveFileName 解码 URL 路径，非法 URL 回退到分段', () => {
      expect(resolveFileName('https://x/a%20b.pdf')).toBe('a b.pdf');
      expect(resolveFileName('not-a-url/文件.md')).toBe('文件.md');
    });
  });

  describe('collectDescendantIds', () => {
    const node = (id: number, parentId: number | null) =>
      ({ id, parentId }) as KnowledgeBaseCategory;

    it('深度优先收集全部后代', () => {
      const list = [
        node(1, null),
        node(2, 1),
        node(3, 2),
        node(4, 1),
        node(5, null),
      ];
      expect(collectDescendantIds(list, 1).sort()).toEqual([2, 3, 4]);
      expect(collectDescendantIds(list, 3)).toEqual([]);
    });
  });

  describe('buildDocumentParseSystemPrompt', () => {
    it('自定义提示词与结构化规则拼接', () => {
      const prompt = buildDocumentParseSystemPrompt('保留产品型号和单位。');
      expect(prompt).toContain('保留产品型号和单位。');
      expect(prompt).toContain('不得补充、猜测或编造');
    });

    it('无自定义提示词时只有结构化规则', () => {
      const prompt = buildDocumentParseSystemPrompt(null);
      expect(prompt).not.toContain('\n\n');
    });
  });
});
