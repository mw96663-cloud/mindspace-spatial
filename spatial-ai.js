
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

OPENAI_TEXT_TIMEOUT: 60000,

OPENAI_IMAGE_TIMEOUT: 240000,
OPENAI_VISION_TIMEOUT: 90000,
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

}, (

  action === "generateImage" ||

action === "editCharacterImage" ||

action === "editEnvironmentImage"
)

  ? CONFIG.OPENAI_IMAGE_TIMEOUT
  : (
action === "observeVision" ||

action === "analyzeAttachment" ||

action === "analyzeEnvironment" ||

action === "analyzeSkillPosition"
    )

    ? CONFIG.OPENAI_VISION_TIMEOUT

    : (

        action === "understand" ||

        action === "openaiCheck"

      )

      ? CONFIG.OPENAI_TEXT_TIMEOUT

      : CONFIG.TIMEOUT

);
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

/*************************************************
 * Mindspace Spatial OpenAI Client V2.3
 *
 * 混合式 AI 陪玩架構
 *
 * 01 真實 OpenAI 連線
 * 02 自由語意理解
 * 03 真實圖片生成
 * 04 獨立請求通道
 * 05 API 使用次數統計
 * 06 重複圖片請求快取
 * 07 保留原有安全授權
 *************************************************/

const imaginationBusy = {

  text: false,

  image: false,

  vision: false

};
/*************************************************
 * STEP 3.7｜OpenAI 額度保護
 *************************************************/

const imaginationQuotaState = {

  textBlockedDate: "",

  imageBlockedDate: "",

  lastError: ""

};

function getImaginationQuotaDate() {

  return new Intl.DateTimeFormat(
    "en-CA",
    {

      timeZone: "Asia/Taipei",

      year: "numeric",

      month: "2-digit",

      day: "2-digit"

    }
  ).format(new Date());

}

function isImaginationQuotaBlocked(channel) {

  const today = getImaginationQuotaDate();

  if (channel === "image") {

    return (
      imaginationQuotaState.imageBlockedDate === today
    );

  }

  return (
    imaginationQuotaState.textBlockedDate === today
  );

}

function rememberImaginationQuotaError(message) {

  const text = String(message || "");

  if (!text.includes("使用額度已達上限")) {

    return;

  }

  const today = getImaginationQuotaDate();

  if (text.includes("OpenAI image")) {

    imaginationQuotaState.imageBlockedDate = today;

  } else if (text.includes("OpenAI text")) {

    imaginationQuotaState.textBlockedDate = today;

  } else {

    return;

  }

  imaginationQuotaState.lastError = text;

  emit("mindspace:openai-quota-blocked", {

    textBlocked:
      isImaginationQuotaBlocked("text"),

    imageBlocked:
      isImaginationQuotaBlocked("image"),

    message: text,

    date: today

  });

}
const imaginationUsage = {

  textRequests: 0,

  imageRequests: 0,

  visionRequests: 0,

  textSuccess: 0,

  imageSuccess: 0,

  visionSuccess: 0,

  cacheHits: 0,

  errors: 0

};
const imaginationImageCache = new Map();

const MAX_IMAGINATION_CACHE = 12;


/*************************************************
 * 01｜清除暫存圖片
 *************************************************/

function clearImaginationCache() {

  imaginationImageCache.clear();

}


/*************************************************
 * 02｜真實 OpenAI 安全請求
 *************************************************/

async function requestImagination(
  action,
  payload,
  channel
) {

  if (!isAuthorized()) {

    throw new Error(
      "請重新登入管理員"
    );

  }
if (isImaginationQuotaBlocked(channel)) {

  throw new Error(

    channel === "image"

      ? "今日 OpenAI image 使用額度已達上限"

      : "今日 OpenAI text 使用額度已達上限"

  );

}
  if (imaginationBusy[channel]) {

    throw new Error(

      channel === "image"

        ? "上一個想像正在生成"

        : "AI 正在理解上一段對話"

    );

  }

  const generation = authGeneration;

  const startedAt = performance.now();

  imaginationBusy[channel] = true;

 if (channel === "image") {

  imaginationUsage.imageRequests++;

} else if (channel === "vision") {

  imaginationUsage.visionRequests++;

} else {

  imaginationUsage.textRequests++;

}

  emit(

    "mindspace:openai-start",

    {

      action: action,

      channel: channel

    }

  );

  try {

    const result = await request(

      action,

      Object.assign(

        {},

        payload,

        {

          token: token

        }

      )

    );

    if (

      generation !== authGeneration ||

      !isAuthorized()

    ) {

      throw new Error(
        "OpenAI 請求已取消"
      );

    }

    if (

      !result ||

      typeof result !== "object"

    ) {

      throw new Error(
        "OpenAI 沒有回傳資料"
      );

    }

    if (result.authRequired === true) {

      clearAuthorization(true);

      throw new Error(
        "授權已失效，請重新登入"
      );

    }

   if (result.success !== true) {

  console.error(
    "[Mindspace OpenAI Backend Result]",
    result
  );

  throw new Error(
    result.message ||
    "OpenAI 請求失敗"
  );

}

    if (result.provider !== "OpenAI") {

      throw new Error(
        "無法驗證 OpenAI 服務來源"
      );

    }

    if (

      !result.responseId &&

      !result.requestId

    ) {

      throw new Error(
        "缺少 OpenAI 回應識別碼"
      );

    }

  if (channel === "image") {

  imaginationUsage.imageSuccess++;

} else if (channel === "vision") {

  imaginationUsage.visionSuccess++;

} else {

  imaginationUsage.textSuccess++;

}

    const detail = {

      action: action,

      channel: channel,

      provider: result.provider,

      model: result.model,

      responseId: result.responseId,

      requestId: result.requestId,

      elapsedMs: Math.round(

        performance.now() - startedAt

      )

    };

    console.info(

      "[Mindspace OpenAI]",

      detail

    );

    emit(

      "mindspace:openai-complete",

      detail

    );

    return result;

  } catch (error) {

    imaginationUsage.errors++;
rememberImaginationQuotaError(

  error.message

);
    console.error(

      "[Mindspace OpenAI]",

      action,

      error.message

    );

    emit(

      "mindspace:openai-error",

      {

        action: action,

        channel: channel,

        message: error.message

      }

    );

    throw error;

  } finally {

    imaginationBusy[channel] = false;

  }

}


