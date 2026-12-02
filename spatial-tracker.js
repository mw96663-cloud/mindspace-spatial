
/*************************************************
 * Mindspace Spatial Tracker V1.0
 *
 * DAY 2｜真實 AI 多物件追蹤
 *
 * Roboflow V3
 * 多作品獨立 ID
 * 平滑位置更新
 * 短暫遮擋保留
 * 移除後自然消散
 *
 * 不使用色彩辨識建立新物件
 *************************************************/

(function () {

  "use strict";

  const CONFIG = {

    VERSION: "1.0.0",

    DETECT_INTERVAL: 1200,

    CAPTURE_WIDTH: 640,

    JPEG_QUALITY: 0.8,

    MIN_CONFIDENCE: 0.40,

    MAX_TRACKS: 24,

    HOLD_TIME: 2000,

    FADE_TIME: 650,

    MAX_PREDICTION_TIME: 350,

    SMOOTHING: 12,

    MAX_SPEED: 1.5

  };


  /***********************************************
   * 01｜系統狀態
   ***********************************************/

  const capture =
    document.createElement("canvas");

  const captureCtx =
    capture.getContext("2d");

  let video = null;

  let running = false;

  let inFlight = false;

  let timer = null;

  let generation = 0;

  let nextId = 1;

  let tracks = [];

  let lastUpdate = 0;

  let lastRequest = 0;

  let lastSuccess = 0;

  let latency = 0;

  let apiLatency = 0;

  let usageToday = 0;

  let dailyLimit = 1800;

  let errorCount = 0;

  let state = "idle";

  let message = "等待啟動";

  let callbacks = {};


  /***********************************************
   * 02｜基本工具
   ***********************************************/

  function clamp(value, min, max) {

    return Math.max(
      min,
      Math.min(max, value)
    );

  }

  function lerp(a, b, amount) {

    return a + (b - a) * amount;

  }

  function notify(name, data) {

    if (typeof callbacks[name] !== "function") {

      return;

    }

    try {

      callbacks[name](data);

    } catch (error) {

      console.warn(
        "Tracker callback:",
        error.message
      );

    }

  }

  function setState(nextState, text) {

    if (
      state === nextState &&
      message === text
    ) return;

    state = nextState;

    message = text;

    notify("onStatus", {

      state,
      message

    });

  }


  /***********************************************
   * 03｜確認真實 AI 授權
   ***********************************************/

  function getAI() {

    return window.MindspaceSpatialAI;

  }

  function hasAuthorization() {

    const AI = getAI();

    return Boolean(

      AI &&

      AI.isAuthorized()

    );

  }


  /***********************************************
   * 04｜擷取攝影機影像
   ***********************************************/

  function captureFrame() {

    if (

      !video ||

      video.readyState < 2 ||

      !video.videoWidth ||

      !video.videoHeight

    ) {

      return null;

    }

    capture.width =
      CONFIG.CAPTURE_WIDTH;

    capture.height = Math.max(

      1,

      Math.round(

        capture.width *

        video.videoHeight /

        video.videoWidth

      )

    );

    captureCtx.drawImage(

      video,

      0,

      0,

      capture.width,

      capture.height

    );

    return {

      image: capture.toDataURL(

        "image/jpeg",

        CONFIG.JPEG_QUALITY

      ),

      width: capture.width,

      height: capture.height,

      capturedAt: performance.now()

    };

  }


  /***********************************************
   * 05｜轉換 AI 座標
   *
   * 統一使用 0～1 的相對位置
   * 支援不同畫面尺寸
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

        item.confidence >=
          CONFIG.MIN_CONFIDENCE

      )

      .map(item => ({

        x: clamp(
          item.x / width,
          0,
          1
        ),

        y: clamp(
          item.y / height,
          0,
          1
        ),

        width: clamp(
          item.width / width,
          0.005,
          1
        ),

        height: clamp(
          item.height / height,
          0.005,
          1
        ),

        confidence: item.confidence

      }))

      .sort(

        (a, b) =>
          b.confidence - a.confidence

      )

      .slice(0, CONFIG.MAX_TRACKS);

  }


  /***********************************************
   * 06｜建立獨立作品追蹤
   *
   * 只有真實 AI 辨識成功
   * 才能建立新的追蹤物件
   ***********************************************/

  function createTrack(detection, now, capturedAt) {

    const track = {

      id: nextId++,

      x: detection.x,

      y: detection.y,

      targetX: detection.x,

      targetY: detection.y,

      width: detection.width,

      height: detection.height,

      targetWidth: detection.width,

      targetHeight: detection.height,

      measuredX: detection.x,

      measuredY: detection.y,

      measuredWidth: detection.width,

      measuredHeight: detection.height,

      vx: 0,

      vy: 0,

      speed: 0,

      confidence: detection.confidence,

      alpha: 0,

      bornAt: now,

      lastSeen: now,

      lastMeasurement: capturedAt,

      lastParticle: 0,

      lastWave: 0,

      lastPlant: 0,

      missed: 0,

      visible: true,

      state: "detected"

    };

    tracks.push(track);

    notify("onEnter", {

      ...track

    });

    return track;

  }


  /***********************************************
   * 07｜計算作品範圍重疊程度
   ***********************************************/

  function overlap(a, b) {

    const ax1 = a.x - a.width / 2;

    const ay1 = a.y - a.height / 2;

    const ax2 = a.x + a.width / 2;

    const ay2 = a.y + a.height / 2;

    const bx1 = b.x - b.width / 2;

    const by1 = b.y - b.height / 2;

    const bx2 = b.x + b.width / 2;

    const by2 = b.y + b.height / 2;

    const iw = Math.max(

      0,

      Math.min(ax2, bx2) -

      Math.max(ax1, bx1)

    );

    const ih = Math.max(

      0,

      Math.min(ay2, by2) -

      Math.max(ay1, by1)

    );

    const intersection = iw * ih;

    const union =

      a.width * a.height +

      b.width * b.height -

      intersection;

    return union > 0

      ? intersection / union

      : 0;

  }


  /***********************************************
   * 08｜作品位置配對
   ***********************************************/

  function matchingCost(track, detection, capturedAt) {

    const elapsed = clamp(

      (capturedAt -
        track.lastMeasurement) / 1000,

      0,

      CONFIG.MAX_PREDICTION_TIME / 1000

    );

    const predicted = {

      x: clamp(

        track.measuredX +
          track.vx * elapsed,

        0,

        1

      ),

      y: clamp(

        track.measuredY +
          track.vy * elapsed,

        0,

        1

      ),

      width: track.measuredWidth,

      height: track.measuredHeight

    };

    const distance = Math.hypot(

      predicted.x - detection.x,

      predicted.y - detection.y

    );

    const gate = clamp(

      Math.max(

        predicted.width,

        predicted.height,

        detection.width,

        detection.height

      ) * 1.5,

      0.12,

      0.30

    );

    if (distance > gate) {

      return Infinity;

    }

    const iou = overlap(

      predicted,

      detection

    );

    const oldArea =

      predicted.width *

      predicted.height;

    const newArea =

      detection.width *

      detection.height;

    const areaDifference = Math.abs(

      Math.log(

        newArea /

        Math.max(0.00001, oldArea)

      )

    );

    return (

      distance / gate +

      (1 - iou) * 0.35 +

      Math.min(areaDifference, 2) * 0.15

    );

  }


  /***********************************************
   * 09｜更新已存在的作品
   ***********************************************/

  function updateTrack(
    track,
    detection,
    now,
    capturedAt
  ) {

    const dt = Math.max(

      0.1,

      (capturedAt -

        track.lastMeasurement) / 1000

    );

    const vx = clamp(

      (detection.x -
        track.measuredX) / dt,

      -CONFIG.MAX_SPEED,

      CONFIG.MAX_SPEED

    );

    const vy = clamp(

      (detection.y -
        track.measuredY) / dt,

      -CONFIG.MAX_SPEED,

      CONFIG.MAX_SPEED

    );

    track.vx = lerp(

      track.vx,

      vx,

      0.55

    );

    track.vy = lerp(

      track.vy,

      vy,

      0.55

    );

    track.measuredX = detection.x;

    track.measuredY = detection.y;

    track.measuredWidth = detection.width;

    track.measuredHeight = detection.height;

    track.targetX = detection.x;

    track.targetY = detection.y;

    track.targetWidth = detection.width;

    track.targetHeight = detection.height;

    track.confidence = detection.confidence;

    track.lastSeen = now;

    track.lastMeasurement = capturedAt;

    track.missed = 0;

    track.visible = true;

    track.state = "detected";

  }


  /***********************************************
   * 10｜多物件配對
   *
   * 每個 AI 辨識結果
   * 最多配對一個既有作品
   ***********************************************/

  function reconcile(detections, now, capturedAt) {

    const candidates = [];

    const existing = tracks.filter(

      track =>

        now - track.lastSeen <

        CONFIG.HOLD_TIME +
        CONFIG.FADE_TIME

    );

    for (const track of existing) {

      detections.forEach(

        (detection, index) => {

          const cost = matchingCost(

            track,

            detection,

            capturedAt

          );

          if (Number.isFinite(cost)) {

            candidates.push({

              track,

              index,

              cost

            });

          }

        }

      );

    }

    candidates.sort(

      (a, b) => a.cost - b.cost

    );

    const matchedTracks = new Set();

    const matchedDetections = new Set();

    for (const candidate of candidates) {

      if (

        matchedTracks.has(
          candidate.track.id
        ) ||

        matchedDetections.has(
          candidate.index
        )

      ) continue;

      updateTrack(

        candidate.track,

        detections[candidate.index],

        now,

        capturedAt

      );

      matchedTracks.add(

        candidate.track.id

      );

      matchedDetections.add(

        candidate.index

      );

    }

    for (const track of existing) {

      if (!matchedTracks.has(track.id)) {

        track.missed++;

        track.state = "occluded";

      }

    }

    detections.forEach(

      (detection, index) => {

        if (

          !matchedDetections.has(index) &&

          tracks.length < CONFIG.MAX_TRACKS

        ) {

          createTrack(

            detection,

            now,

            capturedAt

          );

        }

      }

    );

  }


  /***********************************************
   * 11｜每一畫格平滑更新
   *
   * 不需要每一畫格呼叫 AI
   ***********************************************/

  function update(now = performance.now()) {

    const dt = lastUpdate

      ? clamp(

          (now - lastUpdate) / 1000,

          0,

          0.1

        )

      : 1 / 60;

    lastUpdate = now;

    if (!running) return [];

    const smoothing =

      1 - Math.exp(

        -CONFIG.SMOOTHING * dt

      );

    const remaining = [];

    for (const track of tracks) {

      const missingTime =

        now - track.lastSeen;

      if (

        missingTime >=

        CONFIG.HOLD_TIME +
        CONFIG.FADE_TIME

      ) {

        notify("onExit", {

          id: track.id,

          x: track.x,

          y: track.y

        });

        continue;

      }

      if (missingTime >= CONFIG.HOLD_TIME) {

        track.state = "fading";

        track.alpha = clamp(

          1 -

          (missingTime -
            CONFIG.HOLD_TIME) /

          CONFIG.FADE_TIME,

          0,

          1

        );

      } else {

        track.alpha = lerp(

          track.alpha,

          1,

          smoothing

        );

      }

      let desiredX = track.measuredX;

      let desiredY = track.measuredY;

      if (track.state === "detected") {

        const predictionTime = clamp(

          (now -
            track.lastMeasurement) / 1000,

          0,

          CONFIG.MAX_PREDICTION_TIME / 1000

        );

        desiredX +=

          track.vx * predictionTime;

        desiredY +=

          track.vy * predictionTime;

      }

      if (

        track.state === "occluded" ||

        track.state === "fading"

      ) {

        // 遮擋時保持最後可信位置，
        // 不追蹤手部或其他物品。

        desiredX = track.x;

        desiredY = track.y;

      }

      track.targetX = clamp(

        desiredX,

        0,

        1

      );

      track.targetY = clamp(

        desiredY,

        0,

        1

      );

      const oldX = track.x;

      const oldY = track.y;

      track.x = lerp(

        track.x,

        track.targetX,

        smoothing

      );

      track.y = lerp(

        track.y,

        track.targetY,

        smoothing

      );

      track.width = lerp(

        track.width,

        track.targetWidth,

        smoothing

      );

      track.height = lerp(

        track.height,

        track.targetHeight,

        smoothing

      );

      const speed = dt > 0

        ? Math.hypot(

            track.x - oldX,

            track.y - oldY

          ) / dt

        : 0;

      track.speed = lerp(

        track.speed,

        speed,

        1 - Math.exp(-8 * dt)

      );

      remaining.push(track);

    }

    tracks = remaining;

    return getTracks();

  }


  /***********************************************
   * 12｜排程下一次 AI 辨識
   ***********************************************/

  function schedule(delay) {

    clearTimeout(timer);

    if (!running || document.hidden) {

      return;

    }

    timer = setTimeout(

      detectFrame,

      Math.max(0, delay)

    );

  }


  /***********************************************
   * 13｜真實 AI 自動辨識
   ***********************************************/

  async function detectFrame() {

    if (!running || document.hidden) {

      return;

    }

    if (inFlight) {

      schedule(300);

      return;

    }

    if (!hasAuthorization()) {

      stop("auth-required");

      notify("onAuthRequired");

      return;

    }

    const AI = getAI();

    if (AI.getStatus().busy) {

      schedule(400);

      return;

    }

    const session = generation;

    let nextDelay = CONFIG.DETECT_INTERVAL;

    inFlight = true;

    try {

      const frame = captureFrame();

      if (!frame) {

        nextDelay = 300;

        return;

      }

      lastRequest = performance.now();

      const result = await AI.detect(

        frame.image

      );

      if (

        session !== generation ||

        !running

      ) return;

      if (result.authRequired) {

        stop("auth-required");

        notify("onAuthRequired");

        return;

      }

      if (result.limitReached) {

        usageToday =

          result.usageToday ?? usageToday;

        dailyLimit =

          result.dailyLimit ?? dailyLimit;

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

        result.modelVersion !== 3 ||

        !Array.isArray(result.predictions)

      ) {

        throw new Error(

          result.message ||

          "AI 回傳資料異常"

        );

      }

      const now = performance.now();

      latency = Math.round(

        now - lastRequest

      );

      apiLatency = Number(

        result.elapsedMs || 0

      );

      usageToday =

        result.usageToday ?? usageToday;

      dailyLimit =

        result.dailyLimit ?? dailyLimit;

      const detections =

        normalizePredictions(

          result,

          frame

        );

      reconcile(

        detections,

        now,

        frame.capturedAt

      );

      lastSuccess = now;

      errorCount = 0;

      setState(

        "running",

        detections.length

          ? "已感應到 " +
            detections.length +
            " 個積木作品"

          : "等待 Plus-Plus 積木"

      );

      notify("onDetection", {

        count: detections.length,

        predictions: detections,

        latency,

        apiLatency,

        usageToday,

        dailyLimit

      });

      nextDelay = Math.max(

        100,

        CONFIG.DETECT_INTERVAL -

        (performance.now() - lastRequest)

      );

    } catch (error) {

      if (

        session !== generation ||

        !running

      ) return;

      errorCount++;

      setState(

        "retrying",

        "AI 辨識暫時中斷：" +

        error.message

      );

      nextDelay = Math.min(

        10000,

        1500 * Math.pow(

          2,

          Math.min(errorCount - 1, 3)

        )

      );

      if (errorCount >= 5) {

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
   * 14｜開始自動追蹤
   ***********************************************/

  function start(videoElement, options = {}) {

    if (running) {

      return true;

    }

    if (

      !videoElement ||

      typeof videoElement.videoWidth !== "number"

    ) {

      throw new Error(

        "請提供有效的攝影機 video 元件"

      );

    }

    if (!hasAuthorization()) {

      throw new Error(

        "請先啟用 AI 授權"

      );

    }

    video = videoElement;

    callbacks = options;

    generation++;

    tracks = [];

    running = true;

    lastUpdate = 0;

    lastSuccess = 0;

    errorCount = 0;

    setState(

      "starting",

      "正在啟動即時積木辨識"

    );

    schedule(0);

    return true;

  }


  /***********************************************
   * 15｜停止追蹤
   *
   * 不會登出 AI
   ***********************************************/

  function stop(reason = "stopped") {

    running = false;

    generation++;

    clearTimeout(timer);

    timer = null;

    tracks = [];

    video = null;

    lastUpdate = 0;

    const messages = {

      "stopped": "即時辨識已停止",

      "auth-required":
        "請輸入管理員密碼",

      "limit":
        "已達今日 AI 辨識上限",

      "error":
        "AI 辨識已暫停，請重新啟動"

    };

    setState(

      reason,

      messages[reason] ||

      "即時辨識已停止"

    );

  }


  /***********************************************
   * 16｜取得所有作品
   ***********************************************/

  function getTracks() {

    return tracks.map(

      track => ({

        id: track.id,

        x: track.x,

        y: track.y,

        width: track.width,

        height: track.height,

        area:

          track.width * track.height,

        speed: track.speed,

        confidence: track.confidence,

        alpha: track.alpha,

        visible: track.visible,

        state: track.state,

        bornAt: track.bornAt

      })

    );

  }


  /***********************************************
   * 17｜轉換成畫面像素座標
   ***********************************************/

  function getPixelTracks(width, height) {

    return getTracks().map(

      track => ({

        ...track,

        x: track.x * width,

        y: track.y * height,

        width: track.width * width,

        height: track.height * height,

        area:

          track.area * width * height,

        speed:

          track.speed *

          Math.hypot(width, height) /

          Math.sqrt(2),

        rect: {

          x:

            (track.x -
              track.width / 2) * width,

          y:

            (track.y -
              track.height / 2) * height,

          width:

            track.width * width,

          height:

            track.height * height

        }

      })

    );

  }


  /***********************************************
   * 18｜取得追蹤狀態
   ***********************************************/

  function getStatus() {

    return {

      version: CONFIG.VERSION,

      running,

      inFlight,

      state,

      message,

      trackCount: tracks.length,

      latency,

      apiLatency,

      lastSuccess,

      usageToday,

      dailyLimit,

      errorCount

    };

  }


  /***********************************************
   * 19｜背景分頁暫停辨識
   *
   * 避免不必要的 API 使用量
   ***********************************************/

  document.addEventListener(

    "visibilitychange",

    function () {

      if (document.hidden) {

        clearTimeout(timer);

        timer = null;

      } else if (running) {

        schedule(0);

      }

    }

  );


  /***********************************************
   * 20｜授權失效
   ***********************************************/

  window.addEventListener(

    "mindspace:spatial-ai-auth-changed",

    function (event) {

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
   * 21｜離開頁面
   ***********************************************/

  window.addEventListener(

    "pagehide",

    function () {

      stop();

    }

  );


  /***********************************************
   * 22｜公開追蹤模組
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

})();
