/*************************************************
 * Mindspace Spatial Skill V1.0.0
 *
 * STEP 03-A2｜獨立 AI 技能渲染引擎
 *
 * 01 真實 OpenAI 技能指令
 * 02 多角色獨立技能
 * 03 八種視覺效果
 * 04 多色粒子與動態光束
 * 05 角色動態變換
 * 06 角色位置與尺寸同步
 * 07 保留實體追蹤關係
 * 08 預留 AI 身體部位定位
 * 09 預留技能記憶接口
 * 10 不額外呼叫 OpenAI
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialSkill) return;

  const CONFIG = {

    VERSION: "1.3.1",

    MAX_ACTIVE: 24,

    MAX_EFFECTS: 4,

    MAX_PARTICLES: 80,

    MAX_REPEAT_TIME: 60000,

    MAX_REQUESTS: 200

  };

  const active = new Map();

  const acceptedRequests = new Set();

  let completedCount = 0;

  let failedCount = 0;

  let lastError = "";

  let lastSkill = null;

  const TAU = Math.PI * 2;

  /***********************************************
   * 01｜基本工具
   ***********************************************/

  function clamp(v, min, max) {

    return Math.max(min, Math.min(max, v));

  }

  function number(v, min, max, fallback) {

    return Number.isFinite(v)

      ? clamp(v, min, max)

      : fallback;

  }

  function clone(value) {

    return JSON.parse(JSON.stringify(value));

  }

  function emit(name, detail) {

    window.dispatchEvent(

      new CustomEvent(name, {

        detail: detail || {}

      })

    );

  }

  function getRenderer() {

    return window.MindspaceSpatialCharacter || null;

  }

  function getCharacter(id) {

    const renderer = getRenderer();

    return renderer

      ? renderer.getCharacter(id)

      : null;

  }

  function getBounds(id, W, H) {

    const renderer = getRenderer();

    return renderer

      ? renderer.getBounds(id, W, H)

      : null;

  }

  function noise(seed) {

    const n = Math.sin(

      seed * 127.1 + 311.7

    ) * 43758.5453;

    return n - Math.floor(n);

  }

  function rgba(hex, alpha) {

    const value = parseInt(

      hex.slice(1),

      16

    );

    return "rgba(" +

      ((value >> 16) & 255) + "," +

      ((value >> 8) & 255) + "," +

      (value & 255) + "," +

      clamp(alpha, 0, 1) + ")";

  }

  function colorOf(effect, index) {

    return effect.colors[

      index % effect.colors.length

    ];

  }

  /***********************************************
   * 02｜驗證技能效果
   ***********************************************/

  function normalizeEffect(raw) {

    if (!raw || typeof raw !== "object") {

      return null;

    }

    const types = [

      "PARTICLE",

      "BEAM",

      "TRAIL",

      "AURA",

      "BURST",

      "RAIN",

      "WAVE",

      "MOTION"

    ];

    if (!types.includes(raw.type)) {

      return null;

    }

    const colors = Array.isArray(raw.colors)

      ? raw.colors.filter(function(color) {

          return (

            typeof color === "string" &&

            /^#[0-9a-fA-F]{6}$/.test(color)

          );

        }).slice(0, 5)

      : [];

    return {

      type: raw.type,

      part: String(raw.part || "").slice(0, 100),

      direction: [

        "LEFT", "RIGHT", "UP",

        "DOWN", "OUTWARD", "FORWARD"

      ].includes(raw.direction)

        ? raw.direction

        : "OUTWARD",

      colors: colors.length

        ? colors

        : ["#FFFFFF"],

      shape: [

        "CIRCLE", "STAR", "HEART",

        "DIAMOND", "SPARK", "BRICK"

      ].includes(raw.shape)

        ? raw.shape

        : "SPARK",

      motion: [

        "FLOAT", "FLY", "JUMP",

        "SPIN", "SHAKE", "TELEPORT",

        "NONE"

      ].includes(raw.motion)

        ? raw.motion

        : "NONE",

      duration: number(

        raw.duration, 0.5, 15, 3

      ),

      size: number(

        raw.size, 0.1, 3, 1

      ),

      speed: number(

        raw.speed, 0.1, 3, 1

      ),

      intensity: number(

        raw.intensity, 0.1, 1, 0.7

      ),

      count: Math.round(

        number(

          raw.count,

          1,

          CONFIG.MAX_PARTICLES,

          30

        )

      ),

      gravity: number(

        raw.gravity, -1, 1, 0

      ),

      trigger: raw.trigger === "END"

        ? "END"

        : "IMMEDIATE",

      anchor: null

    };

  }

  /***********************************************
   * 03｜技能時間安排
   ***********************************************/

  function prepareEffects(rawEffects) {

    const effects = rawEffects

      .slice(0, CONFIG.MAX_EFFECTS)

      .map(normalizeEffect)

      .filter(Boolean);

    let mainDuration = 0;

    for (const effect of effects) {

      if (effect.trigger === "IMMEDIATE") {

        mainDuration = Math.max(

          mainDuration,

          effect.duration

        );

      }

    }

    let totalDuration = 0;

    for (const effect of effects) {

      effect.delay =

        effect.trigger === "END"

          ? mainDuration

          : 0;

      totalDuration = Math.max(

        totalDuration,

        effect.delay + effect.duration

      );

    }

    return {

      effects: effects,

      duration: totalDuration

    };

  }

  /***********************************************
   * 04｜建立技能
   ***********************************************/
 /***********************************************
 * V1.1.0｜技能部位定位驗證
 ***********************************************/

