/*************************************************
 * Mindspace Spatial Character V1.0.0
 *
 * STEP 3.3｜完整數位角色渲染
 *
 * 01 接收真實 OpenAI 生成圖片
 * 02 自動裁切透明留白
 * 03 保留原始掃描位置
 * 04 保持角色長寬比例
 * 05 多角色共同存在
 * 06 角色淡入效果
 * 07 同角色版本更新
 * 08 預留實體追蹤接口
 * 09 預留自由移動接口
 * 10 不額外呼叫 OpenAI
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialCharacter) return;

 const CONFIG = {

  VERSION: "1.5.4",

  MAX_CHARACTERS: 30,

  ALPHA_THRESHOLD: 16,

  CROP_PADDING: 3,

  FADE_DURATION: 850,

  IMAGE_TIMEOUT: 20000,

  DEFAULT_SCALE: 0.90,

  MIN_SCALE: 0.2,

  MAX_SCALE: 4,

  MAX_IMAGE_SIZE: 2048

};

  const characters = new Map();
  const removedCharacterIds = new Set();

  const pending = new Map();

  let enabled = true;

  let generation = 0;

  let completedCount = 0;

  let failedCount = 0;

  let drawnCount = 0;

  let lastError = "";

  let lastCharacterId = null;

  let lastStage = "READY";

  /***********************************************
   * 01｜基本工具
   ***********************************************/

  function clamp(value, min, max) {

    return Math.max(

      min,

      Math.min(max, value)

    );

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

      "mindspace:character-render-stage",

      {

        stage: stage,

        ...detail

      }

    );

  }

  /***********************************************
   * 02｜驗證角色資料
   ***********************************************/

  function validCharacter(item) {

    if (!item || !item.position) {

      return false;

    }

    const p = item.position;

    const provenance = item.provenance;

    return Boolean(

      item.id &&

      item.scanId &&

      item.identity &&

      Number.isFinite(item.revision) &&

      item.revision >= 1 &&

      typeof item.image === "string" &&

      item.image.startsWith(

        "data:image/png;base64,"

      ) &&

      provenance &&

      provenance.provider === "OpenAI" &&

      provenance.verified === true &&

      provenance.referenceImageUsed === true &&

      provenance.requestId &&

      provenance.responseId &&

      Number.isFinite(p.x) &&

      Number.isFinite(p.y) &&

      Number.isFinite(p.width) &&

      Number.isFinite(p.height) &&

      p.x >= 0 &&

      p.x <= 1 &&

      p.y >= 0 &&

      p.y <= 1 &&

      p.width > 0 &&

      p.width <= 1 &&

      p.height > 0 &&

      p.height <= 1

    );

  }

  /***********************************************
   * 03｜載入完整角色圖片
   ***********************************************/

  function loadImage(source) {

    return new Promise((resolve, reject) => {

      const image = new Image();

      const timer = setTimeout(() => {

        image.onload = null;

        image.onerror = null;

        reject(

          new Error("角色圖片載入逾時")

        );

      }, CONFIG.IMAGE_TIMEOUT);

      image.onload = function () {

        clearTimeout(timer);

        resolve(image);

      };

      image.onerror = function () {

        clearTimeout(timer);

        reject(

          new Error("角色圖片無法讀取")

        );

      };

      image.src = source;

    });

  }

  /***********************************************
   * 04｜自動裁切透明留白
   ***********************************************/

  function cropTransparentImage(image) {

    const originalWidth = image.naturalWidth;

    const originalHeight = image.naturalHeight;

    if (

      originalWidth <= 0 ||

      originalHeight <= 0

    ) {

      throw new Error("角色圖片尺寸不正確");

    }

    const resize = Math.min(

      1,

      CONFIG.MAX_IMAGE_SIZE /

        Math.max(originalWidth, originalHeight)

    );

    const width = Math.max(

      1,

      Math.round(originalWidth * resize)

    );

    const height = Math.max(

      1,

      Math.round(originalHeight * resize)

    );

    const source = document.createElement("canvas");

    source.width = width;

    source.height = height;

    const sourceCtx = source.getContext("2d", {

      willReadFrequently: true

    });

    if (!sourceCtx) {

      throw new Error("無法建立角色裁切畫布");

    }

    sourceCtx.drawImage(

      image,

      0,

      0,

      width,

      height

    );

    const pixels = sourceCtx.getImageData(

      0,

      0,

      width,

      height

    ).data;

    let minX = width;

    let minY = height;

    let maxX = -1;

    let maxY = -1;

    for (let y = 0; y < height; y++) {

      for (let x = 0; x < width; x++) {

        const index =

          (y * width + x) * 4 + 3;

        if (

          pixels[index] >=

          CONFIG.ALPHA_THRESHOLD

        ) {

          minX = Math.min(minX, x);

          minY = Math.min(minY, y);

          maxX = Math.max(maxX, x);

          maxY = Math.max(maxY, y);

        }

      }

    }

    if (maxX < minX || maxY < minY) {

      throw new Error("角色圖片沒有可見內容");

    }

    const padding = CONFIG.CROP_PADDING;

    minX = Math.max(0, minX - padding);

    minY = Math.max(0, minY - padding);

    maxX = Math.min(

      width - 1,

      maxX + padding

    );

    maxY = Math.min(

      height - 1,

      maxY + padding

    );

    const cropWidth = maxX - minX + 1;

    const cropHeight = maxY - minY + 1;

    const cropped =

      document.createElement("canvas");

    cropped.width = cropWidth;

    cropped.height = cropHeight;

    const croppedCtx = cropped.getContext("2d");

    if (!croppedCtx) {

      throw new Error("無法建立角色輸出畫布");

    }

    croppedCtx.drawImage(

      source,

      minX,

      minY,

      cropWidth,

      cropHeight,

      0,

      0,

      cropWidth,

      cropHeight

    );

    return {

      canvas: cropped,

      width: cropWidth,

      height: cropHeight,

      aspect: cropWidth / cropHeight,

      originalWidth: originalWidth,

      originalHeight: originalHeight,

      crop: {

        x: minX / width,

        y: minY / height,

        width: cropWidth / width,

        height: cropHeight / height

      }

    };

  }

  /***********************************************
   * 05｜建立完整數位角色
   ***********************************************/

  async function addCharacter(data) {

    if (!validCharacter(data)) {

      throw new Error("完整角色資料驗證失敗");

    }

    const id = String(data.id);
    if (removedCharacterIds.has(id)) {
  return null;
}

    const previous = characters.get(id);

    if (

      previous &&

      previous.revision >= data.revision

    ) {

      return serialize(previous);

    }

    const existingPending = pending.get(id);

    if (

      existingPending &&

      existingPending.revision >= data.revision

    ) {

      return null;

    }

    if (

      !previous &&

      !pending.has(id) &&

      characters.size + pending.size >=

        CONFIG.MAX_CHARACTERS

    ) {

      throw new Error("世界角色數量已達上限");

    }

    const currentGeneration = generation;

    const ticket = {

      revision: data.revision,

      generation: currentGeneration

    };

    pending.set(id, ticket);

    setStage("LOADING_CHARACTER", {

      characterId: id

    });

    try {

      const image = await loadImage(data.image);

      if (

        generation !== currentGeneration ||

        pending.get(id) !== ticket

      ) {

        return null;

      }

      const cropped = cropTransparentImage(image);

      const latest = characters.get(id);

      if (

        latest &&

        latest.revision >= data.revision

      ) {

        return serialize(latest);

      }

      const now = performance.now();

      const item = {

        id: id,
source: latest
  ? latest.source || "SCAN"
  : data.source || "SCAN",

parentAssetId: latest
  ? latest.parentAssetId || null
  : data.parentAssetId || null,

libraryName: latest
  ? latest.libraryName || ""
  : data.libraryName || "",
        scanId: data.scanId,

        identity: data.identity,

creationId:

  (latest && latest.creationId) ||

  data.creationId ||

  null,

roleId: String(data.roleId),

        trackId: data.trackId,

        trackBornAt: data.trackBornAt,

        cameraSession: data.cameraSession,

        revision: data.revision,

        description: data.description || "",

        lifeProfile:

          data.lifeProfile

            ? JSON.parse(
                JSON.stringify(data.lifeProfile)
              )

            : latest && latest.lifeProfile

              ? JSON.parse(
                  JSON.stringify(latest.lifeProfile)
                )

              : null,


        sourceImage: data.image,

        imageCanvas: cropped.canvas,

        imageWidth: cropped.width,

        imageHeight: cropped.height,

        imageAspect: cropped.aspect,

        imageCrop: cropped.crop,

        originalPosition: latest

          ? { ...latest.originalPosition }

          : { ...data.position },

        position: latest

          ? { ...latest.position }

          : { ...data.position },

       scale: latest

  ? latest.scale

  : CONFIG.DEFAULT_SCALE,
        rotation: latest

          ? latest.rotation

          : 0,

        opacity: latest

          ? latest.opacity

          : 1,

        visible: latest

          ? latest.visible

          : true,

        linked: latest

          ? latest.linked

          : true,

        controlMode: latest

          ? latest.controlMode

          : "SCAN_POSITION",

        createdAt: latest

          ? latest.createdAt

          : Date.now(),

        updatedAt: Date.now(),

        fadeStartedAt: latest

          ? now - CONFIG.FADE_DURATION

          : now,

        provenance: {

          ...data.provenance

        }

      };

      characters.set(id, item);

      // 如果 AI 已經完成生命特質分析，
      // 同步最新且相同版本的角色資料。

      const characterAI =
        window.MindspaceSpatialCharacterAI;

      if (

        characterAI &&

        typeof characterAI.getCharacter === "function"

      ) {

        const latestAI =
          characterAI.getCharacter(id);

        if (

          latestAI &&

          latestAI.revision === item.revision &&

          latestAI.lifeProfile

        ) {

          setLifeProfile(

            id,

            item.revision,

            latestAI.lifeProfile

          );

        }

      }


      completedCount++;

      lastCharacterId = id;

      lastError = "";

      setStage("READY", {

        characterId: id,

        revision: item.revision

      });

      emit(

        "mindspace:character-render-ready",

        serialize(item)

      );

      console.info(

        "[Mindspace Character] 角色已進入世界",

        serialize(item)

      );

      return serialize(item);

    } finally {

      if (pending.get(id) === ticket) {

        pending.delete(id);

      }

    }

  }