/*************************************************
 * 03｜驗證 OpenAI 真實連線
 *************************************************/

/*************************************************
 * OpenAI Vision 真實影像理解
 *************************************************/
/*************************************************
 * STEP 2.3.3
 *
 * OpenAI 智慧造型附著分析
 * V1.0.0
 *
 * 01 真實攝影機影像
 * 02 兒童自由想像
 * 03 保留原始定位
 * 04 AI 自主附著參數
 * 05 OpenAI 來源驗證
 * 06 作品身分驗證
 *************************************************/
/*************************************************
 * STEP 03-A3-3-2
 * 真實 OpenAI 技能位置分析
 *
 * 01 驗證管理員授權
 * 02 驗證兩張比對圖片
 * 03 驗證兒童指定位置
 * 04 保留角色身分及圖片版本
 * 05 呼叫真實 OpenAI Vision
 * 06 驗證回傳位置及來源
 * 07 不使用假定位
 *************************************************/
/*************************************************
 * 技能定位｜等待 Vision 通道
 *************************************************/

async function waitSkillVisionChannel(

  timeout = 100000

) {

  const startedAt = performance.now();

  const generation = authGeneration;

  while (imaginationBusy.vision) {

    if (

      !isAuthorized() ||

      generation !== authGeneration

    ) {

      throw new Error(
        "技能定位等待已取消"
      );

    }

    if (document.hidden) {

      throw new Error(
        "技能定位頁面已離開"
      );

    }

    if (

      performance.now() - startedAt >
        timeout

    ) {

      throw new Error(
        "技能定位等待 Vision 通道逾時"
      );

    }

    await new Promise(function(resolve) {

      setTimeout(resolve, 100);

    });

  }

  if (

    !isAuthorized() ||

    generation !== authGeneration ||

    document.hidden

  ) {

    throw new Error(
      "技能定位請求已取消"
    );

  }

  return true;

}
async function analyzeSkillPosition(

  physicalImage,

  characterImage,

  context = {}

) {

  /***********************************************
   * 01｜管理員授權
   ***********************************************/

  if (!isAuthorized()) {

    throw new Error(

      "請重新登入管理員"

    );

  }

  /***********************************************
   * 02｜驗證比對圖片
   ***********************************************/

  function validImage(image) {

    return (

      typeof image === "string" &&

      image.length <= 8000000 &&

      /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(
        image
      )

    );

  }

  if (

    !validImage(physicalImage) ||

    !validImage(characterImage)

  ) {

    throw new Error(

      "缺少有效的實體積木或數位角色圖片"

    );

  }

  /***********************************************
   * 03｜驗證角色資料
   ***********************************************/

  if (

    !context ||

    typeof context !== "object" ||

    Array.isArray(context) ||

    typeof context.characterId !== "string" ||

    !context.characterId.trim() ||

    context.characterId.length > 100 ||

    !Number.isInteger(

      context.characterRevision

    ) ||

    context.characterRevision < 1 ||

    !Array.isArray(context.positions) ||

    context.positions.length < 1 ||

    context.positions.length > 4

  ) {

    throw new Error(

      "技能定位缺少角色身分或位置資料"

    );

  }

  /***********************************************
   * 04｜建立獨立請求快照
   *
   * 避免等待 AI 時原始資料被修改。
   ***********************************************/

  const snapshot = {

    characterId:

      context.characterId,

    characterRevision:

      context.characterRevision,

    positions:

      context.positions.map(

        function(item) {

          if (

            !item ||

            typeof item.part !== "string" ||

            !item.part.trim() ||

            item.part.length > 100 ||

            !Number.isFinite(item.u) ||

            !Number.isFinite(item.v) ||

            item.u < 0 ||

            item.u > 1 ||

            item.v < 0 ||

            item.v > 1

          ) {

            throw new Error(

              "兒童指定的位置無效"

            );

          }

          return {

            part: item.part.trim(),

            u: item.u,

            v: item.v

          };

        }

      )

  };

  /***********************************************
   * 05｜呼叫真實 OpenAI Vision
   ***********************************************/

  const result = await requestImagination(

    "analyzeSkillPosition",

    {

      physicalImage: physicalImage,

      characterImage: characterImage,

      context: snapshot

    },

    "vision"

  );

  /***********************************************
   * 06｜驗證真實 OpenAI 來源
   ***********************************************/

  if (

    !result ||

    result.success !== true ||

    result.provider !== "OpenAI" ||

    result.verified !== true ||

    result.type !== "SKILL_POSITION" ||

    typeof result.responseId !== "string" ||

    !result.responseId.trim() ||

    typeof result.requestId !== "string" ||

    !result.requestId.trim()

  ) {

    throw new Error(

      "無法驗證真實 OpenAI 技能定位結果"

    );

  }

  /***********************************************
   * 07｜驗證角色及圖片版本
   ***********************************************/

  if (

    result.characterId !==

      snapshot.characterId ||

    result.characterRevision !==

      snapshot.characterRevision

  ) {

    throw new Error(

      "技能定位結果與原始角色版本不一致"

    );

  }

  /***********************************************
   * 08｜驗證回傳的位置數量
   ***********************************************/

  if (

    !Array.isArray(result.positions) ||

    result.positions.length !==

      snapshot.positions.length

  ) {

    throw new Error(

      "OpenAI 回傳的技能位置數量不一致"

    );

  }

  /***********************************************
   * 09｜逐一驗證每個技能部位
   ***********************************************/

  const mapped = snapshot.positions.map(

    function(original, index) {

      const matches = result.positions.filter(

        function(item) {

          return (

            item &&

            item.index === index

          );

        }

      );

      if (matches.length !== 1) {

        throw new Error(

          "技能位置索引不一致"

        );

      }

      const item = matches[0];

      if (

        item.part !== original.part ||

        item.coordinateSpace !==

          "FULL_CHARACTER_PNG"

      ) {

        throw new Error(

          "技能部位或座標系統不一致"

        );

      }

      const found = (

        item.found === true &&

        Number.isFinite(item.u) &&

        Number.isFinite(item.v) &&

        item.u >= 0 &&

        item.u <= 1 &&

        item.v >= 0 &&

        item.v <= 1 &&

        Number.isFinite(item.confidence) &&

        item.confidence >= 0.7 &&

        item.confidence <= 1

      );

      return {

        index: index,

        part: original.part,

        found: found,

        u: found ? item.u : null,

        v: found ? item.v : null,

        confidence:

          Number.isFinite(item.confidence) &&

          item.confidence >= 0 &&

          item.confidence <= 1

            ? item.confidence

            : 0,

        coordinateSpace:

          "FULL_CHARACTER_PNG",

        physicalPosition: {

          u: original.u,

          v: original.v

        },

        reasoning: String(

          item.reasoning || ""

        ).slice(0, 500)

      };

    }

  );

  /***********************************************
   * 10｜確認角色目前仍為相同版本
   ***********************************************/

  const renderer =

    window.MindspaceSpatialCharacter;

  const current = renderer &&

    typeof renderer.getCharacter === "function"

      ? renderer.getCharacter(

          snapshot.characterId

        )

      : null;

  if (

    !current ||

    current.revision !==

      snapshot.characterRevision

  ) {

    throw new Error(

      "角色已改變，不能採用舊的技能位置"

    );

  }

  /***********************************************
   * 11｜建立正式定位結果
   ***********************************************/

  const output = {

    success: true,

    provider: "OpenAI",

    verified: true,

    type: "SKILL_POSITION",

    characterId:

      snapshot.characterId,

    characterRevision:

      snapshot.characterRevision,

    responseId:

      result.responseId,

    requestId:

      result.requestId,

    model:

      result.model || "",

    elapsedMs:

      result.elapsedMs || 0,

    allFound:

      mapped.every(function(item) {

        return item.found === true;

      }),

    positions: mapped,

    completedAt: Date.now()

  };

  /***********************************************
   * 12｜發布定位結果
   *
   * 此階段只回傳位置，
   * 不直接發動技能。
   ***********************************************/

  emit(

    "mindspace:skill-position-analyzed",

    JSON.parse(JSON.stringify(output))

  );

  console.info(

    "[Mindspace Skill Position]",

    output

  );

  return output;

}
async function analyzeAttachment(
  image,
  context = {}
) {

  /***********************************************
   * 01｜授權驗證
   ***********************************************/

  if (!isAuthorized()) {

    throw new Error(

      "請重新登入管理員"

    );

  }


  /***********************************************
   * 02｜影像驗證
   ***********************************************/

  if (

    typeof image !== "string" ||

    image.length > 1500000 ||

    !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image)

  ) {

    throw new Error(

      "智慧附著影像格式錯誤或檔案過大"

    );

  }


  /***********************************************
   * 03｜作品資料驗證
   ***********************************************/

  if (

    !context ||

    !context.attachmentId ||

    !context.roleId ||

    !context.anchor ||

    !context.track

  ) {

    throw new Error(

      "缺少智慧附著分析資料"

    );

  }

  const contextJSON = JSON.stringify(

    context

  );

  if (contextJSON.length > 6000) {

    throw new Error(

      "智慧附著分析資料過長"

    );

  }

  const snapshot = JSON.parse(

    contextJSON

  );


  /***********************************************
   * 04｜真實 OpenAI 分析
   *
   * 沿用原有授權、Bridge 與 Vision 通道。
   ***********************************************/