function requiresPartAnchor(effect) {

  if (!effect || effect.type === "MOTION") {

    return false;

  }

  const part = String(

    effect.part || ""

  ).trim();

  if (!part) {

    return false;

  }

  return !/^(全身|整個身體|身體周圍|角色周圍|整體)$/.test(
    part
  );

}


function applySkillAnchors(

  effects,

  character,

  anchors

) {

  for (const effect of effects) {

    if (!requiresPartAnchor(effect)) {

      continue;

    }

    const part = String(
      effect.part
    ).trim();

    const matches = anchors.filter(

      function(item) {

        return (

          item &&

          item.part === part &&

          item.characterId === character.id &&

          item.characterRevision ===
            character.revision &&

          item.provider === "OpenAI" &&

          item.verified === true &&

          item.responseId &&

          item.requestId &&

          item.coordinateSpace ===
            "CROPPED_CHARACTER" &&

          Number.isFinite(item.u) &&

          Number.isFinite(item.v) &&

          item.u >= 0 &&

          item.u <= 1 &&

          item.v >= 0 &&

          item.v <= 1

        );

      }

    );

    if (matches.length !== 1) {

      throw new Error(

        "尚未取得有效的技能部位：" + part

      );

    }

    const anchor = matches[0];

    effect.anchor = {

      u: anchor.u,

      v: anchor.v,

      part: part,

      characterRevision:
        character.revision,

      source: "CHILD_POINTING_OPENAI",

      responseId: anchor.responseId,

      requestId: anchor.requestId

    };

  }

  return effects;

}
 function play(

  characterId,

  skill,

  provenance,

  anchors = []

) {
    if (

      !provenance ||

      provenance.provider !== "OpenAI" ||

      provenance.verified !== true ||

      !provenance.responseId ||

      !provenance.requestId

    ) {

      throw new Error(

        "技能缺少真實 OpenAI 來源資料"

      );

    }

    const requestId = String(

      provenance.requestId

    );

    if (acceptedRequests.has(requestId)) {

      return null;

    }

    const character = getCharacter(characterId);

    if (!character) {

      throw new Error(

        "指定角色尚未完成圖片渲染"

      );

    }

    if (

      !skill ||

      !Array.isArray(skill.effects)

    ) {

      throw new Error("技能資料不完整");

    }

    const prepared = prepareEffects(

      skill.effects

    );
/***********************************************
 * 技能發動前完成部位定位
 ***********************************************/

if (!Array.isArray(anchors)) {

  throw new Error(

    "技能定位資料格式錯誤"

  );

}

applySkillAnchors(

  prepared.effects,

  character,

  anchors

);
    if (!prepared.effects.length) {

      throw new Error("沒有可執行的技能效果");

    }

    if (active.size >= CONFIG.MAX_ACTIVE) {

      throw new Error(

        "目前同時發動的技能已達上限"

      );

    }

    const id = crypto.randomUUID();

    const item = {

      id: id,

      characterId: String(characterId),
characterRevision: character.revision,

anchors: clone(anchors),
      name: String(

        skill.name || "想像技能"

      ).slice(0, 100),

      description: String(

        skill.description || ""

      ).slice(0, 1000),

      effects: prepared.effects,

      duration: prepared.duration,

      repeat: skill.repeat === true,

      startedAt: performance.now(),

      seed: Math.random() * 10000,

      provenance: clone(provenance)

    };
// 再次發動或修改既有技能時，
// 停止同角色的舊效果，避免重複疊加。

if (

  skill.operation === "PLAY" ||

  skill.operation === "MODIFY"

) {

  stop(

    characterId,

    item.name

  );

}
    active.set(id, item);

    acceptedRequests.add(requestId);

    while (

      acceptedRequests.size >

      CONFIG.MAX_REQUESTS

    ) {

      acceptedRequests.delete(

        acceptedRequests.values().next().value

      );

    }

    lastSkill = item.name;

    lastError = "";

   emit("mindspace:skill-started", {

  id: item.id,

  characterId: item.characterId,

  characterRevision:
    item.characterRevision,

  name: item.name,

  description: item.description,

  anchors: clone(item.anchors),

  skill: {

    operation:
      skill.operation || "CREATE",

    targetSkill:
      skill.targetSkill || "",

    name: item.name,

    description: item.description,

    repeat: item.repeat,

    effects: item.effects.map(

      function(effect) {

        const saved = clone(effect);

        delete saved.anchor;

        delete saved.delay;

        return saved;

      }

    )

  },

  provenance: clone(item.provenance)

});

    console.info(

      "[Mindspace Skill] 技能已建立",

      item.name,

      item.characterId

    );

    return id;

  }

  /***********************************************
   * 05｜技能時間
   ***********************************************/

  function elapsedOf(item, now) {

    const elapsed = Math.max(

      0,

      (now - item.startedAt) / 1000

    );

    if (item.repeat && item.duration > 0) {

      return elapsed % item.duration;

    }

    return elapsed;

  }

  function effectTime(item, effect, now) {

    const elapsed = elapsedOf(item, now);

    const t = elapsed - effect.delay;

    if (t < 0 || t >= effect.duration) {

      return null;

    }

    return t;

  }

  /***********************************************
   * 06｜技能方向
   ***********************************************/

  function directionOf(effect, seed) {

    switch (effect.direction) {

      case "LEFT":

        return Math.PI;

      case "RIGHT":

      case "FORWARD":

        return 0;

      case "UP":

        return -Math.PI / 2;

      case "DOWN":

        return Math.PI / 2;

      default:

        return noise(seed) * TAU;

    }

  }

  /***********************************************
   * 07｜角色動態變換
   *
   * 只改變繪製位置，不改變追蹤資料。
   ***********************************************/

  function getTransform(

    characterId,

    W,

    H,

    now = performance.now()

  ) {

    const result = {

      dx: 0,

      dy: 0,

      rotation: 0,

      scale: 1,

      opacity: 1

    };

    const bounds = getBounds(

      characterId, W, H

    );

    if (!bounds) return result;

    const base = Math.max(

      bounds.width,

      bounds.height

    );

    for (const item of active.values()) {

   if (

  item.characterId !== String(characterId)

) continue;

const character = getCharacter(characterId);

if (

  !character ||

  character.revision !==

    item.characterRevision

) {

  continue;

}

const elapsed = now - item.startedAt;

const duration = item.repeat

  ? CONFIG.MAX_REPEAT_TIME

  : item.duration * 1000;

if (

  elapsed < 0 ||

  elapsed >= duration

) {

  continue;

}
      for (const effect of item.effects) {

        if (effect.type !== "MOTION") {

          continue;

        }

        const t = effectTime(

          item, effect, now

        );

        if (t === null) continue;

        const p = t / effect.duration;

        const envelope = Math.sin(

          p * Math.PI

        );

        const amount =

          base *

          effect.size *

          effect.intensity;

        switch (effect.motion) {

          case "FLOAT":

            result.dy -=

              amount * 0.25 *

              Math.sin(t * 3 * effect.speed) *

              envelope;

            break;

          case "FLY":

            result.dy -=

              amount * 0.8 * envelope;

            result.dx +=

              amount * 0.5 *

              Math.sin(p * TAU);

            break;

          case "JUMP":

            result.dy -=

              amount * 0.7 *

              Math.abs(

                Math.sin(

                  p * Math.PI * 2

                )

              );

            break;

          case "SPIN":

            result.rotation +=

              p * TAU *

              Math.max(

                1,

                Math.round(effect.speed)

              );

            break;

          case "SHAKE":

            result.dx +=

              Math.sin(t * 25) *

              amount * 0.08 *

              envelope;

            break;

          case "TELEPORT":

            result.opacity *=

              1 - 0.95 * envelope;

            result.dx +=

              amount * 0.8 * envelope;

            result.scale *=

              1 - 0.3 * envelope;

            break;

        }

      }

    }

    result.dx = clamp(

      result.dx, -W * 0.3, W * 0.3

    );

    result.dy = clamp(

      result.dy, -H * 0.3, H * 0.3

    );

    return result;

  }

  /***********************************************
   * 08｜效果位置
   *
   * A3 將提供真正的 AI 部位座標。
   ***********************************************/

  function originOf(

    item,

    effect,

    character,

    bounds,

    W,

    H,

    now

  ) {

   
const renderer = getRenderer();

const transform =

  renderer &&

  typeof renderer.getVisualTransform === "function"

    ? renderer.getVisualTransform(

        item.characterId,

        W,

        H,

        now

      )

    : getTransform(

        item.characterId,

        W,

        H,

        now

      );


    const anchor = effect.anchor || {

      u: 0.5,

      v: 0.5

    };

    const rotation =

      character.rotation +

      transform.rotation;

    const x =

      (anchor.u - 0.5) *

      bounds.width *

      transform.scale;

    const y =

      (anchor.v - 0.5) *

      bounds.height *

      transform.scale;

    return {

      x:

        bounds.centerX +

        transform.dx +

        x * Math.cos(rotation) -

        y * Math.sin(rotation),

      y:

        bounds.centerY +

        transform.dy +

        x * Math.sin(rotation) +

        y * Math.cos(rotation),

      base: Math.max(

        bounds.width,

        bounds.height

      ) * transform.scale,

      rotation: rotation

    };

  }

  function setAnchor(

    skillId,

    effectIndex,

    anchor

  ) {

    const item = active.get(skillId);

    if (!item) return false;

    const effect = item.effects[effectIndex];

    if (

      !effect ||

      !anchor ||

      !Number.isFinite(anchor.u) ||

      !Number.isFinite(anchor.v)

    ) {

      return false;

    }

    effect.anchor = {

      u: clamp(anchor.u, 0, 1),

      v: clamp(anchor.v, 0, 1)

    };

    return true;

  }

  /***********************************************
   * 09｜粒子造型
   ***********************************************/

  function drawShape(

    ctx,

    shape,

    x,

    y,

    radius,

    color,

    alpha,

    rotation = 0

  ) {

    if (radius <= 0 || alpha <= 0) return;

    ctx.save();

    try {

      ctx.translate(x, y);

      ctx.rotate(rotation);

      ctx.globalAlpha *= clamp(alpha, 0, 1);

      ctx.fillStyle = color;

      ctx.beginPath();

      switch (shape) {

        case "STAR":

          for (let i = 0; i < 10; i++) {

            const angle =

              i * Math.PI / 5 -

              Math.PI / 2;

            const r = i % 2 === 0

              ? radius

              : radius * 0.42;

            const px = Math.cos(angle) * r;

            const py = Math.sin(angle) * r;

            if (i === 0) {

              ctx.moveTo(px, py);

            } else {

              ctx.lineTo(px, py);

            }

          }

          ctx.closePath();

          break;

        case "HEART":

          ctx.moveTo(0, radius);

          ctx.bezierCurveTo(

            -radius * 2,

            -radius * 0.3,

            -radius,

            -radius * 1.5,

            0,

            -radius * 0.5

          );

          ctx.bezierCurveTo(

            radius,

            -radius * 1.5,

            radius * 2,

            -radius * 0.3,

            0,

            radius

          );

          ctx.closePath();

          break;

        case "DIAMOND":

          ctx.moveTo(0, -radius);

          ctx.lineTo(radius * 0.65, 0);

          ctx.lineTo(0, radius);

          ctx.lineTo(-radius * 0.65, 0);

          ctx.closePath();

          break;

        case "BRICK":

          // Plus-Plus 風格雙十字粒子

          ctx.scale(radius / 3, radius / 3);

          ctx.moveTo(-3, -1);

          ctx.lineTo(-2, -1);

          ctx.lineTo(-2, -2);

          ctx.lineTo(-1, -2);

          ctx.lineTo(-1, -1);

          ctx.lineTo(1, -1);

          ctx.lineTo(1, -2);

          ctx.lineTo(2, -2);

          ctx.lineTo(2, -1);

          ctx.lineTo(3, -1);

          ctx.lineTo(3, 1);

          ctx.lineTo(2, 1);

          ctx.lineTo(2, 2);

          ctx.lineTo(1, 2);

          ctx.lineTo(1, 1);

          ctx.lineTo(-1, 1);

          ctx.lineTo(-1, 2);

          ctx.lineTo(-2, 2);

          ctx.lineTo(-2, 1);

          ctx.lineTo(-3, 1);

          ctx.closePath();

          break;

        case "SPARK":

          ctx.moveTo(0, -radius);

          ctx.lineTo(radius * 0.2, -radius * 0.2);

          ctx.lineTo(radius, 0);

          ctx.lineTo(radius * 0.2, radius * 0.2);

          ctx.lineTo(0, radius);

          ctx.lineTo(-radius * 0.2, radius * 0.2);

          ctx.lineTo(-radius, 0);

          ctx.lineTo(-radius * 0.2, -radius * 0.2);

          ctx.closePath();

          break;

        default:

          ctx.arc(0, 0, radius, 0, TAU);

          break;

      }

      ctx.fill();

    } finally {

      ctx.restore();

    }

  }

  /***********************************************
   * 10｜PARTICLE 粒子與火焰
   ***********************************************/

  function drawParticles(

    ctx, effect, origin, t, seed

  ) {

    const length =

      origin.base * effect.size;

    for (let i = 0; i < effect.count; i++) {

      const n = seed + i * 19.37;

      const age = (

        t * effect.speed * 0.9 +

        noise(n)

      ) % 1;

      const spread =

        (noise(n + 1) - 0.5) * 0.9;

      const angle =

        directionOf(effect, n) + spread;

      const distance =

        age * length *

        (0.4 + noise(n + 2));

      const x = origin.x +

        Math.cos(angle) * distance;

      const y = origin.y +

        Math.sin(angle) * distance +

        effect.gravity *

        age * age * length * 0.5;

      const radius = Math.max(

        1,

        length * 0.055 *

        (1 - age * 0.7) *

        (0.5 + noise(n + 3))

      );

      drawShape(

        ctx,

        effect.shape,

        x,

        y,

        radius,

        colorOf(effect, i),

        (1 - age) * effect.intensity,

        age * TAU

      );

    }

  }

  /***********************************************
   * 11｜BEAM 能量光束
   ***********************************************/

 function drawBeam(ctx, effect, origin, t, seed) {

  const angle = directionOf(effect, seed);

  const length =
    origin.base * effect.size * 2;

  /***********************************************
   * FIX06-A｜眼睛雷射精緻化
   ***********************************************/

  const part = String(effect.part || "").trim();

  const isEyeBeam =
    /眼|瞳|eye|pupil/i.test(part);

  const originalWidth = Math.max(
    3,
    origin.base * 0.07 * effect.size
  );

  // 眼睛雷射縮小至原本寬度的 35%。
  // 其他部位維持原本效果。

  const width = isEyeBeam
    ? Math.max(1, originalWidth * 0.35)
    : originalWidth;

  const glowWidth = isEyeBeam
    ? width * 5.14
    : width * 4;

  const pulse =
    0.8 + Math.sin(t * 20) * 0.2;

  const endX =
    origin.x + Math.cos(angle) * length;

  const endY =
    origin.y + Math.sin(angle) * length;

  ctx.save();

  try {

    ctx.lineCap = "round";

    const gradient = ctx.createLinearGradient(
      origin.x,
      origin.y,
      endX,
      endY
    );

    effect.colors.forEach(function(color, index) {

      gradient.addColorStop(
        effect.colors.length === 1
          ? 0
          : index / (effect.colors.length - 1),
        color
      );

    });

    // 第一層：柔和外圍光暈

    ctx.strokeStyle = gradient;

    ctx.globalAlpha *=
      effect.intensity * pulse * 0.18;

    ctx.lineWidth = glowWidth;

    ctx.beginPath();

    ctx.moveTo(origin.x, origin.y);

    ctx.lineTo(endX, endY);

    ctx.stroke();

    // 第二層：主要彩色光束

    ctx.globalAlpha =
      effect.intensity * pulse;

    ctx.lineWidth = width;

    ctx.stroke();

    // 第三層：細緻白色能量核心

    ctx.strokeStyle = "#FFFFFF";

    ctx.lineWidth = width * 0.22;

    ctx.stroke();

    // 光束末端能量火花

    drawShape(
      ctx,
      "SPARK",
      endX,
      endY,
      width * 1.5,
      effect.colors[0],
      pulse
    );

  } finally {

    ctx.restore();

  }

}
  /***********************************************
   * 12｜TRAIL 彩色動態軌跡
   ***********************************************/

  function drawTrail(

    ctx, effect, origin, t, seed

  ) {

    const length =

      origin.base * effect.size;

    const angle = directionOf(effect, seed);

    for (let i = 0; i < effect.count; i++) {

      const p = i / effect.count;

      const wave =

        Math.sin(

          p * TAU * 2 -

          t * effect.speed * 4

        ) * length * 0.15;

      const x =

        origin.x -

        Math.cos(angle) * p * length +

        Math.cos(angle + Math.PI / 2) * wave;

      const y =

        origin.y -

        Math.sin(angle) * p * length +

        Math.sin(angle + Math.PI / 2) * wave;

      drawShape(

        ctx,

        effect.shape,

        x,

        y,

        Math.max(

          1,

          length * 0.045 * (1 - p * 0.7)

        ),

        colorOf(effect, i),

        (1 - p) * effect.intensity

      );

    }

  }

  /***********************************************
   * 13｜AURA 環繞光芒與保護罩
   ***********************************************/

  function drawAura(

    ctx, effect, origin, t

  ) {

    const radius = Math.max(

      5,

      origin.base * 0.65 *

      effect.size *

      (1 + Math.sin(t * 3) * 0.05)

    );

    const color = effect.colors[0];

    const glow = ctx.createRadialGradient(

      origin.x,

      origin.y,

      radius * 0.25,

      origin.x,

      origin.y,

      radius * 1.3

    );

    glow.addColorStop(0, rgba(color, 0));

    glow.addColorStop(

      0.6,

      rgba(color, effect.intensity * 0.08)

    );

    glow.addColorStop(

      0.78,

      rgba(color, effect.intensity * 0.3)

    );

    glow.addColorStop(1, rgba(color, 0));

    ctx.fillStyle = glow;

    ctx.fillRect(

      origin.x - radius * 1.3,

      origin.y - radius * 1.3,

      radius * 2.6,

      radius * 2.6

    );

    ctx.strokeStyle = rgba(

      color,

      effect.intensity * 0.65

    );

    ctx.lineWidth = Math.max(

      1,

      radius * 0.025

    );

    ctx.beginPath();

    ctx.arc(

      origin.x,

      origin.y,

      radius,

      0,

      TAU

    );

    ctx.stroke();

    const count = Math.min(

      effect.count, 24

    );

    for (let i = 0; i < count; i++) {

      const angle =

        i / count * TAU +

        t * effect.speed;

      drawShape(

        ctx,

        effect.shape,

        origin.x + Math.cos(angle) * radius,

        origin.y + Math.sin(angle) * radius,

        Math.max(2, radius * 0.045),

        colorOf(effect, i),

        effect.intensity,

        angle

      );

    }

  }

  /***********************************************
   * 14｜BURST 能量爆發
   ***********************************************/

  function drawBurst(

    ctx, effect, origin, t, seed

  ) {

    const p = t / effect.duration;

    const distance =

      origin.base *

      effect.size *

      (1 - Math.pow(1 - p, 3));

    for (let i = 0; i < effect.count; i++) {

      const angle =

        i / effect.count * TAU +

        noise(seed + i) * 0.3;

      const r = distance *

        (0.5 + noise(seed + i + 1) * 0.5);

      drawShape(

        ctx,

        effect.shape,

        origin.x + Math.cos(angle) * r,

        origin.y + Math.sin(angle) * r,

        Math.max(

          1,

          origin.base * 0.045 * (1 - p)

        ),

        colorOf(effect, i),

        (1 - p) * effect.intensity,

        p * TAU

      );

    }

  }

  /***********************************************
   * 15｜RAIN 星星雨與掉落物
   ***********************************************/

  function drawRain(

    ctx, effect, origin, t, seed

  ) {

    const range =

      origin.base * effect.size * 1.5;

    for (let i = 0; i < effect.count; i++) {

      const n = seed + i * 13.9;

      const p = (

        t * effect.speed * 0.55 +

        noise(n)

      ) % 1;

      const x =

        origin.x +

        (noise(n + 1) - 0.5) * range * 2;

      const y =

        origin.y -

        range +

        p * range * 2;

      drawShape(

        ctx,

        effect.shape,

        x,

        y,

        Math.max(

          2,

          origin.base * 0.035 *

          (0.6 + noise(n + 2))

        ),

        colorOf(effect, i),

        Math.sin(p * Math.PI) *

        effect.intensity,

        p * TAU

      );

    }

  }

  /***********************************************
   * 16｜WAVE 魔法波紋
   ***********************************************/

  function drawWave(

    ctx, effect, origin, t

  ) {

    const count = Math.min(

      5,

      Math.max(

        1,

        Math.ceil(effect.count / 15)

      )

    );

    for (let i = 0; i < count; i++) {

      const p = (

        t * effect.speed * 0.65 +

        i / count

      ) % 1;

      const radius = Math.max(

        1,

        origin.base *

        effect.size *

        p * 1.5

      );

      ctx.strokeStyle = rgba(

        colorOf(effect, i),

        (1 - p) * effect.intensity

      );

      ctx.lineWidth = Math.max(

        1,

        origin.base * 0.025 *

        (1 - p)

      );

      ctx.beginPath();

      ctx.arc(

        origin.x,

        origin.y,

        radius,

        0,

        TAU

      );

      ctx.stroke();

    }

  }

  /***********************************************
   * 17｜單一技能效果繪製
   ***********************************************/

  function drawEffect(

    ctx,

    item,

    effect,

    character,

    bounds,

    W,

    H,

    now,

    index

  ) {

    const t = effectTime(

      item,

      effect,

      now

    );

    if (t === null) return;

    if (effect.type === "MOTION") return;

    const origin = originOf(

      item,

      effect,

      character,

      bounds,

      W,

      H,

      now

    );

    const seed = item.seed + index * 1000;

    ctx.save();

    try {

      ctx.globalAlpha =

        character.opacity *

        Math.min(

          1,

          t / 0.15,

          (effect.duration - t) / 0.2

        );

      switch (effect.type) {

        case "PARTICLE":

          drawParticles(

            ctx, effect, origin, t, seed

          );

          break;

        case "BEAM":

          drawBeam(

            ctx, effect, origin, t, seed

          );

          break;

        case "TRAIL":

          drawTrail(

            ctx, effect, origin, t, seed

          );

          break;

        case "AURA":

          drawAura(

            ctx, effect, origin, t

          );

          break;

        case "BURST":

          drawBurst(

            ctx, effect, origin, t, seed

          );

          break;

        case "RAIN":

          drawRain(

            ctx, effect, origin, t, seed

          );

          break;

        case "WAVE":

          drawWave(

            ctx, effect, origin, t

          );

          break;

      }

    } finally {

      ctx.restore();

    }

  }

  /***********************************************
   * 18｜停止與完成技能
   ***********************************************/

  function finish(id, reason) {

    const item = active.get(id);

    if (!item) return false;

    active.delete(id);

    if (reason === "COMPLETED") {

      completedCount++;

    }

    emit("mindspace:skill-ended", {

      id: item.id,

      characterId: item.characterId,

      name: item.name,

      reason: reason

    });

    return true;

  }

  function stop(characterId, skillName) {

    let count = 0;

    for (const item of active.values()) {

      if (

        item.characterId !== String(characterId)

      ) continue;

      if (

        skillName &&

        item.name !== skillName

      ) continue;

      if (finish(item.id, "STOPPED")) {

        count++;

      }

    }

    return count;

  }

  function clear() {

    for (const id of active.keys()) {

      finish(id, "CLEARED");

    }

  }

  /***********************************************
   * 19｜所有技能繪製
   ***********************************************/

 function draw(

  ctx,

  W,

  H,

  now = performance.now()

) {

  // V1.2.0｜清除舊版角色的技能

  for (const [id, item] of active) {

    const current = getCharacter(
      item.characterId
    );

    if (

      !current ||

      current.revision !==
        item.characterRevision

    ) {

      active.delete(id);

    }

  }

  // 以下保留原本的技能繪製功能

  if (!ctx || W <= 0 || H <= 0) {

    return;

  }

  for (const item of active.values()) {

    const elapsed =

      now - item.startedAt;

    if (

      (!item.repeat &&

        elapsed >= item.duration * 1000) ||

      (item.repeat &&

        elapsed >= CONFIG.MAX_REPEAT_TIME)

    ) {

      finish(item.id, "COMPLETED");

      continue;

    }

    const character = getCharacter(

      item.characterId

    );

    if (!character) {

      finish(item.id, "CHARACTER_MISSING");

      continue;

    }

    if (!character.visible) continue;

    const bounds = getBounds(

      item.characterId, W, H

    );

    if (!bounds) continue;

    try {

      item.effects.forEach(

        function(effect, index) {

          drawEffect(

            ctx,

            item,

            effect,

            character,

            bounds,

            W,

            H,

            now,

            index

          );

        }

      );

    } catch (error) {

      failedCount++;

      lastError = error.message;

      finish(item.id, "FAILED");

      console.error(

        "[Mindspace Skill]",

        error

      );

    }

  }

}

  /***********************************************
   * 20｜接收真實 AI 陪玩姊姊指令
   ***********************************************/

  function receiveCommand(event) {

    const detail = event.detail || {};

    const command = detail.command;

    if (

      !command ||

      command.intent !== "ABILITY"

    ) return;

    if (

      detail.provider !== "OpenAI" ||

      !detail.responseId ||

      !detail.requestId

    ) return;

    const companion =

      window.MindspaceSpatialCompanion;

    if (!companion) return;

    const role = companion.getRoles()

      .find(function(item) {

        return String(item.id) ===

          String(detail.roleId);

      });

    if (!role || !role.characterId) {

      emit("mindspace:skill-error", {

        message: "指定角色尚未完成生成"

      });

      return;

    }

    const skill = command.skill;

    if (!skill) return;

    try {

      if (skill.operation === "CREATE") {

        play(

          role.characterId,

          skill,

          {

            provider: "OpenAI",

            verified: true,

            responseId: detail.responseId,

            requestId: detail.requestId

          }

        );

      } else if (

        skill.operation === "STOP"

      ) {

        stop(

          role.characterId,

          skill.targetSkill

        );

      }

      // PLAY 與 MODIFY 將於 A4
      // 接入完整技能記憶後執行。

    } catch (error) {

      failedCount++;

      lastError = error.message;

      emit("mindspace:skill-error", {

        characterId: role.characterId,

        message: error.message

      });

      console.error(

        "[Mindspace Skill]",

        error

      );

    }

  }

  window.addEventListener(

    "mindspace:companion-command",

    receiveCommand

  );

  /***********************************************
   * 21｜診斷資料
   ***********************************************/

