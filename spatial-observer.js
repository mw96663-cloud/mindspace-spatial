
"use strict";

/*************************************************
 * Mindspace Spatial Observer V1.0.0
 *
 * 鏡頭觀察與 AI 陪玩連動
 *
 * 01 讀取實際積木追蹤資料
 * 02 判斷作品穩定程度
 * 03 自動發現新作品
 * 04 避免重複詢問
 * 05 等待兒童回答
 * 06 自動接續命名問題
 * 07 建立作品觀察記憶
 * 08 多作品等待機制
 * 09 保留後續素材庫接口
 * 10 保留角色、場景、故事發展接口
 *************************************************/

(function () {

  const CONFIG = {

    VERSION: "1.0.0",

    OBSERVE_INTERVAL: 250,

    STABLE_DURATION: 3000,

    MIN_CONFIDENCE: 0.45,

    MIN_ALPHA: 0.75,

    MAX_STABLE_SPEED: 0.045,

    MAX_POSITION_CHANGE: 0.025,

    MAX_SIZE_CHANGE: 0.18,

    LOST_GRACE: 10000,

    QUESTION_INTERVAL: 5000,

    NAME_DELAY: 1200,

    MAX_RECORDS: 150

  };

  const records = new Map();

  const state = {

    running: false,

    timer: null,

    activeId: null,

    lastQuestionAt: 0,

    lastReplyAt: 0,

    lastSpeechAt: 0,

    lastError: "",

    discoveredCount: 0,

    namedCount: 0,

    trackerRunning: false,

    lastWorkerFrame: null,

    lastFrameAt: 0

  };


  /***********************************************
   * 01｜取得現有模組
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


  /***********************************************
   * 02｜事件通訊
   ***********************************************/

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


  /***********************************************
   * 03｜建立作品觀察資料
   ***********************************************/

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

      visible: true,

      stable: false,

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

    emit(

      "mindspace:observer-discovered",

      {

        roleId: id,

        record: clone(record)

      }

    );

    return record;

  }


  /***********************************************
   * 04｜判斷作品是否有效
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
   * 05｜判斷作品是否穩定
   *
   * 目前使用位置、速度、大小變化。
   * 不假裝已經具備手部辨識能力。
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

    const stableNow = Boolean(

      track.speed <= CONFIG.MAX_STABLE_SPEED &&

      movement <= CONFIG.MAX_POSITION_CHANGE &&

      widthChange <= CONFIG.MAX_SIZE_CHANGE &&

      heightChange <= CONFIG.MAX_SIZE_CHANGE

    );

    if (stableNow) {

      if (!record.stableSince) {

        record.stableSince = now;

      }

      record.stable =

        now - record.stableSince >=

        CONFIG.STABLE_DURATION;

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

    if (!record.askedDescription) {

      record.status = record.stable

        ? "ready"

        : "observing";

    }

  }


  /***********************************************
   * 06｜同步陪玩模組的角色資料
   ***********************************************/

  function syncRoles() {

    const companion = getCompanion();

    if (

      !companion ||

      typeof companion.getRoles !== "function"

    ) {

      return;

    }

    const roles = companion.getRoles();

    if (!Array.isArray(roles)) return;

    roles.forEach(function (role) {

      const record = records.get(

        String(role.id)

      );

      if (!record) return;

      if (role.kind) {

        record.kind = role.kind;

      }

      if (role.description) {

        record.description = role.description;

      }

      if (Array.isArray(role.attachments)) {

        record.attachments = clone(

          role.attachments

        );

      }

      if (Array.isArray(role.abilities)) {

        record.abilities = clone(

          role.abilities

        );

      }

      if (role.name && record.askedName) {

        record.name = role.name;

        if (!record.named) {

          record.named = true;

          record.status = "named";

          record.progress.character = true;

          state.namedCount++;

          console.info(

            "[Mindspace Observer] 作品命名完成",

            clone(record)

          );

          emit(

            "mindspace:observer-role-named",

            {

              roleId: record.id,

              record: clone(record)

            }

          );

          // 後續素材庫會監聽這個事件。
          // 目前不執行拍照或雲端儲存。

          emit(

            "mindspace:observer-capture-request",

            {

              roleId: record.id,

              name: record.name,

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
   * 07｜是否適合主動開口
   ***********************************************/

  function canGuide() {

    const voice = getVoice();

    const companion = getCompanion();

    const ai = getAI();

    if (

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

      !v.listening ||

      v.speaking ||

      v.thinking ||

      v.queuedSpeech > 0 ||

      !c.enabled ||

      c.busy

    ) {

      return false;

    }

    const now = Date.now();

    if (

      now - state.lastReplyAt <

      CONFIG.NAME_DELAY

    ) {

      return false;

    }

    if (

      now - state.lastSpeechAt <

      CONFIG.NAME_DELAY

    ) {

      return false;

    }

    return true;

  }


  /***********************************************
   * 08｜接續詢問名稱
   ***********************************************/

  function guideName() {

    if (!state.activeId) return false;

    const record = records.get(

      state.activeId

    );

    if (

      !record ||

      !record.visible ||

      !record.stable ||

      record.named ||

      record.askedName ||

      !record.description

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

    if (!canGuide()) return false;

    record.askedName = true;

    record.status = "waiting-name";

    const result = companion.askName();

    const updated = companion.getStatus();

    if (

      result === false ||

      !updated.pending ||

      updated.pending.type !== "NAME"

    ) {

      // 相容不同版本的 pending 結構。

      if (

        !updated.pending ||

        updated.pending.kind !== "NAME"

      ) {

        record.askedName = false;

        record.status = "described";

        return false;

      }

    }

    state.lastQuestionAt = Date.now();

    emit(

      "mindspace:observer-name-question",

      {

        roleId: record.id

      }

    );

    return true;

  }


  /***********************************************
   * 09｜尋找下一個適合互動的作品
   ***********************************************/

  function findCandidate() {

    const candidates = Array.from(

      records.values()

    ).filter(function (record) {

      return Boolean(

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
   * 10｜AI 主動發現作品
   ***********************************************/

  function guideNewCreation() {

    if (!canGuide()) return;

    const companion = getCompanion();

    const status = companion.getStatus();

    if (status.pending) return;

    const now = Date.now();

    if (

      now - state.lastQuestionAt <

      CONFIG.QUESTION_INTERVAL

    ) {

      return;

    }

    const active = records.get(

      state.activeId

    );

    // 不打斷尚未完成的命名流程。

    if (

      active &&

      active.visible &&

      active.description &&

      !active.named &&

      !active.askedName

    ) {

      return;

    }

    const candidate = findCandidate();

    if (!candidate) return;

    candidate.askedDescription = true;

    candidate.status = "waiting-description";

    state.activeId = candidate.id;

    companion.onNewCreation(

      candidate.id,

      {

        kind: "UNKNOWN",

        description: ""

      }

    );

    const updated = companion.getStatus();

    if (

      String(updated.activeRoleId) !==

      candidate.id ||

      !updated.pending

    ) {

      candidate.askedDescription = false;

      candidate.status = "ready";

      state.activeId = null;

      return;

    }

    state.lastQuestionAt = now;

    state.discoveredCount++;

    console.info(

      "[Mindspace Observer] 主動詢問新作品",

      candidate.id

    );

    emit(

      "mindspace:observer-active-role",

      {

        roleId: candidate.id,

        record: clone(candidate)

      }

    );

  }


  /***********************************************
   * 11｜作品暫時離開鏡頭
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

          emit(

            "mindspace:observer-role-absent",

            {

              roleId: record.id

            }

          );

        }

      }

      // 不因短暫遮擋刪除作品記憶。

    });

  }


  /***********************************************
   * 12｜持續觀察鏡頭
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

      updateMissing(new Set(), now);

      return;

    }

    state.trackerRunning = true;

    // 避免將停止更新的舊畫面
    // 誤認為穩定的新作品。

    if (

      trackerStatus.lastWorkerFrame !==

      state.lastWorkerFrame

    ) {

      state.lastWorkerFrame =

        trackerStatus.lastWorkerFrame;

      state.lastFrameAt = now;

    }

    if (

      now - state.lastFrameAt > 2500

    ) {

      updateMissing(new Set(), now);

      return;

    }

    const tracks = tracker.getTracks();

    const seen = new Set();

    tracks.forEach(function (track) {

      if (!validTrack(track)) return;

      const id = String(track.id);

      seen.add(id);

      let record = records.get(id);

      if (!record) {

        if (

          records.size >= CONFIG.MAX_RECORDS

        ) {

          return;

        }

        record = createRecord(track, now);

      }

      updateRecord(record, track, now);

    });

    updateMissing(seen, now);

    syncRoles();

    if (!canGuide()) return;

    // 優先完成目前作品的命名。

    if (guideName()) return;

    // 再判斷是否有其他新作品。

    guideNewCreation();

  }


  /***********************************************
   * 13｜接收真實 AI 創作指令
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

        command.intent === "CHARACTER" ||

        command.intent === "ENVIRONMENT"

      ) {

        if (command.description) {

          record.description =

            command.description;

        }

        record.kind = command.intent;

        if (!record.named) {

          record.status = "described";

        }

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

        record.environment.push(

          clone(command)

        );

      }

      if (command.intent === "STORY") {

        record.progress.story = true;

        record.story.push(

          clone(command)

        );

      }

      // 此處只保存 AI 理解結果。
      // 不宣稱造型或技能已經生成。

    }

  );


  /***********************************************
   * 14｜記錄對話時間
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

    }

  );

  window.addEventListener(

    "mindspace:companion-role-updated",

    function () {

      syncRoles();

    }

  );


  /***********************************************
   * 15｜啟動與停止
   ***********************************************/

  function start() {

    if (state.running) return true;

    state.running = true;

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

      "[Mindspace Observer] 觀察系統已啟動"

    );

    return true;

  }

  function stop() {

    state.running = false;

    if (state.timer !== null) {

      clearInterval(state.timer);

      state.timer = null;

    }

  }


  /***********************************************
   * 16｜診斷資料
   ***********************************************/

  function getStatus() {

    return {

      version: CONFIG.VERSION,

      running: state.running,

      trackerRunning: state.trackerRunning,

      activeId: state.activeId,

      recordCount: records.size,

      discoveredCount: state.discoveredCount,

      namedCount: state.namedCount,

      stableCount: Array.from(

        records.values()

      ).filter(function (record) {

        return record.visible && record.stable;

      }).length,

      lastError: state.lastError

    };

  }

  function getRecords() {

    return clone(

      Array.from(records.values())

    );

  }

  function getActiveRecord() {

    const record = records.get(

      state.activeId

    );

    return record ? clone(record) : null;

  }


  /***********************************************
   * 17｜頁面與語音生命週期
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
   * 18｜公開模組
   ***********************************************/

  window.MindspaceSpatialObserver = {

    version: CONFIG.VERSION,

    start: start,

    stop: stop,

    getStatus: getStatus,

    getRecords: getRecords,

    getActiveRecord: getActiveRecord

  };

  console.info(

    "[Mindspace Observer] V1.0.0 Ready"

  );

})();
