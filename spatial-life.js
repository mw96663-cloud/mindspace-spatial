
/*************************************************
 * Mindspace Spatial Life V1.0.0
 * STEP 03-B2
 *
 * 01 真實 AI 生命特質驗證
 * 02 多角色獨立生命狀態
 * 03 自主移動
 * 04 七種活動方式
 * 05 五種待機動態
 * 06 活動與休息循環
 * 07 平滑方向轉換
 * 08 世界邊界限制
 * 09 實體操作優先
 * 10 技能發動優先
 * 11 不額外呼叫 OpenAI
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialLife) return;

  const CONFIG = {

    VERSION: "1.1.0",

    MAX_CHARACTERS: 30,

    MAX_DT: 0.05,

    EDGE_PADDING: 12,

    MIN_SPEED: 12,

    MAX_SPEED: 110,

    TURN_SMOOTHING: 2.5,

    MIN_ACTIVITY_TIME: 3,

    MAX_ACTIVITY_TIME: 12

  };

  const TAU = Math.PI * 2;

  const states = new Map();

  let enabled = true;

  let lastUpdateAt = null;

  let updatedCount = 0;

  let movingCount = 0;

  let restingCount = 0;

  let pausedCount = 0;

  /***********************************************
   * 01｜基本工具
   ***********************************************/

  function clamp(value, min, max) {

    return Math.max(
      min,
      Math.min(max, value)
    );

  }

  function random(min, max) {

    return min + Math.random() * (max - min);

  }

  function getRenderer() {

    return window.MindspaceSpatialCharacter;

  }

  function identityTransform() {

    return {

      dx: 0,

      dy: 0,

      rotation: 0,

      scale: 1,

      opacity: 1

    };

  }

  /***********************************************
   * 02｜確認真實 AI 生命特質
   ***********************************************/

  function validProfile(profile) {

    const ai = window.MindspaceSpatialAI;

    if (

      !profile ||

      !ai ||

      typeof ai.validateLifeProfile !== "function" ||

      !ai.validateLifeProfile(profile)

    ) {

      return false;

    }

    const provenance = profile.provenance;

    return Boolean(

      provenance &&

      provenance.provider === "OpenAI" &&

      provenance.verified === true &&

      provenance.responseId &&

      provenance.requestId

    );

  }

  /***********************************************
   * 03｜建立角色獨立生命狀態
   ***********************************************/

  function createState(character) {

    const profile = character.lifeProfile;

    return {

      id: String(character.id),

      revision: character.revision,

      profileRequestId:
        profile.provenance.requestId,

      profile: JSON.parse(
        JSON.stringify(profile)
      ),

      mode: "RESTING",

      phase: random(0, TAU),

      direction: random(0, TAU),

      targetDirection: random(0, TAU),

      directionTime: random(2, 5),

      remainingTime: random(1, 3),

      velocityX: 0,

      velocityY: 0,

      rollAngle: 0,

      transform: identityTransform(),

      updatedAt: Date.now()

    };

  }

  function getState(character) {

    const id = String(character.id);

    const profile = character.lifeProfile;

    if (!validProfile(profile)) {

      states.delete(id);

      return null;

    }

    let state = states.get(id);

    if (

      !state ||

      state.revision !== character.revision ||

      state.profileRequestId !==
        profile.provenance.requestId

    ) {

      if (

        !state &&

        states.size >= CONFIG.MAX_CHARACTERS

      ) {

        return null;

      }

      state = createState(character);

      states.set(id, state);

    }

    return state;

  }

  /***********************************************
   * 04｜活動與休息時間
   ***********************************************/

  function startRest(state) {

    state.mode = "RESTING";

    state.remainingTime =

      state.profile.restInterval *

      random(0.7, 1.3);

  }

  function startActivity(state) {

    const profile = state.profile;

    if (

      profile.movementType === "STATIONARY" ||

      profile.movementSpeed <= 0 ||

      profile.autonomy <= 0

    ) {

      startRest(state);

      return;

    }

    state.mode = "MOVING";

    state.remainingTime =

      CONFIG.MIN_ACTIVITY_TIME +

      profile.energy *

      (

        CONFIG.MAX_ACTIVITY_TIME -

        CONFIG.MIN_ACTIVITY_TIME

      );

    state.targetDirection = random(0, TAU);

    state.directionTime = random(2, 5);

  }

  function updateActivity(state, dt) {

    state.remainingTime -= dt;

    if (state.remainingTime > 0) {

      return;

    }

    if (state.mode === "MOVING") {

      startRest(state);

      return;

    }

    if (

      Math.random() <=

      state.profile.autonomy

    ) {

      startActivity(state);

    } else {

      startRest(state);

    }

  }

  /***********************************************
   * 05｜確認兒童控制權
   ***********************************************/

  function getControlStatus() {

    const control =
      window.MindspaceSpatialCharacterControl;

    if (

      !control ||

      typeof control.getStatus !== "function"

    ) {

      return null;

    }

    return control.getStatus();

  }

 