/***********************************************
 * LIBRARY｜還原雲端數位角色
 *
 * 不重新生成圖片
 * 不綁定實體追蹤
 * 每次建立獨立角色
 ***********************************************/

async function importLibraryCharacter(

  asset,

  imageSource,

  position = {}

) {

  if (

    !asset ||

    asset.type !== "character" ||

    asset.sourceWorld !== "spatial" ||

    !asset.id ||

    typeof imageSource !== "string" ||

    !imageSource.startsWith("data:image/png;base64,")

  ) {

    throw new Error("角色素材資料不正確");

  }

  if (

    characters.size + pending.size >=

    CONFIG.MAX_CHARACTERS

  ) {

    throw new Error("世界角色數量已達上限");

  }

  const id = "library-" + crypto.randomUUID();

  const revision =

    Number.isSafeInteger(asset.characterRevision) &&

    asset.characterRevision >= 1

      ? asset.characterRevision

      : 1;

  const currentGeneration = generation;

  const ticket = {

    revision,

    generation: currentGeneration

  };

  pending.set(id, ticket);

  try {

    const image = await loadImage(imageSource);

    if (

      generation !== currentGeneration ||

      pending.get(id) !== ticket

    ) {

      throw new Error("素材載入已取消");

    }

    const cropped = cropTransparentImage(image);

    const transform =

      asset.characterTransform || {};

    function numberOr(value, fallback) {

      return Number.isFinite(value)

        ? value

        : fallback;

    }

    const p = {

      x: clamp(

        numberOr(position.x, 0.5),

        0.02,

        0.98

      ),

      y: clamp(

        numberOr(position.y, 0.5),

        0.02,

        0.98

      ),

      width: clamp(

        numberOr(transform.width, 0.18),

        0.02,

        1

      ),

      height: clamp(

        numberOr(transform.height, 0.18),

        0.02,

        1

      )

    };

    const item = {

      id,

      scanId: null,

      identity: null,

      creationId: id,

      roleId: id,

      trackId: null,

      trackBornAt: null,

      cameraSession: null,

      source: "LIBRARY",

      parentAssetId: String(asset.id),

      libraryName: String(

        asset.name || ""

      ).slice(0, 100),

      revision,

      description: asset.description || "",

      lifeProfile: null,

      sourceImage: imageSource,

      imageCanvas: cropped.canvas,

      imageWidth: cropped.width,

      imageHeight: cropped.height,

      imageAspect: cropped.aspect,

      imageCrop: cropped.crop,

      originalPosition: { ...p },

      position: { ...p },

      scale: clamp(

        numberOr(

          transform.scale,

          CONFIG.DEFAULT_SCALE

        ),

        CONFIG.MIN_SCALE,

        CONFIG.MAX_SCALE

      ),

      rotation: numberOr(

        transform.rotation,

        0

      ),

      opacity: 1,

      visible: true,

      linked: false,

      controlMode: "FREE",

      createdAt: Date.now(),

      updatedAt: Date.now(),

      fadeStartedAt: performance.now(),

      provenance: {

        ...(asset.imageProvenance || {})

      }

    };

    characters.set(id, item);

    completedCount++;

    lastCharacterId = id;

    lastError = "";

    setStage("READY", {

      characterId: id,

      revision,

      source: "LIBRARY"

    });

    const result = serialize(item);

    emit(

      "mindspace:library-character-imported",

      result

    );

    return result;

  } finally {

    if (pending.get(id) === ticket) {

      pending.delete(id);

    }

  }

}
 
  /***********************************************
   * 06｜計算角色繪製位置
   ***********************************************/

  function calculateBounds(item, W, H) {

    const position = item.position;

    const centerX = position.x * W;

    const centerY = position.y * H;

    const targetHeight =

      position.height * H * item.scale;

    let height = targetHeight;

    let width = height * item.imageAspect;

    // 防止大型翅膀或延伸造型超出畫布太多。

    const fit = Math.min(

      1,

      W * 0.9 / width,

      H * 0.9 / height

    );

    width *= fit;

    height *= fit;

    return {

      x: centerX - width / 2,

      y: centerY - height / 2,

      centerX: centerX,

      centerY: centerY,

      width: width,

      height: height

    };

  }

  /***********************************************
   * 07｜繪製單一角色
   ***********************************************/

