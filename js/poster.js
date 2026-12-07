/* 同词相见 · 复盘图（Canvas 2D）
 * 750 宽动态长图，风格与页面一致：暖米底 + B 站粉 + 白卡。
 * 不依赖任何平台 API，可在浏览器 / Toy WebView 里直接运行。
 */
(function (global) {
  "use strict";

  var W = 750;
  var PAD = 48;
  var ROW_H = 104;
  var MAX_ROWS = 18;
  var HEAD_H = 360;
  var FOOT_H = 200;

  var C = {
    bg: "#FFFBF6",
    card: "#FFFFFF",
    ink: "#2B2B2B",
    soft: "#7B7168",
    hint: "#A99C90",
    line: "#F1E3D4",
    pink: "#FB7299",
    pinkInk: "#C24166",
    pinkTint: "#FFF1F5",
    blueTint: "#EAF6FF",
    green: "#2FAE8A",
    greenTint: "#ECFAF5"
  };

  function roundRect(ctx, x, y, w, h, r) {
    var radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function fitText(ctx, text, maxWidth) {
    var raw = String(text == null ? "" : text);
    if (!raw) return "";
    if (ctx.measureText(raw).width <= maxWidth) return raw;
    var s = raw;
    while (s.length > 1 && ctx.measureText(s + "…").width > maxWidth) s = s.slice(0, -1);
    return s + "…";
  }

  function computeHeight(chain) {
    return HEAD_H + Math.min((chain || []).length, MAX_ROWS) * ROW_H + FOOT_H;
  }

  function draw(canvas, data) {
    var rows = Array.isArray(data.chain) ? data.chain : [];
    var H = computeHeight(rows);
    var dpr = Math.min(2, global.devicePixelRatio || 1);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    var ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);

    // 背景
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, W, H);

    // 顶部粉色装饰
    ctx.fillStyle = C.pink;
    roundRect(ctx, PAD, 50, 86, 8, 4);
    ctx.fill();

    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = C.hint;
    ctx.font = "600 20px 'Noto Sans SC', 'PingFang SC', sans-serif";
    ctx.fillText("MIND MELD · 联想链路复盘", PAD, 96);

    ctx.fillStyle = C.ink;
    ctx.font = "800 54px 'Noto Sans SC', 'PingFang SC', sans-serif";
    ctx.fillText("同词相见", PAD, 164);

    ctx.fillStyle = C.soft;
    ctx.font = "22px 'Noto Sans SC', 'PingFang SC', sans-serif";
    ctx.fillText(data.mode === "topic" ? "五轮主题 · 默契回顾" : "没有题目 · 只有你们的联想", PAD, 200);

    // 结果卡
    var matched = Boolean(data.matched);
    ctx.fillStyle = C.card;
    roundRect(ctx, PAD, 226, W - PAD * 2, 104, 26);
    ctx.fill();
    ctx.strokeStyle = matched ? C.green : C.pink;
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = matched ? C.green : C.ink;
    ctx.font = "800 38px 'Noto Sans SC', 'PingFang SC', sans-serif";
    var resultText = matched
      ? "第 " + data.roundsUsed + " 轮，想到一块了"
      : data.roundsUsed + " 轮，还没撞上";
    ctx.fillText(resultText, PAD + 28, 278);

    ctx.fillStyle = C.soft;
    ctx.font = "21px 'Noto Sans SC', 'PingFang SC', sans-serif";
    ctx.fillText(
      matched ? "轮数越少，联想路径越接近" : "每一轮的失败，都是下一轮的线索",
      PAD + 28,
      312
    );

    // 链路
    var y = HEAD_H;
    var count = Math.min(rows.length, MAX_ROWS);
    for (var i = 0; i < count; i += 1) {
      var item = rows[i] || {};
      var hit = Boolean(item.matched);
      var words = Array.isArray(item.words) ? item.words : ["", ""];

      if (hit) {
        ctx.fillStyle = C.greenTint;
        roundRect(ctx, PAD, y - 6, W - PAD * 2, ROW_H - 12, 20);
        ctx.fill();
        ctx.strokeStyle = C.green;
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (i % 2 === 1) {
        ctx.fillStyle = "rgba(255,255,255,0.6)";
        roundRect(ctx, PAD, y - 6, W - PAD * 2, ROW_H - 12, 20);
        ctx.fill();
      }

      // 轮次
      ctx.beginPath();
      ctx.arc(PAD + 32, y + 40, 23, 0, Math.PI * 2);
      ctx.fillStyle = hit ? C.green : C.pinkTint;
      ctx.fill();
      ctx.fillStyle = hit ? "#FFFFFF" : C.pinkInk;
      ctx.font = "800 21px 'Noto Sans SC', 'PingFang SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(String(item.round || i + 1), PAD + 32, y + 47);
      ctx.textAlign = "left";

      var boxW = 214;
      var boxH = 58;
      var leftX = PAD + 68;
      var rightX = PAD + 380;

      ctx.fillStyle = C.pinkTint;
      roundRect(ctx, leftX, y + 10, boxW, boxH, 15);
      ctx.fill();
      ctx.fillStyle = C.ink;
      ctx.font = "700 27px 'Noto Sans SC', 'PingFang SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(fitText(ctx, words[0] || "超时", boxW - 26), leftX + boxW / 2, y + 49);

      ctx.fillStyle = C.blueTint;
      roundRect(ctx, rightX, y + 10, boxW, boxH, 15);
      ctx.fill();
      ctx.fillStyle = C.ink;
      ctx.fillText(fitText(ctx, words[1] || "超时", boxW - 26), rightX + boxW / 2, y + 49);

      ctx.fillStyle = C.hint;
      ctx.font = "800 26px 'Noto Sans SC', 'PingFang SC', sans-serif";
      ctx.fillText(hit ? "=" : "≠", leftX + boxW + 49, y + 48);

      ctx.font = "24px 'Noto Sans SC', 'PingFang SC', sans-serif";
      ctx.fillText(hit ? "✅" : "💭", W - PAD - 30, y + 48);
      ctx.textAlign = "left";

      y += ROW_H;
    }

    if (rows.length > MAX_ROWS) {
      ctx.fillStyle = C.hint;
      ctx.font = "20px 'Noto Sans SC', 'PingFang SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("… 还有 " + (rows.length - MAX_ROWS) + " 轮", W / 2, y + 22);
      ctx.textAlign = "left";
    }

    // 页脚
    var footY = H - FOOT_H + 36;
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(PAD, footY);
    ctx.lineTo(W - PAD, footY);
    ctx.stroke();

    ctx.fillStyle = C.ink;
    ctx.font = "700 24px 'Noto Sans SC', 'PingFang SC', sans-serif";
    ctx.fillText("同词相见", PAD, footY + 56);
    ctx.fillStyle = C.hint;
    ctx.font = "19px 'Noto Sans SC', 'PingFang SC', sans-serif";
    ctx.fillText("想到同一个词，才算真的遇见", PAD, footY + 90);

    // B 站 Toy 徽标（纯文字，避免依赖图片）
    ctx.textAlign = "right";
    ctx.fillStyle = C.pinkTint;
    roundRect(ctx, W - PAD - 152, footY + 34, 152, 44, 22);
    ctx.fill();
    ctx.fillStyle = C.pink;
    ctx.font = "700 20px 'Noto Sans SC', 'PingFang SC', sans-serif";
    ctx.fillText("B站 Toy · 同词相见", W - PAD - 18, footY + 62);
    ctx.textAlign = "left";

    return { width: W, height: H };
  }

  function toBlob(canvas) {
    return new Promise(function (resolve) {
      if (canvas.toBlob) canvas.toBlob(resolve, "image/png", 1);
      else resolve(null);
    });
  }

  function download(canvas, filename) {
    var url = canvas.toDataURL("image/png");
    var a = document.createElement("a");
    a.href = url;
    a.download = filename || "同词相见-复盘.png";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  global.TCXYPoster = {
    W: W,
    computeHeight: computeHeight,
    draw: draw,
    toBlob: toBlob,
    download: download
  };
})(window);
