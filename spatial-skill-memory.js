/*************************************************
 * Mindspace Spatial Skill Memory V1.0.0
 * STEP 03-A4
 *
 * 01 每個角色獨立技能記憶
 * 02 保存成功發動的技能
 * 03 技能再次發動
 * 04 技能修改
 * 05 持續發動
 * 06 停止但不刪除記憶
 * 07 提供 OpenAI 技能上下文
 * 08 預留 Firebase 永久保存
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialSkillMemory) return;

  const CONFIG = {
    VERSION: "1.1.0",
    MAX_CHARACTERS: 150,
    MAX_SKILLS: 100
  };

  const memory = new Map();

  let savedCount = 0;

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function clean(value) {
    return String(value || "").trim();
  }

  function keyOf(value) {
    return clean(value)
      .normalize("NFKC")
      .replace(/\s+/g, "")
      .toLowerCase();
  }

  function emit(name, detail) {
    window.dispatchEvent(
      new CustomEvent(name, {
        detail: detail
      })
    );
  }

  function validProvenance(value) {
    return Boolean(
      value &&
      value.provider === "OpenAI" &&
      value.verified === true &&
      value.responseId &&
      value.requestId
    );
  }

  function getCharacter(id) {

    const renderer =
      window.MindspaceSpatialCharacter;

    return renderer
      ? renderer.getCharacter(id)
      : null;

  }

  function getRecord(characterId, create = false) {

    const id = String(characterId);

    let record = memory.get(id);

    if (!record && create) {

      if (memory.size >= CONFIG.MAX_CHARACTERS) {
        throw new Error("角色技能記憶已達上限");
      }

      record = {
        characterId: id,
        skills: new Map(),
        lastSkillId: null
      };

      memory.set(id, record);

    }

    return record || null;

  }

  /***********************************************
   * 01｜保存已成功發動的技能
   ***********************************************/

  function remember(detail) {

    if (
      !detail ||
      !detail.characterId ||
      !detail.skill ||
      !Array.isArray(detail.skill.effects) ||
      !detail.skill.effects.length ||
      !validProvenance(detail.provenance)
    ) {
      return false;
    }

    const character = getCharacter(
      detail.characterId
    );

    if (
      !character ||
      character.revision !==
        detail.characterRevision
    ) {
      return false;
    }

    const record = getRecord(
      detail.characterId,
      true
    );

    const skill = detail.skill;

    const operation =
      skill.operation || "CREATE";

    let previous = null;

    if (
      operation === "PLAY" ||
      operation === "MODIFY"
    ) {

      previous = findSkill(
        detail.characterId,
        skill.targetSkill
      );

      if (!previous) return false;

    } else {

      previous = Array.from(
        record.skills.values()
      ).find(function(item) {

        return keyOf(item.name) ===
          keyOf(skill.name);

      }) || null;

    }

    if (
      !previous &&
      record.skills.size >= CONFIG.MAX_SKILLS
    ) {
      return false;
    }

    const id = previous
      ? previous.id
      : crypto.randomUUID();

    const item = {

      id: id,

      characterId: String(
        detail.characterId
      ),

      characterRevision:
        detail.characterRevision,

      name: clean(
        skill.name || "想像技能"
      ).slice(0, 100),

      description: clean(
        skill.description
      ).slice(0, 1000),

      effects: clone(skill.effects),

      anchors: clone(
        detail.anchors || []
      ),

      provenance: clone(
        detail.provenance
      ),

      createdAt: previous
        ? previous.createdAt
        : Date.now(),

      updatedAt: Date.now(),

      lastPlayedAt: Date.now(),

      playCount: previous
        ? previous.playCount + 1
        : 1

    };

   
    // 再次發動不改寫原始技能設定。

    if (
      operation === "PLAY" &&
      previous
    ) {

      previous.lastPlayedAt = Date.now();

      previous.playCount++;

      // 寫回真正的角色技能記憶。
      record.skills.set(
        previous.id,
        previous
      );

      record.lastSkillId = previous.id;

      savedCount++;

      emit(
        "mindspace:skill-remembered",
        clone(previous)
      );

      return true;

    }



    record.skills.set(id, item);

    record.lastSkillId = id;

    savedCount++;

    emit(
      "mindspace:skill-remembered",
      clone(item)
    );

    return true;

  }

  /***********************************************
   * 02｜查詢指定技能
   ***********************************************/

  function findSkill(characterId, target) {

    const record = getRecord(characterId);

    if (!record) return null;

    const value = clean(target);

    if (!value) return null;

    if (record.skills.has(value)) {

      return clone(
        record.skills.get(value)
      );

    }

    if (
      /^(LAST|剛才|剛剛|上一個|剛才的技能|剛剛的技能)$/i
        .test(value)
    ) {

      const item = record.skills.get(
        record.lastSkillId
      );

      return item ? clone(item) : null;

    }

    const matches = Array.from(
      record.skills.values()
    ).filter(function(item) {

      return keyOf(item.name) ===
        keyOf(value);

    });

    return matches.length === 1
      ? clone(matches[0])
      : null;

  }

  /***********************************************
   * 03｜取得角色所有技能
   ***********************************************/

  function getSkills(characterId) {

    const record = getRecord(characterId);

    if (!record) return [];

    return Array.from(
      record.skills.values()
    ).map(clone);

  }

  /***********************************************
   * 04｜提供 OpenAI 精簡技能上下文
   ***********************************************/

  function getPromptMemory(characterId) {

    const record = getRecord(characterId);

    if (!record) return [];

    return getSkills(characterId)

      .sort(function(a, b) {
        return b.lastPlayedAt -
          a.lastPlayedAt;
      })

      .slice(0, 5)

      .map(function(item) {

        return {

          id: item.id,

          name: item.name,

          description:
            item.description.slice(0, 80),

          lastUsed:
            item.id === record.lastSkillId,

          effects: item.effects.map(
            function(effect) {

              return {

                type: effect.type,

                part: effect.part,

                colors: effect.colors,

                shape: effect.shape,

                motion: effect.motion,

                direction: effect.direction,

                duration: effect.duration,

                size: effect.size,

                speed: effect.speed,

                intensity: effect.intensity,

                count: effect.count,

                gravity: effect.gravity,

                trigger: effect.trigger

              };

            }
          )

        };

      });

  }

  /***********************************************
   * 05｜還原技能指令
   ***********************************************/

  function resolveCommand(characterId, command) {

    if (!command) {
      throw new Error("缺少技能指令");
    }

    if (command.operation === "CREATE") {
      return clone(command);
    }

    const previous = findSkill(
      characterId,
      command.targetSkill
    );

    if (!previous) {
      throw new Error("找不到指定的技能記憶");
    }

    if (command.operation === "PLAY") {

      return {

        operation: "PLAY",

        targetSkill: previous.id,

        name: previous.name,

        description: previous.description,

        effects: clone(previous.effects),

        repeat: command.repeat === true

      };

    }

    if (command.operation === "MODIFY") {

      if (
        !Array.isArray(command.effects) ||
        !command.effects.length
      ) {
        throw new Error("缺少修改後的技能效果");
      }

      return {

        operation: "MODIFY",

        targetSkill: previous.id,

        name: previous.name,

        description: clean(
          command.description ||
          previous.description
        ),

        effects: clone(command.effects),

        repeat: command.repeat === true

      };

    }

    if (command.operation === "STOP") {

      return {

        operation: "STOP",

        targetSkill: previous.id,

        name: previous.name

      };

    }

    throw new Error("不支援的技能操作");

  }

