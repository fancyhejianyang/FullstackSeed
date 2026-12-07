import { buildTailNotes, buildTemplateNotes, buildTransformInstruction } from './temu-transform-prompt';

describe('temu-transform-prompt 标题语言', () => {
  it('指令里要求 title 必须是英文', () => {
    const instruction = buildTransformInstruction('');
    expect(instruction).toContain('title 是 Temu 站点上架展示的英文标题');
    expect(instruction).toContain('不得直接输出中文原标题');
  });

  it('没有模板备注时，结尾也要带语言锁', () => {
    const instruction = buildTransformInstruction('');
    expect(instruction).toContain('title 一律输出英文');
  });

  it('模板的中文标题要求后面紧跟语言锁，避免把语言带偏', () => {
    const notes = buildTemplateNotes({ titleRule: '必须包含肩部支撑枕、人体工学、可调节' });
    const instruction = buildTransformInstruction(notes);
    expect(instruction).toContain('必须包含肩部支撑枕');
    expect(instruction.indexOf('title 一律输出英文')).toBeGreaterThan(instruction.indexOf('必须包含肩部支撑枕'));
  });

  it('buildTailNotes 单独拼装也带语言锁', () => {
    expect(buildTailNotes('')).toBe('无论上面的标题要求用什么语言描述，title 一律输出英文（Temu 站点展示语言），不要输出中文标题。');
    expect(buildTailNotes('标题要求：X')).toContain('标题要求：X；无论上面的标题要求');
  });
});
