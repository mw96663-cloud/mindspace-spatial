/*************************************************
 * Mindspace Spatial Character AI V1.2.1
 *
 * STEP 3.2
 *
 * 01 取得真實作品掃描
 * 02 保留原始積木圖片
 * 03 整合兒童創作描述
 * 04 支援指定位置
 * 05 真實 OpenAI 圖片編輯
 * 06 完整角色透明 PNG
 * 07 防止重複生成
 * 08 保留生成結果與來源
 * 09 預留持續圖片編輯接口
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialCharacterAI) return;

  const CONFIG = {

    VERSION: "1.6.1",

    MAX_QUEUE: 15,

    MAX_CHARACTERS: 30,

    WAIT_INTERVAL: 250,

    WAIT_TIMEOUT: 300000,

    IMAGE_TIMEOUT: 20000

  };

  const characters = new Map();
const removedCharacterIds = new Set();

const removedIdentities = new Set();
  const acceptedRequests = new Set();

  const queue = [];

  let running = false;

  let generation = 0;

  let completedCount = 0;

  let failedCount = 0;

  let lastStage = "READY";

  let lastError = "";

  let lastCharacterId = null;

  let activeJob = null;

  /***********************************************
   * 01｜基本工具
   ***********************************************/

  function getAI() {

    return window.MindspaceSpatialAI;

  }

  function getScanModule() {

    return window.MindspaceSpatialScan;

  }

  function authorized() {

    const ai = getAI();

    return Boolean(ai && ai.isAuthorized());

  }

  function clean(value, max = 1500) {

    return String(

      value == null ? "" : value

    ).trim().slice(0, max);

  }

  function delay(ms) {

    return new Promise(resolve => {

      setTimeout(resolve, ms);

    });

  }

  function emit(name, detail = {}) {

    window.dispatchEvent(

      new CustomEvent(name, {

        detail: detail

      })

    );

  }

  function setStage(stage, detail = {}) {

    lastStage = stage;

    emit(

      "mindspace:character-ai-stage",

      {

        stage: stage,

        ...detail

      }

    );

  }

  /***********************************************
   * 02｜驗證生成工作
   ***********************************************/

 
