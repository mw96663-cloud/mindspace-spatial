/*************************************************
 * Mindspace Spatial Body Memory V1.0.0
 *
 * STEP 03-A3-4
 *
 * 角色獨立身體部位記憶
 * OpenAI 定位來源驗證
 * 角色版本驗證
 * 已記憶部位重複使用
 * 新舊部位共同使用
 * 預留 Firebase 永久保存
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialBodyMemory) {

    return;

  }

  const CONFIG = {

    VERSION: "1.1.0",

    MAX_CHARACTERS: 150,

    MAX_PARTS_PER_CHARACTER: 100

  };

  const memory = new Map();

  let savedCount = 0;

  let reusedCount = 0;


  /***********************************************
   * 01｜基本工具
   ***********************************************/

  function clone(value) {

    return JSON.parse(
      JSON.stringify(value)
    );

  }


  function emit(name, detail) {

    window.dispatchEvent(

      new CustomEvent(name, {

        detail: detail

      })

    );

  }


  function normalizePart(part) {

    return String(part || "")

      .normalize("NFKC")

      .trim()

      .replace(/\s+/g, "")

      .toLowerCase();

  }


  function validUnit(value) {

    return (

      Number.isFinite(value) &&

      value >= 0 &&

      value <= 1

    );

  }


  function getCharacter(characterId) {

    const renderer =
      window.MindspaceSpatialCharacter;

    return renderer

      ? renderer.getCharacter(characterId)

      : null;

  }


  /***********************************************
   * 02｜驗證部位來源
   ***********************************************/

  function validateAnchor(anchor) {

    return Boolean(

      anchor &&

      anchor.characterId &&

      Number.isInteger(
        anchor.characterRevision
      ) &&

      anchor.characterRevision >= 1 &&

      normalizePart(anchor.part) &&

      anchor.provider === "OpenAI" &&

      anchor.verified === true &&

      anchor.responseId &&

      anchor.requestId &&

      anchor.coordinateSpace ===
        "CROPPED_CHARACTER" &&

      anchor.source ===
        "CHILD_POINTING_OPENAI" &&

      validUnit(anchor.u) &&

      validUnit(anchor.v) &&

      Number.isFinite(anchor.confidence) &&

      anchor.confidence >= 0.7 &&

      anchor.confidence <= 1

    );

  }


  /***********************************************
   * 03｜保存角色身體部位
   ***********************************************/

  function remember(anchor) {

    if (!validateAnchor(anchor)) {

      return false;

    }

    const character = getCharacter(

      anchor.characterId

    );

    if (

      !character ||

      character.revision !==
        anchor.characterRevision

    ) {

      return false;

    }

    const id = String(anchor.characterId);

    let record = memory.get(id);

    if (!record) {

      if (

        memory.size >=
          CONFIG.MAX_CHARACTERS

      ) {

        return false;

      }

      record = {

        characterId: id,

        revision:
          anchor.characterRevision,

        parts: new Map(),

        createdAt: Date.now(),

        updatedAt: Date.now()

      };

      memory.set(id, record);

    }

    // 角色造型改變後，不使用舊版部位。

    if (

      record.revision !==
        anchor.characterRevision

    ) {

      record.parts.clear();

      record.revision =
        anchor.characterRevision;

    }

    const key = normalizePart(anchor.part);

    if (

      !record.parts.has(key) &&

      record.parts.size >=
        CONFIG.MAX_PARTS_PER_CHARACTER

    ) {

      return false;

    }

    const previous = record.parts.get(key);

    const item = {

      ...clone(anchor),

      key: key,

      savedAt: Date.now(),

      createdAt: previous

        ? previous.createdAt

        : Date.now()

    };

    record.parts.set(key, item);

    record.updatedAt = Date.now();

    savedCount++;

    emit(

      "mindspace:body-part-remembered",

      clone(item)

    );

    console.info(

      "[Mindspace Body Memory] 已記住部位",

      {

        characterId: id,

        part: item.part,

        u: item.u,

        v: item.v,

        revision: record.revision

      }

    );

    return true;

  }


  /***********************************************
   * 04｜讀取指定角色的部位
   ***********************************************/

  function getAnchor(

    characterId,

    part,

    revision

  ) {

    const character = getCharacter(

      characterId

    );

    if (

      !character ||

      character.revision !== revision

    ) {

      return null;

    }

    const record = memory.get(

      String(characterId)

    );

    if (

      !record ||

      record.revision !== revision

    ) {

      return null;

    }

    const item = record.parts.get(

      normalizePart(part)

    );

    if (!validateAnchor(item)) {

      return null;

    }

    return {

      ...clone(item),

      part: String(part).trim()

    };

  }


  /***********************************************
   * 05｜分辨已知與未知部位
   ***********************************************/

  function resolveParts(

    characterId,

    revision,

    parts

  ) {

    const known = [];

    const missing = [];

    const visited = new Set();

    for (const value of parts || []) {

      const part = String(value || "").trim();

      if (!part || visited.has(part)) {

        continue;

      }

      visited.add(part);

      const anchor = getAnchor(

        characterId,

        part,

        revision

      );

      if (anchor) {

        known.push(anchor);

      } else {

        missing.push(part);

      }

    }

    return {

      characterId: characterId,

      characterRevision: revision,

      known: known,

      missing: missing,

      allKnown: missing.length === 0

    };

  }


  /***********************************************
   * 06｜直接使用已記憶部位發動技能
   ***********************************************/

  function playRemembered(

    characterId,

    revision,

    skill,

    provenance,

    parts

  ) {

    const ai = window.MindspaceSpatialAI;

    if (

      !ai ||

      !ai.isAuthorized() ||

      document.hidden

    ) {

      throw new Error(

        "目前無法使用技能記憶"

      );

    }

    const result = resolveParts(

      characterId,

      revision,

      parts

    );

    if (!result.allKnown) {

      throw new Error(

        "仍有尚未記憶的身體部位"

      );

    }

    const skillModule =
      window.MindspaceSpatialSkill;

    if (!skillModule) {

      throw new Error(

        "技能引擎尚未載入"

      );

    }

    const skillId = skillModule.play(

      characterId,

      skill,

      provenance,

      result.known

    );

    if (!skillId) {

      throw new Error(

        "技能未成功發動"

      );

    }

    reusedCount += result.known.length;

    emit(

      "mindspace:skill-position-ready",

      {

        skillId: skillId,

        characterId: characterId,

        characterRevision: revision,

        skill: clone(skill),

        provenance: clone(provenance),

        anchors: clone(result.known),

        source: "BODY_MEMORY",

        completedAt: Date.now()

      }

    );

    console.info(

      "[Mindspace Body Memory] 使用部位記憶發動技能",

      {

        characterId: characterId,

        skillId: skillId,

        parts: parts

      }

    );

    return skillId;

  }


  /***********************************************
   * 07｜取得角色的所有已知部位
   ***********************************************/

  function getParts(characterId) {

    const character = getCharacter(

      characterId

    );

    const record = memory.get(

      String(characterId)

    );

    if (

      !character ||

      !record ||

      record.revision !== character.revision

    ) {

      return [];

    }

    return Array.from(

      record.parts.values()

    ).map(clone);

  }

