
/*************************************************
 * Mindspace Spatial Tracker V3.0
 *
 * Roboflow + Sparse Feature Tracking
 * + Web Worker
 *
 * Compatible with spatial-world.js V1.0
 *************************************************/

(function () {

  "use strict";

   const CONFIG = {

  VERSION: "3.6.0",

  MODEL_VERSION: 3,

  WORKER_URL:
    "./spatial-tracking-worker.js?v=3.5.1",

  // AI 自適應掃描
  AI_INTERVAL: 1200,

  AI_RECOVERY_INTERVAL: 1100,

  AI_STABLE_INTERVAL: 1800,

  AI_MIN_INTERVAL: 1100,

  AI_CAPTURE_PRIORITY_TIMEOUT: 250,

  AI_WIDTH: 640,

  LOCAL_WIDTH: 320,

  LOCAL_INTERVAL: 33,

  JPEG_QUALITY: 0.8,

  MIN_CONFIDENCE: 0.40,

  MAX_TRACKS: 16,

  SMOOTHING: 35,

  FADE_TIME: 650,

  OCCLUSION_GRACE: 8500,

  OCCLUSION_FADE: 1500,

  RECOVERY_SMOOTHING: 40,

  MAX_ERRORS: 5,

  WORKER_TIMEOUT: 12000

};


  /***********************************************
   * 01｜影像 Canvas
   ***********************************************/

  const aiCanvas = document.createElement("canvas");

  const aiCtx = aiCanvas.getContext("2d");

  const localCanvas = document.createElement("canvas");

  const localCtx = localCanvas.getContext("2d", {

    willReadFrequently: true

  });


  /***********************************************
   * 02｜系統狀態
   ***********************************************/

  let video = null;

  let worker = null;

  let running = false;

  let inFlight = false;

  let workerBusy = false;

  let workerStartedAt = 0;

  let generation = 0;

  let frameId = 0;

  let lastSubmittedFrame = 0;

  let lastWorkerFrame = 0;

  let timer = null;

  let tracks = new Map();
/***********************************************
 * V3.6｜獨立作品身分編號
 ***********************************************/

let nextPublicTrackId = 1;

function allocatePublicTrackId() {

  const id = nextPublicTrackId;

  nextPublicTrackId++;

  return id;

}
  let callbacks = {};

  let lastUpdate = 0;

  let lastLocal = 0;

  let lastVideoTime = -1;

  let lastSuccess = 0;

  let latency = 0;

  let apiLatency = 0;

  let usageToday = 0;

  let dailyLimit = 1800;

let errorCount = 0;

let state = "idle";

  let message = "等待啟動";

  let localFPS = 0;

  let localCost = 0;

  let localFrames = 0;

  let fpsStartedAt = 0;

  let featureCount = 0;

  let workerLatency = 0;
  let scanMode = "NORMAL";

let capturePriorityUntil = 0;

let lastAIRequestAt = 0;

let recoveryStartedAt = 0;

let lastRecoveryMs = 0;

let recoveryCount = 0;

let recoveryRequests = 0;

let lastDetectionFrameAge = 0;

let replayFailures = 0;

let replayRecoveries = 0;

let missingSourceFrames = 0;

let scanTimerDueAt = 0;

let retryNotBefore = 0;
  let mergeDiagnostics = {

  rejectedMerges: 0,

  rejectedDuplicates: 0,

  pendingCount: 0

};
  let localWidth = CONFIG.LOCAL_WIDTH;

  let localHeight = 180;


  /***********************************************
   * 03｜基本工具
   ***********************************************/

  function clamp(v, min, max) {

    return Math.max(min, Math.min(max, v));

  }

  function getAI() {

    return window.MindspaceSpatialAI;

  }

  function authorized() {

    return Boolean(getAI()?.isAuthorized());

  }

  function notify(name, data) {

    if (typeof callbacks[name] !== "function") {

      return;

    }

    try {

      callbacks[name](data);

    } catch (error) {

      console.warn(

        "Spatial callback:",

        error.message

      );

    }

  }

  function setState(nextState, text) {

    if (state === nextState && message === text) {

      return;

    }

    state = nextState;

    message = text;

    notify("onStatus", {

      state,

      message

    });

  }


  /***********************************************
   * 04｜清除暫時追蹤狀態
   ***********************************************/

  function clearTracks() {

    for (const track of tracks.values()) {

      notify("onExit", {

        id: track.id,

        x: track.x,

        y: track.y

      });

    }

    tracks.clear();

    featureCount = 0;

  }


  /***********************************************
   * 05｜Worker 錯誤處理
   ***********************************************/

  function workerFailed(error) {

    if (!running) return;

    const failure = error instanceof Error

      ? error

      : new Error(String(error));

    stop("error");

    notify("onError", failure);

  }


  /***********************************************
   * 06｜建立背景運算 Worker
   ***********************************************/

  function createWorker() {

    if (typeof Worker === "undefined") {

      throw new Error(

        "此瀏覽器不支援 Web Worker"

      );

    }

    if (worker) {

      worker.terminate();

    }

    const instance = new Worker(

      CONFIG.WORKER_URL

    );

    worker = instance;

    workerBusy = false;

    workerStartedAt = 0;

    instance.onmessage = function(event) {

      if (worker !== instance || !running) {

        return;

      }

      const data = event.data;

      if (data.generation !== generation) {

        return;

      }

      if (data.type === "error") {

        workerFailed(data.message);

        return;

      }

      if (data.type !== "tracks") return;

      if (data.reason === "frame") {

        if (data.frameId === lastSubmittedFrame) {

          workerBusy = false;

        }

        lastWorkerFrame = data.frameId;

        localCost = Math.round(data.cost || 0);

        workerLatency = Math.round(

          performance.now() - data.time

        );

        updateFPS();

      }

      applyWorkerTracks(data);

    };

    instance.onerror = function(event) {

      if (worker !== instance) return;

      workerFailed(

        event.message ||

        "背景影像追蹤載入失敗"

      );

    };

    instance.postMessage({

      type: "reset",

      generation

    });

  }


  /***********************************************
   * 07｜計算本機實際更新頻率
   ***********************************************/

  function updateFPS() {

    const now = performance.now();

    if (!fpsStartedAt) {

      fpsStartedAt = now;

    }

    localFrames++;

    const elapsed = now - fpsStartedAt;

    if (elapsed >= 1000) {

      localFPS = Math.round(

        localFrames * 1000 / elapsed

      );

      localFrames = 0;

      fpsStartedAt = now;

    }

  }


  /***********************************************
   * 08｜接收多物件追蹤位置
   ***********************************************/

  function applyWorkerTracks(data) {

  const now = performance.now();
if (data.diagnostics) {

  replayFailures =

    data.diagnostics.replayFailures || 0;

  replayRecoveries =

    data.diagnostics.replayRecoveries || 0;

  missingSourceFrames =

    data.diagnostics.missingSourceFrames || 0;

  lastDetectionFrameAge =

    data.diagnostics.lastDetectionFrameAge || 0;

}
  if (data.diagnostics) {

    mergeDiagnostics = {

      rejectedMerges:

        data.diagnostics.rejectedMerges || 0,

      rejectedDuplicates:

        data.diagnostics.rejectedDuplicates || 0,

      pendingCount:

        data.diagnostics.pendingCount || 0

    };

  }

    const incomingIds = new Set();

    featureCount = 0;

    for (const item of data.tracks) {

      incomingIds.add(item.id);

      featureCount += item.featureCount || 0;

      let track = tracks.get(item.id);

      if (!track) {

        track = {

  id: allocatePublicTrackId(),

  workerId: item.id,

  x: item.x,

  y: item.y,

          targetX: item.x,

          targetY: item.y,

          width: item.width,

          height: item.height,

          targetWidth: item.width,

          targetHeight: item.height,

          alpha: 0,

          speed: 0,

          targetSpeed: 0,

          bornAt: now,

          removedAt: 0,
          lastReliableAt: now,

          confidence: item.confidence,

          localConfidence: item.localConfidence,

          featureCount: item.featureCount,

          state: item.state,

          visible: true

        };

        tracks.set(item.id, track);

       notify("onEnter", {

  id: track.id,

  workerId: track.workerId,

  bornAt: track.bornAt,

  x: track.x,
          y: track.y,

          width: track.width,

          height: track.height,

          confidence: track.confidence

        });

      }
const previousReidentificationCount =

  track.reidentificationCount || 0;

const currentReidentificationCount =

  item.reidentificationCount || 0;

const identityRecovered =

  currentReidentificationCount >

  previousReidentificationCount;

track.hasAppearance =

  Boolean(item.hasAppearance);

track.reidentificationCount =

  currentReidentificationCount;

track.identitySimilarity =

  item.identitySimilarity || 0;

track.reidentifiedAt =

  item.reidentifiedAt || 0;

track.targetX = item.x;

track.targetY = item.y;

// 同一件作品重新辨識成功後，
// 不讓光圈從舊位置慢慢滑過整張桌面。

if (identityRecovered) {

  track.x = item.x;

  track.y = item.y;

  track.width = item.width;

  track.height = item.height;

  track.speed = 0;

  track.alpha = 1;

}
      track.targetWidth = item.width;

      track.targetHeight = item.height;

      track.targetSpeed = item.speed || 0;

      track.confidence = item.confidence;

      track.localConfidence = item.localConfidence;

      track.featureCount = item.featureCount;

    track.state = item.state;

track.removedAt = 0;

if (item.state === "detected") {

  track.lastReliableAt = now;

}

    }

    for (const track of tracks.values()) {

      if (

        !incomingIds.has(track.workerId) &&

        !track.removedAt

      ) {

        track.removedAt = now;

        track.state = "fading";

      }

    }
updateScanMode(now);
  }


  /***********************************************
   * 09｜攝影機比例與解析度
   ***********************************************/

  function prepareCanvas() {

    if (

      !video ||

      !video.videoWidth ||

      !video.videoHeight

    ) return false;

    const aspect =

      video.videoHeight / video.videoWidth;

    const width = CONFIG.LOCAL_WIDTH;

    const height = Math.max(

      16,

      Math.round(width * aspect)

    );

    const changed =

      localCanvas.width !== width ||

      localCanvas.height !== height;

    if (changed) {

      localWidth = width;

      localHeight = height;

      localCanvas.width = width;

      localCanvas.height = height;

      generation++;

      frameId = 0;

      lastSubmittedFrame = 0;

      lastWorkerFrame = 0;

      lastVideoTime = -1;

      clearTracks();

      createWorker();

    }

    const aiHeight = Math.max(

      16,

      Math.round(CONFIG.AI_WIDTH * aspect)

    );

    if (

      aiCanvas.width !== CONFIG.AI_WIDTH ||

      aiCanvas.height !== aiHeight

    ) {

      aiCanvas.width = CONFIG.AI_WIDTH;

      aiCanvas.height = aiHeight;

    }

    return true;

  }


  /***********************************************
   * 10｜送出影格至背景 Worker
   *
   * Transferable ArrayBuffer
   * 避免複製整份像素資料
   ***********************************************/

  function sendFrame(source, now) {

    if (!worker || workerBusy) return null;

    localCtx.drawImage(

      source,

      0,

      0,

      localWidth,

      localHeight

    );

    const image = localCtx.getImageData(

      0,

      0,

      localWidth,

      localHeight

    );

    const id = ++frameId;

    workerBusy = true;

    workerStartedAt = performance.now();

    lastSubmittedFrame = id;

    worker.postMessage({

      type: "frame",

      generation,

      frameId: id,

      time: now,

      width: localWidth,

      height: localHeight,

      buffer: image.data.buffer

    }, [image.data.buffer]);

    return id;

  }


  /***********************************************
   * 11｜本機影像輸入
   *
   * Worker 忙碌時直接跳過影格，
   * 不累積影像佇列。
   ***********************************************/

  function submitLocalFrame(now) {

    if (

      !running ||

      document.hidden ||

      !video ||

      video.readyState < 2

    ) return;

    if (workerBusy) {

      if (

        performance.now() - workerStartedAt >

          CONFIG.WORKER_TIMEOUT

      ) {

        workerFailed("背景追蹤運算逾時");

      }

      return;

    }

    if (

      now - lastLocal < CONFIG.LOCAL_INTERVAL

    ) return;
// AI 正等待擷取影格時，暫時讓出 Worker。

if (

  capturePriorityUntil > performance.now()

) {

  return;

}
    if (video.currentTime === lastVideoTime) {

      return;

    }

    if (!prepareCanvas()) return;

    lastLocal = now;

    lastVideoTime = video.currentTime;

    sendFrame(video, now);

  }


  /***********************************************
   * 12｜擷取 AI 專用影格
   *
   * AI 與 Worker 使用相同時間點影像
   ***********************************************/

  function captureAIFrame() {

    if (

      !video ||

      video.readyState < 2 ||

      workerBusy

    ) return null;

    aiCtx.drawImage(

      video,

      0,

      0,

      aiCanvas.width,

      aiCanvas.height

    );

    const capturedAt = performance.now();

    const id = sendFrame(

      aiCanvas,

      capturedAt

    );

    if (id === null) return null;

    lastLocal = capturedAt;

    lastVideoTime = video.currentTime;

    return {

      id,

      capturedAt,

      width: aiCanvas.width,

      height: aiCanvas.height,

      image: aiCanvas.toDataURL(

        "image/jpeg",

        CONFIG.JPEG_QUALITY

      )

    };

  }


  /***********************************************
   * 13｜整理真實 AI 辨識結果
   ***********************************************/

  function normalizePredictions(result, frame) {

    const width =

      Number(result.imageWidth) > 0

        ? Number(result.imageWidth)

        : frame.width;

    const height =

      Number(result.imageHeight) > 0

        ? Number(result.imageHeight)

        : frame.height;

    return result.predictions

      .filter(item =>

        item &&

        item.class === "plus_plus_creation" &&

        Number.isFinite(item.x) &&

        Number.isFinite(item.y) &&

        Number.isFinite(item.width) &&

        Number.isFinite(item.height) &&

        Number.isFinite(item.confidence) &&

        item.width > 0 &&

        item.height > 0 &&

        item.confidence >= CONFIG.MIN_CONFIDENCE

      )

      .map(item => ({

        x: clamp(item.x / width, 0, 1),

        y: clamp(item.y / height, 0, 1),

        width: clamp(item.width / width, 0.005, 1),

        height: clamp(item.height / height, 0.005, 1),

        confidence: item.confidence

      }))

      .sort((a, b) => b.confidence - a.confidence)

      .slice(0, CONFIG.MAX_TRACKS);

  }


  /***********************************************
   * 14｜AI 辨識排程
   ***********************************************/

  function getScanInterval() {

  if (scanMode === "RECOVERY") {

    return CONFIG.AI_RECOVERY_INTERVAL;

  }

  if (scanMode === "STABLE") {

    return CONFIG.AI_STABLE_INTERVAL;

  }

  return CONFIG.AI_INTERVAL;

}


function updateScanMode(now = performance.now()) {

  const allTracks = Array.from(tracks.values());

  const recovering = allTracks.some(track =>

    !track.removedAt &&

    (
      track.state === "occluded" ||

      (
        track.state === "detected" &&

        track.featureCount <= 3
      )
    )

  );

  const detected = allTracks.filter(track =>

    !track.removedAt &&

    track.state === "detected"

  );

  const stable =

    detected.length > 0 &&

    detected.length === allTracks.length &&

    detected.every(track =>

      track.confidence >= 0.65 &&

      track.featureCount >= 8 &&

      track.speed <= 0.015

    );

  const previousMode = scanMode;

  if (recovering) {

    scanMode = "RECOVERY";

    if (!recoveryStartedAt) {

      recoveryStartedAt = now;

    }

  } else if (stable) {

    scanMode = "STABLE";

  } else {

    scanMode = "NORMAL";

  }

  if (

    previousMode === "RECOVERY" &&

    !recovering &&

    recoveryStartedAt

  ) {

    if (detected.length > 0) {

      lastRecoveryMs = Math.round(

        now - recoveryStartedAt

      );

      recoveryCount++;

    }

    recoveryStartedAt = 0;

  }

  if (

    scanMode === "RECOVERY" &&

    previousMode !== "RECOVERY" &&

    !inFlight &&

    errorCount === 0

  ) {

    const earliest = Math.max(

      now,

      lastAIRequestAt + CONFIG.AI_MIN_INTERVAL,

      retryNotBefore

    );

    if (

      !timer ||

      scanTimerDueAt > earliest

    ) {

      schedule(earliest - now);

    }

  }

}


function schedule(delay) {

  clearTimeout(timer);

  timer = null;

  scanTimerDueAt = 0;

  if (!running || document.hidden) return;

  const now = performance.now();

  const wait = Math.max(

    0,

    delay,

    retryNotBefore - now

  );

  scanTimerDueAt = now + wait;

  timer = setTimeout(() => {

    timer = null;

    scanTimerDueAt = 0;

    detectFrame();

  }, wait);

}


  /***********************************************
   * 15｜真實 Roboflow AI
   ***********************************************/

  async function detectFrame() {

    if (!running || document.hidden) return;

    if (inFlight) {

      schedule(200);

      return;

    }

    if (!authorized()) {

      stop("auth-required");

      notify("onAuthRequired");

      return;

    }

    const AI = getAI();

    if (AI.getStatus().busy) {

      schedule(300);

      return;

    }

    if (!prepareCanvas()) {

      schedule(300);

      return;

    }

   const now = performance.now();

const minimumWait =

  CONFIG.AI_MIN_INTERVAL -

  (now - lastAIRequestAt);

if (

  lastAIRequestAt > 0 &&

  minimumWait > 0

) {

  schedule(minimumWait);

  return;

}

if (workerBusy) {

  if (capturePriorityUntil <= now) {

    capturePriorityUntil =

      now + CONFIG.AI_CAPTURE_PRIORITY_TIMEOUT;

  }

  schedule(25);

  return;

}

capturePriorityUntil = 0;

    const session = generation;

    const activeWorker = worker;

    const startedAt = performance.now();

    let nextDelay = getScanInterval();

    inFlight = true;

    try {

      const frame = captureAIFrame();

      if (!frame) {

        nextDelay = 50;

        return;

      }

      lastAIRequestAt = performance.now();

if (scanMode === "RECOVERY") {

  recoveryRequests++;

}

const result = await AI.detect(frame.image);

      if (

        !running ||

        session !== generation ||

        activeWorker !== worker

      ) return;

      if (result.authRequired) {

        stop("auth-required");

        notify("onAuthRequired");

        return;

      }

      if (result.limitReached) {

        usageToday = result.usageToday ?? usageToday;

        dailyLimit = result.dailyLimit ?? dailyLimit;

        stop("limit");

        notify("onLimit", result);

        return;

      }

      if (result.busy || result.cancelled) {

        nextDelay = 500;

        return;

      }

      if (

        result.success !== true ||

        result.provider !== "Roboflow" ||

        result.modelVersion !== CONFIG.MODEL_VERSION ||

        !Array.isArray(result.predictions)

      ) {

        throw new Error(

          result.message || "AI 回傳資料異常"

        );

      }

      latency = Math.round(

        performance.now() - startedAt

      );

      apiLatency = Number(result.elapsedMs || 0);

      usageToday = result.usageToday ?? usageToday;

      dailyLimit = result.dailyLimit ?? dailyLimit;

      const detections = normalizePredictions(

        result,

        frame

      );

      worker.postMessage({

        type: "detections",

        generation,

        frameId: frame.id,

        detections

      });

      lastSuccess = performance.now();

      errorCount = 0;

      setState(

        "running",

        "AI 光流追蹤 · " +

        tracks.size +

        " 個作品 · " +

        localFPS +

        " FPS"

      );

      notify("onDetection", {

        count: detections.length,

        predictions: detections,

        latency,

        apiLatency,

        localFPS,

        usageToday,

        dailyLimit

      });

 retryNotBefore = 0;

nextDelay = Math.max(

  100,

  getScanInterval() -

  (performance.now() - lastAIRequestAt)

);

    } catch (error) {

      if (

        !running ||

        session !== generation

      ) return;

      errorCount++;

      setState(

        "retrying",

        "AI 暫時中斷：" + error.message

      );

      nextDelay = Math.min(

        10000,

        1500 * Math.pow(

          2,

          Math.min(errorCount - 1, 3)

        )

      );
      retryNotBefore =

  performance.now() + nextDelay;
      if (errorCount >= CONFIG.MAX_ERRORS) {

        stop("error");

        notify("onError", error);

      }

    } finally {

      inFlight = false;

      if (running) {

        schedule(

          session === generation

            ? nextDelay

            : 300

        );

      }

    }

  }


  /***********************************************
   * 16｜動畫畫格更新
   *
   * 主執行緒不進行特徵點搜尋
   ***********************************************/

  
/***********************************************
 * 16｜動畫畫格更新 V3.2
 ***********************************************/

function update(now = performance.now()) {

  if (!running) return [];

  const dt = lastUpdate

    ? clamp(

        (now - lastUpdate) / 1000,

        0.001,

        0.1

      )

    : 1 / 60;

  lastUpdate = now;

  submitLocalFrame(now);

  const smoothing =

    1 - Math.exp(

      -CONFIG.SMOOTHING * dt

    );

  const recoverySmoothing =

    1 - Math.exp(

      -CONFIG.RECOVERY_SMOOTHING * dt

    );

  for (const [id, track] of tracks) {

    // 01｜作品真正移除

    if (track.removedAt) {

      track.alpha = Math.min(

        track.alpha,

        clamp(

          1 -

          (now - track.removedAt) /

          CONFIG.FADE_TIME,

          0,

          1

        )

      );

      if (track.alpha <= 0) {

        tracks.delete(id);

notify("onExit", {

  id: track.id,

  workerId: track.workerId,

  bornAt: track.bornAt,

  x: track.x,

  y: track.y

});

continue;

      }

    }

    // 02｜正常追蹤

    else if (track.state === "detected") {

      track.alpha +=

        (1 - track.alpha) *

        recoverySmoothing;

    }

    // 03｜短暫失去追蹤

    else if (track.state === "occluded") {

      const lostTime =

        now - (track.lastReliableAt || now);

      const targetAlpha =

        lostTime <= CONFIG.OCCLUSION_GRACE

          ? 1

          : clamp(

              1 -

              (

                lostTime -

                CONFIG.OCCLUSION_GRACE

              ) /

              CONFIG.OCCLUSION_FADE,

              0,

              1

            );

      track.alpha +=

        (targetAlpha - track.alpha) *

        smoothing;

    }

    // 04｜正常位置更新

    if (track.state === "detected") {

      track.x +=

        (track.targetX - track.x) *

        smoothing;

      track.y +=

        (track.targetY - track.y) *

        smoothing;

    }

    // 05｜平滑尺寸更新

    track.width +=

      (track.targetWidth - track.width) *

      smoothing;

    track.height +=

      (track.targetHeight - track.height) *

      smoothing;

    // 06｜速度更新

    const targetSpeed =

      track.state === "detected"

        ? track.targetSpeed

        : 0;

    track.speed +=

      (targetSpeed - track.speed) *

      (1 - Math.exp(-18 * dt));

  }

  return getTracks();

}



  /***********************************************
   * 17｜啟動追蹤
   ***********************************************/

  function start(videoElement, options = {}) {

    if (running) return true;

    if (

      !videoElement ||

      typeof videoElement.videoWidth !== "number"

    ) {

      throw new Error("找不到有效攝影機");

    }

    if (!authorized()) {

      throw new Error("請先啟用 AI 授權");

    }

    video = videoElement;

    callbacks = options;

    generation++;

    running = true;

    frameId = 0;

    lastSubmittedFrame = 0;

    lastWorkerFrame = 0;

    lastUpdate = 0;

    lastLocal = 0;

    lastVideoTime = -1;

    lastSuccess = 0;

    localFPS = 0;

    localCost = 0;

    localFrames = 0;

    fpsStartedAt = 0;

   workerLatency = 0;

errorCount = 0;

// V3.4.0 自適應掃描狀態重設

scanMode = "NORMAL";

capturePriorityUntil = 0;

lastAIRequestAt = 0;

recoveryStartedAt = 0;

lastRecoveryMs = 0;

recoveryCount = 0;

recoveryRequests = 0;

lastDetectionFrameAge = 0;

replayFailures = 0;

replayRecoveries = 0;

missingSourceFrames = 0;

scanTimerDueAt = 0;

retryNotBefore = 0;

clearTracks();

    try {

      prepareCanvas();

      if (!worker) {

        createWorker();

      }

      setState(

        "starting",

        "正在啟動多物件背景追蹤"

      );

      schedule(0);

      return true;

    } catch (error) {

      stop("error");

      throw error;

    }

  }


  /***********************************************
   * 18｜停止追蹤
   *
   * 不清除 AI 授權
   ***********************************************/

  function stop(reason = "stopped") {

    running = false;
capturePriorityUntil = 0;

scanMode = "NORMAL";

recoveryStartedAt = 0;

scanTimerDueAt = 0;

retryNotBefore = 0;
    generation++;

    clearTimeout(timer);

    timer = null;

    if (worker) {

      worker.terminate();

      worker = null;

    }

    workerBusy = false;

    workerStartedAt = 0;

    video = null;

    clearTracks();

    lastUpdate = 0;

    lastLocal = 0;

    localFPS = 0;

    localCost = 0;

    const messages = {

      stopped: "即時追蹤已停止",

      "auth-required": "請輸入管理員密碼",

      limit: "已達今日 AI 辨識上限",

      error: "背景追蹤已暫停"

    };

    setState(

      reason,

      messages[reason] || messages.stopped

    );

  }


  /***********************************************
   * 19｜公開追蹤資料
   ***********************************************/

  function getTracks() {

    return Array.from(tracks.values()).map(track => ({

     id: track.id,

workerId: track.workerId,

x: track.x,

      y: track.y,

      width: track.width,

      height: track.height,

      area: track.width * track.height,

      speed: track.speed,

      confidence: track.confidence,

      localConfidence: track.localConfidence,

      featureCount: track.featureCount,

      alpha: track.alpha,

      visible: track.visible,

      state: track.state,

     bornAt: track.bornAt,

hasAppearance:

  Boolean(track.hasAppearance),

reidentificationCount:

  track.reidentificationCount || 0,

identitySimilarity:

  track.identitySimilarity || 0,

reidentifiedAt:

  track.reidentifiedAt || 0

    }));

  }


  /***********************************************
   * 20｜相容原本世界座標
   ***********************************************/

  function getPixelTracks(width, height) {

    return getTracks().map(track => ({

      ...track,

      x: track.x * width,

      y: track.y * height,

      width: track.width * width,

      height: track.height * height,

      area: track.area * width * height,

      speed:

        track.speed *

        Math.hypot(width, height) /

        Math.sqrt(2),

      rect: {

        x: (track.x - track.width / 2) * width,

        y: (track.y - track.height / 2) * height,

        width: track.width * width,

        height: track.height * height

      }

    }));

  }


  /***********************************************
   * 21｜系統診斷
   ***********************************************/

  function getStatus() {

    return {

      version: CONFIG.VERSION,
scanMode,

scanInterval: getScanInterval(),

recoveryCount,

recoveryRequests,

lastRecoveryMs,

recoveringForMs: recoveryStartedAt

  ? Math.round(

      performance.now() - recoveryStartedAt

    )

  : 0,

lastDetectionFrameAge,

replayFailures,

replayRecoveries,

missingSourceFrames,
      mode: "worker-feature-motion",

      running,

      inFlight,

      workerBusy,

      workerActive: Boolean(worker),

      state,

      message,

      trackCount: tracks.size,

    featureCount,

rejectedMerges:

  mergeDiagnostics.rejectedMerges,

rejectedDuplicates:

  mergeDiagnostics.rejectedDuplicates,

pendingCount:

  mergeDiagnostics.pendingCount,

latency,

      apiLatency,

      localFPS,

      localCost,

      workerLatency,

      lastSubmittedFrame,

      lastWorkerFrame,

      localWidth,

      localHeight,

      cameraWidth: video?.videoWidth || 0,

      cameraHeight: video?.videoHeight || 0,

      lastSuccess,

      usageToday,

      dailyLimit,

      errorCount

    };

  }


  /***********************************************
   * 22｜背景分頁管理
   ***********************************************/

  document.addEventListener(

    "visibilitychange",

    function () {

      if (document.hidden) {

        clearTimeout(timer);

        timer = null;

        return;

      }

      if (running) {

        generation++;

        frameId = 0;

        lastSubmittedFrame = 0;

        lastWorkerFrame = 0;

        lastLocal = 0;

        lastVideoTime = -1;

        clearTracks();

        try {

          createWorker();

          schedule(0);

        } catch (error) {

          workerFailed(error);

        }

      }

    }

  );


  /***********************************************
   * 23｜授權狀態
   ***********************************************/

  window.addEventListener(

    "mindspace:spatial-ai-auth-changed",

    function(event) {

      if (

        running &&

        event.detail?.authorized === false

      ) {

        stop("auth-required");

        notify("onAuthRequired");

      }

    }

  );


  /***********************************************
   * 24｜離開頁面
   ***********************************************/

  window.addEventListener(

    "pagehide",

    function () {

      stop();

    }

  );


  /***********************************************
   * 25｜公開模組
   ***********************************************/

  window.MindspaceSpatialTracker = {

    version: CONFIG.VERSION,

    start,

    stop,

    update,

    getTracks,

    getPixelTracks,

    getStatus

  };

 console.log(

  "Mindspace Spatial Tracker V" +
  CONFIG.VERSION +
  " Ready"

);

})();
