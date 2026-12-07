# 提示词模板库（Warm Ecom Poster · 多风格通用版）

> **画幅分流**：本文件只服务 4:5 海报。需要 1688/TEMU 的 1:1 七图套图（白底 + 主图 + 细节 + 场景）时，改用 `references/1688-suite-prompts.md`，不要套用本文件的 4:5 骨架。

本文件提供与风格解耦的通用骨架。使用时：先按 SKILL.md 的「风格决策流程」确定风格，再把对应风格的锚点块填入 `[[STYLE_ANCHOR]]`，最后替换其余 `[[...]]` 占位项。

五套风格的锚点原文见各自文件 `references/styles/<风格名>.md` 的「英文提示词锚点（风格块）」一节，也可直接用下表：

| 风格名 | 一句话锚点（可直接嵌入） |
|--------|--------------------------|
| `amber-cream` | `oversized rounded-bold dark-brown headline with cream-white outline, cream pill labels with amber-gold circular line icons, single sharp product hero on a softly blurred warm cream/beige home scene, gentle natural window light, soft shadows, shallow depth of field, low-saturation warm cream palette, cozy homely trustworthy mood` |
| `blue-bright` | `oversized two-tone headline (charcoal near-black + royal blue) in extra-bold sans-serif with no outline, light-blue circular icons with royal-blue line art, white rounded-corner info cards, single sharp product hero on a bright warm-white home scene with dappled sunlight patches, high-key exposure, realistic reflections on stainless steel and water, warm-white base with royal-blue accents, clean modern trustworthy mood` |
| `wood-terracotta` | `oversized two-tone headline (espresso dark brown + terracotta rust orange) in extra-bold sans-serif with no outline, dark-brown solid circular icons with cream-white line art, cream rounded-corner info cards with terracotta-orange value pills, single sharp product hero on a warm wood home scene with golden dappled sunlight patches, realistic wood grain and metal reflections, warm beige/wood base with terracotta-orange accents, cozy Nordic homely mood` |
| `elegant-cream` | `oversized single-color near-black serif headline (no two-tone, no sans-serif), taupe solid circular icons with cream-white line art, cream rounded-corner pill labels and info cards with dark-brown text, single sharp product hero in center-lower on a white marble vanity counter with perfume bottle, white flowers, gold-rim mirror and makeup brushes, bright soft natural window light with gentle light patches, high-key exposure without overexposing the product, realistic reflections on glass, metal and marble, creamy warm-white base with champagne-gold and taupe accents, elegant refined feminine mood` |
| `coffee-craft` | `oversized single-color extra-bold sans-serif headline (deep espresso brown or cream-white, no two-tone), deep-brown solid circular icons with cream-white line art, cream rounded-corner info cards with dark-brown text, single sharp product hero in center-lower on a warm coffee-toned wooden table with coffee beans, burlap cloth, ceramic cup and stainless-steel / solid-wood / ceramic materials, soft natural window light with warm golden light patches, realistic reflections on polished stainless steel and wood grain, deep espresso-brown warm palette with silver and oak accents, cozy handcrafted coffee ritual mood` |

---

## 1. 通用英文提示词骨架

**路径 A · 模型直接渲染文字**（推荐，标题即设计元素；GPT-4o / Ideogram / FLUX / SD3）：
```
Vertical 4:5, photorealistic e-commerce product poster. [[STYLE_ANCHOR]]. [[PRODUCT: detailed appearance, material, signature features, color]] as the single sharp hero, placed [[POSITION: center / center-lower]] on [[SCENE: specific home setting, floor, rug, furniture, plants, props]], with natural sunlit bands and soft light patches across the scene, background softly blurred. [[LAYOUT MODULE]]. In the upper area, an oversized two-tone headline in extra-bold sans-serif with no outline reading exactly "[[HEADLINE_LINE1]]" / "[[HEADLINE_LINE2]]", a smaller subtitle "[[SUBTITLE]]", and [[N]] circular icons with line art and short labels reading exactly [[LABELS: exact English text]]. All text in English only, no other language, correct spelling and legible letterforms. Natural window light with visible sun patches, gentle shadows, shallow depth of field, product not overexposed, realistic material texture and reflections. High resolution, sharp product. --ar 4:5 --style raw --v 6.1 --q 2
```
> 注：标题句按选定风格替换——`amber-cream` 用 `a rounded-bold dark-brown headline with cream-white outline reading exactly "[[HEADLINE]]"`；`elegant-cream` 用 `an oversized single-color near-black serif headline reading exactly "[[HEADLINE]]"`（无双色分行）。其余两套用骨架中的双色无衬线句。