await waitSkillVisionChannel();

const currentRenderer =
  window.MindspaceSpatialCharacter;

const currentCharacter =

  currentRenderer &&

  typeof currentRenderer.getCharacter ===
    "function"

    ? currentRenderer.getCharacter(
        snapshot.characterId
      )

    : null;

if (

  !currentCharacter ||

  currentCharacter.revision !==
    snapshot.characterRevision

) {

  throw new Error(
    "等待期間角色造型已改變"
  );

}
  const result = await requestImagination(

    "analyzeAttachment",

    {

      image: image,

      context: snapshot

    },

    "vision"

  );


  /***********************************************
   * 05｜OpenAI 來源驗證
   ***********************************************/

  if (

    !result ||

    result.success !== true ||

    result.provider !== "OpenAI" ||

    result.type !== "ATTACHMENT_PLAN" ||

    !result.responseId ||

    !result.requestId

  ) {

    throw new Error(

      "未取得有效的 OpenAI 智慧附著分析"

    );

  }


  /***********************************************
   * 06｜作品身分驗證
   ***********************************************/

  if (

    String(result.attachmentId) !==

      String(snapshot.attachmentId) ||

    String(result.roleId) !==

      String(snapshot.roleId)

  ) {

    throw new Error(

      "AI 回傳的作品身分不一致"

    );

  }


  /***********************************************
   * 07｜保護兒童指定位置
   ***********************************************/

  const originalAnchor = snapshot.anchor;

  const returnedAnchor = result.anchor;

  if (

    !returnedAnchor ||

    String(returnedAnchor.trackId) !==

      String(originalAnchor.trackId) ||

    returnedAnchor.trackBornAt !==

      originalAnchor.trackBornAt ||

    returnedAnchor.cameraSession !==

      originalAnchor.cameraSession ||

    returnedAnchor.u !== originalAnchor.u ||

    returnedAnchor.v !== originalAnchor.v

  ) {

    throw new Error(

      "AI 回傳的定位資料不一致"

    );

  }


  /***********************************************
   * 08｜圖片生成描述驗證
   ***********************************************/

  if (

    typeof result.imagePrompt !== "string" ||

    !result.imagePrompt.trim() ||

    result.imagePrompt.length > 2400

  ) {

    throw new Error(

      "AI 沒有提供有效圖片生成描述"

    );

  }


  /***********************************************
   * 09｜附著參數驗證
   ***********************************************/

  const placement = result.placement;

  if (

    !placement ||

    typeof placement !== "object"

  ) {

    throw new Error(

      "AI 沒有提供智慧附著參數"

    );

  }

  function validNumber(value, min, max) {

    return (

      typeof value === "number" &&

      Number.isFinite(value) &&

      value >= min &&

      value <= max

    );

  }

  if (

    !validNumber(

      placement.pivotU,

      0,

      1

    ) ||

    !validNumber(

      placement.pivotV,

      0,

      1

    ) ||

    !validNumber(

      placement.scale,

      0.1,

      3

    ) ||

    !validNumber(

      placement.rotation,

      -Math.PI * 2,

      Math.PI * 2

    ) ||

    !validNumber(

      placement.opacity,

      0.1,

      1

    ) ||

    !["FRONT", "BEHIND"].includes(

      placement.layer

    )

  ) {

    throw new Error(

      "AI 附著參數超出有效範圍"

    );

  }


  /***********************************************
   * 10｜建立有效分析結果
   ***********************************************/

  const output = {

    success: true,

    provider: "OpenAI",

    type: "ATTACHMENT_PLAN",

    attachmentId: snapshot.attachmentId,

    roleId: snapshot.roleId,

    responseId: result.responseId,

    requestId: result.requestId,

    model: result.model,

    description: result.description || "",

    reasoning: result.reasoning || "",

    imagePrompt: result.imagePrompt.trim(),

    anchor: JSON.parse(

      JSON.stringify(originalAnchor)

    ),

    placement: {

      pivotU: placement.pivotU,

      pivotV: placement.pivotV,

      scale: placement.scale,

      rotation: placement.rotation,

      opacity: placement.opacity,

      layer: placement.layer,

      protectBody:

        placement.layer === "BEHIND",

      source: "OpenAI"

    },

    elapsedMs: result.elapsedMs,

    quota: result.quota

  };


  /***********************************************
   * 11｜真實分析診斷
   ***********************************************/

  console.info(

    "[Mindspace AI] 智慧附著分析完成",

    {

      attachmentId: output.attachmentId,

      roleId: output.roleId,

      provider: output.provider,

      responseId: output.responseId,

      requestId: output.requestId,

      imagePrompt: output.imagePrompt,

      placement: output.placement

    }

  );

  emit(

    "mindspace:attachment-plan-ready",

    output

  );

  return output;

}
/*************************************************
 * STEP 2.6｜OpenAI 真實世界場景分析
 *************************************************/

