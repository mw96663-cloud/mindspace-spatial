/*************************************************
 * Mindspace Spatial Skill Position V1.0.0
 *
 * STEP 03-A3-3-4
 *
 * 01 接收兒童確認的實體部位
 * 02 驗證實體影像快照
 * 03 取得最新數位角色圖片
 * 04 真實 OpenAI Vision 座標轉譯
 * 05 透明圖片裁切座標轉換
 * 06 多部位獨立分析
 * 07 角色身分及版本驗證
 * 08 完成定位後發動技能
 * 09 取消過期定位請求
 * 10 保留技能定位診斷
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialSkillPosition) {

    return;

  }


  /***********************************************
   * 01｜基本設定
   ***********************************************/

  const CONFIG = {

    VERSION: "1.2.0",

    MAX_PARTS: 4,

    MAX_JOBS: 8,

    MAX_REFERENCE_AGE: 300000,

    MIN_CONFIDENCE: 0.7,

    MAX_HISTORY: 30

  };


  /***********************************************
   * 02｜系統狀態
   ***********************************************/

  const jobs = new Map();

  const queue = [];

  const history = [];

  let processing = false;

  let enabled = true;

  let generation = 0;

  let completedCount = 0;

  let failedCount = 0;

  let cancelledCount = 0;

  let lastError = "";

  let lastResult = null;


  /***********************************************
   * 03｜基本工具
   ***********************************************/

  function clone(value) {

    return JSON.parse(
      JSON.stringify(value)
    );

  }


  function emit(name, detail = {}) {

    window.dispatchEvent(

      new CustomEvent(name, {

        detail: detail

      })

    );

  }


  function getAI() {

    return window.MindspaceSpatialAI;

  }


  function getRenderer() {

    return window.MindspaceSpatialCharacter;

  }


  function getSkill() {

    return window.MindspaceSpatialSkill;

  }


  function getCompanion() {

    return window.MindspaceSpatialCompanion;

  }


  function authorized() {

    const ai = getAI();

    return Boolean(

      ai &&

      ai.isAuthorized()

    );

  }


  function validUnit(value) {

    return (

      Number.isFinite(value) &&

      value >= 0 &&

      value <= 1

    );

  }


  function validImage(value) {

    return (

      typeof value === "string" &&

      value.length <= 8000000 &&

      /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(
        value
      )

    );

  }


  function validProvenance(value) {

    return Boolean(

      value &&

      value.provider === "OpenAI" &&

      value.verified === true &&

      typeof value.responseId === "string" &&

      value.responseId.trim() &&

      typeof value.requestId === "string" &&

      value.requestId.trim()

    );

  }


  /***********************************************
   * 04｜取得指定角色
   ***********************************************/

  function getCharacter(

    characterId,

    includeImage = false

  ) {

    const renderer = getRenderer();

    if (

      !renderer ||

      typeof renderer.getCharacter !==
        "function"

    ) {

      return null;

    }

    return renderer.getCharacter(

      characterId,

      includeImage

    );

  }


  /***********************************************
   * 05｜驗證實體定位圖片
   ***********************************************/

  function validateReference(position, detail) {

    if (

      !position ||

      position.source !== "CHILD_POINTING" ||

      position.characterId !==
        detail.characterId ||

      position.characterRevision !==
        detail.characterRevision ||

      String(position.roleId) !==
        String(detail.roleId) ||

      typeof position.part !== "string" ||

      !position.part.trim()

    ) {

      throw new Error(

        "兒童指定的部位資料不完整"

      );

    }

    const reference = position.reference;

    if (

      !reference ||

      !validImage(reference.rawImage) ||

      !validImage(reference.markedImage) ||

      reference.identity !==
        position.identity ||

      String(reference.trackId) !==
        String(position.trackId) ||

      reference.trackBornAt !==
        position.trackBornAt ||

      reference.cameraSession !==
        position.cameraSession ||

      reference.part !== position.part ||

      reference.coordinateSpace !==
        "PHYSICAL_REFERENCE_IMAGE" ||

      !validUnit(reference.u) ||

      !validUnit(reference.v) ||

      !Number.isFinite(reference.capturedAt) ||

      Math.abs(

        reference.capturedAt -
        position.confirmedAt

      ) > 1000 ||

      Date.now() - reference.capturedAt >
        CONFIG.MAX_REFERENCE_AGE

    ) {

      throw new Error(

        "技能部位參考圖片已失效"

      );

    }

    return {

      part: position.part.trim(),

      image: reference.markedImage,

      u: reference.u,

      v: reference.v,

      capturedAt: reference.capturedAt

    };

  }


  /***********************************************
   * 06｜驗證角色圖片裁切資料
   ***********************************************/

  function validateCrop(crop) {

    return Boolean(

      crop &&

      validUnit(crop.x) &&

      validUnit(crop.y) &&

      Number.isFinite(crop.width) &&

      Number.isFinite(crop.height) &&

      crop.width > 0 &&

      crop.height > 0 &&

      crop.x + crop.width <= 1.000001 &&

      crop.y + crop.height <= 1.000001

    );

  }


  /***********************************************
   * 07｜轉換數位圖片座標
   *
   * OpenAI 回傳的是完整 PNG 座標。
   * 技能引擎使用去除透明邊界後的座標。
   ***********************************************/

  function convertToCharacterCrop(

    position,

    crop

  ) {

    if (

      !position ||

      position.found !== true ||

      !validUnit(position.u) ||

      !validUnit(position.v) ||

      !Number.isFinite(position.confidence) ||

      position.confidence <
        CONFIG.MIN_CONFIDENCE ||

      position.coordinateSpace !==
        "FULL_CHARACTER_PNG" ||

      !validateCrop(crop)

    ) {

      throw new Error(

        "OpenAI 尚未取得可靠的部位位置"

      );

    }

    const u = (

      position.u - crop.x

    ) / crop.width;

    const v = (

      position.v - crop.y

    ) / crop.height;

    if (

      !validUnit(u) ||

      !validUnit(v)

    ) {

      throw new Error(

        "技能位置超出數位角色範圍"

      );

    }

    return {

      u: u,

      v: v,

      fullImageU: position.u,

      fullImageV: position.v,

      confidence: position.confidence,

      coordinateSpace:
        "CROPPED_CHARACTER"

    };

  }


  /***********************************************
   * 08｜確認請求仍然有效
   ***********************************************/

  function assertCurrent(job) {

    if (

      !enabled ||

      !authorized() ||

      document.hidden ||

      job.cancelled ||

      job.generation !== generation ||

      jobs.get(job.id) !== job

    ) {

      throw new Error(

        "技能定位請求已取消"

      );

    }

    const character = getCharacter(

      job.characterId

    );

    if (

      !character ||

      character.revision !==
        job.characterRevision

    ) {

      throw new Error(

        "角色造型已改變，舊定位不能使用"

      );

    }

    const companion = getCompanion();

    const status = companion &&
      companion.getStatus();

    if (

      !status ||

      String(status.activeRoleId) !==
        String(job.roleId)

    ) {

      throw new Error(

        "目前討論的角色已改變"

      );

    }

    return character;

  }


  /***********************************************
   * 09｜建立定位工作
   ***********************************************/
