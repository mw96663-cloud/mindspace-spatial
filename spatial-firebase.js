
/*************************************************
 * MINDSPACE SPATIAL
 * spatial-firebase.js
 *
 * VERSION 1.0.0
 *
 * Firebase 初始化
 * 匿名身分驗證
 * Spatial 獨立素材庫
 * PNG 圖片上傳
 * Firestore 永久保存
 * 雲端素材讀取
 * 管理員身分檢查
 *************************************************/

import {
  initializeApp,
  getApps
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";

import {
  getAuth,
  signInAnonymously,
  onAuthStateChanged,
  getIdTokenResult
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";

import {
  getFirestore,
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  setDoc,
  query,
  orderBy,
  limit,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

import {
  getStorage,
  ref,
  uploadBytes,
  getDownloadURL
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-storage.js";


/*************************************************
 * 01｜基本設定
 *************************************************/

const CONFIG = Object.freeze({

  VERSION: "1.0.0",

  APP_NAME: "MindspaceSpatial",

  COLLECTION: "spatial_assets",

  STORAGE_ROOT: "spatial_assets",

  SCHEMA_VERSION: 1,

  MAX_IMAGE_BYTES: 10 * 1024 * 1024,

  MAX_PAGE_SIZE: 100

});


const firebaseConfig = {

  apiKey: "AIzaSyDB_Z1Y-zQpu372kOryVFBDShSb3vOY7gg",

  authDomain: "mindspace-maze-relay.firebaseapp.com",

  projectId: "mindspace-maze-relay",

  storageBucket: "mindspace-maze-relay.firebasestorage.app",

  messagingSenderId: "600266323883",

  appId: "1:600266323883:web:9b0f51d915b430cec0c4ee",

  measurementId: "G-V724JHK2CM"

};


/*************************************************
 * 02｜系統狀態
 *************************************************/

const state = {

  initialized: false,

  connected: false,

  authenticated: false,

  firestoreReady: false,

  storageReady: false,

  uid: null,

  anonymous: false,

  admin: false,

  assetCount: 0,

  lastError: null,

  lastSavedAssetId: null,

  lastCheckedAt: null

};


let app = null;

let auth = null;

let db = null;

let storage = null;

let initializationPromise = null;


/*************************************************
 * 03｜事件通知
 *************************************************/

function emit(name, detail = {}) {

  window.dispatchEvent(

    new CustomEvent(

      "mindspace-spatial-firebase-" + name,

      { detail }

    )

  );

}


function reportError(error) {

  state.lastError = {

    code: error?.code || "UNKNOWN",

    message: error?.message || String(error)

  };

  emit("error", state.lastError);

  console.error(

    "[Mindspace Spatial Firebase]",

    error

  );

}


/*************************************************
 * 04｜等待身分驗證
 *************************************************/

function waitForAuth() {

  return new Promise((resolve, reject) => {

    const unsubscribe = onAuthStateChanged(

      auth,

      user => {

        unsubscribe();

        resolve(user);

      },

      error => {

        unsubscribe();

        reject(error);

      }

    );

  });

}


async function updateUserState(user) {

  state.authenticated = Boolean(user);

  state.uid = user?.uid || null;

  state.anonymous = Boolean(user?.isAnonymous);

  state.admin = false;

  if (user) {

    const token = await getIdTokenResult(user);

    state.admin = token.claims.admin === true;

  }

}


/*************************************************
 * 05｜Firebase 初始化
 *************************************************/

async function initialize() {

  if (initializationPromise) {

    return initializationPromise;

  }

  initializationPromise = (async () => {

    try {

      state.lastError = null;

      app = getApps().find(

        item => item.name === CONFIG.APP_NAME

      ) || initializeApp(

        firebaseConfig,

        CONFIG.APP_NAME

      );

      auth = getAuth(app);

      db = getFirestore(app);

      storage = getStorage(app);

      let user = await waitForAuth();

      if (!user) {

        const credential = await signInAnonymously(auth);

        user = credential.user;

      }

      await updateUserState(user);

      state.initialized = true;

      emit("initialized", getStatus());

      return getStatus();

    } catch (error) {

      state.initialized = false;

      state.connected = false;

      initializationPromise = null;

      reportError(error);

      throw error;

    }

  })();

  return initializationPromise;

}


/*************************************************
 * 06｜驗證登入
 *************************************************/

async function requireUser() {

  await initialize();

  const user = auth.currentUser;

  if (!user) {

    throw new Error("Firebase 尚未完成身分驗證");

  }

  return user;

}


/*************************************************
 * 07｜素材 ID
 *************************************************/

function createAssetId() {

  return doc(

    collection(db, CONFIG.COLLECTION)

  ).id;

}


/*************************************************
 * 08｜PNG 圖片驗證
 *************************************************/

async function normalizePNG(input) {

  let blob;

  if (input instanceof Blob) {

    blob = input;

  } else if (

    typeof input === "string"

    && input.startsWith("data:image/png;base64,")

  ) {

    const response = await fetch(input);

    blob = await response.blob();

  } else {

    throw new Error("素材必須為 PNG Blob 或 PNG Data URL");

  }

  if (blob.type !== "image/png") {

    throw new Error("目前只允許 PNG 圖片");

  }

  if (

    blob.size <= 0

    || blob.size > CONFIG.MAX_IMAGE_BYTES

  ) {

    throw new Error("圖片容量必須介於 0 至 10 MB 之間");

  }

  const bytes = new Uint8Array(

    await blob.slice(0, 8).arrayBuffer()

  );

  const signature = [

    137, 80, 78, 71, 13, 10, 26, 10

  ];

  const valid = signature.every(

    (value, index) => bytes[index] === value

  );

  if (!valid) {

    throw new Error("圖片不是有效的 PNG 格式");

  }

  return blob;

}


/*************************************************
 * 09｜素材資料驗證
 *************************************************/

function normalizeMetadata(input) {

  if (!input || typeof input !== "object") {

    throw new Error("缺少素材資料");

  }

  const name = String(input.name || "").trim();

  const type = input.type;

  if (!name || name.length > 100) {

    throw new Error("素材名稱格式不正確");

  }

  if (!["character", "environment"].includes(type)) {

    throw new Error("不支援的素材類型");

  }

  const data = {

    schemaVersion: CONFIG.SCHEMA_VERSION,

    name,

    type,

    sourceWorld: "spatial"

  };

  if (typeof input.description === "string") {

    data.description = input.description.slice(0, 2000);

  }

  if (type === "character") {

    if (Array.isArray(input.skills)) {

      if (input.skills.length > 100) {

        throw new Error("技能數量超過上限");

      }

      data.skills = input.skills;

    }

    if (Array.isArray(input.bodyMemory)) {

      if (input.bodyMemory.length > 100) {

        throw new Error("身體部位記憶超過上限");

      }

      data.bodyMemory = input.bodyMemory;

    }

    if (

      input.lifeProfile

      && typeof input.lifeProfile === "object"

      && !Array.isArray(input.lifeProfile)

    ) {

      if (Object.keys(input.lifeProfile).length > 30) {

        throw new Error("生命特性資料超過上限");

      }

      data.lifeProfile = input.lifeProfile;

    }

  }

  if (input.parentAssetId) {

    const parentId = String(input.parentAssetId);

    if (!/^[A-Za-z0-9_-]{10,128}$/.test(parentId)) {

      throw new Error("原始素材 ID 不正確");

    }

    data.parentAssetId = parentId;

  }

  return data;

}


/*************************************************
 * 10｜新增永久素材
 *************************************************/

async function saveAsset(input) {

  let imagePath = null;

  let assetId = null;

  let imageUploaded = false;

  try {

    state.lastError = null;

    const user = await requireUser();

    const metadata = normalizeMetadata(input);

    const blob = await normalizePNG(input.image);

    assetId = createAssetId();

    imagePath =

      CONFIG.STORAGE_ROOT

      + "/"

      + user.uid

      + "/"

      + assetId

      + ".png";

    const imageRef = ref(storage, imagePath);

    // 先確認 Firestore 可以連線

    await getDocsFromServer(

      query(

        collection(db, CONFIG.COLLECTION),

        limit(1)

      )

    );

    state.firestoreReady = true;

    // 上傳原始 PNG 圖片

    await uploadBytes(

      imageRef,

      blob,

      {

        contentType: "image/png"

      }

    );

    imageUploaded = true;

    state.storageReady = true;

    // 建立新的素材文件

    const assetRef = doc(

      db,

      CONFIG.COLLECTION,

      assetId

    );

    const data = {

      ...metadata,

      creatorUid: user.uid,

      imagePath,

      createdAt: serverTimestamp()

    };

    await setDoc(assetRef, data);

    // 從 Firebase 伺服器確認資料真的存在

    const snapshot = await getDocFromServer(assetRef);

    if (!snapshot.exists()) {

      throw new Error("Firebase 未確認素材已保存");

    }

    const imageURL = await getDownloadURL(imageRef);

    const result = {

      ...snapshot.data(),

      id: assetId,

      imageURL

    };

    state.lastSavedAssetId = assetId;

    state.connected = true;

    emit("asset-saved", result);

    return result;

  } catch (error) {

    if (imageUploaded) {

      console.warn(

        "[Mindspace Firebase] 圖片已上傳，但完整儲存流程未確認",

        {

          assetId,

          imagePath

        }

      );

    }

    reportError(error);

    throw error;

  }

}


/*************************************************
 * 11｜讀取單一素材
 *************************************************/

async function getAsset(assetId) {

  await requireUser();

  if (!/^[A-Za-z0-9_-]{10,128}$/.test(assetId)) {

    throw new Error("素材 ID 不正確");

  }

  const snapshot = await getDocFromServer(

    doc(

      db,

      CONFIG.COLLECTION,

      assetId

    )

  );

  if (!snapshot.exists()) {

    return null;

  }

  const data = snapshot.data();

  const expectedPath =

    CONFIG.STORAGE_ROOT

    + "/"

    + data.creatorUid

    + "/"

    + snapshot.id

    + ".png";

  if (

    data.sourceWorld !== "spatial"

    || data.schemaVersion !== CONFIG.SCHEMA_VERSION

    || data.imagePath !== expectedPath

    || !["character", "environment"].includes(data.type)

  ) {

    throw new Error("素材資料格式不正確");

  }

  const imageURL = await getDownloadURL(

    ref(storage, data.imagePath)

  );

  state.storageReady = true;

  return {

    ...data,

    id: snapshot.id,

    imageURL

  };

}


/*************************************************
 * 12｜讀取 Spatial 素材庫
 *************************************************/

async function listAssets(options = {}) {

  try {

    await requireUser();

    const pageSize = Math.min(

      CONFIG.MAX_PAGE_SIZE,

      Math.max(

        1,

        Math.floor(Number(options.limit) || 50)

      )

    );

    const snapshot = await getDocsFromServer(

      query(

        collection(db, CONFIG.COLLECTION),

        orderBy("createdAt", "desc"),

        limit(pageSize)

      )

    );

    const assets = [];

    for (const item of snapshot.docs) {

      const data = item.data();

      if (

        data.sourceWorld !== "spatial"

        || data.schemaVersion !== CONFIG.SCHEMA_VERSION

      ) {

        continue;

      }

      if (

        options.type

        && data.type !== options.type

      ) {

        continue;

      }

      assets.push({

        ...data,

        id: item.id

      });

    }

    state.firestoreReady = true;

    state.connected = true;

    state.assetCount = assets.length;

    state.lastCheckedAt = Date.now();

    emit("assets-loaded", {

      count: assets.length

    });

    return assets;

  } catch (error) {

    state.firestoreReady = false;

    state.connected = false;

    reportError(error);

    throw error;

  }

}


/*************************************************
 * 13｜真實 Firebase 連線測試
 *************************************************/

async function testConnection() {

  state.lastError = null;

  state.connected = false;

  state.firestoreReady = false;

  try {

    await initialize();

    const assets = await listAssets({

      limit: 100

    });

    state.connected = true;

    state.firestoreReady = true;

    state.lastCheckedAt = Date.now();

    const result = {

      success: true,

      provider: "Firebase",

      projectId: firebaseConfig.projectId,

      collection: CONFIG.COLLECTION,

      authenticated: state.authenticated,

      anonymous: state.anonymous,

      firestoreReady: true,

      storageReady: state.storageReady,

      assetCount: assets.length

    };

    emit("connection-tested", result);

    return result;

  } catch (error) {

    reportError(error);

    throw error;

  }

}


/*************************************************
 * 14｜狀態資訊
 *************************************************/

function getStatus() {

  return {

    version: CONFIG.VERSION,

    projectId: firebaseConfig.projectId,

    collection: CONFIG.COLLECTION,

    ...state

  };

}


/*************************************************
 * 15｜公開模組
 *************************************************/

window.MindspaceSpatialFirebase = Object.freeze({

  initialize,

  testConnection,

  saveAsset,

  getAsset,

  listAssets,

  getStatus

});


emit("module-ready", {

  version: CONFIG.VERSION

});

console.log(

  "[Mindspace Spatial Firebase] V" + CONFIG.VERSION

);
