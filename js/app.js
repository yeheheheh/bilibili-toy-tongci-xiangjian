/* 同词相见 · 页面交互
 * 三种入口共用一套规则内核：
 *   local —— 一台设备轮流作答（Pass & Play）
 *   match —— 随机匹配陌生人，双方同时作答
 *   room  —— 生成房号，邀请朋友进房
 * 联机状态完全由服务端快照驱动，前端不做判定。
 */
(function () {
  "use strict";

  var core = window.TCXYCore;
  var posterKit = window.TCXYPoster;
  var bridge = window.ToyBridge;
  var net = window.TCXYNet;

  var KEY = {
    MODE: "tcxy_mode",
    MAX: "tcxy_max",
    PLAY: "tcxy_play",
    PID: "tcxy_pid",
    MELD: "tcxy_meld_stats",
    TOPIC: "tcxy_topic_stats"
  };

  var stage = document.getElementById("stage");
  var modalRoot = document.getElementById("modalRoot");
  var toastEl = document.getElementById("toast");

  function makePid() {
    return "p" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  }

  var state = {
    screen: "home",
    mode: read(KEY.MODE, "meld") === "topic" ? "topic" : "meld",
    maxRounds: core.normalizeMaxRounds(read(KEY.MAX, 0)),
    play: ["local", "match", "room"].indexOf(read(KEY.PLAY, "local")) >= 0 ? read(KEY.PLAY, "local") : "local",

    // 本地同屏
    players: ["玩家 A", "玩家 B"],
    round: 1,
    turn: 0,
    rounds: [],
    current: ["", ""],
    topics: [],
    topic: "",
    topicTag: "",
    material: null,
    matched: false,
    result: null,
    locked: false,

    // 公共
    timerId: null,
    deadline: 0,
    poster: null,
    draft: "",
    busy: false,

    // 联机
    pid: read(KEY.PID, "") || makePid(),
    code: "",
    snap: null,
    pollId: null,
    uiTick: null,
    serverOffset: 0,
    queueCount: 0,
    netNote: "",
    statsKey: "",
    joinedFromLink: false
  };
  write(KEY.PID, state.pid);

  var lastViewKey = "";

  function read(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (err) {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {}
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function stats(key) {
    var raw = read(key, null);
    return raw && typeof raw === "object" ? raw : {};
  }

  function isOnline() {
    return state.play === "match" || state.play === "room";
  }

  function maxLabel() {
    return state.maxRounds === 0 ? "不限轮" : "最多 " + state.maxRounds + " 轮";
  }

  function clearTimer() {
    if (state.timerId) {
      clearInterval(state.timerId);
      state.timerId = null;
    }
  }

  function go(screen) {
    state.screen = screen;
    state.locked = false;
    hideToast();
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ───────────── 联机：轮询 ───────────── */

  function stopPolling() {
    if (state.pollId) {
      clearInterval(state.pollId);
      state.pollId = null;
    }
    if (state.uiTick) {
      clearInterval(state.uiTick);
      state.uiTick = null;
    }
  }

  function startPolling() {
    stopPolling();
    state.pollId = setInterval(pollRoom, 1000);
    state.uiTick = setInterval(paintTimer, 200);
    pollRoom();
  }

  function pollRoom() {
    if (state.stage !== "room" || !state.code) return;
    net.state(state.code, state.pid).then(function (res) {
      if (!res.ok) {
        if (res.error) {
          state.netNote = res.error;
          if (/结束|不存在/.test(res.error)) {
            resetOnline("room");
            go("home");
            toast("房间已结束");
          }
        }
        return;
      }
      state.netNote = "";
      applySnapshot(res.room);
    });
  }

  function applySnapshot(snap) {
    var prevPhase = state.snap && state.snap.phase;
    state.snap = snap;
    state.serverOffset = snap.serverNow - Date.now();
    state.code = snap.code;
    // 房间的玩法和轮数由房主决定，进房的一方要跟随
    if (state.mode !== snap.mode) state.mode = snap.mode;
    state.maxRounds = snap.maxRounds;

    if (snap.phase === "finished" && state.statsKey !== snap.code + ":done") {
      state.statsKey = snap.code + ":done";
      saveOnlineStats(snap);
    }

    var key = viewKey();
    if (key !== lastViewKey) {
      lastViewKey = key;
      state.screen = screenForSnapshot(snap);
      render();
      if (state.screen === "input") focusInput();
    } else {
      paintPeerState();
    }

    if (prevPhase !== "finished" && snap.phase === "finished") {
      bridge.vibrate();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function screenForSnapshot(snap) {
    if (!snap) return "waiting";
    if (snap.phase === "waiting") return "waiting";
    if (snap.phase === "abandoned") return "abandoned";
    if (snap.phase === "finished") return "finished";
    if (snap.phase === "reveal") return "reveal";
    if (snap.phase === "input") return snap.you && snap.you.submitted ? "waitPeer" : "input";
    return "waiting";
  }

  function viewKey() {
    if (state.stage === "queue") return "queue:" + state.queueCount + ":" + state.netNote;
    if (state.stage !== "room") return "screen:" + state.screen + ":" + state.play + ":" + state.mode;
    var s = state.snap;
    if (!s) return "none";
    return [
      s.mode,
      s.phase,
      s.round,
      s.code,
      s.you && s.you.submitted,
      s.you && s.you.ready,
      s.peer && s.peer.submitted,
      s.peer && s.peer.ready,
      s.peer && s.peer.online,
      s.reveal && s.reveal.round,
      s.abandon,
      s.result && (s.result.roundsUsed || s.result.score)
    ].join("|");
  }

  function saveOnlineStats(snap) {
    if (snap.mode === "meld" && snap.result) {
      var prev = stats(KEY.MELD);
      write(KEY.MELD, core.nextMeldStats(prev, snap.result.matched, snap.result.roundsUsed, Date.now()));
    } else if (snap.mode === "topic" && snap.result) {
      write(KEY.TOPIC, core.nextTopicStats(stats(KEY.TOPIC), snap.result.score, Date.now()));
    }
  }

  function paintPeerState() {
    var el = document.getElementById("peerState");
    if (!el || !state.snap) return;
    var peer = state.snap.peer;
    if (!peer) {
      el.textContent = "等待对方进入";
      return;
    }
    if (!peer.online) el.textContent = "对方掉线了…";
    else if (peer.submitted) el.textContent = "对方已提交";
    else el.textContent = "对方正在想";
  }

  function focusInput() {
    setTimeout(function () {
      var input = document.getElementById("answerInput");
      if (input) {
        input.value = state.draft || "";
        input.focus();
      }
    }, 80);
  }

  function paintTimer() {
    var text = document.getElementById("timerText");
    var bar = document.getElementById("timerBar");
    if (!text || !bar) return;

    var left;
    var total;
    if (isOnline()) {
      if (!state.snap || !state.snap.deadline) return;
      total = state.snap.roundLimit || 60000;
      left = Math.max(0, state.snap.deadline - (Date.now() + state.serverOffset));
    } else {
      total = 20000;
      left = Math.max(0, state.deadline - Date.now());
    }
    text.textContent = Math.ceil(left / 1000) + "s";
    bar.style.width = Math.max(0, Math.min(100, (left / total) * 100)) + "%";
    if (left <= 5000) text.classList.add("is-urgent");
    else text.classList.remove("is-urgent");
  }

  /* ───────────── 本地同屏 ───────────── */

  function startGame() {
    state.round = 1;
    state.turn = 0;
    state.rounds = [];
    state.current = ["", ""];
    state.material = null;
    state.matched = false;
    state.result = null;
    state.draft = "";
    state.topics = state.mode === "topic" ? core.pickTopics(core.TOTAL_ROUNDS) : [];
    state.topic = state.topics[0] ? state.topics[0].text : "";
    state.topicTag = state.topics[0] ? state.topics[0].tag : "";
    bridge.vibrate();
    go("handoff");
  }

  function readyInput() {
    go("input");
    if (state.mode === "topic") startTopicTimer();
    focusInput();
  }

  function startTopicTimer() {
    clearTimer();
    state.deadline = Date.now() + 20 * 1000;
    paintTimer();
    state.timerId = setInterval(function () {
      if (Date.now() >= state.deadline) {
        clearTimer();
        submitAnswer(true);
        return;
      }
      paintTimer();
    }, 120);
  }

  function submitAnswer(timedOut) {
    if (state.screen !== "input" || state.locked) return;
    var input = document.getElementById("answerInput");
    var raw = timedOut ? "" : input ? input.value.trim() : "";

    if (!timedOut) {
      var checked = core.validateWord(raw);
      if (!checked.ok) {
        toast(checked.message);
        shake(input);
        return;
      }
      raw = raw.slice(0, core.MAX_WORD_LEN);
    }

    if (isOnline()) return submitOnline(timedOut ? "" : raw);

    state.locked = true;
    clearTimer();
    state.current[state.turn] = timedOut ? "" : raw;
    state.draft = "";
    bridge.vibrate();

    if (state.turn === 0) {
      state.turn = 1;
      go("handoff");
      toast("已封存，交给另一位");
      return;
    }

    resolveRound(timedOut ? "timeout" : "");
  }

  function resolveRound(forcedReason) {
    var matched = core.compareWords(state.current[0], state.current[1]);
    var reason = forcedReason || (matched ? "matched" : "mismatch");
    state.rounds.push({
      round: state.round,
      words: [state.current[0] || "超时", state.current[1] || "超时"],
      matched: matched,
      reason: reason,
      topic: state.topic,
      topicTag: state.topicTag
    });
    state.matched = matched;
    state.result = null;
    go("reveal");
    bridge.vibrate();
  }

  function nextRound() {
    if (state.screen !== "reveal") return;
    if (state.mode === "meld" && state.matched) return finishMeld();
    if (state.mode === "topic") {
      if (state.round >= core.TOTAL_ROUNDS) return finishTopic();
      state.round += 1;
      var t = state.topics[state.round - 1] || core.TOPICS[0];
      state.topic = t.text;
      state.topicTag = t.tag;
      resetTurn();
      return go("handoff");
    }

    var cap = state.maxRounds > 0 ? Math.min(state.maxRounds, core.MELD_HARD_CAP) : core.MELD_HARD_CAP;
    if (state.rounds.length >= cap) return finishMeld();
    state.round += 1;
    var lastRound = state.rounds[state.rounds.length - 1];
    state.material = { round: lastRound.round, words: lastRound.words.slice() };
    resetTurn();
    go("handoff");
  }

  function resetTurn() {
    state.turn = 0;
    state.current = ["", ""];
    state.matched = false;
    state.draft = "";
  }

  function finishMeld() {
    var result = core.summarizeMeld(state.rounds);
    write(KEY.MELD, core.nextMeldStats(stats(KEY.MELD), result.matched, result.roundsUsed, Date.now()));
    state.result = result;
    go("finished");
    bridge.vibrate();
  }

  function finishTopic() {
    var result = core.summarizeTopic(state.rounds);
    write(KEY.TOPIC, core.nextTopicStats(stats(KEY.TOPIC), result.score, Date.now()));
    state.result = result;
    go("finished");
    bridge.vibrate();
  }

  /* ───────────── 联机动作 ───────────── */

  function resetOnline(nextStage) {
    stopPolling();
    state.stage = nextStage || "idle";
    state.snap = null;
    state.code = "";
    state.serverOffset = 0;
    state.statsKey = "";
    state.draft = "";
    state.netNote = "";
    lastViewKey = "";
  }

  function beginMatch() {
    if (state.busy) return;
    state.busy = true;
    stopPolling();
    state.stage = "queue";
    state.screen = "queue";
    state.queueCount = 0;
    state.netNote = "";
    lastViewKey = "";
    render();

    net.match({ pid: state.pid, mode: state.mode, maxRounds: state.maxRounds }).then(function (res) {
      state.busy = false;
      if (!res.ok) {
        state.netNote = res.error || "匹配失败";
        state.stage = "idle";
        go("home");
        toast(state.netNote);
        return;
      }
      if (res.status === "matched") return enterRoom(res.code);
      state.stage = "queue";
      startQueuePolling();
    });
  }

  function startQueuePolling() {
    stopPolling();
    state.pollId = setInterval(function () {
      net.match({ pid: state.pid, mode: state.mode, maxRounds: state.maxRounds }).then(function (res) {
        if (!res.ok) {
          state.netNote = res.error || "";
          render();
          return;
        }
        if (res.status === "matched") {
          stopPolling();
          return enterRoom(res.code);
        }
        if (res.waiting !== state.queueCount) {
          state.queueCount = res.waiting || 0;
          render();
        }
      });
    }, 1200);
  }

  function cancelMatch() {
    net.matchLeave({ pid: state.pid });
    resetOnline("idle");
    go("home");
  }

  function createFriendRoom() {
    if (state.busy) return;
    state.busy = true;
    net.createRoom({ pid: state.pid, mode: state.mode, maxRounds: state.maxRounds }).then(function (res) {
      state.busy = false;
      if (!res.ok) {
        toast(res.error || "建房失败");
        return;
      }
      enterRoom(res.code, { owner: true });
    });
  }

  function joinByCode(code) {
    var clean = String(code || "").trim().toUpperCase();
    if (clean.length !== 6) {
      toast("房号是 6 位字符");
      return;
    }
    net.joinRoom({ pid: state.pid, code: clean }).then(function (res) {
      if (!res.ok) {
        toast(res.error || "进不去这个房间");
        return;
      }
      closeModal();
      enterRoom(res.code);
    });
  }

  function enterRoom(code, opts) {
    stopPolling();
    state.stage = "room";
    state.code = code;
    state.snap = null;
    state.statsKey = "";
    state.draft = "";
    lastViewKey = "";
    state.screen = "waiting";
    render();
    startPolling();
    if (opts && opts.owner) keepShareLink(code);
  }

  function keepShareLink(code) {
    try {
      var url = new URL(window.location.href);
      url.searchParams.set("room", code);
      window.history.replaceState({}, "", url.toString());
    } catch (err) {}
  }

  function clearShareLink() {
    try {
      var url = new URL(window.location.href);
      url.searchParams.delete("room");
      window.history.replaceState({}, "", url.toString());
    } catch (err) {}
  }

  function submitOnline(word) {
    if (state.busy) return;
    if (state.snap && state.snap.you && state.snap.you.submitted) return;
    state.busy = true;
    state.locked = true;
    state.draft = "";

    net.answer({ code: state.code, pid: state.pid, word: word }).then(function (res) {
      state.busy = false;
      state.locked = false;
      if (!res.ok) {
        toast(res.error || "提交失败，再试一次");
        focusInput();
        return;
      }
      bridge.vibrate();
      pollRoom();
      if (state.snap) {
        state.snap.you.submitted = true;
        state.screen = "waitPeer";
        lastViewKey = viewKey();
        render();
      } else {
        go("waitPeer");
      }
    });
  }

  function onlineNext() {
    if (!state.snap) return;
    if (state.snap.you && state.snap.you.ready) return;
    net.next({ code: state.code, pid: state.pid }).then(function () {
      state.snap.you.ready = true;
      lastViewKey = viewKey();
      render();
      pollRoom();
    });
  }

  function leaveOnline(toHome) {
    if (isOnline() && state.code) {
      var payload = JSON.stringify({ code: state.code, pid: state.pid });
      if (navigator.sendBeacon) {
        try {
          navigator.sendBeacon(net.url("/api/room/leave"), new Blob([payload], { type: "application/json" }));
        } catch (err) {}
      } else {
        net.leave({ code: state.code, pid: state.pid });
      }
    }
    resetOnline("idle");
    clearShareLink();
    if (toHome !== false) go("home");
  }

  /* ───────────── 导航 ───────────── */

  function home() {
    clearTimer();
    stopPolling();
    clearShareLink();
    state.stage = "idle";
    state.snap = null;
    state.code = "";
    state.screen = "home";
    state.rounds = [];
    state.result = null;
    state.material = null;
    lastViewKey = "";
    render();
  }

  function setMode(mode) {
    if (state.screen !== "home") return;
    state.mode = mode === "topic" ? "topic" : "meld";
    write(KEY.MODE, state.mode);
    render();
  }

  function setMax(value) {
    if (state.screen !== "home") return;
    state.maxRounds = core.normalizeMaxRounds(value);
    write(KEY.MAX, state.maxRounds);
    render();
  }

  function setPlay(play) {
    if (state.screen !== "home") return;
    state.play = ["local", "match", "room"].indexOf(play) >= 0 ? play : "local";
    write(KEY.PLAY, state.play);
    render();
  }

  function startPrimary() {
    if (state.play === "local") return startGame();
    if (state.play === "match") return beginMatch();
    return createFriendRoom();
  }

  /* ───────────── 提示 / 弹窗 ───────────── */

  function hideToast() {
    if (!toastEl) return;
    clearTimeout(toastEl._timer);
    toastEl.classList.remove("is-show");
  }

  function toast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.add("is-show");
    clearTimeout(toastEl._timer);
    toastEl._timer = setTimeout(function () {
      toastEl.classList.remove("is-show");
    }, 1800);
  }

  function shake(el) {
    if (!el) return;
    el.classList.remove("is-shake");
    void el.offsetWidth;
    el.classList.add("is-shake");
  }

  function openModal(html) {
    modalRoot.innerHTML = '<div class="modal-backdrop">' + html + "</div>";
    modalRoot.classList.add("is-open");
    document.body.classList.add("modal-open");
    var backdrop = modalRoot.firstElementChild;
    if (backdrop) {
      backdrop.addEventListener("click", function (e) {
        if (e.target === backdrop) closeModal();
      });
    }
  }

  function closeModal() {
    modalRoot.classList.remove("is-open");
    modalRoot.innerHTML = "";
    document.body.classList.remove("modal-open");
  }

  /* ───────────── 渲染 ───────────── */

  function render() {
    var html = "";
    if (state.screen === "home") html = viewHome();
    else if (state.screen === "handoff") html = viewHandoff();
    else if (state.screen === "input") html = viewInput();
    else if (state.screen === "waitPeer") html = viewWaitPeer();
    else if (state.screen === "reveal") html = viewReveal();
    else if (state.screen === "finished") html = viewFinished();
    else if (state.screen === "queue") html = viewQueue();
    else if (state.screen === "waiting") html = viewRoomWaiting();
    else if (state.screen === "abandoned") html = viewAbandoned();

    var changed = stage.getAttribute("data-screen") !== state.screen;
    stage.setAttribute("data-screen", state.screen);
    stage.classList.toggle("is-refresh", !changed);
    stage.innerHTML = html;
    if (state.screen === "input") paintTimer();
    if (isOnline() && state.stage === "room") paintPeerState();
  }

  /* ───── 首页 ───── */

  function viewHome() {
    var meld = state.mode === "meld";
    var mStats = stats(KEY.MELD);
    var tStats = stats(KEY.TOPIC);
    var record = meld
      ? [
          ["最少撞词", mStats.bestRounds ? mStats.bestRounds + " 轮" : "—"],
          ["最高连胜", mStats.bestStreak || 0],
          ["已玩", mStats.games || 0]
        ]
      : [
          ["最高默契", (tStats.bestScore || 0) + "/5"],
          ["最高连胜", tStats.bestStreak || 0],
          ["已玩", tStats.games || 0]
        ];

    var playNote = state.play === "local"
      ? "一台设备轮流作答，不用登录"
      : state.play === "match"
        ? "和随机匹配到的人同时作答，答案揭晓前互相看不见"
        : "生成 6 位房号，发给朋友就能进同一局";

    var primaryLabel = state.play === "local" ? "开始游戏" : state.play === "match" ? "随机匹配" : "创建好友房";

    return (
      '<section class="screen screen--home">' +
      '<div class="hero">' +
      '<div class="hero-art" aria-hidden="true">' +
      '<div class="orb orb--a">A</div>' +
      '<div class="thread"><span></span></div>' +
      '<div class="orb orb--b">B</div>' +
      '<div class="float-word word--1">海</div>' +
      '<div class="float-word word--2">山</div>' +
      '<div class="float-word word--3">岛</div>' +
      "</div>" +
      '<p class="eyebrow">' + (meld ? "MIND MELD · 同词相见" : "SAME WORD · 主题限定") + "</p>" +
      "<h1>" + (meld ? "不用题目，<br><em>想到一块</em>才算遇见" : "同一个主题，<br>看能不能<em>想到一起</em>") + "</h1>" +
      '<p class="lede">' + (meld
        ? "第一轮随便写一个词。不一样也没关系——刚揭晓的两个词，就是下一轮的线索。直到某一轮，你们写下同一个词。"
        : "系统每轮给一个大众主题，双方各自写一个词并封存。文字完全一样才算相遇，五轮后按撞词次数评级。") + "</p>" +
      "</div>" +

      '<div class="mode-switch" role="tablist" aria-label="玩法模式">' +
      '<button class="mode-tab ' + (meld ? "is-active" : "") + '" data-action="mode" data-mode="meld" role="tab" aria-selected="' + meld + '">' +
      '<b>同词相见</b><small>无题 · 不限轮</small></button>' +
      '<button class="mode-tab ' + (!meld ? "is-active" : "") + '" data-action="mode" data-mode="topic" role="tab" aria-selected="' + !meld + '">' +
      "<b>主题限定</b><small>五轮 · 计分</small></button>" +
      "</div>" +

      (meld
        ? '<div class="config-card">' +
          '<div class="config-head"><span>最多几轮</span><small>先撞词就提前结束</small></div>' +
          '<div class="chips">' +
          core.MELD_MAX_ROUNDS_OPTIONS.map(function (n) {
            return '<button class="chip ' + (state.maxRounds === n ? "is-active" : "") + '" data-action="max" data-max="' + n + '">' + (n === 0 ? "不限" : n + " 轮") + "</button>";
          }).join("") +
          "</div></div>"
        : '<div class="config-card config-card--static"><div class="config-head"><span>五轮主题</span><small>' + (state.play === "local" ? "每题 20 秒" : "每题 30 秒") + "</small></div><p class=\"config-note\">系统给一个大众题目，双方各自写一个词；五轮后按撞词次数评级。</p></div>") +

      '<div class="seg" role="group" aria-label="在哪里玩">' +
      ["local", "match", "room"].map(function (p) {
        var label = p === "local" ? "本地同屏" : p === "match" ? "随机匹配" : "好友房";
        return '<button class="seg-item ' + (state.play === p ? "is-active" : "") + '" data-action="play" data-play="' + p + '">' + label + "</button>";
      }).join("") +
      "</div>" +
      '<p class="seg-note">' + esc(playNote) + "</p>" +

      '<button class="btn btn--primary btn--lg" data-action="start">' + primaryLabel + "</button>" +
      (state.play === "room"
        ? '<button class="btn btn--ghost" data-action="askCode">输入房号加入</button>'
        : '<button class="btn btn--ghost" data-action="rules">先看规则</button>') +

      '<div class="record-card">' +
      '<div class="record-head"><span>我的纪录</span><small>' + (meld ? "无题模式" : "主题模式") + "</small></div>" +
      '<div class="record-grid">' +
      record.map(function (item) {
        return '<div class="record-item"><b>' + esc(item[1]) + "</b><span>" + esc(item[0]) + "</span></div>";
      }).join("") +
      "</div></div>" +
      '<p class="footnote">只判文字完全相同 · 近义词和谐音都不算</p>' +
      "</section>"
    );
  }

  /* ───── 本地：交接 ───── */

  function viewHandoff() {
    var meld = state.mode === "meld";
    return (
      '<section class="screen screen--handoff">' +
      '<div class="round-pill">第 ' + state.round + " 轮" + (meld ? (state.maxRounds ? " / " + state.maxRounds : " / 不限") : " / 5") + "</div>" +
      '<div class="handoff-orb" aria-hidden="true">🤫</div>' +
      '<h2>把设备交给<br><em>' + esc(state.players[state.turn]) + "</em></h2>" +
      '<p class="handoff-desc">另一位先转头，不许偷看屏幕。</p>' +
      '<div class="hint-box">' +
      (meld
        ? state.material
          ? "上一轮留下：" + esc(state.material.words[0]) + " + " + esc(state.material.words[1]) + "，顺着它们想一个新词"
          : "没有题目：想到什么就写什么，越大众越容易相遇"
        : "点击后出现题目，20 秒内写下你的答案") +
      "</div>" +
      '<button class="btn btn--primary btn--lg" data-action="ready">我准备好了</button>' +
      '<button class="btn btn--text" data-action="quit">退出本局</button>' +
      "</section>"
    );
  }

  /* ───── 作答 ───── */

  function viewInput() {
    var meld = state.mode === "meld";
    var online = isOnline();
    var timerOn = !meld || online;
    var limit = online ? (state.snap ? Math.round((state.snap.roundLimit || 60000) / 1000) : 60) : 20;

    return (
      '<section class="screen screen--input">' +
      '<header class="game-head">' +
      '<button class="icon-btn" data-action="quit" aria-label="退出">✕</button>' +
      '<div class="game-round"><b>第 ' + roundNo() + " 轮</b><small>" + esc(whoAmI()) + " 作答</small></div>" +
      '<div class="timer ' + (timerOn ? "" : "timer--off") + '" ' + (timerOn ? "" : 'aria-hidden="true"') + ">" +
      '<span id="timerText">' + (timerOn ? limit + "s" : "∞") + '</span><i><b id="timerBar" style="width:' + (timerOn ? "100" : "0") + '%"></b></i>' +
      "</div></header>" +
      (meld ? materialCard() : topicCard()) +
      (online ? peerStrip("input") : "") +
      '<form id="answerForm" class="answer-form" autocomplete="off">' +
      '<label class="answer-label" for="answerInput">你的答案</label>' +
      '<div class="answer-wrap">' +
      '<input id="answerInput" name="answer" maxlength="' + core.MAX_WORD_LEN + '" placeholder="' + (meld ? "想到什么写什么" : "例如：苹果") + '" aria-label="你的答案" value="' + esc(state.draft) + '" />' +
      '<span class="answer-count" id="answerCount">' + Array.from(state.draft || "").length + "/" + core.MAX_WORD_LEN + "</span>" +
      "</div>" +
      '<p class="answer-hint">只判文字完全相同，近义词、谐音都不算</p>' +
      '<button class="btn btn--primary btn--lg" type="submit">封存答案</button>' +
      "</form>" +
      '<p class="privacy-note">' + (online ? "提交后对方看不到内容，双方都提交才会揭晓" : "提交后答案会隐藏，交给另一位再打开") + "</p>" +
      "</section>"
    );
  }

  function roundNo() {
    return isOnline() ? (state.snap ? state.snap.round : 1) : state.round;
  }

  function whoAmI() {
    return isOnline() ? "你" : state.players[state.turn];
  }

  function peerStrip(mode) {
    var peer = state.snap && state.snap.peer;
    var label = !peer ? "等待对方进入" : !peer.online ? "对方掉线了…" : peer.submitted ? "对方已提交" : "对方正在想";
    return (
      '<div class="peer-strip">' +
      '<span class="peer-dot ' + (peer && peer.online ? "is-live" : "") + '"></span>' +
      '<span id="peerState">' + esc(label) + "</span>" +
      '<span class="peer-vs">' + (mode === "waitPeer" ? "等对方封存" : "答案隐藏") + "</span>" +
      "</div>"
    );
  }

  function materialCard() {
    var material = isOnline() ? (state.snap && state.snap.material) : state.material;
    if (!material) {
      return (
        '<div class="material-card material-card--blank">' +
        '<span class="material-kicker">没有题目 · 自由联想</span>' +
        '<div class="material-blank">?</div>' +
        '<p>随便想一个词，越大众越容易相遇</p>' +
        "</div>"
      );
    }
    return (
      '<div class="material-card">' +
      '<span class="material-kicker">第 ' + material.round + " 轮留下的线索</span>" +
      '<div class="material-row">' +
      '<span class="material-chip chip-a">' + esc(material.words[0]) + "</span>" +
      '<span class="material-plus">+</span>' +
      '<span class="material-chip chip-b">' + esc(material.words[1]) + "</span>" +
      "</div>" +
      "<p>顺着这两个词，想一个更接近对方的词</p>" +
      "</div>"
    );
  }

  function topicCard() {
    var topic = isOnline() ? (state.snap || {}).topic : state.topic;
    var tag = isOnline() ? (state.snap || {}).topicTag : state.topicTag;
    return (
      '<div class="topic-card">' +
      '<span class="material-kicker">本轮题目' + (tag ? " · " + esc(tag) : "") + "</span>" +
      '<div class="topic-text">' + esc(topic) + "</div>" +
      "<p>写一个你第一时间想到的词</p>" +
      "</div>"
    );
  }

  /* ───── 联机：已提交等待 ───── */

  function viewWaitPeer() {
    var peer = state.snap && state.snap.peer;
    return (
      '<section class="screen screen--waitpeer">' +
      '<div class="round-pill">第 ' + roundNo() + " 轮" + roundLabelSuffix() + "</div>" +
      '<div class="sealed-card">' +
      '<div class="sealed-lock" aria-hidden="true">🔒</div>' +
      "<h2>答案已封存</h2>" +
      '<p>' + (peer && peer.submitted ? "对方也提交了，马上揭晓" : "等对方也写下一个词，就同时打开") + "</p>" +
      '<div class="wait-dots" aria-hidden="true"><i></i><i></i><i></i></div>' +
      "</div>" +
      peerStrip("waitPeer") +
      '<button class="btn btn--text" data-action="quit">退出本局</button>' +
      "</section>"
    );
  }

  function roundLabelSuffix() {
    if (state.mode === "topic") return " / 5";
    if (state.maxRounds) return " / " + state.maxRounds;
    return " / 不限";
  }

  /* ───── 揭晓 ───── */

  function onlineRounds() {
    if (!state.snap) return [];
    return state.snap.rounds.map(function (r) {
      return { round: r.round, words: r.words.slice(), matched: r.matched, reason: r.reason, topic: r.topic };
    });
  }

  function lastReveal() {
    if (isOnline()) {
      var snap = state.snap;
      if (!snap || !snap.reveal) return null;
      return {
        round: snap.reveal.round,
        words: snap.reveal.words.slice(),
        matched: snap.reveal.matched,
        reason: snap.reveal.reason,
        topic: snap.reveal.topic
      };
    }
    return state.rounds[state.rounds.length - 1] || null;
  }

  function viewReveal() {
    var r = lastReveal();
    if (!r) return viewHome();
    var matched = r.matched;
    var meld = state.mode === "meld";
    var online = isOnline();
    var rounds = isOnline() ? onlineRounds() : state.rounds;

    var last = meld && (state.maxRounds === 0 || rounds.length < state.maxRounds);
    var label = meld
      ? (matched ? "查看结果" : "继续联想")
      : (r.round >= 5 ? "查看本局结果" : "下一轮");

    var desc = matched
      ? meld
        ? "第 " + r.round + " 轮撞词，联想路径重合了"
        : "默契 +1，这一轮想到一块了"
      : r.reason === "timeout"
        ? "有人超时未提交，本轮不算相遇"
        : meld
          ? "不一样也没关系，顺着这两个词继续"
          : "文字不完全一样，本轮不计分";

    var waitingPeer = online && state.snap && state.snap.you && state.snap.you.ready && !(state.snap.peer && state.snap.peer.ready);

    return (
      '<section class="screen screen--reveal" aria-live="polite">' +
      '<div class="reveal-kicker ' + (matched ? "is-match" : "") + '">' +
      (matched ? "撞词了" : r.reason === "timeout" ? "有人超时了" : "还没撞上") +
      "</div>" +
      '<div class="duel">' +
      '<div class="word-card word-card--a"><span>' + (online ? "你" : "玩家 A") + '</span><b>' + esc(r.words[0]) + "</b></div>" +
      '<div class="duel-eq ' + (matched ? "is-match" : "") + '">' + (matched ? "=" : "≠") + "</div>" +
      '<div class="word-card word-card--b"><span>' + (online ? "对方" : "玩家 B") + '</span><b>' + esc(r.words[1]) + "</b></div>" +
      "</div>" +
      '<p class="reveal-desc">' + esc(desc) + "</p>" +
      (meld
        ? (matched ? "" : '<p class="reveal-tip">这组词会成为下一轮的联想素材</p>')
        : '<p class="reveal-tip">题目：' + esc(r.topic) + "</p>") +
      '<button class="btn btn--primary btn--lg" data-action="next"' + (waitingPeer ? " disabled" : "") + ">" +
      (waitingPeer ? "等对方继续…" : label) + "</button>" +
      (online ? '<p class="reveal-sync">需要双方都点继续，才会进入下一轮</p>' : "") +
      "</section>"
    );
  }

  /* ───── 结算 ───── */

  function currentResult() {
    if (isOnline()) return state.snap ? state.snap.result : null;
    return state.result;
  }

  function currentRounds() {
    return isOnline() ? onlineRounds() : state.rounds;
  }

  function viewFinished() {
    return state.mode === "meld" ? viewFinishedMeld() : viewFinishedTopic();
  }

  function viewFinishedMeld() {
    var rounds = currentRounds();
    var result = currentResult() || core.summarizeMeld(rounds);
    var s = stats(KEY.MELD);
    var online = isOnline();
    return (
      '<section class="screen screen--finished" aria-live="polite">' +
      '<div class="result-hero ' + (result.matched ? "is-match" : "") + '">' +
      '<div class="result-emoji">' + (result.matched ? "💞" : "💭") + "</div>" +
      "<h2>" + (result.matched ? "第 " + result.roundsUsed + " 轮，想到一块了" : result.roundsUsed + " 轮，还没撞上") + "</h2>" +
      '<p>' + (result.matched ? "轮数越少，说明你们的联想路径越接近。" : "可以再来一局，或把这条联想链路当成聊天话题。") + "</p>" +
      '<div class="result-stats">' +
      '<div><b>' + result.roundsUsed + "</b><span>本局轮数</span></div>" +
      '<div><b>' + (s.bestRounds ? s.bestRounds + " 轮" : "—") + "</b><span>最少撞词</span></div>" +
      '<div><b>' + (s.bestStreak || 0) + "</b><span>最高连胜</span></div>" +
      "</div></div>" +
      chainCard("思想链路") +
      finishActions(online) +
      "</section>"
    );
  }

  function viewFinishedTopic() {
    var rounds = currentRounds();
    var result = currentResult() || core.summarizeTopic(rounds);
    var score = result.score || 0;
    var level = result.level || core.levelOf(score);
    var s = stats(KEY.TOPIC);
    var online = isOnline();
    return (
      '<section class="screen screen--finished" aria-live="polite">' +
      '<div class="result-hero ' + (score >= 4 ? "is-match" : "") + '">' +
      '<div class="result-emoji">' + level.emoji + "</div>" +
      '<div class="score-line"><b>' + score + "</b><span>/5</span></div>" +
      "<h2>" + esc(level.title) + "</h2>" +
      "<p>" + esc(level.desc) + "</p>" +
      '<div class="result-stats">' +
      '<div><b>' + maxCombo(rounds) + "</b><span>最高连击</span></div>" +
      '<div><b>' + (s.bestScore || 0) + "</b><span>最佳纪录</span></div>" +
      '<div><b>' + (s.bestStreak || 0) + "</b><span>最高连胜</span></div>" +
      "</div></div>" +
      chainCard("五轮回顾") +
      finishActions(online) +
      "</section>"
    );
  }

  function maxCombo(rounds) {
    var combo = 0;
    var best = 0;
    rounds.forEach(function (r) {
      if (r.matched) { combo += 1; best = Math.max(best, combo); } else combo = 0;
    });
    return best;
  }

  function finishActions(online) {
    if (!online) {
      return (
        '<div class="actions">' +
        '<button class="btn btn--primary btn--lg" data-action="restart">再来一局</button>' +
        '<button class="btn btn--secondary" data-action="poster">生成复盘图</button>' +
        '<button class="btn btn--text" data-action="home">回首页</button>' +
        "</div>"
      );
    }
    return (
      '<div class="actions">' +
      '<button class="btn btn--primary btn--lg" data-action="rematch">' + (state.play === "match" ? "再匹配一局" : "回首页再开局") + "</button>" +
      '<button class="btn btn--secondary" data-action="poster">生成复盘图</button>' +
      '<button class="btn btn--text" data-action="home">回首页</button>' +
      "</div>"
    );
  }

  function chainCard(title) {
    var rounds = currentRounds();
    var online = isOnline();
    return (
      '<div class="chain-card"><div class="chain-head"><h3>' + title + "</h3><span>共 " + rounds.length + " 轮</span></div>" +
      '<div class="chain-list">' +
      rounds.map(function (r) {
        return (
          '<div class="chain-row ' + (r.matched ? "is-match" : "") + '">' +
          '<span class="chain-round">' + r.round + "</span>" +
          '<div class="chain-words">' +
          (state.mode === "topic" && r.topic ? "<small>" + esc(r.topic) + "</small>" : "") +
          "<b>" + esc(r.words[0]) + ' <i>' + (r.matched ? "=" : "≠") + "</i> " + esc(r.words[1]) + "</b>" +
          "</div>" +
          '<span class="chain-flag">' + (r.matched ? "✅" : "💭") + "</span>" +
          "</div>"
        );
      }).join("") +
      "</div></div>"
    );
  }

  /* ───── 联机：队列 / 房间等待 / 中断 ───── */

  function viewQueue() {
    return (
      '<section class="screen screen--queue">' +
      '<div class="radar" aria-hidden="true"><span></span><span></span><b>同</b></div>' +
      "<h2>正在找同频的人</h2>" +
      '<p class="queue-desc">' + (state.mode === "meld" ? "无题模式 · " + maxLabel() : "主题限定 · 五轮") + "</p>" +
      '<div class="queue-meter"><i></i></div>' +
      '<p class="queue-count">' + (state.queueCount > 1 ? "当前有 " + state.queueCount + " 人在排队" : "正在等你成为第一个") + "</p>" +
      (state.netNote ? '<p class="net-note">' + esc(state.netNote) + "</p>" : "") +
      '<button class="btn btn--text" data-action="cancelMatch">取消匹配</button>' +
      "</section>"
    );
  }

  function viewRoomWaiting() {
    var code = state.code || (state.snap && state.snap.code) || "";
    return (
      '<section class="screen screen--roomwait">' +
      '<p class="eyebrow">好友房 · ' + (state.mode === "meld" ? "无题模式" : "主题限定") + "</p>" +
      "<h2>把房号发给对方</h2>" +
      '<div class="code-card">' +
      '<span class="code-label">房号</span>' +
      '<div class="code-text" id="codeText">' + esc(code) + "</div>" +
      '<button class="btn btn--secondary btn--sm" data-action="copyCode">复制房号</button>' +
      "</div>" +
      '<div class="wait-line"><span class="peer-dot"></span>等待对方进入房间…</div>' +
      '<button class="btn btn--secondary" data-action="copyLink">复制邀请链接</button>' +
      '<button class="btn btn--text" data-action="quit">解散房间</button>' +
      "</section>"
    );
  }

  function viewAbandoned() {
    var mine = state.snap && state.snap.abandon === "you";
    return (
      '<section class="screen screen--abandoned">' +
      '<div class="handoff-orb" aria-hidden="true">' + (mine ? "👋" : "💨") + "</div>" +
      "<h2>" + (mine ? "你离开了这一局" : "对方离开了") + "</h2>" +
      '<p class="handoff-desc">' + (mine ? "本局已经作废，可以重新开一局。" : "这局没法继续了，换个人再试试？") + "</p>" +
      '<button class="btn btn--primary btn--lg" data-action="rematch">' + (state.play === "match" ? "重新匹配" : "回首页再开局") + "</button>" +
      '<button class="btn btn--text" data-action="home">回首页</button>' +
      "</section>"
    );
  }

  /* ───── 规则 / 房号弹窗 / 复盘图 ───── */

  function openRules() {
    var meld = state.mode === "meld";
    var online = isOnline();
    var rules = meld
      ? [
          "系统不给任何题目，第一轮双方各凭直觉写一个词。",
          "同时揭晓：文字完全相同即「同词相见」，本局立刻结束，轮数越少越默契。",
          "不一样不扣分也不结束——刚揭晓的两个词，就是下一轮的联想素材。",
          "下一轮顺着上一组词再想一个新词，再次独立提交，直到某一轮撞词。",
          "默认不限轮，也可设 10/20/30 轮上限提前收束。",
          online ? "双方答案在揭晓前互不可见，服务端只在双方都提交后同时打开。" : "全程不能交流、不能看对方答案；本地模式用同一台设备交接。"
        ]
      : [
          "固定五轮，每轮系统给一个大众题目。",
          "双方各自写一个词并封存，作答期间不能交流、不能看对方答案。",
          "文字完全相同才算相遇，本轮得 1 分；近义词、谐音不算。",
          "任意一方超时未提交，本轮直接不计分。",
          "五轮结束按相遇次数评级：0-1 陌生 / 2-3 普通 / 4 高度 / 5 满分。",
          online ? "联机模式每题 30 秒，本地同屏每题 20 秒。" : "本地模式用同一台设备轮流偷偷作答。"
        ];
    var tips = meld
      ? [
          "不要想「我喜欢的词」，要想「对方看到这两个词最可能想到什么」。",
          "每一轮都往两个词的中间地带靠：海 + 鸟 → 鱼，比云更容易相遇。",
          "词越短、越大众越好；生僻词和长句会把对方越推越远。"
        ]
      : ["优先写大众基础词，别写小众品牌。", "贴合普通人的第一直觉，而不是自己的偏好。", "答案越短越统一，别加修饰词。"];

    openModal(
      '<div class="sheet sheet--rules" role="dialog" aria-modal="true" aria-label="游戏规则">' +
      '<div class="sheet-head"><h3>' + (meld ? "同词相见" : "同词相遇") + '</h3><button class="icon-btn" data-action="closeModal" aria-label="关闭">✕</button></div>' +
      '<ol class="rule-list">' + rules.map(function (r) { return "<li>" + esc(r) + "</li>"; }).join("") + "</ol>" +
      '<div class="tip-box"><b>高分技巧</b>' + tips.map(function (t) { return "<p>" + esc(t) + "</p>"; }).join("") + "</div>" +
      '<button class="btn btn--primary" data-action="closeModal">知道了</button></div>'
    );
  }

  function askCode() {
    openModal(
      '<div class="sheet sheet--code" role="dialog" aria-modal="true" aria-label="输入房号">' +
      '<div class="sheet-head"><h3>输入房号</h3><button class="icon-btn" data-action="closeModal" aria-label="关闭">✕</button></div>' +
      '<p class="sheet-desc">让对方把 6 位房号发给你，输入后直接进入同一局。</p>' +
      '<div class="answer-wrap"><input id="codeInput" maxlength="6" placeholder="例如 A3K9QZ" aria-label="房号" autocapitalize="characters" /></div>' +
      '<button class="btn btn--primary" data-action="joinCode">进入房间</button>' +
      "</div>"
    );
    setTimeout(function () {
      var input = document.getElementById("codeInput");
      if (input) input.focus();
    }, 80);
  }

  function copyText(text, okMsg) {
    var done = function () { toast(okMsg); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () { fallbackCopy(text, done); });
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, done) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); done(); } catch (err) { toast("复制失败，手动选中更稳妥"); }
    document.body.removeChild(ta);
  }

  function openPoster() {
    var rounds = currentRounds();
    if (!rounds.length) return;
    var isMeld = state.mode === "meld";
    var result = currentResult();
    var data = {
      mode: state.mode,
      matched: isMeld ? Boolean(result && result.matched) : false,
      roundsUsed: isMeld ? (result ? result.roundsUsed : rounds.length) : rounds.length,
      chain: rounds.map(function (r) {
        return { round: r.round, words: r.words.slice(), matched: r.matched };
      })
    };

    openModal(
      '<div class="sheet sheet--poster" role="dialog" aria-modal="true" aria-label="复盘图">' +
      '<div class="sheet-head"><h3>分享复盘</h3><button class="icon-btn" data-action="closeModal" aria-label="关闭">✕</button></div>' +
      '<div class="poster-preview" id="posterPreview"><div class="spinner"></div><span>正在生成复盘图…</span></div>' +
      '<div class="poster-actions">' +
      '<button class="btn btn--primary" data-action="sharePoster">分享给好友</button>' +
      '<button class="btn btn--secondary" data-action="downloadPoster">保存图片</button>' +
      "</div>" +
      '<p class="poster-hint">图片包含完整联想链路与轮数</p></div>'
    );

    var canvas = document.createElement("canvas");
    try {
      posterKit.draw(canvas, data);
    } catch (err) {
      var box = document.getElementById("posterPreview");
      if (box) box.innerHTML = "<span>复盘图生成失败，请重试</span>";
      return;
    }
    state.poster = { canvas: canvas, filename: "同词相见-复盘.png" };
    canvas.toBlob(function (blob) {
      state.poster.blob = blob;
      var box = document.getElementById("posterPreview");
      if (box) box.innerHTML = '<img src="' + URL.createObjectURL(blob) + '" alt="同词相见复盘图" />';
    }, "image/png", 1);
  }

  async function sharePoster() {
    if (!state.poster || !state.poster.blob) {
      toast("图片还在生成，请稍等");
      return;
    }
    var res = await bridge.shareImage(state.poster.blob, "同词相见 · 联想链路", state.poster.filename);
    if (!res.ok) {
      toast("当前环境不支持直接分享，已为你保存图片");
      downloadPoster();
    }
  }

  function downloadPoster() {
    if (!state.poster || !state.poster.canvas) return;
    posterKit.download(state.poster.canvas, state.poster.filename);
    toast("图片已开始下载");
  }

  /* ───────────── 事件 ───────────── */

  document.addEventListener("click", function (e) {
    var el = e.target.closest("[data-action]");
    if (!el) return;
    var action = el.getAttribute("data-action");

    if (action === "mode") setMode(el.getAttribute("data-mode"));
    else if (action === "max") setMax(Number(el.getAttribute("data-max")));
    else if (action === "play") setPlay(el.getAttribute("data-play"));
    else if (action === "start") startPrimary();
    else if (action === "restart") startGame();
    else if (action === "rematch") {
      leaveOnline(false);
      if (state.play === "match") beginMatch();
      else go("home");
    } else if (action === "ready") readyInput();
    else if (action === "next") {
      if (isOnline()) onlineNext();
      else nextRound();
    } else if (action === "quit") {
      if (state.screen === "home") return;
      if (isOnline()) leaveOnline(true);
      else home();
    } else if (action === "home") {
      if (isOnline()) leaveOnline(true);
      else home();
    } else if (action === "cancelMatch") cancelMatch();
    else if (action === "askCode") askCode();
    else if (action === "joinCode") {
      var codeInput = document.getElementById("codeInput");
      joinByCode(codeInput ? codeInput.value : "");
    } else if (action === "copyCode") copyText(state.code, "房号已复制");
    else if (action === "copyLink") {
      var link = window.location.origin + window.location.pathname + "?room=" + state.code;
      copyText(link, "邀请链接已复制");
    } else if (action === "rules") openRules();
    else if (action === "poster") openPoster();
    else if (action === "closeModal") closeModal();
    else if (action === "sharePoster") sharePoster();
    else if (action === "downloadPoster") downloadPoster();
  });

  document.addEventListener("submit", function (e) {
    if (e.target && e.target.id === "answerForm") {
      e.preventDefault();
      submitAnswer(false);
    }
  });

  document.addEventListener("input", function (e) {
    if (e.target && e.target.id === "answerInput") {
      state.draft = e.target.value;
      var count = document.getElementById("answerCount");
      if (count) count.textContent = Array.from(e.target.value).length + "/" + core.MAX_WORD_LEN;
    }
    if (e.target && e.target.id === "codeInput") {
      e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    }
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && modalRoot.classList.contains("is-open")) closeModal();
    if (e.key === "Enter" && e.target && e.target.id === "codeInput") {
      joinByCode(e.target.value);
    }
  });

  window.addEventListener("beforeunload", function () {
    if (isOnline() && state.code) {
      var payload = JSON.stringify({ code: state.code, pid: state.pid });
      try {
        navigator.sendBeacon(net.url("/api/room/leave"), new Blob([payload], { type: "application/json" }));
      } catch (err) {}
    }
  });

  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && isOnline() && state.stage === "room") pollRoom();
  });

  /* ───────────── 启动 ───────────── */

  (function boot() {
    var params = new URLSearchParams(window.location.search);
    var room = (params.get("room") || "").toUpperCase();
    if (room && room.length === 6) {
      state.play = "room";
      state.joinedFromLink = true;
      render();
      askCode();
      var input = document.getElementById("codeInput");
      if (input) input.value = room;
      setTimeout(function () {
        var box = document.getElementById("codeInput");
        if (box) box.value = room;
        joinByCode(room);
      }, 120);
      return;
    }
    render();
  })();
})();
