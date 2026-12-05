
/*************************************************
 * Mindspace Spatial Debug V1.0.0
 *
 * STEP 2.1.2 暫時性測試工具
 *
 * 01 平板即時診斷
 * 02 MediaPipe 手部狀態
 * 03 Roboflow 積木追蹤狀態
 * 04 Anchor 配對狀態
 * 05 保留最後一次成功定位
 * 06 複製測試結果
 * 07 保留最近測試紀錄
 * 08 全螢幕自動隱藏
 *
 * 不修改原本辨識系統。
 * 測試完成後可以獨立移除。
 *************************************************/

(function () {

  "use strict";

  const CONFIG = {

    VERSION: "1.0.0",

    UPDATE_INTERVAL: 200,

    MAX_HISTORY: 30

  };

  if (window.MindspaceSpatialDebug) return;

  let timer = null;

  let lastAnchor = null;

  let lastSnapshot = null;

  let lastStatus = "";

  let lastMatchCount = 0;

  let history = [];

  /***********************************************
   * 01｜基本工具
   ***********************************************/

  function getAI() {

    return window.MindspaceSpatialAI;

  }

  function authorized() {

    const ai = getAI();

    return Boolean(

      ai && ai.isAuthorized()

    );

  }

  function readStatus(moduleName) {

    const module = window[moduleName];

    if (

      !module ||

      typeof module.getStatus !== "function"

    ) {

      return {

        available: false

      };

    }

    try {

      return module.getStatus();

    } catch (error) {

      return {

        available: true,

        lastError: error.message

      };

    }

  }

  function clone(value) {

    return JSON.parse(JSON.stringify(value));

  }

  function formatNumber(value) {

    return Number.isFinite(value)

      ? value.toFixed(3)

      : "--";

  }

  /***********************************************
   * 02｜建立診斷面板樣式
   ***********************************************/

  const style = document.createElement("style");

  style.id = "spatialDebugStyle";

  style.textContent = `

    #spatialDebugPanel {

      margin: 16px 20px;

      padding: 16px;

      border: 1px solid #40535d;

      border-radius: 14px;

      background: #172a32;

      color: #ffffff;

      font-family: Arial, sans-serif;

    }

    #spatialDebugPanel[hidden] {

      display: none !important;

    }

    #spatialDebugPanel summary {

      cursor: pointer;

      font-size: 16px;

      font-weight: bold;

      padding: 6px 0;

    }

    #spatialDebugPanel .sd-grid {

      display: grid;

      grid-template-columns:

        repeat(auto-fit, minmax(100px, 1fr));

      gap: 8px;

      margin: 12px 0;

    }

    #spatialDebugPanel .sd-cell {

      background: #263943;

      padding: 12px 8px;

      border-radius: 8px;

      text-align: center;

    }

    #spatialDebugPanel .sd-cell span {

      display: block;

      color: #a9bdc7;

      font-size: 12px;

      margin-bottom: 6px;

    }

    #spatialDebugPanel .sd-cell strong {

      font-size: 22px;

      color: #f5dba7;

    }

    #spatialDebugPanel .sd-status {

      font-size: 24px;

      font-weight: bold;

      overflow-wrap: anywhere;

      margin: 8px 0;

    }

    #spatialDebugPanel pre {

      background: #0d1c23;

      padding: 12px;

      border-radius: 8px;

      font-size: 12px;

      line-height: 1.6;

      white-space: pre-wrap;

      overflow-wrap: anywhere;

      max-height: 280px;

      overflow: auto;

      color: #d5e5eb;

    }

    #spatialDebugPanel .sd-buttons {

      display: flex;

      flex-wrap: wrap;

      gap: 8px;

      margin: 12px 0;

    }

    #spatialDebugPanel textarea {

      width: 100%;

      min-height: 180px;

      padding: 10px;

      background: #0d1c23;

      color: white;

      border: 1px solid #52636d;

      border-radius: 8px;

      font-size: 13px;

    }

  `;

  document.head.appendChild(style);

  /***********************************************
   * 03｜建立診斷面板
   ***********************************************/

  const panel = document.createElement("details");

  panel.id = "spatialDebugPanel";

  panel.hidden = true;

  panel.open = true;

  panel.innerHTML = `

    <summary>

      MINDSPACE｜暫時性測試診斷

    </summary>

    <p>

      STEP 2.1.2｜指尖與積木配對

    </p>

    <div id="sdCamera">

      攝影機：等待啟動

    </div>

    <p style="margin-bottom:4px;">

      目前配對狀態

    </p>

    <div id="sdStatus" class="sd-status">

      WAITING

    </div>

    <div id="sdDescription"

         style="color:#a9bdc7;font-size:13px;">

      等待辨識模組

    </div>

    <div class="sd-grid">

      <div class="sd-cell">

        <span>手部數量</span>

        <strong id="sdHands">0</strong>

      </div>

      <div class="sd-cell">

        <span>指向數量</span>

        <strong id="sdPointing">0</strong>

      </div>

      <div class="sd-cell">

        <span>積木數量</span>

        <strong id="sdTracks">0</strong>

      </div>

      <div class="sd-cell">

        <span>成功次數</span>

        <strong id="sdMatches">0</strong>

      </div>

      <div class="sd-cell">

        <span>目前 U</span>

        <strong id="sdU">--</strong>

      </div>

      <div class="sd-cell">

        <span>目前 V</span>

        <strong id="sdV">--</strong>

      </div>

    </div>

    <div id="sdDwell">

      停留時間：0 ms

    </div>

    <div id="sdError"

         style="color:#ffaaaa;margin-top:8px;">

    </div>

    <h4>最後一次成功定位</h4>

    <pre id="sdLastAnchor">尚未成功配對</pre>

    <div class="sd-buttons">

      <button id="sdCopy" type="button">

        複製測試結果

      </button>

      <button id="sdClear" type="button">

        清除紀錄

      </button>

    </div>

    <p id="sdMessage"></p>

    <textarea

      id="sdCopyFallback"

      readonly

      hidden

    ></textarea>

    <details>

      <summary style="font-size:13px;">

        最近測試紀錄

      </summary>

      <pre id="sdHistory">尚無紀錄</pre>

    </details>

    <details>

      <summary style="font-size:13px;">

        完整模組診斷

      </summary>

      <pre id="sdFullStatus">等待資料</pre>

    </details>

  `;

  const stage = document.getElementById("stage");

  if (stage) {

    stage.insertAdjacentElement(

      "afterend",

      panel

    );

  } else {

    document.body.appendChild(panel);

  }

  function element(id) {

    return panel.querySelector("#" + id);

  }

  function setText(id, value) {

    const node = element(id);

    if (!node) return;

    const text = String(value);

    if (node.textContent !== text) {

      node.textContent = text;

    }

  }

  /***********************************************
   * 04｜狀態中文說明
   ***********************************************/

  const STATUS_TEXT = {

    WAITING_CAMERA:

      "等待攝影機或辨識模組啟動",

    WAITING_TRACKER:

      "等待有效積木追蹤資料",

    NO_HAND:

      "目前沒有辨識到手部",

    NOT_POINTING:

      "已辨識手部，但不是食指指向姿勢",

    NO_CREATION:

      "目前沒有符合配對條件的積木",

    NO_MATCH:

      "食指沒有指向有效積木作品",

    OUTSIDE_CREATION:

      "指尖位於作品邊界外",

    AMBIGUOUS_HAND:

      "有多隻手同時指向，無法確定",

    AMBIGUOUS_TRACK:

      "有多個重疊作品，無法確定",

    CREATION_MOVING:

      "積木正在移動，請暫時停下",

    HOLDING:

      "正在確認指尖穩定停留",

    MATCHED:

      "指尖與積木配對成功！",

    STALE_HAND:

      "手部辨識資料已過期",

    ERROR:

      "定位模組發生錯誤",

    STOPPED:

      "定位模組已停止",

    PAGE_HIDDEN:

      "網頁暫時隱藏",

    AUTH_REQUIRED:

      "等待 AI 授權",

    CLEARED:

      "定位資料已清除"

  };

  /***********************************************
   * 05｜保留測試紀錄
   ***********************************************/

  function addHistory(status, detail) {

    history.push({

      time: new Date().toLocaleTimeString(),

      status: status,

      detail: detail || null

    });

    if (history.length > CONFIG.MAX_HISTORY) {

      history = history.slice(

        -CONFIG.MAX_HISTORY

      );

    }

  }

  function onAnchorReady(event) {

    if (!authorized()) return;

    if (!event.detail) return;

    lastAnchor = clone(event.detail);

    addHistory(

      "ANCHOR_READY",

      lastAnchor

    );

  }

  window.addEventListener(

    "mindspace:anchor-ready",

    onAnchorReady

  );

  /***********************************************
   * 06｜取得各模組狀態
   ***********************************************/

  function collectSnapshot() {

    const video = document.getElementById("video");

    const anchor = readStatus(

      "MindspaceSpatialAnchor"

    );

    const hand = readStatus(

      "MindspaceSpatialHand"

    );

    const tracker = readStatus(

      "MindspaceSpatialTracker"

    );

    const world = readStatus(

      "MindspaceSpatialWorld"

    );

    const observer = readStatus(

      "MindspaceSpatialObserver"

    );

    const voice = readStatus(

      "MindspaceSpatialVoice"

    );

    const ai = getAI();

    let imagination = null;

    try {

      if (

        ai &&

        typeof ai.getImaginationStatus === "function"

      ) {

        const status = ai.getImaginationStatus();

        imagination = {

          authorized: status.authorized,

          textBusy: status.textBusy,

          visionBusy: status.visionBusy,

          imageBusy: status.imageBusy,

          usage: status.usage

        };

      }

    } catch (error) {

      imagination = {

        lastError: error.message

      };

    }

    return {

      debugVersion: CONFIG.VERSION,

      time: new Date().toISOString(),

      camera: {

        running: Boolean(world.running),

        width: video ? video.videoWidth : 0,

        height: video ? video.videoHeight : 0

      },

      anchor: anchor,

      hand: {

        running: hand.running,

        ready: hand.ready,

        handCount: hand.handCount,

        fps: hand.fps,

        delegate: hand.delegate,

        inferenceMs: hand.inferenceMs,

        lastError: hand.lastError

      },

      tracker: {

        running: tracker.running,

        lastWorkerFrame: tracker.lastWorkerFrame,

        state: tracker.state,

        localFPS: tracker.localFPS,

        lastError: tracker.lastError

      },

      observer: {

        running: observer.running,

        trackerRunning: observer.trackerRunning,

        recordCount: observer.recordCount,

        stableCount: observer.stableCount,

        vision: observer.vision,

        lastError: observer.lastError

      },

      voice: {

        enabled: voice.enabled,

        listening: voice.listening,

        speaking: voice.speaking,

        thinking: voice.thinking,

        lastError: voice.lastError

      },

      openai: imagination

    };

  }

  /***********************************************
   * 07｜判斷是否進入全螢幕
   ***********************************************/

  function isFullscreen() {

    const stage = document.getElementById("stage");

    return Boolean(

      document.fullscreenElement ||

      document.webkitFullscreenElement ||

      (

        stage &&

        stage.classList.contains("expanded")

      )

    );

  }

  /***********************************************
   * 08｜即時更新畫面
   ***********************************************/

  function update() {

    const allowed = authorized();

    panel.hidden =

      !allowed || isFullscreen();

    if (!allowed) {

      lastAnchor = null;

      lastSnapshot = null;

      lastStatus = "";

      lastMatchCount = 0;

      history = [];

      setText("sdLastAnchor", "尚未成功配對");

      setText("sdHistory", "尚無紀錄");

      setText("sdFullStatus", "等待授權");

      element("sdCopyFallback").value = "";

      element("sdCopyFallback").hidden = true;

      return;

    }

    if (document.hidden) return;

    const snapshot = collectSnapshot();

    lastSnapshot = snapshot;

    const s = snapshot.anchor;

    const status = s.status || "WAITING";

    if (status !== lastStatus) {

      addHistory(status, {

        handCount: s.handCount || 0,

        pointingCount: s.pointingCount || 0,

        trackCount: s.trackCount || 0

      });

      lastStatus = status;

    }

    if (s.anchor) {

      lastAnchor = clone(s.anchor);

    }

    if (

      Number.isFinite(s.matchCount) &&

      s.matchCount !== lastMatchCount

    ) {

      lastMatchCount = s.matchCount;

      addHistory("MATCH_COUNT", {

        count: s.matchCount

      });

    }

    if (panel.hidden || !panel.open) return;

    setText(

      "sdCamera",

      snapshot.camera.running

        ? "攝影機：運作中｜" +

          snapshot.camera.width +

          " × " +

          snapshot.camera.height

        : "攝影機：尚未啟動"

    );

    setText("sdStatus", status);

    setText(

      "sdDescription",

      STATUS_TEXT[status] || status

    );

    const statusNode = element("sdStatus");

    if (status === "MATCHED") {

      statusNode.style.color = "#8ce3b3";

    } else if (status === "HOLDING") {

      statusNode.style.color = "#f5dba7";

    } else if (status === "ERROR") {

      statusNode.style.color = "#ff9999";

    } else {

      statusNode.style.color = "#a9bdc7";

    }

    setText("sdHands", s.handCount || 0);

    setText("sdPointing", s.pointingCount || 0);

    setText("sdTracks", s.trackCount || 0);

    setText("sdMatches", s.matchCount || 0);

    setText(

      "sdU",

      s.anchor

        ? formatNumber(s.anchor.u)

        : "--"

    );

    setText(

      "sdV",

      s.anchor

        ? formatNumber(s.anchor.v)

        : "--"

    );

    setText(

      "sdDwell",

      "停留時間：" +

      (s.dwellMs || 0) +

      " ms"

    );

    const errors = [

      s.lastError,

      snapshot.hand.lastError,

      snapshot.tracker.lastError,

      snapshot.observer.lastError,

      snapshot.voice.lastError

    ].filter(Boolean);

    setText(

      "sdError",

      errors.length

        ? "錯誤：" + errors.join("｜")

        : "錯誤訊息：無"

    );

    setText(

      "sdLastAnchor",

      lastAnchor

        ? JSON.stringify(lastAnchor, null, 2)

        : "尚未成功配對"

    );

    setText(

      "sdHistory",

      history.length

        ? JSON.stringify(history, null, 2)

        : "尚無紀錄"

    );

    setText(

      "sdFullStatus",

      JSON.stringify(snapshot, null, 2)

    );

  }

  /***********************************************
   * 09｜安全更新
   ***********************************************/

  function safeUpdate() {

    try {

      update();

    } catch (error) {

      setText(

        "sdError",

        "診斷面板錯誤：" + error.message

      );

    }

  }

  /***********************************************
   * 10｜複製測試結果
   *
   * 支援平板 Clipboard API。
   * 若複製權限不足，顯示可手動複製的文字。
   ***********************************************/

  function getReport() {

    if (!authorized()) return null;

    return {

      test: "STEP 2.1.2",

      snapshot: lastSnapshot,

      lastSuccessfulAnchor: lastAnchor,

      recentHistory: history

    };

  }

  async function copyReport() {

    const report = getReport();

    if (!report) return;

    const text = JSON.stringify(

      report,

      null,

      2

    );

    const fallback = element("sdCopyFallback");

    try {

      if (

        !navigator.clipboard ||

        !navigator.clipboard.writeText

      ) {

        throw new Error(

          "Clipboard API unavailable"

        );

      }

      await navigator.clipboard.writeText(text);

      fallback.hidden = true;

      setText(

        "sdMessage",

        "已複製測試結果，可以貼到 ChatGPT。"

      );

    } catch (error) {

      if (!authorized()) return;

      fallback.hidden = false;

      fallback.value = text;

      fallback.focus();

      fallback.select();

      setText(

        "sdMessage",

        "請長按下方文字，選擇全選並複製。"

      );

    }

  }

  /***********************************************
   * 11｜清除診斷紀錄
   *
   * 不清除作品。
   * 不重置 Anchor 模組。
   * 不修改 AI 記憶。
   ***********************************************/

  function clearHistory() {

    lastAnchor = null;

    history = [];

    const status = readStatus(

      "MindspaceSpatialAnchor"

    );

    lastStatus = status.status || "";

    lastMatchCount = status.matchCount || 0;

    setText(

      "sdLastAnchor",

      "尚未成功配對"

    );

    setText(

      "sdHistory",

      "尚無紀錄"

    );

    element("sdCopyFallback").hidden = true;

    element("sdCopyFallback").value = "";

    setText(

      "sdMessage",

      "已清除診斷紀錄，原本作品不受影響。"

    );

  }

  element("sdCopy").addEventListener(

    "click",

    copyReport

  );

  element("sdClear").addEventListener(

    "click",

    clearHistory

  );

  /***********************************************
   * 12｜啟動及停止
   ***********************************************/

  function start() {

    if (timer !== null) return;

    timer = setInterval(

      safeUpdate,

      CONFIG.UPDATE_INTERVAL

    );

    safeUpdate();

  }

  function stop() {

    if (timer !== null) {

      clearInterval(timer);

      timer = null;

    }

    panel.hidden = true;

  }

  function onPageShow() {

    start();

  }

  function onPageHide() {

    stop();

  }

  window.addEventListener(

    "pageshow",

    onPageShow

  );

  window.addEventListener(

    "pagehide",

    onPageHide

  );

  window.addEventListener(

    "mindspace:spatial-ai-auth-changed",

    safeUpdate

  );

  /***********************************************
   * 13｜完整移除暫時性診斷工具
   ***********************************************/

  function destroy() {

    stop();

    window.removeEventListener(

      "mindspace:anchor-ready",

      onAnchorReady

    );

    window.removeEventListener(

      "mindspace:spatial-ai-auth-changed",

      safeUpdate

    );

    window.removeEventListener(

      "pageshow",

      onPageShow

    );

    window.removeEventListener(

      "pagehide",

      onPageHide

    );

    panel.remove();

    style.remove();

    lastAnchor = null;

    lastSnapshot = null;

    history = [];

    delete window.MindspaceSpatialDebug;

  }

  /***********************************************
   * 14｜公開 API
   ***********************************************/

  window.MindspaceSpatialDebug = {

    version: CONFIG.VERSION,

    start: start,

    stop: stop,

    destroy: destroy,

    getReport: getReport,

    clearHistory: clearHistory

  };

  /***********************************************
   * 15｜初始化
   ***********************************************/

  start();

  console.info(

    "[Mindspace Debug] V" +

    CONFIG.VERSION +

    " Ready"

  );

})();