**路径 B · 底图无文字，后期叠加**（Midjourney 等文字渲染弱的工具，最可靠）：
```
Vertical 4:5, photorealistic e-commerce product poster. [[STYLE_ANCHOR]] but with NO text anywhere. [[PRODUCT]] as the single sharp hero, placed [[POSITION]] on [[SCENE]], with natural sunlit bands and soft light patches, background softly blurred. [[LAYOUT MODULE]]. Leave the upper area completely clean and empty of any text or letters, reserved for a headline and icon badges to be added later. No text, no letters, no words anywhere in the image. Natural window light with visible sun patches, gentle shadows, shallow depth of field, product not overexposed, realistic material texture and soft specular highlights. High resolution, sharp product. --ar 4:5 --style raw --v 6.1 --q 2
```

### 语言约束规则
- 画面文案语言是独立参数 `[[LANGUAGE]]`，**默认英文（English）**。
- 路径 A（默认推荐）：写明 `English text only, no other language`，把标题分行与标签英文原文嵌入引号。
- 路径 B：长文案/参数表/需逐字准确时，底图写 `No text...`，文字后期叠加。
- 负面词不得含 `English text` 或 `Latin letters`。

## 2. 版式变体骨架（替换 `[[LAYOUT MODULE]]`）

- **单品特写 + 竖排图标条**：`three solid circular icons with line art stacked vertically along the left side, each followed by a short label...`
- **圆形放大图 + 标签**：`three circular magnified insets connected by thin leader lines to pill labels, each showing a close detail of the product...`
- **人物使用场景**：`a woman/person in a knit sweater interacting naturally near the product, realistic hands and skin, home background...`
- **占地标注图**：`a dashed elliptical outline on the floor around the product base with a text label of floor area, thin arrow, compact-corner context...`
- **右侧竖排材质特写卡**：`three vertically stacked close-up cards on the right, each a rounded info card with a title and short description above a macro photo of the corresponding detail...`
- **尺寸标注图**：`product centered with clean dimension arrows crossing the product, leave generous blank space along the dimension lines; NO numbers, digits, units, arrows labels or text generated in the image — all size values will be added in post-production. The post-production labels MUST show dual units in the format "18.5 cm / 7.3 in" (1 inch = 2.54 cm, inch rounded to 1 decimal), a bottom info bar with two circular icons and text...`
- **参数表**：`a large white rounded information card in the upper area with a two-column spec table separated by a thin line, each row with a circular icon, a small label and a bold value...`
- **刻度对比**：`a horizontal scale infographic card, dashed line with node icons and highlighted node...`
- **材质分解**：`an exploded cross-section showing stacked material layers with water flowing through, label cards connected by thin leader lines...`
- **2×2 宫格 / 上下分屏 / 套装分解 / 多图标环绕**：按具体内容描述，保持选定风格的产品外观与光线一致。

## 3. 中文整合描述骨架

```
竖版4:5电商海报，[[风格名]]风格：[[产品外观与主体]]置于[[场景与道具]]之上，产品清晰锐利、背景虚化；[[位置]]为[[双色/单色]]超大标题（[[标题配色与字形]]），下接[[副标题/图标条/信息卡]]（[[图标与卡片特征]]）；[[背景材质与光线]]，材质质感真实；文字英文，短标题直接渲染、参数卡可后期叠加。
```

## 4. 通用负面提示词（全系列共用）

```
extra limbs, malformed hands or fingers, distorted or deformed product, inconsistent product shape/color/details across panels, gibberish text, unreadable text, wrong language, random letters, watermark, logo, brand name, dark or muddy background, dim lighting, harsh shadows, overexposed product, oversaturation, plastic-looking texture, cluttered background, low resolution, blurry product, duplicated parts, warped perspective, unnatural reflections, cold color cast
```
> 语言类负面词：语言统一英文，**不含** `English text, Latin letters`。按风格追加色彩抑制项——`blue-bright` 加 `brown or amber accents`；`wood-terracotta`、`amber-cream`、`elegant-cream`、`coffee-craft` 均加 `blue or cool-toned accents`。

### 套图机位分配（一套图不能只有一个角度）

| 分镜 | 机位 | 景别 | 场景要求 |
|---|---|---|---|
| 封面 / 主图 | 正面平视，与产品中心同高 | 中景，产品占 40%–55% | 背景干净，只留少量虚化元素 |
| 立体图 | 45° 斜侧（左前或右前），略高于中心 | 中景，同时见正面与一个侧面 | 换一处场景角落 |
| 场景图 | 平视或略高，产品放在使用位置 | 中景：产品占 25%–35%，人物占 30%–45% | **真人半身入画正在用产品** + 家居背景 ≥6 件虚化元素 |
| 细节图 | 微距贴近，局部占画面 60% 以上 | 特写 | 浅景深、侧光突出质感 |
| 组合图 | 垂直向下俯拍 | 俯视平铺，按用途或大小排列 | 台面，件数配色完整可见 |
| 尺寸图 | 正面平视或俯拍 | 产品占 55%–65%，四周留白 | 同风格实景，见尺寸规范 |

