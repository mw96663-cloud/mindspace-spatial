
/*************************************************
 * Mindspace Spatial Hand V1.1.0
 *
 * STEP 2.1.1
 * MediaPipe Hand Landmarker
 *
 * 01 共用現有攝影機
 * 02 單手與雙手辨識
 * 03 食指指尖定位
 * 04 標準化座標
 * 05 隱藏式手部辨識
 * 06 自動啟動與停止
 * 07 隱藏式 Debug
 * 08 本機影像運算
 *************************************************/

(function () {

  "use strict";

  /***********************************************
   * 01｜系統設定
   ***********************************************/

  const CONFIG = {

    VERSION: "1.1.0",

    DEBUG: false,

    MEDIAPIPE_URL:
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/vision_bundle.mjs",

    WASM_URL:
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm",

    MODEL_URL:
      "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",

    MAX_HANDS: 2,

    MIN_DETECTION_CONFIDENCE: 0.5,

    MIN_PRESENCE_CONFIDENCE: 0.5,

    MIN_TRACKING_CONFIDENCE: 0.5,

    INPUT_WIDTH: 640,

    DETECT_INTERVAL: 100,

    MAX_DETECT_INTERVAL: 300,

    MONITOR_INTERVAL: 200,

    MAX_RESULT_AGE: 1000,

HAND_LOST_GRACE: 650,

TIP_SMOOTHING: 0.45,

MAX_SMOOTH_DISTANCE: 0.08,

MAX_ERRORS: 3

  };


  /***********************************************
   * 02｜系統狀態
   ***********************************************/

  let landmarker = null;

  let modelPromise = null;

  let sourceVideo = null;

  let sourceStream = null;

  let monitorTimer = null;

  let frameID = null;

  let lastDetectAt = 0;

  let lastVideoTime = -1;

  let lastResultAt = 0;

  let lastTimestamp = 0;

  let detectInterval = CONFIG.DETECT_INTERVAL;

  let hands = [];

  let debugCanvas = null;

  let debugEnabled = CONFIG.DEBUG;

  const inputCanvas =
    document.createElement("canvas");

  const inputCtx =
    inputCanvas.getContext("2d");

  const state = {

    enabled: true,

    running: false,

    loading: false,

    ready: false,

    detecting: false,

    generation: 0,

    frameCount: 0,

    detectionCount: 0,

    errorCount: 0,

    lastError: "",

    delegate: "",

    inferenceMs: 0,

    fps: 0,

    fpsFrames: 0,

    fpsStartedAt: 0,

    failed: false

  };


  /***********************************************
   * 03｜手部關節連線
   *
   * 只供 Debug 使用。
   ***********************************************/

  const CONNECTIONS = [

    [0, 1], [1, 2], [2, 3], [3, 4],

    [0, 5], [5, 6], [6, 7], [7, 8],

    [5, 9], [9, 10], [10, 11], [11, 12],

    [9, 13], [13, 14], [14, 15], [15, 16],

    [13, 17], [17, 18], [18, 19], [19, 20],

    [0, 17]

  ];


  /***********************************************
   * 04｜基本工具
   ***********************************************/

  function clone(value) {

    return JSON.parse(JSON.stringify(value));

  }


  function clamp(value, min, max) {

    return Math.max(min, Math.min(max, value));

  }


  function emit(name, detail) {

    window.dispatchEvent(

      new CustomEvent(name, {

        detail: detail

      })

    );

  }


  function getWorld() {

    return window.MindspaceSpatialWorld;

  }


  function getAI() {

    return window.MindspaceSpatialAI;

  }


  /***********************************************
   * 05｜取得現有攝影機
   *
   * 不呼叫 getUserMedia。
   * 不建立第二個攝影機。
   ***********************************************/

  function getCameraVideo() {

    const video = document.getElementById("video");

    if (

      !video ||

      !video.srcObject ||

      video.readyState < 2 ||

      video.paused ||

      !video.videoWidth ||

      !video.videoHeight

    ) {

      return null;

    }

    const stream = video.srcObject;

    if (

      typeof stream.getVideoTracks !== "function"

    ) {

      return null;

    }

    const hasLiveTrack = stream

      .getVideoTracks()

      .some(function (track) {

        return track.readyState === "live" &&

          track.enabled;

      });

    return hasLiveTrack ? video : null;

  }


  /***********************************************
   * 06｜確認目前可進行辨識
   ***********************************************/

  function canRun() {

    const world = getWorld();

    const ai = getAI();

    if (

      !state.enabled ||

      state.failed ||

      document.hidden ||

      !world ||

      !ai ||

      !ai.isAuthorized()

    ) {

      return false;

    }

    const status = world.getStatus();

    return Boolean(

      status.running &&

      getCameraVideo()

    );

  }


  /***********************************************
   * 07｜載入 MediaPipe 模型
   ***********************************************/

  async function loadModel() {

    if (landmarker) {

      return landmarker;

    }

    if (modelPromise) {

      return modelPromise;

    }

    state.loading = true;

    state.lastError = "";

    console.info(

      "[Mindspace Hand] 正在載入 MediaPipe"

    );

    modelPromise = (async function () {

      const vision = await import(

        CONFIG.MEDIAPIPE_URL

      );

      const fileset = await vision

        .FilesetResolver

        .forVisionTasks(CONFIG.WASM_URL);

      function createOptions(delegate) {

        return {

          baseOptions: {

            modelAssetPath: CONFIG.MODEL_URL,

            delegate: delegate

          },

          runningMode: "VIDEO",

          numHands: CONFIG.MAX_HANDS,

          minHandDetectionConfidence:

            CONFIG.MIN_DETECTION_CONFIDENCE,

          minHandPresenceConfidence:

            CONFIG.MIN_PRESENCE_CONFIDENCE,

          minTrackingConfidence:

            CONFIG.MIN_TRACKING_CONFIDENCE

        };

      }

      try {

        landmarker = await vision

          .HandLandmarker

          .createFromOptions(

            fileset,

            createOptions("GPU")

          );

        state.delegate = "GPU";

      } catch (gpuError) {

        console.warn(

          "[Mindspace Hand] GPU 初始化失敗，改用 CPU",

          gpuError.message

        );

        landmarker = await vision

          .HandLandmarker

          .createFromOptions(

            fileset,

            createOptions("CPU")

          );

        state.delegate = "CPU";

      }

      state.ready = true;

      state.lastError = "";

      console.info(

        "[Mindspace Hand] MediaPipe Ready",

        state.delegate

      );

      emit("mindspace:hand-ready", {

        version: CONFIG.VERSION,

        delegate: state.delegate

      });

      return landmarker;

    })();

    try {

      return await modelPromise;

    } finally {

      state.loading = false;

      modelPromise = null;

    }

  }


  /***********************************************
   * 08｜清除暫時手部資料
   ***********************************************/

  function clearHands() {

    hands = [];

    lastResultAt = 0;

    clearDebug();

  }


  /***********************************************
   * 09｜整理手部座標
   ***********************************************/

  function normalizeLandmark(point) {

    return {

      x: point.x,

      y: point.y,

      z: point.z

    };

  }


  function normalizeResults(result, now) {

    const landmarks = result.landmarks || [];

    const handedness =

      result.handedness ||

      result.handednesses ||

      [];

    const output =

      document.getElementById("output");

    const width = output

      ? output.width

      : sourceVideo.videoWidth;

    const height = output

      ? output.height

      : sourceVideo.videoHeight;

    return landmarks

      .slice(0, CONFIG.MAX_HANDS)

      .map(function (points, index) {

        if (!points || points.length < 21) {

          return null;

        }

        const tip = points[8];

        if (

          !Number.isFinite(tip.x) ||

          !Number.isFinite(tip.y) ||

          tip.x < 0 ||

          tip.x > 1 ||

          tip.y < 0 ||

          tip.y > 1

        ) {

          return null;

        }

        const category =

          handedness[index] &&

          handedness[index][0];

        return {

          index: index,

          handedness: category

            ? category.categoryName ||

              category.displayName ||

              "Unknown"

            : "Unknown",

          handednessScore: category

            ? category.score

            : null,

          landmarks: points.map(

            normalizeLandmark

          ),

          indexTip: {

            x: tip.x,

            y: tip.y,

            z: tip.z,

            pixelX: tip.x * width,

            pixelY: tip.y * height

          },

          wrist: normalizeLandmark(points[0]),

          thumbTip: normalizeLandmark(points[4]),

          middleTip: normalizeLandmark(points[12]),

          detectedAt: now

        };

      })

      .filter(Boolean);

  }

/***********************************************
 * 09.1｜手部辨識平滑與短暫遺失容錯
 ***********************************************/

function stabilizeHands(nextHands, now) {

  // 單次沒有辨識到手部時，
  // 短暫保留最後一次真實辨識結果。

  if (!nextHands.length) {

    return hands.filter(function (hand) {

      return (

        now - hand.detectedAt <=

        CONFIG.HAND_LOST_GRACE

      );

    });

  }

  const used = new Set();

  return nextHands.map(function (current) {

    let previous = null;

    let previousIndex = -1;

    let nearestDistance = Infinity;

    // 依照左右手與手腕位置配對，
    // 避免雙手的座標互相混合。

    hands.forEach(function (old, index) {

      if (used.has(index)) return;

      if (

        now - old.detectedAt >

        CONFIG.HAND_LOST_GRACE

      ) return;

      if (

        old.handedness !== current.handedness

      ) return;

      const distance = Math.hypot(

        old.wrist.x - current.wrist.x,

        old.wrist.y - current.wrist.y

      );

      if (distance < nearestDistance) {

        nearestDistance = distance;

        previous = old;

        previousIndex = index;

      }

    });

    if (

      !previous ||

      nearestDistance > CONFIG.MAX_SMOOTH_DISTANCE

    ) {

      return current;

    }

    used.add(previousIndex);

    const distance = Math.hypot(

      current.indexTip.x - previous.indexTip.x,

      current.indexTip.y - previous.indexTip.y

    );

    // 手指明顯移動時立即跟隨，
    // 避免光圈拖在原本的位置。

    if (distance > CONFIG.MAX_SMOOTH_DISTANCE) {

      return current;

    }

    const factor = CONFIG.TIP_SMOOTHING;

    const x =

      previous.indexTip.x +

      (current.indexTip.x - previous.indexTip.x) *

      factor;

    const y =

      previous.indexTip.y +

      (current.indexTip.y - previous.indexTip.y) *

      factor;

    const output = document.getElementById("output");

    const width = output

      ? output.width

      : sourceVideo.videoWidth;

    const height = output

      ? output.height

      : sourceVideo.videoHeight;

    current.indexTip.x = x;

    current.indexTip.y = y;

    current.indexTip.pixelX = x * width;

    current.indexTip.pixelY = y * height;

    return current;

  });

}
  /***********************************************
   * 10｜準備低解析度辨識影像
   *
   * Canvas 不會加入 DOM。
   * 不會顯示在互動畫面。
   ***********************************************/

  function prepareInput(video) {

    if (!inputCtx) {

      throw new Error(

        "無法建立手部辨識畫布"

      );

    }

    const scale = Math.min(

      1,

      CONFIG.INPUT_WIDTH /

      Math.max(

        video.videoWidth,

        video.videoHeight

      )

    );

    const width = Math.max(

      1,

      Math.round(video.videoWidth * scale)

    );

    const height = Math.max(

      1,

      Math.round(video.videoHeight * scale)

    );

    if (

      inputCanvas.width !== width ||

      inputCanvas.height !== height

    ) {

      inputCanvas.width = width;

      inputCanvas.height = height;

    }

    inputCtx.drawImage(

      video,

      0,

      0,

      width,

      height

    );

    return inputCanvas;

  }


  /***********************************************
   * 11｜計算辨識效能
   ***********************************************/

  function updatePerformance(now, cost) {

    state.inferenceMs = Math.round(cost);

    state.fpsFrames++;

    if (!state.fpsStartedAt) {

      state.fpsStartedAt = now;

    }

    const elapsed = now - state.fpsStartedAt;

    if (elapsed >= 1000) {

      state.fps = Math.round(

        state.fpsFrames * 1000 / elapsed

      );

      state.fpsFrames = 0;

      state.fpsStartedAt = now;

    }

    // 運算負擔過高時，自動降低辨識頻率。

    const targetInterval = clamp(

      cost * 2.5,

      CONFIG.DETECT_INTERVAL,

      CONFIG.MAX_DETECT_INTERVAL

    );

    detectInterval =

      detectInterval * 0.8 +

      targetInterval * 0.2;

  }


  /***********************************************
   * 12｜即時手部辨識
   ***********************************************/

  function detectFrame(now) {

    frameID = null;

    if (!state.running) return;

    if (

      !canRun() ||

      !sourceVideo ||

      sourceVideo.srcObject !== sourceStream

    ) {

      stopTracking();

      return;

    }

    frameID = requestAnimationFrame(

      detectFrame

    );

    if (

      !landmarker ||

      state.detecting ||

      now - lastDetectAt < detectInterval ||

      sourceVideo.currentTime === lastVideoTime

    ) {

      return;

    }

    lastDetectAt = now;

    lastVideoTime = sourceVideo.currentTime;

    state.detecting = true;

    try {

      const startedAt = performance.now();

      const image = prepareInput(sourceVideo);

      const timestamp = Math.max(

        performance.now(),

        lastTimestamp + 0.01

      );

      lastTimestamp = timestamp;

      const result = landmarker.detectForVideo(

        image,

        timestamp

      );

      const detectedAt = Date.now();

     const nextHands = normalizeResults(

  result,

  detectedAt

);

// 平滑真實手部座標，
// 容許短暫辨識中斷。

hands = stabilizeHands(

  nextHands,

  detectedAt

);

// 只有真正辨識到手部時，
// 才更新有效辨識時間。

if (nextHands.length > 0) {

  lastResultAt = detectedAt;

  state.detectionCount++;

}

state.frameCount++;

      state.errorCount = 0;

      state.lastError = "";

      updatePerformance(

        now,

        performance.now() - startedAt

      );

      if (debugEnabled) {

        drawDebug();

      }

      emit("mindspace:hand-frame", {

        hands: clone(hands),

        detectedAt: detectedAt,

        width: sourceVideo.videoWidth,

        height: sourceVideo.videoHeight

      });

    } catch (error) {

      state.errorCount++;

      state.lastError = String(error.message);

      clearHands();

      console.warn(

        "[Mindspace Hand]",

        state.lastError

      );

      if (

        state.errorCount >= CONFIG.MAX_ERRORS

      ) {

        state.failed = true;

        stopTracking();

        emit("mindspace:hand-error", {

          message: state.lastError

        });

      }

    } finally {

      state.detecting = false;

    }

  }


  /***********************************************
   * 13｜啟動手部辨識
   ***********************************************/

  async function startTracking() {

    if (

      state.running ||

      state.loading ||

      !canRun()

    ) {

      return false;

    }

    const video = getCameraVideo();

    if (!video) return false;

    const stream = video.srcObject;

    const generation = ++state.generation;

    try {

      await loadModel();

      if (

        generation !== state.generation ||

        !canRun() ||

        video.srcObject !== stream

      ) {

        return false;

      }

      sourceVideo = video;

      sourceStream = stream;

      state.running = true;

      state.errorCount = 0;

      state.lastError = "";

      state.fps = 0;

      state.fpsFrames = 0;

      state.fpsStartedAt = performance.now();

      lastDetectAt = 0;

      lastVideoTime = -1;

      detectInterval = CONFIG.DETECT_INTERVAL;

     // 單次辨識錯誤不立即清除手部資料。

hands = hands.filter(function (hand) {

  return (

    Date.now() - hand.detectedAt <=

    CONFIG.HAND_LOST_GRACE

  );

});

      frameID = requestAnimationFrame(

        detectFrame

      );

      console.info(

        "[Mindspace Hand] 隱藏式手部辨識已啟動"

      );

      emit("mindspace:hand-started", {

        version: CONFIG.VERSION,

        delegate: state.delegate

      });

      return true;

    } catch (error) {

      if (generation !== state.generation) {

        return false;

      }

      state.lastError = String(error.message);

      state.failed = true;

      stopTracking();

      console.error(

        "[Mindspace Hand] 初始化失敗",

        state.lastError

      );

      emit("mindspace:hand-error", {

        message: state.lastError

      });

      return false;

    }

  }


  /***********************************************
   * 14｜停止手部辨識
   *
   * 不關閉原本攝影機。
   * 不影響其他 AI 模組。
   ***********************************************/

  function stopTracking() {

    const wasRunning = state.running;

    state.generation++;

    state.running = false;

    state.detecting = false;

    state.fps = 0;

    if (frameID !== null) {

      cancelAnimationFrame(frameID);

      frameID = null;

    }

    sourceVideo = null;

    sourceStream = null;

    lastVideoTime = -1;

    clearHands();

    inputCanvas.width = 1;

    inputCanvas.height = 1;

    if (wasRunning) {

      console.info(

        "[Mindspace Hand] 手部辨識已停止"

      );

      emit("mindspace:hand-stopped", {});

    }

  }


  /***********************************************
   * 15｜監測現有攝影機
   *
   * 攝影機開啟後自動啟動。
   * 攝影機停止後自動停止。
   ***********************************************/

  function monitorCamera() {

    if (!canRun()) {

      if (state.running) {

        stopTracking();

      }

      return;

    }

    const video = getCameraVideo();

    if (

      state.running &&

      video.srcObject !== sourceStream

    ) {

      stopTracking();

    }

    if (

      !state.running &&

      !state.loading

    ) {

      startTracking();

    }

  }


  function startMonitor() {

    if (monitorTimer !== null) return;

    monitorTimer = setInterval(

      monitorCamera,

      CONFIG.MONITOR_INTERVAL

    );

    monitorCamera();

  }


  function stopMonitor() {

    if (monitorTimer !== null) {

      clearInterval(monitorTimer);

      monitorTimer = null;

    }

    stopTracking();

  }


  /***********************************************
   * 16｜隱藏式 Debug Canvas
   *
   * DEBUG=false 時不建立任何畫面元素。
   ***********************************************/

  function ensureDebugCanvas() {

    if (!debugEnabled) return null;

    if (debugCanvas) return debugCanvas;

    const stage = document.getElementById("stage");

    if (!stage) return null;

    debugCanvas = document.createElement("canvas");

    debugCanvas.id = "spatialHandDebug";

    debugCanvas.style.cssText =

      "position:absolute;" +

      "pointer-events:none;" +

      "z-index:99;" +

      "margin:0;" +

      "padding:0;" +

      "border:0;";

    stage.appendChild(debugCanvas);

    return debugCanvas;

  }


  function clearDebug() {

    if (!debugCanvas) return;

    debugCanvas.remove();

    debugCanvas = null;

  }


  /***********************************************
   * 17｜Debug 座標校正
   ***********************************************/

  function drawDebug() {

    if (!debugEnabled) return;

    const output =

      document.getElementById("output");

    const stage =

      document.getElementById("stage");

    if (!output || !stage) return;

    const canvas = ensureDebugCanvas();

    if (!canvas) return;

    const outputRect =

      output.getBoundingClientRect();

    const stageRect =

      stage.getBoundingClientRect();

    if (

      !outputRect.width ||

      !outputRect.height ||

      !output.width ||

      !output.height

    ) {

      clearDebug();

      return;

    }

    const scale = Math.min(

      outputRect.width / output.width,

      outputRect.height / output.height

    );

    const displayWidth = output.width * scale;

    const displayHeight = output.height * scale;

    canvas.style.left = (

      outputRect.left -

      stageRect.left +

      (outputRect.width - displayWidth) / 2

    ) + "px";

    canvas.style.top = (

      outputRect.top -

      stageRect.top +

      (outputRect.height - displayHeight) / 2

    ) + "px";

    canvas.style.width = displayWidth + "px";

    canvas.style.height = displayHeight + "px";

    if (

      canvas.width !== output.width ||

      canvas.height !== output.height

    ) {

      canvas.width = output.width;

      canvas.height = output.height;

    }

    const ctx = canvas.getContext("2d");

    ctx.clearRect(

      0, 0, canvas.width, canvas.height

    );

    hands.forEach(function (hand, index) {

      const points = hand.landmarks;

      const color = index === 0

        ? "#55ffbb"

        : "#ffcc55";

      ctx.strokeStyle = color;

      ctx.fillStyle = color;

      ctx.lineWidth = 2;

      CONNECTIONS.forEach(function (pair) {

        const a = points[pair[0]];

        const b = points[pair[1]];

        ctx.beginPath();

        ctx.moveTo(

          a.x * canvas.width,

          a.y * canvas.height

        );

        ctx.lineTo(

          b.x * canvas.width,

          b.y * canvas.height

        );

        ctx.stroke();

      });

      points.forEach(function (point) {

        ctx.beginPath();

        ctx.arc(

          point.x * canvas.width,

          point.y * canvas.height,

          3,

          0,

          Math.PI * 2

        );

        ctx.fill();

      });

      const tip = hand.indexTip;

      ctx.beginPath();

      ctx.arc(

        tip.x * canvas.width,

        tip.y * canvas.height,

        10,

        0,

        Math.PI * 2

      );

      ctx.stroke();

    });

  }


  /***********************************************
   * 18｜取得有效手部資料
   ***********************************************/

  function getHands() {

    if (

      !state.running ||

      !canRun() ||

      !sourceVideo ||

      sourceVideo.srcObject !== sourceStream ||

      Date.now() - lastResultAt >

        CONFIG.MAX_RESULT_AGE

    ) {

      return [];

    }

    return clone(hands);

  }


  function getFingertips() {

    return getHands().map(function (hand) {

      return {

        handIndex: hand.index,

        handedness: hand.handedness,

        x: hand.indexTip.x,

        y: hand.indexTip.y,

        z: hand.indexTip.z,

        pixelX: hand.indexTip.pixelX,

        pixelY: hand.indexTip.pixelY,

        detectedAt: hand.detectedAt

      };

    });

  }


  /***********************************************
   * 19｜系統診斷
   ***********************************************/

  function getStatus() {

    return {

      version: CONFIG.VERSION,

      enabled: state.enabled,

      running: state.running,

      ready: state.ready,

      loading: state.loading,

      detecting: state.detecting,

      delegate: state.delegate,

      debug: debugEnabled,

      handCount: getHands().length,

      frameCount: state.frameCount,

      detectionCount: state.detectionCount,

      inferenceMs: state.inferenceMs,

      fps: state.fps,

      detectInterval: Math.round(

        detectInterval

      ),

      lastResultAt: lastResultAt,

      errorCount: state.errorCount,

      failed: state.failed,

      lastError: state.lastError,

      cameraShared: Boolean(

        sourceVideo &&

        sourceVideo ===

          document.getElementById("video")

      )

    };

  }


  /***********************************************
   * 20｜開發者控制
   ***********************************************/

  function setDebug(enabled) {

    debugEnabled = Boolean(enabled);

    if (!debugEnabled) {

      clearDebug();

    } else if (state.running) {

      drawDebug();

    }

    return debugEnabled;

  }


  function start() {

    state.enabled = true;

    state.failed = false;

    state.errorCount = 0;

    state.lastError = "";

    startMonitor();

    monitorCamera();

  }


  function stop() {

    state.enabled = false;

    stopMonitor();

  }


  /***********************************************
   * 21｜頁面與授權管理
   ***********************************************/

  document.addEventListener(

    "visibilitychange",

    function () {

      if (document.hidden) {

        stopTracking();

      } else if (state.enabled) {

        monitorCamera();

      }

    }

  );


  window.addEventListener(

    "spatial-ai-auth-changed",

    function (event) {

      if (

        event.detail &&

        event.detail.authorized === false

      ) {

        stopTracking();

      }

    }

  );


  window.addEventListener(

    "pagehide",

    function () {

      setDebug(false);

      stopMonitor();

      // 若模型仍在非同步載入，
      // 完成後由 generation 檢查阻止舊工作啟動。

    }

  );


  window.addEventListener(

    "pageshow",

    function () {

      if (state.enabled) {

        startMonitor();

      }

    }

  );


  /***********************************************
   * 22｜公開接口
   ***********************************************/

  window.MindspaceSpatialHand = {

    version: CONFIG.VERSION,

    start: start,

    stop: stop,

    getStatus: getStatus,

    getHands: getHands,

    getFingertips: getFingertips,

    setDebug: setDebug

  };


  /***********************************************
   * 23｜初始化
   ***********************************************/

  startMonitor();

  console.info(

    "[Mindspace Hand] V1.1.0 Ready",

    "DEBUG:", debugEnabled

  );

})();
