// 营养学趣味闯关与错题多轮巩固核心应用引擎
(function () {
  const STORAGE_KEYS = {
    BANK: "nutri_pro_bank_v2",
    MISTAKES: "nutri_pro_mistakes_v2",
    PLAYER: "nutri_pro_player_v2",
    STAGE_STARS: "nutri_pro_stars_v2",
    BRAND: "nutri_pro_brand_v2"
  };

  const REQUIRED_ROUNDS = 3; // 错题需连续答对3轮才算彻底掌握

  // 纯代码 Web Audio 游戏音效合成器
  const AudioEngine = {
    ctx: null,
    enabled: true,
    ensure() {
      if (!this.enabled) return false;
      if (!this.ctx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) this.ctx = new Ctx();
      }
      if (this.ctx && this.ctx.state === "suspended") this.ctx.resume();
      return Boolean(this.ctx);
    },
    beep(freq, offset, dur, type = "triangle", vol = 0.14) {
      if (!this.ensure()) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, this.ctx.currentTime + offset);
      gain.gain.setValueAtTime(vol, this.ctx.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + offset + dur);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(this.ctx.currentTime + offset);
      osc.stop(this.ctx.currentTime + offset + dur);
    },
    correct(combo) {
      const shift = Math.min(combo * 22, 160);
      this.beep(523.25 + shift, 0, 0.1, "triangle", 0.15);
      this.beep(659.25 + shift, 0.08, 0.17, "triangle", 0.15);
      if (navigator.vibrate) navigator.vibrate(20);
    },
    wrong() {
      this.beep(230, 0, 0.14, "sawtooth", 0.1);
      this.beep(175, 0.12, 0.22, "sawtooth", 0.1);
      if (navigator.vibrate) navigator.vibrate([50, 35, 50]);
    },
    fanfare() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
        this.beep(f, idx * 0.075, 0.24, "triangle", 0.16);
      });
      if (navigator.vibrate) navigator.vibrate([30, 40, 70]);
    }
  };

  // 粒子彩带庆祝动画
  function launchConfetti(count = 65) {
    const canvas = document.getElementById("confetti-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const palette = ["#22b55b", "#ff9800", "#2b7de9", "#eb3b4b", "#ffd166"];
    const items = Array.from({ length: count }, () => ({
      x: canvas.width * 0.5 + (Math.random() - 0.5) * 160,
      y: canvas.height * 0.32,
      vx: (Math.random() - 0.5) * 13,
      vy: -Math.random() * 11 - 4,
      s: Math.random() * 7 + 4,
      c: palette[Math.floor(Math.random() * palette.length)],
      r: Math.random() * 360
    }));
    let f = 0;
    function frame() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      items.forEach(p => {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.36;
        p.r += 9;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate((p.r * Math.PI) / 180);
        ctx.fillStyle = p.c;
        ctx.fillRect(-p.s / 2, -p.s / 2, p.s, p.s);
        ctx.restore();
      });
      if (++f < 62) requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    frame();
  }

  function showToast(text) {
    const el = document.getElementById("toast-msg");
    if (!el) return;
    el.textContent = text;
    el.style.display = "block";
    clearTimeout(el._timer);
    el._timer = setTimeout(() => { el.style.display = "none"; }, 2600);
  }

  function esc(str) {
    return String(str ?? "").replace(/[&<>"']/g, ch => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch]));
  }

  function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // 全局状态
  const state = {
    view: "map", // 'map' | 'playing' | 'mistakes' | 'import' | 'manage'
    brandTitle: "营养学趣味闯关诊室",
    bank: [],
    mistakes: {}, // { [qid]: { stage: 0..3, wrongCount: 1, status: 'active' | 'mastered', lastAt: ts } }
    stageStars: {}, // { [category]: 1..3 }
    player: {
      score: 0,
      maxCombo: 0,
      totalAnswered: 0,
      totalCorrect: 0,
      soundOn: true
    },
    // 当前答题局会话
    session: {
      mode: "stage", // 'stage' | 'blitz' | 'mistake_all' | 'mistake_hard'
      title: "",
      category: "",
      queue: [],
      idx: 0,
      hp: 5,
      maxHp: 5,
      combo: 0,
      correctInSession: 0,
      shuffledOpts: [],
      answered: false
    },
    // 筛选与暂存态
    mistakeFilterTab: "active", // 'active' | 'hard' | 'mastered'
    mistakeCategory: "ALL",
    manageSearch: "",
    manageCategory: "ALL",
    pendingImported: []
  };

  function loadAll() {
    try {
      // 若页面为一键烘焙给学员的专属定制版，优先合并嵌入式题库
      const baked = window.__BAKED_CUSTOM_BANK__;
      const savedBank = JSON.parse(localStorage.getItem(STORAGE_KEYS.BANK) || "null");
      if (Array.isArray(savedBank) && savedBank.length > 0) {
        state.bank = savedBank;
      } else if (Array.isArray(baked) && baked.length > 0) {
        state.bank = baked;
      } else {
        state.bank = [...window.NUTRITION_SEED_DATA.questions];
      }

      if (window.__BAKED_BRAND_TITLE__ && !localStorage.getItem(STORAGE_KEYS.BRAND)) {
        state.brandTitle = window.__BAKED_BRAND_TITLE__;
      } else {
        state.brandTitle = localStorage.getItem(STORAGE_KEYS.BRAND) || "营养学趣味闯关诊室";
      }

      state.mistakes = JSON.parse(localStorage.getItem(STORAGE_KEYS.MISTAKES) || "{}");
      state.stageStars = JSON.parse(localStorage.getItem(STORAGE_KEYS.STAGE_STARS) || "{}");
      const savedPlayer = JSON.parse(localStorage.getItem(STORAGE_KEYS.PLAYER) || "null");
      if (savedPlayer) state.player = { ...state.player, ...savedPlayer };
      AudioEngine.enabled = state.player.soundOn !== false;
    } catch (_) {
      state.bank = [...window.NUTRITION_SEED_DATA.questions];
    }
  }

  function saveAll() {
    localStorage.setItem(STORAGE_KEYS.BANK, JSON.stringify(state.bank));
    localStorage.setItem(STORAGE_KEYS.MISTAKES, JSON.stringify(state.mistakes));
    localStorage.setItem(STORAGE_KEYS.STAGE_STARS, JSON.stringify(state.stageStars));
    localStorage.setItem(STORAGE_KEYS.PLAYER, JSON.stringify(state.player));
    localStorage.setItem(STORAGE_KEYS.BRAND, state.brandTitle);
  }

  function getCurrentRank(score) {
    const ranks = window.NUTRITION_SEED_DATA.ranks;
    let current = ranks[0];
    let next = null;
    for (let i = 0; i < ranks.length; i++) {
      if (score >= ranks[i].minScore) {
        current = ranks[i];
        next = ranks[i + 1] || null;
      }
    }
    return { current, next };
  }

  function getCategories() {
    const map = new Map();
    state.bank.forEach(q => {
      const cat = q.category || "营养学综合";
      map.set(cat, (map.get(cat) || 0) + 1);
    });
    return Array.from(map.entries()).map(([name, count]) => ({ name, count }));
  }

  function getActiveMistakeQuestions(onlyHard = false, category = "ALL") {
    return state.bank.filter(q => {
      const m = state.mistakes[q.id];
      if (!m || m.status !== "active") return false;
      if (onlyHard && (m.wrongCount || 1) < 2) return false;
      if (category !== "ALL" && q.category !== category) return false;
      return true;
    });
  }

  function getMasteredMistakeQuestions() {
    return state.bank.filter(q => {
      const m = state.mistakes[q.id];
      return m && m.status === "mastered";
    });
  }

  // ================= 顶部状态栏与底部导航渲染 =================
  function renderHeaderAndNav() {
    const { current, next } = getCurrentRank(state.player.score);
    document.getElementById("brand-title-text").textContent = state.brandTitle;
    document.getElementById("rank-badge-text").textContent = `Lv.${current.level} ${current.title}`;
    document.getElementById("stat-score-val").textContent = state.player.score;
    document.getElementById("stat-combo-val").textContent = `x${state.player.maxCombo}`;
    const acc = state.player.totalAnswered > 0
      ? Math.round((state.player.totalCorrect / state.player.totalAnswered) * 100) + "%"
      : "100%";
    document.getElementById("stat-acc-val").textContent = acc;

    const xpFill = document.getElementById("xp-fill-bar");
    const xpRight = document.getElementById("xp-next-label");
    if (next) {
      const span = next.minScore - current.minScore;
      const progressed = state.player.score - current.minScore;
      const pct = Math.min(100, Math.max(4, Math.round((progressed / span) * 100)));
      xpFill.style.width = `${pct}%`;
      xpRight.textContent = `距晋升【${next.title}】还需 ${next.minScore - state.player.score} 积分`;
    } else {
      xpFill.style.width = "100%";
      xpRight.textContent = "已达最高荣耀段位：传奇膳食宗师";
    }

    document.getElementById("sound-btn-label").textContent = AudioEngine.enabled ? "音效开" : "已静音";

    const activeMistakeCount = getActiveMistakeQuestions().length;
    const badgeEl = document.getElementById("nav-mistake-badge");
    if (activeMistakeCount > 0) {
      badgeEl.style.display = "inline-block";
      badgeEl.textContent = activeMistakeCount;
    } else {
      badgeEl.style.display = "none";
    }

    const activeTab = state.view === "playing" ? (state.session.mode.startsWith("mistake") ? "mistakes" : "map") : state.view;
    ["map", "mistakes", "import", "manage"].forEach(k => {
      const btn = document.getElementById(`nav-${k}`);
      if (btn) btn.classList.toggle("active", k === activeTab);
    });
  }

  // ================= 视图分发 =================
  function renderMain() {
    renderHeaderAndNav();
    const container = document.getElementById("main-stage");
    if (state.view === "map") renderMapView(container);
    else if (state.view === "playing") renderPlayingView(container);
    else if (state.view === "mistakes") renderMistakesView(container);
    else if (state.view === "import") renderImportView(container);
    else if (state.view === "manage") renderManageView(container);
  }

  // 1. 关卡地图视图
  function renderMapView(container) {
    const cats = getCategories();
    const activeMistakes = getActiveMistakeQuestions().length;

    const mistakeBanner = activeMistakes > 0 ? `
      <div class="panel-card" style="background:var(--danger-light);border-color:#f5b5bc;box-shadow:0 4px 0 #f5b5bc;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
          <div>
            <div style="font-weight:900;color:var(--danger-dark);font-size:15px;">你有 ${activeMistakes} 道错题尚未完成 3 轮巩固</div>
            <div style="font-size:12px;color:#7a2e36;margin-top:3px;">及时进行多轮变序重练，把薄弱营养考点彻底吃透</div>
          </div>
          <button class="btn-3d btn-red" style="padding:10px 15px;font-size:13px;" onclick="App.startMistakeSession(false, 'ALL')">立即去巩固</button>
        </div>
      </div>
    ` : "";

    const starSVG = (lit) => `<svg class="star-icon ${lit ? "lit" : ""}" viewBox="0 0 24 24"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>`;

    const cardsHTML = cats.map((c, idx) => {
      const stars = state.stageStars[c.name] || 0;
      const catMistakes = getActiveMistakeQuestions(false, c.name).length;
      return `
        <div class="stage-card" onclick="App.startCategoryStage('${esc(c.name).replace(/'/g, "\\'")}')">
          <div>
            <div class="stage-top">
              <span class="stage-index">第 ${idx + 1} 关</span>
              <div class="stars-row">${starSVG(stars >= 1)}${starSVG(stars >= 2)}${starSVG(stars >= 3)}</div>
            </div>
            <div class="stage-name">${esc(c.name)}</div>
          </div>
          <div class="stage-meta">
            <span>共 ${c.count} 道趣味题${catMistakes > 0 ? ` · <strong style="color:var(--danger)">${catMistakes}错题</strong>` : ""}</span>
            <span style="color:var(--primary-dark);font-weight:800;">开始闯关 &rarr;</span>
          </div>
        </div>
      `;
    }).join("");

    container.innerHTML = `
      ${mistakeBanner}
      <div class="panel-card">
        <div class="section-head">
          <div>
            <div class="section-title">快速挑战模式</div>
            <div class="section-sub">当前总题库共 <strong>${state.bank.length}</strong> 道营养学题目，支持随时导入你的 PDF 与题库无限扩充</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn-3d btn-amber" onclick="App.startBlitzSession()">全题库随机闪电战</button>
            <button class="btn-3d btn-outline" onclick="App.go('import')">+ 导入PDF/新题库</button>
          </div>
        </div>
      </div>

      <div class="panel-card">
        <div class="section-head">
          <div>
            <div class="section-title">营养学章节闯关地图</div>
            <div class="section-sub">点击任意章节进入诊室闯关，单局正确率达 60% / 85% / 100% 分别点亮 1~3 颗通关星</div>
          </div>
        </div>
        <div class="stage-grid">${cardsHTML}</div>
      </div>
    `;
  }

  // 2. 启动各类答题会话
  function beginQuiz(mode, title, pool, category = "") {
    if (!pool || pool.length === 0) {
      showToast("当前分类下暂无题目");
      return;
    }
    const maxPerRound = Math.min(12, pool.length);
    state.session = {
      mode,
      title,
      category,
      queue: shuffle(pool).slice(0, maxPerRound),
      idx: 0,
      hp: 5,
      maxHp: 5,
      combo: 0,
      correctInSession: 0,
      shuffledOpts: [],
      answered: false
    };
    state.view = "playing";
    prepareCurrentOptions();
    renderMain();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function prepareCurrentOptions() {
    const q = state.session.queue[state.session.idx];
    if (q) {
      state.session.shuffledOpts = shuffle(q.options);
      state.session.answered = false;
    }
  }

  // 3. 沉浸答题视图
  function renderPlayingView(container) {
    const s = state.session;
    // 元气耗尽判定（普通闯关有生命值紧迫感；错题巩固模式无限护航鼓励到底）
    if (s.hp <= 0 && !s.mode.startsWith("mistake")) {
      container.innerHTML = `
        <div class="panel-card" style="text-align:center;padding:32px 20px;">
          <div style="font-size:20px;font-weight:900;color:var(--danger);margin-bottom:10px;">本局元气值耗尽啦！</div>
          <p class="section-sub" style="margin-bottom:20px;">
            别灰心！刚才失误的考点已经全部自动收入【错题巩固舱】，先去记住口诀巩固一轮，马上满血归来！
          </p>
          <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
            <button class="btn-3d btn-red" onclick="App.go('mistakes')">前往错题巩固舱</button>
            <button class="btn-3d btn-green" onclick="App.retryCurrentSession()">满元气重新挑战本关</button>
            <button class="btn-3d btn-outline" onclick="App.go('map')">返回关卡地图</button>
          </div>
        </div>
      `;
      return;
    }

    // 本局通关结算
    if (s.idx >= s.queue.length) {
      const rate = Math.round((s.correctInSession / s.queue.length) * 100);
      let earnedStars = 0;
      if (rate === 100) earnedStars = 3;
      else if (rate >= 85) earnedStars = 2;
      else if (rate >= 60) earnedStars = 1;

      if (s.mode === "stage" && s.category) {
        const prev = state.stageStars[s.category] || 0;
        if (earnedStars > prev) {
          state.stageStars[s.category] = earnedStars;
          saveAll();
        }
      }

      AudioEngine.fanfare();
      launchConfetti(80);

      const isReview = s.mode.startsWith("mistake");
      const restMistakes = getActiveMistakeQuestions().length;

      container.innerHTML = `
        <div class="panel-card" style="text-align:center;padding:30px 20px;">
          <div class="scenario-pill" style="display:inline-block;margin-bottom:10px;">${esc(s.title)} · 结算报告</div>
          <div style="font-size:24px;font-weight:900;color:var(--primary-dark);margin-bottom:8px;">
            本轮正确率 ${rate}%（答对 ${s.correctInSession} / ${s.queue.length} 题）
          </div>
          <p class="section-sub" style="margin-bottom:22px;">
            ${isReview
              ? (restMistakes > 0 ? `干得漂亮！错题池还剩 ${restMistakes} 道题未满 3 轮巩固，乘胜追击继续消掉它们！` : "太强了！所有待巩固错题已全部满 3 轮彻底攻克！")
              : (rate >= 85 ? "营养师实力超群！继续冲击下一关卡吧！" : "遇到混淆考点很正常，答错题已自动进入错题集方便多轮强化。")}
          </p>
          <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
            ${isReview && restMistakes > 0
              ? `<button class="btn-3d btn-green" onclick="App.startMistakeSession(false, 'ALL')">继续下一轮错题巩固</button>`
              : `<button class="btn-3d btn-green" onclick="App.retryCurrentSession()">再来一局刷高分</button>`}
            ${getActiveMistakeQuestions().length > 0 && !isReview
              ? `<button class="btn-3d btn-amber" onclick="App.go('mistakes')">去练本局错题 (${getActiveMistakeQuestions().length})</button>`
              : ""}
            <button class="btn-3d btn-outline" onclick="App.go('map')">返回闯关地图</button>
          </div>
        </div>
      `;
      return;
    }

    const q = s.queue[s.idx];
    const progressPct = Math.round((s.idx / s.queue.length) * 100);
    const mRec = state.mistakes[q.id];

    let shieldHTML = "";
    if (mRec && mRec.status === "active") {
      const stage = mRec.stage || 0;
      const segs = [0, 1, 2].map(i => `<span class="shield-seg ${i < stage ? "done" : ""}"></span>`).join("");
      shieldHTML = `<span class="shield-meter">巩固进度 ${segs} (${stage}/${REQUIRED_ROUNDS}轮)</span>`;
    }

    const hpDisplay = s.mode.startsWith("mistake")
      ? `<span class="hearts-pill" style="background:var(--blue-light);color:var(--blue);">巩固特训 ${s.idx + 1}/${s.queue.length}</span>`
      : `<span class="hearts-pill">元气 ${s.hp}/${s.maxHp}</span>`;

    const optsHTML = s.shuffledOpts.map((opt, i) => {
      const letter = ["A", "B", "C", "D", "E"][i] || "";
      return `
        <button class="option-card" id="opt-card-${i}" onclick="App.chooseOption(${i})">
          <span class="opt-letter">${letter}</span>
          <span>${esc(opt.text)}</span>
        </button>
      `;
    }).join("");

    container.innerHTML = `
      <div class="panel-card">
        <div class="quiz-header">
          <button class="quit-btn" onclick="App.exitQuiz()">退出</button>
          <div class="quiz-progress-track">
            <div class="quiz-progress-fill" style="width:${progressPct}%"></div>
          </div>
          ${hpDisplay}
        </div>

        <div class="tag-bar">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <span class="scenario-pill">${esc(q.scenarioTag || "营养闯关")}</span>
            <span class="point-pill">${esc(q.category)} · ${esc(q.point)}</span>
          </div>
          ${shieldHTML}
        </div>

        <div class="question-stem">${esc(q.stem)}</div>
        <div class="options-stack">${optsHTML}</div>
        <div id="quiz-feedback-slot"></div>
      </div>
    `;
  }

  function chooseOption(optIdx) {
    const s = state.session;
    if (s.answered) return;
    s.answered = true;

    const q = s.queue[s.idx];
    const picked = s.shuffledOpts[optIdx];
    const isCorrect = Boolean(picked.correct);

    s.shuffledOpts.forEach((opt, i) => {
      const btn = document.getElementById(`opt-card-${i}`);
      if (!btn) return;
      btn.disabled = true;
      if (opt.correct) btn.classList.add("is-correct");
      else if (i === optIdx && !isCorrect) btn.classList.add("is-wrong");
    });

    const prevRank = getCurrentRank(state.player.score).current;
    state.player.totalAnswered += 1;

    const slot = document.getElementById("quiz-feedback-slot");
    let mistakeProgressBanner = "";

    if (isCorrect) {
      state.player.totalCorrect += 1;
      s.correctInSession += 1;
      s.combo += 1;
      if (s.combo > state.player.maxCombo) state.player.maxCombo = s.combo;

      const gained = 10 + Math.min(s.combo, 8) * 3;
      state.player.score += gained;
      AudioEngine.correct(s.combo);
      if (s.combo >= 3) launchConfetti(40);

      // 如果该题在错题集中，推进多轮巩固等级
      const m = state.mistakes[q.id];
      if (m && m.status === "active") {
        m.stage = (m.stage || 0) + 1;
        m.lastAt = Date.now();
        if (m.stage >= REQUIRED_ROUNDS) {
          m.status = "mastered";
          AudioEngine.fanfare();
          launchConfetti(75);
          mistakeProgressBanner = `<div class="mnemonic-box" style="color:var(--primary-dark);">[三轮巩固达成] 太棒了！你已累计 3 轮答对该题，考点彻底消化，正式移出待练错题集！</div>`;
        } else {
          mistakeProgressBanner = `<div class="mnemonic-box" style="color:var(--blue);">[错题巩固进度 ${m.stage}/${REQUIRED_ROUNDS}] 成功点亮第 ${m.stage} 轮！再连续答对 ${REQUIRED_ROUNDS - m.stage} 轮即可彻底攻克该错题！</div>`;
        }
      }

      const praiseText = q.praise || window.NutritionParserEngine.randomPraise();
      const comboTag = s.combo >= 2 ? ` · ${s.combo}连击加成` : "";

      slot.innerHTML = `
        <div class="feedback-drawer win">
          <div class="fb-headline fb-win-color">回答正确 (+${gained} 积分${comboTag})</div>
          <div style="font-size:14px;font-weight:800;color:var(--primary-dark);margin-bottom:8px;">${esc(praiseText)}</div>
          ${mistakeProgressBanner}
          <div class="exp-text"><strong>营养学解析：</strong>${esc(q.explanation)}</div>
          <button class="btn-3d btn-green btn-block" onclick="App.nextQuizItem()">继续下一题</button>
        </div>
      `;

      const newRank = getCurrentRank(state.player.score).current;
      if (newRank.level > prevRank.level) {
        showToast(`段位晋升！恭喜晋升为【Lv.${newRank.level} ${newRank.title}】！`);
        launchConfetti(90);
      }
    } else {
      s.combo = 0;
      if (!s.mode.startsWith("mistake")) s.hp = Math.max(0, s.hp - 1);
      AudioEngine.wrong();

      const old = state.mistakes[q.id];
      const hadProgress = old && old.status === "active" && old.stage > 0;
      state.mistakes[q.id] = {
        stage: 0,
        wrongCount: (old ? (old.wrongCount || 0) : 0) + 1,
        status: "active",
        lastAt: Date.now()
      };

      const tipHeadline = hadProgress
        ? "再次答错，该题巩固进度已重置回 0/3 轮，请重点记牢下方口诀！"
        : "已自动加入【错题巩固舱】，后续需连续答对 3 轮完成消化！";

      slot.innerHTML = `
        <div class="feedback-drawer lose">
          <div class="fb-headline fb-lose-color">判断有误 · ${tipHeadline}</div>
          <div class="mnemonic-box">速记口诀：${esc(q.mnemonic || "牢记核心营养素功能与代表食材来源。")}</div>
          <div class="exp-text"><strong>原理解析：</strong>${esc(q.explanation)}</div>
          <button class="btn-3d btn-red btn-block" onclick="App.nextQuizItem()">记住了，下一题</button>
        </div>
      `;
    }

    saveAll();
    renderHeaderAndNav();
  }

  function nextQuizItem() {
    state.session.idx += 1;
    prepareCurrentOptions();
    renderMain();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // 4. 错题集多轮巩固视图
  function renderMistakesView(container) {
    const allActive = getActiveMistakeQuestions(false, "ALL");
    const hardActive = getActiveMistakeQuestions(true, "ALL");
    const masteredList = getMasteredMistakeQuestions();

    const cats = ["ALL", ...new Set(allActive.map(q => q.category))];
    if (!cats.includes(state.mistakeCategory)) state.mistakeCategory = "ALL";

    let displayList = [];
    if (state.mistakeFilterTab === "active") {
      displayList = getActiveMistakeQuestions(false, state.mistakeCategory);
    } else if (state.mistakeFilterTab === "hard") {
      displayList = getActiveMistakeQuestions(true, state.mistakeCategory);
    } else {
      displayList = masteredList;
    }

    // 按累计错误次数降序排列
    displayList.sort((a, b) => ((state.mistakes[b.id]?.wrongCount || 1) - (state.mistakes[a.id]?.wrongCount || 1)));

    const catSelectHTML = state.mistakeFilterTab !== "mastered" && cats.length > 2 ? `
      <div style="margin-bottom:12px;">
        <select class="select-field" onchange="App.setMistakeCategory(this.value)">
          ${cats.map(c => `<option value="${esc(c)}" ${state.mistakeCategory === c ? "selected" : ""}>${c === "ALL" ? "全部错题章节" : esc(c)}</option>`).join("")}
        </select>
      </div>
    ` : "";

    const itemsHTML = displayList.length === 0
      ? `<div style="text-align:center;padding:32px 12px;color:var(--text-sub);font-weight:700;">
           ${state.mistakeFilterTab === "mastered" ? "还没有满 3 轮彻底攻克的错题，快去开启巩固特训吧！" : "太棒了！当前筛选下没有任何待消化错题！"}
         </div>`
      : displayList.map(q => {
          const m = state.mistakes[q.id] || { stage: 0, wrongCount: 1, status: "active" };
          const isMastered = m.status === "mastered";
          return `
            <div class="mistake-card">
              <div style="flex:1;">
                <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:4px;">
                  <span class="point-pill">${esc(q.category)}</span>
                  <strong style="font-size:14px;">${esc(q.point)}</strong>
                </div>
                <div style="font-size:13px;color:var(--text-sub);line-height:1.45;margin-bottom:5px;">${esc(q.stem.slice(0, 68))}${q.stem.length > 68 ? "..." : ""}</div>
                <div style="font-size:12px;color:var(--danger-dark);font-weight:700;">
                  累计答错 ${m.wrongCount || 1} 次 · 口诀：${esc(q.mnemonic)}
                </div>
              </div>
              <div style="text-align:right;flex-shrink:0;">
                ${isMastered
                  ? `<button class="btn-3d btn-outline" style="padding:6px 10px;font-size:12px;" onclick="App.requeueMistake('${esc(q.id)}')">重新复测</button>`
                  : `<div class="shield-meter" style="margin-bottom:6px;">进度 ${m.stage || 0}/${REQUIRED_ROUNDS}</div>
                     <div style="font-size:11px;color:var(--text-sub);">还需对 ${REQUIRED_ROUNDS - (m.stage || 0)} 轮</div>`
                }
              </div>
            </div>
          `;
        }).join("");

    container.innerHTML = `
      <div class="panel-card">
        <div class="section-head">
          <div>
            <div class="section-title">错题集多轮巩固中心</div>
            <div class="section-sub">每道错题必须在<strong>选项随机打乱</strong>的情况下连续答对 <strong>3 轮</strong> 才能彻底毕业；中途答错任一次则重置为 0 轮重修</div>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:16px;">
          <button class="btn-3d btn-green" ${allActive.length === 0 ? "disabled style='opacity:0.5;cursor:not-allowed'" : ""} onclick="App.startMistakeSession(false, '${esc(state.mistakeCategory).replace(/'/g, "\\'")}')">
            多轮巩固特训 (${getActiveMistakeQuestions(false, state.mistakeCategory).length}题)
          </button>
          <button class="btn-3d btn-amber" ${hardActive.length === 0 ? "disabled style='opacity:0.5;cursor:not-allowed'" : ""} onclick="App.startMistakeSession(true, 'ALL')">
            顽固错题攻坚 (${hardActive.length}题)
          </button>
        </div>

        <div class="filter-pills">
          <button class="pill-tab ${state.mistakeFilterTab === "active" ? "active" : ""}" onclick="App.setMistakeTab('active')">待巩固 (${allActive.length})</button>
          <button class="pill-tab ${state.mistakeFilterTab === "hard" ? "active" : ""}" onclick="App.setMistakeTab('hard')">高频易错≥2次 (${hardActive.length})</button>
          <button class="pill-tab ${state.mistakeFilterTab === "mastered" ? "active" : ""}" onclick="App.setMistakeTab('mastered')">已彻底掌握 (${masteredList.length})</button>
        </div>

        ${catSelectHTML}
        <div>${itemsHTML}</div>
      </div>
    `;
  }

  // 5. 一键导入 PDF / Excel / Word 题库工作台
  function renderImportView(container) {
    const previewHTML = state.pendingImported.length > 0 ? `
      <div class="panel-card" style="border-color:var(--primary);background:#f4fcf7;">
        <div class="section-head">
          <div>
            <div class="section-title" style="color:var(--primary-dark);">已为你自动生成 ${state.pendingImported.length} 道趣味闯关题！</div>
            <div class="section-sub">请确认无误后点击右侧按钮正式加入闯关地图（下面是前 5 题预览）</div>
          </div>
          <div style="display:flex;gap:8px;">
            <button class="btn-3d btn-green" onclick="App.confirmPendingImport()">确认入库并立即开刷</button>
            <button class="btn-3d btn-outline" onclick="App.clearPendingImport()">放弃</button>
          </div>
        </div>
        ${state.pendingImported.slice(0, 5).map((q, idx) => {
          const right = q.options.filter(o => o.correct).map(o => o.text).join("、");
          return `
            <div class="mistake-card" style="background:#fff;">
              <div>
                <div style="font-size:12px;font-weight:800;color:var(--primary-dark);margin-bottom:3px;">
                  [预览 ${idx + 1}] ${esc(q.category)} · ${esc(q.point)}
                </div>
                <div style="font-size:14px;font-weight:700;margin-bottom:4px;">${esc(q.stem)}</div>
                <div style="font-size:12px;color:var(--text-sub);">正确答案：<strong>${esc(right)}</strong> | 口诀：${esc(q.mnemonic)}</div>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    ` : "";

    container.innerHTML = `
      ${previewHTML}
      <div class="panel-card">
        <div class="section-head">
          <div>
            <div class="section-title">一键导入 PDF 教材 / Excel 题库 / Word 试卷</div>
            <div class="section-sub">无需懂任何代码：直接把你的营养学 PDF 讲义、Excel 题目表或 Word 试卷拖进来，系统自动识别并生成带鼓励语和速记口诀的趣味闯关题</div>
          </div>
          <button class="btn-3d btn-outline" onclick="NutritionParserEngine.downloadExcelTemplate()">下载 Excel 标准题库模板</button>
        </div>

        <div class="form-row" style="margin-bottom:14px;">
          <div>
            <label style="font-size:12px;font-weight:800;color:var(--text-sub);display:block;margin-bottom:5px;">导入后归属的关卡章节名称（留空则自动用文件名）</label>
            <input type="text" id="imp-category" class="input-field" placeholder="例如：公共营养师真题 / 孕产期营养讲义">
          </div>
          <div style="display:flex;align-items:flex-end;">
            <label style="display:flex;align-items:center;gap:8px;font-size:14px;font-weight:700;cursor:pointer;padding:10px 4px;">
              <input type="checkbox" id="imp-story-wrap" checked style="width:18px;height:18px;accent-color:var(--primary);">
              自动将枯燥题目包装为『营养门诊互动情景』
            </label>
          </div>
        </div>

        <input type="file" id="hidden-file-picker" multiple accept=".pdf,.xlsx,.xls,.csv,.docx,.txt,.json" style="display:none" onchange="App.onFilesSelected(this.files)">
        <div class="upload-dropzone" id="dropzone-area" onclick="document.getElementById('hidden-file-picker').click()">
          <div class="upload-icon-circle">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
          </div>
          <div style="font-size:16px;font-weight:900;margin-bottom:5px;">点击选择文件，或将文件直接拖拽到此处</div>
          <div style="font-size:13px;color:var(--text-sub);">
            支持格式：<strong>PDF 教材/试卷 (.pdf)</strong>、<strong>Excel 表格 (.xlsx / .xls / .csv)</strong>、<strong>Word 文档 (.docx)</strong>、<strong>文本文档 (.txt)</strong>
          </div>
          <div id="import-progress-box" style="display:none;margin-top:14px;text-align:left;">
            <div id="import-progress-text" style="font-size:13px;font-weight:800;color:var(--primary-dark);margin-bottom:5px;">正在解析...</div>
            <div class="quiz-progress-track"><div id="import-progress-bar" class="quiz-progress-fill" style="width:20%"></div></div>
          </div>
        </div>

        <details style="margin-top:14px;background:var(--surface-soft);padding:12px 14px;border-radius:12px;border:1.5px solid var(--border);">
          <summary style="font-size:13px;font-weight:800;cursor:pointer;color:var(--text-sub);">
            可选增强：接入免费 AI 大模型做深度故事改编（不填也能直接离线智能出题）
          </summary>
          <div style="margin-top:10px;font-size:12px;color:var(--text-sub);line-height:1.5;">
            系统默认已内置免联网的营养学离线出题引擎。如果你希望用 AI 大模型对大段纯文字 PDF 进行深度情景创编，可在此填入智谱免费 <code>GLM-4-Flash</code> 或 <code>DeepSeek</code> 的密钥：
          </div>
          <div class="form-row">
            <select id="ai-provider" class="select-field">
              <option value="zhipu">智谱 GLM-4-Flash（官方永久免费接口）</option>
              <option value="deepseek">DeepSeek-V3 接口</option>
            </select>
            <input type="password" id="ai-key" class="input-field" placeholder="粘贴 API Key（选填，留空则走内置引擎）">
          </div>
        </details>
      </div>

      <div class="panel-card">
        <div class="section-title" style="margin-bottom:6px;">方式二：直接粘贴题目或营养学笔记文字出题</div>
        <div class="section-sub" style="margin-bottom:10px;">从微信、Word 或网页上复制几道选择题或一段营养学讲义粘贴在下面，一键识别变身游戏题：</div>
        <textarea id="paste-raw-box" class="textarea-field" placeholder="示例1（粘贴现成题目）：&#10;1. 下列哪种维生素缺乏会导致夜盲症？（A）&#10;A. 维生素A  B. 维生素B1  C. 维生素C  D. 维生素D&#10;&#10;示例2（直接粘贴一段营养学讲义文字）：&#10;成年人每日食盐摄入量不超过5克。缺铁性贫血应优先补充红肉、动物血等富含血红素铁的食物，并搭配富含维生素C的新鲜果蔬促进吸收。"></textarea>
        <button class="btn-3d btn-green btn-block" style="margin-top:10px;" onclick="App.importFromPastedText()">立即识别并生成趣味题</button>
      </div>
    `;

    // 绑定拖拽事件
    setTimeout(() => {
      const dz = document.getElementById("dropzone-area");
      if (!dz) return;
      ["dragenter", "dragover"].forEach(ev => dz.addEventListener(ev, e => {
        e.preventDefault();
        dz.classList.add("dragover");
      }));
      ["dragleave", "drop"].forEach(ev => dz.addEventListener(ev, e => {
        e.preventDefault();
        dz.classList.remove("dragover");
      }));
      dz.addEventListener("drop", e => {
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          App.onFilesSelected(e.dataTransfer.files);
        }
      });
    }, 0);
  }

  // 6. 题库可视化管理与一键打包发给学员
  function renderManageView(container) {
    const cats = ["ALL", ...getCategories().map(c => c.name)];
    if (!cats.includes(state.manageCategory)) state.manageCategory = "ALL";
    const kw = state.manageSearch.trim().toLowerCase();

    const filtered = state.bank.filter(q => {
      if (state.manageCategory !== "ALL" && q.category !== state.manageCategory) return false;
      if (kw && !(q.stem.toLowerCase().includes(kw) || q.point.toLowerCase().includes(kw))) return false;
      return true;
    });

    const listHTML = filtered.slice(0, 60).map(q => {
      const right = q.options.filter(o => o.correct).map(o => o.text).join("、");
      return `
        <div class="mistake-card">
          <div style="flex:1;">
            <div style="display:flex;gap:6px;align-items:center;margin-bottom:4px;flex-wrap:wrap;">
              <span class="point-pill">${esc(q.category)}</span>
              <strong style="font-size:13px;">${esc(q.point)}</strong>
            </div>
            <div style="font-size:14px;font-weight:700;margin-bottom:4px;line-height:1.45;">${esc(q.stem)}</div>
            <div style="font-size:12px;color:var(--primary-dark);font-weight:700;">答案：${esc(right)}</div>
          </div>
          <div style="display:flex;flex-direction:column;gap:6px;flex-shrink:0;">
            <button class="btn-3d btn-outline" style="padding:6px 10px;font-size:12px;" onclick="App.openEditModal('${esc(q.id)}')">编辑</button>
            <button class="btn-3d btn-outline" style="padding:6px 10px;font-size:12px;color:var(--danger);" onclick="App.deleteQuestion('${esc(q.id)}')">删除</button>
          </div>
        </div>
      `;
    }).join("");

    container.innerHTML = `
      <div class="panel-card" style="background:linear-gradient(135deg,#f3fbf6,#e8f6ee);border-color:#a5dbb9;">
        <div class="section-title" style="margin-bottom:6px;">品牌冠名与学员分发中心</div>
        <div class="section-sub" style="margin-bottom:12px;">
          你可以修改顶部系统名称（如改成你自己的机构/课程名），导入完你的全部 PDF 和题库后，一键导出<strong>发给学员即点即用的专属题库包</strong>：
        </div>
        <div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;">
          <input type="text" id="brand-name-input" class="input-field" style="flex:1;min-width:200px;" value="${esc(state.brandTitle)}" placeholder="输入自定义刷题系统标题">
          <button class="btn-3d btn-green" style="padding:10px 16px;font-size:13px;" onclick="App.saveBrandTitle()">保存系统名称</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn-3d btn-amber" style="font-size:13px;padding:11px 15px;" onclick="App.exportStandaloneHTML()">
            一键生成发给学员的独立刷题网页 (.html)
          </button>
          <button class="btn-3d btn-outline" onclick="App.exportJSONBackup()">导出题库与进度备份 (.json)</button>
          <button class="btn-3d btn-outline" style="color:var(--danger);" onclick="App.resetDefaultBank()">恢复初始示例题库</button>
        </div>
      </div>

      <div class="panel-card">
        <div class="section-head">
          <div>
            <div class="section-title">全部题库明细管理（共 ${state.bank.length} 题）</div>
            <div class="section-sub">可随时手动出题、修改任意题干答案与速记口诀</div>
          </div>
          <button class="btn-3d btn-green" style="padding:10px 15px;font-size:13px;" onclick="App.openEditModal(null)">+ 手动新增一题</button>
        </div>

        <div class="form-row" style="margin-bottom:14px;">
          <select class="select-field" onchange="App.setManageCategory(this.value)">
            ${cats.map(c => `<option value="${esc(c)}" ${state.manageCategory === c ? "selected" : ""}>${c === "ALL" ? `全部章节 (${state.bank.length}题)` : esc(c)}</option>`).join("")}
          </select>
          <input type="text" class="input-field" placeholder="搜索题干或营养学考点关键词..." value="${esc(state.manageSearch)}" oninput="App.setManageSearch(this.value)">
        </div>

        <div>
          ${listHTML || '<div style="text-align:center;padding:24px;color:var(--text-sub);">没有找到匹配的题目</div>'}
          ${filtered.length > 60 ? `<div style="text-align:center;font-size:12px;color:var(--text-sub);margin-top:8px;">已显示前 60 题，可使用上方搜索框精准定位</div>` : ""}
        </div>
      </div>
    `;
  }

  // ================= 文件上传与解析交互 =================
  async function onFilesSelected(fileList) {
    if (!fileList || fileList.length === 0) return;
    const progBox = document.getElementById("import-progress-box");
    const progText = document.getElementById("import-progress-text");
    const progBar = document.getElementById("import-progress-bar");
    const customCat = document.getElementById("imp-category")?.value || "";
    const enableStoryWrap = document.getElementById("imp-story-wrap")?.checked !== false;
    const aiKey = document.getElementById("ai-key")?.value?.trim() || "";
    const aiProvider = document.getElementById("ai-provider")?.value || "zhipu";

    if (progBox) progBox.style.display = "block";
    let collected = [];

    try {
      for (let i = 0; i < fileList.length; i++) {
        const f = fileList[i];
        const qs = await window.NutritionParserEngine.processUploadedFile(f, {
          category: customCat,
          enableStoryWrap,
          aiConfig: { enabled: Boolean(aiKey), apiKey: aiKey, provider: aiProvider },
          onProgress(msg, pct) {
            if (progText) progText.textContent = `(${i + 1}/${fileList.length}) ${msg}`;
            if (progBar) progBar.style.width = `${pct}%`;
          }
        });
        collected = collected.concat(qs);
      }

      if (collected.length === 0) {
        alert("未能从该文件中提取到可生成的题目。若是纯图片扫描版 PDF，建议先转为文字或使用 Excel 模板导入。");
      } else {
        state.pendingImported = collected;
        AudioEngine.fanfare();
        showToast(`成功提取并生成 ${collected.length} 道趣味闯关题！`);
      }
    } catch (err) {
      alert("文档解析提示：" + err.message);
    } finally {
      if (progBox) progBox.style.display = "none";
      renderMain();
    }
  }

  function importFromPastedText() {
    const raw = document.getElementById("paste-raw-box")?.value || "";
    if (!raw.trim()) return showToast("请先粘贴题目或讲义文字");
    const customCat = document.getElementById("imp-category")?.value?.trim() || "精选导入关卡";
    const enableStoryWrap = document.getElementById("imp-story-wrap")?.checked !== false;
    const qs = window.NutritionParserEngine.processPastedText(raw, customCat, enableStoryWrap);
    if (qs.length === 0) {
      alert("未识别到足够长度的营养学考点句子或选项，请补充更完整的段落或带 A/B/C/D 的题目。");
      return;
    }
    state.pendingImported = qs;
    document.getElementById("paste-raw-box").value = "";
    AudioEngine.fanfare();
    showToast(`成功生成 ${qs.length} 道趣味题，请确认入库！`);
    renderMain();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function confirmPendingImport() {
    if (state.pendingImported.length === 0) return;
    const targetCat = state.pendingImported[0].category;
    const count = state.pendingImported.length;
    state.pendingImported.forEach(item => {
      const normalized = {
        id: item.id || `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        category: item.category || "营养学新关卡",
        point: item.point || "营养核心考点",
        scenarioTag: item.scenarioTag || "趣味闯关",
        stem: item.stem,
        options: item.options.map((o, i) => ({
          id: o.id || String.fromCharCode(97 + i),
          text: String(o.text),
          correct: Boolean(o.correct ?? o.is_correct)
        })),
        praise: item.praise || window.NutritionParserEngine.randomPraise(),
        mnemonic: item.mnemonic || "抓住营养素功能、缺乏表现与代表食材三大核心。",
        explanation: item.explanation || ""
      };
      if (!normalized.options.some(o => o.correct)) normalized.options[0].correct = true;
      state.bank.unshift(normalized);
    });
    state.pendingImported = [];
    saveAll();
    launchConfetti(80);
    showToast(`已成功入库 ${count} 道新题！立即开启新关卡体验！`);
    const pool = state.bank.filter(q => q.category === targetCat);
    beginQuiz("stage", targetCat, pool, targetCat);
  }

  // ================= 题目手动新增/编辑弹窗 =================
  function openEditModal(qid) {
    const mask = document.getElementById("edit-modal-mask");
    const existing = qid ? state.bank.find(x => x.id === qid) : null;
    const opts = existing ? existing.options : [
      { id: "a", text: "", correct: true },
      { id: "b", text: "", correct: false },
      { id: "c", text: "", correct: false },
      { id: "d", text: "", correct: false }
    ];
    while (opts.length < 4) opts.push({ id: String.fromCharCode(97 + opts.length), text: "", correct: false });
    const correctIdx = Math.max(0, opts.findIndex(o => o.correct));

    document.getElementById("modal-box-content").innerHTML = `
      <h3 style="margin-bottom:12px;">${existing ? "编辑趣味题目" : "新增趣味闯关题"}</h3>
      <input type="hidden" id="ed-id" value="${existing ? esc(existing.id) : ""}">
      <div class="form-row" style="margin-top:0;margin-bottom:10px;">
        <div>
          <label style="font-size:12px;font-weight:700;">关卡章节</label>
          <input id="ed-cat" class="input-field" value="${esc(existing ? existing.category : "营养学综合")}">
        </div>
        <div>
          <label style="font-size:12px;font-weight:700;">核心考点</label>
          <input id="ed-point" class="input-field" value="${esc(existing ? existing.point : "")}" placeholder="如：钙的吸收促进因子">
        </div>
      </div>
      <div style="margin-bottom:10px;">
        <label style="font-size:12px;font-weight:700;">趣味情景题干</label>
        <textarea id="ed-stem" class="textarea-field" style="min-height:80px;">${esc(existing ? existing.stem : "")}</textarea>
      </div>
      <div style="margin-bottom:10px;">
        <label style="font-size:12px;font-weight:700;">四个选项（点选单选框标记唯一正确答案）</label>
        ${[0, 1, 2, 3].map(i => `
          <div style="display:flex;align-items:center;gap:8px;margin-top:6px;">
            <input type="radio" name="ed-correct" value="${i}" ${i === correctIdx ? "checked" : ""} style="width:18px;height:18px;accent-color:var(--primary);">
            <input id="ed-opt-${i}" class="input-field" value="${esc(opts[i]?.text || "")}" placeholder="选项 ${["A","B","C","D"][i]} 内容">
          </div>
        `).join("")}
      </div>
      <div style="margin-bottom:10px;">
        <label style="font-size:12px;font-weight:700;">答错时的速记口诀</label>
        <input id="ed-mnemonic" class="input-field" value="${esc(existing ? existing.mnemonic : "")}" placeholder="一句话好记口诀">
      </div>
      <div style="margin-bottom:14px;">
        <label style="font-size:12px;font-weight:700;">营养学详细解析</label>
        <textarea id="ed-exp" class="textarea-field" style="min-height:66px;">${esc(existing ? existing.explanation : "")}</textarea>
      </div>
      <div style="display:flex;gap:10px;justify-content:flex-end;">
        <button class="btn-3d btn-outline" onclick="App.closeModal()">取消</button>
        <button class="btn-3d btn-green" onclick="App.saveEditedQuestion()">保存题目</button>
      </div>
    `;
    mask.classList.add("show");
  }

  function saveEditedQuestion() {
    const id = document.getElementById("ed-id").value || `manual_${Date.now()}`;
    const category = document.getElementById("ed-cat").value.trim() || "营养学综合";
    const point = document.getElementById("ed-point").value.trim() || "营养学核心考点";
    const stem = document.getElementById("ed-stem").value.trim();
    const checkedRadio = document.querySelector('input[name="ed-correct"]:checked');
    const rightIdx = checkedRadio ? Number(checkedRadio.value) : 0;

    const options = [0, 1, 2, 3].map(i => ({
      id: String.fromCharCode(97 + i),
      text: document.getElementById(`ed-opt-${i}`).value.trim(),
      correct: i === rightIdx
    })).filter(o => o.text !== "");

    if (!stem || options.length < 2) {
      alert("请填写题干并至少填写两个非空选项");
      return;
    }
    if (!options.some(o => o.correct)) options[0].correct = true;

    const explanation = document.getElementById("ed-exp").value.trim() || `本题考查【${point}】。`;
    const mnemonic = document.getElementById("ed-mnemonic").value.trim() || window.NutritionParserEngine.matchMnemonic(stem + explanation, explanation);

    const item = {
      id,
      category,
      point,
      scenarioTag: "精选实战",
      stem,
      options,
      praise: window.NutritionParserEngine.randomPraise(),
      mnemonic,
      explanation
    };

    const idx = state.bank.findIndex(q => q.id === id);
    if (idx >= 0) state.bank[idx] = item;
    else state.bank.unshift(item);

    saveAll();
    closeModal();
    showToast("题目已保存！");
    renderMain();
  }

  function closeModal() {
    document.getElementById("edit-modal-mask").classList.remove("show");
  }

  // ================= 一键生成发给学员的独立离线单文件 HTML（把客户当前题库全部固化进去！） =================
  async function exportStandaloneHTML() {
    showToast("正在打包你的专属题库网页...");
    try {
      const fetchText = async (url) => {
        const r = await fetch(url);
        return await r.text();
      };
      const [cssText, dataJs, parserJs, appJs] = await Promise.all([
        fetchText("css/style.css"),
        fetchText("js/nutrition-data.js"),
        fetchText("js/parser-engine.js"),
        fetchText("js/game-app.js")
      ]);

      const bakedScript = `window.__BAKED_CUSTOM_BANK__ = ${JSON.stringify(state.bank)};\nwindow.__BAKED_BRAND_TITLE__ = ${JSON.stringify(state.brandTitle)};`;
      const bodyInner = document.getElementById("app-root-body").innerHTML;

      const standalone = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<title>${esc(state.brandTitle)}</title>
<style>${cssText}</style>
</head>
<body>
<div id="app-root-body">${bodyInner}</div>
<script>${bakedScript}<\/script>
<script src="https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js" async><\/script>
<script>${dataJs}<\/script>
<script>${parserJs}<\/script>
<script>${appJs}<\/script>
</body>
</html>`;

      const blob = new Blob([standalone], { type: "text/html;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${state.brandTitle}_学员即点即用版.html`;
      a.click();
      showToast("打包完成！直接把下载的网页发到微信群即可使用！");
    } catch (e) {
      // 若在本地 file:// 双击模式下 fetch 受限，自动退回导出题库数据包
      exportJSONBackup();
    }
  }

  function exportJSONBackup() {
    const payload = {
      brandTitle: state.brandTitle,
      exportedAt: new Date().toISOString(),
      bank: state.bank,
      mistakes: state.mistakes,
      stageStars: state.stageStars,
      player: state.player
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${state.brandTitle}_题库数据包_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  }

  // 对外挂载全局交互方法
  window.App = {
    go(view) {
      state.view = view;
      renderMain();
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    toggleSound() {
      AudioEngine.enabled = !AudioEngine.enabled;
      state.player.soundOn = AudioEngine.enabled;
      if (AudioEngine.enabled) AudioEngine.correct(1);
      saveAll();
      renderHeaderAndNav();
    },
    startCategoryStage(catName) {
      const pool = state.bank.filter(q => (q.category || "营养学综合") === catName);
      beginQuiz("stage", catName, pool, catName);
    },
    startBlitzSession() {
      beginQuiz("blitz", "全题库随机闪电战", state.bank, "");
    },
    startMistakeSession(onlyHard, category) {
      const pool = getActiveMistakeQuestions(onlyHard, category);
      if (pool.length === 0) {
        showToast("当前没有需要巩固的错题！");
        return;
      }
      beginQuiz(onlyHard ? "mistake_hard" : "mistake_all", onlyHard ? "顽固错题攻坚战" : "错题多轮巩固特训", pool, "");
    },
    retryCurrentSession() {
      const s = state.session;
      if (s.mode === "stage" && s.category) this.startCategoryStage(s.category);
      else if (s.mode.startsWith("mistake")) this.startMistakeSession(s.mode === "mistake_hard", "ALL");
      else this.startBlitzSession();
    },
    exitQuiz() {
      const backTo = state.session.mode.startsWith("mistake") ? "mistakes" : "map";
      this.go(backTo);
    },
    chooseOption,
    nextQuizItem,
    setMistakeTab(tab) {
      state.mistakeFilterTab = tab;
      renderMain();
    },
    setMistakeCategory(cat) {
      state.mistakeCategory = cat;
      renderMain();
    },
    requeueMistake(qid) {
      if (state.mistakes[qid]) {
        state.mistakes[qid].status = "active";
        state.mistakes[qid].stage = 0;
        saveAll();
        showToast("已重新移入待巩固错题集（0/3轮）");
        renderMain();
      }
    },
    onFilesSelected,
    importFromPastedText,
    confirmPendingImport,
    clearPendingImport() {
      state.pendingImported = [];
      renderMain();
    },
    setManageCategory(cat) {
      state.manageCategory = cat;
      renderMain();
    },
    setManageSearch(val) {
      state.manageSearch = val;
      renderMain();
    },
    openEditModal,
    saveEditedQuestion,
    closeModal,
    deleteQuestion(qid) {
      if (!confirm("确定删除这道题目吗？")) return;
      state.bank = state.bank.filter(q => q.id !== qid);
      delete state.mistakes[qid];
      saveAll();
      showToast("已删除");
      renderMain();
    },
    saveBrandTitle() {
      const val = document.getElementById("brand-name-input")?.value?.trim();
      if (val) {
        state.brandTitle = val;
        document.title = val;
        saveAll();
        renderHeaderAndNav();
        showToast("系统品牌名称已更新！");
      }
    },
    exportStandaloneHTML,
    exportJSONBackup,
    resetDefaultBank() {
      if (!confirm("确定清空自定义导入的题目与做题记录，恢复初始内置的 30 道营养学精品关卡题吗？")) return;
      localStorage.removeItem(STORAGE_KEYS.BANK);
      localStorage.removeItem(STORAGE_KEYS.MISTAKES);
      localStorage.removeItem(STORAGE_KEYS.STAGE_STARS);
      localStorage.removeItem(STORAGE_KEYS.PLAYER);
      state.player = { score: 0, maxCombo: 0, totalAnswered: 0, totalCorrect: 0, soundOn: AudioEngine.enabled };
      loadAll();
      saveAll();
      showToast("已恢复初始 30 道营养学精品题库");
      renderMain();
    }
  };

  // 启动初始化
  document.addEventListener("DOMContentLoaded", () => {
    loadAll();
    document.title = state.brandTitle;
    renderMain();
  });
})();