/*************************************************
 * STEP 03-B3
 * 統一角色生命動態與技能動態
 *************************************************/

function getVisualTransform(

  id,

  W,

  H,

  now = performance.now()

) {

  const item = characters.get(String(id));

  const identity = {

    dx: 0,

    dy: 0,

    rotation: 0,

    scale: 1,

    opacity: 1

  };

  if (!item) {

    return identity;

  }

  const lifeModule =

    window.MindspaceSpatialLife;

  const skillModule =

    window.MindspaceSpatialSkill;

  const life =

    lifeModule &&

    typeof lifeModule.getTransform === "function"

      ? lifeModule.getTransform(item.id)

      : identity;

  const skill =

    skillModule &&

    typeof skillModule.getTransform === "function"

      ? skillModule.getTransform(

          item.id,

          W,

          H,

          now

        )

      : identity;

  return {

    dx: life.dx + skill.dx,

    dy: life.dy + skill.dy,

    rotation:

      life.rotation + skill.rotation,

    scale:

      life.scale * skill.scale,

    opacity:

      life.opacity * skill.opacity

  };

}

 function drawCharacter(ctx, item, W, H, now) {

  if (

    !item.visible ||

    !item.imageCanvas ||

    item.opacity <= 0

  ) {

    return false;

  }

  const bounds = calculateBounds(

    item,

    W,

    H

  );

  const fadeProgress = clamp(

    (now - item.fadeStartedAt) /

      CONFIG.FADE_DURATION,

    0,

    1

  );

  const easedFade =

    1 - Math.pow(1 - fadeProgress, 3);

  /***********************************************
   * STEP 03-A2｜獨立技能動態變換
   ***********************************************/

 
const transform = getVisualTransform(

  item.id,

  W,

  H,

  now

);


  ctx.save();

  try {

   ctx.globalAlpha =
  item.opacity *
  easedFade *
  transform.opacity *
  (item.edgeOpacity ?? 1);

    ctx.translate(

      bounds.centerX + transform.dx,

      bounds.centerY + transform.dy

    );

    ctx.rotate(

      item.rotation +

      transform.rotation

    );

    ctx.scale(

      transform.scale,

      transform.scale

    );

    ctx.imageSmoothingEnabled = true;

    ctx.imageSmoothingQuality = "high";

    ctx.drawImage(

      item.imageCanvas,

      -bounds.width / 2,

      -bounds.height / 2,

      bounds.width,

      bounds.height

    );

    return true;

  } finally {

    ctx.restore();

  }

}

  /***********************************************
   * 08｜繪製所有完整數位角色
   ***********************************************/

  function draw(ctx, W, H, now = performance.now()) {

    drawnCount = 0;

    if (

      !enabled ||

      !ctx ||

      W <= 0 ||

      H <= 0

    ) {

      return false;

    }

    const items = Array.from(

      characters.values()

    ).sort((a, b) => {

      return a.position.y - b.position.y;

    });

    for (const item of items) {

      if (drawCharacter(ctx, item, W, H, now)) {

        drawnCount++;

      }

    }

    return drawnCount > 0;

  }

  /***********************************************
   * 09｜預留自由移動接口
   *
   * STEP 3.4 將接入滑鼠、觸控與實體追蹤
   ***********************************************/

  function setPosition(id, x, y) {

    const item = characters.get(String(id));

    if (

      !item ||

      !Number.isFinite(x) ||

      !Number.isFinite(y)

    ) {

      return false;

    }

    item.position.x = clamp(x, 0, 1);

    item.position.y = clamp(y, 0, 1);

    return true;

  }

  function setSize(id, width, height) {

    const item = characters.get(String(id));

    if (

      !item ||

      !Number.isFinite(width) ||

      !Number.isFinite(height) ||

      width <= 0 ||

      height <= 0

    ) {

      return false;

    }

    item.position.width = clamp(

      width,

      0.005,

      1

    );

    item.position.height = clamp(

      height,

      0.005,

      1

    );

    return true;

  }

  function setScale(id, scale) {

    const item = characters.get(String(id));

    if (!item || !Number.isFinite(scale)) {

      return false;

    }

    item.scale = clamp(

      scale,

      CONFIG.MIN_SCALE,

      CONFIG.MAX_SCALE

    );

    return true;

  }

  function setRotation(id, rotation) {

    const item = characters.get(String(id));

    if (!item || !Number.isFinite(rotation)) {

      return false;

    }

    item.rotation = rotation;

    return true;

  }

  function setLinked(id, linked) {

  const item = characters.get(String(id));

  if (!item) return false;

  if (item.source === "LIBRARY" && linked) {

    return false;

  }

  item.linked = Boolean(linked);

  item.controlMode = item.linked

    ? "SCAN_POSITION"

    : "FREE";

  return true;

}
  
