/*************************************************
 * Mindspace Spatial Character Control V1.1.0
 *
 * STEP 3.4
 *
 * 01 實體積木位置跟隨
 * 02 實體積木尺寸同步
 * 03 平滑移動
 * 04 短暫遮擋保留位置
 * 05 角色解除實體綁定
 * 06 滑鼠自由拖曳
 * 07 觸控自由拖曳
 * 08 多角色獨立控制
 * 09 全螢幕座標轉換
 * 10 不額外呼叫 OpenAI
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialCharacterControl) return;

  const CONFIG = {

    VERSION: "1.3.1",

    MIN_CONFIDENCE: 0.30,

    MIN_ALPHA: 0.40,

    MAX_TRACK_AGE: 1000,

    POSITION_SMOOTHING: 45,

    SIZE_SMOOTHING: 100,

    DRAG_THRESHOLD: 5,
    REMOVE_EDGE: 0.05,

    MIN_SIZE: 0.005,

    MAX_SIZE: 1

  };

  const states = new Map();

  let enabled = true;

  let outputCanvas = null;

  let selectedId = null;

  let drag = null;

  let worldActive = false;

  let lastWorkerFrame = null;

  let lastWorkerAt = -Infinity;

  let lastCameraSession = null;

  let lastUpdateAt = 0;

  let linkedCount = 0;

  let followingCount = 0;

  let heldCount = 0;

  let freeCount = 0;

  let lastAction = "READY";

  let lastError = "";

  /***********************************************
   * 01｜基本工具
   ***********************************************/

  function getCharacterModule() {

    return window.MindspaceSpatialCharacter;

  }

  function getTracker() {

    return window.MindspaceSpatialTracker;

  }

  function getScan() {

    return window.MindspaceSpatialScan;

  }

  function clamp(value, min, max) {

    return Math.max(min, Math.min(max, value));

  }

  function lerp(a, b, amount) {

    return a + (b - a) * amount;

  }

  function emit(name, detail = {}) {

    window.dispatchEvent(

      new CustomEvent(name, {

        detail

      })

    );

  }

  function setAction(action, detail = {}) {

    lastAction = action;

    emit(

      "mindspace:character-control",

      {

        action,

        ...detail

      }

    );

  }

  /***********************************************
   * 02｜角色獨立控制狀態
   ***********************************************/

  function getState(character) {

    const id = String(character.id);

    if (!states.has(id)) {

      states.set(id, {

        id,

        mode: character.linked

          ? "WAITING"

          : "FREE",

        lastValidAt: 0,

        lastPosition: {

          ...character.position

        },

        lastTrackId: null,

        lastTrackBornAt: null,

        updateCount: 0

      });

    }

    return states.get(id);

  }

  /***********************************************
   * 03｜驗證攝影機
   ***********************************************/

  function validVideo(video) {

    return Boolean(

      video &&

      video.srcObject &&

      !video.paused &&

      video.readyState >= 2 &&

      video.videoWidth > 0 &&

      video.videoHeight > 0 &&

      video.srcObject.getVideoTracks().some(

        track =>

          track.readyState === "live" &&

          track.enabled &&

          !track.muted

      )

    );

  }

  /***********************************************
   * 04｜確認追蹤資料仍在更新
   ***********************************************/

  function freshTracking(now, cameraSession) {

    const tracker = getTracker();

    if (!tracker) return false;

    const status = tracker.getStatus();

    if (!status.running) return false;

    if (lastCameraSession !== cameraSession) {

      lastCameraSession = cameraSession;

      lastWorkerFrame = null;

      lastWorkerAt = -Infinity;

    }

    const frame = status.lastWorkerFrame;

    if (

      !Number.isFinite(frame) ||

      frame <= 0

    ) {

      return false;

    }

    if (frame !== lastWorkerFrame) {

      lastWorkerFrame = frame;

      lastWorkerAt = now;

    }

    return (

      now - lastWorkerAt <=

      CONFIG.MAX_TRACK_AGE

    );

  }

  /***********************************************
   * 05｜確認追蹤身分
   *
   * 不只比對 ID。
   * 同時比對 bornAt 與 cameraSession。
   *
   * 避免新積木誤控制舊角色。
   ***********************************************/

 function findMatchingTrack(

  character,

  tracks,

  cameraSession

) {

  if (

    character.cameraSession !== cameraSession

  ) {

    return null;

  }

  const identityModule =
    window.MindspaceSpatialIdentity;

  return tracks.find(track => {

    if (!track) return false;

    const sameTrack =

      String(track.id) ===

        String(character.trackId) &&

      track.bornAt ===

        character.trackBornAt;

    if (!sameTrack) return false;

    // 額外確認固定作品身分。
    // 不允許不同作品誤控制既有角色。

    if (

      character.creationId &&

      identityModule &&

      typeof identityModule.getByTrack === "function"

    ) {

      const creation = identityModule.getByTrack(

        track.id,

        track.bornAt,

        cameraSession

      );

      if (

        creation &&

        creation.creationId !== character.creationId

      ) {

        return false;

      }

    }

    return Boolean(

      track.visible === true &&

      track.state === "detected" &&

      track.confidence >= CONFIG.MIN_CONFIDENCE &&

      track.alpha >= CONFIG.MIN_ALPHA &&

      Number.isFinite(track.x) &&

      Number.isFinite(track.y) &&

      track.rect &&

      Number.isFinite(track.rect.width) &&

      Number.isFinite(track.rect.height) &&

      track.rect.width > 0 &&

      track.rect.height > 0

    );

  }) || null;

}

  /***********************************************
   * 06｜實體位置與尺寸同步
   ***********************************************/

  function followTrack(

    character,

    track,

    W,

    H,

    now,

    dt

  ) {

    const module = getCharacterModule();

    if (!module) return false;

    const state = getState(character);

    const target = {

      x: clamp(track.x / W, 0, 1),

      y: clamp(track.y / H, 0, 1),

      width: clamp(

        track.rect.width / W,

        CONFIG.MIN_SIZE,

        CONFIG.MAX_SIZE

      ),

      height: clamp(

        track.rect.height / H,

        CONFIG.MIN_SIZE,

        CONFIG.MAX_SIZE

      )

    };

    const positionAmount =

      1 - Math.exp(

        -dt / CONFIG.POSITION_SMOOTHING

      );

    const sizeAmount =

      1 - Math.exp(

        -dt / CONFIG.SIZE_SMOOTHING

      );

    const position = {

      x: lerp(

        character.position.x,

        target.x,

        positionAmount

      ),

      y: lerp(

        character.position.y,

        target.y,

        positionAmount

      ),

      width: lerp(

        character.position.width,

        target.width,

        sizeAmount

      ),

      height: lerp(

        character.position.height,

        target.height,

        sizeAmount

      )

    };

    module.setPosition(

      character.id,

      position.x,

      position.y

    );

    module.setSize(

      character.id,

      position.width,

      position.height

    );

    state.mode = "FOLLOWING";

    state.lastValidAt = now;

    state.lastPosition = {

      ...position

    };

    state.lastTrackId = track.id;

    state.lastTrackBornAt = track.bornAt;

    state.updateCount++;

    return true;

  }

  /***********************************************
   * 07｜失去追蹤時保留角色
   *
   * 不刪除。
   * 不隱藏。
   * 不改綁到其他積木。
   ***********************************************/

  function holdCharacter(character) {

    const state = getState(character);

    state.mode = "HELD";

    state.lastPosition = {

      ...character.position

    };

  }

  /***********************************************
   * 08｜每一幀更新
   ***********************************************/

  function update(

    video,

    tracks,

    W,

    H,

    now = performance.now(),

    isWorldMode = false

  ) {

    worldActive = Boolean(isWorldMode);

    linkedCount = 0;

    followingCount = 0;

    heldCount = 0;

    freeCount = 0;

    if (!worldActive && drag) {

      finishDrag();

    }

    if (

      !enabled ||

      W <= 0 ||

      H <= 0

    ) {

      return;

    }

    const module = getCharacterModule();

    const scan = getScan();

    if (!module || !scan) return;

    const characters = module.getCharacters();

    const cameraSession =

      scan.getStatus().cameraSession;

    const dt = lastUpdateAt

      ? clamp(now - lastUpdateAt, 1, 50)

      : 16.67;

    lastUpdateAt = now;

    const trackingReady =

      validVideo(video) &&

      freshTracking(now, cameraSession);

    const activeIds = new Set(

      characters.map(item => String(item.id))

    );

    for (const id of states.keys()) {

      if (!activeIds.has(id)) {

        states.delete(id);

      }

    }

    for (const character of characters) {

      const state = getState(character);

      if (!character.linked) {

        state.mode = "FREE";

        freeCount++;

        continue;

      }

      linkedCount++;

      if (!trackingReady) {

        holdCharacter(character);

        heldCount++;

        continue;

      }

      const track = findMatchingTrack(

        character,

        tracks,

        cameraSession

      );

      if (!track) {

        holdCharacter(character);

        heldCount++;

        continue;

      }

      followTrack(

        character,

        track,

        W,

        H,

        now,

        dt

      );

      followingCount++;

    }

  }

  /***********************************************
   * 09｜解除實體綁定
   ***********************************************/

 function unlink(id) {

  const module = getCharacterModule();

  if (!module) return false;

  const character = module.getCharacter(id);

  if (!character) return false;

  selectCharacter(id);

  if (!character.linked) {

    return true;

  }

  module.setLinked(id, false);

  const state = getState(character);

  state.mode = "FREE";

  state.lastPosition = {

    ...character.position

  };

  setAction("UNLINKED", {

    characterId: String(id)

  });

  emit(

    "mindspace:character-unlinked",

    {

      characterId: String(id),

      roleId: character.roleId,

      identity: character.identity,

      trackId: character.trackId,

      trackBornAt: character.trackBornAt,

      cameraSession: character.cameraSession,

      position: {

        ...character.position

      }

    }

  );

  console.info(

    "[Mindspace Character Control] 已解除綁定",

    id

  );

  return true;

}

  /***********************************************
   * 10｜重新綁定原本的實體作品
   *
   * 必須仍然是相同追蹤身分。
   ***********************************************/

  function relink(id) {

    const module = getCharacterModule();

    const tracker = getTracker();

    const scan = getScan();

    if (

      !module ||

      !tracker ||

      !scan ||

      !outputCanvas

    ) {

      return false;

    }

    const character = module.getCharacter(id);

    if (!character) return false;

    const cameraSession =

      scan.getStatus().cameraSession;

    if (

      !validVideo(

        document.getElementById("video")

      ) ||

      !freshTracking(

        performance.now(),

        cameraSession

      )

    ) {

      lastError = "目前沒有有效攝影機追蹤";

      return false;

    }

    const tracks = tracker.getPixelTracks(

      outputCanvas.width,

      outputCanvas.height

    );

    const track = findMatchingTrack(

      character,

      tracks,

      cameraSession

    );

    if (!track) {

      lastError = "找不到原本的實體作品";

      return false;

    }

    const occupied = module.getCharacters().some(

  function(other) {

    return (

      String(other.id) !== String(character.id) &&

      other.linked === true &&

      String(other.trackId) ===
        String(character.trackId) &&

      other.trackBornAt ===
        character.trackBornAt &&

      other.cameraSession ===
        character.cameraSession

    );

  }

);

if (occupied) {

  lastError = "此實體作品已綁定其他數位角色";

  return false;

}

module.setLinked(id, true);

selectCharacter(id);

    const state = getState(character);

    state.mode = "WAITING";

    lastError = "";

    setAction("RELINKED", {

      characterId: String(id)

    });

    return true;

  }

  /***********************************************
   * 11｜螢幕座標轉換
   *
   * 支援一般畫面與全螢幕 contain。
   ***********************************************/

  function getCanvasPoint(event) {

    if (!outputCanvas) return null;

    const rect =

      outputCanvas.getBoundingClientRect();

    const W = outputCanvas.width;

    const H = outputCanvas.height;

    if (

      rect.width <= 0 ||

      rect.height <= 0 ||

      W <= 0 ||

      H <= 0

    ) {

      return null;

    }

    const scale = Math.min(

      rect.width / W,

      rect.height / H

    );

    const displayWidth = W * scale;

    const displayHeight = H * scale;

    const offsetX =

      (rect.width - displayWidth) / 2;

    const offsetY =

      (rect.height - displayHeight) / 2;

    const x = (

      event.clientX -

      rect.left -

      offsetX

    ) / scale;

    const y = (

      event.clientY -

      rect.top -

      offsetY

    ) / scale;

    return {

      x,

      y,

      normalizedX: x / W,

      normalizedY: y / H,

      inside:

        x >= 0 &&

        x <= W &&

        y >= 0 &&

        y <= H

    };

  }

  /***********************************************
   * 12｜選取角色
   *
   * 依照實際繪製順序反向檢查。
   * 前方角色優先被選取。
   ***********************************************/