/***********************************************
 * LIBRARY｜還原身體部位記憶
 ***********************************************/

function restoreLibraryParts(
  characterId,
  revision,
  parts,
  sourceRevision
) {

  const character = getCharacter(characterId);

  if (
    !character ||
    character.revision !== revision ||
    !Array.isArray(parts)
  ) {
    return 0;
  }

  const id = String(characterId);

  if (
    !memory.has(id) &&
    memory.size >= CONFIG.MAX_CHARACTERS
  ) {
    return 0;
  }

  const record = {
    characterId: id,
    revision: revision,
    parts: new Map(),
    createdAt: Date.now(),
    updatedAt: Date.now()
  };

  for (
    const original of parts.slice(
      0,
      CONFIG.MAX_PARTS_PER_CHARACTER
    )
  ) {

    if (
      !validateAnchor(original) ||
      original.characterRevision !== sourceRevision
    ) {
      continue;
    }

    const key = normalizePart(original.part);

    const item = {

      ...clone(original),

      characterId: id,

      characterRevision: revision,

      key: key,

      originalCharacterId:
        original.characterId,

      restoredFromLibrary: true,

      restoredAt: Date.now()

    };

    if (!validateAnchor(item)) {
      continue;
    }

    record.parts.set(key, item);

  }

  memory.set(id, record);

  return record.parts.size;

}


  /***********************************************
   * 08｜取得所有記憶資料
   *
   * 後續 Firebase 使用
   ***********************************************/

  function getAll() {

    return Array.from(

      memory.values()

    ).map(function(record) {

      return {

        characterId: record.characterId,

        revision: record.revision,

        createdAt: record.createdAt,

        updatedAt: record.updatedAt,

        parts: Array.from(

          record.parts.values()

        ).map(clone)

      };

    });

  }


  /***********************************************
   * 09｜接收新完成的技能定位
   ***********************************************/

  function receiveMappedPart(event) {

    const anchor = event.detail;

    remember(anchor);

  }


  /***********************************************
   * 10｜診斷資料
   ***********************************************/

  function getStatus() {

    let totalParts = 0;

    for (const record of memory.values()) {

      totalParts += record.parts.size;

    }

    return {

      version: CONFIG.VERSION,

      characterCount: memory.size,

      partCount: totalParts,

      savedCount: savedCount,

      reusedCount: reusedCount,

      storage: "SESSION_MEMORY",

      characters: getAll()

    };

  }


  /***********************************************
   * 11｜事件監聽
   ***********************************************/

  window.addEventListener(

    "mindspace:skill-part-mapped",

    receiveMappedPart

  );


  /***********************************************
   * 12｜公開模組
   ***********************************************/

  window.MindspaceSpatialBodyMemory = {

    version: CONFIG.VERSION,

    remember: remember,
restoreLibraryParts: restoreLibraryParts,
    getAnchor: getAnchor,

    resolveParts: resolveParts,

    playRemembered: playRemembered,

    getParts: getParts,

    getAll: getAll,

    getStatus: getStatus

  };

  console.info(

    "[Mindspace Body Memory] V" +

    CONFIG.VERSION +

    " Ready"

  );

})();