/***********************************************
 * EDGE REMOVE｜角色邊緣移除
 ***********************************************/

function setEdgePreview(id, amount = 0) {

  const item = characters.get(String(id));

  if (!item) return false;

  item.edgeOpacity =
    1 - clamp(amount, 0, 1) * 0.75;

  return true;

}

function removeCharacter(id) {

  id = String(id);

  const item = characters.get(id);

  if (!item) return false;

  const detail = serialize(item);

  removedCharacterIds.add(id);

  pending.delete(id);

  characters.delete(id);

  if (lastCharacterId === id) {

    const remaining = Array.from(
      characters.keys()
    );

    lastCharacterId =
      remaining[remaining.length - 1] || null;

  }

  emit(
    "mindspace:character-removed",
    detail
  );

  return true;

}

  function setVisible(id, visible) {

    const item = characters.get(String(id));

    if (!item) return false;

    item.visible = Boolean(visible);

    return true;

  }

  /***********************************************
   * 10｜取得角色實際繪製範圍
   ***********************************************/

  function getBounds(id, W, H) {

    const item = characters.get(String(id));

    if (

      !item ||

      !Number.isFinite(W) ||

      !Number.isFinite(H) ||

      W <= 0 ||

      H <= 0

    ) {

      return null;

    }

    return calculateBounds(item, W, H);

  }

  /***********************************************
   * 11｜角色資料輸出
   ***********************************************/

  function serialize(item, includeImage = false) {

    if (!item) return null;

    const result = {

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

      revision: item.revision,

      description: item.description,

      lifeProfile: item.lifeProfile

        ? JSON.parse(
            JSON.stringify(item.lifeProfile)
          )

        : null,


      originalPosition: {

        ...item.originalPosition

      },

      position: {

        ...item.position

      },

      imageWidth: item.imageWidth,

      imageHeight: item.imageHeight,

      imageAspect: item.imageAspect,

      imageCrop: {

        ...item.imageCrop

      },

      scale: item.scale,

      rotation: item.rotation,

      opacity: item.opacity,

      visible: item.visible,

      linked: item.linked,

      controlMode: item.controlMode,

      createdAt: item.createdAt,

      updatedAt: item.updatedAt,

      hasImage: Boolean(item.imageCanvas),

      provenance: {

        ...item.provenance

      }

    };

    if (includeImage) {

      result.image = item.sourceImage;

    }

    return result;

  }

