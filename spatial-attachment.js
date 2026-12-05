
/*************************************************
 * Mindspace Spatial Attachment V1.0.0
 *
 * STEP 2.2
 *
 * 01 接收真實語音定位事件
 * 02 作品身分與攝影機來源驗證
 * 03 U、V 相對座標附著
 * 04 跟隨實體積木移動
 * 05 跟隨實體積木縮放
 * 06 遮擋時暫時隱藏
 * 07 多作品獨立造型管理
 * 08 測試造型渲染
 * 09 預留真實 AI 圖片接口
 *
 * 不修改 Tracker、Anchor、Companion
 * 本階段不呼叫圖片生成 API
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialAttachment) return;

  const CONFIG = {

    VERSION: "1.0.0",

    MIN_CONFIDENCE: 0.45,

    MIN_ALPHA: 0.75,

    MAX_FRAME_AGE: 1000,

    MAX_ATTACHMENTS: 100,

    DEFAULT_SCALE: 0.85,

    MIN_SIZE: 12,

    MAX_SIZE_RATIO: 0.6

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

      ai && ai.isAuthorized()

    );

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
   * 04｜確認作品身分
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
   * 05｜驗證定位資料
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
   * 06｜接收 Companion 造型需求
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

        part: String(attachment.part || "造型"),

        style: String(attachment.style || ""),

        imagePrompt: String(

          attachment.imagePrompt || ""

        ),

        anchor: clone(anchor),

        stream: stream,

        scale: CONFIG.DEFAULT_SCALE,

        rotation: 0,

        image: null,

        imageSource: null,

        imageLoading: false,

        status: "preview-ready",

        visible: false,

        lastPosition: null,

        createdAt: Date.now()

      };

      attachments.set(id, item);

      state.receivedCount++;

      state.lastAttachmentId = id;

      state.lastReason = "ATTACHMENT_CREATED";

      state.lastError = "";

      console.info(

        "[Mindspace Attachment] 測試造型已建立",

        serialize(item)

      );

      emit(

        "mindspace:attachment-created",

        serialize(item)

      );

    } catch (error) {

      state.lastError = error.message;

      reject("CREATE_ERROR");

    }

  }


  /***********************************************
   * 07｜計算造型附著位置
   *
   * track 為世界畫面的像素座標。
   * u、v 為積木邊界內的相對位置。
   ***********************************************/

  function calculatePosition(item, track, W, H) {

    const left = track.x - track.width / 2;

    const top = track.y - track.height / 2;

    const x = left +

      item.anchor.u * track.width;

    const y = top +

      item.anchor.v * track.height;

    const size = clamp(

      Math.max(track.width, track.height) *

        item.scale,

      CONFIG.MIN_SIZE,

      Math.max(

        CONFIG.MIN_SIZE,

        Math.min(W, H) * CONFIG.MAX_SIZE_RATIO

      )

    );

    return {

      x: x,

      y: y,

      size: size,

      trackWidth: track.width,

      trackHeight: track.height,

      rotation: item.rotation

    };

  }


  /***********************************************
   * 08｜測試用積木圖形
   *
   * 此處是 Canvas 測試圖形，
   * 不是 OpenAI 生成圖片。
   ***********************************************/

  function drawBrick(ctx, x, y, size, color, angle) {

    ctx.save();

    ctx.translate(x, y);

    ctx.rotate(angle || 0);

    ctx.scale(size, size);

    ctx.beginPath();

    ctx.moveTo(-0.5, -0.5);

    ctx.lineTo(-0.18, -0.5);

    ctx.lineTo(-0.18, -0.15);

    ctx.lineTo(0.18, -0.15);

    ctx.lineTo(0.18, -0.5);

    ctx.lineTo(0.5, -0.5);

    ctx.lineTo(0.5, 0.5);

    ctx.lineTo(0.18, 0.5);

    ctx.lineTo(0.18, 0.15);

    ctx.lineTo(-0.18, 0.15);

    ctx.lineTo(-0.18, 0.5);

    ctx.lineTo(-0.5, 0.5);

    ctx.closePath();

    ctx.fillStyle = color;

    ctx.fill();

    ctx.strokeStyle = "rgba(255,255,255,0.65)";

    ctx.lineWidth = 0.035;

    ctx.stroke();

    ctx.restore();

  }


  /***********************************************
   * 09｜測試翅膀
   ***********************************************/

  function drawWings(ctx, size) {

    const unit = size * 0.19;

    const colors = [

      "#82D8F2",

      "#A8E8FF",

      "#D7F5FF",

      "#6EB8EA"

    ];

    for (const side of [-1, 1]) {

      for (let row = 0; row < 3; row++) {

        const count = 4 - row;

        for (let col = 0; col < count; col++) {

          drawBrick(

            ctx,

            side * (

              size * 0.10 +

              col * unit * 0.75

            ),

            -size * 0.10 -

              col * unit * 0.38 +

              row * unit * 0.75,

            unit,

            colors[(row + col) % colors.length],

            side * -0.35

          );

        }

      }

    }

  }


  /***********************************************
   * 10｜測試眼睛
   ***********************************************/

  function drawEyes(ctx, size) {

    const radius = size * 0.17;

    for (const side of [-1, 1]) {

      const x = side * radius * 1.25;

      ctx.beginPath();

      ctx.arc(

        x, 0, radius, 0, Math.PI * 2

      );

      ctx.fillStyle = "#F9FCFF";

      ctx.fill();

      ctx.beginPath();

      ctx.arc(

        x, 0, radius * 0.52, 0, Math.PI * 2

      );

      ctx.fillStyle = "#26394C";

      ctx.fill();

      ctx.beginPath();

      ctx.arc(

        x - radius * 0.15,

        -radius * 0.15,

        radius * 0.18,

        0,

        Math.PI * 2

      );

      ctx.fillStyle = "#FFFFFF";

      ctx.fill();

    }

  }


  /***********************************************
   * 11｜測試尾巴
   ***********************************************/

  function drawTail(ctx, size) {

    const unit = size * 0.20;

    for (let i = 0; i < 6; i++) {

      drawBrick(

        ctx,

        i * unit * 0.7,

        Math.sin(i * 0.6) * unit,

        unit * (1 - i * 0.07),

        i % 2 === 0

          ? "#E6B6FF"

          : "#AC8BEA",

        i * 0.12

      );

    }

  }


  /***********************************************
   * 12｜測試觸角
   ***********************************************/

  function drawAntenna(ctx, size) {

    const unit = size * 0.14;

    for (const side of [-1, 1]) {

      for (let i = 0; i < 4; i++) {

        drawBrick(

          ctx,

          side * (

            unit * 0.4 +

            i * unit * 0.35

          ),

          -i * unit * 0.8,

          unit,

          i === 3

            ? "#FFE28A"

            : "#A6E3B4",

          side * 0.25

        );

      }

    }

  }


  /***********************************************
   * 13｜其他造型的通用測試圖形
   ***********************************************/

  function drawGeneric(ctx, size) {

    const unit = size * 0.23;

    drawBrick(

      ctx, 0, 0, unit, "#FFD68A", 0

    );

    drawBrick(

      ctx,

      -unit * 0.75,

      -unit * 0.75,

      unit,

      "#F7A8BD",

      0.2

    );

    drawBrick(

      ctx,

      unit * 0.75,

      -unit * 0.75,

      unit,

      "#A7D9FF",

      -0.2

    );

  }


  /***********************************************
   * 14｜選擇測試圖形
   ***********************************************/

  function drawPreview(ctx, item, size) {

    const part = item.part.toLowerCase();

    if (/翅膀|翼|wing/.test(part)) {

      drawWings(ctx, size);

    } else if (/眼睛|眼球|eye/.test(part)) {

      drawEyes(ctx, size);

    } else if (/尾巴|tail/.test(part)) {

      drawTail(ctx, size);

    } else if (/觸角|天線|antenna/.test(part)) {

      drawAntenna(ctx, size);

    } else {

      drawGeneric(ctx, size);

    }

    // 清楚標示為測試圖形。

    ctx.font = "11px Arial";

    ctx.textAlign = "center";

    ctx.fillStyle = "#FFFFFF";

    ctx.shadowColor = "#000000";

    ctx.shadowBlur = 4;

    ctx.fillText(

      "PREVIEW",

      0,

      size * 0.65 + 14

    );

  }


  /***********************************************
   * 15｜繪製單一附著造型
   ***********************************************/

  function drawAttachment(ctx, item, position, track) {

    ctx.save();

    try {

      ctx.translate(position.x, position.y);

      ctx.rotate(position.rotation);

      ctx.globalAlpha = clamp(track.alpha, 0, 1);

      if (

        item.image &&

        item.image.complete &&

        item.image.naturalWidth > 0

      ) {

        const aspect =

          item.image.naturalWidth /

          item.image.naturalHeight;

        let width = position.size;

        let height = position.size;

        if (aspect >= 1) {

          height = width / aspect;

        } else {

          width = height * aspect;

        }

        ctx.drawImage(

          item.image,

          -width / 2,

          -height / 2,

          width,

          height

        );

      } else {

        drawPreview(

          ctx,

          item,

          position.size

        );

      }

    } finally {

      ctx.restore();

    }

  }


  /***********************************************
   * 16｜每一幀更新附著位置
   ***********************************************/

  function draw(ctx, pixelTracks, W, H) {

    state.visibleCount = 0;

    state.hiddenCount = attachments.size;

    for (const item of attachments.values()) {

      item.visible = false;

      item.lastPosition = null;

    }

    if (

      !state.enabled ||

      !ctx ||

      !Array.isArray(pixelTracks) ||

      !authorized() ||

      document.hidden ||

      !hasFreshTracks(Date.now())

    ) {

      return;

    }

    const stream = getLiveStream();

    const anchorModule = getAnchor();

    if (!stream || !anchorModule) {

      return;

    }

    const session =

      anchorModule.getStatus().cameraSession;

    for (const item of attachments.values()) {

      if (

        item.stream !== stream ||

        item.anchor.cameraSession !== session

      ) {

        continue;

      }

      const track = pixelTracks.find(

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

      // 作品遮擋或暫時消失時不繪製，
      // 但保留造型資料。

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
   * 17｜預留 AI 圖片載入接口
   *
   * STEP 2.3 使用。
   * 本函式不會自行呼叫 OpenAI。
   ***********************************************/

  function setImage(id, source) {

    const item = attachments.get(String(id));

    if (

      !item ||

      typeof source !== "string" ||

      !source.trim()

    ) {

      return Promise.resolve(false);

    }

    return new Promise(function (resolve) {

      const image = new Image();

      item.imageLoading = true;

      const timeout = setTimeout(

        function () {

          finish(false);

        },

        15000

      );

      let finished = false;

      function finish(success) {

        if (finished) return;

        finished = true;

        clearTimeout(timeout);

        image.onload = null;

        image.onerror = null;

        if (

          attachments.get(item.id) !== item

        ) {

          resolve(false);

          return;

        }

        item.imageLoading = false;

        if (success) {

          item.image = image;

          item.imageSource = source;

          item.status = "image-ready";

          emit(

            "mindspace:attachment-image-ready",

            serialize(item)

          );

        } else {

          state.lastError =

            "造型圖片載入失敗";

        }

        resolve(success);

      }

      image.onload = function () {

        finish(image.naturalWidth > 0);

      };

      image.onerror = function () {

        finish(false);

      };

      image.src = source;

    });

  }


  /***********************************************
   * 18｜調整造型比例
   ***********************************************/

  function setScale(id, scale) {

    const item = attachments.get(String(id));

    if (!item || !Number.isFinite(scale)) {

      return false;

    }

    item.scale = clamp(scale, 0.1, 3);

    return true;

  }


  /***********************************************
   * 19｜調整造型角度
   ***********************************************/

  function setRotation(id, radians) {

    const item = attachments.get(String(id));

    if (!item || !Number.isFinite(radians)) {

      return false;

    }

    item.rotation = radians;

    return true;

  }


  /***********************************************
   * 20｜公開診斷資料
   ***********************************************/

  function serialize(item) {

    return {

      id: item.id,

      roleId: item.roleId,

      part: item.part,

      style: item.style,

      imagePrompt: item.imagePrompt,

      anchor: clone(item.anchor),

      scale: item.scale,

      rotation: item.rotation,

      status: item.status,

      visible: item.visible,

      hasImage: Boolean(item.image),

      imageLoading: item.imageLoading,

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

    return {

      version: CONFIG.VERSION,

      enabled: state.enabled,

      attachmentCount: attachments.size,

      receivedCount: state.receivedCount,

      rejectedCount: state.rejectedCount,

      renderedCount: state.renderedCount,

      visibleCount: state.visibleCount,

      hiddenCount: state.hiddenCount,

      lastAttachmentId: state.lastAttachmentId,

      lastReason: state.lastReason,

      lastError: state.lastError

    };

  }


  /***********************************************
   * 21｜重置測試造型
   *
   * 只清除本模組的暫時渲染資料，
   * 不刪除角色記憶或 Firebase 素材。
   ***********************************************/

  function reset() {

    attachments.clear();

    state.visibleCount = 0;

    state.hiddenCount = 0;

    state.lastAttachmentId = null;

    state.lastReason = "RESET";

  }

  function hideAll() {

    for (const item of attachments.values()) {

      item.visible = false;

      item.lastPosition = null;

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
   * 22｜事件監聽
   ***********************************************/

  window.addEventListener(

    "mindspace:companion-attachment-request",

    onAttachmentRequest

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
   * 23｜公開接口
   ***********************************************/

  window.MindspaceSpatialAttachment = {

    version: CONFIG.VERSION,

    start,

    stop,

    reset,

    hideAll,

    draw,

    setImage,

    setScale,

    setRotation,

    getAttachments,

    getStatus

  };

  console.info(

    "[Mindspace Attachment] V1.0.0 Ready"

  );

})();
