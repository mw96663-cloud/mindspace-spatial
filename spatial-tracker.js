
/*************************************************
 * Mindspace Spatial Tracker V2.0
 *
 * AI Hybrid Tracking
 *
 * Roboflow V3 + Native Canvas Tracking
 *
 * 01 真實 AI 建立作品
 * 02 本機影像特徵比對
 * 03 多作品獨立追蹤
 * 04 AI 定期校正
 * 05 遮擋保護
 * 06 自動適應攝影機比例
 *
 * 相容 spatial-world.js V1.0
 *************************************************/

(function () {

  "use strict";

  const CONFIG = {

    VERSION: "2.0.0",

    MODEL_VERSION: 3,

    AI_INTERVAL: 1200,

    AI_WIDTH: 640,

    LOCAL_WIDTH: 320,

    LOCAL_INTERVAL: 40,

    JPEG_QUALITY: 0.8,

    MIN_CONFIDENCE: 0.40,

    MAX_TRACKS: 24,

    TEMPLATE_SIZE: 12,

    SEARCH_RADIUS: 28,

    SEARCH_STEP: 4,

    MATCH_THRESHOLD: 0.78,

    MIN_TEMPLATE_VARIANCE: 12,

    HOLD_TIME: 2500,

    FADE_TIME: 650,

    MAX_AI_AGE: 6500,

    SMOOTHING: 25,

    MAX_ERRORS: 5

  };


  /***********************************************
   * 01｜影像擷取
   ***********************************************/

  const aiCanvas =
    document.createElement("canvas");

  const aiCtx =
    aiCanvas.getContext("2d", {

      willReadFrequently: true

    });

  const localCanvas =
    document.createElement("canvas");

  const localCtx =
    localCanvas.getContext("2d", {

      willReadFrequently: true

    });


  /***********************************************
   * 02｜追蹤狀態
   ***********************************************/

  let video = null;

  let running = false;

  let inFlight = false;

  let generation = 0;

  let timer = null;

  let nextId = 1;

  let tracks = [];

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

  let localWidth = 320;

  let localHeight = 180;


  /***********************************************
   * 03｜基本工具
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

  function getAI() {

    return window.MindspaceSpatialAI;

  }

  function hasAuthorization() {

    return Boolean(

      getAI()?.isAuthorized()

    );

  }

  function notify(name, data) {

    if (typeof callbacks[name] !== "function") {

      return;

    }

    try {

      callbacks[name](data);

    } catch (error) {

      console.warn(

        "Spatial Tracker callback:",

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
   * 04｜自動適應攝影機
   ***********************************************/

  function prepareCanvas() {

    if (

      !video ||

      !video.videoWidth ||

      !video.videoHeight

    ) return false;

    const aspect =

      video.videoHeight /

      video.videoWidth;

    const nextWidth = CONFIG.LOCAL_WIDTH;

    const nextHeight = Math.max(

      1,

      Math.round(nextWidth * aspect)

    );

    if (

      localCanvas.width !== nextWidth ||

      localCanvas.height !== nextHeight

    ) {

      localWidth = nextWidth;

      localHeight = nextHeight;

      localCanvas.width = localWidth;

      localCanvas.height = localHeight;

      // 攝影機比例改變後，
      // 不繼續使用舊影像模板。

      tracks = [];

      generation++;

      lastVideoTime = -1;

    }

    aiCanvas.width = CONFIG.AI_WIDTH;

    aiCanvas.height = Math.max(

      1,

      Math.round(

        CONFIG.AI_WIDTH * aspect

      )

    );

    return true;

  }


  /***********************************************
   * 05｜擷取本機即時影像
   ***********************************************/

  function captureLocalFrame() {

    if (

      !video ||

      video.readyState < 2

    ) return null;

    localCtx.drawImage(

      video,

      0,

      0,

      localWidth,

      localHeight

    );

    return localCtx.getImageData(

      0,

      0,

      localWidth,

      localHeight

    );

  }


  /***********************************************
   * 06｜擷取 AI 影像
   *
   * 同時保留該次請求的影像，
   * 避免使用錯誤時間點建立模板。
   ***********************************************/

  function captureAIFrame() {

    if (

      !video ||

      video.readyState < 2

    ) return null;

    aiCtx.drawImage(

      video,

      0,

      0,

      aiCanvas.width,

      aiCanvas.height

    );

    localCtx.drawImage(

      aiCanvas,

      0,

      0,

      localWidth,

      localHeight

    );

    const pixels =

      localCtx.getImageData(

        0,

        0,

        localWidth,

        localHeight

      );

    return {

      image: aiCanvas.toDataURL(

        "image/jpeg",

        CONFIG.JPEG_QUALITY

      ),

      pixels,

      width: aiCanvas.width,

      height: aiCanvas.height,

      capturedAt: performance.now()

    };

  }


  /***********************************************
   * 07｜讀取影像特徵
   *
   * 同時保留亮度與色彩資訊。
   ***********************************************/

  function readFeature(image, x, y) {

    const px = clamp(

      Math.round(x),

      0,

      image.width - 1

    );

    const py = clamp(

      Math.round(y),

      0,

      image.height - 1

    );

    const index =

      (py * image.width + px) * 4;

    const r = image.data[index];

    const g = image.data[index + 1];

    const b = image.data[index + 2];

    return [

      (r * 0.299 +

       g * 0.587 +

       b * 0.114),

      r - g,

      b - g

    ];

  }


  /***********************************************
   * 08｜建立作品影像模板
   ***********************************************/

  function buildTemplate(

    image,

    x,

    y,

    width,

    height

  ) {

    const size = CONFIG.TEMPLATE_SIZE;

    const pixelX = x * image.width;

    const pixelY = y * image.height;

    const pixelWidth =

      width * image.width;

    const pixelHeight =

      height * image.height;

    if (

      pixelWidth < 8 ||

      pixelHeight < 8

    ) return null;

    const samples = [];

    let sum = 0;

    let sumSquared = 0;

    for (let row = 0; row < size; row++) {

      for (let col = 0; col < size; col++) {

        const dx =

          ((col + 0.5) / size - 0.5) *

          pixelWidth * 0.90;

        const dy =

          ((row + 0.5) / size - 0.5) *

          pixelHeight * 0.90;

        const feature = readFeature(

          image,

          pixelX + dx,

          pixelY + dy

        );

        samples.push({

          dx,

          dy,

          luma: feature[0],

          colorA: feature[1],

          colorB: feature[2]

        });

        sum += feature[0];

        sumSquared +=

          feature[0] * feature[0];

      }

    }

    const count = samples.length;

    const mean = sum / count;

    const variance = Math.max(

      0,

      sumSquared / count -

      mean * mean

    );

    const contrast = Math.sqrt(variance);

    let colorVariation = 0;

    for (const sample of samples) {

      colorVariation +=

        Math.abs(sample.colorA) +

        Math.abs(sample.colorB);

    }

    colorVariation /= count;

    // 避免沒有足夠特徵的區域
    // 被當成可靠追蹤模板。

    if (

      contrast < CONFIG.MIN_TEMPLATE_VARIANCE &&

      colorVariation < 15

    ) return null;

    return {

      samples,

      mean,

      contrast,

      width: pixelWidth,

      height: pixelHeight

    };

  }


  /***********************************************
   * 09｜計算影像相似度
   ***********************************************/

  function compareTemplate(

    image,

    template,

    centerX,

    centerY

  ) {

    const halfW = template.width * 0.45;

    const halfH = template.height * 0.45;

    if (

      centerX - halfW < 0 ||

      centerY - halfH < 0 ||

      centerX + halfW >= image.width ||

      centerY + halfH >= image.height

    ) return -1;

    let luminanceError = 0;

    let colorError = 0;

    let brightnessDifference = 0;

    const samples = template.samples;

    const count = samples.length;

    // 先估計整體亮度變化。

    for (const sample of samples) {

      const px = Math.round(

        centerX + sample.dx

      );

      const py = Math.round(

        centerY + sample.dy

      );

      const index =

        (py * image.width + px) * 4;

      const r = image.data[index];

      const g = image.data[index + 1];

      const b = image.data[index + 2];

      const luma =

        r * 0.299 +

        g * 0.587 +

        b * 0.114;

      brightnessDifference +=

        luma - sample.luma;

    }

    brightnessDifference = clamp(

      brightnessDifference / count,

      -30,

      30

    );

    // 比對局部亮度及顏色特徵。

    for (const sample of samples) {

      const px = Math.round(

        centerX + sample.dx

      );

      const py = Math.round(

        centerY + sample.dy

      );

      const index =

        (py * image.width + px) * 4;

      const r = image.data[index];

      const g = image.data[index + 1];

      const b = image.data[index + 2];

      const luma =

        r * 0.299 +

        g * 0.587 +

        b * 0.114;

      luminanceError += Math.abs(

        luma -

        sample.luma -

        brightnessDifference

      );

      colorError +=

        Math.abs(

          (r - g) - sample.colorA

        ) +

        Math.abs(

          (b - g) - sample.colorB

        );

    }

    luminanceError /= count;

    colorError /= count * 2;

    const error =

      luminanceError * 0.65 +

      colorError * 0.35;

    return clamp(

      1 - error / 100,

      0,

      1

    );

  }


  /***********************************************
   * 10｜搜尋作品的新位置
   *
   * 先粗略搜尋，再精細搜尋。
   ***********************************************/

  function searchTemplate(

    image,

    template,

    x,

    y,

    radius

  ) {

    const centerX = x * image.width;

    const centerY = y * image.height;

    let best = {

      x: centerX,

      y: centerY,

      score: -1,

      rank: -Infinity

    };

    function evaluate(px, py) {

      const score = compareTemplate(

        image,

        template,

        px,

        py

      );

      if (score < 0) return;

      const distance = Math.hypot(

        px - centerX,

        py - centerY

      );

      // 略微偏好接近原位置的結果，
      // 降低跳到其他相似物件的機率。

      const rank = score -

        distance /

        Math.max(1, radius) * 0.025;

      if (rank > best.rank) {

        best = {

          x: px,

          y: py,

          score,

          rank

        };

      }

    }

    evaluate(centerX, centerY);

    const step = CONFIG.SEARCH_STEP;

    for (

      let dy = -radius;

      dy <= radius;

      dy += step

    ) {

      for (

        let dx = -radius;

        dx <= radius;

        dx += step

      ) {

        evaluate(

          centerX + dx,

          centerY + dy

        );

      }

    }

    if (best.score < 0) return null;

    const fineX = best.x;

    const fineY = best.y;

    for (let dy = -3; dy <= 3; dy++) {

      for (let dx = -3; dx <= 3; dx++) {

        evaluate(

          fineX + dx,

          fineY + dy

        );

      }

    }

    if (

      best.score < CONFIG.MATCH_THRESHOLD

    ) return null;

    return {

      x: best.x / image.width,

      y: best.y / image.height,

      score: best.score

    };

  }


  /***********************************************
   * 11｜整理真實 AI 辨識資料
   ***********************************************/

  function normalizePredictions(

    result,

    frame

  ) {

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

        x: clamp(item.x / width, 0, 1),

        y: clamp(item.y / height, 0, 1),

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
   * 12｜保存 AI 作品模板
   ***********************************************/

  function attachTemplates(

    detections,

    frame,

    currentImage

  ) {

    return detections.map(detection => {

      const template = buildTemplate(

        frame.pixels,

        detection.x,

        detection.y,

        detection.width,

        detection.height

      );

      let currentPosition = null;

      if (template && currentImage) {

        // AI 回傳時積木可能已經移動。
        // 使用原始請求影像的模板，
        // 在現在的畫面重新尋找。

        currentPosition = searchTemplate(

          currentImage,

          template,

          detection.x,

          detection.y,

          40

        );

      }

      return {

        ...detection,

        originalX: detection.x,

        originalY: detection.y,

        x: currentPosition

          ? currentPosition.x

          : detection.x,

        y: currentPosition

          ? currentPosition.y

          : detection.y,

        template,

        currentMatched:

          Boolean(currentPosition),

        localConfidence:

          currentPosition?.score || 0

      };

    });

  }


  /***********************************************
   * 13｜只有 AI 能建立新作品
   ***********************************************/

  function createTrack(detection, now) {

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

      aiX: detection.originalX,

      aiY: detection.originalY,

      confidence: detection.confidence,

      localConfidence:

        detection.localConfidence,

      template: detection.template,

      alpha: 0,

      speed: 0,

      bornAt: now,

      lastSeen: now,

      lastAISeen: now,

      lastLocalSeen:

        detection.currentMatched ? now : 0,

      localMisses: 0,

      state: "detected",

      visible: true

    };

    tracks.push(track);

    notify("onEnter", {

      id: track.id,

      x: track.x,

      y: track.y,

      width: track.width,

      height: track.height,

      confidence: track.confidence

    });

    return track;

  }


  /***********************************************
   * 14｜多作品位置配對
   ***********************************************/

  function matchingCost(track, detection) {

    const distance = Math.hypot(

      track.targetX - detection.x,

      track.targetY - detection.y

    );

    const oldDistance = Math.hypot(

      track.aiX - detection.originalX,

      track.aiY - detection.originalY

    );

    const gate = clamp(

      Math.max(

        track.width,

        track.height,

        detection.width,

        detection.height

      ) * 1.5,

      0.10,

      0.28

    );

    const effectiveDistance =

      detection.currentMatched

        ? distance

        : Math.min(

            distance,

            oldDistance + 0.04

          );

    if (effectiveDistance > gate) {

      return Infinity;

    }

    const oldArea =

      track.width * track.height;

    const newArea =

      detection.width * detection.height;

    const areaError = Math.abs(

      Math.log(

        newArea /

        Math.max(0.00001, oldArea)

      )

    );

    return effectiveDistance / gate +

      Math.min(areaError, 2) * 0.2;

  }


  /***********************************************
   * 15｜AI 校正既有作品
   ***********************************************/

  function correctTrack(

    track,

    detection,

    now

  ) {

    const recentlyTracked =

      track.lastLocalSeen > 0 &&

      now - track.lastLocalSeen < 250;

    track.aiX = detection.originalX;

    track.aiY = detection.originalY;

    track.lastAISeen = now;

    track.confidence = detection.confidence;

    track.lastSeen = now;

    track.targetWidth = detection.width;

    track.targetHeight = detection.height;

    // 有可靠的本機位置時，
    // 不直接跳回延遲的 AI 座標。

    if (detection.currentMatched) {

      track.targetX = detection.x;

      track.targetY = detection.y;

      track.localConfidence =

        detection.localConfidence;

      track.lastLocalSeen = now;

      track.localMisses = 0;

    } else if (!recentlyTracked) {

      track.targetX = detection.x;

      track.targetY = detection.y;

    }

    // 模板只由 AI 確認的影像更新，
    // 避免持續學習到手部或背景。

    if (

      detection.template &&

      (

        detection.currentMatched ||

        !track.template

      )

    ) {

      track.template = detection.template;

    }

    track.state = "detected";

  }


  /***********************************************
   * 16｜整合 AI 多作品辨識
   ***********************************************/

  function reconcile(detections, now) {

    const candidates = [];

    for (const track of tracks) {

      detections.forEach(

        (detection, index) => {

          const cost = matchingCost(

            track,

            detection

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

    const usedTracks = new Set();

    const usedDetections = new Set();

    for (const candidate of candidates) {

      if (

        usedTracks.has(candidate.track.id) ||

        usedDetections.has(candidate.index)

      ) continue;

      correctTrack(

        candidate.track,

        detections[candidate.index],

        now

      );

      usedTracks.add(candidate.track.id);

      usedDetections.add(candidate.index);

    }

    detections.forEach(

      (detection, index) => {

        if (

          !usedDetections.has(index) &&

          tracks.length < CONFIG.MAX_TRACKS

        ) {

          createTrack(detection, now);

        }

      }

    );

    // AI 暫時沒有辨識到作品，
    // 不立即刪除本機追蹤。

    for (const track of tracks) {

      if (

        now - track.lastAISeen >

          CONFIG.AI_INTERVAL * 2 &&

        now - track.lastLocalSeen > 250

      ) {

        track.state = "occluded";

      }

    }

  }


  /***********************************************
   * 17｜本機即時追蹤
   ***********************************************/

  function updateLocalTracking(now) {

    if (

      !running ||

      document.hidden ||

      !video ||

      video.readyState < 2 ||

      now - lastLocal < CONFIG.LOCAL_INTERVAL

    ) return;

    if (video.currentTime === lastVideoTime) {

      return;

    }

    lastVideoTime = video.currentTime;

    lastLocal = now;

    const startedAt = performance.now();

    const image = captureLocalFrame();

    if (!image) return;

    // 已經由 AI 確認的作品，
    // 才能進行本機追蹤。

    const ordered = [...tracks].sort(

      (a, b) =>

        b.localConfidence -

        a.localConfidence

    );

    const claimedPositions = [];

    for (const track of ordered) {

      if (!track.template) continue;

      if (

        now - track.lastAISeen >

        CONFIG.MAX_AI_AGE

      ) {

        continue;

      }

      const searchRadius = clamp(

        CONFIG.SEARCH_RADIUS +

        Math.min(track.localMisses, 4) * 3,

        20,

        40

      );

      const result = searchTemplate(

        image,

        track.template,

        track.targetX,

        track.targetY,

        searchRadius

      );

      if (!result) {

        track.localMisses++;

        track.localConfidence = 0;

        if (track.localMisses >= 3) {

          track.state = "occluded";

        }

        continue;

      }

      // 避免多個作品同時吸附到
      // 同一個影像位置。

      const duplicate =

        claimedPositions.some(position => {

          const distance = Math.hypot(

            result.x - position.x,

            result.y - position.y

          );

          return distance < Math.max(

            0.015,

            Math.min(

              track.width,

              position.width

            ) * 0.30

          );

        });

      if (duplicate) {

        track.localMisses++;

        track.state = "occluded";

        continue;

      }

      track.targetX = result.x;

      track.targetY = result.y;

      track.localConfidence = result.score;

      track.lastLocalSeen = now;

      track.lastSeen = now;

      track.localMisses = 0;

      track.state = "detected";

      claimedPositions.push({

        x: result.x,

        y: result.y,

        width: track.width

      });

    }

    localCost = Math.round(

      performance.now() - startedAt

    );

    localFrames++;

    if (!fpsStartedAt) {

      fpsStartedAt = now;

    }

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
   * 18｜每一畫格更新視覺位置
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

    updateLocalTracking(now);

    const smoothing =

      1 - Math.exp(

        -CONFIG.SMOOTHING * dt

      );

    const remaining = [];

    for (const track of tracks) {

      const missingTime =

        now - track.lastSeen;

      const aiAge =

        now - track.lastAISeen;

      const fadeAge = Math.max(

        missingTime - CONFIG.HOLD_TIME,

        aiAge - CONFIG.MAX_AI_AGE

      );

      if (fadeAge >= CONFIG.FADE_TIME) {

        notify("onExit", {

          id: track.id,

          x: track.x,

          y: track.y

        });

        continue;

      }

      if (fadeAge > 0) {

        track.state = "fading";

        track.alpha = clamp(

          1 - fadeAge / CONFIG.FADE_TIME,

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

      const oldX = track.x;

      const oldY = track.y;

      // 本機位置更新後，
      // 圓圈直接朝新位置移動。

      if (track.state === "detected") {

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

      }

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

      const speed = Math.hypot(

        track.x - oldX,

        track.y - oldY

      ) / dt;

      track.speed = lerp(

        track.speed,

        speed,

        1 - Math.exp(-12 * dt)

      );

      remaining.push(track);

    }

    tracks = remaining;

    return getTracks();

  }


  /***********************************************
   * 19｜AI 辨識排程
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
   * 20｜真實 Roboflow AI 辨識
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

    if (!prepareCanvas()) {

      schedule(300);

      return;

    }

    const session = generation;

    let nextDelay = CONFIG.AI_INTERVAL;

    const startedAt = performance.now();

    inFlight = true;

    try {

      const frame = captureAIFrame();

      if (!frame) {

        nextDelay = 300;

        return;

      }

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

        result.modelVersion !==

          CONFIG.MODEL_VERSION ||

        !Array.isArray(result.predictions)

      ) {

        throw new Error(

          result.message ||

          "AI 回傳資料異常"

        );

      }

      latency = Math.round(

        performance.now() - startedAt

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

      const currentImage =

        captureLocalFrame();

      const prepared = attachTemplates(

        detections,

        frame,

        currentImage

      );

      const now = performance.now();

      reconcile(prepared, now);

      lastSuccess = now;

      errorCount = 0;

      setState(

        "running",

        "AI 混合追蹤 · " +

        tracks.length +

        " 個作品 · 本機 " +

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

      nextDelay = Math.max(

        100,

        CONFIG.AI_INTERVAL -

        (performance.now() - startedAt)

      );

    } catch (error) {

      if (

        session !== generation ||

        !running

      ) return;

      errorCount++;

      setState(

        "retrying",

        "AI 暫時中斷：" +

        error.message

      );

      nextDelay = Math.min(

        10000,

        1500 * Math.pow(

          2,

          Math.min(errorCount - 1, 3)

        )

      );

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
   * 21｜啟動混合追蹤
   ***********************************************/

  function start(videoElement, options = {}) {

    if (running) return true;

    if (

      !videoElement ||

      typeof videoElement.videoWidth !== "number"

    ) {

      throw new Error(

        "找不到有效的攝影機影像"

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

    lastLocal = 0;

    lastVideoTime = -1;

    lastSuccess = 0;

    localFPS = 0;

    localCost = 0;

    localFrames = 0;

    fpsStartedAt = 0;

    errorCount = 0;

    prepareCanvas();

    setState(

      "starting",

      "正在啟動 AI 混合追蹤"

    );

    schedule(0);

    return true;

  }


  /***********************************************
   * 22｜停止追蹤
   *
   * 不登出 AI。
   ***********************************************/

  function stop(reason = "stopped") {

    running = false;

    generation++;

    clearTimeout(timer);

    timer = null;

    tracks = [];

    video = null;

    lastUpdate = 0;

    lastLocal = 0;

    localFPS = 0;

    localCost = 0;

    const messages = {

      stopped: "即時追蹤已停止",

      "auth-required":

        "請輸入管理員密碼",

      limit:

        "已達今日 AI 辨識上限",

      error:

        "AI 追蹤已暫停"

    };

    setState(

      reason,

      messages[reason] ||

      "即時追蹤已停止"

    );

  }


  /***********************************************
   * 23｜公開作品資料
   *
   * 保持與 spatial-world.js V1.0 相容。
   ***********************************************/

  function getTracks() {

    return tracks.map(track => ({

      id: track.id,

      x: track.x,

      y: track.y,

      width: track.width,

      height: track.height,

      area: track.width * track.height,

      speed: track.speed,

      confidence: track.confidence,

      localConfidence: track.localConfidence,

      alpha: track.alpha,

      visible: track.visible,

      state: track.state,

      bornAt: track.bornAt

    }));

  }


  /***********************************************
   * 24｜轉換成畫面像素座標
   ***********************************************/

  function getPixelTracks(width, height) {

    return getTracks().map(track => ({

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

        width: track.width * width,

        height: track.height * height

      }

    }));

  }


  /***********************************************
   * 25｜系統效能資訊
   ***********************************************/

  function getStatus() {

    return {

      version: CONFIG.VERSION,

      mode: "ai-hybrid-tracking",

      running,

      inFlight,

      state,

      message,

      trackCount: tracks.length,

      latency,

      apiLatency,

      localFPS,

      localCost,

      localWidth,

      localHeight,

      cameraWidth:

        video?.videoWidth || 0,

      cameraHeight:

        video?.videoHeight || 0,

      lastSuccess,

      usageToday,

      dailyLimit,

      errorCount

    };

  }


  /***********************************************
   * 26｜背景分頁管理
   ***********************************************/

  document.addEventListener(

    "visibilitychange",

    function () {

      if (document.hidden) {

        clearTimeout(timer);

        timer = null;

      } else if (running) {

        tracks = [];

        lastLocal = 0;

        lastVideoTime = -1;

        generation++;

        schedule(0);

      }

    }

  );


  /***********************************************
   * 27｜AI 授權失效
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
   * 28｜離開頁面
   ***********************************************/

  window.addEventListener(

    "pagehide",

    function () {

      stop();

    }

  );


  /***********************************************
   * 29｜公開模組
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

    "Mindspace Spatial Tracker V2.0",

    "AI Hybrid Tracking Ready"

  );

})();