function hitTest(point) {

  const module = getCharacterModule();

  if (

    !module ||

    !outputCanvas ||

    !point ||

    !point.inside

  ) {

    return null;

  }

  const W = outputCanvas.width;

  const H = outputCanvas.height;

  const now = performance.now();

  const characters = module.getCharacters()

    .sort((a, b) => {

      return a.position.y - b.position.y;

    })

    .reverse();

  for (const character of characters) {

    if (

      !character.visible ||

      character.opacity <= 0

    ) {

      continue;

    }

    const bounds = module.getBounds(

      character.id,

      W,

      H

    );

    if (!bounds) continue;

    const transform =

      typeof module.getVisualTransform === "function"

        ? module.getVisualTransform(

            character.id,

            W,

            H,

            now

          )

        : {

            dx: 0,

            dy: 0,

            rotation: 0,

            scale: 1,

            opacity: 1

          };

    if (

      transform.opacity <= 0 ||

      transform.scale <= 0

    ) {

      continue;

    }

    const centerX =

      bounds.centerX + transform.dx;

    const centerY =

      bounds.centerY + transform.dy;

    const dx = point.x - centerX;

    const dy = point.y - centerY;

    const angle = -(

      character.rotation +

      transform.rotation

    );

    const localX =

      (

        dx * Math.cos(angle) -

        dy * Math.sin(angle)

      ) / transform.scale;

    const localY =

      (

        dx * Math.sin(angle) +

        dy * Math.cos(angle)

      ) / transform.scale;

    if (

      Math.abs(localX) <= bounds.width / 2 &&

      Math.abs(localY) <= bounds.height / 2

    ) {

      return character;

    }

  }

  return null;

}


  /***********************************************
   * 13｜選取狀態
   ***********************************************/

  function selectCharacter(id) {

    const module = getCharacterModule();

    if (!module) return false;

    const character = module.getCharacter(id);

    if (!character) return false;

    selectedId = String(id);

    setAction("SELECTED", {

      characterId: selectedId

    });

    return true;

  }

  /***********************************************
   * 14｜開始滑鼠或觸控操作
   ***********************************************/

  function onPointerDown(event) {

    if (

      !enabled ||

      !worldActive ||

      drag ||

      event.isPrimary === false

    ) {

      return;

    }

    if (

      event.pointerType === "mouse" &&

      event.button !== 0

    ) {

      return;

    }

    const point = getCanvasPoint(event);

    const character = hitTest(point);

    if (!character) {

      selectedId = null;

      return;

    }

    selectCharacter(character.id);

    drag = {

      characterId: String(character.id),

      pointerId: event.pointerId,

      startClientX: event.clientX,

      startClientY: event.clientY,

      offsetX:

        character.position.x -

        point.normalizedX,

      offsetY:

        character.position.y -

        point.normalizedY,

      moved: false

    };

    try {

      outputCanvas.setPointerCapture(

        event.pointerId

      );

    } catch (error) {

      console.warn(

        "[Mindspace Character Control]",

        error.message

      );

    }

    event.preventDefault();

  }

  /***********************************************
   * 15｜拖曳角色
   ***********************************************/