/*************************************************
 * STEP 03-B3
 * 取得正在發動技能的角色
 *************************************************/

function getActiveCharacterIds(

  now = performance.now()

) {

  const ids = new Set();

  for (const item of active.values()) {

    const character = getCharacter(

      item.characterId

    );

    if (

      !character ||

      character.revision !==

        item.characterRevision

    ) {

      continue;

    }

    const elapsed =

      now - item.startedAt;

    const duration = item.repeat

      ? CONFIG.MAX_REPEAT_TIME

      : item.duration * 1000;

    if (

      elapsed >= 0 &&

      elapsed < duration

    ) {

      ids.add(

        String(item.characterId)

      );

    }

  }

  return Array.from(ids);

}

  function getStatus() {

    return {

      version: CONFIG.VERSION,

      activeCount: active.size,

      completedCount: completedCount,

      failedCount: failedCount,

      lastSkill: lastSkill,

      lastError: lastError,

      activeSkills: Array.from(

        active.values()

      ).map(function(item) {

        return {

          id: item.id,

          characterId: item.characterId,

          name: item.name,

          description: item.description,

          repeat: item.repeat,

          effects: clone(item.effects),

          provenance: clone(item.provenance)

        };

      })

    };

  }

  /***********************************************
   * 22｜公開接口
   ***********************************************/

  window.MindspaceSpatialSkill = {
    getActiveCharacterIds: getActiveCharacterIds,

    version: CONFIG.VERSION,

    play: play,

    stop: stop,

    clear: clear,

    draw: draw,

    setAnchor: setAnchor,

    getTransform: getTransform,

    getStatus: getStatus

  };

  window.addEventListener(

    "pagehide",

    clear

  );

  console.info(

    "[Mindspace Skill] V" +

    CONFIG.VERSION +

    " 已啟用"

  );

})();