/*************************************************
 * STEP 03-B1
 * 接收真實 OpenAI 角色生命特質
 *************************************************/

function setLifeProfile(id, revision, profile) {

  const item = characters.get(
    String(id)
  );

  const ai = window.MindspaceSpatialAI;

  if (

    !item ||

    item.revision !== revision ||

    !profile ||

    !ai ||

    typeof ai.validateLifeProfile !== "function" ||

    !ai.validateLifeProfile(profile)

  ) {

    return false;

  }

  const provenance = profile.provenance;

  if (

    !provenance ||

    provenance.provider !== "OpenAI" ||

    provenance.verified !== true ||

    !provenance.responseId ||

    !provenance.requestId

  ) {

    return false;

  }

  item.lifeProfile = JSON.parse(

    JSON.stringify(profile)

  );

  item.updatedAt = Date.now();

  emit(

    "mindspace:character-life-updated",

    {

      characterId: item.id,

      characterRevision: item.revision,

      lifeProfile: JSON.parse(

        JSON.stringify(item.lifeProfile)

      )

    }

  );

  return true;

}

window.addEventListener(

  "mindspace:character-life-ready",

  function(event) {

    const detail = event.detail;

    if (!detail) return;

    setLifeProfile(

      detail.characterId,

      detail.characterRevision,

      detail.lifeProfile

    );

  }

);


  function getCharacter(id, includeImage = false) {

    return serialize(

      characters.get(String(id)),

      includeImage

    );

  }

  function getCharacters(includeImage = false) {

    return Array.from(

      characters.values()

    ).map(item => {

      return serialize(item, includeImage);

    });

  }

  function getLatestCharacter(includeImage = false) {

    return getCharacter(

      lastCharacterId,

      includeImage

    );

  }

  /***********************************************
   * 12｜啟用與暫停繪製
   ***********************************************/

  function start() {

    enabled = true;

  }

  function stop() {

    enabled = false;

    drawnCount = 0;

  }

  /***********************************************
   * 13｜診斷狀態
   ***********************************************/

  function getStatus() {

    return {

      version: CONFIG.VERSION,

      enabled: enabled,

      characterCount: characters.size,

      pendingCount: pending.size,

      drawnCount: drawnCount,

      completedCount: completedCount,

      failedCount: failedCount,

      lastStage: lastStage,

      lastError: lastError,

      lastCharacterId: lastCharacterId,

      characters: getCharacters()

    };

  }

  /***********************************************
   * 14｜接收 AI 生成完成事件
   ***********************************************/

 async function receiveCharacter(data) {

  try {

    return await addCharacter(data);

  } catch (error) {

    failedCount++;

    lastError = error.message;

    setStage("FAILED", {

      characterId: data && data.id,

      scanId: data && data.scanId,

      revision: data && data.revision,

      message: error.message

    });

    console.error(

      "[Mindspace Character]",

      error.message

    );

    return null;

  }

}

  window.addEventListener(

    "mindspace:character-ready",

    function (event) {

      receiveCharacter(event.detail);

    }

  );

  /***********************************************
   * 15｜同步已生成角色
   *
   * 不會重新呼叫 OpenAI
   ***********************************************/

  async function syncExistingCharacters() {

    const ai = window.MindspaceSpatialCharacterAI;

    if (

      !ai ||

      typeof ai.getCharacters !== "function"

    ) {

      return 0;

    }

    const items = ai.getCharacters(true);

    for (const item of items) {

      await receiveCharacter(item);

    }

    return characters.size;

  }

  /***********************************************
   * 16｜離開網頁時停止未完成載入
   ***********************************************/

  window.addEventListener(

    "pagehide",

    function () {

      generation++;

      pending.clear();

      stop();

    }

  );

  /***********************************************
   * 17｜公開模組
   ***********************************************/

  window.MindspaceSpatialCharacter = {

    version: CONFIG.VERSION,

    start,

    stop,

    draw,

    addCharacter,
   importLibraryCharacter,
    setPosition,

    setSize,

    setScale,

    setRotation,

    setLinked,

    setVisible,

    setEdgePreview,

removeCharacter,

    setLifeProfile,

    getBounds,

    getVisualTransform,

    getCharacter,

    getCharacters,

    getLatestCharacter,

    syncExistingCharacters,

    getStatus

  };

  syncExistingCharacters();

  console.log(

    "[Mindspace Character] V" +

    CONFIG.VERSION +

    " Ready"

  );

})();
