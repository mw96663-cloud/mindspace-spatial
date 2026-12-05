/*************************************************
 * Mindspace Spatial Attachment AI V1.0.0
 *
 * STEP 2.3.4
 *
 * 01 自動接收造型需求
 * 02 真實攝影機影像
 * 03 Vision 通道等待
 * 04 OpenAI 智慧附著分析
 * 05 OpenAI 真實圖片生成
 * 06 透明背景驗證
 * 07 圖片連接點初步校正
 * 08 作品身分與來源驗證
 * 09 多筆需求排隊
 * 10 生成診斷與錯誤管理
 *
 * 不修改 Tracker / Hand / Anchor
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialAttachmentAI) return;

  const CONFIG = {

    VERSION: "1.0.0",

    CAPTURE_MAX_WIDTH: 960,

    CAPTURE_MAX_HEIGHT: 720,

    JPEG_QUALITY: 0.82,

    MAX_IMAGE_LENGTH: 1500000,

    CHANNEL_WAIT_TIMEOUT: 90000,

    CHANNEL_WAIT_INTERVAL: 200,

    MAX_QUEUE: 20,

    ALPHA_THRESHOLD: 32,

    MIN_TRANSPARENT_RATIO: 0.005,

    MIN_VISIBLE_RATIO: 0.005,

    MAX_PIVOT_ADJUSTMENT: 0.25

  };

  const queue = [];

  const queuedIds = new Set();

  let activeJob = null;

  let running = false;

  let enabled = true;

  let generation = 0;

  const state = {

    receivedCount: 0,

    completedCount: 0,

    failedCount: 0,

    cancelledCount: 0,

    analysisCount: 0,

    imageCount: 0,

    lastAttachmentId: null,

    lastStage: "READY",

    lastError: "",

    lastAnalysis: null,

    lastImage: null,

    lastCalibration: null

  };


  /***********************************************
   * 01｜取得其他模組
   ***********************************************/

  function getAI() {

    return window.MindspaceSpatialAI;

  }

  function getAttachmentModule() {

    return window.MindspaceSpatialAttachment;

  }

  function getVideo() {

    return document.getElementById("video");

  }

  function getObserver() {

    return window.MindspaceSpatialObserver;

  }

  function clone(value) {

    return JSON.parse(JSON.stringify(value));

  }

  function emit(name, detail) {

    window.dispatchEvent(

      new CustomEvent(name, {

        detail: detail

      })

    );

  }

  function delay(ms) {

    return new Promise(function(resolve) {

      setTimeout(resolve, ms);

    });

  }

  function clamp(value, min, max) {

    return Math.max(min, Math.min(max, value));

  }


  /***********************************************
   * 02｜更新生成階段
   ***********************************************/

  function setStage(job, stage, error) {

    state.lastAttachmentId = job.id;

    state.lastStage = stage;

    state.lastError = String(error || "");

    emit(

      "mindspace:attachment-ai-stage",

      {

        attachmentId: job.id,

        roleId: job.roleId,

        stage: stage,

        error: state.lastError,

        queueLength: queue.length,

        time: Date.now()

      }

    );

    console.info(

      "[Mindspace Attachment AI]",

      job.id,

      stage

    );

  }


  /***********************************************
   * 03｜確認作品與生成需求仍然有效
   ***********************************************/

  function sameAnchor(a, b) {

    return Boolean(

      a &&

      b &&

      String(a.trackId) === String(b.trackId) &&

      a.trackBornAt === b.trackBornAt &&

      a.cameraSession === b.cameraSession &&

      a.u === b.u &&

      a.v === b.v

    );

  }

  function isJobValid(job) {

    const ai = getAI();

    const attachmentModule = getAttachmentModule();

    const video = getVideo();

    if (

      !enabled ||

      job.generation !== generation ||

      !ai ||

      !attachmentModule ||

      !ai.isAuthorized() ||

      !video ||

      !video.srcObject ||

      video.srcObject !== job.stream

    ) {

      return false;

    }

    const live = video.srcObject

      .getVideoTracks()

      .some(function(track) {

        return (

          track.readyState === "live" &&

          track.enabled

        );

      });

    if (!live) {

      return false;

    }

    const current =

      attachmentModule.getAttachment(job.id);

    if (

      !current ||

      String(current.roleId) !== job.roleId ||

      current.generationRevision !== job.revision ||

      !sameAnchor(current.anchor, job.anchor)

    ) {

      return false;

    }

    const anchorModule =

      window.MindspaceSpatialAnchor;

    if (

      !anchorModule ||

      anchorModule.getStatus().cameraSession !==

        job.anchor.cameraSession

    ) {

      return false;

    }

    return true;

  }

  function assertJobValid(job) {

    if (!isJobValid(job)) {

      const error = new Error(

        "作品或攝影機來源已變更"

      );

      error.cancelled = true;

      throw error;

    }

  }


  /***********************************************
   * 04｜等待 AI 通道
   *
   * 不使用固定延遲猜測 API 是否完成。
   * 實際讀取 spatial-ai.js 的通道狀態。
   ***********************************************/

  async function waitChannel(job, channel) {

    const startedAt = Date.now();

    while (true) {

      assertJobValid(job);

      const ai = getAI();

      const status = ai.getImaginationStatus();

      let busy = false;

      if (channel === "vision") {

        busy = status.visionBusy;

      }

      if (channel === "image") {

        busy = status.imageBusy;

      }

      if (!busy) {

        return true;

      }

      if (

        Date.now() - startedAt >

        CONFIG.CHANNEL_WAIT_TIMEOUT

      ) {

        throw new Error(

          "等待 AI " + channel + " 通道逾時"

        );

      }

      await delay(

        CONFIG.CHANNEL_WAIT_INTERVAL

      );

    }

  }


  /***********************************************
   * 05｜擷取實際攝影機畫面
   *
   * 使用原始 video，不擷取虛擬特效。
   ***********************************************/

  function captureCameraImage(job) {

    assertJobValid(job);

    const video = getVideo();

    if (

      document.hidden ||

      !video ||

      video.readyState < 2 ||

      video.videoWidth <= 0 ||

      video.videoHeight <= 0

    ) {

      throw new Error(

        "目前無法取得攝影機影像"

      );

    }

    const scale = Math.min(

      1,

      CONFIG.CAPTURE_MAX_WIDTH /

        video.videoWidth,

      CONFIG.CAPTURE_MAX_HEIGHT /

        video.videoHeight

    );

    const canvas =

      document.createElement("canvas");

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

        "無法建立影像擷取介面"

      );

    }

    ctx.drawImage(

      video,

      0,

      0,

      canvas.width,

      canvas.height

    );

    let quality = CONFIG.JPEG_QUALITY;

    let image = canvas.toDataURL(

      "image/jpeg",

      quality

    );

    while (

      image.length > CONFIG.MAX_IMAGE_LENGTH &&

      quality > 0.35

    ) {

      quality -= 0.1;

      image = canvas.toDataURL(

        "image/jpeg",

        quality

      );

    }

    if (

      !image.startsWith(

        "data:image/jpeg;base64,"

      ) ||

      image.length > CONFIG.MAX_IMAGE_LENGTH

    ) {

      throw new Error(

        "攝影機影像格式錯誤或過大"

      );

    }

    return image;

  }


  /***********************************************
   * 06｜取得最新作品位置
   ***********************************************/

  function captureContext(job) {

    assertJobValid(job);

    const attachmentModule =

      getAttachmentModule();

    const context =

      attachmentModule.getGenerationContext(

        job.id

      );

    if (!context) {

      throw new Error(

        "目前沒有看見指定的實體作品"

      );

    }

    if (

      !sameAnchor(

        context.anchor,

        job.anchor

      )

    ) {

      throw new Error(

        "作品定位資訊已變更"

      );

    }

    return context;

  }


  /***********************************************
   * 07｜真實 OpenAI 智慧附著分析
   ***********************************************/

  async function analyze(job) {

    const ai = getAI();

    const attachmentModule =

      getAttachmentModule();

    if (

      typeof ai.analyzeAttachment !== "function"

    ) {

      throw new Error(

        "尚未載入智慧附著分析接口"

      );

    }

    setStage(job, "WAITING_VISION");

    attachmentModule.setGenerationState(

      job.id,

      "analyzing"

    );

    await waitChannel(job, "vision");

    assertJobValid(job);

    const context = captureContext(job);

    const image = captureCameraImage(job);

    setStage(job, "ANALYZING");

    const result = await ai.analyzeAttachment(

      image,

      context

    );

    assertJobValid(job);

    if (

      !result ||

      result.success !== true ||

      result.provider !== "OpenAI" ||

      result.type !== "ATTACHMENT_PLAN" ||

      !result.responseId ||

      !result.requestId ||

      !result.imagePrompt ||

      !result.placement ||

      String(result.attachmentId) !== job.id ||

      String(result.roleId) !== job.roleId ||

      !sameAnchor(result.anchor, job.anchor)

    ) {

      throw new Error(

        "智慧附著分析結果驗證失敗"

      );

    }

    state.analysisCount++;

    state.lastAnalysis = {

      attachmentId: job.id,

      provider: result.provider,

      responseId: result.responseId,

      requestId: result.requestId,

      model: result.model,

      imagePrompt: result.imagePrompt,

      placement: clone(result.placement),

      time: Date.now()

    };

    attachmentModule.setPlacement(

      job.id,

      result.placement

    );

    return result;

  }


  /***********************************************
   * 08｜建立正式圖片生成描述
   ***********************************************/

  function buildImagePrompt(plan) {

    const placement = plan.placement;

    const originalPrompt =

      String(plan.imagePrompt).trim();

    const additional = [

      "Generate only the requested new attachment.",

      "Use interlocking Plus-Plus double-cross bricks.",

      "Preserve the child's requested colors and shape.",

      "Do not recreate the original physical creation.",

      "Use a genuinely transparent PNG background.",

      "No scenery, floor, labels, text or pedestal.",

      "Keep the complete accessory visible.",

      "Place the physical connection area near normalized canvas coordinates U=" +

        placement.pivotU.toFixed(3) +

        ", V=" +

        placement.pivotV.toFixed(3) +

        ".",

      "The connection area should contain actual visible bricks, not empty transparent space."

    ].join("\n");

    const prompt =

      originalPrompt + "\n\n" + additional;

    if (prompt.length > 3000) {

      return (

        originalPrompt.slice(

          0,

          3000 - additional.length - 2

        ) +

        "\n\n" +

        additional

      );

    }

    return prompt;

  }


  /***********************************************
   * 09｜真實 OpenAI 圖片生成
   ***********************************************/

  async function generate(job, plan) {

    const ai = getAI();

    const attachmentModule =

      getAttachmentModule();

    setStage(job, "WAITING_IMAGE");

    attachmentModule.setGenerationState(

      job.id,

      "generating"

    );

    await waitChannel(job, "image");

    assertJobValid(job);

    setStage(job, "GENERATING_IMAGE");

    const prompt = buildImagePrompt(plan);

    const result = await ai.generateImage(

      prompt,

      "ATTACHMENT",

      {

        reuse: false

      }

    );

    assertJobValid(job);

    if (

      !result ||

      result.success !== true ||

      result.provider !== "OpenAI" ||

      !result.responseId ||

      !result.requestId ||

      result.cached === true ||

      result.newAPIRequest !== true ||

      typeof result.image !== "string" ||

      !result.image.startsWith(

        "data:image/png;base64,"

      )

    ) {

      throw new Error(

        "未取得真實 OpenAI 生成圖片"

      );

    }

    state.imageCount++;

    state.lastImage = {

      attachmentId: job.id,

      provider: result.provider,

      responseId: result.responseId,

      requestId: result.requestId,

      model: result.model,

      cached: false,

      time: Date.now()

    };

    return result;

  }


  /***********************************************
   * 10｜讀取生成圖片
   ***********************************************/

  function loadImage(source) {

    return new Promise(function(resolve, reject) {

      const image = new Image();

      let finished = false;

      const timer = setTimeout(

        function() {

          finish(

            new Error("生成圖片讀取逾時")

          );

        },

        15000

      );

      function finish(error) {

        if (finished) return;

        finished = true;

        clearTimeout(timer);

        image.onload = null;

        image.onerror = null;

        if (error) {

          reject(error);

        } else {

          resolve(image);

        }

      }

      image.onload = function() {

        if (

          image.naturalWidth <= 0 ||

          image.naturalHeight <= 0

        ) {

          finish(

            new Error("生成圖片尺寸錯誤")

          );

          return;

        }

        finish(null);

      };

      image.onerror = function() {

        finish(

          new Error("生成圖片讀取失敗")

        );

      };

      image.src = source;

    });

  }


  /***********************************************
   * 11｜分析實際生成圖片的透明像素
   *
   * 不依照造型種類判斷。
   * 直接檢查圖片本身的 Alpha 通道。
   ***********************************************/

  async function inspectImage(source, placement) {

    const image = await loadImage(source);

    const scale = Math.min(

      1,

      512 / Math.max(

        image.naturalWidth,

        image.naturalHeight

      )

    );

    const canvas =

      document.createElement("canvas");

    canvas.width = Math.max(

      1,

      Math.round(image.naturalWidth * scale)

    );

    canvas.height = Math.max(

      1,

      Math.round(image.naturalHeight * scale)

    );

    const ctx = canvas.getContext(

      "2d",

      {

        willReadFrequently: true

      }

    );

    if (!ctx) {

      throw new Error(

        "無法分析生成圖片"

      );

    }

    ctx.drawImage(

      image,

      0,

      0,

      canvas.width,

      canvas.height

    );

    const W = canvas.width;

    const H = canvas.height;

    const pixels = ctx.getImageData(

      0,

      0,

      W,

      H

    ).data;

    let minX = W;

    let minY = H;

    let maxX = -1;

    let maxY = -1;

    let transparentCount = 0;

    let visibleCount = 0;

    const pivotX =

      placement.pivotU * (W - 1);

    const pivotY =

      placement.pivotV * (H - 1);

    let nearestX = null;

    let nearestY = null;

    let nearestDistance = Infinity;

    for (let y = 0; y < H; y++) {

      for (let x = 0; x < W; x++) {

        const index = (y * W + x) * 4;

        const alpha = pixels[index + 3];

        if (alpha <= 8) {

          transparentCount++;

        }

        if (alpha < CONFIG.ALPHA_THRESHOLD) {

          continue;

        }

        visibleCount++;

        minX = Math.min(minX, x);

        minY = Math.min(minY, y);

        maxX = Math.max(maxX, x);

        maxY = Math.max(maxY, y);

        const dx =

          (x - pivotX) / Math.max(1, W - 1);

        const dy =

          (y - pivotY) / Math.max(1, H - 1);

        const distance =

          dx * dx + dy * dy;

        if (distance < nearestDistance) {

          nearestDistance = distance;

          nearestX = x;

          nearestY = y;

        }

      }

    }

    const total = W * H;

    const transparentRatio =

      transparentCount / total;

    const visibleRatio =

      visibleCount / total;

    if (

      transparentRatio <

        CONFIG.MIN_TRANSPARENT_RATIO

    ) {

      throw new Error(

        "OpenAI 生成圖片缺少有效透明背景"

      );

    }

    if (

      visibleRatio < CONFIG.MIN_VISIBLE_RATIO ||

      maxX < minX ||

      maxY < minY

    ) {

      throw new Error(

        "生成圖片沒有有效可見造型"

      );

    }

    return {

      width: W,

      height: H,

      transparentRatio: transparentRatio,

      visibleRatio: visibleRatio,

      bounds: {

        left: minX / W,

        top: minY / H,

        right: (maxX + 1) / W,

        bottom: (maxY + 1) / H

      },

      nearestPivot: {

        u: nearestX / Math.max(1, W - 1),

        v: nearestY / Math.max(1, H - 1),

        distance: Math.sqrt(nearestDistance)

      }

    };

  }


  /***********************************************
   * 12｜初步校正圖片連接點
   *
   * 只校正圖片自身的 pivot。
   * 不修改兒童指定的 anchor.u / anchor.v。
   ***********************************************/

  async function calibrate(job, result, plan) {

    assertJobValid(job);

    setStage(job, "CALIBRATING");

    const placement = clone(plan.placement);

    const inspection = await inspectImage(

      result.image,

      placement

    );

    assertJobValid(job);

    const originalPivot = {

      u: placement.pivotU,

      v: placement.pivotV

    };

    const nearest = inspection.nearestPivot;

    let adjusted = false;

    if (

      nearest.distance > 0.002 &&

      nearest.distance <=

        CONFIG.MAX_PIVOT_ADJUSTMENT

    ) {

      placement.pivotU = clamp(

        nearest.u,

        0,

        1

      );

      placement.pivotV = clamp(

        nearest.v,

        0,

        1

      );

      adjusted = true;

    }

    placement.source =

      adjusted

        ? "OpenAI+AlphaCalibration"

        : "OpenAI";

    state.lastCalibration = {

      attachmentId: job.id,

      originalPivot: originalPivot,

      finalPivot: {

        u: placement.pivotU,

        v: placement.pivotV

      },

      adjusted: adjusted,

      distance: nearest.distance,

      needsReview:

        nearest.distance >

          CONFIG.MAX_PIVOT_ADJUSTMENT,

      transparentRatio:

        inspection.transparentRatio,

      visibleRatio:

        inspection.visibleRatio,

      bounds: inspection.bounds,

      time: Date.now()

    };

    console.info(

      "[Mindspace Attachment AI] 圖片校正",

      state.lastCalibration

    );

    return placement;

  }


  /***********************************************
   * 13｜將圖片正式附著到作品
   ***********************************************/

  async function applyImage(

    job,

    result,

    placement

  ) {

    assertJobValid(job);

    setStage(job, "APPLYING");

    const attachmentModule =

      getAttachmentModule();

    const success =

      await attachmentModule.setGeneratedImage(

        job.id,

        result,

        placement

      );

    assertJobValid(job);

    if (!success) {

      throw new Error(

        "生成圖片無法附著於指定作品"

      );

    }

    const attachment =

      attachmentModule.getAttachment(job.id);

    if (

      !attachment ||

      !attachment.hasImage ||

      !attachment.provenance ||

      attachment.provenance.provider !==

        "OpenAI" ||

      attachment.provenance.verified !== true ||

      !sameAnchor(

        attachment.anchor,

        job.anchor

      )

    ) {

      throw new Error(

        "最終附著結果驗證失敗"

      );

    }

    return attachment;

  }


  /***********************************************
   * 14｜完整生成流程
   ***********************************************/

  async function processJob(job) {

    const attachmentModule =

      getAttachmentModule();

    try {

      assertJobValid(job);

      const plan = await analyze(job);

      const image = await generate(

        job,

        plan

      );

      const placement = await calibrate(

        job,

        image,

        plan

      );

      const attachment = await applyImage(

        job,

        image,

        placement

      );

      state.completedCount++;

      setStage(job, "COMPLETED");

      emit(

        "mindspace:attachment-ai-completed",

        {

          attachmentId: job.id,

          roleId: job.roleId,

          attachment: attachment,

          analysis: clone(state.lastAnalysis),

          image: clone(state.lastImage),

          calibration: clone(

            state.lastCalibration

          )

        }

      );

      console.info(

        "[Mindspace Attachment AI] 真實生成完成",

        attachment

      );

    } catch (error) {

      if (

        error.cancelled ||

        !isJobValid(job)

      ) {

        state.cancelledCount++;

        setStage(

          job,

          "CANCELLED",

          error.message

        );

        const current =

          attachmentModule &&

          attachmentModule.getAttachment(job.id);

        if (

          current &&

          current.generationRevision ===

            job.revision &&

          sameAnchor(current.anchor, job.anchor)

        ) {

          attachmentModule.setGenerationState(

            job.id,

            "failed",

            "生成已取消，請重新確認作品"

          );

        }

        return;

      }

      state.failedCount++;

      setStage(

        job,

        "FAILED",

        error.message

      );

      attachmentModule.setGenerationState(

        job.id,

        "failed",

        error.message

      );

      emit(

        "mindspace:attachment-ai-failed",

        {

          attachmentId: job.id,

          roleId: job.roleId,

          message: String(error.message)

        }

      );

      console.error(

        "[Mindspace Attachment AI] 生成失敗",

        error

      );

    }

  }


  /***********************************************
   * 15｜多筆生成需求排隊
   ***********************************************/

  async function processQueue() {

    if (running || !enabled) {

      return;

    }

    running = true;

    try {

      while (

        enabled &&

        queue.length > 0

      ) {

        const job = queue.shift();

        activeJob = job;

        try {

          await processJob(job);

        } finally {

          queuedIds.delete(job.id);

          activeJob = null;

        }

      }

    } finally {

      running = false;

      activeJob = null;

    }

  }


  /***********************************************
   * 16｜接收兒童已確認的造型需求
   ***********************************************/

  function enqueue(detail) {

    const ai = getAI();

    const attachmentModule =

      getAttachmentModule();

    const video = getVideo();

    if (

      !enabled ||

      !ai ||

      !attachmentModule ||

      !ai.isAuthorized() ||

      !video ||

      !video.srcObject ||

      !detail ||

      !detail.id ||

      !detail.anchor

    ) {

      return false;

    }

    const id = String(detail.id);

    if (

      queuedIds.has(id) ||

      (activeJob && activeJob.id === id)

    ) {

      return false;

    }

    if (queue.length >= CONFIG.MAX_QUEUE) {

      attachmentModule.setGenerationState(

        id,

        "failed",

        "目前等待生成的造型過多"

      );

      return false;

    }

    const current =

      attachmentModule.getAttachment(id);

    if (

      !current ||

      !sameAnchor(

        current.anchor,

        detail.anchor

      )

    ) {

      return false;

    }

    const job = {

      id: id,

      roleId: String(current.roleId),

      anchor: clone(current.anchor),

      revision: current.generationRevision,

      generation: generation,

      stream: video.srcObject,

      queuedAt: Date.now()

    };

    queue.push(job);

    queuedIds.add(id);

    state.receivedCount++;

    setStage(job, "QUEUED");

    processQueue();

    return true;

  }


  /***********************************************
   * 17｜提供重新生成接口
   ***********************************************/

  function retry(id) {

    const attachmentModule =

      getAttachmentModule();

    if (

      !attachmentModule ||

      queuedIds.has(String(id))

    ) {

      return false;

    }

    return attachmentModule.requestGeneration(

      id

    );

  }


  /***********************************************
   * 18｜取消尚未完成的需求
   ***********************************************/

  function cancelAll() {

    generation++;

    const attachmentModule =

      getAttachmentModule();

    for (const job of queue) {

      state.cancelledCount++;

      queuedIds.delete(job.id);

      if (attachmentModule) {

        attachmentModule.setGenerationState(

          job.id,

          "failed",

          "生成需求已取消"

        );

      }

    }

    queue.length = 0;

    state.lastStage = "CANCELLED";

  }

  function start() {

    enabled = true;

    processQueue();

  }

  function stop() {

    enabled = false;

    cancelAll();

  }


  /***********************************************
   * 19｜提供完整診斷資料
   ***********************************************/

  function getStatus() {

    return {

      version: CONFIG.VERSION,

      enabled: enabled,

      running: running,

      queueLength: queue.length,

      activeAttachmentId:

        activeJob ? activeJob.id : null,

      receivedCount: state.receivedCount,

      completedCount: state.completedCount,

      failedCount: state.failedCount,

      cancelledCount: state.cancelledCount,

      analysisCount: state.analysisCount,

      imageCount: state.imageCount,

      lastAttachmentId:

        state.lastAttachmentId,

      lastStage: state.lastStage,

      lastError: state.lastError,

      lastAnalysis:

        state.lastAnalysis

          ? clone(state.lastAnalysis)

          : null,

      lastImage:

        state.lastImage

          ? clone(state.lastImage)

          : null,

      lastCalibration:

        state.lastCalibration

          ? clone(state.lastCalibration)

          : null

    };

  }


  /***********************************************
   * 20｜事件監聽
   ***********************************************/

  window.addEventListener(

    "mindspace:attachment-generation-request",

    function(event) {

      enqueue(event.detail);

    }

  );

  window.addEventListener(

    "mindspace:spatial-ai-auth-changed",

    function(event) {

      if (

        event.detail &&

        event.detail.authorized === false

      ) {

        cancelAll();

      }

    }

  );

  window.addEventListener(

    "pagehide",

    cancelAll

  );


  /***********************************************
   * 21｜公開接口
   ***********************************************/

  window.MindspaceSpatialAttachmentAI = {

    version: CONFIG.VERSION,

    start,

    stop,

    retry,

    cancelAll,

    getStatus

  };

  console.info(

    "[Mindspace Attachment AI] V1.0.0 Ready"

  );

})();
