/*************************************************
 * Mindspace Spatial Scan V1.1.0
 *
 * STEP 3.1
 *
 * 01 自動辨識穩定作品
 * 02 自動擷取原始積木圖片
 * 03 自動透明遮罩
 * 04 記錄原始位置與尺寸
 * 05 防止重複掃描
 * 06 支援多作品
 * 07 支援作品重新掃描
 * 08 不額外呼叫 AI API
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialScan) return;


  /***********************************************
   * 01｜設定
   ***********************************************/

  const CONFIG = {

    VERSION: "1.3.0",

    UPDATE_INTERVAL: 100,

    STABLE_DURATION: 800,

    MIN_SAMPLES: 3,

    MAX_SAMPLE_GAP: 1200,

    MAX_TRACK_AGE: 1000,

    MIN_CONFIDENCE: 0.45,

    MIN_ALPHA: 0.75,

    MAX_POSITION_CHANGE: 0.025,

    MAX_SIZE_CHANGE: 0.15,

    MAX_SCANS: 30,

    RETRY_INTERVAL: 1500

  };


  /***********************************************
   * 02｜掃描狀態
   ***********************************************/

  const candidates = new Map();

  const scans = new Map();

  const scannedIdentities = new Set();

  const retryTimes = new Map();

  let enabled = true;

  let sourceStream = null;
