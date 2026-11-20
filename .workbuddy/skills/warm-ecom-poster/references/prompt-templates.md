# 提示词模板库（Warm Ecom Poster · V2 明亮蓝调）

本文件提供可直接复制填空的提示词骨架，遵循 SKILL.md V2 的"必须保留特征"。使用时只替换 `[[...]]` 占位项。

**风格锚点（所有模板共用，不得省略）**：
`Vertical 4:5, photorealistic bright blue-and-white home e-commerce product poster, oversized two-tone headline (charcoal near-black + royal blue) in extra-bold sans-serif with no outline, light-blue circular icons with royal-blue line art, white rounded-corner info cards, product hero in center-lower on a bright warm-white home scene with dappled sunlight patches on a chunky-knit rug and light wood floor, soft natural window light, shallow depth of field, clean high-key exposure without overexposing the product, realistic reflections on stainless steel and water, warm-white base with royal-blue accents, English text only`

---

## 1. 通用英文提示词骨架（单品特写 / 场景图）

**路径 A · 模型直接渲染文字**（推荐，标题即本风格核心设计元素；适用于 GPT-4o / Ideogram / FLUX / SD3）：
```
Vertical 4:5, photorealistic bright blue-and-white home e-commerce product poster. [[PRODUCT: detailed appearance, material, signature features, color]] as the single sharp hero, placed [[POSITION: center-lower]] on [[SCENE: bright warm-white home setting, chunky-knit or boucle rug, light wood floor, linen sofa, green plant, sheer curtain]], with warm dappled sunlight patches and soft sunlit bands falling across the floor and rug, background softly blurred. [[LAYOUT MODULE]]. In the upper area, an oversized two-tone headline in extra-bold sans-serif with no outline, first line charcoal near-black and second line royal blue, reading exactly "[[HEADLINE_LINE1]]" / "[[HEADLINE_LINE2]]", a smaller dark-gray subtitle "[[SUBTITLE]]", and [[N]] light-blue circular icons with royal-blue line art followed by short dark-gray phrases reading exactly [[LABELS: exact English text]]. All text in English only, no other language, correct spelling and legible letterforms. Bright natural window light with visible sun patches, gentle shadows, shallow depth of field, product not overexposed, realistic material texture and reflections on stainless steel and water. High resolution, sharp product, high-key warm-white palette with royal-blue accents, clean modern homely trustworthy mood. --ar 4:5 --style raw --v 6.1 --q 2
```

**路径 B · 底图无文字，后期叠加**（适用于 Midjourney 等文字渲染弱的工具，最可靠）：
```
Vertical 4:5, photorealistic bright blue-and-white home e-commerce product poster. [[PRODUCT]] as the single sharp hero, placed [[POSITION]] on [[SCENE]], with warm dappled sunlight patches and soft sunlit bands on the floor and rug, background softly blurred. [[LAYOUT MODULE]]. Leave the upper area completely clean and empty of any text or letters, reserved for an oversized two-tone headline and light-blue icon badges to be added later. No text, no letters, no words anywhere in the image. Bright natural window light with visible sun patches, gentle shadows, shallow depth of field, product not overexposed, realistic material texture and soft specular highlights. High resolution, sharp product, high-key warm-white palette with royal-blue accents, clean modern homely trustworthy mood. --ar 4:5 --style raw --v 6.1 --q 2
```

### 语言约束规则（关键）
- 画面文案语言是独立参数 `[[LANGUAGE]]`，**默认英文（English）**。
- **路径 A（默认，推荐）**：正向提示词写明 `English text only, no other language`，并把标题分行、标签的英文原文直接嵌入引号中。本风格标题即核心设计元素，参考图均为图上直接渲染的双色大标题。
- **路径 B**：长文案、参数表或需逐字准确时，底图写 `No text, no letters, no words anywhere`，英文文字全部后期叠加。
- 负面提示词**不得**包含 `English text` 或 `Latin letters`，否则会抑制目标文字。仅在切换非英文市场时加入对应限制。

## 2. 版式变体骨架（替换 `[[LAYOUT MODULE]]`）

- **单品特写**：`product centered as the only hero, generous clean space above for the headline...`
- **双列参数表（Product Details）**：`a large white rounded-corner information card in the upper area containing a two-column spec table separated by a thin light-gray vertical line, each row with a light-blue circular icon, a small gray label and a bold black value, entries such as "Model / Capacity / Battery / Rated Power / Charging / Detection Range / Materials / Size / Weight / Suitable For / Use Environment", a tiny gray disclaimer line at the bottom...`
- **刻度对比图（Whisper-Quiet）**：`a horizontal noise-scale infographic card, dashed line with node icons labeled 0 dB Silent Night, 30 dB Our Fountain, 50 dB Quiet Library, 70 dB Normal Conversation, the 30 dB node highlighted in royal blue with a small blue droplet icon...`
- **材质分解图（4-Stage Filtration）**：`an exploded cross-section on the right showing stacked filter material layers, blue porous foam, yellow ion-exchange resin beads, black activated carbon beads, white non-woven fabric, water flowing through them, four white rounded label cards connected by thin royal-blue curved leader lines ending in small dots, each card with a royal-blue title and gray description...`
- **双信息卡（Safer Daily）**：`two white rounded information cards stacked on the right, each with a royal-blue pill-shaped title, a short gray description and a small close-up inset of the corresponding product part, thin royal-blue leader lines pointing from cards to product parts...`
- **胶囊图标条（Cordless）**：`a horizontal row of three light-blue circular icons with royal-blue line art and short dark-gray phrases separated by thin vertical lines, reading exactly "3L Capacity / 4000mAh Battery / Smart Sensor", placed above a bold subtitle...`
- **人物/宠物使用场景**：`a blonde woman in a cream ribbed knit sweater and a cat interacting naturally with the product—pouring water, drinking, or reaching toward it—realistic hands and fur, natural anatomy...`
- **多图标环绕**：`several light-blue circular line icons with short phrases arranged around the central product, consistent icon style...`

