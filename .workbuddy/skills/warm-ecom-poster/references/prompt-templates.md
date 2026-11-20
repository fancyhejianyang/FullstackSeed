# 提示词模板库（Warm Ecom Poster）

本文件提供可直接复制填空的提示词骨架。所有模板默认遵循 SKILL.md 的"必须保留特征"，使用时只替换 `[[...]]` 占位项。

---

## 1. 通用英文提示词骨架（单品特写 / 场景图）

**路径 A · 模型直接渲染文字**（适用于文字渲染较强的工具：GPT-4o / Ideogram / FLUX / SD3）：
```
Vertical 4:5, photorealistic warm-toned e-commerce product poster. [[PRODUCT: detailed appearance, material, signature features, color]] as the single sharp hero, placed [[POSITION: center / lower-center]] on [[SCENE: warm home setting, specific furniture and props]], with [[PROP DETAILS: fabrics, plants, tableware]] softly blurred behind. [[LAYOUT MODULE]]. In the upper-left area, a bold rounded dark-brown headline with cream-white outline reading exactly "[[HEADLINE: exact target-language text]]", a smaller subtitle "[[SUBTITLE]]", and 2-4 cream pill labels with amber-gold circular line icons reading exactly [[LABELS: exact target-language text]]. All text in [[LANGUAGE]] script only, no other language, correct spelling and legible letterforms. Soft natural window light, gentle shadows, shallow depth of field, no overexposure, realistic material texture and soft specular highlights. High resolution, sharp product, warm low-saturation cream/beige/caramel palette, cozy homely trustworthy mood. --ar 4:5 --style raw --v 6.1 --q 2
```

**路径 B · 底图无文字，后期叠加**（适用于 Midjourney 等文字渲染弱的工具，最可靠）：
```
Vertical 4:5, photorealistic warm-toned e-commerce product poster. [[PRODUCT]] as the single sharp hero, placed [[POSITION]] on [[SCENE]], with [[PROPS]] softly blurred behind. [[LAYOUT MODULE]]. Leave the upper-left area completely clean and empty of any text or letters, reserved for a headline and label badges to be added later. No text, no letters, no words anywhere in the image. Soft natural window light, gentle shadows, shallow depth of field, no overexposure, realistic material texture and soft specular highlights. High resolution, sharp product, warm low-saturation cream/beige/caramel palette, cozy homely trustworthy mood. --ar 4:5 --style raw --v 6.1 --q 2
```

### 语言约束规则（关键）
- 画面文案语言是独立参数 `[[LANGUAGE]]`，**默认英文（English）**。
- **路径 A（默认，推荐）**：正向提示词写明 `English text only, no other language`，并把标题/标签的英文原文直接嵌入引号中。多数模型对英文渲染能力最强，短文案（2–4 词）更稳。
- **路径 B**：长文案或需逐字准确时，底图写 `No text, no letters, no words anywhere`，英文文字全部后期叠加。
- 负面提示词**不得**包含 `English text` 或 `Latin letters`，否则会抑制目标文字。仅在切换非英文市场时加入对应限制。

## 2. 版式变体骨架（替换首句构图部分）

- **上下分屏**：`split into two stacked panels separated by a clean diagonal/straight white divider, each panel showing the same product in a different use state...`
- **2×2 宫格**：`2x2 grid of rounded-corner cards with thin white gutters, each card showing the same product performing a different function, consistent product and lighting across all four panels...`
- **尺寸标注图**：`product centered with clean dimension lines, dashed extension guides and small end dots crossing the product, reserved space at top for headline and pill labels...`
- **套装分解图**：`multiple components of one product set arranged diagonally / separated neatly on the table, hero pieces sharp, transparent lid or accessories placed in front...`
- **手持/人物场景**：`a hand or person in a cream knit sweater holding / using the product, natural hands and realistic skin, warm kitchen/dining background...`
- **多图标环绕**：`four amber-gold circular line icons with cream pill labels arranged around the central product, mountain / grid / rolled-rug / wood-plank style line art...`

## 3. 中文整合描述骨架