let sourceVideo = null;
  let sourceWidth = 0;

  let sourceHeight = 0;

  let cameraSession = 0;

  let lastUpdate = -Infinity;

  let lastWorkerFrame = null;

  let lastWorkerAt = -Infinity;

  let completedCount = 0;

  let failedCount = 0;

  let lastError = "";

  let lastStage = "READY";

  let lastScanId = null;


  /***********************************************
   * 03｜基本工具
   ***********************************************/

  function getAI() {

    return window.MindspaceSpatialAI;

  }


  function getTracker() {

    return window.MindspaceSpatialTracker;

  }


  function getMask() {

    return window.MindspaceSpatialMask;

  }


  function authorized() {

    const ai = getAI();

    return Boolean(

      ai && ai.isAuthorized()

    );

  }


  function emit(name, detail) {

    window.dispatchEvent(

      new CustomEvent(name, {

        detail: detail

      })

    );

  }


  function setStage(stage, detail = {}) {

    lastStage = stage;

    emit("mindspace:scan-stage", {

      stage: stage,

      ...detail

    });

  }


  function identityOf(track) {

    return [

      cameraSession,

      String(track.id),

      String(track.bornAt)

    ].join(":");

  }


  /***********************************************
   * 04｜攝影機驗證
   ***********************************************/

  function validVideo(video) {

    return Boolean(

      video &&

      video.srcObject &&

      !video.paused &&

      video.readyState >= 2 &&

      video.videoWidth > 0 &&

      video.videoHeight > 0 &&

      video.srcObject.getVideoTracks().some(

        track =>

          track.readyState === "live" &&

          track.enabled &&

          !track.muted

      )

    );

  }


  function clearCandidates() {

    candidates.clear();

    retryTimes.clear();

    lastWorkerFrame = null;

    lastWorkerAt = -Infinity;

  }


  function syncSource(video) {
sourceVideo = video;
    if (

      sourceStream === video.srcObject &&

      sourceWidth === video.videoWidth &&

      sourceHeight === video.videoHeight

    ) {

      return;

    }

    sourceStream = video.srcObject;

    sourceWidth = video.videoWidth;

    sourceHeight = video.videoHeight;

    cameraSession++;

    clearCandidates();

    setStage("CAMERA_READY", {

      cameraSession: cameraSession

    });

  }


  /***********************************************
   * 05｜追蹤資料驗證
   ***********************************************/

  function validTrack(track) {

    return Boolean(

      track &&

      track.id !== undefined &&

      Number.isFinite(track.bornAt) &&

      track.visible === true &&

      track.state === "detected" &&

      track.confidence >=

        CONFIG.MIN_CONFIDENCE &&

      track.alpha >=

        CONFIG.MIN_ALPHA &&

      Number.isFinite(track.x) &&

      Number.isFinite(track.y) &&

      track.rect &&

      Number.isFinite(track.rect.x) &&

      Number.isFinite(track.rect.y) &&

      Number.isFinite(track.rect.width) &&

      Number.isFinite(track.rect.height) &&

      track.rect.width > 0 &&

      track.rect.height > 0

    );

  }


  function readWorkerFrame(now) {

    const tracker = getTracker();

    if (!tracker) return null;

    const status = tracker.getStatus();

    const frame = status.lastWorkerFrame;

    if (

      !Number.isFinite(frame) ||

      frame <= 0

    ) {

      return null;

    }

    const changed = frame !== lastWorkerFrame;

    if (changed) {

      lastWorkerFrame = frame;

      lastWorkerAt = now;

    }

    if (

      now - lastWorkerAt >

      CONFIG.MAX_TRACK_AGE

    ) {

      return null;

    }

    return {

      frame: frame,

      changed: changed

    };

  }


  /***********************************************
   * 06｜建立作品穩定候選
   ***********************************************/

  function normalizedPosition(track, W, H) {

    return {

      x: track.x / W,

      y: track.y / H,

      width: track.rect.width / W,

      height: track.rect.height / H

    };

  }


  function createCandidate(

    track,

    W,

    H,

    now,

    frame

  ) {

    const position = normalizedPosition(

      track, W, H

    );

    return {

      identity: identityOf(track),

      trackId: track.id,

      trackBornAt: track.bornAt,

      startedAt: now,

      lastSampleAt: now,

      lastFrame: frame,

      samples: 1,

      position: position

    };

  }


  function isStable(candidate, position, now) {

    if (

      now - candidate.lastSampleAt >

      CONFIG.MAX_SAMPLE_GAP

    ) {

      return false;

    }

    const previous = candidate.position;

    const movement = Math.hypot(

      position.x - previous.x,

      position.y - previous.y

    );

    const widthChange =

      Math.abs(position.width - previous.width) /

      Math.max(previous.width, 0.001);

    const heightChange =

      Math.abs(position.height - previous.height) /

      Math.max(previous.height, 0.001);

    return (

      movement <= CONFIG.MAX_POSITION_CHANGE &&

      widthChange <= CONFIG.MAX_SIZE_CHANGE &&

      heightChange <= CONFIG.MAX_SIZE_CHANGE

    );

  }


  /***********************************************
   * 07｜掃描資料序列化
   ***********************************************/

  function serialize(item, includeImages = false) {

    if (!item) return null;

    const result = {

      id: item.id,

      identity: item.identity,
creationId: item.creationId || null,
      roleId: item.roleId,

      trackId: item.trackId,

      trackBornAt: item.trackBornAt,

      cameraSession: item.cameraSession,

      capturedAt: item.capturedAt,

      position: {

        ...item.position

      },

      crop: {

        ...item.crop

      },

      imageWidth: item.imageWidth,

      imageHeight: item.imageHeight,

      maskSuccess: item.maskSuccess,

      hasRawImage: Boolean(item.rawImage),

      hasMaskedImage: Boolean(item.maskedImage),

      status: item.status

    };

    if (includeImages) {

      result.rawImage = item.rawImage;

      result.maskedImage = item.maskedImage;

    }

    return result;

  }


  /***********************************************
   * 08｜擷取完整作品
   ***********************************************/

  function capture(video, track, W, H) {

    const identity = identityOf(track);
const identityModule =
  window.MindspaceSpatialIdentity;

const creation =

  identityModule &&

  typeof identityModule.getByTrack === "function"

    ? identityModule.getByTrack(

        track.id,

        track.bornAt,

        cameraSession

      )

    : null;
    if (scannedIdentities.has(identity)) {

      return null;

    }

    if (scans.size >= CONFIG.MAX_SCANS) {

      setStage("SCAN_LIMIT");

      return null;

    }

    const mask = getMask();

    if (

      !mask ||

      typeof mask.captureCreation !== "function"

    ) {

      throw new Error(

        "找不到 Mask V1.1.0 掃描接口"

      );

    }

    setStage("CAPTURING", {

      trackId: track.id

    });

    const result = mask.captureCreation(

      video,

      track,

      W,

      H

    );

    if (!result || !result.rawImage) {

      throw new Error("未取得原始作品圖片");

    }

    const id = crypto.randomUUID();

    const item = {

      ...result,

      id: id,

     identity: identity,

creationId: creation
  ? creation.creationId
  : null,

roleId: String(track.id),
      cameraSession: cameraSession,

      status: "SCANNED"

    };

    scans.set(id, item);

    scannedIdentities.add(identity);

    candidates.delete(identity);

    retryTimes.delete(identity);

    completedCount++;

    lastScanId = id;

    lastError = "";

    setStage("SCANNED", {

      scanId: id,

      roleId: item.roleId,

      maskSuccess: item.maskSuccess

    });

    console.log(

      "[Mindspace Scan] 作品掃描完成",

      serialize(item)

    );

    // 下一階段由 Character AI 接收此事件。
    // 此階段不會呼叫 OpenAI。

    emit(

      "mindspace:creation-scanned",

      serialize(item, true)

    );

    return serialize(item);

  }


  /***********************************************
   * 09｜更新單一作品掃描
   ***********************************************/

  function updateTrack(

    video,

    track,

    W,

    H,

    now,

    frame

  ) {

    const identity = identityOf(track);

    if (scannedIdentities.has(identity)) {

      return;

    }

    const retryAt = retryTimes.get(identity) || 0;

    if (now < retryAt) return;

    const position = normalizedPosition(

      track, W, H

    );

    let candidate = candidates.get(identity);

    if (

      !candidate ||

      !isStable(candidate, position, now)

    ) {

      candidate = createCandidate(

        track,

        W,

        H,

        now,

        frame

      );

      candidates.set(identity, candidate);

      setStage("STABILIZING", {

        trackId: track.id

      });

      return;

    }

    if (candidate.lastFrame === frame) {

      return;

    }

    candidate.samples++;

    candidate.lastSampleAt = now;

    candidate.lastFrame = frame;

    const stableTime = now - candidate.startedAt;

    if (

      stableTime < CONFIG.STABLE_DURATION ||

      candidate.samples < CONFIG.MIN_SAMPLES

    ) {

      return;

    }

    try {

      capture(video, track, W, H);

    } catch (error) {

      failedCount++;

      lastError = error.message;

      candidates.delete(identity);

      retryTimes.set(

        identity,

        now + CONFIG.RETRY_INTERVAL

      );

      setStage("FAILED", {

        trackId: track.id,

        message: error.message

      });

      console.warn(

        "[Mindspace Scan]",

        error.message

      );

    }

  }


  /***********************************************
   * 10｜自動掃描更新
   ***********************************************/

  function update(video, tracks, W, H, now) {

    if (

      !enabled ||

      !authorized() ||

      document.hidden ||

      !validVideo(video)

    ) {

      candidates.clear();

      return;

    }

    if (

      !Array.isArray(tracks) ||

      W <= 0 ||

      H <= 0

    ) {

      return;

    }

    syncSource(video);

    if (

      now - lastUpdate <

      CONFIG.UPDATE_INTERVAL

    ) {

      return;

    }

    lastUpdate = now;

    const worker = readWorkerFrame(now);

    if (!worker) {

      candidates.clear();

      return;

    }

    const validTracks = tracks.filter(validTrack);

    const visibleIdentities = new Set(

      validTracks.map(identityOf)

    );

    for (const identity of candidates.keys()) {

      if (!visibleIdentities.has(identity)) {

        candidates.delete(identity);

      }

    }

    if (!worker.changed) return;

    if (scans.size >= CONFIG.MAX_SCANS) {

      return;

    }

    for (const track of validTracks) {

      updateTrack(

        video,

        track,

        W,

        H,

        now,

        worker.frame

      );

    }

  }


  /***********************************************
   * 11｜取得掃描作品
   ***********************************************/

  function getScan(id, includeImages = false) {

    return serialize(

      scans.get(String(id)),

      includeImages

    );

  }


  function getLatestScan(includeImages = false) {

    return getScan(

      lastScanId,

      includeImages

    );

  }


  function getScans(includeImages = false) {

    return Array.from(scans.values()).map(

      item => serialize(item, includeImages)

    );

  }