function getActiveSkillIds() {

  const skill =

    window.MindspaceSpatialSkill;

  if (

    !skill ||

    typeof skill.getActiveCharacterIds !== "function"

  ) {

    return new Set();

  }

  return new Set(

    skill.getActiveCharacterIds()

  );

}

    const skill =
      window.MindspaceSpatialSkill;

    const ids = new Set();

    if (

      !skill ||

      typeof skill.getStatus !== "function"

    ) {

      return ids;

    }

    const status = skill.getStatus();

    for (const item of status.activeSkills || []) {

      ids.add(String(item.characterId));

    }

    return ids;

  }

 
function getPauseReason(

  character,

  controlStatus,

  activeSkillIds

) {

  if (!character.visible) {

    return "HIDDEN";

  }

  if (

    !controlStatus ||

    !controlStatus.enabled ||

    !controlStatus.worldActive

  ) {

    return "CONTROL_UNAVAILABLE";

  }

  if (

    controlStatus.pointerHeld &&

    String(controlStatus.selectedId) ===

      String(character.id)

  ) {

    return "CHILD_DRAGGING";

  }

  if (

    activeSkillIds.has(

      String(character.id)

    )

  ) {

    return "SKILL_ACTIVE";

  }

  if (character.linked) {

    return "PHYSICAL_LINKED";

  }

  return "";

}


  /***********************************************
   * 06｜平滑轉向
   ***********************************************/

  function updateDirection(state, dt) {

    state.directionTime -= dt;

    if (state.directionTime <= 0) {

      state.targetDirection +=

        random(-1.4, 1.4);

      state.directionTime = random(2, 6);

    }

    const difference = Math.atan2(

      Math.sin(

        state.targetDirection -

        state.direction

      ),

      Math.cos(

        state.targetDirection -

        state.direction

      )

    );

    const amount =

      1 - Math.exp(

        -CONFIG.TURN_SMOOTHING * dt

      );

    state.direction += difference * amount;

  }

  /***********************************************
   * 07｜計算自主移動速度
   ***********************************************/

  function getSpeed(state, W, H) {

    const profile = state.profile;

    if (profile.movementSpeed <= 0) {

      return 0;

    }

    const base =

      CONFIG.MIN_SPEED +

      profile.movementSpeed *

      (

        CONFIG.MAX_SPEED -

        CONFIG.MIN_SPEED

      );

    const screenScale =

      clamp(

        Math.min(W, H) / 720,

        0.5,

        1.8

      );

    const factors = {

      STATIONARY: 0,

      WALK: 0.75,

      HOP: 0.85,

      FLOAT: 0.45,

      FLY: 1.15,

      SWIM: 0.9,

      ROLL: 1

    };

    return (

      base *

      screenScale *

      factors[profile.movementType] *

      (0.4 + profile.energy * 0.6)

    );

  }

  /***********************************************
   * 08｜世界邊界限制
   ***********************************************/

  function moveCharacter(

    character,

    state,

    W,

    H,

    dt

  ) {

    const renderer = getRenderer();

    const bounds = renderer.getBounds(

      character.id,

      W,

      H

    );

    if (!bounds) return;

    const speed = getSpeed(state, W, H);

    const moving = state.mode === "MOVING";

    const targetVX = moving

      ? Math.cos(state.direction) * speed

      : 0;

    const targetVY = moving

      ? Math.sin(state.direction) * speed

      : 0;

    const smooth = 1 - Math.exp(-5 * dt);

    state.velocityX +=

      (targetVX - state.velocityX) * smooth;

    state.velocityY +=

      (targetVY - state.velocityY) * smooth;

    let x =

      character.position.x * W +

      state.velocityX * dt;

    let y =

      character.position.y * H +

      state.velocityY * dt;

    
const radius = Math.hypot(

  bounds.width,

  bounds.height

) * 0.55 +

  Math.min(

    Math.max(

      bounds.width,

      bounds.height

    ) * 0.12,

    28

  );


    const padding = CONFIG.EDGE_PADDING;

    const marginX = Math.min(

      W / 2,

      radius + padding

    );

    const marginY = Math.min(

      H / 2,

      radius + padding

    );

    const minX = marginX;

    const maxX = W - marginX;

    const minY = marginY;

    const maxY = H - marginY;

    let hitEdge = false;

    if (x < minX || x > maxX) {

      state.velocityX *= -1;

      hitEdge = true;

    }

    if (y < minY || y > maxY) {

      state.velocityY *= -1;

      hitEdge = true;

    }

    x = clamp(x, minX, maxX);

    y = clamp(y, minY, maxY);

    if (hitEdge) {

      state.direction = Math.atan2(

        H / 2 - y,

        W / 2 - x

      );

      state.targetDirection =

        state.direction;

      state.directionTime = random(2, 4);

    }

    renderer.setPosition(

      character.id,

      x / W,

      y / H

    );

  }

  /***********************************************
   * 09｜待機生命動態
   ***********************************************/

  function idleTransform(state, size) {

    const profile = state.profile;

    const t = state.phase;

    const amount =

      0.35 + profile.energy * 0.65;

    const transform = identityTransform();

    switch (profile.idleMotion) {

      case "BREATH":

        transform.scale =

          1 + Math.sin(t * 1.5) *

          0.025 * amount;

        break;

      case "SWAY":

        transform.rotation =

          Math.sin(t * 1.4) *

          0.055 * amount;

        break;

      case "BOB":

        transform.dy =

          Math.sin(t * 1.8) *

          Math.min(size * 0.035, 10) *

          amount;

        break;

      case "PULSE":

        transform.scale =

          1 + Math.sin(t * 2.2) *

          0.035 * amount;

        break;

      case "NONE":

      default:

        break;

    }

    return transform;

  }

  /***********************************************
   * 10｜自主活動動態
   ***********************************************/

  function movementTransform(

    state,

    size,

    dt

  ) {

    const transform = identityTransform();

    const profile = state.profile;

    const t = state.phase;

    const amount =

      0.35 + profile.energy * 0.65;

    const amplitude = Math.min(

      size * 0.12,

      28

    ) * amount;

    switch (profile.movementType) {

      case "WALK":

        transform.dy =

          -Math.abs(Math.sin(t * 6)) *

          amplitude * 0.35;

        transform.rotation =

          Math.sin(t * 6) * 0.045;

        break;

      case "HOP":

        transform.dy =

          -Math.abs(Math.sin(t * 2.8)) *

          amplitude;

        transform.scale =

          1 + Math.sin(t * 5.6) * 0.025;

        break;

      case "FLOAT":

        transform.dy =

          Math.sin(t * 1.7) *

          amplitude * 0.65;

        transform.rotation =

          Math.sin(t * 0.9) * 0.045;

        break;

      case "FLY":

        transform.dy =

          Math.sin(t * 2.1) *

          amplitude * 0.8;

        transform.rotation =

          Math.sin(t * 1.3) * 0.09;

        break;

      case "SWIM":

        transform.dy =

          Math.sin(t * 2.4) *

          amplitude * 0.4;

        transform.rotation =

          Math.sin(t * 2.4) * 0.12;

        break;

      case "ROLL":

        state.rollAngle +=

          Math.hypot(

            state.velocityX,

            state.velocityY

          ) /

          Math.max(size / 2, 10) *

          dt *

          (

            state.velocityX >= 0

              ? 1

              : -1

          );

        transform.rotation =

          state.rollAngle;

        break;

      case "STATIONARY":

      default:

        break;

    }

    return transform;

  }

  /***********************************************
   * 11｜平滑生命動態
   ***********************************************/

  function smoothTransform(

    state,

    target,

    dt

  ) {

    const amount =

      1 - Math.exp(-8 * dt);

    const current = state.transform;

    current.dx +=

      (target.dx - current.dx) * amount;

    current.dy +=

      (target.dy - current.dy) * amount;

    const angleDifference = Math.atan2(

      Math.sin(

        target.rotation -

        current.rotation

      ),

      Math.cos(

        target.rotation -

        current.rotation

      )

    );

    current.rotation +=

      angleDifference * amount;

    current.scale +=

      (target.scale - current.scale) *

      amount;

    current.opacity = 1;

  }

  /***********************************************
   * 12｜暫停自主活動
   ***********************************************/

  function pauseState(state, reason) {

    state.mode = reason;

    state.velocityX = 0;

    state.velocityY = 0;

    state.transform = identityTransform();

  }

  /***********************************************
   * 13｜每一幀更新角色
   ***********************************************/

  function updateCharacter(

    character,

    W,

    H,

    dt,

    controlStatus,

    activeSkillIds

  ) {

    const state = getState(character);

    if (!state) return;

    const pauseReason = getPauseReason(

      character,

      controlStatus,

      activeSkillIds

    );

   
if (pauseReason === "PHYSICAL_LINKED") {

  state.mode = "PHYSICAL_LINKED";

  state.velocityX = 0;

  state.velocityY = 0;

  state.phase +=

    dt * (0.5 + state.profile.energy);

  const target = identityTransform();

  // 實體連結時只允許微小呼吸效果。
  // 不改變實體追蹤位置與旋轉角度。

  if (

    state.profile.idleMotion === "BREATH" ||

    state.profile.idleMotion === "PULSE"

  ) {

    target.scale =

      1 +

      Math.sin(state.phase * 1.5) *

      0.012 *

      state.profile.energy;

  }

  smoothTransform(

    state,

    target,

    dt

  );

  pausedCount++;

  return;

}

if (pauseReason) {

  pauseState(state, pauseReason);

  pausedCount++;

  return;

}

    if (

      state.mode !== "MOVING" &&

      state.mode !== "RESTING"

    ) {

      startRest(state);

    }

    state.phase +=

      dt * (0.5 + state.profile.energy);

    updateActivity(state, dt);

    updateDirection(state, dt);

    if (

      state.mode === "MOVING" ||

      Math.abs(state.velocityX) > 0.1 ||

      Math.abs(state.velocityY) > 0.1

    ) {

      moveCharacter(

        character,

        state,

        W,

        H,

        dt

      );

    }

    const renderer = getRenderer();

    const bounds = renderer.getBounds(

      character.id,

      W,

      H

    );

    if (!bounds) return;

    const size = Math.max(

      bounds.width,

      bounds.height

    );

    const transform =

      state.mode === "MOVING"

        ? movementTransform(state, size, dt)

        : idleTransform(state, size);

    smoothTransform(

      state,

      transform,

      dt

    );

    if (state.mode === "MOVING") {

      movingCount++;

    } else {

      restingCount++;

    }

    state.updatedAt = Date.now();

    updatedCount++;

  }

  /***********************************************
   * 14｜世界更新接口
   ***********************************************/

  function update(

    W,

    H,

    now = performance.now()

  ) {

    if (

      !enabled ||

      document.hidden ||

      W <= 0 ||

      H <= 0

    ) {

      lastUpdateAt = null;

      return;

    }

    const renderer = getRenderer();

    if (!renderer) return;

    const dt = lastUpdateAt === null

      ? 1 / 60

      : clamp(

          (now - lastUpdateAt) / 1000,

          0,

          CONFIG.MAX_DT

        );

    lastUpdateAt = now;

    movingCount = 0;

    restingCount = 0;

    pausedCount = 0;

    const characters = renderer.getCharacters();

    const activeIds = new Set(

      characters.map(function(item) {

        return String(item.id);

      })

    );

    for (const id of states.keys()) {

      if (!activeIds.has(id)) {

        states.delete(id);

      }

    }

    const controlStatus = getControlStatus();

    const activeSkillIds = getActiveSkillIds();

    for (const character of characters) {

      updateCharacter(

        character,

        W,

        H,

        dt,

        controlStatus,

        activeSkillIds

      );

    }

  }

  /***********************************************
   * 15｜取得角色生命動態
   ***********************************************/

  function getTransform(characterId) {

    if (!enabled || document.hidden) {

      return identityTransform();

    }

    const state = states.get(

      String(characterId)

    );

    if (!state) {

      return identityTransform();

    }

    return {

      ...state.transform

    };

  }

  /***********************************************
   * 16｜啟用與停止
   ***********************************************/

  function start() {

    enabled = true;

    lastUpdateAt = null;

  }

  function stop() {

    enabled = false;

    lastUpdateAt = null;

    for (const state of states.values()) {

      pauseState(state, "DISABLED");

    }

  }

  function reset() {

    states.clear();

    lastUpdateAt = null;

    updatedCount = 0;

    movingCount = 0;

    restingCount = 0;

    pausedCount = 0;

  }

  /***********************************************
   * 17｜診斷資訊
   ***********************************************/

  function getStatus() {

    return {

      version: CONFIG.VERSION,

      enabled: enabled,

      characterCount: states.size,

      updatedCount: updatedCount,

      movingCount: movingCount,

      restingCount: restingCount,

      pausedCount: pausedCount,

      characters: Array.from(

        states.values()

      ).map(function(state) {

        return {

          id: state.id,

          revision: state.revision,

          mode: state.mode,

          personality:

            state.profile.personality,

          movementType:

            state.profile.movementType,

          energy:

            state.profile.energy,

          autonomy:

            state.profile.autonomy,

          remainingTime:

            state.remainingTime,

          transform: {

            ...state.transform

          },

          updatedAt: state.updatedAt

        };

      })

    };

  }

  /***********************************************
   * 18｜頁面生命週期
   ***********************************************/

  document.addEventListener(

    "visibilitychange",

    function() {

      lastUpdateAt = null;

    }

  );

  /***********************************************
   * 19｜公開接口
   ***********************************************/

  window.MindspaceSpatialLife = {

    version: CONFIG.VERSION,

    update: update,

    getTransform: getTransform,

    getStatus: getStatus,

    start: start,

    stop: stop,

    reset: reset

  };

  console.info(

    "[Mindspace Spatial Life] V" +

    CONFIG.VERSION +

    " Ready"

  );

})();
