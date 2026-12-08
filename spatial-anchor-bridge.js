/*************************************************
 * Mindspace Spatial Anchor Bridge V1.0.0
 *
 * STEP 2.1.3
 *
 * 語音與指尖定位整合
 * 不呼叫圖片生成 API
 * 不顯示任何定位圖形
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialAnchorBridge) return;

const CONFIG = {

  VERSION: "1.3.1",

  INTERVAL: 100,

  HISTORY_AGE: 15000,

  MAX_HISTORY: 40,

  REQUEST_TIMEOUT: 300000,

  MAX_POSITION_DIFFERENCE: 0.18

};

  let request = null;
  let history = [];
  let speechSnapshot = null;
  let timer = null;
/***********************************************
 * V1.3.0｜技能自動確認狀態
 ***********************************************/

let autoConfirming = false;

let autoConfirmedCount = 0;

let lastAutoConfirmedAt = 0;

let lastAutoAttemptAt = 0;
  const state = {
    enabled: true,
    confirmedCount: 0,
    rejectedCount: 0,
    lastConfirmed: null,
    lastReason: "",
    lastError: ""
  };

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function getCompanion() {
    return window.MindspaceSpatialCompanion;
  }

  function getAnchorModule() {
    return window.MindspaceSpatialAnchor;
  }

  function authorized() {
    const ai = window.MindspaceSpatialAI;

    return Boolean(
      ai &&
      ai.isAuthorized()
    );
  }

  function emit(name, detail) {
    window.dispatchEvent(
      new CustomEvent(name, {
        detail: detail
      })
    );
  }

  function clear(reason) {
    request = null;
    history = [];
    speechSnapshot = null;
    state.lastReason = reason || "CLEARED";
  }

  function getPending() {

    const companion = getCompanion();

    if (!companion) return null;

    const status = companion.getStatus();

    if (
      !status.enabled ||
      !status.pending ||
      status.pending.type !== "ANCHOR" ||
      String(status.activeRoleId) !==
        String(status.pending.roleId)
    ) {
      return null;
    }

    return status.pending;
  }

  function requestMatches(pending) {

    return Boolean(
      request &&
      pending &&
      String(request.roleId) ===
        String(pending.roleId) &&
      request.createdAt === pending.createdAt &&
      request.part === pending.part
    );
  }

  function onRequest(event) {

    if (
      !state.enabled ||
      !authorized() ||
      !event.detail
    ) return;

    const anchorModule = getAnchorModule();

    if (!anchorModule) return;

    const pending = event.detail;

    const status = anchorModule.getStatus();

    history = [];
    speechSnapshot = null;

    request = {

  roleId: String(pending.roleId),

  purpose: pending.purpose || "ATTACHMENT",

  part: pending.part,

  style: pending.style,

  createdAt: pending.createdAt,

  characterId: pending.characterId || null,

  characterRevision:

    pending.characterRevision || null,

  identity: pending.identity || null,

  trackId: pending.trackId,

  trackBornAt: pending.trackBornAt,

  cameraSession: status.cameraSession,

  collectAfter: Date.now()

};

    // 不沿用詢問之前的舊指向位置。
    anchorModule.clear();

    state.lastReason = "WAITING_POINTING";

    console.info(
      "[Mindspace Anchor Bridge] 等待定位",
      request
    );
  }

  function pruneHistory(now) {

    history = history.filter(function (item) {
      return now - item.updatedAt <=
        CONFIG.HISTORY_AGE;
    });

    history = history.slice(
      -CONFIG.MAX_HISTORY
    );
  }

