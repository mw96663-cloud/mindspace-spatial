
/*************************************************
 * Mindspace Spatial Anchor V1.0.0
 *
 * STEP 2.1.2
 *
 * 01 MediaPipe + Roboflow 座標整合
 * 02 食指指向姿勢判斷
 * 03 多作品空間配對
 * 04 指尖相對位置
 * 05 穩定停留判斷
 * 06 模糊配對排除
 * 07 攝影機來源隔離
 * 08 隱藏式背景運算
 * 09 保留語音定位整合接口
 *************************************************/

(function () {

  "use strict";

  /***********************************************
   * 01｜系統設定
   ***********************************************/

const CONFIG = {

  VERSION: "1.2.2",

  UPDATE_INTERVAL: 100,

  DWELL_TIME: 450,
SKILL_DWELL_TIME: 800,

SKILL_MIN_SAMPLES: 4,

SKILL_MAX_SAMPLE_AGE: 350,

SKILL_MAX_RELATIVE_MOVEMENT: 0.10,
  MIN_SAMPLES: 3,

  MAX_SAMPLE_GAP: 1000,

  MAX_HAND_AGE: 1000,

  MAX_TRACK_AGE: 1000,

  MAX_ANCHOR_AGE: 2000,

  MIN_CONFIDENCE: 0.40,

  MIN_ALPHA: 0.75,

  MAX_TRACK_SPEED: 0.12,

  MAX_TIP_MOVEMENT: 0.045,

  MAX_RELATIVE_MOVEMENT: 0.18,

  INDEX_MIN_ANGLE: 140,

  OTHER_FINGER_MAX_ANGLE: 160,

  MIN_CURLED_FINGERS: 2,

  BOUNDARY_MARGIN: 0.018

};

  /***********************************************
   * 02｜系統狀態
   ***********************************************/

  let timer = null;

  let sourceStream = null;

  let sourceWidth = 0;

  let sourceHeight = 0;

  let candidate = null;

  let anchor = null;

  let lastWorkerFrame = null;

  let lastWorkerAt = 0;

  let lastHandSampleAt = 0;

  let cameraSession = 0;

  const state = {

    enabled: true,

    running: false,

    status: "WAITING_CAMERA",

    handCount: 0,

    pointingCount: 0,

    trackCount: 0,

    updateCount: 0,

    matchCount: 0,

    lastError: ""

  };

  /***********************************************
   * 03｜基本工具
   ***********************************************/

  function clone(value) {

    return JSON.parse(JSON.stringify(value));

  }

  function clamp(value, min, max) {

    return Math.max(min, Math.min(max, value));

  }

  function getAI() {

    return window.MindspaceSpatialAI;

  }

  function getWorld() {

    return window.MindspaceSpatialWorld;

  }

  function getTracker() {

    return window.MindspaceSpatialTracker;

  }

  function getHand() {

    return window.MindspaceSpatialHand;

  }

  function getVideo() {

    return document.getElementById("video");

  }

  function emit(name, detail) {

    window.dispatchEvent(

      new CustomEvent(name, {

        detail: detail

      })

    );

  }

  function distance(a, b) {

    return Math.hypot(

      a.x - b.x,

      a.y - b.y

    );

  }

  /***********************************************
   * 04｜清除暫時定位資料
   ***********************************************/

  function clearAnchor(reason) {

    const hadAnchor = Boolean(anchor);

    candidate = null;

    anchor = null;

    lastHandSampleAt = 0;

    if (hadAnchor) {

      emit("mindspace:anchor-lost", {

        reason: reason || "RESET"

      });

    }

  }

  function resetSource(reason) {

    clearAnchor(reason);

    sourceStream = null;

    sourceWidth = 0;

    sourceHeight = 0;

    lastWorkerFrame = null;

    lastWorkerAt = 0;

    state.running = false;

    state.handCount = 0;

    state.pointingCount = 0;

    state.trackCount = 0;

  }

function reject(reason) {

  state.status = reason;

  const now = Date.now();

  if (

    candidate &&

    now - candidate.lastSampleAt >
      CONFIG.MAX_SAMPLE_GAP

  ) {

    candidate = null;

  }

  // 保留最後有效定位。
  // 不覆蓋真正的失敗原因。
  // Bridge 仍然可以判斷多手或多作品配對錯誤。

  return null;

}

  /***********************************************
   * 05｜確認攝影機與必要模組
   ***********************************************/

  function canRun() {

    const ai = getAI();

    const world = getWorld();

    const tracker = getTracker();

    const hand = getHand();

    const video = getVideo();

    if (

      !state.enabled ||

      document.hidden ||

      !ai ||

      !world ||

      !tracker ||

      !hand ||

      !video ||

      !ai.isAuthorized() ||

      !world.getStatus().running ||
!tracker.getStatus().running ||

!video.srcObject ||

      video.paused ||

      video.readyState < 2 ||

      !video.videoWidth ||

      !video.videoHeight

    ) {

      return false;

    }

    return video.srcObject

      .getVideoTracks()

      .some(function (track) {

        return track.readyState === "live" &&

          track.enabled;

      });

  }

  /***********************************************
   * 06｜同步攝影機來源
   ***********************************************/

  function syncSource() {

    const video = getVideo();

    if (!video || !video.srcObject) {

      return false;

    }

    if (

      sourceStream !== video.srcObject ||

      sourceWidth !== video.videoWidth ||

      sourceHeight !== video.videoHeight

    ) {

      resetSource("CAMERA_CHANGED");

      sourceStream = video.srcObject;

      sourceWidth = video.videoWidth;

      sourceHeight = video.videoHeight;

      cameraSession++;

    }

    return true;

  }

  /***********************************************
   * 07｜確認 Tracker 資料新鮮度
   ***********************************************/

  function hasFreshTracks(now) {

    const tracker = getTracker();

    const status = tracker.getStatus();

    const frame = status.lastWorkerFrame;

    if (!status.running || !frame) {

      lastWorkerFrame = null;

      lastWorkerAt = 0;

      return false;

    }

    if (frame !== lastWorkerFrame) {

      lastWorkerFrame = frame;

      lastWorkerAt = now;

    }

    return (

      lastWorkerAt > 0 &&

      now - lastWorkerAt <=

        CONFIG.MAX_TRACK_AGE

    );

  }

  /***********************************************
   * 08｜計算手指關節角度
   *
   * 使用影像比例修正後的 2D 座標。
   * 不將 MediaPipe Z 當成真實桌面高度。
   ***********************************************/

  function jointAngle(a, b, c) {

    if (!a || !b || !c) return null;

    const aspect =

      sourceWidth / Math.max(sourceHeight, 1);

    const ux = (a.x - b.x) * aspect;

    const uy = a.y - b.y;

    const vx = (c.x - b.x) * aspect;

    const vy = c.y - b.y;

    const lengthU = Math.hypot(ux, uy);

    const lengthV = Math.hypot(vx, vy);

    if (

      lengthU < 0.00001 ||

      lengthV < 0.00001

    ) {

      return null;

    }

    const cosine = clamp(

      (ux * vx + uy * vy) /

        (lengthU * lengthV),

      -1,

      1

    );

    return Math.acos(cosine) *

      180 / Math.PI;

  }

  /***********************************************
   * 09｜判斷食指指向姿勢
   *
   * 食指伸直。
   * 其餘三指至少兩指彎曲。
   *
   * 此處只是姿勢篩選，
   * 不代表兒童已經提出造型要求。
   ***********************************************/

  function isPointing(hand) {

    if (

      !hand ||

      !Array.isArray(hand.landmarks) ||

      hand.landmarks.length < 21

    ) {

      return false;

    }

    const p = hand.landmarks;

    const valid = p.every(function (point) {

      return point &&

        Number.isFinite(point.x) &&

        Number.isFinite(point.y);

    });

    if (!valid) return false;

    const indexPIP = jointAngle(

      p[5], p[6], p[7]

    );

    const indexDIP = jointAngle(

      p[6], p[7], p[8]

    );

    if (

      indexPIP === null ||

      indexDIP === null ||

      indexPIP < CONFIG.INDEX_MIN_ANGLE ||

      indexDIP < CONFIG.INDEX_MIN_ANGLE

    ) {

      return false;

    }

    const otherAngles = [

      jointAngle(p[9], p[10], p[11]),

      jointAngle(p[13], p[14], p[15]),

      jointAngle(p[17], p[18], p[19])

    ];

    const curled = otherAngles.filter(

      function (angle) {

        return angle !== null &&

          angle < CONFIG.OTHER_FINGER_MAX_ANGLE;

      }

    ).length;

    return curled >= CONFIG.MIN_CURLED_FINGERS;

  }

  /***********************************************
   * 10｜取得有效手部資料
   ***********************************************/

  function getFreshHands(now) {

    return getHand()

      .getHands()

      .filter(function (hand) {

        if (!hand || !hand.indexTip) {

          return false;

        }

        const age = now - hand.detectedAt;

        const tip = hand.indexTip;

        return (

          age >= 0 &&

          age <= CONFIG.MAX_HAND_AGE &&

          Number.isFinite(tip.x) &&

          Number.isFinite(tip.y) &&

          tip.x >= 0 && tip.x <= 1 &&

          tip.y >= 0 && tip.y <= 1

        );

      });

  }

  /***********************************************
   * 11｜取得有效積木追蹤資料
   ***********************************************/

  function getVisibleTracks() {

    return getTracker()

      .getTracks()

      .filter(function (track) {

        return (

          track.visible === true &&

          track.state === "detected" &&

          track.confidence >=

            CONFIG.MIN_CONFIDENCE &&

          track.alpha >= CONFIG.MIN_ALPHA &&

          Number.isFinite(track.x) &&

          Number.isFinite(track.y) &&

          Number.isFinite(track.width) &&

          Number.isFinite(track.height) &&

          Number.isFinite(track.speed) &&

          track.width > 0 &&

          track.height > 0

        );

      });

  }

  /***********************************************
   * 12｜計算作品邊界
   *
   * Tracker 的 x、y 為中心點。
   ***********************************************/

  function getBounds(track) {

    return {

      left: track.x - track.width / 2,

      top: track.y - track.height / 2,

      right: track.x + track.width / 2,

      bottom: track.y + track.height / 2,

      width: track.width,

      height: track.height

    };

  }

  function containsPoint(bounds, point, margin) {

    return (

      point.x >= bounds.left - margin &&

      point.x <= bounds.right + margin &&

      point.y >= bounds.top - margin &&

      point.y <= bounds.bottom + margin

    );

  }

  /***********************************************
   * 13｜指尖與作品配對
   *
   * 不強制選擇距離最近的作品。
   * 多個作品重疊時拒絕配對。
   ***********************************************/

  function matchTrack(tip, tracks) {

    const matches = tracks.filter(

      function (track) {

        return containsPoint(

          getBounds(track),

          tip,

          CONFIG.BOUNDARY_MARGIN

        );

      }

    );

    if (matches.length === 0) {

      return {

        success: false,

        reason: "NO_MATCH"

      };

    }

    if (matches.length > 1) {

      return {

        success: false,

        reason: "AMBIGUOUS_TRACK"

      };

    }

    const track = matches[0];

    const bounds = getBounds(track);

    if (

      !containsPoint(bounds, tip, 0)

    ) {

      return {

        success: false,

        reason: "OUTSIDE_CREATION"

      };

    }

    if (

      track.speed > CONFIG.MAX_TRACK_SPEED

    ) {

      return {

        success: false,

        reason: "CREATION_MOVING"

      };

    }

    return {

      success: true,

      track: track,

      bounds: bounds

    };

  }

  /***********************************************
   * 14｜計算作品相對座標
   ***********************************************/

  function relativePosition(tip, bounds) {

    return {

      u: clamp(

        (tip.x - bounds.left) /

          bounds.width,

        0,

        1

      ),

      v: clamp(

        (tip.y - bounds.top) /

          bounds.height,

        0,

        1

      )

    };

  }

  /***********************************************
   * 15｜建立候選定位
   ***********************************************/

  function createCandidate(

    hand,

    track,

    relative,

    now

  ) {

    return {

      trackId: track.id,

      trackBornAt: track.bornAt,

      cameraSession: cameraSession,

      handedness: hand.handedness,

      handIndex: hand.index,

      startedAt: now,

      lastSampleAt: now,

      sampleCount: 1,

      initialTip: {

        x: hand.indexTip.x,

        y: hand.indexTip.y

      },

      initialRelative: {

        u: relative.u,

        v: relative.v

      },

      u: relative.u,

      v: relative.v

    };

  }

  /***********************************************
   * 16｜判斷指尖是否穩定停留
   ***********************************************/

  function candidateIsStable(

    hand,

    track,

    relative,

    now

  ) {

    if (!candidate) return false;

    if (

      candidate.trackId !== track.id ||

      candidate.trackBornAt !== track.bornAt ||

      candidate.cameraSession !== cameraSession ||

      candidate.handedness !== hand.handedness ||

      candidate.handIndex !== hand.index ||

      now - candidate.lastSampleAt >

        CONFIG.MAX_SAMPLE_GAP

    ) {

      return false;

    }

    const tipMovement = distance(

      candidate.initialTip,

      hand.indexTip

    );

    const relativeMovement = Math.hypot(

      candidate.initialRelative.u - relative.u,

      candidate.initialRelative.v - relative.v

    );

    return (

      tipMovement <= CONFIG.MAX_TIP_MOVEMENT &&

      relativeMovement <=

        CONFIG.MAX_RELATIVE_MOVEMENT

    );

  }

  /***********************************************
   * 17｜建立正式定位結果
   *
   * 只代表空間配對成立。
   * 不會呼叫 AI 或生成造型。
   ***********************************************/

  function buildAnchor(

    hand,

    track,

    bounds,

    now

  ) {

    const u = candidate.u;

    const v = candidate.v;

    const x = bounds.left + u * bounds.width;

    const y = bounds.top + v * bounds.height;

    const output =

      document.getElementById("output");

    const width = output

      ? output.width

      : sourceWidth;

    const height = output

      ? output.height

      : sourceHeight;

    return {

      trackId: track.id,

      roleId: String(track.id),

      trackBornAt: track.bornAt,

      cameraSession: cameraSession,

      handIndex: hand.index,

      handedness: hand.handedness,

      x: x,

      y: y,

      u: u,

      v: v,

      pixelX: x * width,

      pixelY: y * height,

      bounds: {

        x: bounds.left,

        y: bounds.top,

        width: bounds.width,

        height: bounds.height

      },

      confidence: track.confidence,

      dwellMs: now - candidate.startedAt,

      sampleCount: candidate.sampleCount,

      detectedAt: hand.detectedAt,

      updatedAt: now,

      mode: "2D_BOUNDING_BOX",

      confirmed: false

    };

  }

  /***********************************************
   * 18｜主要配對運算
   ***********************************************/

  function update() {

    state.updateCount++;

    if (!canRun()) {

      resetSource("WAITING_CAMERA");

      state.status = "WAITING_CAMERA";

      return;

    }

    if (!syncSource()) {

      state.status = "WAITING_CAMERA";

      return;

    }

    state.running = true;

    const now = Date.now();

    if (!hasFreshTracks(now)) {

      state.trackCount = 0;

      reject("WAITING_TRACKER");

      return;

    }

    const hands = getFreshHands(now);

    const tracks = getVisibleTracks();

    state.handCount = hands.length;

    state.trackCount = tracks.length;

    const pointingHands = hands.filter(

      isPointing

    );

    state.pointingCount = pointingHands.length;

    if (!hands.length) {

      reject("NO_HAND");

      return;

    }

    if (!pointingHands.length) {

      reject("NOT_POINTING");

      return;

    }

    if (pointingHands.length > 1) {

      reject("AMBIGUOUS_HAND");

      return;

    }

    if (!tracks.length) {

      reject("NO_CREATION");

      return;

    }

    const hand = pointingHands[0];

    const tip = hand.indexTip;

    const match = matchTrack(tip, tracks);

    if (!match.success) {

      reject(match.reason);

      return;

    }

    const track = match.track;

    const bounds = match.bounds;

    const relative = relativePosition(

      tip,

      bounds

    );

    // 不重複計算同一筆 MediaPipe 結果。

    if (

      hand.detectedAt === lastHandSampleAt

    ) {

      if (

        candidate &&

        now - candidate.lastSampleAt >

          CONFIG.MAX_SAMPLE_GAP

      ) {

        reject("STALE_HAND");

      }

      return;

    }

    lastHandSampleAt = hand.detectedAt;

    if (

      !candidateIsStable(

        hand,

        track,

        relative,

        now

      )

    ) {

     // 保留最後有效的定位光圈。
// 等新位置穩定後再更新 anchor。

candidate = null;

      lastHandSampleAt = hand.detectedAt;

      candidate = createCandidate(

        hand,

        track,

        relative,

        now

      );

      state.status = "HOLDING";

      return;

    }

    candidate.lastSampleAt = now;

    candidate.sampleCount++;

    // 平滑相對座標，降低手指微小抖動。

    candidate.u =

      candidate.u * 0.65 +

      relative.u * 0.35;

    candidate.v =

      candidate.v * 0.65 +

      relative.v * 0.35;

    const dwell = now - candidate.startedAt;

    if (

      dwell < CONFIG.DWELL_TIME ||

      candidate.sampleCount < CONFIG.MIN_SAMPLES

    ) {

      state.status = "HOLDING";

      return;

    }

    const firstMatch = !anchor;

    anchor = buildAnchor(

      hand,

      track,

      bounds,

      now

    );

    state.status = "MATCHED";

    if (firstMatch) {

      state.matchCount++;

      emit(

        "mindspace:anchor-ready",

        clone(anchor)

      );

    }

  }

  /***********************************************
   * 19｜安全更新
   ***********************************************/

  function safeUpdate() {

    try {

      update();

      state.lastError = "";

    } catch (error) {

      resetSource("ERROR");

      state.status = "ERROR";

      state.lastError = error.message;

    }

  }

  /***********************************************
   * 20｜取得目前有效定位
   *
   * 不回傳過期位置。
   * 不將背景配對視為兒童確認。
   ***********************************************/

 function getAnchor() {

  if (

    !anchor ||

    !canRun() ||

    !state.running

  ) {

    return null;

  }

  const video = getVideo();

  if (

    !video ||

    video.srcObject !== sourceStream ||

    video.videoWidth !== sourceWidth ||

    video.videoHeight !== sourceHeight ||

    anchor.cameraSession !== cameraSession

  ) {

    return null;

  }

  // 使用既有定位解析功能，
  // 確認仍然是同一個實體作品。
  // 如果兒童正在重新指定位置，
// 而新位置與原本位置差異明顯，
// 暫時不允許確認舊位置。

if (

  candidate &&

  Date.now() - candidate.lastSampleAt <=
    CONFIG.MAX_SAMPLE_GAP

) {

  const sameCreation =

    candidate.trackId === anchor.trackId &&

    candidate.trackBornAt === anchor.trackBornAt;

  const positionDifference = Math.hypot(

    candidate.u - anchor.u,

    candidate.v - anchor.v

  );

  if (

    !sameCreation ||

    (

      state.status === "HOLDING" &&

      positionDifference > 0.18

    )

  ) {

    return null;

  }

}
  const resolved = resolvePosition(anchor);

  if (!resolved) {

    // 暫時找不到作品時不刪除定位。
    // 等原本的作品重新被辨識後恢復。

    return null;

  }

  // 保留原始定位身分及相對座標，
  // 只更新目前畫面上的顯示位置。

  return Object.assign(

    {},

    clone(anchor),

    resolved

  );

}

  /***********************************************
   * 21｜取得作品相對定位的目前畫面座標
   *
   * 供 STEP 2.2 使用。
   * 目前支援平移與尺寸變化。
   * 不支援真正的旋轉追蹤。
   ***********************************************/
/***********************************************
 * V1.2.0｜技能專用即時指尖定位
 ***********************************************/

function getSkillAnchor(requirements) {

  if (

    !requirements ||

    !anchor ||

    !candidate ||

    !canRun() ||

    !state.running ||

    state.status !== "MATCHED"

  ) {

    return null;

  }

  const now = Date.now();

  // 不允許使用先前保留的舊位置。

  if (

    now - anchor.updatedAt >

      CONFIG.SKILL_MAX_SAMPLE_AGE ||

    now - candidate.lastSampleAt >

      CONFIG.SKILL_MAX_SAMPLE_AGE ||

    now - anchor.detectedAt >

      CONFIG.SKILL_MAX_SAMPLE_AGE

  ) {

    return null;

  }

  // 必須在 AI 詢問後重新指向。

  if (

    candidate.startedAt <

      requirements.collectAfter ||

    anchor.detectedAt <

      requirements.collectAfter

  ) {

    return null;

  }

  // 確認目前指向的是指定角色。

  if (

    String(anchor.roleId) !==

      String(requirements.roleId) ||

    String(anchor.trackId) !==

      String(requirements.trackId) ||

    anchor.trackBornAt !==

      requirements.trackBornAt ||

    anchor.cameraSession !==

      requirements.cameraSession ||

    candidate.trackId !==

      anchor.trackId ||

    candidate.trackBornAt !==

      anchor.trackBornAt

  ) {

    return null;

  }

  // 必須穩定停留至少 0.8 秒。

  if (

    anchor.dwellMs <

      CONFIG.SKILL_DWELL_TIME ||

    anchor.sampleCount <

      CONFIG.SKILL_MIN_SAMPLES

  ) {

    return null;

  }

  const movement = Math.hypot(

    candidate.initialRelative.u -

      candidate.u,

    candidate.initialRelative.v -

      candidate.v

  );

  if (

    movement >

      CONFIG.SKILL_MAX_RELATIVE_MOVEMENT

  ) {

    return null;

  }

  // 再次確認原本的積木仍然存在。

  const current = getAnchor();

  if (!current) return null;

  if (

    !Number.isFinite(current.u) ||

    !Number.isFinite(current.v) ||

    current.u < 0 ||

    current.u > 1 ||

    current.v < 0 ||

    current.v > 1

  ) {

    return null;

  }

  return Object.assign(

    {},

    current,

    {

      source: "CHILD_POINTING",

      purpose: "SKILL",

      coordinateSpace:

        "PHYSICAL_CREATION",

      dwellMs: anchor.dwellMs,

      sampleCount: anchor.sampleCount

    }

  );

}
function resolvePosition(reference) {

  if (

    !reference ||

    !canRun() ||

    getVideo().srcObject !== sourceStream ||

    getVideo().videoWidth !== sourceWidth ||

    getVideo().videoHeight !== sourceHeight ||

    reference.cameraSession !== cameraSession ||

    !Number.isFinite(reference.u) ||

    !Number.isFinite(reference.v) ||

    reference.u < 0 ||

    reference.u > 1 ||

    reference.v < 0 ||

    reference.v > 1

  ) {

    return null;

  }

  const track = getVisibleTracks().find(

    function (item) {

      return (

        item.id === reference.trackId &&

        item.bornAt === reference.trackBornAt

      );

    }

  );

  if (

    !track ||

    !hasFreshTracks(Date.now())

  ) {

    return null;

  }

  const bounds = getBounds(track);

  const x =

    bounds.left +

    reference.u * bounds.width;

  const y =

    bounds.top +

    reference.v * bounds.height;

  const output =

    document.getElementById("output");

  return {

    trackId: track.id,

    trackBornAt: track.bornAt,

    roleId: String(track.id),

    cameraSession: cameraSession,

    x: x,

    y: y,

    u: reference.u,

    v: reference.v,

    pixelX: x * (

      output ? output.width : sourceWidth

    ),

    pixelY: y * (

      output ? output.height : sourceHeight

    ),

    bounds: {

      x: bounds.left,

      y: bounds.top,

      width: bounds.width,

      height: bounds.height

    },

    confidence: track.confidence

  };

}

  /***********************************************
   * 22｜取得候選定位資訊
   ***********************************************/

  function getCandidate() {

    if (

      !candidate ||

      !canRun() ||

      getVideo().srcObject !== sourceStream ||

      Date.now() - candidate.lastSampleAt >

        CONFIG.MAX_SAMPLE_GAP

    ) {

      return null;

    }

    return clone(candidate);

  }

  /***********************************************
   * 23｜系統診斷
   ***********************************************/

  function getStatus() {

    const currentAnchor = getAnchor();

    return {

      version: CONFIG.VERSION,

      enabled: state.enabled,

      running: state.running,

      status: state.status,

      cameraSession: cameraSession,

      handCount: state.handCount,

      pointingCount: state.pointingCount,

      trackCount: state.trackCount,

      updateCount: state.updateCount,

      matchCount: state.matchCount,

      hasCandidate: Boolean(getCandidate()),

      hasAnchor: Boolean(currentAnchor),

      dwellMs: candidate

        ? Date.now() - candidate.startedAt

        : 0,

      sampleCount: candidate

        ? candidate.sampleCount

        : 0,

      anchor: currentAnchor,

      lastError: state.lastError,

      debugVisible: false

    };

  }

  /***********************************************
   * 24｜啟動背景定位
   ***********************************************/

  function start() {

    state.enabled = true;

    if (timer !== null) return;

    timer = setInterval(

      safeUpdate,

      CONFIG.UPDATE_INTERVAL

    );

    safeUpdate();

  }

  /***********************************************
   * 25｜停止背景定位
   ***********************************************/

  function stop() {

    state.enabled = false;

    if (timer !== null) {

      clearInterval(timer);

      timer = null;

    }

    resetSource("STOPPED");

    state.status = "STOPPED";

  }

  /***********************************************
   * 26｜頁面與授權生命週期
   ***********************************************/

  document.addEventListener(

    "visibilitychange",

    function () {

      if (document.hidden) {

        resetSource("PAGE_HIDDEN");

        state.status = "PAGE_HIDDEN";

      } else if (state.enabled) {

        safeUpdate();

      }

    }

  );

  window.addEventListener(

    "mindspace:spatial-ai-auth-changed",

    function () {

      const ai = getAI();

      if (!ai || !ai.isAuthorized()) {

        resetSource("AUTH_REQUIRED");

        state.status = "AUTH_REQUIRED";

      }

    }

  );

  window.addEventListener(

    "pagehide",

    function () {

      if (timer !== null) {

        clearInterval(timer);

        timer = null;

      }

      resetSource("PAGE_HIDDEN");

    }

  );

  window.addEventListener(

    "pageshow",

    function () {

      if (state.enabled) start();

    }

  );

  /***********************************************
   * 27｜公開 API
   ***********************************************/

  window.MindspaceSpatialAnchor = {

    version: CONFIG.VERSION,

    start: start,

    stop: stop,

    getStatus: getStatus,

   getAnchor: getAnchor,

getSkillAnchor: getSkillAnchor,

getCandidate: getCandidate,
    resolvePosition: resolvePosition,

    clear: function () {

      clearAnchor("MANUAL_CLEAR");

      state.status = "CLEARED";

    }

  };

  /***********************************************
   * 28｜初始化
   ***********************************************/

  start();

  console.info(

    "[Mindspace Anchor] V" +

    CONFIG.VERSION +

    " Ready"

  );

})();
