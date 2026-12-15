// 正文写法约束：改写自 novel-humanizer-zh（https://github.com/chy90607002-byte/novel-humanizer-zh）的五律，
// 已针对 Inkstone 长篇中文小说正文改写并补充优先级与例外。
// 原项目 MIT License，Copyright (c) 2026 Eleven0609；完整许可声明见本文件尾部注释。
export const PROSE_STYLE_GUIDE_VERSION = 1;

export const proseStyleGuide = `以下写法约束只作用于正文表达，不改变剧情、人物、设定、事实与知情范围，不得据此新增事件、人物、数据或解释。与章纲、必须交付、暂不揭示、伏笔遮蔽、场景简报或作者写作规则冲突时，以这些输入为准；作者写作规则优先于本组默认写法。仍按任务要求输出；续写时接着输入里的已写结尾继续，不复述已写内容。

一、破折号要克制：默认不用破折号作解释、补充或剧透式收束，优先改用句号、逗号、动作或另起一句；只在真正需要停顿、打断或语意转折时保留。
二、心理要落成具体动作与物件：不堆叠抽象情绪和分析，改写成一个具体动作加一个具体物件，让读者自己看出情绪；不直接替人物报出「她很伤心」「他无比愤怒」这类结论。
三、叙述者不越出视角：不写「而他不知道的是」「没有人知道，这将改变一切」「多年以后」这类跳出来预告后事的句子，只写视角人物当下能看见、听见、想到的内容；需要让读者知道的信息，放在场景里的人物、动作或物件上。作者写作规则明确采用全知叙述或说书腔时，从其规则。
四、比喻要么有画面，要么删：删掉替读者解释或下判断的比喻（如「那眼神像在责怪他」），只保留能让眼睛看见具体质感的比喻（如「门缝里的光细得像根线」）；少而准，不连续堆叠多个比喻。
五、近距离重复要换质感，不换同义词：同一感官通道、同一类意象或同一句式（尤其三连排比）在相邻段落反复出现时，换成另一种完全不同质感的动作或意象，每处只留最强的一处；少用「缓缓」「微微」「淡淡」「轻轻」等叠词套话。

例外：短促、有画面感的有力短句可以保留，不为了「像人」或迎合检测器牺牲作者风格与节奏。下面的例句只示范句式，不得照抄其中的人名、物件或情节：
- 「她心里很乱。」→「她把叠好的衣服又摊开，重新叠了一遍。」
- 「他点点头，仿佛在说这没什么。」→「他点点头，把杯子往桌里推了推。」
- 「而此时的他还不知道，这封信会改变一切。」→「他把信折回原样，塞进抽屉最底层。」`;

/*
MIT License

Copyright (c) 2026 Eleven0609

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
