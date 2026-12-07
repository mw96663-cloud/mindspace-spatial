/*************************************************
 * Mindspace Spatial Identity V1.1.0
 *
 * STEP 02-D｜作品身分鎖定
 *
 * 01 獨立作品 ID
 * 02 命名後鎖定
 * 03 固定光圈顏色
 * 04 保留最後可靠位置
 * 05 短暫遮擋保護
 * 06 獨立於 UI 運作
 * 07 不額外呼叫 AI
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialIdentity) return;

  const CONFIG = {

    VERSION: "1.1.0",

    UPDATE_INTERVAL: 100,

    MAX_RECORDS: 150,

    FRAME_TIMEOUT: 1500,

    OCCLUSION_GRACE: 10000,

    MIN_CONFIDENCE: 0.45,

    MIN_ALPHA: 0.65,

    COLORS: [

      "#B58AF0",

      "#55D6A4",

      "#69B8FF",

      "#FFC66D",

      "#F58BB7",

      "#72D9DD",

      "#F28B82",

      "#A5C96B"

    ]

  };

  const records = new Map();

  let nextNumber = 1;

  let timer = null;

  let lastWorkerFrame = null;

  let lastFrameAt = -Infinity;

  let lastCameraSession = null;

  let lockedCount = 0;


  /***********************************************
   * 01｜取得既有模組
   ***********************************************/

  function getTracker() {

    return window.MindspaceSpatialTracker;

  }

  function getCompanion() {

    return window.MindspaceSpatialCompanion;

  }

  function getScan() {

    return window.MindspaceSpatialScan;

  }

  function getCameraSession() {

    const scan = getScan();

    return scan

      ? scan.getStatus().cameraSession

      : null;

  }


  /***********************************************
   * 02｜基本工具
   ***********************************************/

  function clamp(value, min, max) {

    return Math.max(

      min,

      Math.min(max, value)

    );

  }

  function emit(name, detail) {

    window.dispatchEvent(

      new CustomEvent(name, {

        detail: detail

      })

    );

  }

  function serialize(record) {

    return {

      ...record,

      position: {

        ...record.position

      }

    };

  }

  function validGeometry(track) {

    return Boolean(

      track &&

      Number.isFinite(track.bornAt) &&

      Number.isFinite(track.x) &&

      Number.isFinite(track.y) &&

      Number.isFinite(track.width) &&

      Number.isFinite(track.height) &&

      track.width > 0 &&

      track.height > 0

    );

  }

  function reliable(track) {

    return Boolean(

      validGeometry(track) &&

      track.visible &&

      track.state === "detected" &&

      track.confidence >= CONFIG.MIN_CONFIDENCE &&

      track.alpha >= CONFIG.MIN_ALPHA

    );

  }

  function positionOf(track) {

    return {

      x: clamp(track.x, 0, 1),

      y: clamp(track.y, 0, 1),

      width: clamp(track.width, 0.001, 1),

      height: clamp(track.height, 0.001, 1)

    };

  }


  /***********************************************
   * 03｜追蹤身分配對
   ***********************************************/

  function findByTrack(track, cameraSession) {

    if (!track) return null;

    for (const record of records.values()) {

      if (

        String(record.trackId) ===

          String(track.id) &&

        record.trackBornAt === track.bornAt &&

        record.cameraSession === cameraSession

      ) {

        return record;

      }

    }

    return null;

  }

  function findByRole(roleId) {

    for (const record of records.values()) {

      if (

        String(record.roleId) ===

          String(roleId)

      ) {

        return record;

      }

    }

    return null;

  }


  /***********************************************
   * 04｜建立獨立作品身分
   ***********************************************/

  function createRecord(track, cameraSession) {

    const existing = findByTrack(

      track,

      cameraSession

    );

    if (existing) return existing;

    if (!reliable(track)) return null;

    if (records.size >= CONFIG.MAX_RECORDS) {

      return null;

    }

    const number = nextNumber++;

    const record = {

      creationId: crypto.randomUUID(),

      number: number,

      roleId: String(track.id),

      trackId: track.id,

      trackBornAt: track.bornAt,

      cameraSession: cameraSession,

      name: "",

      locked: false,

      color: CONFIG.COLORS[

        (number - 1) % CONFIG.COLORS.length

      ],

      characterId: null,

      status: "TRACKING",

      visible: true,

      position: positionOf(track),

      confidence: track.confidence,
      workerId: track.workerId,

hasAppearance: Boolean(track.hasAppearance),

reidentificationCount:
  track.reidentificationCount || 0,

identitySimilarity:
  track.identitySimilarity || 0,

reidentifiedAt:
  track.reidentifiedAt || 0,

recoveryCount: 0,

lastRecoveredAt: null,
      createdAt: performance.now(),

      lastSeenAt: performance.now(),

      lockedAt: null

    };

    records.set(

      record.creationId,

      record

    );

    emit(

      "mindspace:identity-created",

      serialize(record)

    );

    return record;

  }


  /***********************************************
   * 05｜兒童命名後鎖定作品
   ***********************************************/

  function lockRecord(record, name) {

    if (!record) return null;

    const value = String(

      name || ""

    ).trim().slice(0, 100);

    if (!value) return null;

    if (!record.locked) {

      record.locked = true;

      record.lockedAt = performance.now();

      lockedCount++;

    }

    record.name = value;

    emit(

      "mindspace:identity-locked",

      serialize(record)

    );

    return serialize(record);

  }

  function lockRole(roleId, name) {

    let record = findByRole(roleId);

    if (!record) {

      const tracker = getTracker();

      if (

        !tracker ||

        !tracker.getStatus().running ||

        performance.now() - lastFrameAt >

          CONFIG.FRAME_TIMEOUT

      ) {

        return null;

      }

      const track = tracker.getTracks()

        .find(function(item) {

          return (

            String(item.id) ===

              String(roleId) &&

            reliable(item)

          );

        });

      if (!track) return null;

      record = createRecord(

        track,

        getCameraSession()

      );

    }

    return lockRecord(record, name);

  }


  /***********************************************
   * 06｜更新可靠追蹤位置
   ***********************************************/

 function updateRecord(record, track, now) {

  const next = positionOf(track);

  const previousCount =
    record.reidentificationCount || 0;

  const currentCount =
    track.reidentificationCount || 0;

  const workerRecovered =
    currentCount > previousCount;

  const recovered =

    record.status !== "TRACKING" ||

    workerRecovered;

  const factor = recovered ? 1 : 0.35;

  record.position.x +=

    (next.x - record.position.x) * factor;

  record.position.y +=

    (next.y - record.position.y) * factor;

  record.position.width +=

    (next.width - record.position.width) * factor;

  record.position.height +=

    (next.height - record.position.height) * factor;

  record.lastSeenAt = now;

  record.confidence = track.confidence;

  record.workerId = track.workerId;

  record.hasAppearance =
    Boolean(track.hasAppearance);

  record.reidentificationCount =
    currentCount;

  record.identitySimilarity =
    track.identitySimilarity || 0;

  record.reidentifiedAt =
    track.reidentifiedAt || 0;

  record.status = "TRACKING";

  record.visible = true;

  if (workerRecovered) {

    record.recoveryCount =

      (record.recoveryCount || 0) + 1;

    record.lastRecoveredAt = now;

    emit(

      "mindspace:identity-recovered",

      serialize(record)

    );

    console.log(

      "[Mindspace Identity] 恢復原本作品",

      record.name || record.creationId,

      record.identitySimilarity

    );

  }

}


  /***********************************************
   * 07｜遮擋及失去追蹤
   ***********************************************/

  function updateMissing(record, now, session) {

    record.visible = false;

    if (

      record.cameraSession !== session

    ) {

      record.status = "CAMERA_CHANGED";

      return;

    }

    const age = now - record.lastSeenAt;

    record.status =

      age <= CONFIG.OCCLUSION_GRACE

        ? "OCCLUDED"

        : "LOST";

  }


  /***********************************************
   * 08｜同步角色名稱及數位身分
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

    for (const role of roles) {

      const record = findByRole(role.id);

      if (!record) continue;

      if (

        role.name &&

        role.progress &&

        role.progress.name &&

        (

          !record.locked ||

          record.name !== role.name

        )

      ) {

        lockRecord(record, role.name);

      }

      if (role.characterId) {

        record.characterId = role.characterId;

      }

    }

  }


  /***********************************************
   * 09｜背景身分更新
   *
   * 不依賴右側收納欄是否開啟。
   ***********************************************/

  function update() {

    const now = performance.now();

    const tracker = getTracker();

    const session = getCameraSession();

    if (

      session !== lastCameraSession

    ) {

      lastCameraSession = session;

      lastWorkerFrame = null;

      lastFrameAt = -Infinity;

    }

    if (

      !tracker ||

      !tracker.getStatus().running

    ) {

      lastWorkerFrame = null;

      lastFrameAt = -Infinity;

      for (const record of records.values()) {

        record.visible = false;

        record.status = "CAMERA_OFF";

      }

      syncRoles();

      return;

    }

    const status = tracker.getStatus();

    const frame = status.lastWorkerFrame;

    if (

      Number.isFinite(frame) &&

      frame > 0 &&

      frame !== lastWorkerFrame

    ) {

      lastWorkerFrame = frame;

      lastFrameAt = now;

    }

    const fresh =

      now - lastFrameAt <=

      CONFIG.FRAME_TIMEOUT;

    const tracks = fresh

      ? tracker.getTracks()

      : [];

    const seen = new Set();

    for (const track of tracks) {

      if (!reliable(track)) continue;

      const record = createRecord(

        track,

        session

      );

      if (!record) continue;

      updateRecord(record, track, now);

      seen.add(record.creationId);

    }

    for (const record of records.values()) {

      if (!seen.has(record.creationId)) {

        updateMissing(record, now, session);

      }

    }

    syncRoles();

  }


  /***********************************************
   * 10｜取得右側預覽專用光圈
   ***********************************************/