**附加元素按序号轮换**，不要每张都放同一个，也不要全靠同一张参考图：
圆形局部放大 inset（放大材质/结构）→ 手部或宠物互动 → 功能图标 + 箭头指引 → 前景虚化道具制造纵深 → 同系列配件/使用小物。

**参考图要换**：同一商品的多张采集原图（不同角度、不同细节）优先分给不同分镜。源图角度差异带进结果，比在提示词里描述「换个角度」有效得多——图生图会照着参考图复刻，用同一张就必然出一套同角度图。

### 生活场景图规范（这一张决定"卖给谁、什么时候用"）

参考图里这类图不是"把产品放进一个暖色房间"，而是完整的家庭生活切片，三个要素缺一不可：

1. **真人入画**：半身或大半身，正在自然地使用产品——手上有真实动作（端起/摇动/按下/放置/擦拭/抚摸），表情放松，居家针织衫或家居服，**不看镜头、不遮挡产品**。人物占 30%–45%，产品占 25%–35% 且保持最清晰。
2. **空间可读**：一眼能认出这是什么房间。按品类选场景——
   - 咖啡 / 餐具 / 厨房小电 → 餐边柜旁的实木餐桌（橱柜、置物架、玻璃罐、窗纱、面包板、餐巾）
   - 宠物用品 → 客厅地毯与沙发之间（沙发、盖毯、木边几、绿植、窗帘、挂画、玩具）
   - 首饰 / 美妆 → 卧室梳妆台（金边圆镜含人物倒影、花束、香水瓶、刷筒、纱帘）
   - 清洁电器 / 小家电 → 客厅木地板与地毯交界（书桌、书架、落地灯、绿植、窗帘）
   - 家具 / 收纳 → 客厅沙发旁（布艺沙发、针织盖毯、书架、大叶绿植、白窗帘）
3. **背景 ≥6 件元素，但全部虚化**：元素多是为了衬托主体，不是为了抢戏。任何一件道具都不能比产品更清晰；前景再压一层虚化织物或叶片，把画面分成前 / 中 / 后三层。

这一张的附加元素优先用「胶囊卖点标签」或「宠物入镜」，**不要**塞功能箭头和图标条——那会把它变成信息图，破坏生活感。

### 尺寸图标注规范（全局强制，适用所有风格）
- **标注样式**（对齐参考图）：细直线贯穿产品对应边、**两端实心三角箭头**、数值放圆角胶囊压在尺寸线中点；胶囊里 **cm 用大字号、`/ 9.1 in` 用约 0.7 倍小字号跟在后面**。
- **位置随产品形态走，不要固定"左高下宽"**：
  - 宽扁产品（碗 / 枕 / 边几 / 收纳盒，`宽 ÷ 高 ≥ 1.15`）→ 宽度标上方、高度标右侧、深度标在上方内侧（更靠产品）
  - 高瘦产品（磨豆机 / 瓶 / 立式家电，`宽 ÷ 高 < 1.15`）→ 高度标左侧、宽度标底部、深度标顶部
  - 形态按**真实尺寸比**判断，不按图片里的检测框（场景图的产品框是固定居中框，近似正方形）
- 尺寸线从产品边缘用**细虚线延长线**引出（参考图每张都有）；两条平行线（外径 / 内径）不能等长：内侧那条按 `深度 ÷ 宽度` 真实比例缩短，且不重复画延长线。
- 双单位：`18.5 cm / 7.3 in`；换算 `1 inch = 2.54 cm`，英寸保留 1 位小数、整数省略小数。
- **尺寸图本身也走该风格的实景**，不要单独出纯白净底图（会和套图其他张割裂）：产品正面完整居中、占画面 55%–65%，左侧与下方留出干净、无杂物、无高对比纹理的留白区给标注；场景道具只放画面边缘或产品背后。
- 画面内**不得出现任何数字、尺寸数值、刻度线、尺寸箭头、软尺或手指**；允许上部 2–4 词英文标题（如 `SIZE GUIDE`），可配 1–2 张米白圆角信息卡（图标 + 2–3 词标签）靠边放置。
- 数值由真实 SKU 数据经标注接口后期叠加；负面词加 `numbers, digits, ruler, measuring tape, dimension arrows`（尺寸图场景）以防模型自画。
- **线型与配色由标注程序按底图自动选**，不写进提示词：有木纹/织物纹理用实线、平滑背景用虚线；极亮底用深棕线 + 深棕胶囊米白字，亮底用白线 + 深棕胶囊，暗底用白线 + 米白胶囊深棕字。

