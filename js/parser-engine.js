// 全格式文档解析（PDF / Excel / Word / TXT）与离线+AI双核趣味出题引擎
window.NutritionParserEngine = (function () {
  // 营养学常见核心实体词库（用于从纯文字 PDF 教材中智能定位高价值考点并构造同维度干扰项）
  const NUTRIENT_GROUPS = {
    vitamins: ["维生素A", "维生素B1", "维生素B2", "维生素B6", "维生素B12", "维生素C", "维生素D", "维生素E", "维生素K", "叶酸", "烟酸", "泛酸", "生物素"],
    minerals: ["钙", "铁", "锌", "碘", "硒", "镁", "钾", "钠", "磷", "铜", "铬", "氟"],
    macros: ["优质蛋白质", "必需氨基酸", "必需脂肪酸", "膳食纤维", "碳水化合物", "不饱和脂肪酸", "亚油酸", "α-亚麻酸", "DHA", "卵磷脂"],
    foods: ["动物肝脏与瘦红肉", "深海鱼类与蛋黄", "牛奶及大豆制品", "新鲜深色蔬菜与水果", "全谷物与杂豆类", "精制白米白面", "高糖碳酸饮料", "腌制熏烤食品"],
    diseases: ["夜盲症与干眼症", "缺铁性贫血", "佝偻病与骨质疏松", "脚气病（周围神经炎）", "口角炎与舌炎", "坏血病（牙龈出血）", "胎儿神经管畸形", "克山病（心肌病变）", "地方性克汀病（呆小症）", "味觉减退与异食癖"]
  };

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  // 根据题干与答案匹配营养学专属速记口诀
  function matchMnemonic(text, fallbackExplanation) {
    const dict = (window.NUTRITION_SEED_DATA && window.NUTRITION_SEED_DATA.keywordMnemonics) || [];
    for (const entry of dict) {
      if (entry.keys.some(k => text.includes(k))) {
        return entry.tip;
      }
    }
    if (fallbackExplanation && fallbackExplanation.length > 6) {
      const firstSentence = fallbackExplanation.split(/[。！？；\n]/)[0].trim();
      if (firstSentence.length >= 6 && firstSentence.length <= 55) {
        return "核心要点：" + firstSentence + "。";
      }
    }
    return "抓准营养素生理功能、缺乏体征与代表性食物来源三大锚点。";
  }

  function randomPraise() {
    const pool = (window.NUTRITION_SEED_DATA && window.NUTRITION_SEED_DATA.praisePool) || ["判断精准，营养师功力大增！"];
    return pool[Math.floor(Math.random() * pool.length)];
  }

  // 将传统枯燥题目包装为趣味游戏情景题
  function gamifyStem(rawStem, enableStoryWrap, indexSeed) {
    const clean = String(rawStem || "").replace(/^\s*[\d一二三四五六七八九十]+[\.、\)\）]\s*/, "").trim();
    if (!enableStoryWrap) return { stem: clean, scenarioTag: "考点实战" };
    // 如果本身已经很有情景感（超过48字或已包含情景括号），不再重复套壳
    if (clean.length > 56 || /^【.+】/.test(clean)) {
      return { stem: clean, scenarioTag: "情景闯关" };
    }
    const frames = window.NUTRITION_SEED_DATA.storyFrames;
    const frame = frames[indexSeed % frames.length];
    const hasQuestionMark = /[？\?]$/.test(clean);
    const wrapped = frame.suffix && !hasQuestionMark
      ? `${frame.prefix}「${clean}」${frame.suffix}`
      : `${frame.prefix}${clean}`;
    return { stem: wrapped, scenarioTag: frame.tag };
  }

  // ================= 1. 文件底层文本/表格提取 =================
  async function extractFromPDF(file, onProgress) {
    if (!window.pdfjsLib) throw new Error("PDF 解析组件未就绪，请刷新页面重试");
    if (!window.pdfjsWorker && window.pdfjsLib.GlobalWorkerOptions) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.js";
    }
    const buffer = await file.arrayBuffer();
    const pdf = await window.pdfjsLib.getDocument({ data: buffer }).promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      if (onProgress) onProgress(`正在读取 PDF 第 ${i} / ${pdf.numPages} 页...`, Math.round((i / pdf.numPages) * 50));
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      let lastY = null;
      let lines = [];
      let currentLine = "";
      for (const item of content.items) {
        const y = item.transform ? Math.round(item.transform[5]) : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 6) {
          lines.push(currentLine.trim());
          currentLine = item.str;
        } else {
          currentLine += item.str;
        }
        lastY = y;
      }
      if (currentLine.trim()) lines.push(currentLine.trim());
      const pageText = lines.filter(Boolean).join("\n");
      if (pageText.length > 15) {
        pages.push({ page: i, text: pageText });
      }
    }
    return pages;
  }

  async function extractFromWord(file) {
    if (!window.mammoth) throw new Error("Word 解析组件未就绪");
    const buffer = await file.arrayBuffer();
    const result = await window.mammoth.extractRawText({ arrayBuffer: buffer });
    return result.value || "";
  }

  async function parseExcelToQuestions(file, defaultCategory, enableStoryWrap) {
    if (!window.XLSX) throw new Error("Excel 解析组件未就绪");
    const buffer = await file.arrayBuffer();
    const wb = window.XLSX.read(buffer, { type: "array" });
    const results = [];

    wb.SheetNames.forEach(sheetName => {
      const sheet = wb.Sheets[sheetName];
      const rows = window.XLSX.utils.sheet_to_json(sheet, { defval: "" });
      rows.forEach((row, idx) => {
        const keys = Object.keys(row);
        const findCol = (patterns) => {
          const k = keys.find(col => patterns.some(p => col.toLowerCase().replace(/\s/g, "").includes(p)));
          return k ? String(row[k]).trim() : "";
        };

        const rawStem = findCol(["题干", "题目", "问题", "试题", "内容", "stem", "question"]);
        if (!rawStem || rawStem.length < 3) return;

        const cat = findCol(["章节", "分类", "模块", "关卡", "科目", "category"]) || (wb.SheetNames.length > 1 ? sheetName : defaultCategory);
        const point = findCol(["考点", "知识点", "标签", "point"]) || extractPointTitle(rawStem);
        const ansRaw = findCol(["答案", "正确答案", "参考答案", "answer"]).toUpperCase();
        const expRaw = findCol(["解析", "详解", "说明", "分析", "explanation"]);
        const mnemonicRaw = findCol(["口诀", "速记", "提示", "mnemonic"]);

        const optA = findCol(["选项a", "a选项"]) || (row["A"] !== undefined ? String(row["A"]).trim() : (row["a"] !== undefined ? String(row["a"]).trim() : ""));
        const optB = findCol(["选项b", "b选项"]) || (row["B"] !== undefined ? String(row["B"]).trim() : (row["b"] !== undefined ? String(row["b"]).trim() : ""));
        const optC = findCol(["选项c", "c选项"]) || (row["C"] !== undefined ? String(row["C"]).trim() : (row["c"] !== undefined ? String(row["c"]).trim() : ""));
        const optD = findCol(["选项d", "d选项"]) || (row["D"] !== undefined ? String(row["D"]).trim() : (row["d"] !== undefined ? String(row["d"]).trim() : ""));
        const optE = findCol(["选项e", "e选项"]) || (row["E"] !== undefined ? String(row["E"]).trim() : "");

        let options = [];
        const rawOpts = [
          { letter: "A", text: optA },
          { letter: "B", text: optB },
          { letter: "C", text: optC },
          { letter: "D", text: optD },
          { letter: "E", text: optE }
        ].filter(o => o.text !== "");

        if (rawOpts.length >= 2) {
          options = rawOpts.map(o => ({
            id: o.letter.toLowerCase(),
            text: o.text.replace(/^[A-E][\.\、\)\）]\s*/i, ""),
            correct: ansRaw.includes(o.letter) || (ansRaw === o.text)
          }));
        } else if (["对", "错", "正确", "错误", "√", "×", "TRUE", "FALSE", "T", "F", "是", "否"].includes(ansRaw)) {
          const isTrue = ["对", "正确", "√", "TRUE", "T", "是"].includes(ansRaw);
          options = [
            { id: "a", text: "说法科学正确", correct: isTrue },
            { id: "b", text: "说法存在误区（错误）", correct: !isTrue }
          ];
        }

        if (options.length < 2) return;
        if (!options.some(o => o.correct)) options[0].correct = true;

        const { stem, scenarioTag } = gamifyStem(rawStem, enableStoryWrap, results.length + idx);
        const correctTexts = options.filter(o => o.correct).map(o => o.text).join("、");
        const explanation = expRaw || `本题考查【${point}】，标准正确结论为：${correctTexts}。`;
        const mnemonic = mnemonicRaw || matchMnemonic(rawStem + correctTexts + explanation, explanation);

        results.push({
          id: uid("xlsx"),
          category: cat || defaultCategory,
          point,
          scenarioTag,
          stem,
          options,
          praise: randomPraise(),
          mnemonic,
          explanation
        });
      });
    });
    return results;
  }

  // ================= 2. 传统试卷文本智能拆题（支持 Word / PDF试卷 / TXT） =================
  function parseStructuredExamText(fullText, defaultCategory, enableStoryWrap) {
    const normalized = fullText.replace(/\r\n/g, "\n").replace(/\u3000/g, " ");
    // 按题号切块：支持 "1." "1、" "1）" "(1)" "第1题"
    const blocks = normalized.split(/\n(?=\s*(?:第\s*\d+\s*题|\(\d+\)|（\d+）|\d+[\.\、\)\）])\s*\S)/g);
    const parsedQuestions = [];

    blocks.forEach((block, idx) => {
      const hasOptions = /(?:^|\s)[AＡ][\.\、\)\）\s]\s*\S/.test(block) && /(?:^|\s)[BＢ][\.\、\)\）\s]\s*\S/.test(block);
      if (!hasOptions) return;

      let answerLetter = "";
      // 提取“答案：A”或括号内“（ A ）”
      const ansLineMatch = block.match(/(?:【?(?:正确|参考)?答案】?\s*[:：]?\s*)([A-E对错√×]+)/i);
      if (ansLineMatch) {
        answerLetter = ansLineMatch[1].toUpperCase();
      } else {
        const bracketMatch = block.match(/[（\(]\s*([A-E])\s*[）\)]/);
        if (bracketMatch) answerLetter = bracketMatch[1].toUpperCase();
      }

      let explanation = "";
      const expMatch = block.match(/(?:【?(?:答案)?解析】?|【?详解】?)\s*[:：]?\s*([\s\S]+?)$/);
      if (expMatch) {
        explanation = expMatch[1].trim();
      }

      // 去掉尾部答案和解析部分再拆题干与选项
      let bodyPart = block
        .replace(/(?:【?(?:答案)?解析】?|【?详解】?)\s*[:：]?[\s\S]+$/, "")
        .replace(/(?:【?(?:正确|参考)?答案】?\s*[:：]?\s*)[A-E对错√×]+\s*$/im, "")
        .trim();

      // 把同行排列的 A. xxx B. xxx 统一换行方便提取
      bodyPart = bodyPart.replace(/\s+([A-EＡ-Ｅ])[\.\、\)\）]\s*/g, "\n$1. ");
      const lines = bodyPart.split("\n").map(l => l.trim()).filter(Boolean);

      let stemLines = [];
      let optMap = [];
      let currentOpt = null;

      lines.forEach(line => {
        const optMatch = line.match(/^([A-EＡ-Ｅ])[\.\、\)\）\s]\s*(.+)$/);
        if (optMatch) {
          const code = String.fromCharCode(optMatch[1].charCodeAt(0) > 255 ? optMatch[1].charCodeAt(0) - 65248 : optMatch[1].charCodeAt(0)).toUpperCase();
          currentOpt = { letter: code, text: optMatch[2].trim() };
          optMap.push(currentOpt);
        } else if (currentOpt) {
          currentOpt.text += " " + line;
        } else {
          stemLines.push(line);
        }
      });

      if (optMap.length < 2 || stemLines.length === 0) return;

      let cleanStem = stemLines.join(" ")
        .replace(/^\s*(?:第\s*\d+\s*题|\(\d+\)|（\d+）|\d+[\.\、\)\）])\s*/, "")
        .replace(/[（\(]\s*[A-E]\s*[）\)]/g, "（  ）")
        .trim();

      const options = optMap.map(o => ({
        id: o.letter.toLowerCase(),
        text: o.text,
        correct: answerLetter ? answerLetter.includes(o.letter) : false
      }));
      if (!options.some(o => o.correct)) options[0].correct = true;

      const point = extractPointTitle(cleanStem);
      const { stem, scenarioTag } = gamifyStem(cleanStem, enableStoryWrap, idx);
      const correctText = options.filter(o => o.correct).map(o => o.text).join("、");
      const finalExp = explanation || `本题核心考点为【${point}】，正确选项：${correctText}。`;

      parsedQuestions.push({
        id: uid("exam"),
        category: defaultCategory,
        point,
        scenarioTag,
        stem,
        options,
        praise: randomPraise(),
        mnemonic: matchMnemonic(cleanStem + correctText + finalExp, finalExp),
        explanation: finalExp
      });
    });

    return parsedQuestions;
  }

  // ================= 3. 纯营养学教材/讲义 PDF 离线智能挖掘考点出题引擎 =================
  function extractPointTitle(text) {
    const allTerms = [
      ...NUTRIENT_GROUPS.vitamins,
      ...NUTRIENT_GROUPS.minerals,
      ...NUTRIENT_GROUPS.macros,
      "能量代谢", "血糖生成指数", "孕期营养", "婴幼儿辅食", "痛风饮食", "糖尿病配餐", "高血压限盐", "骨质疏松", "食品安全"
    ];
    const hit = allTerms.find(t => text.includes(t));
    if (hit) return hit + "核心机制";
    const short = text.replace(/[【】「」（）\(\)？\?，。：:]/g, "").trim().slice(0, 12);
    return short || "营养学核心考点";
  }

  function pickDistractors(correctVal, groupPool, fallbackPool) {
    const pool = groupPool.filter(item => item !== correctVal && !correctVal.includes(item) && !item.includes(correctVal));
    const source = pool.length >= 3 ? pool : [...pool, ...fallbackPool.filter(x => x !== correctVal)];
    const shuffled = [...source].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, 3);
  }

  function generateQuestionsFromTextbookPages(pages, defaultCategory) {
    const generated = [];
    const usedSentences = new Set();

    // 合并所有句子并保留页码溯源
    const sentenceRecords = [];
    pages.forEach(p => {
      const cleanPage = p.text.replace(/\s+/g, " ");
      const sents = cleanPage.split(/[。！？；\n]/).map(s => s.trim()).filter(s => s.length >= 16 && s.length <= 135);
      sents.forEach(s => sentenceRecords.push({ page: p.page, sentence: s }));
    });

    const allKnownNutrients = [...NUTRIENT_GROUPS.vitamins, ...NUTRIENT_GROUPS.minerals, ...NUTRIENT_GROUPS.macros];

    for (const rec of sentenceRecords) {
      if (generated.length >= 120) break; // 单次文档控制在合理上限避免刷屏，可分章导入
      const s = rec.sentence;
      if (usedSentences.has(s)) continue;

      // 规则 1：识别数值标准考点（如：推荐摄入量为xxx克/毫克/微克、不超过xxx克）
      const numMatch = s.match(/(.{4,45}?(?:摄入量|RNI|UL|不超过|每日|每天|占总能量|适宜量).{0,15}?)(\d+(?:\.\d+)?(?:\s*[~～\-－]\s*\d+(?:\.\d+)?)?\s*(?:mg|g|μg|ug|kcal|毫升|ml|克|毫克|微克|千卡|%))/i);
      if (numMatch) {
        const correctNum = numMatch[2].trim();
        const baseVal = parseFloat(correctNum);
        const unitMatch = correctNum.match(/(mg|g|μg|ug|kcal|毫升|ml|克|毫克|微克|千卡|%)/i);
        const unit = unitMatch ? unitMatch[1] : "";
        if (!isNaN(baseVal) && baseVal > 0) {
          usedSentences.add(s);
          const d1 = `${Math.max(1, Math.round(baseVal * 0.25))}${unit}`;
          const d2 = `${Math.round(baseVal * 2.5 + 3)}${unit}`;
          const d3 = `${Math.round(baseVal * 5 + 10)}${unit}`;
          const distractors = [...new Set([d1, d2, d3, `0${unit}`])].filter(x => x !== correctNum).slice(0, 3);
          if (distractors.length === 3) {
            const masked = s.replace(correctNum, "【 ？ 】");
            const point = extractPointTitle(s);
            generated.push({
              id: uid("pdf_num"),
              category: defaultCategory,
              point,
              scenarioTag: "剂量标准闯关",
              stem: `【营养师数据考核 · 源自文档第${rec.page}页】在制定量化膳食方案时，请补全以下关键营养标准：「${masked}」`,
              options: [
                { id: "a", text: correctNum, correct: true },
                { id: "b", text: distractors[0], correct: false },
                { id: "c", text: distractors[1], correct: false },
                { id: "d", text: distractors[2], correct: false }
              ],
              praise: randomPraise(),
              mnemonic: matchMnemonic(s, s),
              explanation: `【文档第 ${rec.page} 页原文印证】${s}。`
            });
            continue;
          }
        }
      }

      // 规则 2：识别营养素主体（缺乏症 / 生理功能 / 食物来源）反推营养素
      const hitNutrient = allKnownNutrients.find(n => s.includes(n));
      const hasHighValueVerb = /(缺乏|不足|富含|主要来源|生理功能|参与|促进|预防|导致|引起|症状|代表食物|首选|核心)/.test(s);
      if (hitNutrient && hasHighValueVerb) {
        usedSentences.add(s);
        let group = NUTRIENT_GROUPS.macros;
        if (NUTRIENT_GROUPS.vitamins.includes(hitNutrient)) group = NUTRIENT_GROUPS.vitamins;
        else if (NUTRIENT_GROUPS.minerals.includes(hitNutrient)) group = NUTRIENT_GROUPS.minerals;

        const distractors = pickDistractors(hitNutrient, group, allKnownNutrients);
        const maskedSentence = s.replaceAll(hitNutrient, "「某核心营养素」");

        generated.push({
          id: uid("pdf_nut"),
          category: defaultCategory,
          point: `${hitNutrient}功能与实务`,
          scenarioTag: "门诊寻因侦探",
          stem: `【营养门诊案例推演 · 源自文档第${rec.page}页】根据临床营养学资料描述：「${maskedSentence}」——请问文中指代的核心营养素是哪一项？`,
          options: [
            { id: "a", text: hitNutrient, correct: true },
            { id: "b", text: distractors[0], correct: false },
            { id: "c", text: distractors[1], correct: false },
            { id: "d", text: distractors[2], correct: false }
          ],
          praise: randomPraise(),
          mnemonic: matchMnemonic(s, s),
          explanation: `【文档第 ${rec.page} 页原文印证】${s}。`
        });
        continue;
      }

      // 规则 3：通用关键因果句（“A是B的主要/核心/首选…” 或 “为了预防A，应当B”）
      const causeMatch = s.match(/^(.{4,24}?)(?:是|属于|被称为|主要表现为|核心原则是)(.{8,60})$/);
      if (causeMatch && generated.length < 60) {
        usedSentences.add(s);
        const subject = causeMatch[1].trim();
        const predicate = causeMatch[2].trim();
        const otherPredicates = sentenceRecords
          .filter(r => r.sentence !== s && r.sentence.length >= 12 && r.sentence.length <= 45)
          .map(r => r.sentence.slice(-18));
        const distractors = pickDistractors(predicate, otherPredicates, NUTRIENT_GROUPS.diseases);
        if (distractors.length === 3) {
          generated.push({
            id: uid("pdf_gen"),
            category: defaultCategory,
            point: extractPointTitle(s),
            scenarioTag: "核心概念闯关",
            stem: `【讲义考点精炼 · 第${rec.page}页】关于「${subject}」的专业营养学表述，下列哪一项与教材原文完全一致？`,
            options: [
              { id: "a", text: predicate, correct: true },
              { id: "b", text: distractors[0], correct: false },
              { id: "c", text: distractors[1], correct: false },
              { id: "d", text: distractors[2], correct: false }
            ],
            praise: randomPraise(),
            mnemonic: matchMnemonic(s, s),
            explanation: `【文档第 ${rec.page} 页原文印证】${s}。`
          });
        }
      }
    }

    return generated;
  }

  // ================= 4. 可选 AI 云端深度改编增强（支持智谱免费 GLM-4-Flash / DeepSeek） =================
  async function enhanceWithFreeAI(pages, category, aiConfig, onProgress) {
    const endpoint = aiConfig.provider === "deepseek"
      ? "https://api.deepseek.com/v1/chat/completions"
      : "https://open.bigmodel.cn/api/paas/v4/chat/completions";
    const model = aiConfig.provider === "deepseek" ? "deepseek-chat" : "glm-4-flash";

    // 将页面合并为每段约 1600 字的知识块
    const chunks = [];
    let buf = "";
    let startPage = 1;
    pages.forEach(p => {
      if (!buf) startPage = p.page;
      if ((buf + "\n" + p.text).length > 1700 && buf.length > 200) {
        chunks.push({ page: startPage, text: buf });
        buf = p.text;
        startPage = p.page;
      } else {
        buf += "\n" + p.text;
      }
    });
    if (buf.trim().length > 80) chunks.push({ page: startPage, text: buf });

    const maxChunks = Math.min(chunks.length, 15);
    const allGenerated = [];

    for (let i = 0; i < maxChunks; i++) {
      if (onProgress) {
        onProgress(`AI 正在深度创编趣味情景题（第 ${i + 1} / ${maxChunks} 批）...`, 50 + Math.round(((i + 1) / maxChunks) * 48));
      }
      const prompt = `你是一位资深注册营养师兼游戏化闯关策划。请根据以下营养学资料（第${chunks[i].page}页附近），生成 3 道生动有趣的『营养门诊情景/配餐挑战』单选题（如果资料本身就是题目，则将其改编为趣味游戏题干，保持科学事实与正确答案绝对不变）。
严格只输出纯 JSON 数组，不要输出任何 markdown 代码块或额外解释，格式如下：
[{"point":"考点名称","scenarioTag":"门诊挑战","stem":"有趣的生活场景题干","options":[{"id":"a","text":"正确选项内容","correct":true},{"id":"b","text":"干扰项1","correct":false},{"id":"c","text":"干扰项2","correct":false},{"id":"d","text":"干扰项3","correct":false}],"praise":"答对时的热血鼓励语(25字内)","mnemonic":"答错时的一句话记忆口诀","explanation":"通俗严谨的解析"}]

资料原文：
${chunks[i].text.slice(0, 1800)}`;

      const resp = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${aiConfig.apiKey.trim()}`
        },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: prompt }],
          temperature: 0.55
        })
      });
      if (!resp.ok) {
        throw new Error(`AI 接口响应异常 (${resp.status})，请检查密钥或关闭 AI 开关使用内置离线出题引擎`);
      }
      const data = await resp.json();
      let content = (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || "[]";
      content = content.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```\s*$/i, "").trim();
      try {
        const arr = JSON.parse(content);
        if (Array.isArray(arr)) {
          arr.forEach(item => {
            if (item.stem && Array.isArray(item.options) && item.options.length >= 2) {
              allGenerated.push({
                id: uid("ai"),
                category,
                point: item.point || "营养学核心考点",
                scenarioTag: item.scenarioTag || "AI情景闯关",
                stem: item.stem,
                options: item.options.map((o, idx) => ({
                  id: o.id || String.fromCharCode(97 + idx),
                  text: String(o.text),
                  correct: Boolean(o.correct)
                })),
                praise: item.praise || randomPraise(),
                mnemonic: item.mnemonic || matchMnemonic(item.stem, item.explanation),
                explanation: item.explanation || ""
              });
            }
          });
        }
      } catch (_) {
        // 单批次容错继续
      }
    }
    return allGenerated;
  }

  // ================= 5. 统一对外入口：上传任意文件 -> 输出趣味游戏题数组 =================
  async function processUploadedFile(file, options = {}) {
    const ext = file.name.split(".").pop().toLowerCase();
    const cleanFileName = file.name.replace(/\.[^.]+$/, "").slice(0, 18);
    const category = (options.category && options.category.trim()) || cleanFileName || "导入新章节";
    const enableStoryWrap = options.enableStoryWrap !== false;
    const onProgress = options.onProgress || (() => {});

    onProgress(`正在读取文件：${file.name}...`, 15);

    // 1. JSON 题库包
    if (ext === "json") {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const arr = Array.isArray(parsed) ? parsed : (parsed.bank || parsed.questions || []);
      return arr;
    }

    // 2. Excel / CSV 题库表格
    if (["xlsx", "xls", "csv"].includes(ext)) {
      onProgress("正在智能识别表格题目与答案列...", 55);
      const qs = await parseExcelToQuestions(file, category, enableStoryWrap);
      onProgress("表格转换完成！", 100);
      return qs;
    }

    // 3. PDF / Word / TXT 文档（先测是否为现成试卷，若为纯教材讲义则自动挖掘考点出题）
    let pages = [];
    if (ext === "pdf") {
      pages = await extractFromPDF(file, onProgress);
    } else if (ext === "docx") {
      onProgress("正在提取 Word 文档内容...", 40);
      const text = await extractFromWord(file);
      pages = [{ page: 1, text }];
    } else {
      const text = await file.text();
      pages = [{ page: 1, text }];
    }

    const combinedText = pages.map(p => p.text).join("\n");
    if (combinedText.trim().length < 20) {
      throw new Error("该文档未能提取到有效文字（可能是纯图片扫描件），请优先上传文字版 PDF、Word 或 Excel 表格。");
    }

    // 如果开启了免费 AI 密钥增强，优先走 AI 深度生成
    if (options.aiConfig && options.aiConfig.enabled && options.aiConfig.apiKey) {
      const aiQs = await enhanceWithFreeAI(pages, category, options.aiConfig, onProgress);
      if (aiQs.length > 0) {
        onProgress("AI 趣味题生成完毕！", 100);
        return aiQs;
      }
    }

    onProgress("正在识别试卷结构与营养学核心考点...", 75);
    // 先尝试按现成选择题试卷拆题
    const examQs = parseStructuredExamText(combinedText, category, enableStoryWrap);
    if (examQs.length >= 2) {
      onProgress(`成功从试卷中提取并趣味化 ${examQs.length} 道题目！`, 100);
      return examQs;
    }

    // 若不是现成试卷（即纯教材讲义 PDF / 笔记），自动启动教材考点智能命题引擎
    onProgress("检测到知识讲义文档，正在自动挖掘考点并生成趣味闯关题...", 88);
    const textbookQs = generateQuestionsFromTextbookPages(pages, category);
    onProgress(`成功从讲义中挖掘生成 ${textbookQs.length} 道闯关题！`, 100);
    return textbookQs;
  }

  // 处理直接粘贴进来的文本（既支持粘贴多道传统题目，也支持粘贴一段营养学笔记）
  function processPastedText(rawText, category = "自定义导入章节", enableStoryWrap = true) {
    const trimmed = rawText.trim();
    if (!trimmed) return [];
    // 若粘贴的是 JSON
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      try {
        const obj = JSON.parse(trimmed);
        return Array.isArray(obj) ? obj : (obj.questions || []);
      } catch (_) {}
    }
    const examQs = parseStructuredExamText(trimmed, category, enableStoryWrap);
    if (examQs.length >= 1) return examQs;
    return generateQuestionsFromTextbookPages([{ page: 1, text: trimmed }], category);
  }

  // 一键下载标准 Excel 导入模板（让客户填题零门槛）
  function downloadExcelTemplate() {
    if (!window.XLSX) return alert("表格组件加载中，请稍候");
    const sampleRows = [
      {
        "章节关卡": "维生素能量矿洞",
        "核心考点": "维生素C缺乏症",
        "题目内容": "长期出海不吃新鲜蔬菜水果的水手出现牙龈肿胀出血、皮下淤点，最可能缺乏哪种营养素？",
        "选项A": "维生素C（抗坏血酸）",
        "选项B": "维生素B12",
        "选项C": "维生素E",
        "选项D": "钙",
        "正确答案": "A",
        "速记口诀": "牙龈出血坏血病，鲜枣猕猴桃补维C。",
        "答案解析": "维生素C参与胶原蛋白合成，严重缺乏会导致毛细血管脆性增加，引发坏血病。"
      },
      {
        "章节关卡": "临床营养与慢病配餐",
        "核心考点": "痛风低嘌呤饮食",
        "题目内容": "急性痛风发作期患者应严格限制高嘌呤食物，以下哪种食物属于低嘌呤优质蛋白可放心食用？",
        "选项A": "鸡蛋与低脂牛奶",
        "选项B": "猪肝与鸡杂汤",
        "选项C": "沙丁鱼与凤尾鱼",
        "选项D": "浓肉汤火锅底",
        "正确答案": "A",
        "速记口诀": "鸡蛋牛奶无细胞核极低嘌呤，内脏浓汤痛风大忌。",
        "答案解析": "鸡蛋和牛奶几乎不含嘌呤且富含优质蛋白，非常适合高尿酸及痛风人群补充营养。"
      }
    ];
    const ws = window.XLSX.utils.json_to_sheet(sampleRows);
    ws["!cols"] = [
      { wch: 18 }, { wch: 16 }, { wch: 48 },
      { wch: 22 }, { wch: 20 }, { wch: 20 }, { wch: 20 },
      { wch: 10 }, { wch: 30 }, { wch: 45 }
    ];
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, "营养学题库导入模板");
    window.XLSX.writeFile(wb, "营养学趣味刷题_标准题库导入模板.xlsx");
  }

  return {
    processUploadedFile,
    processPastedText,
    downloadExcelTemplate,
    gamifyStem,
    matchMnemonic,
    randomPraise
  };
})();