/***********************************************
 * EDGE REMOVE｜邊緣感應
 ***********************************************/

function getEdgeDistance(point) {

  if (!point) return Infinity;

  return Math.min(

    point.normalizedX,

    point.normalizedY,

    1 - point.normalizedX,

    1 - point.normalizedY

  );

}

function isRemoveEdge(point) {

  return getEdgeDistance(point) <=
    CONFIG.REMOVE_EDGE;

}

function updateEdgePreview(point) {

  if (!drag || !drag.moved) return;

  const module = getCharacterModule();

  const distance = getEdgeDistance(point);

  const amount = clamp(

    1 - distance / CONFIG.REMOVE_EDGE,

    0,

    1

  );

  module?.setEdgePreview(

    drag.characterId,

    amount

  );

  if (outputCanvas) {

    outputCanvas.style.outline =
      isRemoveEdge(point)

        ? "5px solid rgba(255, 110, 110, 0.65)"

        : "";

    outputCanvas.style.outlineOffset = "-5px";

  }

}

function clearEdgePreview(characterId) {

  getCharacterModule()?.setEdgePreview(

    characterId,

    0

  );

  if (outputCanvas) {

    outputCanvas.style.outline = "";

    outputCanvas.style.outlineOffset = "";

  }

}

  function onPointerMove(event) {

    if (!drag) {

      if (

        enabled &&

        worldActive &&

        outputCanvas &&

        event.pointerType === "mouse"

      ) {

        const point = getCanvasPoint(event);

        outputCanvas.style.cursor =

          hitTest(point)

            ? "grab"

            : "default";

      }

      return;

    }

    if (

      event.pointerId !== drag.pointerId ||

      !worldActive

    ) {

      return;

    }

    const module = getCharacterModule();

    if (!module) return;

    const point = getCanvasPoint(event);

    if (!point) return;

    const distance = Math.hypot(

      event.clientX - drag.startClientX,

      event.clientY - drag.startClientY

    );

    if (!drag.moved) {

      if (

        distance < CONFIG.DRAG_THRESHOLD

      ) {

        return;

      }

      const character = module.getCharacter(

        drag.characterId

      );

      if (!character) {

        finishDrag();

        return;

      }

      if (!unlink(drag.characterId)) {

        finishDrag();

        return;

      }

      drag.moved = true;

      setAction("DRAG_STARTED", {

        characterId: drag.characterId

      });

    }

    const x = clamp(

      point.normalizedX + drag.offsetX,

      0,

      1

    );

    const y = clamp(

      point.normalizedY + drag.offsetY,

      0,

      1

    );

    module.setPosition(

      drag.characterId,

      x,

      y

    );

   updateEdgePreview(point);

outputCanvas.style.cursor = "grabbing";

event.preventDefault();

  }

  /***********************************************
   * 16｜完成拖曳
   ***********************************************/

 