function hasOverlappingVisibleRecord(record) {

  const a = record.position;

  for (const other of records.values()) {

    if (

      other.creationId === record.creationId ||

      other.cameraSession !== record.cameraSession ||

      other.status !== "TRACKING" ||

      !other.visible

    ) {

      continue;

    }

    const b = other.position;

    const left = Math.max(

      a.x - a.width / 2,

      b.x - b.width / 2

    );

    const right = Math.min(

      a.x + a.width / 2,

      b.x + b.width / 2

    );

    const top = Math.max(

      a.y - a.height / 2,

      b.y - b.height / 2

    );

    const bottom = Math.min(

      a.y + a.height / 2,

      b.y + b.height / 2

    );

    const intersection =

      Math.max(0, right - left) *

      Math.max(0, bottom - top);

    const union =

      a.width * a.height +

      b.width * b.height -

      intersection;

    const overlap =

      intersection / Math.max(union, 0.000001);

    if (overlap >= 0.45) {

      return true;

    }

  }

  return false;

}
  function getOverlayTracks(width, height) {

    const result = [];

    const session = getCameraSession();

    for (const record of records.values()) {

      if (

        record.cameraSession !== session

      ) {

        continue;

      }

      const tracking =

        record.status === "TRACKING";

      const occluded =

        record.status === "OCCLUDED";

      if (

        !tracking &&

        !(record.locked && occluded)

      ) {

        continue;

      }
 // 避免遮擋中的舊光圈與目前可見作品重疊。
// 只隱藏舊光圈，不刪除作品，也不轉移角色身分。

if (

  occluded &&

  hasOverlappingVisibleRecord(record)

) {

  continue;

}
      const p = record.position;

      result.push({

        ...serialize(record),

        id: record.trackId,

        x: p.x * width,

        y: p.y * height,

        width: p.width * width,

        height: p.height * height,

        visible: true,

        alpha: tracking ? 1 : 0.65,

        rect: {

          x: (p.x - p.width / 2) * width,

          y: (p.y - p.height / 2) * height,

          width: p.width * width,

          height: p.height * height

        }

      });

    }

    return result;

  }


  /***********************************************
   * 11｜取得作品身分
   ***********************************************/

  function getCreation(creationId) {

    const record = records.get(creationId);

    return record

      ? serialize(record)

      : null;

  }

  function getByRole(roleId) {

    const record = findByRole(roleId);

    return record

      ? serialize(record)

      : null;

  }
