/*************************************************
 * Mindspace Spatial Camera Manager V1.0.0
 *
 * STEP 2.1.1.1
 *
 * 01 攝影機設備偵測
 * 02 內建與外接攝影機選擇
 * 03 記憶上次使用的攝影機
 * 04 共用原有攝影機架構
 * 05 攝影機設備變更監聽
 * 06 管理員攝影機設定介面
 *************************************************/

(function () {

  "use strict";

  const CONFIG = {

    VERSION: "1.0.0",

    STORAGE_KEY: "mindspace-spatial-camera-id",

    WIDTH: 1280,

    HEIGHT: 720,

    FRAME_RATE: 30

  };

  let devices = [];

  let selectedDeviceId = "";

  let refreshing = false;

  let lastError = "";

  let refreshGeneration = 0;

  /***********************************************
   * 01｜取得已儲存的攝影機
   ***********************************************/

  try {

    selectedDeviceId =
      localStorage.getItem(CONFIG.STORAGE_KEY) || "";

  } catch (error) {

    selectedDeviceId = "";

  }

  /***********************************************
   * 02｜基本工具
   ***********************************************/

  function getAI() {

    return window.MindspaceSpatialAI;

  }

  function getWorld() {

    return window.MindspaceSpatialWorld;

  }

  function getVideo() {

    return document.getElementById("video");

  }

  function authorized() {

    const ai = getAI();

    return Boolean(ai && ai.isAuthorized());

  }

  function emit(name, detail) {

    window.dispatchEvent(

      new CustomEvent(name, {

        detail: detail

      })

    );

  }

  function saveSelection() {

    try {

      localStorage.setItem(

        CONFIG.STORAGE_KEY,

        selectedDeviceId

      );

    } catch (error) {

      console.warn(

        "[Mindspace Camera] 無法儲存攝影機設定"

      );

    }

  }

  /***********************************************
   * 03｜建立攝影機管理介面
   ***********************************************/

  const panel = document.createElement("details");

  panel.id = "spatialCameraManager";

  panel.hidden = true;

  panel.style.cssText = `

    margin:12px 20px;

    padding:12px;

    border:1px solid #36515a;

    border-radius:12px;

    background:#172a32;

    color:#ffffff;

  `;

  panel.innerHTML = `

    <summary style="cursor:pointer;font-size:14px;">

      攝影機設定

    </summary>

    <div style="

      display:flex;

      flex-wrap:wrap;

      align-items:center;

      gap:10px;

      margin-top:12px;

    ">

      <select

        id="spatialCameraSelect"

        style="

          padding:10px;

          background:#0d1c23;

          border:1px solid #49616c;

          border-radius:8px;

          color:white;

          max-width:100%;

          min-width:180px;

          font-size:14px;

        "

      >

        <option value="">

          自動選擇攝影機

        </option>

      </select>

      <button

        id="spatialCameraRefresh"

        type="button"

      >

        重新偵測

      </button>

    </div>

    <p

      id="spatialCameraMessage"

      style="

        font-size:12px;

        color:#a9bdc7;

        margin-bottom:0;

      "

    >

      開啟攝影機權限後即可取得設備名稱。

    </p>

  `;

  const header = document.querySelector("header");

  if (header) {

    header.insertAdjacentElement(

      "afterend",

      panel

    );

  } else {

    document.body.prepend(panel);

  }

  const select = document.getElementById(

    "spatialCameraSelect"

  );

  const refreshButton = document.getElementById(

    "spatialCameraRefresh"

  );

  const message = document.getElementById(

    "spatialCameraMessage"

  );

  function setMessage(text) {

    message.textContent = text;

  }

  /***********************************************
   * 04｜取得目前實際使用的攝影機
   ***********************************************/

  function getActiveDeviceId() {

    const video = getVideo();

    if (!video || !video.srcObject) {

      return "";

    }

    const tracks = video.srcObject.getVideoTracks();

    const track = tracks.find(function (item) {

      return item.readyState === "live";

    });

    if (!track) return "";

    const settings = track.getSettings();

    return settings.deviceId || "";

  }

  /***********************************************
   * 05｜更新攝影機選單
   ***********************************************/

  function renderDevices() {

    select.replaceChildren();

    const automatic = document.createElement("option");

    automatic.value = "";

    automatic.textContent = "自動選擇攝影機";

    select.appendChild(automatic);

    devices.forEach(function (device, index) {

      if (!device.deviceId) return;

      const option = document.createElement("option");

      option.value = device.deviceId;

      option.textContent =

        device.label ||

        "攝影機 " + (index + 1);

      select.appendChild(option);

    });

    select.value = selectedDeviceId;

    if (select.value !== selectedDeviceId) {

      select.value = "";

    }

  }

  /***********************************************
   * 06｜取得攝影機設備清單
   ***********************************************/

  async function refreshDevices() {

    if (!authorized()) {

      return [];

    }

    if (

      !navigator.mediaDevices ||

      !navigator.mediaDevices.enumerateDevices

    ) {

      setMessage("此瀏覽器不支援設備清單。");

      return [];

    }

    const generation = ++refreshGeneration;

    refreshing = true;

    refreshButton.disabled = true;

    lastError = "";

    try {

      const list = await navigator.mediaDevices

        .enumerateDevices();

      if (

        generation !== refreshGeneration ||

        !authorized()

      ) {

        return [];

      }

      devices = list.filter(function (device) {

        return device.kind === "videoinput";

      });

      renderDevices();

      const activeId = getActiveDeviceId();

      const activeDevice = devices.find(

        function (device) {

          return device.deviceId === activeId;

        }

      );

      if (activeDevice && activeId) {

        setMessage(

          "目前使用：" +

          (activeDevice.label || "攝影機")

        );

      } else {

        setMessage(

          "偵測到 " +

          devices.length +

          " 個攝影機設備；設備名稱可能需要先授權。"

        );

      }

      emit("mindspace:camera-devices-updated", {

        count: devices.length,

        selectedDeviceId: selectedDeviceId

      });

      return getDevices();

    } catch (error) {

      lastError = error.message;

      setMessage(

        "攝影機偵測失敗：" + error.message

      );

      return [];

    } finally {

      if (generation === refreshGeneration) {

        refreshing = false;

        refreshButton.disabled = false;

      }

    }

  }

  /***********************************************
   * 07｜取得攝影機清單
   ***********************************************/

  function getDevices() {

    return devices.map(function (device) {

      return {

        deviceId: device.deviceId,

        label: device.label,

        kind: device.kind

      };

    });

  }

  /***********************************************
   * 08｜選擇攝影機
   ***********************************************/

  function selectDevice(deviceId) {

    if (!authorized()) {

      throw new Error("尚未取得 AI 授權");

    }

    if (typeof deviceId !== "string") {

      throw new Error("攝影機 ID 格式錯誤");

    }

    if (

      deviceId &&

      !devices.some(function (device) {

        return device.deviceId === deviceId;

      })

    ) {

      throw new Error("找不到指定攝影機");

    }

    selectedDeviceId = deviceId;

    saveSelection();

    renderDevices();

    emit("mindspace:camera-selection-changed", {

      deviceId: selectedDeviceId

    });

    setMessage(

      "已儲存攝影機選擇，等待鏡頭切換整合。"

    );

    return selectedDeviceId;

  }

  /***********************************************
   * 09｜建立攝影機設定
   ***********************************************/

  function getConstraints(deviceId) {

    const id = typeof deviceId === "string"

      ? deviceId

      : selectedDeviceId;

    const videoConstraints = {

      width: {

        ideal: CONFIG.WIDTH

      },

      height: {

        ideal: CONFIG.HEIGHT

      },

      frameRate: {

        ideal: CONFIG.FRAME_RATE

      }

    };

    if (id) {

      videoConstraints.deviceId = {

        exact: id

      };

    } else {

      videoConstraints.facingMode = {

        ideal: "environment"

      };

    }

    return {

      audio: false,

      video: videoConstraints

    };

  }

  /***********************************************
   * 10｜取得指定攝影機影像
   *
   * 由 World 模組負責呼叫。
   * 不會自行開啟第二個攝影機。
   ***********************************************/

  async function acquireStream(deviceId) {

    if (!authorized()) {

      throw new Error("尚未取得 AI 授權");

    }

    if (

      !navigator.mediaDevices ||

      !navigator.mediaDevices.getUserMedia

    ) {

      throw new Error("此瀏覽器不支援攝影機");

    }

    const constraints = getConstraints(deviceId);

    const stream = await navigator.mediaDevices

      .getUserMedia(constraints);

    if (!authorized()) {

      stream.getTracks().forEach(function (track) {

        track.stop();

      });

      throw new Error("攝影機開啟期間授權已失效");

    }

    return stream;

  }

  /***********************************************
   * 11｜同步實際攝影機狀態
   ***********************************************/

  async function syncActiveCamera() {

    await refreshDevices();

    const activeId = getActiveDeviceId();

    const video = getVideo();

    if (video && video.srcObject) {

      const activeDevice = devices.find(

        function (device) {

          return device.deviceId === activeId;

        }

      );

      const name = activeDevice

        ? activeDevice.label || "攝影機"

        : "攝影機";

      setMessage(

        "目前使用：" +

        name +

        "｜" +

        video.videoWidth +

        " × " +

        video.videoHeight

      );

    }

  }

  /***********************************************
   * 12｜操作事件
   ***********************************************/

  select.addEventListener(

    "change",

    function () {

      try {

        selectDevice(select.value);

      } catch (error) {

        lastError = error.message;

        renderDevices();

        setMessage(error.message);

      }

    }

  );

  refreshButton.addEventListener(

    "click",

    refreshDevices

  );

  panel.addEventListener(

    "toggle",

    function () {

      if (panel.open && authorized()) {

        refreshDevices();

      }

    }

  );

  /***********************************************
   * 13｜設備插拔監聽
   ***********************************************/

  if (

    navigator.mediaDevices &&

    navigator.mediaDevices.addEventListener

  ) {

    navigator.mediaDevices.addEventListener(

      "devicechange",

      function () {

        if (authorized()) {

          refreshDevices();

        }

      }

    );

  }

  /***********************************************
   * 14｜AI 授權同步
   ***********************************************/

  function updateAuthorization() {

    const allowed = authorized();

    panel.hidden = !allowed;

    if (allowed) {

      refreshDevices();

    } else {

      refreshGeneration++;

      refreshing = false;

      refreshButton.disabled = false;

      panel.open = false;

      devices = [];

      renderDevices();

    }

  }

  window.addEventListener(

    "mindspace:spatial-ai-auth-changed",

    updateAuthorization

  );

  /***********************************************
   * 15｜攝影機載入完成
   ***********************************************/

  const video = getVideo();

  if (video) {

    video.addEventListener(

      "loadedmetadata",

      function () {

        if (authorized()) {

          syncActiveCamera();

        }

      }

    );

  }

  /***********************************************
   * 16｜系統狀態
   ***********************************************/

  function getStatus() {

    const world = getWorld();

    const video = getVideo();

    return {

      version: CONFIG.VERSION,

      authorized: authorized(),

      refreshing: refreshing,

      deviceCount: devices.length,

      selectedDeviceId: selectedDeviceId,

      activeDeviceId: getActiveDeviceId(),

      running: Boolean(

        world && world.getStatus().running

      ),

      width: video ? video.videoWidth : 0,

      height: video ? video.videoHeight : 0,

      lastError: lastError

    };

  }

  /***********************************************
   * 17｜公開 API
   ***********************************************/

  window.MindspaceSpatialCameraManager = {

    version: CONFIG.VERSION,

    refreshDevices: refreshDevices,

    getDevices: getDevices,

    selectDevice: selectDevice,

    getConstraints: getConstraints,

    acquireStream: acquireStream,

    syncActiveCamera: syncActiveCamera,

    getActiveDeviceId: getActiveDeviceId,

    getStatus: getStatus

  };

  /***********************************************
   * 18｜初始化
   ***********************************************/

  updateAuthorization();

  console.info(

    "[Mindspace Camera Manager] V" +

    CONFIG.VERSION +

    " Ready"

  );

})();