function assertActive(job) {

  if (

    job.generation !== generation ||

    !authorized() ||

    (

      job.characterId &&

      removedCharacterIds.has(
        String(job.characterId)
      )

    ) ||

    (

      job.scan?.identity &&

      removedIdentities.has(
        job.scan.identity
      )

    )

  ) {

    const error = new Error(
      "角色生成已取消"
    );

    error.cancelled = true;

    throw error;

  }

}


  /***********************************************
   * 03｜等待圖片通道
   ***********************************************/

  async function waitImageChannel(job) {

    const startedAt = Date.now();

    while (

      Date.now() - startedAt < CONFIG.WAIT_TIMEOUT

    ) {

      assertActive(job);

      const ai = getAI();

      const status = ai.getImaginationStatus();

      if (!status.imageBusy) {

        return;

      }

      setStage("WAITING_IMAGE_CHANNEL", {

        jobId: job.id

      });

      await delay(CONFIG.WAIT_INTERVAL);

    }

    throw new Error("等待圖片生成通道逾時");

  }

  /***********************************************
   * 04｜確認掃描身分
   ***********************************************/

  function findScan(request) {

  const scanModule = getScanModule();

  if (

    !scanModule ||

    typeof scanModule.getCurrentIdentity !== "function" ||

    typeof scanModule.getScanByIdentity !== "function"

  ) {

    throw new Error("作品掃描模組版本不相容");

  }

  const roleId = String(request.roleId);

  const current =
    scanModule.getCurrentIdentity(roleId);

  if (!current) {

    throw new Error("目前沒有可確認的實體作品");

  }

  if (

    request.identity &&

    request.identity !== current.identity

  ) {

    throw new Error("實體作品身分已改變");

  }

  if (

    request.trackBornAt !== undefined &&

    request.trackBornAt !== current.trackBornAt

  ) {

    throw new Error("作品追蹤生命週期不一致");

  }

  if (

    request.cameraSession !== undefined &&

    request.cameraSession !== current.cameraSession

  ) {

    throw new Error("攝影機工作階段已改變");

  }

  const scan = scanModule.getScanByIdentity(

    current.identity,

    true

  );

  if (!scan || !scan.rawImage) {

    throw new Error("作品尚未完成自動掃描");

  }

  if (request.anchor) {

    const anchor = request.anchor;

    if (

      String(anchor.trackId) !== String(current.trackId) ||

      anchor.trackBornAt !== current.trackBornAt ||

      (

        anchor.cameraSession !== undefined &&

        anchor.cameraSession !== current.cameraSession

      ) ||

      !Number.isFinite(anchor.u) ||

      !Number.isFinite(anchor.v) ||

      anchor.u < 0 ||

      anchor.u > 1 ||

      anchor.v < 0 ||

      anchor.v > 1

    ) {

      throw new Error("指定位置與掃描作品不一致");

    }

  }

  return scan;

}
  /***********************************************
   * 05｜讀取生成圖片
   ***********************************************/

  function loadImage(source) {

    return new Promise((resolve, reject) => {

      const image = new Image();

      const timer = setTimeout(() => {

        reject(new Error("角色圖片載入逾時"));

      }, CONFIG.IMAGE_TIMEOUT);

      image.onload = function () {

        clearTimeout(timer);

        resolve(image);

      };

      image.onerror = function () {

        clearTimeout(timer);

        reject(new Error("角色圖片無法讀取"));

      };

      image.src = source;

    });

  }

  /***********************************************
   * 06｜驗證真正透明背景
   ***********************************************/

  async function inspectImage(source) {

    const image = await loadImage(source);

    const canvas = document.createElement("canvas");

    canvas.width = 256;

    canvas.height = 256;

    const ctx = canvas.getContext("2d", {

      willReadFrequently: true

    });

    ctx.drawImage(

      image,

      0, 0,

      canvas.width,

      canvas.height

    );

    const pixels = ctx.getImageData(

      0, 0,

      canvas.width,

      canvas.height

    ).data;

    let transparent = 0;

    let visible = 0;

    for (let i = 3; i < pixels.length; i += 4) {

      if (pixels[i] <= 8) {

        transparent++;

      }

      if (pixels[i] >= 64) {

        visible++;

      }

    }

    const total = canvas.width * canvas.height;

    const transparentRatio = transparent / total;

    const visibleRatio = visible / total;

    if (

      transparentRatio < 0.01 ||

      visibleRatio < 0.005

    ) {

      throw new Error(

        "OpenAI 圖片未取得有效透明角色"

      );

    }

    return {

      width: image.naturalWidth,

      height: image.naturalHeight,

      transparentRatio: transparentRatio,

      visibleRatio: visibleRatio

    };

  }

  /***********************************************
   * 07｜角色資料輸出
   ***********************************************/

  function serialize(item, includeImage = false) {

    if (!item) return null;

    const output = {

      id: item.id,
      source: item.source || "SCAN",

parentAssetId: item.parentAssetId || null,

libraryName: item.libraryName || "",

      scanId: item.scanId,

      identity: item.identity,
creationId: item.creationId || null,
      roleId: item.roleId,

      trackId: item.trackId,

      trackBornAt: item.trackBornAt,

      cameraSession: item.cameraSession,

      position: {

        ...item.position

      },

      description: item.description,

      lifeProfile: item.lifeProfile

        ? JSON.parse(
            JSON.stringify(item.lifeProfile)
          )

        : null,


      revision: item.revision,

      createdAt: item.createdAt,

      updatedAt: item.updatedAt,

      imageInfo: {

        ...item.imageInfo

      },

      provenance: {

        ...item.provenance

      },

      hasImage: Boolean(item.image)

    };

    if (includeImage) {

      output.image = item.image;

    }

    return output;

  }

  /***********************************************
   * 08｜尋找同一掃描作品的數位角色
   ***********************************************/

  function findCharacter(identity) {

    return Array.from(

      characters.values()

    ).find(item => item.identity === identity) || null;

  }

  /***********************************************
   * 09｜執行完整角色生成
   ***********************************************/

  async function generate(job) {

    assertActive(job);

    const scan = job.scan;

    const previous = job.characterId

      ? characters.get(job.characterId)

      : findCharacter(scan.identity);
/***********************************************
 * FIX 02-A｜禁止首次生成覆蓋舊角色
 ***********************************************/

if (

  job.initialOnly === true &&

  previous

) {

  throw new Error(

    "此作品已存在數位角色，禁止重複首次生成"

  );

}
    if (

      !previous &&

      characters.size >= CONFIG.MAX_CHARACTERS

    ) {

      throw new Error("完整角色數量已達上限");

    }

    const ai = getAI();

    if (

      !ai ||

      typeof ai.editCharacterImage !== "function"

    ) {

      throw new Error("找不到完整角色圖片編輯接口");

    }

    await waitImageChannel(job);

    assertActive(job);

    setStage("GENERATING_CHARACTER", {

      jobId: job.id,

      scanId: scan.id,

      roleId: scan.roleId

    });

   const description = [

  previous

    ? "Preserve the existing character and all its established visual features unless the child explicitly requests a change."

    : "Preserve the original physical Plus-Plus creation, its colors, silhouette, proportions and arrangement.",

  previous && previous.description

    ? "Previous creation context: " +

      previous.description.slice(-1000)

    : "",

  "Current child request: " +

    job.description,

  job.style,

  job.imagePrompt

    ? "Additional visual guidance: " +

      job.imagePrompt

    : ""

].filter(Boolean).join("\n").slice(0, 3000);

    const result = await ai.editCharacterImage({

      scanId: scan.id,

      image: previous

        ? previous.image

        : scan.rawImage,

      maskedImage: previous

        ? null

        : scan.maskedImage,

      prompt: description,

     anchor: job.anchor || null,

      isRevision: Boolean(previous)

    });

    assertActive(job);

    const imageInfo = await inspectImage(result.image);

    assertActive(job);

    
const now = Date.now();

const item = {

  source: previous
    ? previous.source || "SCAN"
    : "SCAN",

  parentAssetId: previous
    ? previous.parentAssetId || null
    : null,

  libraryName: previous
    ? previous.libraryName || ""
    : "",

  id: previous

        ? previous.id

        : crypto.randomUUID(),

      scanId: scan.id,

      identity: scan.identity,

creationId:

  (previous && previous.creationId) ||

  scan.creationId ||

  null,

roleId: scan.roleId,

      trackId: scan.trackId,

      trackBornAt: scan.trackBornAt,

      cameraSession: scan.cameraSession,

      position: previous

        ? { ...previous.position }

        : { ...scan.position },

     description: [

  previous ? previous.description : "",

  job.description

].filter(Boolean).join("\n").slice(-2000),

      lifeProfile:

        previous && previous.lifeProfile

          ? JSON.parse(
              JSON.stringify(
                previous.lifeProfile
              )
            )

          : null,


      image: result.image,

      imageInfo: imageInfo,

      revision: previous

        ? previous.revision + 1

        : 1,

      createdAt: previous

        ? previous.createdAt

        : now,

      updatedAt: now,

      provenance: {

        provider: "OpenAI",

        verified: true,

        responseId: result.responseId,

        requestId: result.requestId,

        model: result.model,

        referenceImageUsed: true,

        referenceCount: result.referenceCount,

        cached: false,

        generatedAt: now

      }

    };

    characters.set(item.id, item);

    lastCharacterId = item.id;

    return serialize(item, true);

  }

  /***********************************************
   * 10｜依序處理生成工作
   ***********************************************/