function getByTrack(

  trackId,

  trackBornAt,

  cameraSession = getCameraSession()

) {

  const record = findByTrack(

    {

      id: trackId,

      bornAt: trackBornAt

    },

    cameraSession

  );

  return record

    ? serialize(record)

    : null;

}
  function getCreations() {

    return Array.from(

      records.values()

    ).map(serialize);

  }


  /***********************************************
   * 12｜接收真實命名事件
   ***********************************************/

  window.addEventListener(

    "mindspace:companion-role-named",

    function(event) {

      const detail = event.detail || {};

      lockRole(

        detail.roleId,

        detail.name

      );

    }

  );


  /***********************************************
   * 13｜背景運作控制
   ***********************************************/

  function start() {

    if (timer !== null) return;

    update();

    timer = setInterval(

      update,

      CONFIG.UPDATE_INTERVAL

    );

  }

  function stop() {

    if (timer !== null) {

      clearInterval(timer);

      timer = null;

    }

  }

  function getStatus() {

    return {

      version: CONFIG.VERSION,

      running: timer !== null,

      creationCount: records.size,

      lockedCount: lockedCount,

      trackingCount: Array.from(

        records.values()

      ).filter(function(record) {

        return record.status === "TRACKING";

      }).length,

      creations: getCreations()

    };

  }


  /***********************************************
   * 14｜頁面生命週期
   ***********************************************/

  window.addEventListener(

    "pagehide",

    stop

  );

  window.addEventListener(

    "pageshow",

    start

  );


  /***********************************************
   * 15｜公開接口
   ***********************************************/

window.MindspaceSpatialIdentity = {

  version: CONFIG.VERSION,

  start,

  stop,

  lockRole,

  getCreation,

  getByRole,

  getByTrack,

  getCreations,

  getOverlayTracks,

  getStatus

};
  start();

  console.log(

    "[Mindspace Spatial Identity] V" +

    CONFIG.VERSION +

    " Ready"

  );

})();
