/*************************************************
 * Mindspace Spatial Birth V1.0.0
 *
 * STEP 02-C｜想像生命誕生
 *
 * 01 真實 AI 生成事件
 * 02 獨立作品等待特效
 * 03 光球跟隨實體作品
 * 04 角色載入成功後才結束等待
 * 05 生成失敗清除特效
 * 06 保留既有數位角色
 * 07 不額外呼叫 OpenAI
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialBirth) return;

  const CONFIG = {

    VERSION: "1.0.0",

    MAX_JOBS: 32,

    MAX_WAIT: 900000,

    BIRTH_DURATION: 1400,

    PARTICLE_COUNT: 28,

    COLORS: [

      "#f5d99d",

      "#d9c2ff",

      "#a9e9df",

      "#f4bedb",

      "#badcff"

    ]

  };

  const jobs = new Map();

  let completedCount = 0;

  let failedCount = 0;

  let lastError = "";


  /***********************************************
   * 01｜基本工具
   ***********************************************/

  function clamp(value, min, max) {

    return Math.max(

      min,

      Math.min(max, value)

    );

  }


  function getRenderer() {

    return window.MindspaceSpatialCharacter;

  }


  function validPosition(position) {

    return Boolean(

      position &&

      Number.isFinite(position.x) &&

      Number.isFinite(position.y) &&

      Number.isFinite(position.width) &&

      Number.isFinite(position.height)

    );

  }


  function copyPosition(position) {

    return {

      x: clamp(position.x, 0, 1),

      y: clamp(position.y, 0, 1),

      width: clamp(position.width, 0.01, 1),

      height: clamp(position.height, 0.01, 1)

    };

  }


  /***********************************************
   * 02｜建立獨立生成工作
   ***********************************************/

  function createJob(detail) {

    if (

      !detail.jobId ||

      !validPosition(detail.position)

    ) {

      return;

    }

    const id = String(detail.jobId);

    if (jobs.has(id)) return;

    if (jobs.size >= CONFIG.MAX_JOBS) {

      return;

    }

    jobs.set(id, {

      id: id,

      scanId: detail.scanId,

      roleId: detail.roleId,

      identity: detail.identity,

      trackId: detail.trackId,

      trackBornAt: detail.trackBornAt,

      cameraSession: detail.cameraSession,

      characterId: detail.characterId || null,

      revision: null,

      isRevision: Boolean(detail.isRevision),

      position: copyPosition(detail.position),

      stage: "QUEUED",

      createdAt: performance.now(),

      birthAt: null,

      phase: Math.random() * Math.PI * 2

    });

  }


  /***********************************************
   * 03｜移除失敗工作
   ***********************************************/

  function failJob(id, message) {

    if (!id || !jobs.has(String(id))) {

      return;

    }

    jobs.delete(String(id));

    failedCount++;

    lastError = String(

      message || "角色生成未完成"

    );

  }


  /***********************************************
   * 04｜接收真實 AI 生成狀態
   ***********************************************/

  function handleAIStage(event) {

    const detail = event.detail || {};

    const stage = detail.stage;

    if (stage === "QUEUED") {

      createJob(detail);

      return;

    }

    if (stage === "CANCELLED") {

      for (const job of jobs.values()) {

        if (job.stage !== "BORN") {

          jobs.delete(job.id);

        }

      }

      return;

    }

    const job = jobs.get(

      String(detail.jobId)

    );

    if (!job) return;

    switch (stage) {

      case "WAITING_IMAGE_CHANNEL":

        job.stage = "WAITING";

        break;

      case "GENERATING_CHARACTER":

        job.stage = "GENERATING";

        break;

      case "COMPLETED":

        job.stage = "LOADING";

        job.characterId = detail.characterId;

        job.revision = detail.revision;

        break;

      case "FAILED":

        failJob(job.id, detail.message);

        break;

    }

  }


  /***********************************************
   * 05｜角色真正載入成功
   ***********************************************/

  function handleRenderReady(event) {

    const detail = event.detail || {};

    if (!detail.id) return;

    for (const job of jobs.values()) {

      if (

        job.stage !== "LOADING" ||

        String(job.characterId) !==

          String(detail.id) ||

        job.revision !== detail.revision

      ) {

        continue;

      }

      if (validPosition(detail.position)) {

        job.position = copyPosition(

          detail.position

        );

      }

      job.stage = "BORN";

      job.birthAt = performance.now();

      completedCount++;

    }

  }


  /***********************************************
   * 06｜角色圖片載入失敗
   ***********************************************/

  function handleRenderStage(event) {

    const detail = event.detail || {};

    if (

      detail.stage !== "FAILED" ||

      !detail.characterId

    ) {

      return;

    }

    for (const job of jobs.values()) {

      if (

        job.stage === "LOADING" &&

        String(job.characterId) ===

          String(detail.characterId) &&

        job.revision === detail.revision

      ) {

        failJob(

          job.id,

          detail.message

        );

      }

    }

  }


  /***********************************************
   * 07｜同步實體與數位位置
   ***********************************************/

  function updatePosition(job, tracks, W, H) {

    const renderer = getRenderer();

    // 修改既有角色或角色已誕生時，
    // 優先使用數位角色的真實位置。

    if (

      job.characterId &&

      renderer &&

      typeof renderer.getCharacter === "function"

    ) {

      const character = renderer.getCharacter(

        job.characterId

      );

      if (

        character &&

        validPosition(character.position)

      ) {

        job.position = copyPosition(

          character.position

        );

        return;

      }

    }

    const scan = window.MindspaceSpatialScan;

    if (

      !scan ||

      typeof scan.getStatus !== "function" ||

      scan.getStatus().cameraSession !==

        job.cameraSession

    ) {

      return;

    }

    const track = tracks.find(function(item) {

      return Boolean(

        item.visible &&

        item.state === "detected" &&

        item.alpha > 0.3 &&

        String(item.id) ===

          String(job.trackId) &&

        item.bornAt === job.trackBornAt

      );

    });

    // 暫時辨識不到時保留最後位置，
    // 不將特效轉移給其他作品。

    if (!track) return;

    const next = {

      x: track.x / W,

      y: track.y / H,

      width: track.width / W,

      height: track.height / H

    };

    if (!validPosition(next)) return;

    job.position.x +=

      (clamp(next.x, 0, 1) -

        job.position.x) * 0.22;

    job.position.y +=

      (clamp(next.y, 0, 1) -

        job.position.y) * 0.22;

    job.position.width +=

      (clamp(next.width, 0.01, 1) -

        job.position.width) * 0.15;

    job.position.height +=

      (clamp(next.height, 0.01, 1) -

        job.position.height) * 0.15;

  }


  /***********************************************
   * 08｜柔和等待光球
   ***********************************************/

  function drawWaiting(ctx, job, W, H, now) {

    const x = job.position.x * W;

    const y = job.position.y * H;

    const time = now / 1000;

    const generating =

      job.stage === "GENERATING" ||

      job.stage === "LOADING";

    const baseRadius = clamp(

      Math.max(

        job.position.width * W,

        job.position.height * H

      ) * 0.55,

      22,

      Math.min(W, H) * 0.18

    );

    const radius = baseRadius *

      (1 + Math.sin(time * 2.2 + job.phase) * 0.07);

    ctx.save();

    try {

      ctx.globalCompositeOperation = "screen";

      const glow = ctx.createRadialGradient(

        x, y, 0,

        x, y, radius * 2.2

      );

      glow.addColorStop(

        0,

        job.isRevision

          ? "rgba(255,244,215,0.08)"

          : "rgba(255,244,215,0.85)"

      );

      glow.addColorStop(

        0.25,

        "rgba(218,190,255,0.45)"

      );

      glow.addColorStop(

        0.6,

        "rgba(169,185,255,0.15)"

      );

      glow.addColorStop(

        1,

        "rgba(169,185,255,0)"

      );

      ctx.fillStyle = glow;

      ctx.fillRect(

        x - radius * 2.2,

        y - radius * 2.2,

        radius * 4.4,

        radius * 4.4

      );

      ctx.strokeStyle =

        "rgba(245,228,255,0.65)";

      ctx.lineWidth = 1.4;

      ctx.beginPath();

      ctx.arc(

        x,

        y,

        radius * 0.78,

        0,

        Math.PI * 2

      );

      ctx.stroke();

      const count = generating

        ? CONFIG.PARTICLE_COUNT

        : 10;

      for (let i = 0; i < count; i++) {

        const angle =

          i * 2.399 +

          time * (0.4 + i % 4 * 0.13) +

          job.phase;

        const distance = radius *

          (

            0.75 +

            (i % 7) * 0.12 +

            Math.sin(time * 1.7 + i) * 0.12

          );

        const px = x +

          Math.cos(angle) * distance;

        const py = y +

          Math.sin(angle) * distance;

        ctx.globalAlpha =

          0.45 +

          Math.sin(time * 2 + i) * 0.25;

        ctx.fillStyle = CONFIG.COLORS[

          i % CONFIG.COLORS.length

        ];

        ctx.beginPath();

        ctx.arc(

          px,

          py,

          1.3 + i % 3 * 0.65,

          0,

          Math.PI * 2

        );

        ctx.fill();

      }

    } finally {

      ctx.restore();

    }

  }


  /***********************************************
   * 09｜真正誕生後的星光散開
   ***********************************************/

  function drawBirth(ctx, job, W, H, now) {

    const progress = clamp(

      (now - job.birthAt) /

        CONFIG.BIRTH_DURATION,

      0,

      1

    );

    const x = job.position.x * W;

    const y = job.position.y * H;

    const radius = clamp(

      Math.max(

        job.position.width * W,

        job.position.height * H

      ) * 0.7,

      25,

      Math.min(W, H) * 0.2

    );

    ctx.save();

    try {

      ctx.globalCompositeOperation = "screen";

      ctx.globalAlpha =

        Math.pow(1 - progress, 1.5);

      ctx.strokeStyle = "#fff0c8";

      ctx.lineWidth = 2;

      ctx.beginPath();

      ctx.arc(

        x,

        y,

        radius * (0.4 + progress * 1.8),

        0,

        Math.PI * 2

      );

      ctx.stroke();

      for (

        let i = 0;

        i < CONFIG.PARTICLE_COUNT;

        i++

      ) {

        const angle =

          i * 2.399 + job.phase;

        const distance =

          radius *

          (0.35 + progress * (1.4 + i % 5 * 0.15));

        const px = x +

          Math.cos(angle) * distance;

        const py = y +

          Math.sin(angle) * distance;

        const size =

          (2 + i % 3) * (1 - progress * 0.6);

        ctx.fillStyle = CONFIG.COLORS[

          i % CONFIG.COLORS.length

        ];

        ctx.beginPath();

        ctx.moveTo(px, py - size);

        ctx.lineTo(px + size * 0.4, py);

        ctx.lineTo(px, py + size);

        ctx.lineTo(px - size * 0.4, py);

        ctx.closePath();

        ctx.fill();

      }

    } finally {

      ctx.restore();

    }

  }


  /***********************************************
   * 10｜世界特效更新
   ***********************************************/

  function draw(

    ctx,

    W,

    H,

    now = performance.now(),

    tracks = []

  ) {

    if (!ctx || W <= 0 || H <= 0) {

      return;

    }

    if (!Array.isArray(tracks)) {

      tracks = [];

    }

    for (const job of jobs.values()) {

      if (

        job.stage !== "BORN" &&

        now - job.createdAt > CONFIG.MAX_WAIT

      ) {

        failJob(

          job.id,

          "等待特效已逾時"

        );

        continue;

      }

      if (

        job.stage === "BORN" &&

        now - job.birthAt >

          CONFIG.BIRTH_DURATION

      ) {

        jobs.delete(job.id);

        continue;

      }

      updatePosition(job, tracks, W, H);

      if (job.stage === "BORN") {

        drawBirth(ctx, job, W, H, now);

      } else {

        drawWaiting(ctx, job, W, H, now);

      }

    }

  }


  /***********************************************
   * 11｜診斷資訊
   ***********************************************/

  function getStatus() {

    return {

      version: CONFIG.VERSION,

      activeCount: jobs.size,

      completedCount: completedCount,

      failedCount: failedCount,

      lastError: lastError,

      jobs: Array.from(

        jobs.values()

      ).map(function(job) {

        return {

          id: job.id,

          roleId: job.roleId,

          characterId: job.characterId,

          stage: job.stage,

          isRevision: job.isRevision,

          position: {

            ...job.position

          }

        };

      })

    };

  }


  /***********************************************
   * 12｜清除暫時特效
   ***********************************************/

  function clear() {

    jobs.clear();

  }


  /***********************************************
   * 13｜接收真實系統事件
   ***********************************************/

  window.addEventListener(

    "mindspace:character-ai-stage",

    handleAIStage

  );

  window.addEventListener(

    "mindspace:character-render-ready",

    handleRenderReady

  );

  window.addEventListener(

    "mindspace:character-render-stage",

    handleRenderStage

  );

  window.addEventListener(

    "pagehide",

    clear

  );


  /***********************************************
   * 14｜公開模組
   ***********************************************/

  window.MindspaceSpatialBirth = {

    version: CONFIG.VERSION,

    draw,

    clear,

    getStatus

  };

  console.log(

    "[Mindspace Spatial Birth] V" +

    CONFIG.VERSION +

    " Ready"

  );

})();
