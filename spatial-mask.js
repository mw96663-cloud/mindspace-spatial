/*************************************************
 * Mindspace Spatial Mask V1.1.0
 *
 * 即時實體積木輪廓遮罩
 *
 * 01 使用既有攝影機串流
 * 02 使用 Roboflow 追蹤範圍
 * 03 局部背景顏色分析
 * 04 即時透明 Alpha Mask
 * 05 保留原始積木顏色
 * 06 支援多物件
 * 07 不修改攝影機設定
 * 08 不增加 AI API 呼叫
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialMask) return;

  /***********************************************
   * 01｜設定
   ***********************************************/

  const CONFIG = {

    VERSION: "1.1.0",

    UPDATE_INTERVAL: 66,

    ANALYSIS_WIDTH: 640,

    MAX_TRACKS: 16,

    MIN_CONFIDENCE: 0.40,

    MIN_ALPHA: 0.65,

    PADDING: 0.10,

    COLOR_DISTANCE: 28,

    SOFT_EDGE: 16,

    MIN_FOREGROUND_RATIO: 0.015,

    MAX_FOREGROUND_RATIO: 0.95,

    MAX_MASK_AGE: 220,

    MIN_COMPONENT_SIZE: 5

  };


  /***********************************************
   * 02｜獨立影像空間
   ***********************************************/

  const analysisCanvas =
    document.createElement("canvas");

  const analysisCtx =
    analysisCanvas.getContext("2d", {

      willReadFrequently: true

    });

  const maskCanvas =
    document.createElement("canvas");

  const maskCtx =
    maskCanvas.getContext("2d");

  const foregroundCanvas =
    document.createElement("canvas");

  const foregroundCtx =
    foregroundCanvas.getContext("2d");


  /***********************************************
   * 03｜狀態
   ***********************************************/

  let enabled = true;

  let lastUpdate = -Infinity;

  let lastVideoTime = -1;

  let currentStream = null;

  let currentVideoWidth = 0;

  let currentVideoHeight = 0;

  let lastSignature = "";

  let maskReady = false;

  let maskCreatedAt = 0;

  let threshold = CONFIG.COLOR_DISTANCE;

  const state = {

    frames: 0,

    renderedFrames: 0,

    activeTracks: 0,

    maskedTracks: 0,

    rejectedTracks: 0,

    foregroundPixels: 0,

    analysisWidth: 0,

    analysisHeight: 0,

    processingMs: 0,

    lastError: "",

    backgroundColors: []

  };


  /***********************************************
   * 04｜基本工具
   ***********************************************/

  function clamp(value, min, max) {

    return Math.max(

      min,

      Math.min(max, value)

    );

  }


  function median(values) {

    if (!values.length) return 0;

    values.sort((a, b) => a - b);

    return values[

      Math.floor(values.length / 2)

    ];

  }


  function smoothstep(min, max, value) {

    const t = clamp(

      (value - min) / (max - min),

      0,

      1

    );

    return t * t * (3 - 2 * t);

  }


  /***********************************************
   * 05｜清除暫時遮罩
   ***********************************************/

  function reset() {

    maskReady = false;

    maskCreatedAt = 0;

    lastUpdate = -Infinity;

    lastVideoTime = -1;

    lastSignature = "";

    state.activeTracks = 0;

    state.maskedTracks = 0;

    state.rejectedTracks = 0;

    state.foregroundPixels = 0;

    state.backgroundColors = [];

    maskCtx.clearRect(

      0,

      0,

      maskCanvas.width,

      maskCanvas.height

    );

    foregroundCtx.clearRect(

      0,

      0,

      foregroundCanvas.width,

      foregroundCanvas.height

    );

  }


  /***********************************************
   * 06｜確認攝影機狀態
   ***********************************************/

  function validVideo(video) {

    if (

      !video ||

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

      .some(track =>

        track.readyState === "live" &&

        track.enabled &&

        !track.muted

      );

  }


  /***********************************************
   * 07｜確認追蹤物件
   ***********************************************/

  function validTrack(track) {

    return Boolean(

      track &&

      track.visible === true &&

      track.state === "detected" &&

      track.confidence >=

        CONFIG.MIN_CONFIDENCE &&

      track.alpha >=

        CONFIG.MIN_ALPHA &&

      track.rect &&

      Number.isFinite(track.rect.x) &&

      Number.isFinite(track.rect.y) &&

      Number.isFinite(track.rect.width) &&

      Number.isFinite(track.rect.height) &&

      track.rect.width > 0 &&

      track.rect.height > 0

    );

  }


  /***********************************************
   * 08｜準備分析畫布
   *
   * 不改變原本攝影機解析度
   ***********************************************/

  function prepareCanvas(video) {

    const width = Math.min(

      CONFIG.ANALYSIS_WIDTH,

      video.videoWidth

    );

    const height = Math.max(

      1,

      Math.round(

        width *

        video.videoHeight /

        video.videoWidth

      )

    );

    if (

      analysisCanvas.width !== width ||

      analysisCanvas.height !== height

    ) {

      analysisCanvas.width = width;

      analysisCanvas.height = height;

      maskCanvas.width = width;

      maskCanvas.height = height;

      reset();

    }

    state.analysisWidth = width;

    state.analysisHeight = height;

  }


  /***********************************************
   * 09｜取得局部分析範圍
   ***********************************************/

  function getRegion(track, W, H) {

    const aw = analysisCanvas.width;

    const ah = analysisCanvas.height;

    const sx = aw / W;

    const sy = ah / H;

    const rect = track.rect;

    const paddingX = Math.max(

      4,

      rect.width * sx * CONFIG.PADDING

    );

    const paddingY = Math.max(

      4,

      rect.height * sy * CONFIG.PADDING

    );

    const x0 = clamp(

      Math.floor(rect.x * sx - paddingX),

      0,

      aw

    );

    const y0 = clamp(

      Math.floor(rect.y * sy - paddingY),

      0,

      ah

    );

    const x1 = clamp(

      Math.ceil(

        (rect.x + rect.width) * sx +

        paddingX

      ),

      0,

      aw

    );

    const y1 = clamp(

      Math.ceil(

        (rect.y + rect.height) * sy +

        paddingY

      ),

      0,

      ah

    );

    return {

      x: x0,

      y: y0,

      width: x1 - x0,

      height: y1 - y0

    };

  }


  /***********************************************
   * 10｜分析追蹤框周圍背景顏色
   ***********************************************/

  function estimateBackground(

    pixels,

    region,

    imageWidth

  ) {

    const red = [];

    const green = [];

    const blue = [];

    const band = Math.max(

      1,

      Math.min(

        4,

        Math.floor(

          Math.min(

            region.width,

            region.height

          ) * 0.08

        )

      )

    );

    for (

      let y = 0;

      y < region.height;

      y += 2

    ) {

      for (

        let x = 0;

        x < region.width;

        x += 2

      ) {

        const border =

          x < band ||

          y < band ||

          x >= region.width - band ||

          y >= region.height - band;

        if (!border) continue;

        const index = (

          (region.y + y) * imageWidth +

          region.x + x

        ) * 4;

        red.push(pixels[index]);

        green.push(pixels[index + 1]);

        blue.push(pixels[index + 2]);

      }

    }

    return [

      median(red),

      median(green),

      median(blue)

    ];

  }


  /***********************************************
   * 11｜計算背景色差
   ***********************************************/

  function colorDistance(r, g, b, bg) {

    const dr = r - bg[0];

    const dg = g - bg[1];

    const db = b - bg[2];

    const brightness =

      (dr + dg + db) / 3;

    const chroma = Math.sqrt(

      Math.pow(dr - brightness, 2) +

      Math.pow(dg - brightness, 2) +

      Math.pow(db - brightness, 2)

    );

    // 降低單純光影變化造成的誤判。

    return Math.sqrt(

      chroma * chroma +

      brightness * brightness * 0.65

    );

  }


  /***********************************************
   * 12｜移除細小雜訊
   ***********************************************/

  function removeSmallComponents(

    alpha,

    width,

    height

  ) {

    const size = width * height;

    const visited = new Uint8Array(size);

    const queue = new Int32Array(size);

    for (let i = 0; i < size; i++) {

      if (visited[i] || alpha[i] < 100) {

        continue;

      }

      let head = 0;

      let tail = 0;

      visited[i] = 1;

      queue[tail++] = i;

      while (head < tail) {

        const index = queue[head++];

        const x = index % width;

        const y = Math.floor(index / width);

        for (let dy = -1; dy <= 1; dy++) {

          for (let dx = -1; dx <= 1; dx++) {

            if (dx === 0 && dy === 0) {

              continue;

            }

            const nx = x + dx;

            const ny = y + dy;

            if (

              nx < 0 ||

              ny < 0 ||

              nx >= width ||

              ny >= height

            ) {

              continue;

            }

            const next = ny * width + nx;

            if (

              visited[next] ||

              alpha[next] < 100

            ) {

              continue;

            }

            visited[next] = 1;

            queue[tail++] = next;

          }

        }

      }

      if (tail < CONFIG.MIN_COMPONENT_SIZE) {

        for (let j = 0; j < tail; j++) {

          alpha[queue[j]] = 0;

        }

      }

    }

  }


  /***********************************************
   * 13｜柔化輪廓邊緣
   ***********************************************/

  function refineEdges(alpha, width, height) {

    const output = new Uint8ClampedArray(

      alpha.length

    );

    for (let y = 0; y < height; y++) {

      for (let x = 0; x < width; x++) {

        const index = y * width + x;

        const center = alpha[index];

        if (center === 0) continue;

        let sum = center * 4;

        let count = 4;

        if (x > 0) {

          sum += alpha[index - 1];

          count++;

        }

        if (x < width - 1) {

          sum += alpha[index + 1];

          count++;

        }

        if (y > 0) {

          sum += alpha[index - width];

          count++;

        }

        if (y < height - 1) {

          sum += alpha[index + width];

          count++;

        }

        output[index] = Math.round(

          center * 0.75 +

          (sum / count) * 0.25

        );

      }

    }

    return output;

  }


  /***********************************************
   * 14｜建立單一作品遮罩
   ***********************************************/

  function segmentTrack(

    pixels,

    output,

    track,

    W,

    H

  ) {

    const region = getRegion(track, W, H);

    if (

      region.width < 5 ||

      region.height < 5

    ) {

      return false;

    }

    const aw = analysisCanvas.width;

    const bg = estimateBackground(

      pixels,

      region,

      aw

    );

    const size = region.width * region.height;

    const alpha = new Uint8ClampedArray(size);

    let foregroundCount = 0;

    for (let y = 0; y < region.height; y++) {

      for (let x = 0; x < region.width; x++) {

        const sourceIndex = (

          (region.y + y) * aw +

          region.x + x

        ) * 4;

        const localIndex =

          y * region.width + x;

        const r = pixels[sourceIndex];

        const g = pixels[sourceIndex + 1];

        const b = pixels[sourceIndex + 2];

        const distance = colorDistance(

          r,

          g,

          b,

          bg

        );

        alpha[localIndex] = Math.round(

          smoothstep(

            threshold,

            threshold + CONFIG.SOFT_EDGE,

            distance

          ) * 255

        );

      }

    }

    removeSmallComponents(

      alpha,

      region.width,

      region.height

    );

    const refined = refineEdges(

      alpha,

      region.width,

      region.height

    );

    for (let i = 0; i < refined.length; i++) {

      if (refined[i] > 100) {

        foregroundCount++;

      }

    }

    const ratio = foregroundCount / size;

    if (

      ratio < CONFIG.MIN_FOREGROUND_RATIO ||

      ratio > CONFIG.MAX_FOREGROUND_RATIO

    ) {

      return false;

    }

    for (let y = 0; y < region.height; y++) {

      for (let x = 0; x < region.width; x++) {

        const localIndex =

          y * region.width + x;

        const outputIndex = (

          (region.y + y) * aw +

          region.x + x

        ) * 4;

        const value = refined[localIndex];

        output[outputIndex + 3] = Math.max(

          output[outputIndex + 3],

          value

        );

      }

    }

    state.foregroundPixels += foregroundCount;

    state.backgroundColors.push({

      id: track.id,

      rgb: bg,

      foregroundRatio: Number(

        ratio.toFixed(3)

      )

    });

    return true;

  }


  /***********************************************
   * 15｜更新多物件透明遮罩
   ***********************************************/

  function update(video, tracks, W, H, now) {

    if (!enabled || !validVideo(video)) {

      reset();

      return false;

    }

    if (

      currentStream !== video.srcObject ||

      currentVideoWidth !== video.videoWidth ||

      currentVideoHeight !== video.videoHeight

    ) {

      reset();

      currentStream = video.srcObject;

      currentVideoWidth = video.videoWidth;

      currentVideoHeight = video.videoHeight;

    }

    prepareCanvas(video);

    const validTracks = tracks

      .filter(validTrack)

      .slice(0, CONFIG.MAX_TRACKS);

    state.activeTracks = validTracks.length;

    if (!validTracks.length) {

      reset();

      return false;

    }

    const signature = validTracks

      .map(track =>

        String(track.id) + ":" +

        String(track.bornAt)

      )

      .sort()

      .join("|");

    const identitiesChanged =

      signature !== lastSignature;

    if (

      !identitiesChanged &&

      maskReady &&

      now - lastUpdate < CONFIG.UPDATE_INTERVAL

    ) {

      return true;

    }

    if (

      !identitiesChanged &&

      video.currentTime === lastVideoTime

    ) {

      return maskReady &&

        now - maskCreatedAt < CONFIG.MAX_MASK_AGE;

    }

    const startedAt = performance.now();

    lastUpdate = now;

    lastVideoTime = video.currentTime;

    lastSignature = signature;

    maskReady = false;

    state.maskedTracks = 0;

    state.rejectedTracks = 0;

    state.foregroundPixels = 0;

    state.backgroundColors = [];

    const aw = analysisCanvas.width;

    const ah = analysisCanvas.height;

    analysisCtx.drawImage(

      video,

      0,

      0,

      aw,

      ah

    );

    const frame = analysisCtx.getImageData(

      0,

      0,

      aw,

      ah

    );

    const maskImage = maskCtx.createImageData(

      aw,

      ah

    );

    for (const track of validTracks) {

      const success = segmentTrack(

        frame.data,

        maskImage.data,

        track,

        W,

        H

      );

      if (success) {

        state.maskedTracks++;

      } else {

        state.rejectedTracks++;

      }

    }

    maskCtx.putImageData(maskImage, 0, 0);

    state.frames++;

    state.processingMs = Math.round(

      performance.now() - startedAt

    );

    maskReady = state.maskedTracks > 0;

    maskCreatedAt = now;

    state.lastError = "";

    return maskReady;

  }


  /***********************************************
   * 16｜原始積木影像與透明遮罩融合
   ***********************************************/

  function draw(ctx, video, tracks, W, H, now) {

    if (!enabled) return false;

    try {

      if (

        !update(

          video,

          tracks,

          W,

          H,

          now

        )

      ) {

        return false;

      }

      if (

        now - maskCreatedAt >

        CONFIG.MAX_MASK_AGE

      ) {

        return false;

      }

      if (

        foregroundCanvas.width !== W ||

        foregroundCanvas.height !== H

      ) {

        foregroundCanvas.width = W;

        foregroundCanvas.height = H;

      }

      foregroundCtx.save();

      try {

        foregroundCtx.globalAlpha = 1;

        foregroundCtx.globalCompositeOperation =

          "source-over";

        foregroundCtx.clearRect(

          0,

          0,

          W,

          H

        );

        // 原始攝影機畫面，不使用縮小後的辨識圖片。

        foregroundCtx.drawImage(

          video,

          0,

          0,

          W,

          H

        );

        // 只保留遮罩內的原始實體積木。

        foregroundCtx.globalCompositeOperation =

          "destination-in";

        foregroundCtx.imageSmoothingEnabled = true;

        foregroundCtx.drawImage(

          maskCanvas,

          0,

          0,

          W,

          H

        );

      } finally {

        foregroundCtx.restore();

      }

      ctx.save();

      try {

        ctx.globalAlpha = 1;

        ctx.globalCompositeOperation =

          "source-over";

        ctx.drawImage(

          foregroundCanvas,

          0,

          0,

          W,

          H

        );

      } finally {

        ctx.restore();

      }

      state.renderedFrames++;

      return true;

    } catch (error) {

      state.lastError = error.message;

      reset();

      // 遮罩異常不停止攝影機及原本追蹤系統。

      return false;

    }

  }


  /***********************************************
   * 17｜遮罩靈敏度
   ***********************************************/

  function setThreshold(value) {

    const number = Number(value);

    if (!Number.isFinite(number)) {

      return threshold;

    }

    threshold = clamp(number, 5, 120);

    reset();

    return threshold;

  }


  /***********************************************
   * 18｜啟用與停止
   ***********************************************/

  function start() {

    enabled = true;

    reset();

  }


  function stop() {

    enabled = false;

    reset();

  }


  /***********************************************
   * 19｜診斷資訊
   ***********************************************/

  function getStatus() {

    return {

      version: CONFIG.VERSION,

      enabled,

      maskReady,

      threshold,

      frames: state.frames,

      renderedFrames: state.renderedFrames,

      activeTracks: state.activeTracks,

      maskedTracks: state.maskedTracks,

      rejectedTracks: state.rejectedTracks,

      foregroundPixels: state.foregroundPixels,

      analysisWidth: state.analysisWidth,

      analysisHeight: state.analysisHeight,

      processingMs: state.processingMs,

      backgroundColors:

        state.backgroundColors.map(item => ({

          ...item,

          rgb: [...item.rgb]

        })),

      lastError: state.lastError

    };

  }


  /***********************************************
   * 20｜頁面生命週期
   ***********************************************/

  window.addEventListener(

    "pagehide",

    reset

  );

  document.addEventListener(

    "visibilitychange",

    function () {

      if (document.hidden) {

        reset();

      }

    }

  );

/***********************************************
 * STEP 3.1｜單一作品掃描影像輸出
 ***********************************************/

function captureCreation(video, track, W, H) {

  if (!enabled || !validVideo(video)) {

    throw new Error("攝影機尚未準備完成");

  }

  if (!validTrack(track)) {

    throw new Error("作品追蹤尚未穩定");

  }

  prepareCanvas(video);

  // 固定同一張原始攝影機影格。

  const source = document.createElement("canvas");

  source.width = video.videoWidth;

  source.height = video.videoHeight;

  const sourceCtx = source.getContext("2d");

  sourceCtx.drawImage(video, 0, 0);

  const aw = analysisCanvas.width;

  const ah = analysisCanvas.height;

  analysisCtx.drawImage(source, 0, 0, aw, ah);

  const frame = analysisCtx.getImageData(

    0, 0, aw, ah

  );

  const region = getRegion(track, W, H);

  const maskImage = maskCtx.createImageData(aw, ah);

  const previousPixels = state.foregroundPixels;

  const previousColors = state.backgroundColors;

  let success = false;

  try {

    state.foregroundPixels = 0;

    state.backgroundColors = [];

    success = segmentTrack(

      frame.data,

      maskImage.data,

      track,

      W,

      H

    );

  } finally {

    state.foregroundPixels = previousPixels;

    state.backgroundColors = previousColors;

  }

  // 轉換回原始攝影機解析度。

  const sx = source.width / aw;

  const sy = source.height / ah;

  const left = Math.floor(region.x * sx);

  const top = Math.floor(region.y * sy);

  const right = Math.min(

    source.width,

    Math.ceil((region.x + region.width) * sx)

  );

  const bottom = Math.min(

    source.height,

    Math.ceil((region.y + region.height) * sy)

  );

  const width = right - left;

  const height = bottom - top;

  if (width < 5 || height < 5) {

    throw new Error("作品掃描範圍過小");

  }

  const raw = document.createElement("canvas");

  raw.width = width;

  raw.height = height;

  const rawCtx = raw.getContext("2d");

  rawCtx.drawImage(

    source,

    left, top, width, height,

    0, 0, width, height

  );

  let maskedImage = null;

  if (success) {

    const localMask = document.createElement("canvas");

    localMask.width = aw;

    localMask.height = ah;

    localMask.getContext("2d").putImageData(

      maskImage, 0, 0

    );

    const masked = document.createElement("canvas");

    masked.width = width;

    masked.height = height;

    const maskedCtx = masked.getContext("2d");

    maskedCtx.drawImage(raw, 0, 0);

    maskedCtx.globalCompositeOperation =

      "destination-in";

    maskedCtx.drawImage(

      localMask,

      left / sx,

      top / sy,

      width / sx,

      height / sy,

      0, 0, width, height

    );

    maskedCtx.globalCompositeOperation =

      "source-over";

    maskedImage = masked.toDataURL("image/png");

  }

  return {

    trackId: track.id,

    trackBornAt: track.bornAt,

    capturedAt: Date.now(),

    rawImage: raw.toDataURL("image/png"),

    maskedImage: maskedImage,

    maskSuccess: success,

    imageWidth: width,

    imageHeight: height,

    position: {

      x: track.x / W,

      y: track.y / H,

      width: track.rect.width / W,

      height: track.rect.height / H

    },

    crop: {

      x: left / source.width,

      y: top / source.height,

      width: width / source.width,

      height: height / source.height

    }

  };

}
  /***********************************************
 * 21｜公開模組
 ***********************************************/

window.MindspaceSpatialMask = {

  version: CONFIG.VERSION,

  start,

  stop,

  reset,

  draw,

  setThreshold,

  captureCreation,

  getStatus

};


console.log(

  "[Mindspace Mask] V" +

  CONFIG.VERSION +

  " Ready"

);

})();