async function analyzeEnvironment(

  image,

  context = {}

) {

  if (!isAuthorized()) {

    throw new Error("請先登入管理員");

  }

  if (

    typeof image !== "string" ||

    image.length > 1500000 ||

    !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image)

  ) {

    throw new Error("世界影像格式錯誤");

  }

  const contextJSON = JSON.stringify(context);

  if (contextJSON.length > 6000) {

    throw new Error("世界分析資料過長");

  }

  const result = await requestImagination(

    "analyzeEnvironment",

    {

      image: image,

      context: JSON.parse(contextJSON)

    },

    "vision"

  );

  if (

    !result ||

    result.success !== true ||

    result.provider !== "OpenAI" ||

    result.type !== "ENVIRONMENT_LAYOUT" ||

    !result.responseId ||

    !result.requestId ||

    !result.placement ||

    typeof result.imagePrompt !== "string" ||

    !result.imagePrompt.trim()

  ) {

    throw new Error(

      "沒有取得可驗證的 OpenAI 世界配置"

    );

  }

  emit(

    "mindspace:environment-layout-ready",

    {

      provider: result.provider,

      responseId: result.responseId,

      requestId: result.requestId,

      placement: result.placement,

      reasoning: result.reasoning

    }

  );

  return result;

}
async function observeVision(
  image,
  context = {}
) {

  if (

    typeof image !== "string" ||

    image.length > 1500000 ||

    !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image)

  ) {

    throw new Error(
      "Vision 影像格式錯誤或檔案過大"
    );

  }

  const contextJSON = JSON.stringify(
    context || {}
  );

  if (contextJSON.length > 6000) {

    throw new Error(
      "Vision 觀察資訊過長"
    );

  }

  const result = await requestImagination(

    "observeVision",

    {

      image: image,

      context: JSON.parse(contextJSON)

    },

    "vision"

  );

  if (

    !result.observation ||

    typeof result.observation !== "object" ||

    typeof result.observation.hasCreation !== "boolean" ||

    !Array.isArray(result.observation.creations)

  ) {

    throw new Error(
      "OpenAI Vision 未回傳有效觀察結果"
    );

  }

  emit(

    "mindspace:vision-observed",

    {

      provider: result.provider,

      responseId: result.responseId,

      requestId: result.requestId,

      model: result.model,

      observedAt: result.observedAt,

      observation: result.observation

    }

  );

  return result;

}


/*************************************************
 * 手動測試目前攝影機影像
 *
 * 僅供開發階段使用
 * 不會建立第二個攝影機串流
 *************************************************/

