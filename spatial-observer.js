
"use strict";

/*************************************************
 * Mindspace Spatial Observer V1.4.0
 *
 * 自主觀察式陪玩
 *
 * 01 持續觀察實體積木
 * 02 穩定辨識後主動對話
 * 03 不等待固定回答
 * 04 沉默時自然延伸
 * 05 真實 OpenAI 自主引導
 * 06 多作品記憶
 * 07 避免過度打擾
 * 08 保留素材庫接口
 *************************************************/

(function () {

 
const CONFIG = {

  VERSION: "1.6.0",

  OBSERVE_INTERVAL: 250,
  STABLE_DURATION: 2000,

  MIN_CONFIDENCE: 0.45,
  MIN_ALPHA: 0.75,

  MAX_STABLE_SPEED: 0.045,
  MAX_POSITION_CHANGE: 0.025,
  MAX_SIZE_CHANGE: 0.18,

  LOST_GRACE: 10000,
  FRAME_TIMEOUT: 2500,
  MAX_RECORDS: 150,

  FIRST_GUIDE_DELAY: 15000,
  LONG_GUIDE_DELAY: 45000,
  ANCHOR_GUIDE_DELAY: 45000,

  QUESTION_INTERVAL: 3000,
  NAME_DELAY: 1500,
 ERROR_RETRY_DELAY: 30000,

VISION_MIN_INTERVAL: 20000,
VISION_REFRESH_INTERVAL: 90000,
VISION_RETRY_INTERVAL: 60000,

// 近期視覺觀察有效時間
VISION_MAX_AGE: 45000,

// 歷史視覺記憶保留時間
VISION_MEMORY_AGE: 120000,

VISION_MAX_SIZE: 960,
VISION_JPEG_QUALITY: 0.85,
VISION_SIZE_CHANGE: 0.18
};


  const records = new Map();

const visionState = {

  busy: false,

  lastAttemptAt: 0,

  lastSuccessAt: 0,

  requestCount: 0,

  successCount: 0,
  discardedCount: 0,

changedDuringRequestCount: 0,

lastDiscardReason: "",

lastResponseAt: 0,
  lastError: "",

  latest: null,

  previous: null,

  signature: null,

  sourceVideo: null,

  sourceStream: null,

  generation: 0

};

  const state = {
    running: false,
    timer: null,
    activeId: null,
    generation: 0,

    lastQuestionAt: 0,
    lastReplyAt: 0,
    lastSpeechAt: 0,
    lastSpeechEndAt: 0,
    lastGuideAttemptAt: 0,

    silenceCount: 0,
    guideCount: 0,
    discoveredCount: 0,
    namedCount: 0,

    guiding: false,
    lastError: "",

    trackerRunning: false,
    lastWorkerFrame: null,
    lastFrameAt: 0
  };

/***********************************************
 * OpenAI Vision 自動觀察模組 V1.0
 ***********************************************/

function resetVision() {

  visionState.generation++;

  visionState.latest = null;

  visionState.previous = null;

  visionState.signature = null;

  visionState.sourceVideo = null;

  visionState.sourceStream = null;

  visionState.lastSuccessAt = 0;

}


function getVisionVideo() {

  const video = document.getElementById("video");

  if (

    !video ||

    !video.srcObject ||

    video.readyState < 2 ||

    video.paused ||

    !video.videoWidth ||

    !video.videoHeight

  ) {

    return null;

  }

  const stream = video.srcObject;

  if (

    typeof stream.getVideoTracks !== "function" ||

    !stream.getVideoTracks().some(function(track) {

      return track.readyState === "live";

    })

  ) {

    return null;

  }

  return video;

}

function getVisionSignature() {

  return Array.from(records.values())

    .filter(function(record) {

      return record.visible;

    })

    .map(function(record) {

      return {

        id: record.id,

        bornAt: record.bornAt,

        width: record.width,

        height: record.height,

        stable: record.stable,

        moving:

          record.speed >

          CONFIG.MAX_STABLE_SPEED

      };

    })

    .sort(function(a, b) {

      return String(a.id).localeCompare(
        String(b.id)
      );

    });

}


function visionChanged(previous, current) {

  if (!previous) return true;

  if (previous.length !== current.length) {

    return true;

  }

  return current.some(function(item, index) {

    const old = previous[index];

    if (!old || old.id !== item.id) {

      return true;

    }

    const widthChange = Math.abs(

      item.width - old.width

    ) / Math.max(old.width, 0.001);

    const heightChange = Math.abs(

      item.height - old.height

    ) / Math.max(old.height, 0.001);

    return (

      widthChange >= CONFIG.VISION_SIZE_CHANGE ||

      heightChange >= CONFIG.VISION_SIZE_CHANGE

    );

  });

}

/***********************************************
 * V1.4｜視覺身分與診斷
 ***********************************************/

function sameVisionIdentities(previous, current) {

  if (

    !Array.isArray(previous) ||

    !Array.isArray(current) ||

    previous.length !== current.length

  ) {

    return false;

  }

  return current.every(function(item, index) {

    const old = previous[index];

    return Boolean(

      old &&

      String(old.id) === String(item.id) &&

      old.bornAt === item.bornAt

    );

  });

}


function discardVision(reason) {

  visionState.discardedCount++;

  visionState.lastDiscardReason = reason;

  console.warn(

    "[Mindspace Observer] Vision 未採用",

    reason

  );

}
function captureVisionImage(video) {

  const canvas = document.createElement("canvas");

  const scale = Math.min(

    1,

    CONFIG.VISION_MAX_SIZE /

    Math.max(video.videoWidth, video.videoHeight)

  );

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

    throw new Error("無法建立 Vision 畫布");

  }

  ctx.drawImage(

    video,

    0,

    0,

    canvas.width,

    canvas.height

  );

  const image = canvas.toDataURL(

    "image/jpeg",

    CONFIG.VISION_JPEG_QUALITY

  );

  canvas.width = 1;

  canvas.height = 1;

  return image;

}


/***********************************************
 * 精簡視覺記憶
 *
 * 不保存原始攝影機影像。
 * 不將 AI 猜測當成兒童確認的作品身分。
 ***********************************************/

function compactVisionObservation(observation) {

  const data = observation || {};

  function text(value, limit) {

    return typeof value === "string"

      ? value.slice(0, limit)

      : "";

  }

  function list(value, count, limit) {

    return Array.isArray(value)

      ? value.slice(0, count).map(function(item) {

          return text(item, limit);

        }).filter(Boolean)

      : [];

  }

  return {

    sceneSummary: text(data.sceneSummary, 180),

    hasCreation: data.hasCreation === true,

    creations: Array.isArray(data.creations)

      ? data.creations.slice(0, 4).map(function(item) {

          return {

            description: text(item.description, 120),

            colors: list(item.colors, 6, 15),

            shape: text(item.shape, 80),

            structure: text(item.structure, 80),

            uncertainty: text(item.uncertainty, 60)

          };

        })

      : [],

    changes: list(data.changes, 3, 80),

    suggestedQuestion: text(

      data.suggestedQuestion,

      100

    ),

    observationLimit: text(

      data.observationLimit,

      120

    )

  };

}


/***********************************************
 * 取得有效視覺記憶
 ***********************************************/

/***********************************************
 * V1.4｜近期觀察與歷史視覺記憶
 ***********************************************/

function getVisionContext() {

  const latest = visionState.latest;

  const video = getVisionVideo();

  const ai = getAI();

  const voice = getVoice();

  if (

    !state.running ||

    !latest ||

    !video ||

    !ai ||

    !ai.isAuthorized() ||

    !voice ||

    !voice.getStatus().enabled ||

    document.hidden ||

    video.srcObject !== visionState.sourceStream

  ) {

    return null;

  }

  const age = Date.now() - latest.capturedAt;

  if (

    age < 0 ||

    age > CONFIG.VISION_MEMORY_AGE

  ) {

    return null;

  }

  const current = getVisionSignature();

  const sameIdentities = sameVisionIdentities(

    latest.signature,

    current

  );

  const geometryChanged = visionChanged(

    latest.signature,

    current

  );

  const recent = Boolean(

    state.trackerRunning &&

    current.length > 0 &&

    sameIdentities &&

    !geometryChanged &&

    !latest.changedDuringRequest &&

    age <= CONFIG.VISION_MAX_AGE

  );

  const currentIds = current.map(function(item) {

    return String(item.id);

  });

  const observedIds = latest.signature.map(

    function(item) {

      return String(item.id);

    }

  );

  const memoryStatus = recent

    ? "RECENT_OBSERVATION"

    : "HISTORICAL_OBSERVATION";

  return {

    provider: "OpenAI",

    model: latest.model,

    capturedAt: latest.capturedAt,

    receivedAt: latest.receivedAt,

    ageSeconds: Math.round(age / 1000),

    responseId: latest.responseId,

    requestId: latest.requestId,

    memoryStatus: memoryStatus,

    isRecent: recent,

    isLive: false,

    sameIdentities: sameIdentities,

    geometryChanged: geometryChanged,

    changedDuringRequest:

      Boolean(latest.changedDuringRequest),

    observedTrackIds: observedIds,

    currentTrackIds: currentIds,

    currentVisibleCount: current.length,

    observation: clone(latest.observation),

    scope:

      "真實 OpenAI 桌面影像觀察，尚未精準配對個別作品部位",

    instruction: recent

      ? "這是近期攝影機觀察，可以自然描述觀察到的顏色、形狀與結構，但不是即時影像。"

      : "這是先前的真實攝影機觀察，只能作為歷史記憶。請使用剛才看到、之前看到等說法，不得假設現在仍然相同，也不得據此選擇其他作品或確認部位座標。"

  };

}

/***********************************************
 * 真實 OpenAI Vision 自動請求
 ***********************************************/

/***********************************************
 * V1.4｜真實 OpenAI 持續視覺觀察
 ***********************************************/
/***********************************************
 * STEP 3.7｜兒童主動創作優先
 ***********************************************/

function hasActiveCreationJobs() {

  const modules = [

    window.MindspaceSpatialCharacterAI,

    window.MindspaceSpatialEnvironment,

    window.MindspaceSpatialAttachmentAI,

    window.MindspaceSpatialEnvironmentLayout

  ];

  return modules.some(function(module) {

    if (

      !module ||

      typeof module.getStatus !== "function"

    ) {

      return false;

    }

    const status = module.getStatus();

    return Boolean(

      status &&

      (

        status.running ||

        status.activeJob ||

        Number(status.queueLength || 0) > 0

      )

    );

  });

}

function autonomousAIAllowed(channel) {

  const ai = getAI();

  if (

    !ai ||

    !ai.isAuthorized()

  ) {

    return false;

  }

  if (hasActiveCreationJobs()) {

    return false;

  }

  const status = ai.getImaginationStatus();

  if (

    status.textQuotaBlocked ||

    status.textBusy ||

    status.imageBusy ||

    status.visionBusy

  ) {

    return false;

  }

  if (

    channel === "vision" &&

    status.visionQuotaBlocked

  ) {

    return false;

  }

  const voice = getVoice();

  if (voice) {

    const voiceStatus = voice.getStatus();

    if (

      voiceStatus.thinking ||

      voiceStatus.speaking ||

      Number(voiceStatus.queuedSpeech || 0) > 0

    ) {

      return false;

    }

  }

  return true;

}
async function observeVisionAutomatically() {
 if (!autonomousAIAllowed("vision")) {

  return;

}
/***********************************************
 * STEP 2.3.4
 *
 * 兒童主動創作優先於自主視覺觀察。
 * 等待生成完成後，自動恢復原本的觀察。
 ***********************************************/

const attachmentAI =

  window.MindspaceSpatialAttachmentAI;

if (

  attachmentAI &&

  typeof attachmentAI.getStatus === "function"

) {

  const attachmentStatus =

    attachmentAI.getStatus();

  if (

    attachmentStatus.running ||

    attachmentStatus.queueLength > 0

  ) {

    return;

  }

}
  const ai = getAI();

  const voice = getVoice();

  const companion = getCompanion();

  if (

    !state.running ||

    !state.trackerRunning ||

    document.hidden ||

    !ai ||

    !voice ||

    !companion ||

    !ai.isAuthorized() ||

    typeof ai.observeVision !== "function"

  ) {

    return;

  }

  const voiceStatus = voice.getStatus();

  const companionStatus = companion.getStatus();

  if (

    !voiceStatus.enabled ||

    !companionStatus.enabled ||

    companionStatus.quietMode

  ) {

    return;

  }

  const video = getVisionVideo();

  if (!video) return;

  // 攝影機更換時，清除舊來源的視覺記憶。

  if (

    visionState.sourceStream !== video.srcObject

  ) {

    resetVision();

    visionState.sourceVideo = video;

    visionState.sourceStream = video.srcObject;

  }

  if (

    visionState.busy ||

    ai.getImaginationStatus().visionBusy

  ) {

    return;

  }

  const now = Date.now();

  const signature = getVisionSignature();

  // 沒有可見作品時暫停請求，
  // 但不立即清除之前的視覺記憶。

  if (!signature.length) {

    return;

  }

  const changed =

    !sameVisionIdentities(

      visionState.signature,

      signature

    ) ||

    visionChanged(

      visionState.signature,

      signature

    );

  const refreshDue = (

    now - visionState.lastSuccessAt >=

    CONFIG.VISION_REFRESH_INTERVAL

  );

  const interval = visionState.lastError

    ? CONFIG.VISION_RETRY_INTERVAL

    : CONFIG.VISION_MIN_INTERVAL;

  if (

    now - visionState.lastAttemptAt < interval

  ) {

    return;

  }

  if (

    !changed &&

    !refreshDue &&

    visionState.latest &&

    !visionState.latest.changedDuringRequest

  ) {

    return;

  }

  const generation = visionState.generation;

  const observerGeneration = state.generation;

  const sourceStream = video.srcObject;

  const previous = visionState.latest;

  visionState.busy = true;

  visionState.lastAttemptAt = now;

  visionState.requestCount++;

  visionState.lastError = "";

  try {

    const image = captureVisionImage(video);

    const result = await ai.observeVision(

      image,

      {

        event: changed

          ? "CREATION_CHANGED"

          : "PERIODIC_OBSERVATION",

        tracking: signature.slice(0, 8),

        previousObservation:

          previous &&

          now - previous.capturedAt <=

            CONFIG.VISION_MEMORY_AGE

            ? previous.observation

            : null,

        instruction:

          "請觀察這張攝影機影像中的實體積木作品。描述實際看見的顏色、外型、結構與排列。兒童可能正在移動、拆解或拼接積木，不要求作品靜止。前一次觀察僅供比較，不代表目前仍相同。忽略人物與私人資訊，不替兒童決定作品身分。"

      }

    );

    visionState.lastResponseAt = Date.now();

    // 驗證真實 OpenAI 回應。

    if (

      !result ||

      result.success !== true ||

      result.provider !== "OpenAI" ||

      !(result.responseId || result.requestId) ||

      !result.observation

    ) {

      throw new Error(

        "未取得有效的 OpenAI Vision 回應"

      );

    }

    // 以下情況必須拒絕舊來源資料。

    if (

      generation !== visionState.generation ||

      observerGeneration !== state.generation

    ) {

      discardVision("SESSION_CHANGED");

      return;

    }

    if (

      !state.running ||

      document.hidden ||

      !ai.isAuthorized() ||

      !voice.getStatus().enabled ||

      companion.getStatus().quietMode

    ) {

      discardVision("OBSERVATION_STOPPED");

      return;

    }

    const currentVideo = getVisionVideo();

    if (

      !currentVideo ||

      currentVideo.srcObject !== sourceStream

    ) {

      discardVision("CAMERA_SOURCE_CHANGED");

      return;

    }

    const receivedAt = Date.now();

    if (

      receivedAt - now >

      CONFIG.VISION_MEMORY_AGE

    ) {

      discardVision("RESPONSE_TOO_OLD");

      return;

    }

    const currentSignature = getVisionSignature();

    const changedDuringRequest = Boolean(

      !state.trackerRunning ||

      !sameVisionIdentities(

        signature,

        currentSignature

      ) ||

      visionChanged(

        signature,

        currentSignature

      )

    );

    // 即使作品在 API 辨識期間移動，
    // 仍保留這次真實觀察，
    // 但標記為歷史資料。

    if (changedDuringRequest) {

      visionState.changedDuringRequestCount++;

    }

    visionState.previous = previous;

    visionState.latest = {

      capturedAt: now,

      receivedAt: receivedAt,

      responseId: result.responseId,

      requestId: result.requestId,

      model: result.model,

      signature: signature,

      changedDuringRequest:

        changedDuringRequest,

      observation: compactVisionObservation(

        result.observation

      )

    };

    visionState.signature = signature;

    visionState.lastSuccessAt = receivedAt;

    visionState.successCount++;

    visionState.lastError = "";

    visionState.lastDiscardReason = "";

    emit(

      "mindspace:observer-vision-updated",

      {

        provider: "OpenAI",

        responseId: result.responseId,

        requestId: result.requestId,

        changedDuringRequest:

          changedDuringRequest,

        observation: clone(

          visionState.latest.observation

        )

      }

    );

    console.info(

      "[Mindspace Observer] V1.4 真實 Vision 觀察已保存",

      {

        successCount:

          visionState.successCount,

        changedDuringRequest:

          changedDuringRequest,

        observation:

          visionState.latest.observation

      }

    );

  } catch (error) {

    visionState.lastError = String(

      error.message || error

    );

    console.warn(

      "[Mindspace Observer Vision]",

      visionState.lastError

    );

  } finally {

    visionState.busy = false;

  }

}

  /***********************************************
   * 作品觀察資料
   ***********************************************/
function getTracker() {
  return window.MindspaceSpatialTracker || null;
}

function getCompanion() {
  return window.MindspaceSpatialCompanion || null;
}

function getVoice() {
  return window.MindspaceSpatialVoice || null;
}

function getAI() {
  return window.MindspaceSpatialAI || null;
}

function emit(name, detail) {

  window.dispatchEvent(
    new CustomEvent(name, {
      detail: detail || {}
    })
  );

}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
  function createRecord(track, now) {

    const id = String(track.id);

    const record = {

      id: id,
      trackId: id,
      bornAt: track.bornAt,

      name: "",
      kind: "UNKNOWN",
      description: "",

      firstSeen: now,
      lastSeen: now,

      stableSince: 0,
      stable: false,
      visible: true,

      status: "observing",

      askedDescription: false,
      askedName: false,
      named: false,

      x: track.x,
      y: track.y,
      width: track.width,
      height: track.height,
      speed: track.speed,
      confidence: track.confidence,

      attachments: [],
      abilities: [],
      environment: [],
      story: [],

      asset: {
        captured: false,
        saved: false,
        assetId: null
      },

      progress: {
        character: false,
        environment: false,
        story: false
      }
    };

    records.set(id, record);

    emit("mindspace:observer-discovered", {
      roleId: id,
      record: clone(record)
    });

    return record;
  }

  /***********************************************
   * 有效追蹤判斷
   ***********************************************/

  function validTrack(track) {

    if (!track || track.id == null) {
      return false;
    }

    return Boolean(
      track.visible &&
      track.state === "detected" &&
      Number.isFinite(track.x) &&
      Number.isFinite(track.y) &&
      Number.isFinite(track.width) &&
      Number.isFinite(track.height) &&
      Number.isFinite(track.speed) &&
      track.width > 0 &&
      track.height > 0 &&
      track.confidence >= CONFIG.MIN_CONFIDENCE &&
      track.alpha >= CONFIG.MIN_ALPHA
    );
  }

  /***********************************************
   * 更新實體作品狀態
   ***********************************************/

  function updateRecord(record, track, now) {

    const movement = Math.hypot(
      track.x - record.x,
      track.y - record.y
    );

    const widthChange = Math.abs(
      track.width - record.width
    ) / Math.max(record.width, 0.001);

    const heightChange = Math.abs(
      track.height - record.height
    ) / Math.max(record.height, 0.001);

    const stableNow = (
      track.speed <= CONFIG.MAX_STABLE_SPEED &&
      movement <= CONFIG.MAX_POSITION_CHANGE &&
      widthChange <= CONFIG.MAX_SIZE_CHANGE &&
      heightChange <= CONFIG.MAX_SIZE_CHANGE
    );

    if (stableNow) {

      if (!record.stableSince) {
        record.stableSince = now;
      }

      record.stable = (
        now - record.stableSince >=
        CONFIG.STABLE_DURATION
      );

    } else {

      record.stableSince = 0;
      record.stable = false;
    }

    record.visible = true;
    record.lastSeen = now;

    record.x = track.x;
    record.y = track.y;
    record.width = track.width;
    record.height = track.height;
    record.speed = track.speed;
    record.confidence = track.confidence;

    if (record.named) {

      record.status = "named";

    } else if (!record.askedDescription) {

      record.status = record.stable
        ? "ready"
        : "observing";

    } else if (record.status === "absent") {

      record.status = "observing";
    }
  }

  /***********************************************
   * 作品暫時離開畫面
   ***********************************************/

  function updateMissing(seen, now) {

    records.forEach(function (record) {

      if (seen.has(record.id)) return;

      record.visible = false;
      record.stable = false;
      record.stableSince = 0;

      if (
        now - record.lastSeen >
        CONFIG.LOST_GRACE
      ) {

        if (record.status !== "absent") {

          record.status = "absent";

          emit("mindspace:observer-role-absent", {
            roleId: record.id
          });
        }
      }
    });
  }

  /***********************************************
   * 同步角色記憶
   ***********************************************/

  function syncRoles() {

    const companion = getCompanion();

    if (!companion) return;

    const roles = companion.getRoles();

    roles.forEach(function (role) {

      const record = records.get(String(role.id));

      if (!record) return;

      record.kind = role.kind || "UNKNOWN";
      record.description = role.description || "";

      record.attachments = clone(
        role.attachments || []
      );

      record.abilities = clone(
        role.abilities || []
      );

      record.environment = clone(
        role.environment || []
      );

      record.story = clone(
        role.story || []
      );

      if (role.progress) {

        record.progress.character = Boolean(
          role.progress.identity ||
          role.progress.appearance ||
          role.progress.ability
        );

        record.progress.environment =
          Boolean(role.progress.environment);

        record.progress.story =
          Boolean(role.progress.story);
      }

      if (
        role.name &&
        role.progress &&
        role.progress.name
      ) {

        record.name = role.name;

        if (!record.named) {

          record.named = true;
          record.status = "named";

          state.namedCount++;

          emit("mindspace:observer-role-named", {
            roleId: record.id,
            record: clone(record)
          });

          console.info(
            "[Mindspace Observer] 作品命名完成",
            record.name
          );

          // 預留後續素材庫自動擷取事件。
          // 目前尚未執行實際儲存。

          emit(
            "mindspace:observer-capture-request",
            {
              roleId: record.id,
              name: record.name,
              visible: record.visible,

              bounds: {
                x: record.x,
                y: record.y,
                width: record.width,
                height: record.height
              }
            }
          );
        }
      }
    });
  }

  /***********************************************
   * 判斷是否適合開口
   ***********************************************/
function canGuide() {

  if (!autonomousAIAllowed("text")) {

    return false;

  }

  const voice = getVoice();
  const companion = getCompanion();
  const ai = getAI();

  if (

    !state.running ||

    !voice ||

    !companion ||

    !ai ||

    document.hidden ||

    !ai.isAuthorized()

  ) {

    return false;

  }

  const v = voice.getStatus();
  const c = companion.getStatus();

  if (

    !v.enabled ||

    v.speaking ||

    v.thinking ||

    v.queuedSpeech > 0 ||

    !c.enabled ||

    c.busy ||

    c.guiding ||

    c.quietMode ||

    state.guiding

  ) {

    return false;

  }

  // 不再要求 listening 必須為 true。
  // 瀏覽器暫時重新啟動收音時，
  // 不應造成自主陪玩永久停止。

  if (

    c.openai &&

    c.openai.textBusy

  ) {

    return false;

  }

  const now = Date.now();

  const lastActivity = Math.max(

    state.lastReplyAt,

    state.lastSpeechAt,

    state.lastSpeechEndAt

  );

  if (

    now - lastActivity <

    CONFIG.NAME_DELAY

  ) {

    return false;

  }

  return true;

}

  /***********************************************
   * 尋找新的穩定作品
   ***********************************************/

  function findCandidate() {

    const candidates = Array.from(
      records.values()
    ).filter(function (record) {

      return (
        record.visible &&
        record.stable &&
        !record.askedDescription
      );
    });

    candidates.sort(function (a, b) {
      return a.firstSeen - b.firstSeen;
    });

    return candidates[0] || null;
  }

  /***********************************************
   * 自動開啟新作品對話
   ***********************************************/

  function guideNewCreation() {

    if (!canGuide()) return false;

    const companion = getCompanion();
    const status = companion.getStatus();
    /***********************************************
 * 已鎖定角色時，不自動切換新作品。
 ***********************************************/

if (

  typeof companion.isConversationLocked ===

    "function" &&

  companion.isConversationLocked()

) {

  return false;

}
    const now = Date.now();

    const active = records.get(state.activeId);

    // 有正在進行的定位問題時，
    // 給兒童足夠時間用手指出位置。

    if (
      active &&
      active.visible &&
      status.pending &&
      status.pending.type === "ANCHOR"
    ) {
      return false;
    }

    const lastActivity = Math.max(
      state.lastQuestionAt,
      state.lastReplyAt,
      state.lastSpeechAt,
      state.lastSpeechEndAt
    );

    if (
      active &&
      active.visible &&
      now - lastActivity <
      CONFIG.FIRST_GUIDE_DELAY
    ) {
      return false;
    }

    if (
      now - state.lastQuestionAt <
      CONFIG.QUESTION_INTERVAL
    ) {
      return false;
    }

    const candidate = findCandidate();

    if (!candidate) return false;

    companion.clearPending("new-visible-creation");

    const existingRole = companion.getRoles()
      .some(function (role) {
        return role.id === candidate.id;
      });

    if (existingRole) {

      if (!companion.selectRole(candidate.id)) {
        return false;
      }

    } else {

    companion.onNewCreation(candidate.id, {

  kind: "UNKNOWN",

  description: "",

  silent: true

});
    }

    const updated = companion.getStatus();

    if (
      String(updated.activeRoleId) !== candidate.id
    ) {
      return false;
    }

    candidate.askedDescription = true;
    candidate.status = "waiting-description";

   state.activeId = candidate.id;

state.lastQuestionAt = 0;

state.discoveredCount++;

state.silenceCount = 0;

state.lastGuideAttemptAt = 0;

    emit("mindspace:observer-active-role", {
      roleId: candidate.id,
      record: clone(candidate)
    });

    console.info(
      "[Mindspace Observer] 發現實體作品",
      candidate.id
    );

    return true;
  }

  /***********************************************
   * 已有作品描述時，自然詢問名稱
   *
   * 不把命名當成必要關卡。
   ***********************************************/

  function guideName() {

    if (!canGuide()) return false;

    const record = records.get(state.activeId);

    if (
      !record ||
      !record.visible ||
      !record.description ||
      record.named ||
      record.askedName
    ) {
      return false;
    }

    const companion = getCompanion();
    const status = companion.getStatus();

    if (
      status.pending ||
      String(status.activeRoleId) !== record.id
    ) {
      return false;
    }

    const now = Date.now();

    // 避免 AI 剛問完問題又立刻追問名稱。

    const lastActivity = Math.max(
      state.lastReplyAt,
      state.lastSpeechEndAt,
      state.lastSpeechAt
    );

    if (
      now - lastActivity <
      CONFIG.FIRST_GUIDE_DELAY
    ) {
      return false;
    }

    const role = companion.getRoles()
      .find(function (item) {
        return item.id === record.id;
      });

    if (
      role &&
      role.guidance &&
      role.guidance.topics.includes("name")
    ) {

      record.askedName = true;
      return false;
    }

    const result = companion.askName();

    if (!result) return false;

    record.askedName = true;
    record.status = "waiting-name";

    state.lastQuestionAt = now;

    return true;
  }

  /***********************************************
   * 沒有回答時，自主延伸下一句
   ***********************************************/

async function guideSilence() {

  if (!canGuide()) return;

  // 同一段沉默期間最多主動引導兩次。
  // 兒童重新說話或切換創作對象後，
  // 由既有事件恢復引導次數。

  if (state.silenceCount >= 2) {

    return;

  }
  const companion = getCompanion();

  const status = companion.getStatus();
/***********************************************
 * 以 Companion 的鎖定角色為準。
 ***********************************************/

if (

  status.activeRoleId !== null &&

  status.activeRoleId !== undefined

) {

  state.activeId =

    String(status.activeRoleId);

}
  const now = Date.now();

  const active = records.get(state.activeId);

  const visibleRecords = Array.from(

    records.values()

  ).filter(function (record) {

    return record.visible;

  });

  // 目前作品已經離開畫面，
// 同時解除 Companion 與 Observer 的選定狀態。

if (active && !active.visible) {

  if (!companion.clearActiveRole()) {

    return;

  }

  state.activeId = null;

}
  const record = records.get(state.activeId);

  const lastActivity = Math.max(

    state.lastQuestionAt,

    state.lastReplyAt,

    state.lastSpeechAt,

    state.lastSpeechEndAt

  );

  let delay = state.silenceCount < 2

    ? CONFIG.FIRST_GUIDE_DELAY

    : CONFIG.LONG_GUIDE_DELAY;

  if (

    status.pending &&

    status.pending.type === "ANCHOR"

  ) {

    delay = Math.max(

      delay,

      CONFIG.ANCHOR_GUIDE_DELAY

    );

  }

  if (now - lastActivity < delay) {

    return;

  }

  if (

    now - state.lastGuideAttemptAt <

    CONFIG.ERROR_RETRY_DELAY

  ) {

    return;

  }

  const generation = state.generation;

  state.guiding = true;

  state.lastGuideAttemptAt = now;

  try {
const vision = getVisionContext();
    const observation = {

      event: visibleRecords.length

        ? "CREATION_OBSERVATION"

        : "WAITING_FOR_CREATION",

      cameraRunning: state.trackerRunning,

      visibleCreationCount: visibleRecords.length,

      stableCreationCount: visibleRecords.filter(

        function (item) {

          return item.stable;

        }

      ).length,

      activeCreation: record ? {

        roleId: record.id,

        name: record.name,

        kind: record.kind,

        description: record.description,

        stable: record.stable,

        visible: record.visible,

        speed: record.speed,

        moving:

          record.speed >

          CONFIG.MAX_STABLE_SPEED,

        observedForSeconds: Math.round(

          (now - record.firstSeen) / 1000

        ),

        bounds: {

          x: record.x,

          y: record.y,

          width: record.width,

          height: record.height

        }

      } : null,

      creations: visibleRecords

        .slice(0, 8)

        .map(function (item) {

          return {

            id: item.id,

            name: item.name,

            stable: item.stable,

            moving:

              item.speed >

              CONFIG.MAX_STABLE_SPEED,

            width: item.width,

            height: item.height

          };

        }),

      silenceCount: state.silenceCount,

         vision: vision,

      observationLimit: vision
        ? (
            vision.isRecent
              ? "具有近期真實 OpenAI Vision 觀察，可以描述觀察到的積木顏色、形狀與結構，但不可假裝知道精準部位座標。"
              : "具有先前真實 OpenAI Vision 觀察，僅可作為歷史記憶，不可假設現在畫面仍相同。"
          )
        : "目前只有追蹤資訊，不能確認實際造型或顏色。"

    };

    const result = await companion.guide(

      observation

    );

    if (

      generation !== state.generation ||

      !state.running

    ) {

      return;

    }

    if (result && result.autonomous) {

      state.guideCount++;

      state.silenceCount++;

      state.lastQuestionAt = Date.now();

      console.info(

        "[Mindspace Observer] AI 自主陪玩",

        {

          cameraRunning:

            state.trackerRunning,

          visibleCreations:

            visibleRecords.length,

          responseId:

            result.responseId,

          requestId:

            result.requestId

        }

      );

    }

  } catch (error) {

    state.lastError = error.message;

    console.warn(

      "[Mindspace Observer]",

      error

    );

  } finally {

    state.guiding = false;

  }

}

  /***********************************************
   * 已有作品重新進入視野
   ***********************************************/

  function restoreVisibleRole() {

    const companion = getCompanion();
if (

  typeof companion.isConversationLocked ===

    "function" &&

  companion.isConversationLocked()

) {

  return;

}
    const active = records.get(state.activeId);

    if (active && active.visible) {
      return;
    }

    if (!canGuide()) return;

    if (
      active &&
      Date.now() - active.lastSeen <
      CONFIG.LOST_GRACE
    ) {
      return;
    }

    const candidates = Array.from(
      records.values()
    ).filter(function (record) {

      return (
        record.visible &&
        record.stable &&
        record.askedDescription
      );
    });

    if (!candidates.length) return;

    const candidate = candidates[0];

    companion.clearPending("restore-visible-role");

    if (companion.selectRole(candidate.id)) {

      state.activeId = candidate.id;
      state.lastQuestionAt = Date.now();
    }
  }

  /***********************************************
   * 持續觀察鏡頭
   ***********************************************/

  
function observe() {

  if (!state.running || document.hidden) {

    return;

  }

  const tracker = getTracker();

  const companion = getCompanion();

  const voice = getVoice();

  if (!tracker || !companion || !voice) {

    return;

  }

  const trackerStatus = tracker.getStatus();

  const now = Date.now();

  if (!trackerStatus.running) {

    state.trackerRunning = false;

    if (visionState.sourceStream) {

      resetVision();

    }

    updateMissing(new Set(), now);

    guideSilence();

    return;

  }

  if (

    trackerStatus.lastWorkerFrame !==

    state.lastWorkerFrame

  ) {

    state.lastWorkerFrame =

      trackerStatus.lastWorkerFrame;

    state.lastFrameAt = now;

  }

  if (

    now - state.lastFrameAt >

    CONFIG.FRAME_TIMEOUT

  ) {

    state.trackerRunning = false;

    updateMissing(new Set(), now);

    guideSilence();

    return;

  }

  state.trackerRunning = true;

  const tracks = tracker.getTracks();

  const seen = new Set();

  tracks.forEach(function(track) {

    if (!validTrack(track)) return;

    const id = String(track.id);

    seen.add(id);

    let record = records.get(id);

    if (!record) {

      if (records.size >= CONFIG.MAX_RECORDS) {

        return;

      }

      record = createRecord(track, now);

    }

    updateRecord(record, track, now);

  });

  updateMissing(seen, now);

  syncRoles();

  // Vision 非同步運作，不阻擋追蹤。

  observeVisionAutomatically();

  if (!canGuide()) return;

  const active = records.get(state.activeId);

  // 短暫遮擋時先保留原本作品記憶。

  if (

    active &&

    !active.visible &&

    now - active.lastSeen < CONFIG.LOST_GRACE

  ) {

    return;

  }

  // 避免同一輪重複呼叫 guideNewCreation。

  const newCreation = guideNewCreation();

  if (!newCreation) {

    restoreVisibleRole();

  }

  // 新作品正在進行第一次 Vision 分析時，
  // 稍微等待視覺結果，但不永久阻擋陪玩。

  if (

    visionState.busy &&

    !getVisionContext() &&

    now - visionState.lastAttemptAt < 12000

  ) {

    return;

  }

  guideSilence();

}

  /***********************************************
   * 接收兒童創作指令
   ***********************************************/

  window.addEventListener(
    "mindspace:companion-command",
    function (event) {

      const detail = event.detail;

      if (!detail || !detail.command) return;

      const record = records.get(
        String(detail.roleId)
      );

      if (!record) return;

      const command = detail.command;

      if (
        command.intent === "CHARACTER" &&
        command.description
      ) {

        record.description =
          command.description;

        record.kind = "CHARACTER";
      }

      if (command.intent === "ABILITY") {

        emit(
          "mindspace:observer-ability-request",
          {
            roleId: record.id,
            command: clone(command)
          }
        );
      }

      if (command.intent === "ENVIRONMENT") {

        record.progress.environment = true;
      }

      if (command.intent === "STORY") {

        record.progress.story = true;
      }

      syncRoles();
    }
  );

  /***********************************************
   * 語音時間記錄
   ***********************************************/

  window.addEventListener(
    "mindspace:companion-reply",
    function () {

      state.lastReplyAt = Date.now();
    }
  );

  window.addEventListener(
    "mindspace:voice-transcript",
    function () {

      state.lastSpeechAt = Date.now();

      state.silenceCount = 0;
    }
  );

  window.addEventListener(
    "mindspace:voice-speaking-end",
    function () {

      state.lastSpeechEndAt = Date.now();
    }
  );

  window.addEventListener(
    "mindspace:companion-role-updated",
    syncRoles
  );

  window.addEventListener(
    "mindspace:companion-role-named",
    syncRoles
  );

  window.addEventListener(
    "mindspace:companion-guidance-resumed",
    function () {

      state.silenceCount = 0;
      state.lastQuestionAt = Date.now();
    }
  );

  /***********************************************
   * 啟動與停止
   ***********************************************/

  function start() {

    if (state.running) return true;

    state.running = true;
    state.generation++;

    state.silenceCount = 0;

    state.lastWorkerFrame = null;
    state.lastFrameAt = 0;

    state.lastGuideAttemptAt = 0;

    state.timer = setInterval(
      function () {

        try {

          observe();

        } catch (error) {

          state.lastError = error.message;

          console.error(
            "[Mindspace Observer]",
            error
          );

          stop();
        }
      },
      CONFIG.OBSERVE_INTERVAL
    );

    console.info(
      "[Mindspace Observer] V1.4 自主觀察已啟動"
    );

    return true;
  }

  function stop() {

    state.running = false;
    state.generation++;
resetVision();
    if (state.timer !== null) {

      clearInterval(state.timer);

      state.timer = null;
    }
  }

  /***********************************************
   * 診斷資訊
   ***********************************************/

  function getStatus() {

    const companion = getCompanion();

    const status = companion
      ? companion.getStatus()
      : {};

    return {
      version: CONFIG.VERSION,

      running: state.running,
      trackerRunning: state.trackerRunning,

      activeId: state.activeId,

      recordCount: records.size,

      discoveredCount: state.discoveredCount,
      namedCount: state.namedCount,

      guiding: state.guiding,
      quietMode: Boolean(status.quietMode),

      guideCount: state.guideCount,
      silenceCount: state.silenceCount,

      stableCount: Array.from(
        records.values()
      ).filter(function (record) {

        return record.visible && record.stable;

      }).length,

     lastError: state.lastError,

vision: {

  busy: visionState.busy,

  requestCount:

    visionState.requestCount,

  successCount:

    visionState.successCount,

  discardedCount:

    visionState.discardedCount,

  changedDuringRequestCount:

    visionState.changedDuringRequestCount,

  lastSuccessAt:

    visionState.lastSuccessAt,

  lastResponseAt:

    visionState.lastResponseAt,

  lastError:

    visionState.lastError,

  lastDiscardReason:

    visionState.lastDiscardReason,

  hasValidObservation:

    Boolean(getVisionContext()),

  memoryStatus:

    getVisionContext()

      ? getVisionContext().memoryStatus

      : "NO_OBSERVATION",

          hasRecentObservation: Boolean(
          getVisionContext() &&
          getVisionContext().isRecent
        )

      }

    };

  }
 function getRecords() {

  return clone(
    Array.from(records.values())
  );

}

function getActiveRecord() {

  const record = records.get(state.activeId);

  return record ? clone(record) : null;

}
  /***********************************************
   * 生命週期
   ***********************************************/

  window.addEventListener(
    "mindspace:voice-start",
    start
  );

  window.addEventListener(
    "mindspace:voice-stop",
    stop
  );

  window.addEventListener(
    "pagehide",
    stop
  );

  window.addEventListener(
    "mindspace:spatial-ai-auth-changed",
    function (event) {

      if (
        event.detail &&
        event.detail.authorized === false
      ) {

        stop();
      }
    }
  );

/***********************************************
 * 公開接口
 ***********************************************/


window.MindspaceSpatialObserver = {

  version: CONFIG.VERSION,

  start: start,

  stop: stop,

  getStatus: getStatus,

  getRecords: getRecords,

  getActiveRecord: getActiveRecord,

  getVisionContext: getVisionContext

};

console.info(

  "[Mindspace Observer] V" +
  CONFIG.VERSION +
  " Ready"

);

})();