## 5. 元提示词（自动判风格 + 一键生成）

给出主体即可，让 AI 先判风格再产出提示词。替换末行主体即可。

```
你是一名电商视觉提示词专家。我会给你一个产品主体（或一张参考图）。请先判断应采用的电商海报风格，再输出一段可直接复制的英文生图提示词与画面文字清单。

【可用风格库】
- amber-cream（暖棕琥珀金）：深棕粗圆体+奶油白描边标题、琥珀金圆白线图标、米白胶囊、柔和暖色家居。适合毛绒玩具、陶瓷、厨具、母婴、宠物软品、通用居家品。
- blue-bright（宝蓝明亮）：炭黑+宝蓝双色无衬线标题、浅蓝圆宝蓝线图标、白色参数卡/刻度/分解、高调暖白+光斑。适合小家电、智能设备、宠物电器、需参数信息图的产品。
- wood-terracotta（暖木陶土）：深棕近黑+赤陶橙双色无衬线标题、深棕实心圆米白线图标、米白卡+赤陶橙数值胶囊、暖木家居+暖金光斑。适合实木/藤编家具、软装、北欧手作家居。
- elegant-cream（雅致奶油轻奢）：黑色衬线体单色大标题、棕褐圆米白线图标、米白胶囊/信息卡、大理石梳妆台+香水+鲜花+金边镜、高调暖白光。适合首饰盒/珠宝手表收纳、化妆品收纳、香水、美妆工具、女性配饰、梳妆台用品。
- coffee-craft（暖棕咖啡手作）：深咖啡棕/奶白单色无衬线标题、深棕圆米白线图标、米白信息卡、木桌+咖啡豆+麻布+不锈钢、深棕暖调光斑。适合咖啡磨豆机、咖啡器具、手作木质小家电、厨房小工具。

【判风格规则】
1. 用户显式指定 → 直接用。
2. 有参考图 → 按标题字形/强调色与图标底色匹配（衬线单色标题是 elegant-cream 强识别点，深咖啡棕单色无衬线+咖啡豆场景是 coffee-craft 强识别点）；不匹配则询问是否登记新风格。
3. 只有主体 → 木质家具/软装→wood-terracotta；首饰盒/珠宝/化妆品收纳/香水/美妆/女性配饰→elegant-cream；咖啡磨豆机/咖啡器具/手作木质小家电→coffee-craft；小家电/智能/需参数→blue-bright；毛绒/陶瓷/厨具/母婴/宠物软品/通用→amber-cream；无法判断→amber-cream 并说明。
4. 画面文案语言统一为英文。
5. 尺寸图标注一律 cm + 英寸双单位（`数值 cm / 数值 in`，1 in = 2.54 cm），数值后期叠加、AI 不出数字。

【输出结构】
A. 选用风格 + 判断依据（一句话）
B. 英文生图提示词：一段、自包含、整段可复制，含画幅、风格锚点、产品 hero、场景光斑、版式、对应风格标题与英文原文（English text only）
C. 画面文字清单：标题、副标题、标签/参数卡英文原文（尺寸图标注列 cm/in 双单位示例）
D. 通用负面提示词（含按风格追加的色彩抑制项）

【我的主体】：{填入产品名称/品类/关键卖点，或附参考图}
```

## 6. 填空示例

- **宠物饮水机**（主体判风格→blue-bright）：`a cordless cream-white pet water fountain with stainless-steel bowl` / 标题 `3L Capacity` + 参数卡
- **花朵边几**（主体判风格→wood-terracotta）：`a two-tier flower-shaped walnut side table with matte-black steel frame` / 标题 `Small Table, / Big Style` + 竖排图标条
- **三层旋转首饰盒**（主体判风格→elegant-cream）：`a three-tier rotating clear PET jewelry organizer box with wavy texture and silver bear handle` / 标题 `More Than Meets the Eye` + 米白胶囊
- **手摇咖啡磨豆机**（主体判风格→coffee-craft，尺寸图）：`a hand-crank coffee grinder with solid wood box, stainless steel bowl and ceramic burr` / 标题 `Compact Size` + 尺寸标注 `18.5 cm / 7.3 in`（cm/in 双单位）
- **毛绒长颈鹿玩具**（主体判风格→amber-cream）：`a mustard-yellow corduroy giraffe plush dog toy` / 标题 `PLAY ALL DAY` + 米白胶囊

> 通用原则：风格由判断流程决定；风格定后只替换产品、场景、版式与文案，风格锚点、光线、图标系统、画幅保持固定。