```
竖版4:5电商海报，[[产品外观与主体]]置于[[场景与道具]]之上，产品清晰锐利、背景虚化；[[位置]]为深棕粗圆体标题（奶油白描边）及[[数量]]条图标胶囊标签（琥珀金圆形线性图标+米白胶囊+深棕文字）；暖色低饱和配色，柔和窗光与浅景深，材质质感真实；文字与标注后期叠加。
```

## 4. 通用负面提示词（全系列共用）

```
extra limbs, malformed hands or fingers, distorted or deformed product, inconsistent product shape/color/details across panels, gibberish text, unreadable text, wrong language, random letters, watermark, logo, brand name, harsh shadows, overexposure, oversaturation, plastic-looking texture, cluttered background, low resolution, blurry product, duplicated parts, warped perspective, unnatural reflections, cold color cast
```
> 语言类负面词：默认英文场景**不含** `English text, Latin letters`，以免抑制目标文字。仅在切换非英文市场时按需加入。

## 5. 填空示例（扫地机器人 · 尺寸图标版）

- **产品**：`a matte dark-charcoal round robot vacuum with champagne-gold trim, laser turret and thin side brush`
- **场景**：`a warm wooden kitchen table, checkered linen cloth and greenery softly blurred behind`
- **版式**：尺寸标注图骨架
- **标签**：`12-Hour Battery / IPX7 Waterproof / Deep Bass` 类英文短标签，虚线标注 `20 cm / 15 cm / 8 cm`
- **文字**：英文，按原文写入提示词引号中（短文案直接渲染；长文案走路径 B 后期叠加）

> 使用要点：不同产品只改 `[[PRODUCT]]`、`[[SCENE]]`、版式与标签文案；配色、光线、字体、图标系统、画幅全部保持固定，以确保跨图一致性。

---

## 6. 元提示词（全品类一键生成）

当用户只给出产品名、希望自动产出标准提示词时，使用此段。替换末行产品即可。

```
你是一名电商视觉提示词专家。我将告诉你一个产品名称或品类。请严格按照「暖调居家电商海报」风格，输出一段可直接复制的英文生图提示词，并附后期文字叠加清单。

【风格标准——必须逐条满足，不得省略】
1. 画幅与调性：Vertical 4:5, photorealistic warm-toned cozy e-commerce product poster
2. 主体：产品是唯一 hero，清晰锐利，居中或中下部，占据视觉焦点
3. 背景：暖色家居场景，浅景深虚化，只服务主体
4. 光线：柔和自然窗光（左上或右后），柔和阴影，不过曝、无硬高光
5. 色彩：暖色低饱和——奶油白/米色/驼色打底，香槟金/琥珀金点缀
6. 材质：真实材质纹理与柔和反光，避免塑料感
7. 造型：圆润无锐角
8. 排版：左上为 bold rounded dark-brown headline with cream-white outline，以及 2-4 个 cream pill labels with amber-gold circular line icons
9. 文案语言（关键）：画面内所有文字必须是**英文**，明确写 "English text only, no other language"，并把标题与标签的英文原文直接嵌入提示词引号中。
10. 负面提示词（关键）：包含 gibberish text, unreadable text, wrong language, random letters；不得包含 English text 或 Latin letters。
11. 结尾固定参数：--ar 4:5 --style raw --v 6.1 --q 2

【输出结构】
A. 英文生图提示词：一段、自包含、整段可复制，已内置上述全部标准与版式，并直接写入英文原文文字
B. 画面文字清单：标题、副标题、胶囊标签的英文原文，供核对
C. 通用负面提示词

【我的产品】：{填入产品名称 / 品类 / 关键卖点}
```

## 7. 跨品类填空示例

- **蓝牙音箱**：`a compact cream fabric-covered portable speaker with champagne-gold control dial` / 场景 `light oak sideboard` / 单品特写 / 3 标签（续航/防水/音质）
- **瑜伽垫**：`a rolled soft sage-green TPE yoga mat with cream carrying strap` / 场景 `warm wooden floor in sunlit living room` / 尺寸标注版 / 3 标签（尺寸/厚度/防滑）
- **婴儿奶瓶**：`a cream silicone baby bottle set with amber nipple and rounded parts` / 场景 `warm wooden nursery table` / 套装分解版 / 3 标签（材质安全/防胀气/易清洗）

> 通用原则：任何品类只替换产品描述、场景、版式与标签文案；配色、光线、字体、图标系统、画幅恒定不变。

