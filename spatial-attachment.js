/*************************************************
 * Mindspace Spatial Attachment V2.0.0
 *
 * STEP 2.3.1
 *
 * 01 自由造型附著
 * 02 保留兒童指定的 U、V 座標
 * 03 AI 圖片連接點
 * 04 AI 尺寸與角度參數
 * 05 表面與後方圖層
 * 06 原始作品保護
 * 07 即時移動與縮放
 * 08 多作品獨立管理
 * 09 真實 AI 生成來源驗證
 * 10 生成狀態與錯誤管理
 *
 * 不修改 Tracker、Hand、Anchor
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialAttachment) return;

 const CONFIG = {

  VERSION: "2.1.0",

  MIN_CONFIDENCE: 0.45,

  MIN_ALPHA: 0.75,

  MAX_FRAME_AGE: 1000,

  // 已附著造型的追蹤容錯

  FOLLOW_MIN_CONFIDENCE: 0.25,

  FOLLOW_MIN_ALPHA: 0.20,

  TRACK_LOST_GRACE: 1000,

  POSITION_SMOOTHING: 0.75,

  SCALE_SMOOTHING: 0.55,

  MAX_ATTACHMENTS: 100,

  DEFAULT_SCALE: 0.85,

  MIN_SCALE: 0.1,

  MAX_SCALE: 3,

  MIN_SIZE: 12,

  MAX_SIZE_RATIO: 0.9,

  IMAGE_TIMEOUT: 15000

};

  const attachments = new Map();

  let lastWorkerFrame = null;

  let lastWorkerAt = 0;

  let lastStream = null;

  const state = {

    enabled: true,

    receivedCount: 0,

    rejectedCount: 0,

    renderedCount: 0,

    visibleCount: 0,

    hiddenCount: 0,

    generatedCount: 0,

    failedCount: 0,

    lastAttachmentId: null,

    lastError: "",

    lastReason: "READY"

  };


  /***********************************************
   * 01｜基本工具
   ***********************************************/

  function getTracker() {

    return window.MindspaceSpatialTracker;

  }

  function getAnchor() {

    return window.MindspaceSpatialAnchor;

  }

  function getAI() {

    return window.MindspaceSpatialAI;

  }

  function getVideo() {

    return document.getElementById("video");

  }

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

  function authorized() {

    const ai = getAI();

    return Boolean(

      ai &&

      typeof ai.isAuthorized === "function" &&

      ai.isAuthorized()

    );

  }

  function finite(value, fallback) {

    return Number.isFinite(value)

      ? value

      : fallback;

  }


  /***********************************************
   * 02｜攝影機來源
   ***********************************************/

  function getLiveStream() {

    const video = getVideo();

    if (

      !video ||

      !video.srcObject ||

      video.paused ||

      video.readyState < 2

    ) {

      return null;

    }

    const stream = video.srcObject;

    const live = stream.getVideoTracks().some(

      function (track) {

        return (

          track.readyState === "live" &&

          track.enabled

        );

      }

    );

    return live ? stream : null;

  }


  /***********************************************
   * 03｜追蹤資料新鮮度
   ***********************************************/

  function hasFreshTracks(now) {

    const tracker = getTracker();

    const stream = getLiveStream();

    if (stream !== lastStream) {

      lastStream = stream;

      lastWorkerFrame = null;

      lastWorkerAt = 0;

    }

    if (!tracker || !stream) {

      return false;

    }

    const status = tracker.getStatus();

    if (

      !status.running ||

      !status.lastWorkerFrame

    ) {

      lastWorkerFrame = null;

      lastWorkerAt = 0;

      return false;

    }

    if (

      status.lastWorkerFrame !== lastWorkerFrame

    ) {

      lastWorkerFrame = status.lastWorkerFrame;

      lastWorkerAt = now;

    }

    return (

      lastWorkerAt > 0 &&

      now - lastWorkerAt <= CONFIG.MAX_FRAME_AGE

    );

  }


  /***********************************************
   * 04｜作品身分驗證
   ***********************************************/

  function sameIdentity(track, anchor) {

    return Boolean(

      track &&

      anchor &&

      String(track.id) === String(anchor.trackId) &&

      track.bornAt === anchor.trackBornAt

    );

  }

  function validTrack(track) {

    return Boolean(

      track &&

      track.visible === true &&

      track.state === "detected" &&

      track.confidence >= CONFIG.MIN_CONFIDENCE &&

      track.alpha >= CONFIG.MIN_ALPHA &&

      Number.isFinite(track.x) &&

      Number.isFinite(track.y) &&

      Number.isFinite(track.width) &&

      Number.isFinite(track.height) &&

      track.width > 0 &&

      track.height > 0

    );

  }


  /***********************************************
   * 05｜定位資料驗證
   ***********************************************/

  function validAnchor(anchor) {

    return Boolean(

      anchor &&

      anchor.trackId !== undefined &&

      anchor.trackId !== null &&

      Number.isFinite(anchor.trackBornAt) &&

      Number.isFinite(anchor.cameraSession) &&

      Number.isFinite(anchor.u) &&

      Number.isFinite(anchor.v) &&

      anchor.u >= 0 &&

      anchor.u <= 1 &&

      anchor.v >= 0 &&

      anchor.v <= 1

    );

  }

  function reject(reason) {

    state.rejectedCount++;

    state.lastReason = reason;

    console.warn(

      "[Mindspace Attachment] 未採用",

      reason

    );

    return false;

  }


  /***********************************************
   * 06｜通用附著參數
   *
   * 不依照翅膀、眼睛、尾巴等名稱分類。
   *
   * pivotU、pivotV：
   * 圖片本身的連接點。
   *
   * scale：
   * 圖片最長邊相對作品最長邊的比例。
   *
   * rotation：
   * 旋轉角度，單位為弧度。
   *
   * layer：
   * FRONT：表面附著
   * BEHIND：作品後方延伸
   ***********************************************/

  function defaultPlacement() {

    return {

      pivotU: 0.5,

      pivotV: 0.5,

      scale: CONFIG.DEFAULT_SCALE,

      rotation: 0,

      layer: "BEHIND",

      opacity: 1,

      protectBody: true,

      source: "DEFAULT"

    };

  }

  function normalizePlacement(input) {

    const data = input || {};

    const layer = String(

      data.layer || "BEHIND"

    ).toUpperCase();

    return {

      pivotU: clamp(

        finite(data.pivotU, 0.5),

        0,

        1

      ),

      pivotV: clamp(

        finite(data.pivotV, 0.5),

        0,

        1

      ),

      scale: clamp(

        finite(

          data.scale,

          CONFIG.DEFAULT_SCALE

        ),

        CONFIG.MIN_SCALE,

        CONFIG.MAX_SCALE

      ),

      rotation: clamp(

        finite(data.rotation, 0),

        -Math.PI * 2,

        Math.PI * 2

      ),

      layer: layer === "FRONT"

        ? "FRONT"

        : "BEHIND",

      opacity: clamp(

        finite(data.opacity, 1),

        0.1,

        1

      ),

      protectBody: layer !== "FRONT",

      source: String(

        data.source || "MANUAL"

      )

    };

  }


  /***********************************************
   * 07｜接收兒童造型需求
   ***********************************************/

  function onAttachmentRequest(event) {

    try {

      if (

        !state.enabled ||

        !authorized() ||

        document.hidden ||

        !event.detail

      ) {

        return;

      }

      const detail = event.detail;

      const attachment = detail.attachment;

      if (

        !attachment ||

        !attachment.id ||

        !validAnchor(attachment.anchor)

      ) {

        return reject("INVALID_ATTACHMENT");

      }

      const id = String(attachment.id);

      if (attachments.has(id)) {

        return;

      }

      if (

        attachments.size >= CONFIG.MAX_ATTACHMENTS

      ) {

        return reject("ATTACHMENT_LIMIT");

      }

      const tracker = getTracker();

      const anchorModule = getAnchor();

      const stream = getLiveStream();

      if (

        !tracker ||

        !anchorModule ||

        !stream ||

        !tracker.getStatus().running ||

        !hasFreshTracks(Date.now())

      ) {

        return reject("CAMERA_UNAVAILABLE");

      }

      const anchor = attachment.anchor;

      if (

        String(detail.roleId) !==

        String(anchor.roleId) ||

        String(anchor.roleId) !==

        String(anchor.trackId)

      ) {

        return reject("ROLE_MISMATCH");

      }

      if (

        anchorModule.getStatus().cameraSession !==

        anchor.cameraSession

      ) {

        return reject("CAMERA_SESSION_CHANGED");

      }

      const track = tracker.getTracks().find(

        function (item) {

          return (

            sameIdentity(item, anchor) &&

            validTrack(item)

          );

        }

      );

      if (!track) {

        return reject("TRACK_UNAVAILABLE");

      }

      const item = {

        id: id,

        roleId: String(detail.roleId),

        part: String(

          attachment.part || "自由造型"

        ),

        style: String(

          attachment.style || ""

        ),

        imagePrompt: String(

          attachment.imagePrompt || ""

        ),

        anchor: clone(anchor),

        stream: stream,

        placement: defaultPlacement(),

        image: null,

        imageSource: null,

        imageLoading: false,

        imageRevision: 0,

        generationRevision: 0,

        provenance: null,

        status: "waiting-ai",

      visible: false,

lastPosition: null,

lastValidTrack: null,

lastValidAt: 0,

trackingMode: "WAITING",

renderAlpha: 1,

error: "",

        createdAt: Date.now()

      };

      attachments.set(id, item);

      state.receivedCount++;

      state.lastAttachmentId = id;

      state.lastReason = "ATTACHMENT_CREATED";

      state.lastError = "";

      console.info(

        "[Mindspace Attachment] 等待 AI 造型生成",

        serialize(item)

      );

      emit(

        "mindspace:attachment-created",

        serialize(item)

      );

      // 下一階段 AI 生成模組會監聽此事件。

      emit(

        "mindspace:attachment-generation-request",

        serialize(item)

      );

    } catch (error) {

      state.lastError = error.message;

      reject("CREATE_ERROR");

    }

  }


  /***********************************************
   * 08｜取得作品即時位置
   *
   * 保留兒童原本指定的 U、V。
   * 不擅自將位置移動到頭部或兩側。
   ***********************************************/

  function calculatePosition(item, track, W, H) {

    const left = track.x - track.width / 2;

    const top = track.y - track.height / 2;

    const x =

      left + item.anchor.u * track.width;

    const y =

      top + item.anchor.v * track.height;

    const placement = item.placement;

    const size = clamp(

      Math.max(

        track.width,

        track.height

      ) * placement.scale,

      CONFIG.MIN_SIZE,

      Math.max(

        CONFIG.MIN_SIZE,

        Math.min(W, H) * CONFIG.MAX_SIZE_RATIO

      )

    );

    let width = size;

    let height = size;

    if (

      item.image &&

      item.image.naturalWidth > 0 &&

      item.image.naturalHeight > 0

    ) {

      const aspect =

        item.image.naturalWidth /

        item.image.naturalHeight;

      if (aspect >= 1) {

        height = width / aspect;

      } else {

        width = height * aspect;

      }

    }

    return {

      x: x,

      y: y,

      size: size,

      width: width,

      height: height,

      imageX: -width * placement.pivotU,

      imageY: -height * placement.pivotV,

      rotation: placement.rotation,

      opacity: placement.opacity,

      layer: placement.layer,

      protectBody: placement.protectBody,

      trackWidth: track.width,

      trackHeight: track.height,

      bounds: {

        left: left,

        top: top,

        width: track.width,

        height: track.height

      }

    };

  }

