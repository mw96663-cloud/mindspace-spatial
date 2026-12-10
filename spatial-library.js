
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

    VERSION: "1.3.0",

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
 * STEP 04-D1-C｜角色視覺資料保存
 ***********************************************/

function getCharacterTransform(character) {

  const transform = {};

  if (Number.isFinite(character.scale)) {

    transform.scale = character.scale;

  }

  if (Number.isFinite(character.rotation)) {

    transform.rotation = character.rotation;

  }

  if (Number.isFinite(character.imageWidth)) {

    transform.imageWidth = character.imageWidth;

  }

  if (Number.isFinite(character.imageHeight)) {

    transform.imageHeight = character.imageHeight;

  }

  if (Number.isFinite(character.imageAspect)) {

    transform.imageAspect = character.imageAspect;

  }

  if (

    character.imageCrop &&

    typeof character.imageCrop === "object"

  ) {

    transform.imageCrop = clone(

      character.imageCrop

    );

  }

  const position = character.position;

  if (position) {

    if (

      Number.isFinite(position.width) &&

      position.width > 0

    ) {

      transform.width = position.width;

    }

    if (

      Number.isFinite(position.height) &&

      position.height > 0

    ) {

      transform.height = position.height;

    }

  }

  return transform;

}
  /***********************************************
   * 08｜永久保存數位角色
   ***********************************************/

 
/***********************************************
 * 08｜永久保存數位角色
 *
 * STEP 04-D1-C
 *
 * 01 原始角色圖片
 * 02 語音命名
 * 03 創作描述
 * 04 技能記憶
 * 05 身體部位記憶
 * 06 生命特性
 * 07 圖片生成來源
 * 08 角色版本
 * 09 尺寸、旋轉與裁切
 * 10 想像接力來源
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

        throw new Error("請先使用語音為角色命名");

      }

      const revision = character.revision;

      if (

        !Number.isSafeInteger(revision) ||

        revision < 1

      ) {

        throw new Error("角色版本資料不正確");

      }

      /*******************************************
       * 完整素材資料
       *******************************************/

      const payload = {

        name: name,

        type: "character",

        description: clean(

          character.description,

          CONFIG.MAX_DESCRIPTION_LENGTH

        ),

        image: character.image,

        skills: getSkills(id, revision),

        bodyMemory: getBodyMemory(id, revision),

        imageProvenance: clone(

          character.provenance

        ),

        characterRevision: revision,

        characterTransform:

          getCharacterTransform(character)

      };

      /*******************************************
       * 生命特性
       *******************************************/

      const lifeProfile =

        getLifeProfile(character);

      if (lifeProfile) {

        payload.lifeProfile = lifeProfile;

      }

      /*******************************************
       * 想像接力來源
       *******************************************/

    const parentAssetId =
  character.parentAssetId ||
  options.parentAssetId ||
  null;

if (parentAssetId) {

  payload.parentAssetId = parentAssetId;

}

      /*******************************************
       * 確認資料容量
       *******************************************/

      validateMetadata(payload);

      /*******************************************
       * 確認角色版本未被替換
       *******************************************/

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

      /*******************************************
       * Firebase 永久保存
       *******************************************/

      const firebase = getFirebase();

      return await firebase.saveAsset(payload);

    }

  );

}


 
  
/***********************************************
 * 09｜永久保存環境素材
 *
 * STEP 04-D1-C
 *
 * 01 原始環境 PNG
 * 02 環境名稱與描述
 * 03 背景或獨立環境物件
 * 04 原始圖片生成來源
 * 05 尺寸與圖層資訊
 * 06 想像接力來源
 ***********************************************/

/*************************************************
 * FIX 07-B6
 * 完整環境收藏與想像接力
 *
 * 01 收藏目前完整背景
 * 02 保留真實 OpenAI 來源
 * 03 保留原始素材來源
 * 04 使用既有 Firebase 新增素材接口
 * 05 不傳送原始素材 ID 作為儲存 ID
 * 06 保留舊版環境素材相容性
 *************************************************/

