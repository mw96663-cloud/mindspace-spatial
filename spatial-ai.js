
/*************************************************
 * Mindspace Spatial AI V2.1
 *
 * Roboflow V3 真實積木辨識
 * 24 小時安全授權
 * 自動恢復登入
 * 不顯示授權倒數
 *************************************************/

(function () {

  "use strict";


  /***********************************************
   * 01｜基本設定
   ***********************************************/

  const CONFIG = {

    APP: "mindspace-spatial",

    VERSION: "2.1.0",

    GAS_URL:
      "https://script.google.com/macros/s/AKfycbw1mvn_3ST6R3RIS0N6C4TZH-HSqTe82okyFkHdoyi2wQuSeJDTf4G_anmZgEDrzc64/exec",

    TIMEOUT: 30000,

    READY_TIMEOUT: 20000,

    STORAGE_KEY:
      "mindspace-spatial-authorization-v21",

    PROVIDER: "Roboflow",

    MODEL_VERSION: 3

  };


  /***********************************************
   * 02｜系統狀態
   ***********************************************/

  let iframe = null;

  let bridgeWindow = null;

  let bridgeOrigin = null;

  let ready = false;

  let authorized = false;

  let busy = false;

  let token = null;

  let expiresAt = 0;

  let expiryTimer = null;

  let lastLatency = 0;

  let lastApiLatency = 0;

  let usageToday = 0;

  let dailyLimit = 1800;

  let authGeneration = 0;

  let restorePromise = null;

  const pending = new Map();


  /***********************************************
   * 03｜安全事件通知
   *
   * 不將 Token 或密碼放入事件
   ***********************************************/

  function emit(name, detail = {}) {

    window.dispatchEvent(

      new CustomEvent(name, {

        detail: detail

      })

    );

  }


  /***********************************************
   * 04｜驗證 Google Bridge 來源
   ***********************************************/

  function isGoogleOrigin(origin) {

    try {

      const url = new URL(origin);

      if (url.protocol !== "https:") {

        return false;

      }

      return (

        url.hostname === "script.google.com" ||

        url.hostname ===
          "script.googleusercontent.com" ||

        url.hostname.endsWith(
          "-script.googleusercontent.com"
        )

      );

    } catch (error) {

      return false;

    }

  }


  /***********************************************
   * 05｜確認訊息來自指定 iframe
   ***********************************************/

  function belongsToBridge(source) {

    if (

      !iframe ||

      !iframe.contentWindow ||

      !source

    ) {

      return false;

    }

    try {

      let current = source;

      for (let i = 0; i < 8; i++) {

        if (current === iframe.contentWindow) {

          return true;

        }

        const parent = current.parent;

        if (!parent || parent === current) {

          break;

        }

        current = parent;

      }

    } catch (error) {

      return false;

    }

    return false;

  }


  /***********************************************
   * 06｜接收 GAS Bridge 訊息
   ***********************************************/

  window.addEventListener(

    "message",

    function (event) {

      const data = event.data;

      if (

        !data ||

        typeof data !== "object" ||

        data.app !== CONFIG.APP ||

        data.version !== CONFIG.VERSION ||

        !isGoogleOrigin(event.origin) ||

        !belongsToBridge(event.source)

      ) {

        return;

      }


      /*******************************************
       * Bridge 已準備完成
       *******************************************/

      if (data.type === "ready") {

        const changed =

          bridgeWindow &&

          (

            bridgeWindow !== event.source ||

            bridgeOrigin !== event.origin

          );

        if (changed) {

          clearAuthorization(false);

          rejectPending(
            "GAS Bridge 已重新連線"
          );

        }

        bridgeWindow = event.source;

        bridgeOrigin = event.origin;

        ready = true;

        emit("mindspace:spatial-ai-ready", {

          ready: true

        });

        return;

      }


      /*******************************************
       * 接收後端回傳
       *******************************************/

      if (data.type !== "response") {

        return;

      }

      if (

        event.source !== bridgeWindow ||

        event.origin !== bridgeOrigin

      ) {

        return;

      }

      const item = pending.get(

        data.requestId

      );

      if (!item) return;

      clearTimeout(item.timer);

      pending.delete(data.requestId);

      if (

        data.result &&

        typeof data.result === "object"

      ) {

        item.resolve(data.result);

        return;

      }

      item.reject(

        new Error(

          data.message ||

          "AI 後端回傳資料異常"

        )

      );

    }

  );


  /***********************************************
   * 07｜取消等待中的請求
   ***********************************************/

  function rejectPending(message) {

    pending.forEach(function (item) {

      clearTimeout(item.timer);

      item.reject(

        new Error(message)

      );

    });

    pending.clear();

  }


  /***********************************************
   * 08｜建立隱藏 GAS Bridge iframe
   ***********************************************/

  function init() {

    if (iframe) return iframe;

    if (!document.body) {

      document.addEventListener(

        "DOMContentLoaded",

        init,

        { once: true }

      );

      return null;

    }

    iframe = document.createElement("iframe");

    iframe.id = "mindspace-spatial-ai-bridge";

    iframe.src = CONFIG.GAS_URL;

    iframe.title = "Mindspace Spatial AI Bridge";

    iframe.setAttribute(

      "aria-hidden",

      "true"

    );

    iframe.tabIndex = -1;

    Object.assign(iframe.style, {

      position: "fixed",

      width: "1px",

      height: "1px",

      left: "-9999px",

      top: "-9999px",

      border: "0",

      opacity: "0",

      pointerEvents: "none"

    });

    document.body.appendChild(iframe);

    return iframe;

  }


  /***********************************************
   * 09｜等待 Bridge 連線
   ***********************************************/

  function waitReady(

    timeout = CONFIG.READY_TIMEOUT

  ) {

    if (

      ready &&

      bridgeWindow &&

      bridgeOrigin

    ) {

      return Promise.resolve(true);

    }

    return new Promise(function (

      resolve,

      reject

    ) {

      let timer = null;

      function cleanup() {

        clearTimeout(timer);

        window.removeEventListener(

          "mindspace:spatial-ai-ready",

          onReady

        );

      }

      function onReady() {

        cleanup();

        resolve(true);

      }

      window.addEventListener(

        "mindspace:spatial-ai-ready",

        onReady

      );

      timer = setTimeout(function () {

        cleanup();

        reject(

          new Error(

            "GAS Bridge 連線逾時"

          )

        );

      }, timeout);

      init();

      if (

        ready &&

        bridgeWindow &&

        bridgeOrigin

      ) {

        onReady();

      }

    });

  }


  /***********************************************
   * 10｜發送 GAS 請求
   ***********************************************/

  async function request(action, payload = {}) {

    await waitReady();

    return new Promise(function (

      resolve,

      reject

    ) {

      const requestId = crypto.randomUUID();

      const timer = setTimeout(function () {

        pending.delete(requestId);

        reject(

          new Error("AI 請求逾時")

        );

      }, CONFIG.TIMEOUT);

      pending.set(requestId, {

        resolve: resolve,

        reject: reject,

        timer: timer

      });

      try {

        bridgeWindow.postMessage(

          {

            app: CONFIG.APP,

            version: CONFIG.VERSION,

            type: "request",

            requestId: requestId,

            action: action,

            payload: payload

          },

          bridgeOrigin

        );

      } catch (error) {

        clearTimeout(timer);

        pending.delete(requestId);

        reject(error);

      }

    });

  }


  /***********************************************
   * 11｜驗證後端 AI 資料
   ***********************************************/

  function validProvider(result) {

    return Boolean(

      result &&

      result.success === true &&

      result.provider === CONFIG.PROVIDER &&

      result.modelVersion ===
        CONFIG.MODEL_VERSION &&

      result.version === CONFIG.VERSION

    );

  }


  /***********************************************
   * 12｜讀取瀏覽器授權
   *
   * 只保存 Token，不保存密碼
   ***********************************************/

  function readStoredAuthorization() {

    try {

      const raw = localStorage.getItem(

        CONFIG.STORAGE_KEY

      );

      if (!raw) return null;

      const data = JSON.parse(raw);

      if (

        !data ||

        typeof data.token !== "string" ||

        !data.token ||

        data.token.length > 2048 ||

        !Number.isFinite(data.expiresAt) ||

        Date.now() >= data.expiresAt

      ) {

        removeStoredAuthorization();

        return null;

      }

      return data;

    } catch (error) {

      return null;

    }

  }


  /***********************************************
   * 13｜保存安全授權
   ***********************************************/

  function saveAuthorization() {

    try {

      localStorage.setItem(

        CONFIG.STORAGE_KEY,

        JSON.stringify({

          token: token,

          expiresAt: expiresAt

        })

      );

      return true;

    } catch (error) {

      console.warn(

        "Mindspace 無法保存瀏覽器授權"

      );

      return false;

    }

  }


  /***********************************************
   * 14｜移除瀏覽器授權
   ***********************************************/

  function removeStoredAuthorization() {

    try {

      localStorage.removeItem(

        CONFIG.STORAGE_KEY

      );

    } catch (error) {

      // 瀏覽器儲存功能可能受到限制

    }

  }


  /***********************************************
   * 15｜內部授權到期管理
   *
   * 不產生任何倒數計時字幕
   ***********************************************/

  function scheduleExpiration() {

    clearTimeout(expiryTimer);

    expiryTimer = null;

    if (!authorized || !expiresAt) {

      return;

    }

    const remaining =

      expiresAt - Date.now();

    if (remaining <= 0) {

      clearAuthorization(true);

      return;

    }

    expiryTimer = setTimeout(

      function () {

        if (Date.now() >= expiresAt) {

          clearAuthorization(true);

        } else {

          scheduleExpiration();

        }

      },

      remaining

    );

  }


  /***********************************************
   * 16｜清除目前授權
   ***********************************************/

  function clearAuthorization(

    removeStored = true

  ) {

    authGeneration++;

    authorized = false;

    token = null;

    expiresAt = 0;

    clearTimeout(expiryTimer);

    expiryTimer = null;

    if (removeStored) {

      removeStoredAuthorization();

    }

    emit(

      "mindspace:spatial-ai-auth-changed",

      {

        authorized: false

      }

    );

  }


  /***********************************************
   * 17｜啟用已驗證的授權
   ***********************************************/

  function applyAuthorization(

    newToken,

    newExpiresAt

  ) {

    if (

      typeof newToken !== "string" ||

      !newToken ||

      newToken.length > 2048 ||

      !Number.isFinite(newExpiresAt) ||

      newExpiresAt <= Date.now()

    ) {

      throw new Error(

        "AI 授權資料異常"

      );

    }

    token = newToken;

    expiresAt = newExpiresAt;

    authorized = true;

    const persisted = saveAuthorization();

    scheduleExpiration();

    emit(

      "mindspace:spatial-ai-auth-changed",

      {

        authorized: true,

        persisted: persisted

      }

    );

    return persisted;

  }


  /***********************************************
   * 18｜首次輸入管理員密碼
   ***********************************************/

  async function authorize(inputPassword) {

    if (busy) {

      throw new Error(

        "上一筆請求尚未完成"

      );

    }

    if (

      typeof inputPassword !== "string" ||

      !inputPassword ||

      inputPassword.length > 512

    ) {

      throw new Error(

        "請輸入管理員密碼"

      );

    }

    busy = true;

    clearAuthorization(true);

    const generation = authGeneration;

    try {

      const result = await request(

        "ping",

        {

          password: inputPassword

        }

      );

      if (generation !== authGeneration) {

        throw new Error(

          "登入請求已取消"

        );

      }

      if (!validProvider(result)) {

        throw new Error(

          result.message ||

          "管理員登入失敗"

        );

      }

      const persisted = applyAuthorization(

        result.token,

        result.expiresAt

      );

      return {

        success: true,

        provider: result.provider,

        version: CONFIG.VERSION,

        modelVersion: result.modelVersion,

        authorized: true,

        persisted: persisted

      };

    } finally {

      inputPassword = "";

      busy = false;

    }

  }


  /***********************************************
   * 19｜自動恢復既有授權
   *
   * 每次重新開啟網頁時
   * 向 GAS 驗證原本的 Token
   *
   * 不會延長授權期限
   ***********************************************/

  function restoreAuthorization() {

    if (restorePromise) {

      return restorePromise;

    }

    if (

      authorized &&

      token &&

      Date.now() < expiresAt

    ) {

      return Promise.resolve({

        success: true,

        authorized: true,

        provider: CONFIG.PROVIDER,

        modelVersion: CONFIG.MODEL_VERSION

      });

    }

    if (busy) {

      return Promise.resolve({

        success: false,

        busy: true,

        message: "上一筆請求尚未完成"

      });

    }

    restorePromise =

      performRestoreAuthorization()

        .finally(function () {

          restorePromise = null;

        });

    return restorePromise;

  }


  async function performRestoreAuthorization() {

    const stored = readStoredAuthorization();

    if (!stored) {

      return {

        success: false,

        authRequired: true

      };

    }

    busy = true;

    const generation = authGeneration;

    try {

      const result = await request(

        "resume",

        {

          token: stored.token

        }

      );

      if (generation !== authGeneration) {

        return {

          success: false,

          cancelled: true

        };

      }

      if (result.authRequired) {

        clearAuthorization(true);

        return {

          success: false,

          authRequired: true

        };

      }

      if (!validProvider(result)) {

        return {

          success: false,

          message:

            result.message ||

            "無法恢復 AI 授權"

        };

      }

      const persisted = applyAuthorization(

        stored.token,

        result.expiresAt

      );

      return {

        success: true,

        authorized: true,

        provider: result.provider,

        modelVersion: result.modelVersion,

        version: CONFIG.VERSION,

        persisted: persisted

      };

    } catch (error) {

      // 暫時性網路錯誤不刪除有效 Token

      return {

        success: false,

        message: error.message

      };

    } finally {

      busy = false;

    }

  }


  /***********************************************
   * 20｜檢查授權是否仍有效
   ***********************************************/

  function isAuthorized() {

    if (

      authorized &&

      Date.now() >= expiresAt

    ) {

      clearAuthorization(true);

    }

    return Boolean(

      authorized && token

    );

  }


  /***********************************************
   * 21｜真實 Roboflow V3 積木辨識
   ***********************************************/

  async function detect(image) {

    if (!isAuthorized()) {

      throw new Error(

        "請重新登入管理員"

      );

    }

    if (busy) {

      return {

        success: false,

        busy: true,

        message: "上一筆辨識尚未完成"

      };

    }

    if (

      typeof image !== "string" ||

      !image.startsWith(

        "data:image/jpeg;base64,"

      ) ||

      image.length > 1500000

    ) {

      throw new Error(

        "影像格式錯誤或檔案過大"

      );

    }

    busy = true;

    const generation = authGeneration;

    const startTime = performance.now();

    try {

      const result = await request(

        "detect",

        {

          token: token,

          image: image

        }

      );

      lastLatency = Math.round(

        performance.now() - startTime

      );

      if (generation !== authGeneration) {

        return {

          success: false,

          cancelled: true,

          message: "辨識請求已取消"

        };

      }

      if (result.authRequired) {

        clearAuthorization(true);

        return {

          success: false,

          authRequired: true,

          message: "請重新登入管理員"

        };

      }

      if (

        Number.isFinite(result.usageToday)

      ) {

        usageToday = result.usageToday;

      }

      if (

        Number.isFinite(result.dailyLimit)

      ) {

        dailyLimit = result.dailyLimit;

      }

      if (result.limitReached) {

        emit(

          "mindspace:spatial-ai-limit",

          {

            usageToday: usageToday,

            dailyLimit: dailyLimit

          }

        );

        return result;

      }

      if (result.busy) {

        return result;

      }

      if (!validProvider(result)) {

        throw new Error(

          result.message ||

          "AI 辨識失敗"

        );

      }

      if (

        !Array.isArray(result.predictions)

      ) {

        throw new Error(

          "Roboflow 辨識資料格式異常"

        );

      }

      lastApiLatency = Number(

        result.elapsedMs || 0

      );

      emit(

        "mindspace:spatial-ai-detected",

        {

          count: result.predictions.length,

          latency: lastLatency,

          apiLatency: lastApiLatency,

          usageToday: usageToday,

          dailyLimit: dailyLimit

        }

      );

      return {

        ...result,

        totalLatencyMs: lastLatency,

        latencyMs: lastLatency

      };

    } finally {

      busy = false;

    }

  }


  /***********************************************
   * 22｜管理員主動登出
   *
   * 僅在明確登出時呼叫
   * 停止攝影機不應呼叫此函式
   ***********************************************/

  function logout() {

    clearAuthorization(true);

    return {

      success: true,

      authorized: false

    };

  }


  /***********************************************
   * 23｜取得系統狀態
   *
   * 不回傳 Token 或原始密碼
   * 不提供倒數顯示資料
   ***********************************************/

  function getStatus() {

    return {

      ready: ready,

      authorized: isAuthorized(),

      busy: busy,

      provider: CONFIG.PROVIDER,

      version: CONFIG.VERSION,

      modelVersion: CONFIG.MODEL_VERSION,

      lastLatency: lastLatency,

      lastApiLatency: lastApiLatency,

      usageToday: usageToday,

      dailyLimit: dailyLimit

    };

  }


  /***********************************************
   * 24｜重新進入網頁時檢查授權
   ***********************************************/

  document.addEventListener(

    "visibilitychange",

    function () {

      if (!document.hidden) {

        isAuthorized();

      }

    }

  );


  /***********************************************
   * 25｜同步同瀏覽器的授權狀態
   ***********************************************/

  window.addEventListener(

    "storage",

    function (event) {

      if (

        event.key !== CONFIG.STORAGE_KEY &&

        event.key !== null

      ) {

        return;

      }

      const stored =

        readStoredAuthorization();

      if (!stored) {

        clearAuthorization(false);

        return;

      }

      if (

        authorized &&

        token === stored.token &&

        expiresAt === stored.expiresAt

      ) {

        return;

      }

      clearAuthorization(false);

      emit(

        "mindspace:spatial-ai-restore-needed"

      );

    }

  );


  /***********************************************
   * 26｜頁面關閉
   *
   * 保留瀏覽器授權
   * 不自動登出
   ***********************************************/

  window.addEventListener(

    "pagehide",

    function () {

      rejectPending(

        "網頁已關閉"

      );

    }

  );


  /***********************************************
   * 27｜公開 Mindspace AI 功能
   ***********************************************/

  window.MindspaceSpatialAI = {

    version: CONFIG.VERSION,

    init: init,

    waitReady: waitReady,

    authorize: authorize,

    restoreAuthorization:

      restoreAuthorization,

    resume:

      restoreAuthorization,

    isAuthorized: isAuthorized,

    detect: detect,

    logout: logout,

    getStatus: getStatus

  };


  /***********************************************
   * 28｜初始化 Bridge
   ***********************************************/

  init();

})();