/***********************************************
 * LIBRARY｜還原角色技能記憶
 ***********************************************/

function restoreLibrarySkills(
  characterId,
  revision,
  skills,
  sourceRevision
) {

  const character = getCharacter(characterId);

  if (
    !character ||
    character.revision !== revision ||
    !Array.isArray(skills)
  ) {
    return 0;
  }

  const record = getRecord(characterId, true);

  let restored = 0;

  for (const original of skills.slice(0, CONFIG.MAX_SKILLS)) {

    if (
      !original ||
      original.characterRevision !== sourceRevision ||
      !validProvenance(original.provenance) ||
      !Array.isArray(original.effects) ||
      !original.effects.length ||
      !clean(original.name)
    ) {
      continue;
    }

    if (record.skills.size >= CONFIG.MAX_SKILLS) {
      break;
    }

    const id = crypto.randomUUID();

    const item = {
      ...clone(original),

      id: id,

      characterId: String(characterId),

      characterRevision: revision,

      // 不直接沿用其他角色的定位資料。
      // 實際定位由身體部位記憶負責。

      anchors: [],

      source: "LIBRARY",

      originalSkillId: original.id || null,

      restoredAt: Date.now()
    };

    record.skills.set(id, item);

    restored++;

  }

  const latest = Array.from(
    record.skills.values()
  ).sort(function(a, b) {

    return (b.lastPlayedAt || 0) -
      (a.lastPlayedAt || 0);

  })[0];

  record.lastSkillId = latest
    ? latest.id
    : null;

  return restored;

}

  /***********************************************
   * 06｜完整記憶資料
   ***********************************************/

  function getAll() {

    return Array.from(
      memory.values()
    ).map(function(record) {

      return {

        characterId: record.characterId,

        lastSkillId: record.lastSkillId,

        skills: Array.from(
          record.skills.values()
        ).map(clone)

      };

    });

  }

  function getStatus() {

    let skillCount = 0;

    for (const record of memory.values()) {
      skillCount += record.skills.size;
    }

    return {

      version: CONFIG.VERSION,

      characterCount: memory.size,

      skillCount: skillCount,

      savedCount: savedCount,

      storage: "SESSION_MEMORY",

      characters: getAll()

    };

  }

  /***********************************************
   * 07｜監聽成功發動的技能
   ***********************************************/

  window.addEventListener(
    "mindspace:skill-started",
    function(event) {

      try {

        remember(event.detail);

      } catch (error) {

        console.warn(
          "[Mindspace Skill Memory]",
          error.message
        );

      }

    }
  );

  /***********************************************
   * 08｜公開接口
   ***********************************************/

  window.MindspaceSpatialSkillMemory = {

    version: CONFIG.VERSION,

    remember: remember,
    restoreLibrarySkills: restoreLibrarySkills,

    findSkill: findSkill,

    getSkills: getSkills,

    getPromptMemory: getPromptMemory,

    resolveCommand: resolveCommand,

    getAll: getAll,

    getStatus: getStatus

  };

  console.info(
    "[Mindspace Skill Memory] V" +
    CONFIG.VERSION +
    " Ready"
  );

})();