async function saveEnvironment(

  environmentId,

  options = {}

) {

  const id = String(environmentId);

  return runSave(

    "environment:" + id,

    async function() {

      /*******************************************
       * 01｜取得目前環境模組
       *******************************************/

      const environment =

        window.MindspaceSpatialEnvironment;

      if (

        !environment ||

        typeof environment.exportLibraryAsset

          !== "function"

      ) {

        throw new Error(

          "環境匯出接口尚未載入"

        );

      }


      /*******************************************
       * 02｜匯出目前最新環境圖片
       *******************************************/

      const asset =

        await environment.exportLibraryAsset(id);


      /*******************************************
       * 03｜驗證真實 AI 素材來源
       *******************************************/

      if (

        !asset ||

        !asset.image ||

        !validProvenance(asset.provenance)

      ) {

        throw new Error(

          "環境素材資料不完整"

        );

      }


      /*******************************************
       * 04｜保留舊版素材相容性
       *******************************************/

      if (

        !["BACKGROUND", "LAYER"].includes(

          asset.kind

        )

      ) {

        throw new Error(

          "環境素材類型不正確"

        );

      }


      /*******************************************
       * 05｜建立新素材名稱
       *******************************************/

      const name = clean(

        options.name || asset.description,

        CONFIG.MAX_NAME_LENGTH

      );

      if (!name) {

        throw new Error(

          "缺少環境名稱"

        );

      }


      /*******************************************
       * 06｜建立全新的環境素材資料
       *
       * 不使用原始素材 ID 作為儲存 ID。
       *******************************************/

      const payload = {

        name: name,

        type: "environment",

        description: clean(

          asset.description,

          CONFIG.MAX_DESCRIPTION_LENGTH

        ),

        image: asset.image,

        imageProvenance: clone(

          asset.provenance

        ),

        environmentKind: asset.kind,

        environmentTransform: clone(

          asset.environmentTransform || {}

        )

      };


      /*******************************************
       * 07｜記錄想像接力來源
       *
       * parentAssetId 只記錄創作來源，
       * 不作為更新或覆蓋的目標。
       *******************************************/

      const parentAssetId =

        asset.parentAssetId ||

        options.parentAssetId ||

        null;

      if (parentAssetId) {

        payload.parentAssetId =

          String(parentAssetId);

      }


      /*******************************************
       * 08｜驗證素材資料
       *******************************************/

      validateMetadata(payload);


      /*******************************************
       * 09｜收藏診斷
       *******************************************/

      console.info(

        "[Mindspace Library] FIX 07-B6 Saving",

        {

          action: "SAVE_ENVIRONMENT",

          instanceId: id,

          name: name,

          environmentKind: asset.kind,

          revision: asset.revision || 1,

          parentAssetId:

            parentAssetId || null,

          fullBackground:

            asset.kind === "BACKGROUND",

          provider:

            asset.provenance.provider,

          requestId:

            asset.provenance.requestId

        }

      );


      /*******************************************
       * 10｜使用原有 Firebase 儲存功能
       *******************************************/

      const firebase = getFirebase();

      const savedAsset =

        await firebase.saveAsset(payload);


      /*******************************************
       * 11｜記錄儲存結果
       *******************************************/

      console.info(

        "[Mindspace Library] FIX 07-B6 Saved",

        {

          action: "ENVIRONMENT_SAVE_COMPLETED",

          name: name,

          parentAssetId:

            parentAssetId || null,

          result: savedAsset

        }

      );

      return savedAsset;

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
 * LIBRARY｜下載雲端原始 PNG
 ***********************************************/

async function downloadLibraryPNG(asset) {

  if (!asset || !asset.imageURL) {

    throw new Error("找不到雲端素材圖片");

  }

  const response = await fetch(asset.imageURL);

  if (!response.ok) {

    throw new Error(

      "雲端圖片讀取失敗：" +

      response.status

    );

  }

  const blob = await response.blob();

  if (

    blob.size <= 0 ||

    blob.size > 10 * 1024 * 1024

  ) {

    throw new Error("雲端圖片容量不正確");

  }

  const header = new Uint8Array(

    await blob.slice(0, 8).arrayBuffer()

  );

  const pngSignature = [

    137, 80, 78, 71, 13, 10, 26, 10

  ];

  if (

    !pngSignature.every(

      (value, index) => header[index] === value

    )

  ) {

    throw new Error("雲端素材不是有效 PNG");

  }

  const pngBlob = new Blob(

    [blob],

    { type: "image/png" }

  );

  return await new Promise(

    function(resolve, reject) {

      const reader = new FileReader();

      reader.onload = function() {

        resolve(reader.result);

      };

      reader.onerror = function() {

        reject(new Error("PNG 圖片轉換失敗"));

      };

      reader.readAsDataURL(pngBlob);

    }

  );

}


/***********************************************
 * LIBRARY｜加入心智空間
 ***********************************************/

/***********************************************
 * LIBRARY｜完整角色記憶還原
 ***********************************************/

function restoreCharacterMemory(asset, result) {

  const renderer =
    window.MindspaceSpatialCharacter;

  const characterAI =
    window.MindspaceSpatialCharacterAI;

  const skillMemory =
    window.MindspaceSpatialSkillMemory;

  const bodyMemory =
    window.MindspaceSpatialBodyMemory;

  const companion =
    window.MindspaceSpatialCompanion;

  if (
    !renderer ||
    !characterAI ||
    !skillMemory ||
    !bodyMemory ||
    !companion
  ) {
    throw new Error("想像接力模組尚未載入");
  }

  const character = renderer.getCharacter(
    result.id
  );

  if (!character) {
    throw new Error("找不到還原後的角色");
  }

  const revision = character.revision;

  const sourceRevision =
    asset.characterRevision || 1;

  let restoredSkills = 0;

  let restoredParts = 0;

  let restoredLife = false;

  /*********************************************
   * 01｜還原生命特性
   *********************************************/

  if (asset.lifeProfile) {

    restoredLife = renderer.setLifeProfile(

      character.id,

      revision,

      clone(asset.lifeProfile)

    ) === true;

  }

  /*********************************************
   * 02｜還原技能記憶
   *********************************************/

  restoredSkills = skillMemory.restoreLibrarySkills(

    character.id,

    revision,

    asset.skills || [],

    sourceRevision

  );

  /*********************************************
   * 03｜確認裁切位置一致
   *********************************************/

  const savedCrop =
    asset.characterTransform?.imageCrop;

  const currentCrop =
    character.imageCrop;

  const sameCrop = Boolean(

    savedCrop &&

    currentCrop &&

    ["x", "y", "width", "height"].every(

      function(key) {

        return (

          Number.isFinite(savedCrop[key]) &&

          Number.isFinite(currentCrop[key]) &&

          Math.abs(
            savedCrop[key] -
            currentCrop[key]
          ) <= 0.000001

        );

      }

    )

  );

  /*********************************************
   * 04｜還原身體部位記憶
   *********************************************/

  if (sameCrop) {

    restoredParts = bodyMemory.restoreLibraryParts(

      character.id,

      revision,

      asset.bodyMemory || [],

      sourceRevision

    );

  }

  /*********************************************
   * 05｜註冊 Character AI
   *********************************************/

  characterAI.registerLibraryCharacter(
    character.id
  );

  /*********************************************
   * 06｜AI 姊姊認識角色
   *********************************************/

  const role = companion.registerLibraryRole(
    character.id
  );

  if (!role) {

    throw new Error(
      "AI 姊姊尚未完成角色記憶還原"
    );

  }

  const memoryResult = {

    characterId: character.id,

    assetId: asset.id,

    restoredSkills: restoredSkills,

    restoredParts: restoredParts,

    restoredLife: restoredLife,

    sameCrop: sameCrop

  };

  emit("memory-restored", memoryResult);

  return memoryResult;

}

async function importAsset(

  assetId,

  position = {}

) {

  const id = String(assetId || "");

  if (!id) {

    throw new Error("缺少素材 ID");

  }

  const asset = await getAsset(id);

  if (

    !asset ||

    asset.sourceWorld !== "spatial" ||

    asset.schemaVersion !== 1

  ) {

    throw new Error("不是有效的 Spatial 素材");

  }

  if (

    !["character", "environment"].includes(

      asset.type

    )

  ) {

    throw new Error("不支援的素材類型");

  }

  const imageSource =

    await downloadLibraryPNG(asset);

  let result;

  if (asset.type === "character") {

    const renderer =

      window.MindspaceSpatialCharacter;

    if (

      !renderer ||

      typeof renderer.importLibraryCharacter

        !== "function"

    ) {

      throw new Error("角色還原模組尚未載入");

    }

  
result = await renderer.importLibraryCharacter(

  asset,

  imageSource,

  position

);

const restoredMemory = restoreCharacterMemory(

  asset,

  result

);

result = {

  ...result,

  restoredMemory

};


  } else {

    const environment =

      window.MindspaceSpatialEnvironment;

    if (

      !environment ||

      typeof environment.importLibraryEnvironment

        !== "function"

    ) {

      throw new Error("環境還原模組尚未載入");

    }

    result = await environment.importLibraryEnvironment(

      asset,

      imageSource,

      position

    );

  }

  if (!result || !result.id) {

    throw new Error("素材還原失敗");

  }

  emit("imported", {

    assetId: id,

    instanceId: result.id,

    type: asset.type,

    name: asset.name,

    position: { ...position }

  });

  return {

    ...result,

    assetId: id,

    type: asset.type,

    name: asset.name

  };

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
    
importAsset,
    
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
