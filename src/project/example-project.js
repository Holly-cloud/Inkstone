export const seed = {
  projectId: 'fog',
  chapterId: 'arrive',
  projects: [{
    id: 'fog', title: '雾港来信', genre: '悬疑 / 都市奇幻',
    intro: '连续十年，雾港每逢大雾就会少一条街。制图师林岚收到一封来自失踪多年的父亲的信，回到故乡，发现自己画过的每一张地图都漏掉了同一个地方。',
    guide: '第三人称限知，跟随林岚。悬念来自细节，不急于解释雾。',
    chapters: [
      { id: 'arrive', title: '雾抵达之前', state: '写作中', goal: 2500,
        beat: '林岚重返雾港，发现地图上不存在的三号栈桥，在那里收到落款为父亲的信。',
        referenceIds: ['lin', 'zhou', 'harbor'], version: 0, history: [],
        body: '雾是从海上来的，但最先消失的是街灯。\n\n林岚站在轮渡的甲板上，看着岸边那排昏黄的光一盏一盏退进灰白里，像是有什么东西在沿着海岸，一口一口吞掉这座城。汽笛响了两声，第二声比第一声短得多。她想起父亲说过，在雾港，听见第二声汽笛，就不要回头。\n\n她还是回了头。\n\n身后只有一个穿深蓝雨衣的船员，正把绳索盘成一个整齐的圆。他没看她，只问：“第一次来？”\n\n“不是。”林岚把口袋里的旧船票往里按了按，“我在这里长大。”\n\n船员的手停了一下。过了好一会儿，他才把剩下的绳子绕完，指了指正在靠近的石阶。\n\n“三号栈桥到了。”他说，“下船后，别沿着有路灯的一边走。”\n\n林岚低头看了一眼自己画的地图。那里一共有两座栈桥。',
      },
      { id: 'deadletter', title: '无人认领的信', state: '已规划', goal: 2400, beat: '林岚查找寄信地址，在旧邮局遇见拒绝认领登记簿的值班人。', referenceIds: ['lin', 'post'], version: 0, history: [], body: '' },
      { id: 'map', title: '地图上的空白', state: '已规划', goal: 2600, beat: '林岚叠比旧地图，并查出三号栈桥与旧邮局的关系。', referenceIds: ['lin', 'harbor', 'post'], version: 0, history: [], body: '' },
      { id: 'tide', title: '潮汐表之外', state: '已规划', goal: 2300, beat: '林岚赶在下一次退潮前找到被抹去的栈桥登记，并核实信的来处。', referenceIds: ['lin', 'zhou', 'harbor'], version: 0, history: [], body: '' },
    ],
    entries: [
      { id: 'lin', group: '人物', name: '林岚', label: '主角 · 制图师', description: '离乡多年的制图师。习惯用数量、距离和方位安放不安。父亲失踪以后，她从未画过一张完整的雾港地图。' },
      { id: 'zhou', group: '人物', name: '周渡', label: '船员 · 引路人', description: '三号栈桥的船员，认得归来的林岚，但暂时不准备说明原因。' },
      { id: 'harbor', group: '世界观', name: '雾港', label: '地点 · 世界观总览', description: '入雾后，街道与地图并不总能一一对应。外乡人往往以为这是坐标错误，而本地人从不在雾里争论路名。' },
      { id: 'post', group: '组织', name: '旧邮局', label: '机构 · 雾港', description: '负责保管无人认领的本地信件。门外没有邮箱，但每天清晨都会有人把退信送来。' },
    ],
    relations: [
      { id: 'guide', from: 'zhou', to: 'lin', label: '暗中引路', description: '周渡在第一章给林岚留下警告，却没有说明自己认识她。' },
      { id: 'mail', from: 'zhou', to: 'post', label: '递送退信', description: '周渡曾替旧邮局搬运过无人认领的信。' },
    ],
    threads: [
      { id: 'bridge', title: '不存在的三号栈桥', status: '待埋设', setupId: 'arrive', payoffId: 'map', actualId: '', clue: '林岚的地图只有两座栈桥，船员却报出了第三座。', secret: '三号栈桥并非地图漏画，它的编号被旧邮局从公开地图中抹去了。' },
      { id: 'letter', title: '迟到十年的信', status: '待埋设', setupId: 'arrive', payoffId: 'tide', actualId: '', clue: '信封上的邮戳仍是湿的，落款却是十年前失踪的父亲。', secret: '这封信一直被压在旧邮局的退信登记簿下。' },
    ],
  }],
};
