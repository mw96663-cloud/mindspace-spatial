/*************************************************
 * Mindspace Environment Layout V1.0.0
 *
 * 01 擷取既有虛擬世界
 * 02 真實 OpenAI Vision 分析
 * 03 智慧位置及比例配置
 * 04 光影與色彩融合
 * 05 不干擾實體積木追蹤
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialEnvironmentLayout) {

    return;

  }

  const CONFIG = {

    VERSION: "1.0.0",

    MAX_CAPTURE_WIDTH: 960,

    WAIT_TIMEOUT: 120000,

    WAIT_INTERVAL: 200

  };

  let running = false;

  let completedCount = 0;

  let failedCount = 0;

  let lastError = "";

  let lastPlan = null;

  function clamp(value, min, max) {

    return Math.max(

      min,

      Math.min(max, value)

    );

  }

  function delay(ms) {

    return new Promise(resolve =>

      setTimeout(resolve, ms)

    );

  }

  /***********************************************
   * 01｜擷取既有虛擬世界
   *
   * 不擷取兒童或攝影機畫面。
   ***********************************************/

  function captureWorld() {

    const environment =

      window.MindspaceSpatialEnvironment;

    if (!environment) {

      throw new Error("找不到世界模組");

    }

    const output = document.getElementById(

      "output"

    );

    const ratio =

      output && output.width && output.height

        ? output.height / output.width

        : 9 / 16;

    const canvas = document.createElement(

      "canvas"

    );

    canvas.width = CONFIG.MAX_CAPTURE_WIDTH;

    canvas.height = Math.max(

      1,

      Math.round(canvas.width * ratio)

    );

    const ctx = canvas.getContext("2d");

    const success = environment.draw(

      ctx,

      canvas.width,

      canvas.height,

      performance.now() + 2000

    );

    if (!success) {

      throw new Error("尚未建立第一個世界");

    }

    let quality = 0.85;

    let image = canvas.toDataURL(

      "image/jpeg",

      quality

    );

    while (

      image.length > 1500000 &&

      quality > 0.35

    ) {

      quality -= 0.1;

      image = canvas.toDataURL(

        "image/jpeg",

        quality

      );

    }

    if (image.length > 1500000) {

      throw new Error("世界截圖檔案過大");

    }

    return image;

  }

  /***********************************************
   * 02｜等待 Vision 通道
   ***********************************************/

  async function waitVisionChannel(assertActive) {

    const startedAt = Date.now();

    while (

      Date.now() - startedAt <

      CONFIG.WAIT_TIMEOUT

    ) {

      if (assertActive) assertActive();

      const ai = window.MindspaceSpatialAI;

      if (!ai || !ai.isAuthorized()) {

        throw new Error("AI 尚未授權");

      }

      const status = ai.getImaginationStatus();

      const attachment =

        window.MindspaceSpatialAttachmentAI;

      const attachmentStatus = attachment

        ? attachment.getStatus()

        : null;

      if (

        !status.visionBusy &&

        !(

          attachmentStatus &&

          (

            attachmentStatus.running ||

            attachmentStatus.queueLength > 0

          )

        )

      ) {

        return;

      }

      await delay(CONFIG.WAIT_INTERVAL);

    }

    throw new Error("世界 Vision 通道等待逾時");

  }

  /***********************************************
   * 03｜驗證 AI 配置
   ***********************************************/

  function validatePlacement(p) {

    if (!p || typeof p !== "object") {

      throw new Error("缺少 AI 配置資料");

    }

    function number(name, min, max) {

      const value = p[name];

      if (

        typeof value !== "number" ||

        !Number.isFinite(value) ||

        value < min ||

        value > max

      ) {

        throw new Error(

          "AI 場景配置錯誤：" + name

        );

      }

      return value;

    }

    return {

      x: number("x", 0.02, 0.98),

      y: number("y", 0.05, 1),

      width: number("width", 0.05, 1.2),

      rotation: number("rotation", -0.35, 0.35),

      depth: number("depth", 0, 1),

      brightness: number("brightness", 0.75, 1.25),

      saturation: number("saturation", 0.7, 1.3),

      shadow: number("shadow", 0, 0.35),

      shadowOffsetX: number(

        "shadowOffsetX", -0.05, 0.05

      ),

      shadowOffsetY: number(

        "shadowOffsetY", -0.05, 0.05

      )

    };

  }

  /***********************************************
   * 04｜真實 AI 場景分析
   ***********************************************/

  async function analyze(job, assertActive) {

    if (running) {

      throw new Error("場景分析正在進行");

    }

    running = true;

    lastError = "";

    try {

      if (assertActive) assertActive();

      await waitVisionChannel(assertActive);

      if (assertActive) assertActive();

      const environment =

        window.MindspaceSpatialEnvironment;

      const memory = environment.getMemory();

      const image = captureWorld();

     const operation = String(

  job.operation || "ADD"

).toUpperCase();

const targetId = String(

  job.targetId || ""

);

const target = memory.elements.find(

  function(item) {

    return String(item.id) === targetId;

  }

);

if (

  ["MOVE", "RESIZE", "MODIFY"].includes(operation) &&

  !target

) {

  throw new Error("找不到指定的環境物件");

}

const context = {

  operation: operation,

  targetId: targetId,

  target: target

    ? {

        id: target.id,

        description: String(

          target.description || ""

        ).slice(0, 200),

        x: target.x,

        y: target.y,

        width: target.width,

        depth: target.depth

      }

    : null,

  description: String(

    job.description || ""

  ).slice(0, 500),

  imagePrompt: String(

    job.imagePrompt || ""

  ).slice(0, 1000),

  worldMemory: {

    background: String(

      memory.background || ""

    ).slice(0, 400),

    elements: memory.elements

      .slice(-12)

      .map(item => ({

        id: item.id,

        description: String(

          item.description || ""

        ).slice(0, 100),

        x: item.x,

        y: item.y,

        width: item.width,

        depth: item.depth

      }))

  }

};

      const result =

        await window.MindspaceSpatialAI

          .analyzeEnvironment(image, context);

      if (assertActive) assertActive();

      const placement = validatePlacement(

        result.placement

      );

      lastPlan = {

        placement: placement,

        imagePrompt: result.imagePrompt,

        reasoning: result.reasoning,

        provenance: {

          provider: "OpenAI",

          verified: true,

          responseId: result.responseId,

          requestId: result.requestId,

          analyzedAt: Date.now()

        }

      };

      completedCount++;

      console.info(

        "[Mindspace Layout] 真實 AI 場景配置",

        lastPlan

      );

      return lastPlan;

    } catch (error) {

      if (!error.cancelled) {

        failedCount++;

        lastError = error.message;

      }

      throw error;

    } finally {

      running = false;

    }

  }

  /***********************************************
   * 05｜透明圖片輪廓裁切
   *
   * 移除透明留白，讓 AI 的尺寸與位置
   * 對應到真正可見的素材。
   ***********************************************/

  function cropTransparentImage(image) {

    const canvas = document.createElement(

      "canvas"

    );

    canvas.width = image.naturalWidth;

    canvas.height = image.naturalHeight;

    const ctx = canvas.getContext("2d", {

      willReadFrequently: true

    });

    ctx.drawImage(image, 0, 0);

    const W = canvas.width;

    const H = canvas.height;

    const data = ctx.getImageData(

      0, 0, W, H

    ).data;

    let minX = W;

    let minY = H;

    let maxX = -1;

    let maxY = -1;

    for (let y = 0; y < H; y++) {

      for (let x = 0; x < W; x++) {

        const alpha = data[

          (y * W + x) * 4 + 3

        ];

        if (alpha >= 24) {

          minX = Math.min(minX, x);

          minY = Math.min(minY, y);

          maxX = Math.max(maxX, x);

          maxY = Math.max(maxY, y);

        }

      }

    }

    if (maxX < minX || maxY < minY) {

      throw new Error("環境素材沒有可見輪廓");

    }

    minX = Math.max(0, minX - 2);

    minY = Math.max(0, minY - 2);

    maxX = Math.min(W - 1, maxX + 2);

    maxY = Math.min(H - 1, maxY + 2);

    const cropped = document.createElement(

      "canvas"

    );

    cropped.width = maxX - minX + 1;

    cropped.height = maxY - minY + 1;

    cropped.getContext("2d").drawImage(

      canvas,

      minX,

      minY,

      cropped.width,

      cropped.height,

      0,

      0,

      cropped.width,

      cropped.height

    );

    return cropped;

  }

  /***********************************************
   * 06｜光影與景深渲染
   ***********************************************/

  function drawLayer(ctx, item, W, H, now) {

    const p = item.placement;

    const image = item.image;

    const sourceWidth =

      image.naturalWidth || image.width;

    const sourceHeight =

      image.naturalHeight || image.height;

    const width = W * p.width;

    const height = width *

      sourceHeight / sourceWidth;

    const alpha = clamp(

      (now - item.createdAt) / 1200,

      0,

      1

    );

    const x = W * p.x;

    const y = H * p.y;

    ctx.save();

    try {

      ctx.globalCompositeOperation = "source-over";

      // 柔和接地陰影。

      if (p.shadow > 0) {

        ctx.save();

        ctx.globalAlpha = alpha * p.shadow;

        ctx.translate(

          x + W * p.shadowOffsetX,

          y + H * p.shadowOffsetY

        );

        ctx.scale(

          Math.max(1, width * 0.45),

          Math.max(1, height * 0.08)

        );

        const gradient = ctx.createRadialGradient(

          0, 0, 0,

          0, 0, 1

        );

        gradient.addColorStop(

          0,

          "rgba(0,0,0,0.8)"

        );

        gradient.addColorStop(

          1,

          "rgba(0,0,0,0)"

        );

        ctx.fillStyle = gradient;

        ctx.beginPath();

        ctx.arc(0, 0, 1, 0, Math.PI * 2);

        ctx.fill();

        ctx.restore();

      }

      // AI 決定位置、比例及角度。

      ctx.globalAlpha = alpha;

      ctx.translate(x, y);

      ctx.rotate(p.rotation);

      // AI 決定色彩與亮度。

      ctx.filter =

        "brightness(" + p.brightness + ")" +

        " saturate(" + p.saturation + ")";

      ctx.imageSmoothingEnabled = true;

      ctx.drawImage(

        image,

        -width / 2,

        -height,

        width,

        height

      );

    } finally {

      ctx.restore();

    }

  }

  /***********************************************
   * 07｜診斷
   ***********************************************/

  function getStatus() {

    return {

      version: CONFIG.VERSION,

      running,

      completedCount,

      failedCount,

      lastError,

      lastPlan

    };

  }

  window.MindspaceSpatialEnvironmentLayout = {

    version: CONFIG.VERSION,

    analyze,

    captureWorld,

    cropTransparentImage,

    drawLayer,

    getStatus

  };

  console.info(

    "[Mindspace Layout] V" +

    CONFIG.VERSION +

    " 已載入"

  );

})();