## 3. 中文整合描述骨架

```
竖版4:5电商海报，[[产品外观与主体]]置于[[明亮暖白家居场景]]之上，浅色地毯与木地板上有自然阳光光斑、背景虚化；上部为炭黑+宝蓝双色超大无衬线标题（无描边），下接[[副标题/胶囊图标条/白色参数卡]]（浅蓝圆图标+宝蓝线性符号+深灰文字，数值黑色粗体）；高调明亮暖白配色+宝蓝强调，柔和窗光光斑、水面与金属真实反光；文字英文，短标题直接渲染、参数卡可后期叠加。
```

## 4. 通用负面提示词（全系列共用）

```
extra limbs, malformed hands or fingers, distorted or deformed product, inconsistent product shape/color/details across panels, gibberish text, unreadable text, wrong language, random letters, watermark, logo, brand name, dark or muddy background, dim lighting, harsh shadows, overexposed product, oversaturation, brown or amber accents, plastic-looking texture, cluttered background, low resolution, blurry product, duplicated parts, warped perspective, unnatural reflections, cold color cast
```
> 语言类负面词：默认英文场景**不含** `English text, Latin letters`，以免抑制目标文字。仅在切换非英文市场时按需加入。

## 5. 填空示例（宠物饮水机 · 参数表版）

- **产品**：`a cordless cream-white pet water fountain with a square rounded body, stainless-steel drinking bowl, black circular touch panel, blue dolphin decal and a small waterfall spout`
- **场景**：`a bright living room with a cream chunky-knit rug, light oak floor, beige boucle sofa and green plants, warm dappled sunlight patches on the floor`
- **版式**：双列参数表骨架
- **标题**：`Cordless Cat` / `Water Fountain`（第一行炭黑，第二行宝蓝）
- **标签**：`3L Capacity / 4000mAh Battery / Smart Sensor`
- **文字**：英文，按原文写入提示词引号中（短标题直接渲染；参数卡走路径 B 后期叠加）

> 使用要点：不同产品只改 `[[PRODUCT]]`、`[[SCENE]]`、版式与标签文案；双色标题配色、光线、图标系统、画幅全部保持固定，以确保跨图一致性。

---

## 6. 元提示词（全品类一键生成）

当用户只给出产品名、希望自动产出标准提示词时，使用此段。替换末行产品即可。

```
你是一名电商视觉提示词专家。我将告诉你一个产品名称或品类。请严格按照「明亮蓝调居家电商海报」风格，输出一段可直接复制的英文生图提示词，并附画面文字清单。

【风格标准——必须逐条满足，不得省略】
1. 画幅与调性：Vertical 4:5, photorealistic bright blue-and-white home e-commerce product poster
2. 主体：产品是唯一 hero，清晰锐利，居中或中下部，占据视觉焦点
3. 背景：明亮暖白家居场景（奶油白/暖米白、粗针织地毯、浅木地板、布艺沙发、绿植），浅景深虚化，且有自然阳光光斑洒在地毯/地板上
4. 光线：明亮自然窗光，形成可见阳光光斑，主体不过曝，水面/金属有真实反光，柔和阴影
5. 色彩：高调暖白打底 + 宝蓝强调色；避免暖棕/琥珀金、荧光与高饱和撞色
6. 材质：真实材质纹理与反光，避免塑料感
7. 造型：圆润无锐角，大圆角卡片
8. 排版：画面上部为超大双色无衬线标题（第一行炭黑 near-black，第二行宝蓝 royal blue，无描边，1-3 行分行），其下为副标题 + 浅蓝圆形图标（宝蓝线性）+ 深灰短句胶囊条，或白色圆角参数卡（双列、细灰分隔线、黑色粗体值、宝蓝引线）
9. 文案语言（关键）：画面内所有文字必须是**英文**，明确写 "English text only, no other language"，并把标题分行与标签的英文原文直接嵌入提示词引号中。
10. 负面提示词（关键）：包含 gibberish text, unreadable text, wrong language, random letters, dark or muddy background, brown or amber accents；不得包含 English text 或 Latin letters。
11. 结尾固定参数：--ar 4:5 --style raw --v 6.1 --q 2

【输出结构】
A. 英文生图提示词：一段、自包含、整段可复制，已内置上述全部标准与版式，并直接写入英文原文文字
B. 画面文字清单：双色标题分行、副标题、胶囊标签/参数卡原文的英文，供核对
C. 通用负面提示词

【我的产品】：{填入产品名称 / 品类 / 关键卖点}
```

## 7. 跨品类填空示例

- **宠物饮水机**：`a cordless cream-white pet water fountain with stainless-steel bowl and blue dolphin decal` / 场景 `bright living room with cream chunky-knit rug and sun patches` / 参数表版 / 标题 `Cordless Cat / Water Fountain` + 3 胶囊
- **蓝牙音箱**：`a compact cream fabric-covered portable speaker with royal-blue control dial` / 场景 `light oak sideboard in a sunlit living room` / 单品特写 / 标题 `Big Sound / Small Size` + 3 胶囊
- **婴儿奶瓶**：`a cream silicone baby bottle set with royal-blue accents and rounded parts` / 场景 `warm-white nursery table with soft morning sunlight` / 双信息卡版 / 标题 `Safer Daily / Feeding` + 2 信息卡

> 通用原则：任何品类只替换产品描述、场景、版式与文案；双色标题配色、阳光光斑光线、图标系统、画幅恒定不变。