function collect() {

  if (

    !state.enabled ||

    !authorized()

  ) {

    clear("UNAVAILABLE");

    return;

  }

  // 暫時切換頁面時，不清除創作需求。

  if (document.hidden) return;

  const pending = getPending();

  if (!pending) {

    clear("NO_PENDING");

    return;

  }

  // 定位請求意外中斷時，
  // 從原本的創作需求恢復。

  if (!requestMatches(pending)) {

    onRequest({

      detail: pending

    });

  }

  if (!request) return;

  const anchorModule = getAnchorModule();

  if (!anchorModule) return;

  const status = anchorModule.getStatus();

  // 攝影機暫時停止時保留需求。

  if (!status.running) {

    state.lastReason = "WAITING_CAMERA";

    return;

  }

  // 攝影機工作階段改變時，
  // 舊位置不可繼續使用，
  // 但保留兒童的創作需求。

  if (

    status.cameraSession !==
      request.cameraSession

  ) {

    request.cameraSession =
      status.cameraSession;

    request.collectAfter = Date.now();

    history = [];

    speechSnapshot = null;

    anchorModule.clear();

    state.lastReason = "CAMERA_RECONNECTED";

    return;

  }

  // 手部或積木暫時辨識不穩定，
  // 不直接清空已取得的位置。

  if (

    status.status === "AMBIGUOUS_HAND" ||

    status.status === "AMBIGUOUS_TRACK" ||

    status.status === "CREATION_MOVING"

  ) {

    state.lastReason = status.status;

    return;

  }

  const anchor = anchorModule.getAnchor();

  if (!anchor) {

    state.lastReason = history.length

      ? "POSITION_HELD"

      : "WAITING_POINTING";

    return;

  }

  // 僅接受目前攝影機工作階段
  // 與目前創作需求的定位。

  if (

    anchor.cameraSession !==
      request.cameraSession ||

    anchor.detectedAt <
      request.collectAfter

  ) return;

  // 不允許將其他積木的位置
  // 誤認成目前作品的指定位置。

  if (

    String(anchor.roleId) !==
      request.roleId

  ) {

    history = [];

    speechSnapshot = null;

    state.lastReason = "WRONG_CREATION";

    return;

  }

  const previous = history[
    history.length - 1
  ];

  if (

    previous &&

    previous.updatedAt === anchor.updatedAt

  ) {

    state.lastReason = "POSITION_HELD";

    return;

  }

  // 新的有效位置取代舊位置。
  // 兒童可以自由重新指定位置。

  history = [clone(anchor)];

  state.lastReason = "POINTING_READY";

}
/***********************************************
 * V1.3.0｜技能指尖停留自動確認
 ***********************************************/

