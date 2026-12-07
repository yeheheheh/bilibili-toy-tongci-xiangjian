/* 同词相见 · 纯规则内核（无 DOM、无平台依赖）
 * 与小程序版 same-word-core.js 保持同一套判定：归一化、完全相同才算撞词、轮数结算。
 */
(function (global) {
  "use strict";

  var TOTAL_ROUNDS = 5;
  var MAX_WORD_LEN = 8;
  var MELD_MAX_ROUNDS_OPTIONS = [10, 20, 30, 0];
  var MELD_HARD_CAP = 100;

  var TOPICS = [
    { text: "一种水果", tag: "美食" }, { text: "一种蔬菜", tag: "美食" },
    { text: "一种零食", tag: "美食" }, { text: "一种饮料", tag: "美食" },
    { text: "一种甜点", tag: "美食" }, { text: "一种下酒菜", tag: "美食" },
    { text: "一种早餐", tag: "美食" }, { text: "一种夜宵", tag: "美食" },
    { text: "一种调味料", tag: "美食" }, { text: "一种酒", tag: "美食" },
    { text: "一种颜色", tag: "生活" }, { text: "一种天气", tag: "生活" },
    { text: "一种花", tag: "生活" }, { text: "一种树", tag: "生活" },
    { text: "一种动物", tag: "动物" }, { text: "一种鸟", tag: "动物" },
    { text: "一种海洋生物", tag: "动物" }, { text: "一种昆虫", tag: "动物" },
    { text: "一种宠物", tag: "动物" }, { text: "夏天会用到的东西", tag: "生活" },
    { text: "冬天会穿的衣服", tag: "生活" }, { text: "家里常见的一件东西", tag: "物品" },
    { text: "一种家具", tag: "物品" }, { text: "一种文具", tag: "物品" },
    { text: "一种鞋", tag: "物品" }, { text: "一种包", tag: "物品" },
    { text: "一种厨房用具", tag: "物品" }, { text: "一种交通工具", tag: "生活" },
    { text: "一种运动", tag: "生活" }, { text: "一种职业", tag: "生活" },
    { text: "一个节日", tag: "生活" }, { text: "一个城市", tag: "生活" },
    { text: "一种乐器", tag: "生活" }, { text: "一种电影类型", tag: "娱乐" },
    { text: "一种手机 App", tag: "娱乐" }, { text: "一个卡通人物", tag: "娱乐" },
    { text: "一种童年玩具", tag: "娱乐" }, { text: "一种游戏", tag: "娱乐" },
    { text: "一种表情", tag: "娱乐" }, { text: "让人开心的事", tag: "情绪" },
    { text: "让人尴尬的事", tag: "情绪" }, { text: "让人后悔的事", tag: "情绪" },
    { text: "一种放松方式", tag: "情绪" }, { text: "一种表达喜欢的方式", tag: "情绪" },
    { text: "一种道歉方式", tag: "情绪" }, { text: "一件浪漫的事", tag: "情绪" },
    { text: "一种加班时的感受", tag: "情绪" }, { text: "失眠时会做的事", tag: "日常" },
    { text: "周末最想做的事", tag: "日常" }, { text: "旅行会带的一样东西", tag: "日常" },
    { text: "一种拍照姿势", tag: "日常" }, { text: "一个童年记忆", tag: "日常" },
    { text: "一种声音", tag: "日常" }, { text: "一种气味", tag: "日常" },
    { text: "一个愿望", tag: "日常" }, { text: "一个最近的烦恼", tag: "日常" },
    { text: "一件想和对方一起做的事", tag: "日常" }
  ];

  var LEVELS = [
    { key: "stranger", min: 0, max: 1, title: "陌生初识", desc: "思维差异有点大，再来一局找找同频", emoji: "🌱", tone: "calm" },
    { key: "normal", min: 2, max: 3, title: "普通默契", desc: "偶尔同频，已经很会聊天了", emoji: "🍀", tone: "good" },
    { key: "high", min: 4, max: 4, title: "高度默契", desc: "日常想法贴得很近，很难得", emoji: "💞", tone: "great" },
    { key: "perfect", min: 5, max: 5, title: "满分契合", desc: "五轮全中，灵魂同频", emoji: "✨", tone: "perfect" }
  ];

  function normalizeWord(raw) {
    if (raw === null || raw === undefined) return "";
    var s = String(raw);
    s = s.replace(/[\uFF01-\uFF5E]/g, function (ch) {
      return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0);
    });
    s = s.replace(/\u3000/g, " ");
    s = s.replace(/\s+/g, "");
    s = s.toLowerCase();
    return s;
  }

  function compareWords(a, b) {
    var na = normalizeWord(a);
    var nb = normalizeWord(b);
    if (!na || !nb) return false;
    return na === nb;
  }

  function wordLength(word) {
    var s = normalizeWord(word);
    return s ? Array.from(s).length : 0;
  }

  function validateWord(raw) {
    var word = normalizeWord(raw);
    if (!word) return { ok: false, word: "", message: "先想一个词再提交" };
    if (wordLength(word) > MAX_WORD_LEN) {
      return { ok: false, word: word, message: "最多 " + MAX_WORD_LEN + " 个字" };
    }
    return { ok: true, word: word, message: "" };
  }

  function pickTopics(count, pool) {
    var source = Array.isArray(pool) && pool.length >= TOTAL_ROUNDS ? pool.slice() : TOPICS.slice();
    for (var i = source.length - 1; i > 0; i -= 1) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = source[i];
      source[i] = source[j];
      source[j] = tmp;
    }
    return source.slice(0, Math.max(1, Math.min(Number(count) || TOTAL_ROUNDS, source.length)));
  }

  function normalizeMaxRounds(value) {
    var n = Number(value);
    return MELD_MAX_ROUNDS_OPTIONS.indexOf(n) >= 0 ? n : 0;
  }

  function summarizeMeld(rounds) {
    var list = Array.isArray(rounds) ? rounds : [];
    var last = list.length ? list[list.length - 1] : null;
    var matched = Boolean(last && last.matched);
    return { matched: matched, roundsUsed: list.length, maxReached: !matched };
  }

  function nextMeldStats(prev, matched, roundsUsed, now) {
    var p = prev && typeof prev === "object" ? prev : {};
    var games = Math.max(0, Number(p.games) || 0) + 1;
    var hit = Boolean(matched);
    var rounds = Math.max(0, Number(roundsUsed) || 0);
    var matchedGames = Math.max(0, Number(p.matchedGames) || 0) + (hit ? 1 : 0);
    var currentStreak = hit ? Math.max(0, Number(p.currentStreak) || 0) + 1 : 0;
    var bestStreak = Math.max(Math.max(0, Number(p.bestStreak) || 0), currentStreak);
    var bestRounds = Math.max(0, Number(p.bestRounds) || 0);
    if (hit && rounds > 0 && (!bestRounds || rounds < bestRounds)) bestRounds = rounds;
    return {
      games: games,
      matchedGames: matchedGames,
      bestRounds: bestRounds,
      currentStreak: currentStreak,
      bestStreak: bestStreak,
      lastRounds: rounds,
      lastMatched: hit,
      lastPlayedAt: Number(now) || Date.now()
    };
  }

  function levelOf(score) {
    var s = Math.max(0, Math.min(TOTAL_ROUNDS, Number(score) || 0));
    for (var i = 0; i < LEVELS.length; i += 1) {
      if (s >= LEVELS[i].min && s <= LEVELS[i].max) return LEVELS[i];
    }
    return LEVELS[0];
  }

  function summarizeTopic(rounds) {
    var list = Array.isArray(rounds) ? rounds : [];
    var score = 0;
    var maxCombo = 0;
    var combo = 0;
    var matchedRounds = [];
    list.forEach(function (r) {
      if (r && r.matched) {
        score += 1;
        combo += 1;
        maxCombo = Math.max(maxCombo, combo);
        matchedRounds.push(r.round);
      } else {
        combo = 0;
      }
    });
    return {
      score: score,
      total: TOTAL_ROUNDS,
      level: levelOf(score),
      maxCombo: maxCombo,
      matchedRounds: matchedRounds
    };
  }

  function nextTopicStats(prev, score, now) {
    var p = prev && typeof prev === "object" ? prev : {};
    var s = Math.max(0, Math.min(TOTAL_ROUNDS, Number(score) || 0));
    var currentStreak = s >= 3 ? Math.max(0, Number(p.currentStreak) || 0) + 1 : 0;
    return {
      games: Math.max(0, Number(p.games) || 0) + 1,
      bestScore: Math.max(Math.max(0, Number(p.bestScore) || 0), s),
      currentStreak: currentStreak,
      bestStreak: Math.max(Math.max(0, Number(p.bestStreak) || 0), currentStreak),
      lastScore: s,
      lastPlayedAt: Number(now) || Date.now()
    };
  }

  global.TCXYCore = {
    TOTAL_ROUNDS: TOTAL_ROUNDS,
    MAX_WORD_LEN: MAX_WORD_LEN,
    MELD_MAX_ROUNDS_OPTIONS: MELD_MAX_ROUNDS_OPTIONS,
    MELD_HARD_CAP: MELD_HARD_CAP,
    TOPICS: TOPICS,
    LEVELS: LEVELS,
    normalizeWord: normalizeWord,
    compareWords: compareWords,
    wordLength: wordLength,
    validateWord: validateWord,
    pickTopics: pickTopics,
    normalizeMaxRounds: normalizeMaxRounds,
    summarizeMeld: summarizeMeld,
    nextMeldStats: nextMeldStats,
    levelOf: levelOf,
    summarizeTopic: summarizeTopic,
    nextTopicStats: nextTopicStats
  };
})(window);
