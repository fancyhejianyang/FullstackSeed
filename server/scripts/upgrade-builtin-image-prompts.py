# -*- coding: utf-8 -*-
"""
为内置 img-* 模板生成「带品类名 + 卖点方向」的 5 段式 imagePrompt，
并给 7 张轮播图补上 name（界面编号胶囊要靠它显示图名）。
运行：python scripts/upgrade-builtin-image-prompts.py
"""
import io, re

FILE = 'src/channels/miaoshou/miaoshou-temu-builtin-templates.ts'

# 每个模板的品类主体 + 卖点方向（imagePrompt 的【主体与卖点】段用）
SUBJECT = {
    'img-figurine-12140': ('仿真摆件', '造型还原度与表面涂装质感'),
    'img-necklace-29542': ('吊坠项链', '吊坠造型、链长与金属光泽'),
    'img-earring-29514': ('垂坠耳环', '垂坠长度、轻盈佩戴与金属做工'),
    'img-storage-54156': ('收纳盒', '可折叠/带盖结构与分隔收纳'),
    'img-pet-toy-1864': ('狗咀嚼玩具', '咬合结构与耐咬材质'),
    'img-phone-case-4414': ('手机壳', '贴合防护、开孔精准与图案质感'),
    'img-makeup-brush-19641': ('化妆刷套装', '刷毛柔软度与刷型齐全'),
    'img-kitchen-tool-9923': ('厨房工具套装', '材质工艺与握持手感'),
    'img-tote-29163': ('女士托特包', '容量与包型挺括度'),
}

# 7 张图的 name：按 prompt 里的关键词判定（先匹配到的优先）
NAME_RULES = [
    ('封面图', r'Temu 白底主图'),
    ('尺寸图', r'尺寸净底图'),
    ('佩戴图', r'佩戴|颈侧|耳部佩戴|模特使用'),
    ('细节图', r'微距|特写'),
    ('立体图', r'立体图|侧背图'),
    ('结构图', r'背面结构|链扣|内衬|开合内部'),
    ('场景图', r'场景图|平铺搭配|桌面场景|化妆台'),
    ('收纳图', r'收纳状态'),
    ('容量图', r'容量示意'),
    ('组合图', r'组合图|全家福|多规格|套装全家福|多款'),
    ('多角度图', r'多角度'),
    ('悬浮图', r'悬浮'),
    ('俯拍图', r'俯拍平铺|内部俯拍'),
    ('互动图', r'互动'),
]


def build_rule(subject, selling):
    return (
        '【Temu风格总纲】基于参考产品图生成 Temu 跨境电商商品图，图生图而非海报：产品清楚、卖点直接、手机端一眼看懂；画面简洁明亮、背景干净不抢产品，主体放大完整露出，信息区留白便于后期排版；'
        '【主体与卖点】' + subject + '完整露出、占画面主体不拍小；只讲一个可验证卖点——' + selling + '，不堆元素、不做海报式排版；'
        '【限制词】以采集实拍图为唯一事实，严格保持商品形状、颜色、材质、纹理、数量、结构与标签文字不变；不重绘、不变形、不增减配件，不生成原图里没有的文字、品牌、认证标识；只允许改变背景、布光、机位与构图；'
        '【画面与规格】清除指纹、灰尘与瑕疵，商品干净崭新、边缘清晰锐利；光线柔和均匀，商品与场景光照一致、色温亮度饱和度协调、高光阴影真实、无生硬接缝、自然融合不留痕迹；主图 1:1 纯白 RGB(255,255,255) 无缝背景、主体居中占 85%-90%、长边≥1600px；禁止文字、水印、Logo、边框、价格标签、促销符号、拼贴与模特；'
        '【材质提示】按主材质补一句布光即可，不堆专业摄影参数：织物保留纹理与绒面、硬表面控制高光不过曝、玻璃控制反光。'
    )


with io.open(FILE, 'r', encoding='utf-8') as f:
    src = f.read()

# 1) 给每个模板替换 imagePrompt（按 id 定位到下一个 imagePrompt 行）
for tid, (subject, selling) in SUBJECT.items():
    m = re.search(r"(    id: '" + re.escape(tid) + r"',)", src)
    if not m:
        print('MISS id', tid); continue
    ip = src.find('    imagePrompt: WHITE_BG_RULE,', m.start())
    if ip < 0:
        print('MISS imagePrompt', tid); continue
    rule = build_rule(subject, selling).replace("'", "\\'")
    src = src[:ip] + "    imagePrompt: '" + rule + "'," + src[ip + len('    imagePrompt: WHITE_BG_RULE,'):]

# 2) 给 7 张图补 name（只处理当前没有 name 的条目）
def add_name(match):
    prompt = match.group(1)
    for name, pat in NAME_RULES:
        if re.search(pat, prompt):
            return "{ ratio: '1:1', name: '" + name + "', prompt: '" + prompt + "' }"
    return match.group(0)

src, n = re.subn(r"\{ ratio: '1:1', prompt: '([^']*)' \}", add_name, src)
print('named items processed =', n)

with io.open(FILE, 'w', encoding='utf-8') as f:
    f.write(src)
print('DONE')