/***********************************************
 * V1.1.0｜讀取既有角色部位記憶
 ***********************************************/

function resolveExistingAnchors(

  detail,

  references

) {

  const bodyMemory =
    window.MindspaceSpatialBodyMemory;

  if (!bodyMemory) {

    throw new Error(

      "角色部位記憶模組尚未載入"

    );

  }

  const requiredParts = Array.isArray(

    detail.requiredParts

  )

    ? detail.requiredParts

    : references.map(item => item.part);

  const result = bodyMemory.resolveParts(

    detail.characterId,

    detail.characterRevision,

    requiredParts

  );

  const incomingParts = new Set(

    references.map(item => item.part)

  );

  for (const part of result.missing) {

    if (!incomingParts.has(part)) {

      throw new Error(

        "缺少技能部位定位：" + part

      );

    }

  }

  return result.known.filter(

    function(anchor) {

      return !incomingParts.has(

        anchor.part

      );

    }

  );

}
  function createJob(detail) {

    if (

      !enabled ||

      !authorized() ||

      document.hidden ||

      !detail ||

      detail.purpose !== "SKILL" ||

      !validProvenance(detail.provenance) ||

      !detail.skill ||

      ![

  "CREATE",

  "PLAY",

  "MODIFY"

].includes(detail.skill.operation) ||

      !Array.isArray(detail.skill.effects) ||

      !Array.isArray(detail.positions) ||

      detail.positions.length < 1 ||

      detail.positions.length >
        CONFIG.MAX_PARTS

    ) {

      throw new Error(

        "技能定位工作資料不完整"

      );

    }

    const character = getCharacter(

      detail.characterId,

      true

    );

    if (

      !character ||

      character.revision !==
        detail.characterRevision ||

      !validImage(character.image) ||

      !validateCrop(character.imageCrop)

    ) {

      throw new Error(

        "尚未取得有效的數位角色圖片"

      );

    }

    const references = detail.positions.map(

      function(position) {

        return validateReference(

          position,

          detail

        );

      }

    );

    const parts = new Set(

      references.map(

        item => item.part

      )

    );

    if (parts.size !== references.length) {

      throw new Error(

        "技能部位重複"

      );

    }

    return {

      id: crypto.randomUUID(),

      roleId: detail.roleId,

      characterId: detail.characterId,

      characterRevision:
        detail.characterRevision,

      characterImage: character.image,

      crop: clone(character.imageCrop),

      skill: clone(detail.skill),

      provenance: clone(detail.provenance),

     references: references,

anchors: resolveExistingAnchors(

  detail,

  references

),
      generation: generation,

      cancelled: false,

      status: "QUEUED",

      createdAt: Date.now()

    };

  }


  /***********************************************
   * 10｜單一部位真實 OpenAI 分析
   ***********************************************/

  async function analyzePart(job, reference) {

    assertCurrent(job);

    const ai = getAI();

    if (

      !ai ||

      typeof ai.analyzeSkillPosition !==
        "function"

    ) {

      throw new Error(

        "找不到 OpenAI 技能定位接口"

      );

    }

    const result = await ai.analyzeSkillPosition(

      reference.image,

      job.characterImage,

      {

        characterId: job.characterId,

        characterRevision:
          job.characterRevision,

        positions: [

          {

            part: reference.part,

            u: reference.u,

            v: reference.v

          }

        ]

      }

    );

    assertCurrent(job);

    if (

      !result ||

      result.success !== true ||

      !validProvenance(result) ||

      result.type !== "SKILL_POSITION" ||

      result.characterId !==
        job.characterId ||

      result.characterRevision !==
        job.characterRevision ||

      result.allFound !== true ||

      !Array.isArray(result.positions) ||

      result.positions.length !== 1

    ) {

      throw new Error(

        "OpenAI 無法確認" +

        reference.part +

        "的位置"

      );

    }

    const position = result.positions[0];

    if (position.part !== reference.part) {

      throw new Error(

        "OpenAI 回傳的部位不一致"

      );

    }

    const mapped = convertToCharacterCrop(

      position,

      job.crop

    );

    return {

      ...mapped,

      part: reference.part,

      characterId: job.characterId,

      characterRevision:
        job.characterRevision,

      provider: "OpenAI",

      verified: true,

      responseId: result.responseId,

      requestId: result.requestId,

      source: "CHILD_POINTING_OPENAI",

      confirmedAt: Date.now()

    };

  }


  /***********************************************
   * 11｜完成全部部位後發動技能
   ***********************************************/

  async function executeJob(job) {

    assertCurrent(job);

    job.status = "ANALYZING";

    emit(

      "mindspace:skill-position-started",

      {

        jobId: job.id,

        characterId: job.characterId,

        characterRevision:
          job.characterRevision,

        parts: job.references.map(

          item => item.part

        )

      }

    );

    for (const reference of job.references) {

      assertCurrent(job);

      const anchor = await analyzePart(

        job,

        reference

      );

      job.anchors.push(anchor);

      emit(

        "mindspace:skill-part-mapped",

        clone(anchor)

      );

    }

    assertCurrent(job);

    const skillModule = getSkill();

    if (

      !skillModule ||

      typeof skillModule.play !== "function"

    ) {

      throw new Error(

        "技能渲染引擎尚未載入"

      );

    }

    job.status = "PLAYING";

    const skillId = skillModule.play(

      job.characterId,

      job.skill,

      job.provenance,

      job.anchors

    );

    if (!skillId) {

      throw new Error(

        "技能未成功建立或請求已重複"

      );

    }

    job.status = "COMPLETED";

    completedCount++;

    lastError = "";

    lastResult = {

      jobId: job.id,

      skillId: skillId,

      roleId: job.roleId,

      characterId: job.characterId,

      characterRevision:
        job.characterRevision,

      skill: clone(job.skill),

      provenance: clone(job.provenance),

      anchors: clone(job.anchors),

      completedAt: Date.now()

    };

    history.push(

      clone(lastResult)

    );

    while (

      history.length > CONFIG.MAX_HISTORY

    ) {

      history.shift();

    }

    emit(

      "mindspace:skill-position-ready",

      clone(lastResult)

    );

    console.info(

      "[Mindspace Skill Position] 技能已發動",

      lastResult

    );

  }


  /***********************************************
   * 12｜定位工作佇列
   ***********************************************/

  async function processQueue() {

    if (processing) {

      return;

    }

    processing = true;

    try {

      while (queue.length > 0) {

        const id = queue.shift();

        const job = jobs.get(id);

        if (!job) {

          continue;

        }

        try {

          await executeJob(job);

        } catch (error) {

          if (

            job.cancelled ||

            job.generation !== generation

          ) {

            job.status = "CANCELLED";

            cancelledCount++;

          } else {

            job.status = "FAILED";

            failedCount++;

            lastError = error.message;

            emit(

              "mindspace:skill-position-error",

              {

                jobId: job.id,

                characterId:
                  job.characterId,

                message: error.message

              }

            );

            console.warn(

              "[Mindspace Skill Position]",

              error.message

            );

          }

        } finally {

          job.characterImage = null;

          job.references.length = 0;

          jobs.delete(job.id);

        }

      }

    } finally {

      processing = false;

    }

  }


  /***********************************************
   * 13｜接收兒童完成部位指定事件
   ***********************************************/

  function receivePositions(event) {

    try {

      if (jobs.size >= CONFIG.MAX_JOBS) {

        throw new Error(

          "目前有太多技能正在定位"

        );

      }

      const detail = event.detail;

      const job = createJob(detail);

      for (const old of jobs.values()) {

        if (

          old.characterId ===
            job.characterId &&

          old.provenance.requestId ===
            job.provenance.requestId

        ) {

          return;

        }

        if (

          old.characterId ===
            job.characterId

        ) {

          old.cancelled = true;

        }

      }

      jobs.set(job.id, job);

      queue.push(job.id);

      processQueue();

    } catch (error) {

      failedCount++;

      lastError = error.message;

      emit(

        "mindspace:skill-position-error",

        {

          message: error.message

        }

      );

      console.warn(

        "[Mindspace Skill Position]",

        error.message

      );

    }

  }


  /***********************************************
   * 14｜取消指定角色的定位工作
   ***********************************************/

  function cancelCharacter(characterId) {

    let count = 0;

    for (const job of jobs.values()) {

      if (

        String(job.characterId) ===
          String(characterId) &&

        !job.cancelled

      ) {

        job.cancelled = true;

        count++;

      }

    }

    return count;

  }


  /***********************************************
   * 15｜停止技能時取消尚未完成的定位
   ***********************************************/

  function receiveCommand(event) {

    const detail = event.detail || {};

    const command = detail.command;

    if (

      !command ||

      command.intent !== "ABILITY" ||

      !command.skill ||

      command.skill.operation !== "STOP" ||

      detail.provider !== "OpenAI" ||

      !detail.responseId ||

      !detail.requestId

    ) {

      return;

    }

    const companion = getCompanion();

    if (!companion) {

      return;

    }

    const role = companion.getRoles().find(

      function(item) {

        return (

          String(item.id) ===
            String(detail.roleId)

        );

      }

    );

    if (!role || !role.characterId) {

      return;

    }

    const target = command.skill.targetSkill;

    for (const job of jobs.values()) {

      if (

        String(job.characterId) ===
          String(role.characterId) &&

        (

          !target ||

          job.skill.name === target

        )

      ) {

        job.cancelled = true;

      }

    }

  }


  /***********************************************
   * 16｜清除等待中的定位工作
   ***********************************************/

  function cancelAll() {

    generation++;

    for (const job of jobs.values()) {

      job.cancelled = true;

    }

  }


  function start() {

    enabled = true;

  }


  function stop() {

    enabled = false;

    cancelAll();

  }


  /***********************************************
   * 17｜診斷資料
   ***********************************************/

  function getStatus() {

    return {

      version: CONFIG.VERSION,

      enabled: enabled,

      processing: processing,

      pendingCount: jobs.size,

      queueCount: queue.length,

      completedCount: completedCount,

      failedCount: failedCount,

      cancelledCount: cancelledCount,

      lastError: lastError,

      lastResult: lastResult

        ? clone(lastResult)

        : null,

      jobs: Array.from(

        jobs.values()

      ).map(function(job) {

        return {

          id: job.id,

          characterId: job.characterId,

          characterRevision:
            job.characterRevision,

          status: job.status,

          cancelled: job.cancelled,

         completedParts:

  job.references.filter(

    function(reference) {

      return job.anchors.some(

        function(anchor) {

          return anchor.part === reference.part;

        }

      );

    }

  ).length,

totalParts:

  job.references.length

        };

      })

    };

  }


  function getHistory() {

    return clone(history);

  }


  /***********************************************
   * 18｜事件監聽
   ***********************************************/

  window.addEventListener(

    "mindspace:skill-position-completed",

    receivePositions

  );


  window.addEventListener(

    "mindspace:companion-command",

    receiveCommand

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


  document.addEventListener(

    "visibilitychange",

    function() {

      if (document.hidden) {

        cancelAll();

      }

    }

  );


  /***********************************************
   * 19｜公開模組
   ***********************************************/

  window.MindspaceSpatialSkillPosition = {

    version: CONFIG.VERSION,

    start: start,

    stop: stop,

    cancelAll: cancelAll,

    cancelCharacter: cancelCharacter,

    getHistory: getHistory,

    getStatus: getStatus

  };


  console.info(

    "[Mindspace Skill Position] V" +

    CONFIG.VERSION +

    " Ready"

  );

})();