async function testVision() {

  if (!isAuthorized()) {

    throw new Error(
      "請先登入管理員"
    );

  }

  const videos = Array.from(

    document.querySelectorAll("video")

  );

  const video = videos.find(

    function(item) {

      return (

        item.srcObject &&

        typeof item.srcObject.getVideoTracks === "function" &&

        item.srcObject.getVideoTracks().some(

          function(track) {

            return track.readyState === "live";

          }

        ) &&

        item.readyState >= 2 &&

        item.videoWidth > 0 &&

        item.videoHeight > 0

      );

    }

  );

  if (!video) {

    throw new Error(
      "找不到正在運作的攝影機，請先啟動鏡頭"
    );

  }

  const canvas =
    document.createElement("canvas");

  const scale = Math.min(

    1,

    960 / Math.max(

      video.videoWidth,

      video.videoHeight

    )

  );

  canvas.width = Math.max(

    1,

    Math.round(video.videoWidth * scale)

  );

  canvas.height = Math.max(

    1,

    Math.round(video.videoHeight * scale)

  );

  const ctx = canvas.getContext("2d");

  if (!ctx) {

    throw new Error(
      "無法建立攝影機影像畫布"
    );

  }

  ctx.drawImage(

    video,

    0,

    0,

    canvas.width,

    canvas.height

  );

  const image = canvas.toDataURL(

    "image/jpeg",

    0.85

  );

  canvas.width = 1;

  canvas.height = 1;

  const result = await observeVision(

    image,

    {

      event: "VISION_MANUAL_TEST",

      instruction:
        "請觀察實際桌面中的 Plus-Plus 積木。"

    }

  );

  console.log(

    "[Mindspace Vision Test]",

    result

  );

  return result;

}

async function openaiCheck() {

  return requestImagination(

    "openaiCheck",

    {},

    "text"

  );

}


/*************************************************
 * 04｜理解兒童自由想像
 *************************************************/
/***********************************************
 * STEP 03-A1｜驗證真實 AI 技能指令
 ***********************************************/

function validateSkillCommand(skill) {

  if (

    !skill ||

    typeof skill !== "object" ||

    Array.isArray(skill)

  ) {

    return false;

  }

  const operations = [

    "CREATE",

    "PLAY",

    "MODIFY",

    "STOP",

    "CLARIFY"

  ];

  if (!operations.includes(skill.operation)) {

    return false;

  }

  if (

    typeof skill.name !== "string" ||

    typeof skill.targetSkill !== "string" ||

    typeof skill.description !== "string" ||

    typeof skill.repeat !== "boolean" ||

    !Array.isArray(skill.effects) ||

    skill.effects.length > 4

  ) {

    return false;

  }

  if (

    skill.operation === "CREATE" &&

    (!skill.name.trim() || !skill.effects.length)

  ) {

    return false;

  }

  if (

    ["PLAY", "MODIFY", "STOP"].includes(

      skill.operation

    ) &&

    !skill.targetSkill.trim()

  ) {

    return false;

  }

  if (

    skill.operation === "MODIFY" &&

    !skill.effects.length

  ) {

    return false;

  }

  const allowedTypes = [

    "PARTICLE",

    "BEAM",

    "TRAIL",

    "AURA",

    "BURST",

    "RAIN",

    "WAVE",

    "MOTION"

  ];

  function inRange(value, min, max) {

    return (

      Number.isFinite(value) &&

      value >= min &&

      value <= max

    );

  }

  return skill.effects.every(function(effect) {

    return Boolean(

      effect &&

      allowedTypes.includes(effect.type) &&

      typeof effect.part === "string" &&

      [

        "LEFT", "RIGHT", "UP",

        "DOWN", "OUTWARD", "FORWARD"

      ].includes(effect.direction) &&

      [

        "CIRCLE", "STAR", "HEART",

        "DIAMOND", "SPARK", "BRICK"

      ].includes(effect.shape) &&

      [

        "FLOAT", "FLY", "JUMP", "SPIN",

        "SHAKE", "TELEPORT", "NONE"

      ].includes(effect.motion) &&

      ["IMMEDIATE", "END"].includes(

        effect.trigger

      ) &&

      Array.isArray(effect.colors) &&

      effect.colors.length >= 1 &&

      effect.colors.length <= 5 &&

      effect.colors.every(function(color) {

        return (

          typeof color === "string" &&

          /^#[0-9A-Fa-f]{6}$/.test(color)

        );

      }) &&

      inRange(effect.duration, 0.5, 15) &&

      inRange(effect.size, 0.1, 3) &&

      inRange(effect.speed, 0.1, 3) &&

      inRange(effect.intensity, 0.1, 1) &&

      Number.isInteger(effect.count) &&

      inRange(effect.count, 1, 80) &&

      inRange(effect.gravity, -1, 1)

    );

  });

}
  
/***********************************************
 * STEP 03-A4
 * OpenAI 世界與技能記憶容量管理
 ***********************************************/

function prepareUnderstandContext(context) {

  const MAX_LENGTH = 6000;

  const data = JSON.parse(
    JSON.stringify(context || {})
  );

  function length() {
    return JSON.stringify(data).length;
  }

  if (length() <= MAX_LENGTH) {
    return data;
  }

  const role = data.activeRole;

  // 優先保留目前角色的身分與最近使用的技能。

  if (
    role &&
    Array.isArray(role.skillMemory)
  ) {

    role.skillMemory.sort(
      function(a, b) {

        return Number(Boolean(b.lastUsed)) -
          Number(Boolean(a.lastUsed));

      }
    );

    role.skillMemory.forEach(
      function(item) {

        item.description = String(
          item.description || ""
        ).slice(0, 40);

      }
    );

  }

  if (length() <= MAX_LENGTH) {
    return data;
  }

  // 精簡非核心世界記憶。

  if (
    data.worldMemory &&
    Array.isArray(data.worldMemory.elements)
  ) {

    while (
      length() > MAX_LENGTH &&
      data.worldMemory.elements.length > 1
    ) {

      data.worldMemory.elements.shift();

    }

  }

  // 精簡對話歷史，保留最近內容。

  const historyKeys = [
    "history",
    "conversationHistory",
    "recentConversation",
    "recentMessages"
  ];

  historyKeys.forEach(function(key) {

    if (!Array.isArray(data[key])) return;

    while (
      length() > MAX_LENGTH &&
      data[key].length > 1
    ) {

      data[key].shift();

    }

  });

  // 優先保留完整技能參數。
  // 不從中間截斷 effects。

  if (
    role &&
    Array.isArray(role.skillMemory)
  ) {

    while (
      length() > MAX_LENGTH &&
      role.skillMemory.length > 1
    ) {

      role.skillMemory.pop();

    }

  }

  if (length() > MAX_LENGTH) {

    throw new Error(
      "世界記憶資料過長，無法安全傳送完整技能資訊"
    );

  }

  return data;

}


