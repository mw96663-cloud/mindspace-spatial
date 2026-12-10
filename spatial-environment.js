/*************************************************
 * Mindspace Spatial Environment V1.2.1
 *
 * 01 真實 OpenAI 世界背景生成
 * 02 透明環境圖層
 * 03 世界內容累積
 * 04 非同步生成佇列
 * 05 世界記憶
 * 06 全畫布背景渲染
 * 07 保留實體積木與原有追蹤
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialEnvironment) return;

  const CONFIG = {

    VERSION: "1.2.7",

    MAX_LAYERS: 30,

    MAX_QUEUE: 15,

    WAIT_TIMEOUT: 300000,

    WAIT_INTERVAL: 250,

    IMAGE_TIMEOUT: 20000,

    FADE_DURATION: 1200

  };

  let background = null;

  let running = false;

  let generation = 0;

  let lastError = "";

  let lastStage = "IDLE";

  let completedCount = 0;

  let failedCount = 0;

  let activeJob = null;

  const layers = [];

  const queue = [];

  const history = [];

  const acceptedRequests = new Set();

  /***********************************************
   * 01｜工具
   ***********************************************/

  function getAI() {

    return window.MindspaceSpatialAI;

  }

  function authorized() {

    const ai = getAI();

    return Boolean(

      ai &&

      ai.isAuthorized()

    );

  }

  function clean(value, limit = 500) {

    return String(value || "")

      .trim()

      .slice(0, limit);

  }

  function clamp(value, min, max) {

    return Math.max(min, Math.min(max, value));

  }

  function delay(ms) {

    return new Promise(resolve =>

      setTimeout(resolve, ms)

    );

  }

  function emit(name, detail) {

    window.dispatchEvent(

      new CustomEvent(name, {

        detail: detail || {}

      })

    );

  }

  function setStage(stage, extra = {}) {

    lastStage = stage;

    const detail = {

      stage,

      queueLength: queue.length,

      ...extra

    };

    console.info(

      "[Mindspace Environment]",

      detail

    );

    emit(

      "mindspace:environment-stage",

      detail

    );

  }

  /***********************************************
   * 02｜世界記憶
   ***********************************************/

  function getMemory() {

    return {

      hasBackground: Boolean(background),

      background: background

        ? background.description

        : "",
elements: layers.map(item => ({

  id: item.id,

  description: item.description,

  x: item.x,

  y: item.y,

  width: item.width,

  depth: item.depth

})),

      recentHistory: history

        .slice(-8)

        .map(item => ({

          description: item.description,

          kind: item.kind

        }))

    };

  }

  function getPromptMemory() {

    const memory = getMemory();

    return JSON.stringify({

      background: memory.background,

      elements: memory.elements

        .map(item => item.description)

        .slice(-15)

    }).slice(0, 1000);

  }

  /***********************************************
   * 03｜圖片載入
   ***********************************************/

  function loadImage(source) {

    return new Promise((resolve, reject) => {

      const image = new Image();

      const timer = setTimeout(() => {

        image.onload = null;

        image.onerror = null;

        reject(new Error("世界圖片載入逾時"));

      }, CONFIG.IMAGE_TIMEOUT);

      image.onload = function () {

        clearTimeout(timer);

        resolve(image);

      };

      image.onerror = function () {

        clearTimeout(timer);

        reject(new Error("世界圖片載入失敗"));

      };

      image.src = source;

    });

  }

  /***********************************************
   * 04｜確認透明環境圖層
   ***********************************************/

  function hasTransparency(image) {

    const canvas = document.createElement("canvas");

    canvas.width = 128;

    canvas.height = 128;

    const ctx = canvas.getContext("2d", {

      willReadFrequently: true

    });

    ctx.drawImage(image, 0, 0, 128, 128);

    const pixels = ctx.getImageData(

      0, 0, 128, 128

    ).data;

    let transparent = 0;

    let visible = 0;

    for (let i = 3; i < pixels.length; i += 4) {

      if (pixels[i] <= 8) transparent++;

      if (pixels[i] >= 64) visible++;

    }

    return (

      transparent > 100 &&

      visible > 100

    );

  }

  /***********************************************
   * 05｜請求有效性
   ***********************************************/

  function assertValid(job) {

    if (

      job.generation !== generation ||

      !authorized()

    ) {

      const error = new Error(

        "世界生成請求已取消"

      );

      error.cancelled = true;

      throw error;

    }

  }

  /***********************************************
   * 06｜等待既有圖片生成通道
   ***********************************************/

  async function waitImageChannel(job) {

    const startedAt = Date.now();

    while (

      Date.now() - startedAt <

      CONFIG.WAIT_TIMEOUT

    ) {

      assertValid(job);

      const ai = getAI();

      const status = ai.getImaginationStatus();

      const attachmentAI =

        window.MindspaceSpatialAttachmentAI;

      const attachmentStatus = attachmentAI

        ? attachmentAI.getStatus()

        : null;

      if (

        !status.imageBusy &&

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

    throw new Error("AI 圖片通道等待逾時");

  }

  /***********************************************
   * 07｜生成完整世界提示詞
   ***********************************************/

function buildBackgroundPrompt(job) {

  const previousBackground = background

    ? background.description

    : "";

  return [

    "Create a complete immersive landscape",

    "for a children's interactive imagination world.",

    "Construct scenery using recognizable",

    "Plus-Plus double-cross interlocking bricks.",

    "Landscape composition, edge to edge.",

    "Design for a 16:9 display crop.",

    "Keep important scenery inside the central",

    "safe area of the landscape.",

    "Use a slightly elevated 2.5D tabletop perspective.",

    "Include foreground, middle ground and distance.",

    "Create soft shadows and dimensional lighting.",

    "Leave open space for existing independent characters and scenery.",

    "Do not recreate existing independent characters.",

    "Do not duplicate existing independent scenery layers.",

    "No words, interface, borders or watermark.",

    previousBackground

      ? "Existing background description: " +

        previousBackground

      : "",

    previousBackground

      ? "Preserve the existing background theme, composition and spatial structure unless the child explicitly requests changes."

      : "",

    "Existing independent scenery context:",

    getPromptMemory(),

    "Child's latest imagination:",

    job.description,

    "AI interpretation:",

    job.imagePrompt

  ].filter(Boolean).join("\n").slice(0, 3000);

}
  /***********************************************
   * 08｜生成透明環境延伸提示詞
   ***********************************************/

  function buildLayerPrompt(job) {

    return [

      "Generate an isolated environmental scenery asset.",

      "This is scenery, not a character or body part.",

      "Construct it from Plus-Plus interlocking bricks.",

      "Use a genuinely transparent background.",

      "Do not generate a rectangular background.",

      "Do not include sky, surrounding scenery",

      "or unrelated objects.",

      "If the child requests a river, road or terrain,",

      "create a continuous isolated terrain element.",

      "Match the perspective, lighting and palette",

      "of the existing world as closely as possible.",

      "Existing world description:",

      getPromptMemory(),

      "New element requested by the child:",

      job.description,

      "AI interpretation:",

      job.imagePrompt

    ].join("\n").slice(0, 3000);

  }

  /***********************************************
   * 09｜真實 OpenAI 生圖
   ***********************************************/

  async function generate(job, prompt, kind) {

    await waitImageChannel(job);

    assertValid(job);

    const result = await getAI().generateImage(

      prompt,

      kind,

      {

        reuse: false

      }

    );

    assertValid(job);

    if (

      !result ||

      result.success !== true ||

      result.provider !== "OpenAI" ||

      result.kind !== kind ||

      !result.responseId ||

      !result.requestId ||

      result.cached !== false ||

      result.newAPIRequest !== true ||

      typeof result.image !== "string" ||

      !result.image.startsWith(

        "data:image/png;base64,"

      )

    ) {

      throw new Error(

        "沒有取得可驗證的 OpenAI 世界圖片"

      );

    }

    const image = await loadImage(result.image);

    assertValid(job);

    return {

      image,

      provenance: {

        provider: "OpenAI",

        verified: true,

        responseId: result.responseId,

        requestId: result.requestId,

        cached: false,

        generatedAt: Date.now()

      }

    };

  }

  /***********************************************
   * 10｜場景圖層配置
   *
   * V1 使用通用配置，不限制場景種類。
   ***********************************************/

  function getPlacement(job) {

    const placement = job.placement || {};

    const index = layers.length;

    const defaultPositions = [

      { x: 0.22, y: 0.76 },

      { x: 0.78, y: 0.72 },

      { x: 0.50, y: 0.48 },

      { x: 0.18, y: 0.43 },

      { x: 0.82, y: 0.40 },

      { x: 0.50, y: 0.84 }

    ];

    const fallback = defaultPositions[

      index % defaultPositions.length

    ];

    const x = Number.isFinite(placement.x)

      ? placement.x

      : fallback.x;

    const y = Number.isFinite(placement.y)

      ? placement.y

      : fallback.y;

    const width = Number.isFinite(placement.width)

      ? placement.width

      : 0.42;

    return {

      x: clamp(x, 0.05, 0.95),

      y: clamp(y, 0.05, 0.95),

      width: clamp(width, 0.10, 1.20)

    };

  }

  /***********************************************
   * 11｜建立第一個世界
   ***********************************************/
/*************************************************
 * FIX 07-B4
 * 取得目前完整環境圖片
 *
 * 01 保留目前背景
 * 02 保留舊版環境圖層內容
 * 03 不包含獨立互動角色
 * 04 不包含攝影機畫面
 * 05 不包含操作介面
 *************************************************/

function captureEnvironmentReference() {

  if (!background || !background.image) {

    throw new Error("目前沒有可編輯的背景");

  }

  const canvas = document.createElement("canvas");

  canvas.width = 1536;

  canvas.height = 1024;

  const ctx = canvas.getContext("2d");

  if (!ctx) {

    throw new Error("無法建立環境圖片");

  }

  ctx.fillStyle = "#FFFFFF";

  ctx.fillRect(

    0,

    0,

    canvas.width,

    canvas.height

  );

  /***********************************************
   * 只繪製環境，不繪製角色
   ***********************************************/

  draw(

    ctx,

    canvas.width,

    canvas.height,

    performance.now()

  );

  const image = canvas.toDataURL("image/png");

  if (

    !image.startsWith("data:image/png;base64,") ||

    image.length > 12000000

  ) {

    throw new Error("完整背景圖片格式錯誤或過大");

  }

  return image;

}


/*************************************************
 * FIX 07-B4
 * 真實 OpenAI 完整背景融合
 *************************************************/

async function editCompleteBackground(job, previous) {

  assertValid(job);

  const ai = getAI();

  if (

    !ai ||

    typeof ai.editEnvironmentImage !== "function"

  ) {

    throw new Error(

      "完整環境圖片編輯模組尚未載入"

    );

  }

  /***********************************************
   * 01｜等待 OpenAI 圖片通道
   ***********************************************/

  await waitImageChannel(job);

  assertValid(job);

  if (background !== previous) {

    throw new Error("目前背景已變更，取消舊請求");

  }

  /***********************************************
   * 02｜取得目前完整環境
   ***********************************************/

  const referenceImage =

    captureEnvironmentReference();

  /***********************************************
   * 03｜建立兒童最新想像指令
   ***********************************************/

  const target = layers.find(function(item) {

    return String(item.id) === String(job.targetId);

  });

  const prompt = [

    "Edit the supplied complete existing environment.",

    "Preserve existing scenery unless explicitly changed.",

    "Integrate new scenery naturally into the landscape.",

    "Respect the child's imaginative instructions.",

    "Do not generate an isolated transparent object.",

    "Return one complete opaque background.",

    "Requested operation: " + job.operation,

    target

      ? "Target scenery: " + target.description

      : "",

    "Child's latest request:",

    job.description,

    "AI interpretation:",

    job.imagePrompt || ""

  ].filter(Boolean).join("\n").slice(0, 3000);

  /***********************************************
   * 04｜通知完整背景融合開始
   ***********************************************/

  setStage("GENERATING_BACKGROUND", {

    description: job.description,

    replacing: true,

    mode: "FULL_BACKGROUND_EDIT",

    environmentId: previous.id,

    revision: previous.revision || 1

  });

  /***********************************************
   * 05｜呼叫真實 OpenAI 圖片編輯
   ***********************************************/

  const result = await ai.editEnvironmentImage({

    environmentId: String(previous.id),

    image: referenceImage,

    prompt: prompt,

    previousDescription:

      String(previous.description || "").slice(0, 2000)

  });

  assertValid(job);

  /***********************************************
   * 06｜驗證真實 OpenAI 回應
   ***********************************************/

  if (

    !result ||

    result.success !== true ||

    result.provider !== "OpenAI" ||

    result.type !== "ENVIRONMENT_EDIT" ||

    result.kind !== "ENVIRONMENT" ||

    result.environmentId !== String(previous.id) ||

    result.referenceImageUsed !== true ||

    result.fullBackground !== true ||

    result.cached !== false ||

    result.newAPIRequest !== true ||

    !result.responseId ||

    !result.requestId ||

    typeof result.image !== "string" ||

    !result.image.startsWith("data:image/png;base64,")

  ) {

    throw new Error(

      "未取得可驗證的完整融合背景"

    );

  }

  /***********************************************
   * 07｜完整載入新背景
   ***********************************************/

  const image = await loadImage(result.image);

  assertValid(job);

  if (

    !image ||

    !image.naturalWidth ||

    !image.naturalHeight

  ) {

    throw new Error("融合背景載入失敗");

  }

  if (background !== previous) {

    throw new Error("目前背景已變更，取消舊結果");

  }

  /***********************************************
   * 08｜回傳完整背景與生成來源
   ***********************************************/

  return {

    image: image,

    provenance: {

      provider: "OpenAI",

      verified: true,

      responseId: result.responseId,

      requestId: result.requestId,

      cached: false,

      newAPIRequest: true,

      referenceImageUsed: true,

      fullBackground: true,

      operation: "ENVIRONMENT_EDIT",

      generatedAt: Date.now()

    }

  };

}
/*************************************************
 * FIX 07-B4
 * 完整環境生成與持續融合 V1.2.6
 *************************************************/

async function createBackground(job) {

  assertValid(job);

  const previous = background;

  let result = null;

  /***********************************************
   * 01｜判斷首次生成或持續融合
   ***********************************************/

  if (!previous) {

    setStage("GENERATING_BACKGROUND", {

      description: job.description,

      replacing: false,

      mode: "FIRST_BACKGROUND"

    });

    /*********************************************
     * 尚未建立背景
     * 使用原本真實 OpenAI 圖片生成
     *********************************************/

    result = await generate(

      job,

      buildBackgroundPrompt(job),

      "ENVIRONMENT"

    );

  } else {

    /*********************************************
     * 已存在完整背景
     * 使用真實 OpenAI 圖片編輯
     *********************************************/

    result = await editCompleteBackground(

      job,

      previous

    );

  }

  assertValid(job);

  /***********************************************
   * 02｜驗證新背景
   ***********************************************/

  if (

    !result ||

    !result.image ||

    !result.image.naturalWidth ||

    !result.image.naturalHeight ||

    !result.provenance ||

    result.provenance.verified !== true ||

    result.provenance.provider !== "OpenAI"

  ) {

    throw new Error(

      "新背景驗證失敗，保留原有世界"

    );

  }

  if (background !== previous) {

    throw new Error(

      "背景已變更，取消舊的生成結果"

    );

  }

  /***********************************************
   * 03｜建立新背景資料
   ***********************************************/

  const nextBackground = {

    id: previous

      ? previous.id

      : job.id,

    image: result.image,

    description: previous

      ? (

          previous.description +

          "\n最新修改：" +

          job.description

        ).slice(-1500)

      : job.description,

    source: "OPENAI",

    parentAssetId: previous

      ? previous.parentAssetId || null

      : null,

    provenance: result.provenance,

    revision: previous

      ? (previous.revision || 1) + 1

      : 1,

    createdAt: previous

      ? previous.createdAt

      : performance.now(),

    updatedAt: Date.now()

  };

  assertValid(job);

  /***********************************************
   * 04｜新背景成功後才替換
   ***********************************************/

  const previousLayerCount = layers.length;

  background = nextBackground;

  /***********************************************
   * 05｜清除已融合的獨立環境圖層
   *
   * 只清除環境圖層陣列。
   * 不清除角色。
   * 不清除技能。
   * 不清除實體積木。
   * 不刪除 Firebase 素材。
   ***********************************************/

  layers.length = 0;

  /***********************************************
   * 06｜記錄世界變化
   ***********************************************/

  history.push({

    id: job.id,

    targetId: background.id,

    kind: previous

      ? "BACKGROUND_MODIFY"

      : "BACKGROUND",

    operation: job.operation,

    description: job.description,

    revision: background.revision,

    parentAssetId: background.parentAssetId,

    provenance: result.provenance

  });

  /***********************************************
   * 07｜診斷完整背景替換
   ***********************************************/

  console.info(

    "[Mindspace Environment] FIX 07-B4",

    {

      action: previous

        ? "FULL_BACKGROUND_REPLACED"

        : "FIRST_BACKGROUND_CREATED",

      environmentId: background.id,

      revision: background.revision,

      provider: "OpenAI",

      responseId: result.provenance.responseId,

      requestId: result.provenance.requestId,

      referenceImageUsed: Boolean(previous),

      mergedLayerCount: previousLayerCount,

      remainingLayerCount: layers.length,

      parentAssetId: background.parentAssetId,

      charactersPreserved: true

    }

  );

}

  /***********************************************
   * 12｜新增環境圖層
   ***********************************************/

 async function createLayer(job) {

  if (layers.length >= CONFIG.MAX_LAYERS) {

    throw new Error(

      "世界圖層已達目前版本上限"

    );

  }

  const layout =

    window.MindspaceSpatialEnvironmentLayout;

  if (!layout) {

    throw new Error("智慧場景配置模組尚未載入");

  }

  /***********************************************
   * 01｜真實分析既有世界
   ***********************************************/

  setStage("ANALYZING_WORLD", {

    description: job.description

  });

  const plan = await layout.analyze(

    job,

    function () {

      assertValid(job);

    }

  );

  assertValid(job);

  if (

    !plan ||

    !plan.provenance ||

    plan.provenance.verified !== true ||

    plan.provenance.provider !== "OpenAI"

  ) {

    throw new Error("未取得真實 AI 場景配置");

  }

  /***********************************************
   * 02｜依照世界分析結果生成素材
   ***********************************************/

  setStage("GENERATING_LAYER", {

    description: job.description,

    placement: plan.placement

  });

  const prompt = [

    "Generate an isolated environmental scenery asset.",

    "Create ONLY the requested Plus-Plus scenery.",

    "Use a genuinely transparent background.",

    "Match the analyzed world perspective, lighting and palette.",

    "Do not include a complete rectangular landscape.",

    "Do not generate unrelated scenery or characters.",

    "Child's requested creation:",

    job.description,

    "OpenAI visual scene analysis:",

    plan.imagePrompt

  ].join("\n").slice(0, 3000);

  const result = await generate(

    job,

    prompt,

    "CREATURE"

  );

  assertValid(job);

  if (!hasTransparency(result.image)) {

    throw new Error(

      "環境圖層沒有有效透明背景"

    );

  }

  /***********************************************
   * 03｜修整透明輪廓
   ***********************************************/

  const croppedImage =

    layout.cropTransparentImage(

      result.image

    );

  const placement = plan.placement;

  assertValid(job);

  /***********************************************
   * 04｜保留原有世界並新增圖層
   ***********************************************/

  layers.push({

    id: job.id,

    image: croppedImage,

    description: job.description,

    provenance: result.provenance,

    layoutProvenance: plan.provenance,

    reasoning: plan.reasoning,

    placement: placement,

    x: placement.x,

    y: placement.y,

    width: placement.width,

    depth: placement.depth,

    createdAt: performance.now()

  });

  history.push({

    id: job.id,

    kind: "LAYER",

    description: job.description,

    provenance: result.provenance,

    layoutProvenance: plan.provenance

  });

}

  /***********************************************
   * 13｜非同步生成佇列
   ***********************************************/
/***********************************************
 * V1.2.0｜既有環境物件操作
 ***********************************************/

async function updateExistingLayer(job) {

  assertValid(job);

  const target = layers.find(function(item) {

    return String(item.id) === String(job.targetId);

  });

  if (!target) {

    throw new Error("找不到指定的環境物件");

  }

  const layout =
    window.MindspaceSpatialEnvironmentLayout;

  if (!layout) {

    throw new Error("智慧場景配置模組尚未載入");

  }

  setStage("ANALYZING_WORLD", {

    operation: job.operation,

    targetId: target.id,

    description: job.description

  });

  const plan = await layout.analyze(

    job,

    function() {

      assertValid(job);

    }

  );

  assertValid(job);

  if (

    !plan ||

    !plan.placement ||

    !plan.provenance ||

    plan.provenance.verified !== true ||

    plan.provenance.provider !== "OpenAI"

  ) {

    throw new Error("未取得真實 AI 場景配置");

  }

  const placement = {

    ...target.placement

  };

  /*********************************************
   * 01｜移動既有物件
   *********************************************/

  if (job.operation === "MOVE") {

    placement.x = plan.placement.x;

    placement.y = plan.placement.y;

    placement.width = plan.placement.width;

    placement.depth = plan.placement.depth;

    target.placement = placement;

    target.x = placement.x;

    target.y = placement.y;

    target.width = placement.width;

    target.depth = placement.depth;

  }

  /*********************************************
   * 02｜縮放既有物件
   *********************************************/

  else if (job.operation === "RESIZE") {

    placement.width = plan.placement.width;

    target.placement = placement;

    target.width = placement.width;

  }

  /*********************************************
   * 03｜修改既有物件外觀
   *********************************************/

  else if (job.operation === "MODIFY") {

    setStage("MODIFYING_LAYER", {

      targetId: target.id,

      description: job.description

    });

    const prompt = [

      "Generate an isolated Plus-Plus scenery asset.",

      "Use a genuinely transparent background.",

      "Preserve all original features not requested to change.",

      "Original scenery description:",

      target.description,

      "Child's requested modification:",

      job.description,

      "OpenAI visual scene analysis:",

      plan.imagePrompt,

      "Match the existing world style and perspective.",

      "Do not generate unrelated scenery or characters."

    ].join("\n").slice(0, 3000);

    const result = await generate(

      job,

      prompt,

      "CREATURE"

    );

    assertValid(job);

    if (!hasTransparency(result.image)) {

      throw new Error(

        "修改後的環境圖片沒有有效透明背景"

      );

    }

    const croppedImage =

      layout.cropTransparentImage(

        result.image

      );

    assertValid(job);

    // 保留原本 ID、位置、大小及深度。

    target.image = croppedImage;

   target.description = (

  target.description +

  "\n最新修改：" +

  job.description

).slice(-500);

    target.provenance = result.provenance;

  }

  else {

    throw new Error("不支援的環境修改操作");

  }

  target.layoutProvenance = plan.provenance;

  target.reasoning = plan.reasoning;

  target.updatedAt = Date.now();

  history.push({

    id: job.id,

    targetId: target.id,

    kind: job.operation,

    description: job.description,

    layoutProvenance: plan.provenance

  });

}
  async function processQueue() {

    if (running) return;

    running = true;

    try {

      while (queue.length) {

        const job = queue.shift();

        activeJob = job;

        try {

          assertValid(job);

          /*********************************************
 * V1.2.0｜環境操作分流
 *********************************************/

/*************************************************
 * FIX 07-B4
 * 所有環境指令統一完整背景融合
 *************************************************/

if (

  [

    "BACKGROUND",

    "ADD",

    "MOVE",

    "RESIZE",

    "MODIFY",

    "REMOVE"

  ].includes(job.operation)

) {

  await createBackground(job);

} else {

  throw new Error("未知的環境操作");

}

          assertValid(job);

          completedCount++;

          lastError = "";

          setStage("COMPLETED", {

            id: job.id,

            description: job.description

          });

          emit(

            "mindspace:environment-completed",

            {

              id: job.id,

              description: job.description,

              memory: getMemory()

            }

          );

        } catch (error) {

          if (!error.cancelled) {

            failedCount++;

            lastError = error.message;

            setStage("FAILED", {

              id: job.id,

              message: error.message

            });

            emit(

              "mindspace:environment-error",

              {

                id: job.id,

                message: error.message

              }

            );

          }

        } finally {

          activeJob = null;

        }

      }

    } finally {

      running = false;

    }

  }

  /***********************************************
   * 14｜接收真實 AI 語意結果
   ***********************************************/

function enqueue(detail) {

  if (!authorized()) return false;

  const command = detail && detail.command;

  if (

    !command ||

    command.intent !== "ENVIRONMENT" ||

    detail.provider !== "OpenAI" ||

    !detail.responseId ||

    !detail.requestId

  ) {

    return false;

  }

  const environment = command.environment || {};

  const operation = String(

    environment.operation || ""

  ).trim().toUpperCase();

  const targetId = String(

    environment.targetId || ""

  ).trim();

  /*************************************************
 * FIX 07-B4
 * 完整背景操作驗證
 *************************************************/

if (

  ![

    "ADD",

    "MOVE",

    "RESIZE",

    "MODIFY",

    "BACKGROUND",

    "REMOVE"

  ].includes(operation)

) {

  return false;

}

/*************************************************
 * 不再要求獨立環境圖層 ID
 *
 * 所有環境內容已經融合至完整背景。
 * OpenAI 將直接理解背景圖片與兒童描述。
 *************************************************/

const requiresImage = true;

const description = clean(

  command.description ||

  environment.description ||

  command.imagePrompt

);

  const imagePrompt = clean(

    command.imagePrompt,

    1500

  );

  if (!description) {

    return false;

  }

  if (requiresImage && !imagePrompt) {

    return false;

  }

  /*********************************************
   * 04｜避免重複執行
   *********************************************/

  const requestKey = String(detail.responseId);

  if (acceptedRequests.has(requestKey)) {

    return false;

  }

  if (queue.length >= CONFIG.MAX_QUEUE) {

    return false;

  }

  acceptedRequests.add(requestKey);

  /*********************************************
   * 05｜加入環境操作佇列
   *********************************************/

  queue.push({

    id: crypto.randomUUID(),

    generation,

    operation,

    targetId,

    requiresImage,

    description,

    imagePrompt,

    placement: environment.placement || null,

    roleId: detail.roleId || null,

    responseId: detail.responseId,

    requestId: detail.requestId

  });

  setStage("QUEUED", {

    operation,

    targetId,

    description

  });

  processQueue();

  return true;

}

  /***********************************************
   * 15｜全畫布背景繪製
   ***********************************************/

  function drawCover(ctx, image, W, H) {

    const scale = Math.max(

      W / image.naturalWidth,

      H / image.naturalHeight

    );

    const width = image.naturalWidth * scale;

    const height = image.naturalHeight * scale;

    ctx.drawImage(

      image,

      (W - width) / 2,

      (H - height) / 2,

      width,

      height

    );

  }

  /***********************************************
   * 16｜環境圖層繪製
   ***********************************************/

 function drawLayer(ctx, item, W, H, now) {

  const layout =

    window.MindspaceSpatialEnvironmentLayout;

  if (!layout || !item.placement) {

    return;

  }

  layout.drawLayer(

    ctx,

    item,

    W,

    H,

    now

  );

}

  /***********************************************
   * 17｜世界渲染
   ***********************************************/


function draw(ctx, W, H, now) {

  if (!background && layers.length === 0) {

    return false;

  }

  ctx.save();

  try {

    ctx.globalCompositeOperation = "source-over";

    ctx.globalAlpha = 1;

    if (background) {

      drawCover(

        ctx,

        background.image,

        W,

        H

      );

    }

    const orderedLayers = layers

      .slice()

      .sort((a, b) => {

        const depthA = Number.isFinite(a.depth)

          ? a.depth

          : a.y;

        const depthB = Number.isFinite(b.depth)

          ? b.depth

          : b.y;

        return depthA - depthB;

      });

    for (const item of orderedLayers) {

      drawLayer(ctx, item, W, H, now);

    }

  } finally {

    ctx.restore();

  }

  return Boolean(background);

}
 

  /***********************************************
   * 18｜狀態診斷
   ***********************************************/

  function getStatus() {

    return {

      version: CONFIG.VERSION,

      running,

      queueLength: queue.length,

      lastStage,

      lastError,

      completedCount,

      failedCount,

     hasBackground: Boolean(background),

backgroundId: background

  ? background.id

  : null,

backgroundRevision: background

  ? background.revision || 1

  : 0,

layerCount: layers.length,

layerIds: layers.map(function(item) {

  return item.id;

}),

historyCount: history.length,

worldPreserved: true,

      activeJob: activeJob

        ? activeJob.description

        : null,

      background: background

        ? {

            description: background.description,

            provenance: background.provenance

          }

        : null,

     layers: layers.map(item => ({

  id: item.id,

  description: item.description,

  x: item.x,

  y: item.y,

  width: item.width,

  depth: item.depth,

  placement: item.placement,

  reasoning: item.reasoning,

  provenance: item.provenance,

  layoutProvenance: item.layoutProvenance

})),

      memory: getMemory()

    };

  }

  /***********************************************
   * 19｜取消生成
   *
   * 不清除已完成世界。
   ***********************************************/

 function cancelPending() {

  generation++;

  const cancelledJobs = queue.length;

  queue.length = 0;

  setStage("CANCELLED", {

    cancelledJobs: cancelledJobs,

    preservedBackground: Boolean(background),

    preservedLayers: layers.length

  });

}

  /***********************************************
   * 20｜事件
   ***********************************************/

  window.addEventListener(

    "mindspace:environment-request",

    function (event) {

      enqueue(event.detail);

    }

  );

  window.addEventListener(

    "mindspace:spatial-ai-auth-changed",

    function (event) {

      if (

        event.detail &&

        event.detail.authorized === false

      ) {

        cancelPending();

      }

    }

  );

  window.addEventListener(

    "pagehide",

    cancelPending

  );

  /***********************************************
   * STEP 04-B2
   * 環境素材獨立匯出接口
   *
   * 不修改原有背景
   * 不修改圖層
   * 不呼叫 OpenAI
   * 不影響世界渲染
   ***********************************************/

  function getLibraryAssets() {

    const result = [];

    if (background && background.image) {

      result.push({

        id: String(background.id),

        kind: "BACKGROUND",

        description: background.description || "",

        revision: background.revision || 1

      });

    }

    for (const item of layers) {

      if (!item.image) continue;

      result.push({

        id: String(item.id),

        kind: "LAYER",

        description: item.description || "",

        revision: item.revision || 1

      });

    }

    return result;

  }

/***********************************************
 * STEP 04-D1-C｜環境視覺資料保存
 ***********************************************/

function getLibraryEnvironmentTransform(

  item,

  kind

) {

  const transform = {};

  if (kind === "LAYER") {

    if (

      Number.isFinite(item.width) &&

      item.width > 0

    ) {

      transform.width = item.width;

    }

    if (Number.isFinite(item.depth)) {

      transform.depth = item.depth;

    }

  }

  const source = item.image;

  if (source) {

    const width =

      source.naturalWidth || source.width;

    const height =

      source.naturalHeight || source.height;

    if (

      Number.isFinite(width) &&

      width > 0

    ) {

      transform.imageWidth = width;

    }

    if (

      Number.isFinite(height) &&

      height > 0

    ) {

      transform.imageHeight = height;

    }

  }

  return transform;

}
  async function exportLibraryAsset(id) {

    const assetId = String(id);

    let item = null;

    let kind = null;

    if (

      background &&

      String(background.id) === assetId

    ) {

      item = background;

      kind = "BACKGROUND";

    } else {

      item = layers.find(function(layer) {

        return String(layer.id) === assetId;

      }) || null;

      kind = "LAYER";

    }

    if (!item || !item.image) {

      throw new Error("找不到指定的環境素材");

    }

    const provenance = item.provenance;

    if (

      !provenance ||

      provenance.provider !== "OpenAI" ||

      provenance.verified !== true ||

      !provenance.requestId ||

      !provenance.responseId

    ) {

      throw new Error("環境素材缺少有效的 AI 來源");

    }

    const source = item.image;

    const width =

      source.naturalWidth || source.width;

    const height =

      source.naturalHeight || source.height;

    if (

      !Number.isFinite(width) ||

      !Number.isFinite(height) ||

      width <= 0 ||

      height <= 0

    ) {

      throw new Error("環境素材圖片尺寸不正確");

    }

    // 只在使用者儲存時建立一次畫布。
    // 不在每一幀渲染時執行。

    const ratio = Math.min(

      1,

      2048 / Math.max(width, height)

    );

    const canvas = document.createElement("canvas");

    canvas.width = Math.max(

      1,

      Math.round(width * ratio)

    );

    canvas.height = Math.max(

      1,

      Math.round(height * ratio)

    );

    const ctx = canvas.getContext("2d");

    if (!ctx) {

      throw new Error("無法建立素材匯出畫布");

    }

    ctx.drawImage(

      source,

      0,

      0,

      canvas.width,

      canvas.height

    );

  /*************************************************
 * FIX 07-B6
 * 完整環境素材與想像接力來源
 *************************************************/

const metadata = {

  id: assetId,

  kind: kind,

  description: item.description || "",

  revision: item.revision || 1,

  /***********************************************
   * 保留原始雲端素材來源
   ***********************************************/

  parentAssetId:

    item.parentAssetId || null,

  /***********************************************
   * 記錄環境來源
   ***********************************************/

  source:

    item.source || "OPENAI",

  /***********************************************
   * 確認是否為完整背景
   ***********************************************/

  fullBackground:

    kind === "BACKGROUND",

  /***********************************************
   * 真實 OpenAI 圖片來源
   ***********************************************/

  provenance: JSON.parse(

    JSON.stringify(provenance)

  ),

  /***********************************************
   * 保留原有環境尺寸與位置資料
   ***********************************************/

  environmentTransform:

    getLibraryEnvironmentTransform(

      item,

      kind

    )

};

// 記錄實際匯出的 PNG 尺寸。

metadata.environmentTransform.imageWidth =

  canvas.width;

metadata.environmentTransform.imageHeight =

  canvas.height;
    try {

      const blob = await new Promise(

        function(resolve, reject) {

          canvas.toBlob(function(value) {

            if (!value) {

              reject(

                new Error("環境 PNG 匯出失敗")

              );

              return;

            }

            resolve(value);

          }, "image/png");

        }

      );

      return {

        ...metadata,

        image: blob

      };

    } finally {

      canvas.width = 1;

      canvas.height = 1;

    }

  }

/***********************************************
 * LIBRARY｜還原環境素材
 ***********************************************/

async function importLibraryEnvironment(

  asset,

  imageSource,

  position = {}

) {

  if (

    !asset ||

    asset.type !== "environment" ||

    asset.sourceWorld !== "spatial" ||

    !asset.id ||

    typeof imageSource !== "string" ||

    !imageSource.startsWith("data:image/png;base64,")

  ) {

    throw new Error("環境素材資料不正確");

  }

  const kind = asset.environmentKind;

  if (

    !["BACKGROUND", "LAYER"].includes(kind)

  ) {

    throw new Error(

      "此素材缺少背景或環境物件類型，請重新收藏"

    );

  }

  if (running || queue.length > 0) {

    throw new Error(

      "AI 正在建立環境，請稍後再加入素材"

    );

  }

  const currentGeneration = generation;

  const image = await loadImage(imageSource);

  if (

    generation !== currentGeneration ||

    running ||

    queue.length > 0

  ) {

    throw new Error("環境正在更新，請重新加入");

  }

  const id = "library-" + crypto.randomUUID();

  const description = clean(

    asset.description || asset.name,

    1500

  );

  const transform =

    asset.environmentTransform || {};

  const provenance = {

    ...(asset.imageProvenance || {})

  };

  const now = performance.now();

  /*********************************************
   * 完整背景
   *********************************************/
if (kind === "BACKGROUND") {

    /*********************************************
     * FIX 07-A｜完整背景替換
     *
     * 01 確認新背景圖片已成功載入
     * 02 替換目前完整背景
     * 03 清除舊環境疊加圖層
     * 04 保留所有數位角色
     * 05 保留 Firebase 原始素材
     *********************************************/

    if (

      !image ||

      !image.naturalWidth ||

      !image.naturalHeight

    ) {

      throw new Error(
        "素材庫背景載入失敗，保留原有背景"
      );

    }

    const previousBackground = background;

    const removedLayerCount = layers.length;

    const nextBackground = {

      id,

      image,

      description,

      source: "LIBRARY",

      parentAssetId: String(asset.id),

      provenance,

      revision: 1,

      createdAt: now,

      updatedAt: Date.now()

    };

    /*********************************************
     * 成功載入後才替換
     *********************************************/

    background = nextBackground;

    /*********************************************
     * 清除舊環境圖層
     *
     * 僅清除目前畫面的環境圖層。
     * 不刪除 Firebase 資料。
     * 不清除任何數位角色。
     *********************************************/

    layers.length = 0;

    console.info(

      "[Mindspace Environment] FIX 07-A",

      {

        action: "LIBRARY_BACKGROUND_REPLACED",

        previousBackgroundId:

          previousBackground

            ? previousBackground.id

            : null,

        newBackgroundId: background.id,

        parentAssetId: String(asset.id),

        removedLayerCount,

        remainingLayerCount: layers.length,

        charactersPreserved: true

      }

    );

  } else {

    /*******************************************
     * 獨立環境物件
     *******************************************/

    if (layers.length >= CONFIG.MAX_LAYERS) {

      throw new Error("環境物件數量已達上限");

    }

    const x = clamp(

      Number.isFinite(position.x)

        ? position.x

        : 0.5,

      0.05,

      0.95

    );

    const y = clamp(

      Number.isFinite(position.y)

        ? position.y

        : 0.7,

      0.05,

      0.95

    );

    const width = clamp(

      Number.isFinite(transform.width)

        ? transform.width

        : 0.3,

      0.1,

      1.2

    );

    const depth = clamp(

      Number.isFinite(transform.depth)

        ? transform.depth

        : y,

      0,

      1

    );

    const placement = {

      x,

      y,

      width,

      depth

    };

    layers.push({

      id,

      image,

      description,

      source: "LIBRARY",

      parentAssetId: String(asset.id),

      provenance,

      layoutProvenance: null,

      reasoning: "使用者從素材庫指定位置",

      placement,

      x,

      y,

      width,

      depth,

      revision: 1,

      createdAt: now,

      updatedAt: Date.now()

    });

  }

  history.push({

    id,

    kind,

    description,

    source: "LIBRARY",

    parentAssetId: String(asset.id)

  });

  const result = {

    id,

    kind,

    description,

    source: "LIBRARY",

    parentAssetId: String(asset.id)

  };

  emit(

    "mindspace:library-environment-imported",

    result

  );

  return result;

}

  /***********************************************
   * 21｜公開接口
   ***********************************************/

   window.MindspaceSpatialEnvironment = {

    version: CONFIG.VERSION,

    enqueue,

    draw,

    getMemory,

    getStatus,

    cancelPending,

    getLibraryAssets,
importLibraryEnvironment,
    exportLibraryAsset

  };
  console.info(

    "[Mindspace Environment] V" +

    CONFIG.VERSION +

    " 已載入"

  );

})();