/***********************************************
 * V1.1｜完整掃描身分查詢
 ***********************************************/

function getScanByIdentity(
  identity,
  includeImages = false
) {

  const value = String(identity || "");

  if (!value) {

    return null;

  }

  const items = Array.from(
    scans.values()
  ).reverse();

  const item = items.find(function(entry) {

    return entry.identity === value;

  });

  return serialize(item, includeImages);

}


/***********************************************
 * 取得目前實體作品的完整身分
 ***********************************************/

function getCurrentIdentity(trackId) {

  const tracker = getTracker();

  if (

    !enabled ||

    !tracker ||

    !sourceStream ||

    !tracker.getStatus().running ||

    sourceWidth <= 0 ||

    sourceHeight <= 0 ||

    performance.now() - lastWorkerAt >
      CONFIG.MAX_TRACK_AGE

  ) {

    return null;

  }

  const tracks = tracker.getPixelTracks(

    sourceWidth,

    sourceHeight

  );

  const track = tracks.find(function(item) {

    return (

      String(item.id) === String(trackId) &&

      validTrack(item)

    );

  });

  if (!track) {

    return null;

  }

  return {

    identity: identityOf(track),

    roleId: String(track.id),

    trackId: track.id,

    trackBornAt: track.bornAt,

    cameraSession: cameraSession

  };

}