/***********************************************
 * 08.1｜穩定跟隨與短暫追蹤容錯
 ***********************************************/

function validFollowTrack(track) {

  return Boolean(

    track &&

    track.visible === true &&

    track.state === "detected" &&

    track.confidence >=
      CONFIG.FOLLOW_MIN_CONFIDENCE &&

    track.alpha >=
      CONFIG.FOLLOW_MIN_ALPHA &&

    Number.isFinite(track.x) &&

    Number.isFinite(track.y) &&

    Number.isFinite(track.width) &&

    Number.isFinite(track.height) &&

    track.width > 0 &&

    track.height > 0

  );

}


function clearFollowMemory(item) {

  item.lastPosition = null;

  item.lastValidTrack = null;

  item.lastValidAt = 0;

  item.trackingMode = "HIDDEN";

  item.renderAlpha = 1;

}


function smoothFollowTrack(item, track, W, H) {

  const previous = item.lastValidTrack;

  const current = Object.assign({}, track);

  if (!previous) {

    return current;

  }

  const movement = Math.hypot(

    current.x - previous.x,

    current.y - previous.y

  );

  const positionFactor =

    movement > Math.min(W, H) * 0.06

      ? 1

      : CONFIG.POSITION_SMOOTHING;

  const scaleFactor = CONFIG.SCALE_SMOOTHING;

  current.x =

    previous.x +

    (current.x - previous.x) *

    positionFactor;

  current.y =

    previous.y +

    (current.y - previous.y) *

    positionFactor;

  current.width =

    previous.width +

    (current.width - previous.width) *

    scaleFactor;

  current.height =

    previous.height +

    (current.height - previous.height) *

    scaleFactor;

  return current;

}