/*************************************************
 * STEP 03-B1｜驗證 AI 角色生命特質
 *************************************************/

function validateLifeProfile(profile) {

  if (
    !profile ||
    typeof profile !== "object"
  ) {
    return false;
  }

  function validNumber(value, min, max) {

    return (
      typeof value === "number" &&
      Number.isFinite(value) &&
      value >= min &&
      value <= max
    );

  }

  return Boolean(

    typeof profile.personality === "string" &&

    profile.personality.trim() &&

    profile.personality.length <= 100 &&

    [

      "STATIONARY",
      "WALK",
      "HOP",
      "FLOAT",
      "FLY",
      "SWIM",
      "ROLL"

    ].includes(profile.movementType) &&

    [

      "NONE",
      "BREATH",
      "SWAY",
      "BOB",
      "PULSE"

    ].includes(profile.idleMotion) &&

    validNumber(profile.movementSpeed, 0, 1) &&

    validNumber(profile.energy, 0, 1) &&

    validNumber(profile.autonomy, 0, 1) &&

    validNumber(profile.restInterval, 3, 30)

  );

}


/*************************************************
 * 真實 OpenAI 生命特質分析
 *************************************************/

async function analyzeLifeProfile(description) {

  if (!isAuthorized()) {

    throw new Error("請重新登入管理員");

  }

  const text = String(
    description || ""
  ).trim().slice(-1500);

  if (!text) {

    throw new Error("缺少角色創作描述");

  }

  const result = await requestImagination(

    "understand",

    {

      text: text,

      context: {

        purpose: "CHARACTER_LIFE_PROFILE"

      }

    },

    "text"

  );

  if (

    !result ||

    result.success !== true ||

    result.provider !== "OpenAI" ||

    result.verified !== true ||

    result.type !== "LIFE_PROFILE" ||

    !result.responseId ||

    !result.requestId ||

    !validateLifeProfile(result.lifeProfile)

  ) {

    throw new Error(

      "沒有取得有效的 OpenAI 生命特質"

    );

  }

  const output = {

    ...result.lifeProfile,

    provenance: {

      provider: "OpenAI",

      verified: true,

      responseId: result.responseId,

      requestId: result.requestId,

      model: result.model,

      analyzedAt: Date.now()

    }

  };

  emit(

    "mindspace:life-profile-analyzed",

    output

  );

  console.info(

    "[Mindspace Life Profile] 真實 AI 分析完成",

    output

  );

  return output;

}


async function understand(

  text,

  context = {}

) {

  const utterance = String(

    text || ""

  ).trim();

  if (!utterance) {

    throw new Error(

      "沒有收到語音文字"

    );

  }

  if (utterance.length > 1500) {

    throw new Error(

      "語音文字過長"

    );

  }

  
  const preparedContext =
    prepareUnderstandContext(context);

  const contextJSON = JSON.stringify(
    preparedContext
  );



  if (contextJSON.length > 6000) {

    throw new Error(

      "世界記憶資料過長"

    );

  }

  const result = await requestImagination(

    "understand",

    {

      text: utterance,

      context: JSON.parse(contextJSON)

    },

    "text"

  );

  if (

    !result.command ||

    typeof result.command !== "object"

  ) {

    throw new Error(

      "AI 沒有回傳有效創作指令"

    );

  }

  const allowed = [

    "CHARACTER",

    "ATTACHMENT",

    "ABILITY",

    "ENVIRONMENT",

    "CREATURE",

    "STORY",

    "CONVERSATION"

  ];

  if (!allowed.includes(

    result.command.intent

  )) {

    throw new Error(

      "AI 回傳未知創作類型"

    );

  }

  /*******************************************
   * STEP 03-A1｜真實 AI 技能驗證
   *******************************************/

  if (result.command.intent === "ABILITY") {

    if (

      result.success !== true ||

      result.provider !== "OpenAI" ||

      !result.responseId ||

      !result.requestId

    ) {

      throw new Error(

        "沒有取得可驗證的 OpenAI 技能指令"

      );

    }

    if (!validateSkillCommand(

      result.command.skill

    )) {

      throw new Error(

        "OpenAI 技能資料格式不正確"

      );

    }

    console.log(

      "[Mindspace Skill] 真實 OpenAI 技能理解",

      {

        responseId: result.responseId,

        requestId: result.requestId,

        skill: result.command.skill

      }

    );

  }

  return result;

}


/*************************************************
 * 05｜驗證圖片是否可以正常解碼
 *************************************************/

function validateImaginationImage(dataURL) {

  return new Promise(function(
    resolve,
    reject
  ) {

    if (

      typeof dataURL !== "string" ||

      !dataURL.startsWith(

        "data:image/png;base64,iVBORw0KGgo"

      )

    ) {

      reject(

        new Error(
          "OpenAI 沒有回傳有效 PNG 圖片"
        )

      );

      return;

    }

    const image = new Image();

    image.onload = function() {

      resolve(true);

    };

    image.onerror = function() {

      reject(

        new Error(
          "AI 生成圖片無法解碼"
        )

      );

    };

    image.src = dataURL;

  });

}


/*************************************************
 * 06｜真實 Plus-Plus 圖片生成
 *
 * reuse: true
 * 允許重複使用完全相同的生成結果。
 *
 * 預設 false：
 * 保留每位兒童獨立創作的可能性。
 *************************************************/

