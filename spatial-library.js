
/*************************************************
 * MINDSPACE SPATIAL LIBRARY V1.0.0
 *
 * STEP 04-B2
 *
 * 01 角色素材匯出
 * 02 環境素材匯出
 * 03 技能記憶保存
 * 04 身體部位記憶保存
 * 05 生命特性保存
 * 06 Firebase 永久儲存
 * 07 防止同時重複上傳
 * 08 不額外呼叫 OpenAI
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialLibrary) {

    return;

  }

  const CONFIG = {

    VERSION: "1.0.0",

    MAX_NAME_LENGTH: 100,

    MAX_DESCRIPTION_LENGTH: 2000,

    MAX_METADATA_BYTES: 500000

  };

  const pending = new Set();

  const state = {

    saving: false,

    savedCount: 0,

    failedCount: 0,

    lastSavedAssetId: null,

    lastError: null

  };


  /***********************************************
   * 01｜基本工具
   ***********************************************/

  function clone(value) {

    return JSON.parse(

      JSON.stringify(value)

    );

  }


  function clean(value, max = 100) {

    return String(value || "")

      .trim()

      .slice(0, max);

  }


  function emit(name, detail = {}) {

    window.dispatchEvent(

      new CustomEvent(

        "mindspace:library-" + name,

        { detail }

      )

    );

  }


  function getFirebase() {

    const firebase =

      window.MindspaceSpatialFirebase;

    if (

      !firebase ||

      typeof firebase.saveAsset !== "function"

    ) {

      throw new Error("Firebase 素材庫尚未載入");

    }

    return firebase;

  }


  function validProvenance(value) {

    return Boolean(

      value &&

      value.provider === "OpenAI" &&

      value.verified === true &&

      value.requestId &&

      value.responseId

    );

  }


  function validateMetadata(value) {

    const metadata = { ...value };

    delete metadata.image;

    const size = new TextEncoder().encode(

      JSON.stringify(metadata)

    ).length;

    if (size > CONFIG.MAX_METADATA_BYTES) {

      throw new Error("素材記憶資料容量過大");

    }

  }


  /***********************************************
   * 02｜取得目前世界角色
   ***********************************************/

  function getAvailableCharacters() {

    const renderer =

      window.MindspaceSpatialCharacter;

    if (!renderer) return [];

    return renderer.getCharacters()

      .filter(function(item) {

        return Boolean(

          item.hasImage &&

          validProvenance(item.provenance)

        );

      })

      .map(function(item) {

        return {

          id: String(item.id),

          roleId: item.roleId,

          revision: item.revision,

          description: item.description || "",

          type: "character"

        };

      });

  }


  /***********************************************
   * 03｜取得目前世界環境
   ***********************************************/

  function getAvailableEnvironments() {

    const environment =

      window.MindspaceSpatialEnvironment;

    if (

      !environment ||

      typeof environment.getLibraryAssets

        !== "function"

    ) {

      return [];

    }

    return environment.getLibraryAssets();

  }


  /***********************************************
   * 04｜取得有效技能記憶
   ***********************************************/

  function getSkills(characterId, revision) {

    const module =

      window.MindspaceSpatialSkillMemory;

    if (!module) return [];

    return module.getSkills(characterId)

      .filter(function(item) {

        return Boolean(

          item.characterRevision === revision &&

          validProvenance(item.provenance) &&

          Array.isArray(item.effects) &&

          item.effects.length > 0

        );

      })

      .slice(0, 100)

      .map(clone);

  }


  /***********************************************
   * 05｜取得有效身體部位記憶
   ***********************************************/

  function getBodyMemory(characterId, revision) {

    const module =

      window.MindspaceSpatialBodyMemory;

    if (!module) return [];

    return module.getParts(characterId)

      .filter(function(item) {

        return Boolean(

          item.characterRevision === revision &&

          validProvenance(item) &&

          item.coordinateSpace ===

            "CROPPED_CHARACTER" &&

          item.source ===

            "CHILD_POINTING_OPENAI" &&

          Number.isFinite(item.u) &&

          Number.isFinite(item.v) &&

          item.u >= 0 &&

          item.u <= 1 &&

          item.v >= 0 &&

          item.v <= 1

        );

      })

      .slice(0, 100)

      .map(clone);

  }


  /***********************************************
   * 06｜取得生命特性
   ***********************************************/

  function getLifeProfile(character) {

    const profile = character.lifeProfile;

    const ai = window.MindspaceSpatialAI;

    if (

      !profile ||

      !ai ||

      typeof ai.validateLifeProfile !== "function" ||

      !ai.validateLifeProfile(profile) ||

      !validProvenance(profile.provenance)

    ) {

      return null;

    }

    return clone(profile);

  }


  /***********************************************
   * 07｜共用儲存流程
   ***********************************************/

  async function runSave(key, task) {

    if (pending.has(key)) {

      throw new Error("此素材正在儲存中");

    }

    pending.add(key);

    state.saving = true;

    state.lastError = null;

    emit("saving", { key });

    try {

      const result = await task();

      state.savedCount++;

      state.lastSavedAssetId = result.id;

      emit("saved", result);

      return result;

    } catch (error) {

      state.failedCount++;

      state.lastError =

        error.message || String(error);

      emit("error", {

        key,

        message: state.lastError

      });

      throw error;

    } finally {

      pending.delete(key);

      state.saving = pending.size > 0;

    }

  }


  /***********************************************
   * 08｜永久保存數位角色
   ***********************************************/

  async function saveCharacter(

    characterId,

    options = {}

  ) {

    const id = String(characterId);

    return runSave(

      "character:" + id,

      async function() {

        const renderer =

          window.MindspaceSpatialCharacter;

        if (!renderer) {

          throw new Error("角色模組尚未載入");

        }

        const character =

          renderer.getCharacter(id, true);

        if (

          !character ||

          !character.image ||

          !validProvenance(character.provenance) ||

          character.provenance.referenceImageUsed

            !== true

        ) {

          throw new Error("找不到有效的數位角色");

        }

        const name = clean(

          options.name,

          CONFIG.MAX_NAME_LENGTH

        );

        if (!name) {

          throw new Error("請輸入角色名稱");

        }

        const revision = character.revision;

        const payload = {

          name: name,

          type: "character",

          description: clean(

            character.description,

            CONFIG.MAX_DESCRIPTION_LENGTH

          ),

          image: character.image,

          skills: getSkills(id, revision),

          bodyMemory: getBodyMemory(id, revision)

        };

        const lifeProfile =

          getLifeProfile(character);

        if (lifeProfile) {

          payload.lifeProfile = lifeProfile;

        }

        if (options.parentAssetId) {

          payload.parentAssetId =

            options.parentAssetId;

        }

        validateMetadata(payload);

        // 確認擷取期間角色沒有換成其他版本。

        const latest =

          renderer.getCharacter(id);

        if (

          !latest ||

          latest.revision !== revision

        ) {

          throw new Error(

            "角色造型正在更新，請稍後再儲存"

          );

        }

        const firebase = getFirebase();

        return await firebase.saveAsset(payload);

      }

    );

  }


  /***********************************************
   * 09｜永久保存環境素材
   ***********************************************/

  async function saveEnvironment(

    environmentId,

    options = {}

  ) {

    const id = String(environmentId);

    return runSave(

      "environment:" + id,

      async function() {

        const environment =

          window.MindspaceSpatialEnvironment;

        if (

          !environment ||

          typeof environment.exportLibraryAsset

            !== "function"

        ) {

          throw new Error("環境匯出接口尚未載入");

        }

        const asset =

          await environment.exportLibraryAsset(id);

        const name = clean(

          options.name || asset.description,

          CONFIG.MAX_NAME_LENGTH

        );

        if (!name) {

          throw new Error("請輸入環境名稱");

        }

        const payload = {

          name: name,

          type: "environment",

          description: clean(

            asset.description,

            CONFIG.MAX_DESCRIPTION_LENGTH

          ),

          image: asset.image

        };

        if (options.parentAssetId) {

          payload.parentAssetId =

            options.parentAssetId;

        }

        validateMetadata(payload);

        const firebase = getFirebase();

        return await firebase.saveAsset(payload);

      }

    );

  }


  /***********************************************
   * 10｜讀取雲端素材
   ***********************************************/

  async function listAssets(options = {}) {

    return await getFirebase()

      .listAssets(options);

  }


  async function getAsset(id) {

    return await getFirebase()

      .getAsset(id);

  }


  /***********************************************
   * 11｜診斷資訊
   ***********************************************/

  function getStatus() {

    return {

      version: CONFIG.VERSION,

      ...state,

      pendingCount: pending.size,

      characterCount:

        getAvailableCharacters().length,

      environmentCount:

        getAvailableEnvironments().length

    };

  }


  /***********************************************
   * 12｜公開模組
   ***********************************************/

  window.MindspaceSpatialLibrary = Object.freeze({

    version: CONFIG.VERSION,

    getAvailableCharacters,

    getAvailableEnvironments,

    saveCharacter,

    saveEnvironment,

    listAssets,

    getAsset,

    getStatus

  });


  emit("ready", {

    version: CONFIG.VERSION

  });


  console.info(

    "[Mindspace Spatial Library] V" +

    CONFIG.VERSION +

    " Ready"

  );

})();