function tryAutoConfirmSkill() {

  if (

    autoConfirming ||

    !state.enabled ||

    !authorized() ||

    document.hidden ||

    !request ||

    request.purpose !== "SKILL"

  ) {

    return false;

  }

  const now = Date.now();

  if (now - lastAutoAttemptAt < 500) {

    return false;

  }

  const companion = getCompanion();

  const anchorModule = getAnchorModule();

  if (

    !companion ||

    !anchorModule ||

    typeof anchorModule.getSkillAnchor !==

      "function"

  ) {

    return false;

  }

  const companionStatus =

    companion.getStatus();

  // 避免 AI 還在處理上一句語音時確認。

  if (

    companionStatus.busy ||

    companionStatus.guiding ||

    !companionStatus.enabled

  ) {

    return false;

  }

  const pending = getPending();

  if (

    !pending ||

    pending.purpose !== "SKILL" ||

    !requestMatches(pending)

  ) {

    return false;

  }

  const renderer =

    window.MindspaceSpatialCharacter;

  const character = renderer

    ? renderer.getCharacter(

        pending.characterId

      )

    : null;

  // 角色圖片版本改變後，

  // 不使用舊的定位資料。

  if (

    !character ||

    character.revision !==

      pending.characterRevision

  ) {

    state.lastReason =

      "CHARACTER_REVISION_CHANGED";

    return false;

  }

  const anchorStatus =

    anchorModule.getStatus();

  if (

    !anchorStatus.running ||

    anchorStatus.cameraSession !==

      request.cameraSession

  ) {

    return false;

  }

  const selected =

    anchorModule.getSkillAnchor({

      roleId: request.roleId,

      trackId: request.trackId,

      trackBornAt: request.trackBornAt,

      cameraSession: request.cameraSession,

      collectAfter: request.collectAfter

    });

  if (!selected) {

    state.lastReason =

      "WAITING_STABLE_SKILL_POINT";

    return false;

  }

  lastAutoAttemptAt = now;

  const confirmingRequest = request;

  autoConfirming = true;

  try {

    const position = Object.assign(

      {},

      selected,

      {

        roleId: String(pending.roleId),

        confirmed: true,

        confirmedAt: now,

        source: "CHILD_POINTING",

        purpose: "SKILL",

        coordinateSpace:

          "PHYSICAL_CREATION",

        confirmationMode:

          "AUTO_DWELL"

      }

    );

    const result =

      companion.confirmAnchor(position);

    if (!result) {

      state.lastReason =

        "SKILL_CONFIRM_FAILED";

      return false;

    }

    autoConfirmedCount++;

    state.confirmedCount++;

    lastAutoConfirmedAt = now;

    state.lastConfirmed = clone({

      roleId: position.roleId,

      characterId: pending.characterId,

      purpose: "SKILL",

      part: pending.part,

      position: position,

      result: result

    });

    state.lastReason =

      "SKILL_AUTO_CONFIRMED";

    emit(

      "mindspace:skill-anchor-auto-confirmed",

      clone(state.lastConfirmed)

    );

    console.info(

      "[Mindspace Anchor Bridge] 技能定位成功",

      state.lastConfirmed

    );

    // 如果 Companion 已建立下一個部位，

    // 不清除新的定位請求。

    if (request === confirmingRequest) {

      clear("SKILL_AUTO_CONFIRMED");

    }

    return true;

  } catch (error) {

    state.lastError = error.message;

    console.error(

      "[Mindspace Anchor Bridge]",

      error

    );

    return false;

  } finally {

    autoConfirming = false;

  }

}
 function safeCollect() {

  try {

    state.lastError = "";

    // 保留原本的語音與定位資料收集。

    collect();

    // 只有技能定位才會自動確認。

    if (

      request &&

      request.purpose === "SKILL"

    ) {

      tryAutoConfirmSkill();

    }

  } catch (error) {

    clear("ERROR");

    state.lastError = error.message;

    console.error(

      "[Mindspace Anchor Bridge]",

      error

    );

  }

}

 function choosePosition(now) {

  if (!request) return null;

  const anchorModule = getAnchorModule();

  if (!anchorModule) return null;

  const status = anchorModule.getStatus();

  if (

    !status.running ||

    status.cameraSession !==
      request.cameraSession

  ) {

    return null;

  }

  // 有多手或多作品配對疑慮時，
  // 不直接確認舊位置。

  if (

    status.status === "AMBIGUOUS_HAND" ||

    status.status === "AMBIGUOUS_TRACK"

  ) {

    state.lastReason = status.status;

    return null;

  }

  // 優先使用目前有效的定位光圈。

  const latest = anchorModule.getAnchor();

  if (!latest) {

    state.lastReason = "WAITING_CREATION";

    return null;

  }

  if (

    String(latest.roleId) !==
      request.roleId ||

    latest.cameraSession !==
      request.cameraSession ||

    latest.detectedAt <
      request.collectAfter

  ) {

    state.lastReason = "INVALID_POSITION";

    return null;

  }

  // 再次確認原本的積木仍然存在。

  const resolved =
    anchorModule.resolvePosition(latest);

  if (!resolved) {

    state.lastReason = "CREATION_UNAVAILABLE";

    return null;

  }

  const selected = Object.assign(

    {},

    clone(latest),

    resolved

  );

  history = [clone(selected)];

  state.lastReason = "POSITION_READY";

  return selected;

}

  function onTranscript(event) {

    speechSnapshot = null;

    if (
      !request ||
      !authorized() ||
      !event.detail
    ) return;

    const text = String(
      event.detail.text || ""
    ).replace(
      /[\s，。！？、,.!?～~]/g,
      ""
    );

    if (
      !/^(這裡|這邊|這個地方|就是這裡|就是這邊|在這裡|在這邊|長在這裡|長在這邊|放在這裡|放在這邊|這個位置)$/
        .test(text)
    ) return;

    safeCollect();

    if (!request) return;

    speechSnapshot = {
      receivedAt: Date.now(),
      requestCreatedAt: request.createdAt,
      roleId: request.roleId,
      cameraSession: request.cameraSession,
      anchor: choosePosition(Date.now())
    };
  }

  function reject(reason) {

    state.rejectedCount++;
    state.lastReason = reason;

    return {
      success: false,
      reason: reason
    };
  }
  function confirm(pending) {

    // 技能使用獨立的即時停留確認，
    // 不使用原本保留的語音定位快照。

    if (

      pending &&

      pending.purpose === "SKILL"

    ) {

      const success = tryAutoConfirmSkill();

      return {

        success: success,

        reason: success

          ? "SKILL_AUTO_CONFIRMED"

          : "WAITING_STABLE_SKILL_POINT"

      };

    }

    if (
      !state.enabled ||
      !authorized() ||
      document.hidden
    ) {
      return reject("UNAVAILABLE");
    }

    if (!requestMatches(pending)) {
      return reject("REQUEST_CHANGED");
    }

    const now = Date.now();


    const anchorModule = getAnchorModule();

    if (!anchorModule) {
      return reject("ANCHOR_UNAVAILABLE");
    }

    const status = anchorModule.getStatus();

    if (
      !status.running ||
      status.cameraSession !==
        request.cameraSession
    ) {
      clear("CAMERA_CHANGED");
      return reject("CAMERA_CHANGED");
    }

    let selected = null;

    if (speechSnapshot) {

      const snapshot = speechSnapshot;

      speechSnapshot = null;

      if (
        snapshot.requestCreatedAt !==
          request.createdAt ||
        snapshot.roleId !== request.roleId ||
        snapshot.cameraSession !==
          request.cameraSession ||
        now - snapshot.receivedAt >
          CONFIG.HISTORY_AGE
      ) {
        return reject("STALE_SPEECH");
      }

      selected = snapshot.anchor;

    } else {

      // 供直接呼叫 Companion 的測試使用。
      safeCollect();
      selected = choosePosition(now);

    }

    if (!selected) {
      return reject("NO_VALID_POSITION");
    }

    if (
      String(selected.roleId) !==
        String(pending.roleId)
    ) {
      return reject("WRONG_CREATION");
    }

    const resolved =
      anchorModule.resolvePosition(selected);

    if (!resolved) {
      return reject("CREATION_UNAVAILABLE");
    }

    const position = Object.assign(
      {},
      selected,
      resolved,
      {
        roleId: String(pending.roleId),
        confirmed: true,
        confirmedAt: now
      }
    );
const confirmingRequest = request;
    const companion = getCompanion();

    const attachment =
      companion.confirmAnchor(position);

    if (!attachment) {
      return reject("CONFIRM_FAILED");
    }

    state.confirmedCount++;

    state.lastConfirmed = clone({
      roleId: position.roleId,
      attachment: attachment,
      position: position
    });

    state.lastReason = "CONFIRMED";

    emit(
      "mindspace:anchor-confirmed",
      clone(state.lastConfirmed)
    );

    console.info(
      "[Mindspace Anchor Bridge] 定位成功",
      state.lastConfirmed
    );
/***********************************************
 * V1.2.0｜保留下一個身體部位定位請求
 ***********************************************/

if (request === confirmingRequest) {

  clear("CONFIRMED");

}

return {

  success: true,

  attachment: attachment

};
  }

  function getStatus() {

    return {
      version: CONFIG.VERSION,
      enabled: state.enabled,
      waiting: Boolean(request),
      request: request ? clone(request) : null,
      historyCount: history.length,
      confirmedCount: state.confirmedCount,
      autoConfirming: autoConfirming,

autoConfirmedCount: autoConfirmedCount,

lastAutoConfirmedAt: lastAutoConfirmedAt,
      rejectedCount: state.rejectedCount,
      lastConfirmed: state.lastConfirmed
        ? clone(state.lastConfirmed)
        : null,
      lastReason: state.lastReason,
      lastError: state.lastError
    };
  }

  function start() {

    state.enabled = true;

    if (timer !== null) return;

    timer = setInterval(
      safeCollect,
      CONFIG.INTERVAL
    );
  }

  function stop() {

    state.enabled = false;

    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }

    clear("STOPPED");
  }

  window.addEventListener(
    "mindspace:companion-anchor-request",
    onRequest
  );

  window.addEventListener(
    "mindspace:voice-transcript",
    onTranscript
  );

  window.addEventListener(
    "mindspace:companion-pending-cleared",
    function () {
      clear("PENDING_CLEARED");
    }
  );

  window.addEventListener(
    "mindspace:companion-role-selected",
    function () {
      if (
        request &&
        !requestMatches(getPending())
      ) {
        clear("ROLE_CHANGED");
      }
    }
  );

  window.addEventListener(
    "mindspace:companion-stop",
    function () {
      clear("COMPANION_STOPPED");
    }
  );

  window.addEventListener(
    "mindspace:companion-guidance-paused",
    function () {
      clear("GUIDANCE_PAUSED");
    }
  );

  window.addEventListener(
    "mindspace:spatial-ai-auth-changed",
    function () {
      if (!authorized()) {
        clear("AUTH_REQUIRED");
        state.lastConfirmed = null;
      }
    }
  );

 document.addEventListener(

  "visibilitychange",

  function () {

    if (document.hidden) {

      speechSnapshot = null;

      state.lastReason = "PAGE_PAUSED";

    } else {

      safeCollect();

    }

  }

);

  window.addEventListener(
    "pagehide",
    function () {
      stop();
      state.lastConfirmed = null;
    }
  );

  window.addEventListener(
    "pageshow",
    start
  );

  window.MindspaceSpatialAnchorBridge = {
    version: CONFIG.VERSION,
    start: start,
    stop: stop,
    clear: clear,
    confirm: confirm,
    getStatus: getStatus
  };

  start();

  console.info(
    "[Mindspace Anchor Bridge] V1.0.0 Ready"
  );

})();
