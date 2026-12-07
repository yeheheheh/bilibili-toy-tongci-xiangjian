/* 同词相见 · 联机客户端
 * 后端只有一个 HTTP 端口，用短轮询同步房间状态（B站 Toy 无 WebSocket）。
 * 托管平台如果要求访问参数（例如分享链接里的 sharecode），会自动带到每个请求上。
 */
(function (global) {
  "use strict";

  var cfg = global.TCXY_CONFIG || {};
  var BASE = String(cfg.apiBase || "").replace(/\/+$/, "");
  var SHARE = "";

  try {
    var params = new URLSearchParams(global.location.search);
    SHARE = String(cfg.sharecode || params.get("sharecode") || "");
  } catch (err) {
    SHARE = String(cfg.sharecode || "");
  }

  function endpoint(path) {
    if (!SHARE) return BASE + path;
    return BASE + path + (path.indexOf("?") >= 0 ? "&" : "?") + "sharecode=" + encodeURIComponent(SHARE);
  }

  function request(path, options) {
    var opts = options || {};
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 10000) : null;

    return fetch(endpoint(path), {
      method: opts.method || "GET",
      headers: opts.body ? { "Content-Type": "application/json" } : undefined,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: controller ? controller.signal : undefined,
      cache: "no-store"
    })
      .then(function (res) {
        return res.json().catch(function () { return { ok: false, error: "服务返回异常" }; });
      })
      .catch(function () {
        return { ok: false, error: "连不上服务器，检查一下网络" };
      })
      .then(function (data) {
        if (timer) clearTimeout(timer);
        return data;
      });
  }

  global.TCXYNet = {
    base: BASE,
    sharecode: SHARE,
    url: endpoint,
    createRoom: function (payload) { return request("/api/room", { method: "POST", body: payload }); },
    joinRoom: function (payload) { return request("/api/room/join", { method: "POST", body: payload }); },
    state: function (code, pid) {
      return request("/api/room/state?code=" + encodeURIComponent(code) + "&pid=" + encodeURIComponent(pid));
    },
    answer: function (payload) { return request("/api/room/answer", { method: "POST", body: payload }); },
    next: function (payload) { return request("/api/room/next", { method: "POST", body: payload }); },
    leave: function (payload) { return request("/api/room/leave", { method: "POST", body: payload }); },
    match: function (payload) { return request("/api/match", { method: "POST", body: payload }); },
    matchLeave: function (payload) { return request("/api/match/leave", { method: "POST", body: payload }); }
  };
})(window);