async function generateImage(
  prompt,
  kind = "ATTACHMENT",
  options = {}
) {

  if (!isAuthorized()) {

    throw new Error(
      "請重新登入管理員"
    );

  }

  const description = String(

    prompt || ""

  ).trim();

  const imageKind = String(

    kind || "ATTACHMENT"

  ).toUpperCase();

  if (

    !description ||

    description.length > 3000

  ) {

    throw new Error(
      "圖片生成描述不正確"
    );

  }

  const allowed = [

    "ATTACHMENT",

    "CHARACTER",

    "CREATURE",

    "ENVIRONMENT"

  ];

  if (!allowed.includes(imageKind)) {

    throw new Error(
      "不支援的圖片生成類型"
    );

  }

  const cacheKey = JSON.stringify([

    imageKind,

    description

  ]);

  if (

    options.reuse === true &&

    imaginationImageCache.has(cacheKey)

  ) {

    imaginationUsage.cacheHits++;

    return Object.assign(

      {},

      imaginationImageCache.get(cacheKey),

      {

        cached: true,

        newAPIRequest: false

      }

    );

  }

  const generation = authGeneration;

  const result = await requestImagination(

    "generateImage",

    {

      prompt: description,

      kind: imageKind

    },

    "image"

  );

  await validateImaginationImage(

    result.image

  );

  if (

    generation !== authGeneration ||

    !isAuthorized()

  ) {

    throw new Error(
      "圖片生成請求已取消"
    );

  }

  const output = Object.assign(

    {},

    result,

    {

      cached: false,

      newAPIRequest: true

    }

  );

  imaginationImageCache.delete(cacheKey);

  imaginationImageCache.set(

    cacheKey,

    output

  );

  while (

    imaginationImageCache.size >

    MAX_IMAGINATION_CACHE

  ) {

    const firstKey =

      imaginationImageCache.keys().next().value;

    imaginationImageCache.delete(firstKey);

  }

  return output;

}


/*************************************************
 * 07｜取得 AI 使用狀態
 *************************************************/


function getImaginationStatus() {

  return {

    authorized: isAuthorized(),

    textBusy: imaginationBusy.text,

    imageBusy: imaginationBusy.image,

    visionBusy: imaginationBusy.vision,

    textQuotaBlocked:
      isImaginationQuotaBlocked("text"),

    visionQuotaBlocked:
      isImaginationQuotaBlocked("vision"),

    imageQuotaBlocked:
      isImaginationQuotaBlocked("image"),

    quotaError:
      imaginationQuotaState.lastError,

    usage: Object.assign(
      {},
      imaginationUsage
    ),

    cachedImages:
      imaginationImageCache.size

  };

}

/*************************************************
 * 08｜授權失效時清除暫存圖片
 *************************************************/

window.addEventListener(

  "mindspace:spatial-ai-auth-changed",

  function(event) {

    if (

      event.detail &&

      event.detail.authorized === false

    ) {

      clearImaginationCache();

    }

  }

);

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

 /***********************************************
 * STEP 3.2｜真實完整角色圖片編輯
 ***********************************************/

async function editCharacterImage(options = {}) {

  if (!isAuthorized()) {

    throw new Error("請重新登入管理員");

  }

  const scanId = String(

    options.scanId || ""

  ).trim();

  const prompt = String(

    options.prompt || ""

  ).trim();

  const image = options.image;

  const maskedImage = options.maskedImage || null;

  const generation = authGeneration;

  function validReference(value) {

    return (

      typeof value === "string" &&

      value.length <= 8000000 &&

      /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(
        value
      )

    );

  }

  if (!scanId || scanId.length > 100) {

    throw new Error("缺少作品掃描識別碼");

  }

  if (!prompt || prompt.length > 3000) {

    throw new Error("角色創作描述不正確");

  }

  if (!validReference(image)) {

    throw new Error("缺少有效原始作品圖片");

  }

  if (maskedImage && !validReference(maskedImage)) {

    throw new Error("透明遮罩圖片格式不正確");

  }

  let anchor = null;

  if (options.anchor) {

    const u = options.anchor.u;

    const v = options.anchor.v;

    if (

      !Number.isFinite(u) ||

      !Number.isFinite(v) ||

      u < 0 ||

      u > 1 ||

      v < 0 ||

      v > 1

    ) {

      throw new Error("角色指定位置不正確");

    }

    anchor = {

      u: u,

      v: v

    };

  }

  const result = await requestImagination(

    "editCharacterImage",

    {

      scanId: scanId,

      image: image,

      maskedImage: maskedImage,

      prompt: prompt,

      anchor: anchor,

      isRevision: options.isRevision === true

    },

    "image"

  );

  if (

    generation !== authGeneration ||

    !isAuthorized()

  ) {

    throw new Error("角色圖片編輯已取消");

  }

  if (

    !result ||

    result.success !== true ||

    result.provider !== "OpenAI" ||

    result.type !== "CHARACTER_EDIT" ||

    result.scanId !== scanId ||

    result.referenceImageUsed !== true ||

    result.newAPIRequest !== true ||

    result.cached !== false ||

    !result.responseId ||

    !result.requestId

  ) {

    throw new Error("無法驗證完整角色圖片來源");

  }

  await validateImaginationImage(result.image);

  if (

    generation !== authGeneration ||

    !isAuthorized()

  ) {

    throw new Error("角色圖片編輯已取消");

  }

  emit(

    "mindspace:character-image-edited",

    {

      scanId: scanId,

      provider: result.provider,

      responseId: result.responseId,

      requestId: result.requestId,

      referenceCount: result.referenceCount

    }

  );

  return result;

}
  /*************************************************
 * FIX 07-B3
 * Mindspace Spatial Environment Image Edit V1.0.0
 *
 * 01 傳送目前完整背景圖片
 * 02 傳送兒童最新想像指令
 * 03 保留原始世界描述
 * 04 真實 OpenAI 圖片融合
 * 05 不使用快取圖片
 * 06 驗證真實 API 回應
 * 07 保留管理員授權
 * 08 保留圖片使用額度
 * 09 驗證完整背景圖片
 * 10 不影響原有角色及技能
 *************************************************/