/***********************************************
 * 取得目前實體作品對應的掃描圖片
 ***********************************************/
/*************************************************
 * V1.3.0｜技能部位即時影像擷取
 *
 * 01 使用目前攝影機畫面
 * 02 驗證實體作品身分
 * 03 驗證兒童指定位置
 * 04 擷取實體作品局部圖片
 * 05 轉換食指座標
 * 06 不觸發重新掃描
 * 07 不觸發角色生成
 *************************************************/

function captureSkillReference(position) {

  if (

    !enabled ||

    !authorized() ||

    document.hidden ||

    !validVideo(sourceVideo) ||

    !position ||

    sourceVideo.srcObject !== sourceStream ||

    sourceVideo.videoWidth !== sourceWidth ||

    sourceVideo.videoHeight !== sourceHeight

  ) {

    throw new Error(
      "目前無法擷取技能定位圖片"
    );

  }

  /***********************************************
   * 01｜驗證兒童指定位置
   ***********************************************/

  if (

    !Number.isFinite(position.x) ||

    !Number.isFinite(position.y) ||

    position.x < 0 ||

    position.x > 1 ||

    position.y < 0 ||

    position.y > 1 ||

    !Number.isFinite(position.confirmedAt) ||

    Math.abs(
      Date.now() - position.confirmedAt
    ) > 500

  ) {

    throw new Error(
      "兒童指定的位置已失效"
    );

  }

  /***********************************************
   * 02｜驗證作品身分
   ***********************************************/

  const current = getCurrentIdentity(
    position.trackId
  );

  if (

    !current ||

    current.identity !== position.identity ||

    current.trackBornAt !==
      position.trackBornAt ||

    current.cameraSession !==
      position.cameraSession ||

    current.roleId !==
      String(position.roleId)

  ) {

    throw new Error(
      "實體作品身分已改變"
    );

  }

  /***********************************************
   * 03｜取得最新追蹤範圍
   ***********************************************/

  const tracker = getTracker();

  const W = sourceWidth;

  const H = sourceHeight;

  const tracks = tracker.getPixelTracks(
    W,
    H
  );

  const track = tracks.find(function(item) {

    return (

      validTrack(item) &&

      String(item.id) ===
        String(position.trackId) &&

      item.bornAt ===
        position.trackBornAt

    );

  });

  if (!track) {

    throw new Error(
      "目前找不到指定的積木作品"
    );

  }

  /***********************************************
   * 04｜取得實際指尖像素座標
   ***********************************************/

  const fingerX = position.x * W;

  const fingerY = position.y * H;

  const rect = track.rect;

  const padding = Math.max(

    8,

    Math.round(

      Math.max(
        rect.width,
        rect.height
      ) * 0.06

    )

  );

  /***********************************************
   * 05｜建立即時裁切範圍
   ***********************************************/

  const left = Math.max(

    0,

    Math.floor(rect.x - padding)

  );

  const top = Math.max(

    0,

    Math.floor(rect.y - padding)

  );

  const right = Math.min(

    W,

    Math.ceil(
      rect.x + rect.width + padding
    )

  );

  const bottom = Math.min(

    H,

    Math.ceil(
      rect.y + rect.height + padding
    )

  );

  const width = right - left;

  const height = bottom - top;

  if (

    width <= 0 ||

    height <= 0 ||

    fingerX < left ||

    fingerX > right ||

    fingerY < top ||

    fingerY > bottom

  ) {

    throw new Error(
      "指尖不在目前作品的擷取範圍"
    );

  }

  /***********************************************
   * 06｜轉換成裁切圖片內部座標
   ***********************************************/

  const u = (fingerX - left) / width;

  const v = (fingerY - top) / height;

  /***********************************************
   * 07｜建立獨立影像
   *
   * 不修改原始攝影機畫面。
   ***********************************************/

  const canvas =
    document.createElement("canvas");

  const scale = Math.min(

    1,

    1024 / Math.max(width, height)

  );

  canvas.width = Math.max(

    1,

    Math.round(width * scale)

  );

  canvas.height = Math.max(

    1,

    Math.round(height * scale)

  );

  const ctx = canvas.getContext("2d");

  if (!ctx) {

    throw new Error(
      "無法建立技能定位畫布"
    );

  }

  ctx.drawImage(

    sourceVideo,

    left,

    top,

    width,

    height,

    0,

    0,

    canvas.width,

    canvas.height

  );

  const rawImage = canvas.toDataURL(

    "image/jpeg",

    0.92

  );

  /***********************************************
   * 08｜加入定位提示
   *
   * 僅存在於傳給 AI 的參考圖片。
   * 不顯示於沉浸式世界。
   ***********************************************/

  const px = u * canvas.width;

  const py = v * canvas.height;

  const radius = Math.max(

    5,

    Math.min(
      canvas.width,
      canvas.height
    ) * 0.025

  );

  ctx.save();

  ctx.beginPath();

  ctx.arc(

    px,

    py,

    radius,

    0,

    Math.PI * 2

  );

  ctx.lineWidth = 4;

  ctx.strokeStyle = "#FFFFFF";

  ctx.stroke();

  ctx.lineWidth = 2;

  ctx.strokeStyle = "#FF00FF";

  ctx.stroke();

  ctx.restore();

  const markedImage = canvas.toDataURL(

    "image/jpeg",

    0.92

  );

  /***********************************************
   * 09｜回傳獨立定位資料
   ***********************************************/

  return {

    id: crypto.randomUUID(),

    roleId: current.roleId,

    identity: current.identity,

    trackId: current.trackId,

    trackBornAt: current.trackBornAt,

    cameraSession: current.cameraSession,

    part: position.part,

    rawImage: rawImage,

    markedImage: markedImage,

    imageWidth: canvas.width,

    imageHeight: canvas.height,

    u: u,

    v: v,

    crop: {

      x: left,

      y: top,

      width: width,

      height: height

    },

    capturedAt: Date.now(),

    coordinateSpace:
      "PHYSICAL_REFERENCE_IMAGE",

    source: "CHILD_POINTING"

  };

}
function getScanForCurrentTrack(
  trackId,
  includeImages = false
) {

  const current =
    getCurrentIdentity(trackId);

  if (!current) {

    return null;

  }

  return getScanByIdentity(

    current.identity,

    includeImages

  );

}
function getScanForRole(

  roleId,

  includeImages = false

) {

  return getScanForCurrentTrack(

    roleId,

    includeImages

  );

}

  /***********************************************
   * 12｜允許同一作品重新掃描
   ***********************************************/