/*************************************************
 * STEP 03-B1
 * 角色生命特質獨立分析工作
 *************************************************/

async function updateLifeProfile(character, job) {

  try {

    const ai = getAI();

    if (

      !ai ||

      typeof ai.analyzeLifeProfile !== "function"

    ) {

      throw new Error("生命特質分析接口尚未載入");

    }

    const characterId = character.id;

    const revision = character.revision;

    const startedAt = Date.now();

    // 等待目前的 AI 對話完成。
    // 不阻止已經生成的角色進入世界。

    while (

      ai.getImaginationStatus().textBusy

    ) {

      assertActive(job);

      if (

        Date.now() - startedAt > 90000

      ) {

        throw new Error("等待 AI 文字通道逾時");

      }

      await delay(250);

    }

    assertActive(job);

    const current = characters.get(
      characterId
    );

    if (

      !current ||

      current.revision !== revision

    ) {

      return null;

    }

    const description = [

      current.lifeProfile

        ? "既有生命特質：" +

          JSON.stringify({

            personality:
              current.lifeProfile.personality,

            movementType:
              current.lifeProfile.movementType,

            movementSpeed:
              current.lifeProfile.movementSpeed,

            energy:
              current.lifeProfile.energy,

            idleMotion:
              current.lifeProfile.idleMotion,

            restInterval:
              current.lifeProfile.restInterval,

            autonomy:
              current.lifeProfile.autonomy

          })

        : "",

      "角色創作描述：" +

        current.description.slice(-1000),

      "本次創作要求：" +

        job.description.slice(-300),

      "若兒童沒有要求改變既有活動特質，請保留原本設定。"

    ].filter(Boolean).join("\n");

    const profile = await ai.analyzeLifeProfile(

      description

    );

    assertActive(job);

    const latest = characters.get(
      characterId
    );

    if (

      !latest ||

      latest.revision !== revision

    ) {

      return null;

    }

    latest.lifeProfile = JSON.parse(

      JSON.stringify(profile)

    );

    emit(

      "mindspace:character-life-ready",

      {

        characterId: characterId,

        characterRevision: revision,

        lifeProfile: JSON.parse(

          JSON.stringify(profile)

        )

      }

    );

    console.info(

      "[Mindspace Character AI] 生命特質建立完成",

      {

        characterId: characterId,

        revision: revision,

        lifeProfile: profile

      }

    );

    return profile;

  } catch (error) {

    if (!error.cancelled) {

      console.warn(

        "[Mindspace Character AI] 生命特質分析未完成",

        error.message

      );

      emit(

        "mindspace:character-life-error",

        {

          characterId: character.id,

          characterRevision: character.revision,

          message: error.message

        }

      );

    }

    // 生命特質分析失敗，
    // 不影響已經成功生成的角色。

    return null;

  }

}


  async function processQueue() {

    if (running) return;

    running = true;

    try {

      while (queue.length) {

        const job = queue.shift();

        activeJob = job;

        try {

          const character = await generate(job);

          completedCount++;

          lastError = "";

          setStage("COMPLETED", {

  jobId: job.id,

  characterId: character.id,

  scanId: character.scanId,

  revision: character.revision,

  position: {

    ...character.position

  }

});
          emit(

            "mindspace:character-ready",

            character

          );
          updateLifeProfile(
            character,
            job
          );
          console.info(

            "[Mindspace Character AI] 生成完成",

            {

              id: character.id,

              scanId: character.scanId,

              provenance: character.provenance

            }

          );

        } catch (error) {

          if (!error.cancelled) {

            failedCount++;

            lastError = error.message;

            setStage("FAILED", {

              jobId: job.id,

              message: error.message

            });

            emit(

              "mindspace:character-error",

              {

                jobId: job.id,

                roleId: job.scan.roleId,

                message: error.message

              }

            );

            console.error(

              "[Mindspace Character AI]",

              error.message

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
   * 11｜接收兒童創作需求
   ***********************************************/

/***********************************************
 * LIBRARY｜註冊已還原的數位角色
 ***********************************************/

function registerLibraryCharacter(characterId) {

  const renderer =
    window.MindspaceSpatialCharacter;

  const character = renderer
    ? renderer.getCharacter(characterId, true)
    : null;

  if (
    !character ||
    character.source !== "LIBRARY" ||
    !character.image ||
    !character.parentAssetId
  ) {
    throw new Error("找不到有效的素材角色");
  }

  const id = String(character.id);

  if (characters.has(id)) {
    return serialize(characters.get(id));
  }

  if (characters.size >= CONFIG.MAX_CHARACTERS) {
    throw new Error("角色數量已達上限");
  }

  const item = {

    id: id,

    // 素材實例的數位識別碼，
    // 並非攝影機掃描紀錄。

    scanId: id,

    identity: id,

    creationId: id,

    roleId: character.roleId || id,

    trackId: null,

    trackBornAt: null,

    cameraSession: null,

    source: "LIBRARY",

    parentAssetId: character.parentAssetId,

    libraryName: character.libraryName || "",

    position: {
      ...character.position
    },

    description: character.description || "",

    lifeProfile: character.lifeProfile
      ? JSON.parse(
          JSON.stringify(character.lifeProfile)
        )
      : null,

    revision: character.revision,

    image: character.image,

    imageInfo: {
      width: character.imageWidth,
      height: character.imageHeight
    },

    provenance: {
      ...character.provenance
    },

    createdAt: character.createdAt,

    updatedAt: Date.now()

  };

  characters.set(id, item);

  return serialize(item);

}

 function enqueue(request = {}) {

  if (!authorized()) {

    throw new Error("請重新登入管理員");

  }

  const description = clean(request.description);

  if (!description) {

    throw new Error("缺少兒童創作描述");

  }

  if (queue.length >= CONFIG.MAX_QUEUE) {

    throw new Error("角色生成佇列已滿");

  }

  const requestId = clean(

    request.requestId || crypto.randomUUID(),

    200

  );

  if (acceptedRequests.has(requestId)) {

    return null;

  }

  /***********************************************
   * 01｜確認數位角色身分
   ***********************************************/

  const characterId = request.characterId

    ? String(request.characterId)

    : null;
   if (

  characterId &&

  removedCharacterIds.has(characterId)

) {

  return null;

}
/***********************************************
 * FIX 02-A｜首次生成身分安全限制
 ***********************************************/

if (

  request.initialOnly === true &&

  characterId

) {

  throw new Error(

    "首次生成不得指定既有數位角色"

  );

}
  const previous = characterId

    ? characters.get(characterId)

    : null;

  if (characterId && !previous) {

    throw new Error("找不到指定的數位角色");

  }

  /***********************************************
   * 02｜區分首次創作與持續修改
   ***********************************************/

  let scan;

  if (previous) {

    // 已生成角色不再依賴目前攝影機畫面。
    // 即使實體積木已移除，也能持續創作。

    scan = {

      id: previous.scanId,

      identity: previous.identity,

creationId: previous.creationId || null,

roleId: previous.roleId,

      trackId: previous.trackId,

      trackBornAt: previous.trackBornAt,

      cameraSession: previous.cameraSession,

      position: { ...previous.position },

      rawImage: previous.image,

      maskedImage: null

    };

  } else {

    // 新角色仍然必須來自真實實體作品。

    scan = findScan(request);

    if (

      request.identity &&

      request.identity !== scan.identity

    ) {

      throw new Error("作品掃描身分已改變");

    }

  }
if (

  scan.identity &&

  removedIdentities.has(scan.identity)

) {

  return null;

}
  /***********************************************
   * 03｜防止首次生成重複
   ***********************************************/

  if (request.initialOnly === true) {

    if (findCharacter(scan.identity)) {

      return null;

    }

    const alreadyGenerating = Boolean(

      activeJob &&

      activeJob.scan &&

      activeJob.scan.identity === scan.identity

    );

    const alreadyQueued = queue.some(

      function(item) {

        return Boolean(

          item.scan &&

          item.scan.identity === scan.identity

        );

      }

    );

    if (alreadyGenerating || alreadyQueued) {

      return null;

    }

  }

  /***********************************************
   * 04｜保留獨立生成工作
   ***********************************************/

 const job = {

  id: requestId,

  generation: generation,

  characterId: characterId,

  initialOnly:
    request.initialOnly === true,

  scan: scan,

  description: description,

  style: clean(request.style, 300),

  imagePrompt: clean(

    request.imagePrompt,

    1500

  ),

  anchor: request.anchor

    ? {

        u: request.anchor.u,

        v: request.anchor.v

      }

    : null,

  createdAt: Date.now()

};

  acceptedRequests.add(requestId);

  queue.push(job);

 setStage("QUEUED", {

  jobId: job.id,

  scanId: scan.id,

  characterId: characterId,

  identity: scan.identity,

  roleId: scan.roleId,

  trackId: scan.trackId,

  trackBornAt: scan.trackBornAt,

  cameraSession: scan.cameraSession,

  position: {

    ...scan.position

  },

  isRevision: Boolean(previous)

});
  processQueue();

  return job.id;

}

  /***********************************************
   * 12｜取得角色資料
   ***********************************************/

  function getCharacter(id, includeImage = false) {

    return serialize(

      characters.get(String(id)),

      includeImage

    );

  }

  function getLatestCharacter(includeImage = false) {

    return getCharacter(

      lastCharacterId,

      includeImage

    );

  }

  function getCharacters(includeImage = false) {

    return Array.from(

      characters.values()

    ).map(item => serialize(item, includeImage));

  }

  /***********************************************
   * 13｜取消尚未完成的工作
   ***********************************************/

  function cancelPending() {

    generation++;

    queue.length = 0;

    setStage("CANCELLED");

  }

  /***********************************************
   * 14｜診斷資訊
   ***********************************************/

  function getStatus() {

    return {

      version: CONFIG.VERSION,

      running: running,

      queueLength: queue.length,

      characterCount: characters.size,

      completedCount: completedCount,

      failedCount: failedCount,

      lastStage: lastStage,

      lastError: lastError,

      lastCharacterId: lastCharacterId,

      activeJob: activeJob

        ? {

            id: activeJob.id,

            scanId: activeJob.scan.id,

            roleId: activeJob.scan.roleId

          }

        : null

    };

  }

  /***********************************************
   * 15｜接收 Companion 創作事件
   ***********************************************/

  window.addEventListener(

    "mindspace:character-request",

    function (event) {

      try {

        enqueue(event.detail || {});

      } catch (error) {

        failedCount++;

        lastError = error.message;

        setStage("FAILED", {

          message: error.message

        });

        emit(

          "mindspace:character-error",

          {

            message: error.message

          }

        );

        console.error(

          "[Mindspace Character AI]",

          error.message

        );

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

        cancelPending();

      }

    }

  );

  window.addEventListener(

    "pagehide",

    cancelPending

  );

  /***********************************************
   * 16｜公開模組
   ***********************************************/

/***********************************************
 * EDGE REMOVE｜同步移除 AI 角色
 ***********************************************/

function removeCharacter(id, detail = {}) {

  id = String(id);

  const item = characters.get(id);

  const identity =
    item?.identity ||
    detail.identity ||
    null;

  removedCharacterIds.add(id);

  if (identity) {

    removedIdentities.add(identity);

  }

  characters.delete(id);

  // 移除尚未開始的角色修改工作。

  for (let i = queue.length - 1; i >= 0; i--) {

    const job = queue[i];

    if (

      String(job.characterId) === id ||

      (

        identity &&

        job.scan?.identity === identity

      )

    ) {

      queue.splice(i, 1);

    }

  }

  if (lastCharacterId === id) {

    const remaining = Array.from(
      characters.keys()
    );

    lastCharacterId =
      remaining[remaining.length - 1] || null;

  }

  return true;

}

window.addEventListener(

  "mindspace:character-removed",

  function(event) {

    const detail = event.detail;

    if (!detail?.id) return;

    removeCharacter(
      detail.id,
      detail
    );

  }

);

  window.MindspaceSpatialCharacterAI = {
    registerLibraryCharacter,

    version: CONFIG.VERSION,

    enqueue,

    getCharacter,

    getLatestCharacter,

    getCharacters,

    cancelPending,

    getStatus

    
  };

  console.log(

    "[Mindspace Character AI] V" +

    CONFIG.VERSION +

    " Ready"

  );

})();