async function editEnvironmentImage(options = {}) {

  /***********************************************
   * 01｜驗證管理員授權
   ***********************************************/

  if (!isAuthorized()) {

    throw new Error(

      "請重新登入管理員"

    );

  }


  /***********************************************
   * 02｜取得目前世界資料
   ***********************************************/

  const environmentId = String(

    options.environmentId || ""

  ).trim();

  const prompt = String(

    options.prompt || ""

  ).trim();

  const previousDescription = String(

    options.previousDescription || ""

  ).trim().slice(0, 2000);

  const image = options.image;

  const generation = authGeneration;


  /***********************************************
   * 03｜驗證原始完整背景圖片
   ***********************************************/

  function validEnvironmentReference(value) {

    return (

      typeof value === "string" &&

      value.length <= 12000000 &&

      /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(

        value

      )

    );

  }


  if (

    !environmentId ||

    environmentId.length > 100

  ) {

    throw new Error(

      "缺少目前環境識別碼"

    );

  }


  if (

    !prompt ||

    prompt.length > 3000

  ) {

    throw new Error(

      "環境修改描述不正確"

    );

  }


  if (!validEnvironmentReference(image)) {

    throw new Error(

      "缺少有效的原始完整背景圖片"

    );

  }


  /***********************************************
   * 04｜驗證原始圖片可以正常載入
   ***********************************************/

  await validateImaginationImage(image);


  if (

    generation !== authGeneration ||

    !isAuthorized()

  ) {

    throw new Error(

      "環境圖片編輯已取消"

    );

  }


  /***********************************************
   * 05｜記錄完整背景融合請求
   ***********************************************/

  console.info(

    "[Mindspace Environment Edit] Request",

    {

      environmentId: environmentId,

      prompt: prompt,

      previousDescription: previousDescription,

      referenceImageUsed: true,

      referenceImageLength: image.length,

      provider: "OpenAI",

      action: "editEnvironmentImage"

    }

  );


  /***********************************************
   * 06｜通知環境圖片編輯開始
   ***********************************************/

  emit(

    "mindspace:environment-image-edit-start",

    {

      environmentId: environmentId,

      prompt: prompt

    }

  );


  /***********************************************
   * 07｜發送真實 OpenAI 圖片編輯請求
   *
   * 沿用原有：
   * 管理員授權
   * OpenAI 圖片額度
   * 圖片通道鎖定
   * GAS Bridge
   * 錯誤處理
   ***********************************************/

  const result = await requestImagination(

    "editEnvironmentImage",

    {

      environmentId: environmentId,

      image: image,

      prompt: prompt,

      previousDescription: previousDescription

    },

    "image"

  );


  /***********************************************
   * 08｜確認請求仍然有效
   ***********************************************/

  if (

    generation !== authGeneration ||

    !isAuthorized()

  ) {

    throw new Error(

      "環境圖片編輯已取消"

    );

  }


  /***********************************************
   * 09｜驗證真實 OpenAI 回應
   ***********************************************/

  if (

    !result ||

    result.success !== true ||

    result.provider !== "OpenAI" ||

    result.type !== "ENVIRONMENT_EDIT" ||

    result.kind !== "ENVIRONMENT" ||

    result.environmentId !== environmentId ||

    result.referenceImageUsed !== true ||

    result.referenceCount !== 1 ||

    result.fullBackground !== true ||

    result.backgroundRequested !== "opaque" ||

    result.newAPIRequest !== true ||

    result.cached !== false ||

    !result.responseId ||

    !result.requestId

  ) {

    throw new Error(

      "無法驗證完整環境圖片來源"

    );

  }


  /***********************************************
   * 10｜驗證新生成的完整背景圖片
   ***********************************************/

  if (

    typeof result.image !== "string" ||

    !result.image.startsWith(

      "data:image/png;base64,iVBORw0KGgo"

    )

  ) {

    throw new Error(

      "OpenAI 未回傳有效的完整背景圖片"

    );

  }


  await validateImaginationImage(

    result.image

  );


  /***********************************************
   * 11｜圖片載入後再次確認授權
   ***********************************************/

  if (

    generation !== authGeneration ||

    !isAuthorized()

  ) {

    throw new Error(

      "環境圖片編輯已取消"

    );

  }


  /***********************************************
   * 12｜記錄真實 OpenAI 生成結果
   ***********************************************/

  console.info(

    "[Mindspace Environment Edit] Success",

    {

      environmentId: environmentId,

      provider: result.provider,

      model: result.model,

      responseId: result.responseId,

      requestId: result.requestId,

      referenceImageUsed:

        result.referenceImageUsed,

      referenceCount:

        result.referenceCount,

      fullBackground:

        result.fullBackground,

      newAPIRequest:

        result.newAPIRequest,

      cached:

        result.cached,

      elapsedMs:

        result.elapsedMs

    }

  );


  /***********************************************
   * 13｜通知完整背景生成完成
   ***********************************************/

  emit(

    "mindspace:environment-image-edited",

    {

      environmentId: environmentId,

      provider: result.provider,

      responseId: result.responseId,

      requestId: result.requestId,

      referenceImageUsed: true,

      fullBackground: true,

      elapsedMs: result.elapsedMs

    }

  );


  /***********************************************
   * 14｜回傳新的完整背景圖片
   ***********************************************/

  return result;

}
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

  getStatus: getStatus,

  // OpenAI 功能

openaiCheck: openaiCheck,

understand: understand,
analyzeLifeProfile: analyzeLifeProfile,

validateLifeProfile: validateLifeProfile,
generateImage: generateImage,
editCharacterImage: editCharacterImage,
editEnvironmentImage: editEnvironmentImage,
analyzeAttachment: analyzeAttachment,

analyzeSkillPosition: analyzeSkillPosition,

analyzeEnvironment: analyzeEnvironment,
observeVision: observeVision,

testVision: testVision,

  getImaginationStatus:
    getImaginationStatus,

  clearImaginationCache:
    clearImaginationCache

};



  /***********************************************
   * 28｜初始化 Bridge
   ***********************************************/

  init();

})();
