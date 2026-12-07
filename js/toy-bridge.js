/* Toy 桥接层：只做能力探测 + 安全调用，未接入 SDK 时整套游戏仍可正常玩。
 *
 * B 站 Toy 的 SDK 命名空间（toy / rank / cloud / user / author / video / share /
 * container / media）在不同版本里方法名可能不同，因此这里不硬编码单一接口：
 *  - 分享：依次尝试 share.shareImage / share.image / share.share；
 *  - 振动：依次尝试 device.vibrate / container.vibrate；
 *  - 全部 try/catch，失败后回退到 Web Share / 浏览器下载 / navigator.vibrate。
 * 接入正式 SDK 后，只需在 ToyBridge.overrides 里补一个明确实现即可。
 */
(function (global) {
  "use strict";

  function toyRoot() {
    return global.toy || global.ToySDK || null;
  }

  function isToy() {
    return !!toyRoot();
  }

  function pick(obj, path) {
    var cur = obj;
    var parts = path.split(".");
    for (var i = 0; i < parts.length; i += 1) {
      if (!cur || typeof cur[parts[i]] !== "function") return null;
      cur = cur[parts[i]];
    }
    return cur || null;
  }

  function vibrate() {
    try {
      var toy = toyRoot();
      var fn = toy && (pick(toy, "device.vibrate") || pick(toy, "container.vibrate"));
      if (fn) {
        fn.call(toy.device || toy.container, 10);
        return;
      }
    } catch (err) {}
    try {
      if (navigator.vibrate) navigator.vibrate(8);
    } catch (err) {}
  }

  function canWebShare(file) {
    try {
      return !!(navigator.canShare && navigator.share && navigator.canShare({ files: [file] }));
    } catch (err) {
      return false;
    }
  }

  /**
   * 分享一张复盘图。返回 {ok, via}；失败时调用方回退到下载。
   * @param {Blob} blob
   * @param {string} title
   * @param {string} filename
   */
  async function shareImage(blob, title, filename) {
    var toy = toyRoot();
    if (toy) {
      var share = toy.share;
      var file = null;
      try {
        file = new File([blob], filename || "同词相见-复盘.png", { type: "image/png" });
      } catch (err) {
        file = null;
      }
      var candidates = [
        ["shareImage", function (fn) { return fn.call(share, { image: blob, title: title }); }],
        ["image", function (fn) { return fn.call(share, { image: blob, title: title }); }],
        ["share", function (fn) { return fn.call(share, { type: "image", image: blob, file: file, title: title }); }]
      ];
      for (var i = 0; i < candidates.length; i += 1) {
        var fn = share && typeof share[candidates[i][0]] === "function" ? share[candidates[i][0]] : null;
        if (!fn) continue;
        try {
          var res = await candidates[i][1](fn);
          if (res !== false) return { ok: true, via: "toy." + candidates[i][0] };
        } catch (err) {}
      }
    }

    if (fileAvailable(blob)) {
      try {
        var f = new File([blob], filename || "同词相见-复盘.png", { type: "image/png" });
        if (canWebShare(f)) {
          await navigator.share({ files: [f], title: title || "同词相见" });
          return { ok: true, via: "web-share" };
        }
      } catch (err) {}
    }
    return { ok: false, via: "none" };
  }

  function fileAvailable(blob) {
    return typeof File === "function" && blob instanceof Blob;
  }

  global.ToyBridge = {
    isToy: isToy,
    vibrate: vibrate,
    shareImage: shareImage,
    overrides: {}
  };
})(window);