function resolveFollowTrack(

  item,

  pixelTracks,

  fresh,

  now,

  W,

  H

) {

  const track = fresh

    ? pixelTracks.find(function (candidate) {

        return (

          sameIdentity(candidate, item.anchor) &&

          validFollowTrack(candidate)

        );

      })

    : null;

  // 找到同一個作品，更新即時位置。

  if (track) {

    if (

      now - item.lastValidAt >

      CONFIG.TRACK_LOST_GRACE

    ) {

      clearFollowMemory(item);

    }

    const stableTrack = smoothFollowTrack(

      item,

      track,

      W,

      H

    );

    item.lastValidTrack = stableTrack;

    item.lastValidAt = now;

    item.trackingMode = "FOLLOWING";

    item.renderAlpha = 1;

    return stableTrack;

  }

  // 暫時辨識不到作品時，
  // 保留上一個有效位置。

  const elapsed = now - item.lastValidAt;

  if (

    item.lastValidTrack &&

    elapsed <= CONFIG.TRACK_LOST_GRACE

  ) {

    item.trackingMode = "HOLDING";

    // 前 650ms 保持顯示，
    // 之後逐漸淡出。

    item.renderAlpha = clamp(

      1 - Math.max(0, elapsed - 650) /

        (CONFIG.TRACK_LOST_GRACE - 650),

      0,

      1

    );

    return item.lastValidTrack;

  }

  // 超過容錯時間只隱藏造型，
  // 不刪除已經生成的 AI 圖片。

  clearFollowMemory(item);

  return null;

}
  /***********************************************
   * 09｜保護實體作品
   *
   * 暫時使用追蹤矩形。
   * 未來可升級為精準影像分割遮罩。
   ***********************************************/

  function applyBodyProtection(ctx, position) {

    if (!position.protectBody) {

      return;

    }

    const bounds = position.bounds;

    ctx.beginPath();

    ctx.rect(

      0,

      0,

      ctx.canvas.width,

      ctx.canvas.height

    );

    ctx.rect(

      bounds.left,

      bounds.top,

      bounds.width,

      bounds.height

    );

    ctx.clip("evenodd");

  }


  /***********************************************
   * 10｜等待與生成狀態
   *
   * 只顯示定位點及文字。
   * 不使用假 AI 圖片。
   ***********************************************/

  function drawWaiting(ctx, item, position) {

    ctx.save();

    try {

      const time = performance.now() * 0.004;

      const radius =

        5 + Math.sin(time) * 1.5;

      ctx.strokeStyle =

        item.status === "failed"

          ? "#FF8A8A"

          : "#A8E8FF";

      ctx.lineWidth = 2;

      ctx.beginPath();

      ctx.arc(

        position.x,

        position.y,

        radius,

        0,

        Math.PI * 2

      );

      ctx.stroke();

      let message = "等待 AI 創造";

      if (item.status === "analyzing") {

        message = "正在理解你的想像";

      }

      if (item.status === "generating") {

        message = "正在創造你的造型";

      }

      if (item.status === "failed") {

        message = "造型生成未完成";

      }

      ctx.font = "12px Arial";

      ctx.textAlign = "center";

      ctx.fillStyle = "#FFFFFF";

      ctx.shadowColor = "#000000";

      ctx.shadowBlur = 4;

      ctx.fillText(

        message,

        position.x,

        Math.max(

          16,

          position.bounds.top - 12

        )

      );

    } finally {

      ctx.restore();

    }

  }


  /***********************************************
   * 11｜繪製真實生成圖片
   ***********************************************/

  function drawAttachment(

    ctx,

    item,

    position,

    track

  ) {

    if (

      !item.image ||

      !item.image.complete ||

      item.image.naturalWidth <= 0

    ) {

      drawWaiting(

        ctx,

        item,

        position

      );

      return;

    }

    ctx.save();

    try {

      applyBodyProtection(

        ctx,

        position

      );

      ctx.translate(

        position.x,

        position.y

      );

      ctx.rotate(

        position.rotation

      );

     ctx.globalAlpha = clamp(

  item.renderAlpha * position.opacity,

  0,

  1

);

      ctx.imageSmoothingEnabled = true;

      ctx.imageSmoothingQuality = "high";

      ctx.drawImage(

        item.image,

        position.imageX,

        position.imageY,

        position.width,

        position.height

      );

    } finally {

      ctx.restore();

    }

  }


  /***********************************************
   * 12｜每一幀即時跟隨
   ***********************************************/

