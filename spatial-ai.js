
/*************************************************
 * Mindspace Spatial AI V2.0
 * Roboflow 真實 AI 通訊模組
 *************************************************/

(function () {

  "use strict";

  const CONFIG = {

    APP: "mindspace-spatial",

    VERSION: "2.0.0",

    GAS_URL:
      "https://script.google.com/macros/s/AKfycbw1mvn_3ST6R3RIS0N6C4TZH-HSqTe82okyFkHdoyi2wQuSeJDTf4G_anmZgEDrzc64/exec",

    TIMEOUT: 30000

  };

  let iframe = null;
  let bridgeWindow = null;
  let bridgeOrigin = null;

  let ready = false;
  let authorized = false;
  let password = "";

  let lastLatency = 0;
  let lastApiLatency = 0;

  let usageToday = 0;
  let dailyLimit = 1800;

  let busy = false;

  const pending = new Map();


  /*************************************************
   * 驗證 Google Apps Script 來源
   *************************************************/

  function isGoogleOrigin(origin) {

    try {

      const url = new URL(origin);

      return (
        url.protocol === "https:" &&
        (
          url.hostname === "script.google.com" ||
          url.hostname === "script.googleusercontent.com" ||
          url.hostname.endsWith(
            "-script.googleusercontent.com"
          )
        )
      );

    } catch {

      return false;

    }
  }


  function belongsToBridge(source) {

    if (!iframe || !source) return false;

    try {

      let current = source;

      for (let i = 0; i < 8; i++) {

        if (current === iframe.contentWindow) {

          return true;

        }

        if (current === window) return false;

        const parent = current.parent;

        if (!parent || parent === current) {

          return false;

        }

        current = parent;

      }

    } catch {

      return false;

    }

    return false;

  }


  /*************************************************
   * 接收 GAS 訊息
   *************************************************/

  window.addEventListener(
    "message",
    function (event) {

      const data = event.data;

      if (!data || typeof data !== "object") {

        return;

      }

      if (data.app !== CONFIG.APP) return;

      if (data.version !== CONFIG.VERSION) return;

      if (!isGoogleOrigin(event.origin)) return;

      if (!belongsToBridge(event.source)) return;


      /*********************************************
       * Bridge 準備完成
       *********************************************/

      if (data.type === "ready") {

        if (
          ready &&
          (
            event.source !== bridgeWindow ||
            event.origin !== bridgeOrigin
          )
        ) {

          authorized = false;
          password = "";

        }

        bridgeWindow = event.source;
        bridgeOrigin = event.origin;

        ready = true;

        window.dispatchEvent(
          new CustomEvent(
            "mindspace:spatial-ai-ready"
          )
        );

        return;

      }


      /*********************************************
       * 驗證回傳來源
       *********************************************/

      if (
        event.source !== bridgeWindow ||
        event.origin !== bridgeOrigin
      ) {

        return;

      }

      if (data.type !== "response") return;

      const task = pending.get(data.requestId);

      if (!task) return;

      clearTimeout(task.timer);

      pending.delete(data.requestId);

      if (data.success && data.result) {

        task.resolve(data.result);

      } else if (data.result) {

        task.resolve(data.result);

      } else {

        task.reject(
          new Error(
            data.message || "AI 請求失敗"
          )
        );

      }

    }
  );


  /*************************************************
   * 建立隱藏 GAS iframe
   *************************************************/

  function init() {

    if (iframe) return;

    iframe = document.createElement("iframe");

    iframe.id = "mindspaceSpatialBridge";

    iframe.title = "Mindspace AI Bridge";

    iframe.style.cssText = [
      "position:fixed",
      "width:1px",
      "height:1px",
      "opacity:0",
      "pointer-events:none",
      "border:0",
      "left:-9999px",
      "top:-9999px"
    ].join(";");

    iframe.setAttribute("aria-hidden", "true");

    iframe.tabIndex = -1;

    iframe.src = CONFIG.GAS_URL;

    document.body.appendChild(iframe);

  }


  /*************************************************
   * 等待 Bridge 連線
   *************************************************/

  function waitReady(timeout = 20000) {

    if (ready) return Promise.resolve(true);

    return new Promise((resolve, reject) => {

      const timer = setTimeout(() => {

        cleanup();

        reject(
          new Error("GAS Bridge 連線逾時")
        );

      }, timeout);

      function onReady() {

        cleanup();

        resolve(true);

      }

      function cleanup() {

        clearTimeout(timer);

        window.removeEventListener(
          "mindspace:spatial-ai-ready",
          onReady
        );

      }

      window.addEventListener(
        "mindspace:spatial-ai-ready",
        onReady
      );

      init();

    });

  }


  /*************************************************
   * 發送請求
   *************************************************/

  function request(action, payload) {

    return new Promise((resolve, reject) => {

      if (
        !ready ||
        !bridgeWindow ||
        !bridgeOrigin
      ) {

        reject(
          new Error("AI Bridge 尚未連線")
        );

        return;

      }

      const requestId = crypto.randomUUID();

      const timer = setTimeout(() => {

        pending.delete(requestId);

        reject(
          new Error("AI 請求逾時")
        );

      }, CONFIG.TIMEOUT);

      pending.set(requestId, {

        resolve,

        reject,

        timer

      });

      try {

        bridgeWindow.postMessage({

          app: CONFIG.APP,

          type: "request",

          requestId,

          action,

          payload

        }, bridgeOrigin);

      } catch (error) {

        clearTimeout(timer);

        pending.delete(requestId);

        reject(error);

      }

    });

  }


  /*************************************************
   * 管理員登入
   *************************************************/

  async function authorize(inputPassword) {

    if (
      typeof inputPassword !== "string" ||
      !inputPassword
    ) {

      throw new Error("請輸入管理員密碼");

    }

    if (busy) {

      throw new Error("AI 正在處理請求");

    }

    authorized = false;
    password = "";
    busy = true;

    try {

      await waitReady();

      const result = await request("ping", {

        password: inputPassword

      });

      if (
        result.success !== true ||
        result.provider !== "Roboflow" ||
        result.modelVersion !== 3
      ) {

        throw new Error("AI 存取驗證失敗");

      }

      password = inputPassword;

      authorized = true;

      return result;

    } finally {

      busy = false;

    }

  }


  /*************************************************
   * 真實 Roboflow AI 辨識
   *************************************************/

  async function detect(image) {

    if (!authorized) {

      throw new Error("尚未啟用 AI 辨識");

    }

    if (busy) {

      return {

        success: false,

        busy: true

      };

    }

    if (
      typeof image !== "string" ||
      !image.startsWith("data:image/jpeg;base64,")
    ) {

      throw new Error("需要 JPEG 影像");

    }

    busy = true;

    const startedAt = performance.now();

    try {

      const result = await request("detect", {

        password,

        image

      });

      lastLatency = Math.round(
        performance.now() - startedAt
      );

      if (result.limitReached) {

        logout();

        return result;

      }

      if (result.busy) {

        return result;

      }

      if (
        result.success !== true ||
        result.provider !== "Roboflow" ||
        result.modelVersion !== 3 ||
        !Array.isArray(result.predictions)
      ) {

        throw new Error(
          result.message || "AI 辨識回傳異常"
        );

      }

      lastApiLatency = result.elapsedMs || 0;

      usageToday = result.usageToday || 0;

      dailyLimit = result.dailyLimit || 1800;

      return result;

    } finally {

      busy = false;

    }

  }


  /*************************************************
   * 管理員登出
   *************************************************/

  function logout() {

    authorized = false;

    password = "";

  }


  /*************************************************
   * 取得系統狀態
   *************************************************/

  function getStatus() {

    return {

      ready,

      authorized,

      busy,

      lastLatency,

      lastApiLatency,

      usageToday,

      dailyLimit,

      provider: "Roboflow",

      modelVersion: 3

    };

  }


  /*************************************************
   * 對外提供 API
   *************************************************/

  window.MindspaceSpatialAI = {

    version: CONFIG.VERSION,

    init,

    waitReady,

    authorize,

    detect,

    logout,

    getStatus

  };

})();