/***********************************************
 * 16｜完成拖曳與邊緣移除
 ***********************************************/

function finishDrag(remove = false) {

  if (!drag) return;

  const current = drag;

  drag = null;

  const module = getCharacterModule();

  clearEdgePreview(current.characterId);

  if (outputCanvas) {

    try {

      if (

        outputCanvas.hasPointerCapture(
          current.pointerId
        )

      ) {

        outputCanvas.releasePointerCapture(
          current.pointerId
        );

      }

    } catch (error) {

      console.warn(error.message);

    }

    outputCanvas.style.cursor = "default";

  }

  if (current.moved && remove) {

    const removed = module?.removeCharacter(
      current.characterId
    );

    if (removed) {

      states.delete(current.characterId);

      if (selectedId === current.characterId) {

        selectedId = null;

      }

      setAction("REMOVED", {

        characterId: current.characterId,

        reason: "SCREEN_EDGE"

      });

      return;

    }

  }

  if (current.moved) {

    const character = module?.getCharacter(

      current.characterId

    );

    setAction("DRAG_COMPLETED", {

      characterId: current.characterId,

      position: character?.position || null

    });

  }

}

function onPointerUp(event) {

  if (

    !drag ||

    drag.pointerId !== event.pointerId

  ) {

    return;

  }

  const point = getCanvasPoint(event);

  const shouldRemove = Boolean(

    event.type === "pointerup" &&

    drag.moved &&

    point &&

    isRemoveEdge(point)

  );

  finishDrag(shouldRemove);

}


  /***********************************************
   * 17｜雙擊解除綁定
   ***********************************************/

  function onDoubleClick(event) {

    if (!enabled || !worldActive) return;

    const point = getCanvasPoint(event);

    const character = hitTest(point);

    if (!character) return;

    selectCharacter(character.id);

    unlink(character.id);

    event.preventDefault();

  }

  /***********************************************
   * 18｜綁定畫布事件
   ***********************************************/

  function detachCanvas() {

    if (!outputCanvas) return;

    finishDrag();

    outputCanvas.removeEventListener(

      "pointerdown",

      onPointerDown

    );

    outputCanvas.removeEventListener(

      "pointermove",

      onPointerMove

    );

    outputCanvas.removeEventListener(

      "pointerup",

      onPointerUp

    );

    outputCanvas.removeEventListener(

      "pointercancel",

      onPointerUp

    );

    outputCanvas.removeEventListener(

      "lostpointercapture",

      onPointerUp

    );

    outputCanvas.removeEventListener(

      "dblclick",

      onDoubleClick

    );

    outputCanvas.style.touchAction = "";

    outputCanvas.style.cursor = "";

    outputCanvas = null;

  }

  function attachCanvas(element) {

    if (

      !(element instanceof HTMLCanvasElement)

    ) {

      return false;

    }

    if (outputCanvas === element) return true;

    detachCanvas();

    outputCanvas = element;

    outputCanvas.style.touchAction = "none";

    outputCanvas.addEventListener(

      "pointerdown",

      onPointerDown

    );

    outputCanvas.addEventListener(

      "pointermove",

      onPointerMove

    );

    outputCanvas.addEventListener(

      "pointerup",

      onPointerUp

    );

    outputCanvas.addEventListener(

      "pointercancel",

      onPointerUp

    );

    outputCanvas.addEventListener(

      "lostpointercapture",

      onPointerUp

    );

    outputCanvas.addEventListener(

      "dblclick",

      onDoubleClick

    );

    return true;

  }

  /***********************************************
   * 19｜取得選取角色
   ***********************************************/

  function getSelectedCharacter() {

    if (!selectedId) return null;

    return getCharacterModule()?.getCharacter(

      selectedId

    ) || null;

  }

  function unlinkSelected() {

    if (!selectedId) return false;

    return unlink(selectedId);

  }

  /***********************************************
   * 20｜診斷狀態
   ***********************************************/

  function getStatus() {

    return {

      version: CONFIG.VERSION,

      enabled,

      worldActive,

      canvasAttached: Boolean(outputCanvas),

      selectedId,

      dragging: Boolean(drag?.moved),
      pointerHeld: Boolean(drag),

      linkedCount,

      followingCount,

      heldCount,

      freeCount,

      lastAction,

      lastError,

      cameraSession: lastCameraSession,

      lastWorkerFrame,

      characters: Array.from(

        states.values()

      ).map(state => ({

        id: state.id,

        mode: state.mode,

        lastValidAt: state.lastValidAt,

        lastTrackId: state.lastTrackId,

        lastTrackBornAt: state.lastTrackBornAt,

        lastPosition: {

          ...state.lastPosition

        },

        updateCount: state.updateCount

      }))

    };

  }

  /***********************************************
   * 21｜啟用與停止控制
   ***********************************************/

  function start() {

    enabled = true;

    lastUpdateAt = 0;

  }

  function stop() {

    enabled = false;

    finishDrag();

    lastUpdateAt = 0;

    lastWorkerFrame = null;

    lastWorkerAt = -Infinity;

  }

  window.addEventListener(

    "blur",

    finishDrag

  );

  document.addEventListener(

    "visibilitychange",

    function () {

      if (document.hidden) {

        finishDrag();

        lastWorkerFrame = null;

        lastWorkerAt = -Infinity;

      }

    }

  );

  window.addEventListener(

    "pagehide",

    function () {

      stop();

      detachCanvas();

    }

  );

  /***********************************************
   * 22｜公開模組
   ***********************************************/

  window.MindspaceSpatialCharacterControl = {

    version: CONFIG.VERSION,

    start,

    stop,

    update,

    attachCanvas,

    detachCanvas,

    selectCharacter,

    getSelectedCharacter,

    unlink,

    unlinkSelected,

    relink,

    getStatus

  };

  /***********************************************
   * 23｜自動接入原本世界畫布
   ***********************************************/

  attachCanvas(

    document.getElementById("output")

  );

  console.log(

    "[Mindspace Character Control] V" +

    CONFIG.VERSION +

    " Ready"

  );

})();