function draw(ctx, pixelTracks, W, H) {

  state.visibleCount = 0;

  state.hiddenCount = attachments.size;

  for (const item of attachments.values()) {

    item.visible = false;

  }

  if (

    !state.enabled ||

    !ctx ||

    !Array.isArray(pixelTracks) ||

    !authorized() ||

    document.hidden

  ) {

    hideAll();

    return;

  }

  const stream = getLiveStream();

  const anchorModule = getAnchor();

  if (!stream || !anchorModule) {

    hideAll();

    return;

  }

  const now = Date.now();

  const fresh = hasFreshTracks(now);

  const session =

    anchorModule.getStatus().cameraSession;

  const ordered = Array.from(

    attachments.values()

  ).sort(function (a, b) {

    const aLayer =

      a.placement.layer === "BEHIND" ? 0 : 1;

    const bLayer =

      b.placement.layer === "BEHIND" ? 0 : 1;

    return aLayer - bLayer;

  });

  for (const item of ordered) {

    // 攝影機來源或身分改變時，
    // 不使用上一個作品的記憶位置。

    if (

      item.stream !== stream ||

      item.anchor.cameraSession !== session

    ) {

      clearFollowMemory(item);

      continue;

    }

    const track = resolveFollowTrack(

      item,

      pixelTracks,

      fresh,

      now,

      W,

      H

    );

    if (!track) {

      continue;

    }

    const position = calculatePosition(

      item,

      track,

      W,

      H

    );

    try {

      drawAttachment(

        ctx,

        item,

        position,

        track

      );

      item.visible = true;

      item.lastPosition = position;

      state.visibleCount++;

      state.renderedCount++;

    } catch (error) {

      state.lastError = error.message;

    }

  }

  state.hiddenCount =

    attachments.size - state.visibleCount;

}

  /***********************************************
   * 13｜設定 AI 智慧附著參數
   ***********************************************/

  function setPlacement(id, placement) {

    const item = attachments.get(String(id));

    if (

      !item ||

      !placement ||

      typeof placement !== "object"

    ) {

      return false;

    }

    item.placement = normalizePlacement(

      Object.assign(

        {},

        item.placement,

        placement

      )

    );

    emit(

      "mindspace:attachment-placement-updated",

      serialize(item)

    );

    return true;

  }


  /***********************************************
   * 14｜生成狀態管理
   ***********************************************/

  function setGenerationState(id, status, error) {

    const item = attachments.get(String(id));

    if (!item) {

      return false;

    }

    const allowed = [

      "waiting-ai",

      "analyzing",

      "generating",

      "image-ready",

      "failed"

    ];

    if (!allowed.includes(status)) {

      return false;

    }

    if (

      status === "image-ready" &&

      !item.image

    ) {

      return false;

    }

    const previousStatus = item.status;

    item.status = status;

    item.error = String(error || "");

    if (

      status === "failed" &&

      previousStatus !== "failed"

    ) {

      state.failedCount++;

      state.lastError = item.error;

    }

    emit(

      "mindspace:attachment-state-changed",

      serialize(item)

    );

    return true;

  }


  /***********************************************
   * 15｜圖片載入工具
   ***********************************************/

  function loadImage(source) {

    return new Promise(function (resolve, reject) {

      const image = new Image();

      let finished = false;

      const timeout = setTimeout(

        function () {

          finish(

            new Error("圖片載入逾時")

          );

        },

        CONFIG.IMAGE_TIMEOUT

      );

      function finish(error) {

        if (finished) return;

        finished = true;

        clearTimeout(timeout);

        image.onload = null;

        image.onerror = null;

        if (error) {

          reject(error);

        } else {

          resolve(image);

        }

      }

      image.onload = function () {

        if (

          image.naturalWidth <= 0 ||

          image.naturalHeight <= 0

        ) {

          finish(

            new Error("圖片尺寸不正確")

          );

          return;

        }

        finish(null);

      };

      image.onerror = function () {

        finish(

          new Error("圖片載入失敗")

        );

      };

      image.src = source;

    });

  }


  /***********************************************
   * 16｜保留原有圖片接口
   *
   * 此接口本身不代表 OpenAI 真實生成。
   ***********************************************/

  async function setImage(id, source) {

    const item = attachments.get(String(id));

    if (

      !item ||

      !authorized() ||

      typeof source !== "string" ||

      !source.trim()

    ) {

      return false;

    }

    const revision = ++item.imageRevision;

    item.imageLoading = true;

    try {

      const image = await loadImage(source);

      if (

        attachments.get(item.id) !== item ||

        item.imageRevision !== revision ||

        !authorized()

      ) {

        return false;

      }

      item.image = image;

      item.imageSource = source;

      item.provenance = {

        provider: "UNVERIFIED",

        verified: false

      };

      item.status = "image-ready";

      item.error = "";

      emit(

        "mindspace:attachment-image-ready",

        serialize(item)

      );

      return true;

    } catch (error) {

      if (

        attachments.get(item.id) === item &&

        item.imageRevision === revision

      ) {

        setGenerationState(

          item.id,

          "failed",

          error.message

        );

      }

      return false;

    } finally {

      if (item.imageRevision === revision) {

        item.imageLoading = false;

      }

    }

  }


  /***********************************************
   * 17｜接收真實 OpenAI 生成結果
   *
   * 下一階段由 spatial-ai.js 及生成模組呼叫。
   ***********************************************/

  async function setGeneratedImage(

    id,

    result,

    placement

  ) {

    const item = attachments.get(String(id));

    if (!item || !authorized()) {

      return false;

    }

    if (

      !result ||

      result.success !== true ||

      result.provider !== "OpenAI" ||

      !result.responseId ||

      !result.requestId ||

      typeof result.image !== "string" ||

      !result.image.startsWith(

        "data:image/png;base64,"

      ) ||

      result.cached === true

    ) {

      setGenerationState(

        item.id,

        "failed",

        "未取得符合要求的 OpenAI 生成結果"

      );

      return false;

    }

    const revision = ++item.imageRevision;

    item.imageLoading = true;

    try {

      const image = await loadImage(

        result.image

      );

      if (

        attachments.get(item.id) !== item ||

        item.imageRevision !== revision ||

        !authorized()

      ) {

        return false;

      }

      const anchorModule = getAnchor();

      if (

        !anchorModule ||

        anchorModule.getStatus().cameraSession !==

          item.anchor.cameraSession ||

        getLiveStream() !== item.stream

      ) {

        setGenerationState(

          item.id,

          "failed",

          "攝影機來源已變更"

        );

        return false;

      }

      if (placement) {

        item.placement = normalizePlacement(

          Object.assign(

            {},

            item.placement,

            placement

          )

        );

      }

      item.image = image;

      item.imageSource = result.image;

      item.provenance = {

        provider: "OpenAI",

        verified: true,

        responseId: String(result.responseId),

        requestId: String(result.requestId),

        cached: false,

        receivedAt: Date.now()

      };

      item.status = "image-ready";

      item.error = "";

      state.generatedCount++;

      state.lastReason = "OPENAI_IMAGE_READY";

      state.lastError = "";

      console.info(

        "[Mindspace Attachment] OpenAI 圖片已附著",

        serialize(item)

      );

      emit(

        "mindspace:attachment-image-ready",

        serialize(item)

      );

      return true;

    } catch (error) {

      if (

        attachments.get(item.id) === item &&

        item.imageRevision === revision

      ) {

        setGenerationState(

          item.id,

          "failed",

          error.message

        );

      }

      return false;

    } finally {

      if (item.imageRevision === revision) {

        item.imageLoading = false;

      }

    }

  }


  /***********************************************
   * 18｜調整造型比例
   ***********************************************/

  function setScale(id, scale) {

    const item = attachments.get(String(id));

    if (

      !item ||

      !Number.isFinite(scale)

    ) {

      return false;

    }

    return setPlacement(

      id,

      {

        scale: scale

      }

    );

  }


  /***********************************************
   * 19｜調整造型角度
   ***********************************************/

  function setRotation(id, radians) {

    const item = attachments.get(String(id));

    if (

      !item ||

      !Number.isFinite(radians)

    ) {

      return false;

    }

    return setPlacement(

      id,

      {

        rotation: radians

      }

    );

  }


  /***********************************************
   * 20｜取得指定作品生成資訊
   ***********************************************/

  function getAttachment(id) {

    const item = attachments.get(String(id));

    return item

      ? serialize(item)

      : null;

  }

  function getGenerationContext(id) {

    const item = attachments.get(String(id));

    const tracker = getTracker();

    const anchorModule = getAnchor();

    if (

      !item ||

      !tracker ||

      !anchorModule ||

      !authorized() ||

      item.stream !== getLiveStream() ||

      item.anchor.cameraSession !==

        anchorModule.getStatus().cameraSession ||

      !hasFreshTracks(Date.now())

    ) {

      return null;

    }

    const track = tracker.getTracks().find(

      function (candidate) {

        return (

          sameIdentity(

            candidate,

            item.anchor

          ) &&

          validTrack(candidate)

        );

      }

    );

    if (!track) {

      return null;

    }

    return {

      attachmentId: item.id,

      roleId: item.roleId,

      part: item.part,

      style: item.style,

      imagePrompt: item.imagePrompt,

      anchor: clone(item.anchor),

      placement: clone(item.placement),

      track: {

        id: track.id,

        bornAt: track.bornAt,

        x: track.x,

        y: track.y,

        width: track.width,

        height: track.height,

        confidence: track.confidence

      },

      capturedAt: Date.now()

    };

  }


  /***********************************************
   * 21｜重新請求生成
   ***********************************************/

  function requestGeneration(id) {

    const item = attachments.get(String(id));

    if (

      !item ||

      !state.enabled ||

      !authorized() ||

      !getGenerationContext(id)

    ) {

      return false;

    }

    if (

      item.status === "analyzing" ||

      item.status === "generating" ||

      item.imageLoading

    ) {

      return false;

    }

    item.generationRevision++;

    item.status = "waiting-ai";

    item.error = "";

    emit(

      "mindspace:attachment-generation-request",

      serialize(item)

    );

    return true;

  }


  /***********************************************
   * 22｜公開診斷資料
   ***********************************************/

  function serialize(item) {

    return {

      id: item.id,

      roleId: item.roleId,

      part: item.part,

      style: item.style,

      imagePrompt: item.imagePrompt,

      anchor: clone(item.anchor),

      placement: clone(item.placement),

      scale: item.placement.scale,

      rotation: item.placement.rotation,

      status: item.status,

    visible: item.visible,

trackingMode: item.trackingMode,

lastValidAt: item.lastValidAt,

renderAlpha: item.renderAlpha,

hasImage: Boolean(item.image),
      imageLoading: item.imageLoading,

      generationRevision:

        item.generationRevision,

      provenance: item.provenance

        ? clone(item.provenance)

        : null,

      error: item.error,

      lastPosition: item.lastPosition

        ? clone(item.lastPosition)

        : null,

      createdAt: item.createdAt

    };

  }

  function getAttachments() {

    return Array.from(

      attachments.values()

    ).map(serialize);

  }

  function getStatus() {

    const items = Array.from(

      attachments.values()

    );

    return {

      version: CONFIG.VERSION,

      enabled: state.enabled,

      attachmentCount: attachments.size,

      receivedCount: state.receivedCount,

      rejectedCount: state.rejectedCount,

      renderedCount: state.renderedCount,

      visibleCount: state.visibleCount,

      hiddenCount: state.hiddenCount,

      generatedCount: state.generatedCount,

      failedCount: state.failedCount,

      waitingCount: items.filter(

        item => item.status === "waiting-ai"

      ).length,

      analyzingCount: items.filter(

        item => item.status === "analyzing"

      ).length,

      generatingCount: items.filter(

        item => item.status === "generating"

      ).length,

      imageReadyCount: items.filter(

        item => item.status === "image-ready"

      ).length,

      lastAttachmentId: state.lastAttachmentId,

      lastReason: state.lastReason,

      lastError: state.lastError

    };

  }


  /***********************************************
   * 23｜重置與隱藏
   ***********************************************/

  function reset() {

    attachments.clear();

    state.visibleCount = 0;

    state.hiddenCount = 0;

    state.lastAttachmentId = null;

    state.lastReason = "RESET";

    state.lastError = "";

  }

 function hideAll() {

  for (const item of attachments.values()) {

    item.visible = false;

    clearFollowMemory(item);

  }

  state.visibleCount = 0;

  state.hiddenCount = attachments.size;

}

  function start() {

    state.enabled = true;

  }

  function stop() {

    state.enabled = false;

    hideAll();

  }


  /***********************************************
   * 24｜事件監聽
   ***********************************************/

  window.addEventListener(

    "mindspace:companion-attachment-request",

    onAttachmentRequest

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

  window.addEventListener(

    "pagehide",

    hideAll

  );

  document.addEventListener(

    "visibilitychange",

    function () {

      if (document.hidden) {

        hideAll();

      }

    }

  );


  /***********************************************
   * 25｜公開接口
   ***********************************************/

  window.MindspaceSpatialAttachment = {

    version: CONFIG.VERSION,

    start,

    stop,

    reset,

    hideAll,

    draw,

    setImage,

    setGeneratedImage,

    setPlacement,

    setGenerationState,

    setScale,

    setRotation,

    getAttachment,

    getAttachments,

    getGenerationContext,

    requestGeneration,

    getStatus

  };

  console.info(

    "[Mindspace Attachment] V2.1.0 Ready"

  );

})();