function requestRescan(scanId) {

  const item = scans.get(
    String(scanId)
  );

  if (!item) {

    return false;

  }

  if (

    item.cameraSession !== cameraSession

  ) {

    return false;

  }

  const current =
    getCurrentIdentity(item.trackId);

  if (

    !current ||

    current.identity !== item.identity ||

    current.trackBornAt !== item.trackBornAt

  ) {

    console.warn(

      "[Mindspace Scan] 重新掃描已取消，實體作品身分不同",

      item.identity

    );

    return false;

  }

  scannedIdentities.delete(item.identity);

  candidates.delete(item.identity);

  retryTimes.delete(item.identity);

  setStage("RESCAN_REQUESTED", {

    scanId: item.id,

    roleId: item.roleId,

    identity: item.identity,

    trackBornAt: item.trackBornAt,

    cameraSession: item.cameraSession

  });

  return true;

}


  /***********************************************
   * 13｜掃描控制
   ***********************************************/

  function start() {

    enabled = true;

    clearCandidates();

    lastUpdate = -Infinity;

    setStage("READY");

  }


  function stop() {

    enabled = false;

    clearCandidates();

    setStage("STOPPED");

  }


  function reset() {

    clearCandidates();

  sourceStream = null;

sourceVideo = null;

sourceWidth = 0;

sourceHeight = 0;

    lastUpdate = -Infinity;

    // 不清除已完成掃描的作品圖片。

    setStage("READY");

  }


  /***********************************************
   * 14｜診斷資訊
   ***********************************************/

  function getStatus() {

    return {

      version: CONFIG.VERSION,

      enabled: enabled,

      cameraSession: cameraSession,

      candidateCount: candidates.size,

      scanCount: scans.size,

      completedCount: completedCount,

      failedCount: failedCount,

      lastStage: lastStage,

      lastError: lastError,

      lastScanId: lastScanId,

      lastWorkerFrame: lastWorkerFrame,

      candidates: Array.from(

        candidates.values()

      ).map(item => ({

        trackId: item.trackId,

        samples: item.samples,

        stableMs: Math.max(

          0,

          performance.now() - item.startedAt

        )

      }))

    };

  }


  /***********************************************
   * 15｜頁面生命週期
   ***********************************************/

  window.addEventListener(

    "pagehide",

    stop

  );


  document.addEventListener(

    "visibilitychange",

    function () {

      if (document.hidden) {

        clearCandidates();

      }

    }

  );


  window.addEventListener(

    "mindspace:spatial-ai-auth-changed",

    function (event) {

      if (

        event.detail &&

        event.detail.authorized === false

      ) {

        reset();

      }

    }

  );


  /***********************************************
   * 16｜公開模組
   ***********************************************/

 window.MindspaceSpatialScan = {

  version: CONFIG.VERSION,

  start,

  stop,

  reset,

  update,

  getScan,

  getLatestScan,

  getScans,

  getScanForRole,

  getScanByIdentity,

  getCurrentIdentity,

  getScanForCurrentTrack,

  captureSkillReference,

  requestRescan,

  getStatus

};

console.log(
  "[Mindspace Scan] V" +
  CONFIG.VERSION +
  " Ready"
);

})();
