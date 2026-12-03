
(function () {

  "use strict";

  const VERSION = "1.1.0";

  const CONFIG = {

    STORAGE_KEY: "mindspace-camera-v11",

    WIDTH: 1280,

    HEIGHT: 720,

    FPS: 30,

    VIDEO_TIMEOUT: 12000

  };

  let THREE = null;
  let scene = null;
  let camera = null;
  let renderer = null;

  let video = null;
  let stream = null;
  let texture = null;
  let preview = null;

  let panel = null;
  let deviceSelect = null;
  let startButton = null;
  let stopButton = null;
  let switchButton = null;
  let previewButton = null;
  let refreshButton = null;
  let statusLabel = null;

  let initialized = false;
  let starting = false;
  let running = false;
  let previewVisible = true;

  let generation = 0;
  let deviceScanId = 0;

  let facingMode = "environment";

  let devices = [];

  let selectedDeviceId = "";

  let activeDeviceId = "";

  let lastError = "";

  // ========================================
  // 01｜攝影機設定記憶
  // ========================================

  function loadPreference() {

    try {

      const raw = localStorage.getItem(
        CONFIG.STORAGE_KEY
      );

      if (!raw) return;

      const data = JSON.parse(raw);

      selectedDeviceId =
        typeof data.deviceId === "string"
          ? data.deviceId
          : "";

      facingMode =
        data.facingMode === "user"
          ? "user"
          : "environment";

    } catch (error) {

      console.warn(
        "[Mindspace Camera] 無法讀取鏡頭設定",
        error
      );

    }

  }

  function savePreference() {

    try {

      localStorage.setItem(

        CONFIG.STORAGE_KEY,

        JSON.stringify({

          deviceId: selectedDeviceId,

          facingMode: facingMode

        })

      );

    } catch (error) {

      console.warn(
        "[Mindspace Camera] 無法儲存鏡頭設定",
        error
      );

    }

  }

  // ========================================
  // 02｜攝影機支援檢查
  // ========================================

  function isSupported() {

    return Boolean(

      navigator.mediaDevices &&

      typeof navigator.mediaDevices
        .getUserMedia === "function"

    );

  }

  // ========================================
  // 03｜狀態及按鈕
  // ========================================

  function setStatus(message) {

    if (statusLabel) {

      statusLabel.textContent = message;

    }

  }

  function refreshButtons() {

    if (!startButton) return;

    startButton.disabled =
      starting || running;

    stopButton.disabled =
      !starting && !running;

    switchButton.disabled =
      starting || !running;

    previewButton.disabled =
      !running;

    refreshButton.disabled =
      starting;

    deviceSelect.disabled =
      starting;

    previewButton.textContent =
      previewVisible
        ? "隱藏影像"
        : "顯示影像";

    const buttons = [

      startButton,
      stopButton,
      switchButton,
      previewButton,
      refreshButton

    ];

    buttons.forEach(function (button) {

      button.style.opacity =
        button.disabled ? "0.45" : "1";

      button.style.cursor =
        button.disabled
          ? "default"
          : "pointer";

    });

  }

  // ========================================
  // 04｜建立攝影機介面
  // ========================================

  function createInterface() {

    panel = document.createElement("div");

    panel.id = "spatial-camera-panel";

    panel.style.cssText = [

      "position:fixed",
      "top:76px",
      "right:20px",
      "z-index:40",
      "display:flex",
      "flex-direction:column",
      "gap:9px",
      "padding:12px",
      "width:310px",
      "max-width:calc(100vw - 40px)",
      "border-radius:18px",
      "background:rgba(255,255,255,.85)",
      "backdrop-filter:blur(12px)",
      "-webkit-backdrop-filter:blur(12px)",
      "font-family:Arial,sans-serif",
      "color:#41677b",
      "box-shadow:0 4px 20px rgba(0,0,0,.06)"

    ].join(";");

    const title = document.createElement("div");

    title.textContent =
      "即時實體影像 · V1.1";

    title.style.cssText =
      "font-size:13px;font-weight:600";

    panel.appendChild(title);

    const label = document.createElement("label");

    label.textContent = "選擇攝影機";

    label.htmlFor = "spatial-camera-select";

    label.style.cssText =
      "font-size:11px;opacity:.85";

    panel.appendChild(label);

    // 攝影機下拉選單

    deviceSelect =
      document.createElement("select");

    deviceSelect.id =
      "spatial-camera-select";

    deviceSelect.style.cssText = [

      "width:100%",
      "padding:10px",
      "border:1px solid rgba(65,103,123,.15)",
      "border-radius:10px",
      "background:white",
      "color:#41677b",
      "font-size:13px",
      "outline:none"

    ].join(";");

    panel.appendChild(deviceSelect);

    const row = document.createElement("div");

    row.style.cssText =
      "display:flex;gap:5px;flex-wrap:wrap";

    function createButton(text) {

      const button =
        document.createElement("button");

      button.type = "button";

      button.textContent = text;

      button.style.cssText = [

        "border:none",
        "border-radius:12px",
        "padding:9px 11px",
        "font-size:12px",
        "background:rgba(255,255,255,.95)",
        "color:#41677b",
        "cursor:pointer"

      ].join(";");

      row.appendChild(button);

      return button;

    }

    startButton =
      createButton("開啟鏡頭");

    stopButton =
      createButton("關閉鏡頭");

    switchButton =
      createButton("前後切換");

    previewButton =
      createButton("隱藏影像");

    refreshButton =
      createButton("重新偵測");

    panel.appendChild(row);

    statusLabel =
      document.createElement("div");

    statusLabel.style.cssText = [

      "font-size:11px",
      "line-height:1.6",
      "overflow-wrap:anywhere",
      "white-space:pre-line"

    ].join(";");

    statusLabel.textContent =
      "攝影機尚未開啟";

    panel.appendChild(statusLabel);

    document.body.appendChild(panel);

    // 開啟鏡頭

    startButton.addEventListener(

      "click",

      function () {

        start();

      }

    );

    // 關閉鏡頭

    stopButton.addEventListener(

      "click",

      function () {

        stop();

      }

    );

    // 指定攝影機

    deviceSelect.addEventListener(

      "change",

      async function () {

        selectedDeviceId =
          deviceSelect.value;

        savePreference();

        if (running) {

          stop();

          await start();

        } else {

          setStatus(
            "已選擇攝影機，請開啟鏡頭"
          );

        }

      }

    );

    // 前後鏡頭切換

    switchButton.addEventListener(

      "click",

      async function () {

        const track = stream
          ? stream.getVideoTracks()[0]
          : null;

        const settings =

          track &&
          typeof track.getSettings === "function"

            ? track.getSettings()

            : {};

        const currentFacing =
          settings.facingMode || facingMode;

        facingMode =

          currentFacing === "environment"

            ? "user"

            : "environment";

        // 清除指定裝置，
        // 改以前後鏡頭方向選擇。

        selectedDeviceId = "";

        deviceSelect.value = "";

        savePreference();

        stop();

        await start();

      }

    );

    // 顯示或隱藏影像

    previewButton.addEventListener(

      "click",

      function () {

        previewVisible =
          !previewVisible;

        if (preview) {

          preview.visible =
            previewVisible;

        }

        refreshButtons();

      }

    );

    // 手動重新偵測裝置

    refreshButton.addEventListener(

      "click",

      async function () {

        const result =
          await enumerateCameras();

        if (result !== null) {

          setStatus(

            "已偵測到 " +

            result.length +

            " 個攝影機裝置"

          );

        }

      }

    );

    renderDeviceOptions();

    refreshButtons();

  }

  // ========================================
  // 05｜自動偵測所有攝影機
  // ========================================

  async function enumerateCameras() {

    if (

      !navigator.mediaDevices ||

      typeof navigator.mediaDevices
        .enumerateDevices !== "function"

    ) {

      return null;

    }

    const scanId = ++deviceScanId;

    try {

      const allDevices =

        await navigator.mediaDevices
          .enumerateDevices();

      if (scanId !== deviceScanId) {

        return null;

      }

      devices = allDevices.filter(

        function (device) {

          return device.kind === "videoinput";

        }

      );

      renderDeviceOptions();

      return devices.slice();

    } catch (error) {

      console.warn(

        "[Mindspace Camera] 裝置偵測失敗",

        error

      );

      return null;

    }

  }

  // ========================================
  // 06｜攝影機名稱與選單
  // ========================================

  function renderDeviceOptions() {

    if (!deviceSelect) return;

    deviceSelect.innerHTML = "";

    const autoOption =
      document.createElement("option");

    autoOption.value = "";

    autoOption.textContent =

      facingMode === "environment"

        ? "自動選擇（後置優先）"

        : "自動選擇（前置優先）";

    deviceSelect.appendChild(autoOption);

    let count = 0;

    devices.forEach(function (device) {

      // 尚未授權時，
      // 部分瀏覽器不會提供 deviceId。

      if (!device.deviceId) return;

      count++;

      const option =
        document.createElement("option");

      option.value = device.deviceId;

      option.textContent =

        device.label ||

        "攝影機 " + count;

      deviceSelect.appendChild(option);

    });

    const preferredId =
      selectedDeviceId || activeDeviceId;

    const exists = devices.some(

      function (device) {

        return (

          device.deviceId &&

          device.deviceId === preferredId

        );

      }

    );

    deviceSelect.value =

      exists ? preferredId : "";

  }

  // ========================================
  // 07｜建立 Video 元件
  // ========================================

  function createVideo() {

    video = document.createElement("video");

    video.id = "spatial-live-video";

    video.autoplay = true;

    video.muted = true;

    video.defaultMuted = true;

    video.playsInline = true;

    video.setAttribute(
      "playsinline", ""
    );

    video.setAttribute(
      "webkit-playsinline", ""
    );

    video.setAttribute(
      "muted", ""
    );

    video.style.cssText = [

      "position:fixed",
      "left:0",
      "top:0",
      "width:1px",
      "height:1px",
      "opacity:0",
      "pointer-events:none"

    ].join(";");

    document.body.appendChild(video);

    video.addEventListener(

      "resize",

      updatePreviewLayout

    );

  }

  // ========================================
  // 08｜等待影像準備完成
  // ========================================

  function waitForVideo(activeGeneration) {

    return new Promise(

      function (resolve, reject) {

        const startTime =
          performance.now();

        function check() {

          if (

            activeGeneration !== generation

          ) {

            reject(

              new Error("攝影機啟動已取消")

            );

            return;

          }

          if (

            video.readyState >= 2 &&

            video.videoWidth > 0 &&

            video.videoHeight > 0

          ) {

            resolve();

            return;

          }

          if (

            performance.now() - startTime >

            CONFIG.VIDEO_TIMEOUT

          ) {

            reject(

              new Error(
                "等待攝影機影像逾時"
              )

            );

            return;

          }

          setTimeout(check, 50);

        }

        check();

      }

    );

  }

  // ========================================
  // 09｜建立攝影機請求參數
  // ========================================

  function buildConstraints(deviceId) {

    const videoConstraints = {

      width: {

        ideal: CONFIG.WIDTH

      },

      height: {

        ideal: CONFIG.HEIGHT

      },

      frameRate: {

        ideal: CONFIG.FPS,

        max: CONFIG.FPS

      }

    };

    if (deviceId) {

      // 指定 USB 或其他攝影機。

      videoConstraints.deviceId = {

        exact: deviceId

      };

    } else {

      // 手機與平板前後鏡頭。

      videoConstraints.facingMode = {

        ideal: facingMode

      };

    }

    return {

      audio: false,

      video: videoConstraints

    };

  }

  // ========================================
  // 10｜取得攝影機串流
  // ========================================

  async function requestStream(activeGeneration) {

    const requestedId = selectedDeviceId;

    try {

      return await navigator.mediaDevices
        .getUserMedia(

          buildConstraints(requestedId)

        );

    } catch (error) {

      if (activeGeneration !== generation) {

        throw error;

      }

      // 上次記憶的裝置已不存在，
      // 改用自動選擇模式。

      const unavailable =

        error.name === "NotFoundError" ||

        error.name === "OverconstrainedError" ||

        error.name === "DevicesNotFoundError";

      if (requestedId && unavailable) {

        selectedDeviceId = "";

        savePreference();

        renderDeviceOptions();

        setStatus(

          "原本的攝影機無法使用，" +

          "正在自動選擇其他鏡頭..."

        );

        return await navigator.mediaDevices
          .getUserMedia(

            buildConstraints("")

          );

      }

      throw error;

    }

  }

  // ========================================
  // 11｜建立即時影像材質
  // ========================================

  function createVideoTexture() {

    if (texture) {

      texture.dispose();

    }

    texture =
      new THREE.VideoTexture(video);

    texture.colorSpace =
      THREE.SRGBColorSpace;

    texture.minFilter =
      THREE.LinearFilter;

    texture.magFilter =
      THREE.LinearFilter;

    texture.generateMipmaps = false;

    return texture;

  }

  // ========================================
  // 12｜建立 Three.js 影像預覽
  // ========================================

  function createPreview() {

    removePreview();

    const geometry =
      new THREE.PlaneGeometry(1, 1);

    const material =
      new THREE.MeshBasicMaterial({

        map: texture,

        toneMapped: false,

        depthTest: false,

        depthWrite: false,

        side: THREE.DoubleSide

      });

    preview = new THREE.Mesh(

      geometry,

      material

    );

    preview.name =
      "MindspaceLiveCameraPreview";

    preview.renderOrder = 10000;

    preview.frustumCulled = false;

    preview.visible = previewVisible;

    camera.add(preview);

    updatePreviewLayout();

  }

  // ========================================
  // 13｜自動適應不同影像比例
  // ========================================

  function updatePreviewLayout() {

    if (!preview || !video || !camera) {

      return;

    }

    if (!video.videoWidth || !video.videoHeight) {

      return;

    }

    const distance = 10;

    let viewWidth = 0;

    let viewHeight = 0;

    if (camera.isOrthographicCamera) {

      viewWidth =

        (camera.right - camera.left) /

        camera.zoom;

      viewHeight =

        (camera.top - camera.bottom) /

        camera.zoom;

    } else {

      const fov =

        typeof camera.getEffectiveFOV === "function"

          ? camera.getEffectiveFOV()

          : camera.fov;

      const fovRadians =
        THREE.MathUtils.degToRad(fov);

      viewHeight =

        2 *

        Math.tan(fovRadians / 2) *

        distance;

      viewWidth =
        viewHeight * camera.aspect;

    }

    const videoAspect =

      video.videoWidth /

      video.videoHeight;

    const width = Math.min(

      viewWidth * 0.34,

      viewHeight * 0.29 * videoAspect

    );

    const height = width / videoAspect;

    const margin =
      viewHeight * 0.035;

    preview.scale.set(

      width,

      height,

      1

    );

    preview.position.set(

      -viewWidth / 2 +
      width / 2 +
      margin,

      -viewHeight / 2 +
      height / 2 +
      viewHeight * 0.15,

      -distance

    );

  }

  // ========================================
  // 14｜移除影像預覽
  // ========================================

  function removePreview() {

    if (!preview) return;

    if (preview.parent) {

      preview.parent.remove(preview);

    }

    preview.geometry.dispose();

    preview.material.dispose();

    preview = null;

  }

  // ========================================
  // 15｜開啟攝影機
  // ========================================

  async function start() {

    if (!initialized) return false;

    if (starting || running) return false;

    if (!isSupported()) {

      setStatus(

        "目前瀏覽器不支援攝影機，" +

        "請使用 HTTPS 網頁。"

      );

      return false;

    }

    starting = true;

    lastError = "";

    const activeGeneration = ++generation;

    setStatus("正在開啟攝影機...");

    refreshButtons();

    let newStream = null;

    try {

      newStream = await requestStream(

        activeGeneration

      );

      // 防止關閉後，
      // 延遲回傳的串流重新啟動。

      if (activeGeneration !== generation) {

        newStream.getTracks().forEach(

          function (track) {

            track.stop();

          }

        );

        return false;

      }

      stream = newStream;

      video.srcObject = stream;

      await video.play();

      await waitForVideo(

        activeGeneration

      );

      if (activeGeneration !== generation) {

        return false;

      }

      createVideoTexture();

      previewVisible = true;

      createPreview();

      const videoTrack =
        stream.getVideoTracks()[0];

      let settings = {};

      if (

        videoTrack &&

        typeof videoTrack.getSettings === "function"

      ) {

        settings = videoTrack.getSettings();

      }

      activeDeviceId =

        settings.deviceId ||

        selectedDeviceId ||

        "";

      if (activeDeviceId) {

        selectedDeviceId =
          activeDeviceId;

      }

      if (

        settings.facingMode === "user" ||

        settings.facingMode === "environment"

      ) {

        facingMode =
          settings.facingMode;

      }

      savePreference();

      running = true;

      starting = false;

      // 偵測鏡頭中斷或外接裝置拔除。

      if (videoTrack) {

        videoTrack.addEventListener(

          "ended",

          function () {

            if (

              activeGeneration === generation

            ) {

              stop();

              setStatus(

                "攝影機已中斷或被拔除，" +

                "請重新選擇鏡頭。"

              );

              enumerateCameras();

            }

          }

        );

      }

      const deviceName =

        videoTrack && videoTrack.label

          ? videoTrack.label

          : "攝影機";

      const fps =

        typeof settings.frameRate === "number"

          ? Math.round(settings.frameRate)

          : null;

      let message =

        "即時影像已連線\n" +

        deviceName + "\n" +

        video.videoWidth +

        " × " +

        video.videoHeight;

      if (fps !== null) {

        message += " · " + fps + " FPS";

      }

      setStatus(message);

      refreshButtons();

      // 授權完成後重新取得完整裝置名稱。

      enumerateCameras();

      window.dispatchEvent(

        new CustomEvent(

          "mindspace:camera-started",

          {

            detail: {

              width: video.videoWidth,

              height: video.videoHeight,

              facingMode: facingMode,

              deviceId: activeDeviceId,

              deviceName: deviceName

            }

          }

        )

      );

      return true;

    } catch (error) {

      if (activeGeneration !== generation) {

        return false;

      }

      console.error(

        "[Mindspace Camera]",

        error

      );

      stop();

      lastError =

        error.message ||

        String(error);

      if (

        error.name === "NotAllowedError" ||

        error.name === "PermissionDeniedError"

      ) {

        setStatus(

          "攝影機權限未開啟，" +

          "請允許瀏覽器使用鏡頭。"

        );

      } else if (

        error.name === "NotFoundError"

      ) {

        setStatus(

          "找不到可使用的攝影機"

        );

      } else if (

        error.name === "NotReadableError"

      ) {

        setStatus(

          "攝影機無法讀取，" +

          "可能正在被其他程式使用。"

        );

      } else if (

        error.name === "OverconstrainedError"

      ) {

        setStatus(

          "攝影機不支援目前設定，" +

          "請選擇其他鏡頭。"

        );

      } else {

        setStatus(

          "攝影機啟動失敗：" +

          lastError

        );

      }

      return false;

    }

  }

  // ========================================
  // 16｜關閉攝影機
  // ========================================

  function stop() {

    generation++;

    starting = false;

    running = false;

    removePreview();

    if (texture) {

      texture.dispose();

      texture = null;

    }

    if (stream) {

      stream.getTracks().forEach(

        function (track) {

          track.stop();

        }

      );

      stream = null;

    }

    if (video) {

      video.pause();

      video.srcObject = null;

    }

    activeDeviceId = "";

    setStatus("攝影機已關閉");

    refreshButtons();

    renderDeviceOptions();

    window.dispatchEvent(

      new CustomEvent(

        "mindspace:camera-stopped"

      )

    );

  }

  // ========================================
  // 17｜攝影機裝置變更偵測
  // ========================================

  async function handleDeviceChange() {

    const activeGeneration = generation;

    const result = await enumerateCameras();

    if (result === null) return;

    if (activeGeneration !== generation) return;

    if (running && stream) {

      const track = stream.getVideoTracks()[0];

      const hasDeviceIds = result.some(

        function (device) {

          return Boolean(device.deviceId);

        }

      );

      const activeExists = result.some(

        function (device) {

          return device.deviceId === activeDeviceId;

        }

      );

      const disconnected =

        !track ||

        track.readyState === "ended" ||

        (

          activeDeviceId &&

          hasDeviceIds &&

          !activeExists

        );

      if (disconnected) {

        stop();

        setStatus(

          "使用中的攝影機已拔除，" +

          "請選擇其他鏡頭。"

        );

        return;

      }

    }

    // 新增攝影機時只更新選單，
    // 不自動中斷目前的創作。

    if (!running && !starting) {

      setStatus(

        "攝影機裝置已更新 · " +

        result.length +

        " 個裝置"

      );

    }

  }

  // ========================================
  // 18｜即時影像擷取接口
  // ========================================

  // 未來提供給：
  // 1. 即時背景分離
  // 2. Roboflow 多作品追蹤
  // 3. OpenAI 角色辨識
  // 4. 特殊能力附著
  //
  // 此函式本身不呼叫任何 AI API。

  function captureFrame(targetCanvas) {

    if (

      !running ||

      !video ||

      video.readyState < 2 ||

      !video.videoWidth ||

      !video.videoHeight

    ) {

      return null;

    }

    const canvas =

      targetCanvas ||

      document.createElement("canvas");

    if (canvas.width !== video.videoWidth) {

      canvas.width = video.videoWidth;

    }

    if (canvas.height !== video.videoHeight) {

      canvas.height = video.videoHeight;

    }

    const ctx = canvas.getContext("2d");

    if (!ctx) return null;

    ctx.drawImage(

      video,

      0,

      0,

      canvas.width,

      canvas.height

    );

    return canvas;

  }

  // ========================================
  // 19｜取得攝影機來源
  // ========================================

  function getVideo() {

    return video;

  }

  function getTexture() {

    return texture;

  }

  function getStream() {

    return stream;

  }

  function getDevices() {

    return devices.map(

      function (device) {

        return {

          deviceId: device.deviceId,

          label: device.label,

          kind: device.kind

        };

      }

    );

  }

  // ========================================
  // 20｜指定攝影機接口
  // ========================================

  async function selectDevice(deviceId) {

    if (starting) return false;

    selectedDeviceId =

      typeof deviceId === "string"

        ? deviceId

        : "";

    savePreference();

    renderDeviceOptions();

    if (running) {

      stop();

      return await start();

    }

    return true;

  }

  // ========================================
  // 21｜取得攝影機狀態
  // ========================================

  function getStatus() {

    const track = stream

      ? stream.getVideoTracks()[0]

      : null;

    const settings =

      track &&

      typeof track.getSettings === "function"

        ? track.getSettings()

        : {};

    return {

      version: VERSION,

      initialized: initialized,

      running: running,

      starting: starting,

      previewVisible: previewVisible,

      facingMode: facingMode,

      selectedDeviceId: selectedDeviceId,

      activeDeviceId: activeDeviceId,

      deviceName:

        track ? track.label : "",

      deviceCount: devices.length,

      width:

        video && running

          ? video.videoWidth

          : 0,

      height:

        video && running

          ? video.videoHeight

          : 0,

      frameRate:

        settings.frameRate || 0,

      lastError: lastError

    };

  }

  // ========================================
  // 22｜初始化模組
  // ========================================

  function init(options) {

    if (initialized) return true;

    if (

      !options ||

      !options.THREE ||

      !options.scene ||

      !options.camera ||

      !options.renderer

    ) {

      throw new Error(

        "Mindspace Camera 缺少 Three.js 參數"

      );

    }

    THREE = options.THREE;

    scene = options.scene;

    camera = options.camera;

    renderer = options.renderer;

    if (!camera.parent) {

      scene.add(camera);

    }

    loadPreference();

    createVideo();

    createInterface();

    window.addEventListener(

      "resize",

      function () {

        requestAnimationFrame(

          updatePreviewLayout

        );

      }

    );

    window.addEventListener(

      "pagehide",

      stop

    );

    window.addEventListener(

      "pageshow",

      function (event) {

        if (event.persisted) {

          enumerateCameras();

        }

      }

    );

    // 支援 devicechange 的瀏覽器
    // 可自動偵測 USB 攝影機插拔。

    if (

      navigator.mediaDevices &&

      typeof navigator.mediaDevices
        .addEventListener === "function"

    ) {

      navigator.mediaDevices.addEventListener(

        "devicechange",

        handleDeviceChange

      );

    }

    initialized = true;

    enumerateCameras();

    console.log(

      "[Mindspace Camera] Ready",

      VERSION

    );

    return true;

  }

  // ========================================
  // 23｜公開模組接口
  // ========================================

  window.MindspaceSpatialCamera = {

    version: VERSION,

    init: init,

    start: start,

    stop: stop,

    getVideo: getVideo,

    getTexture: getTexture,

    getStream: getStream,

    getDevices: getDevices,

    getStatus: getStatus,

    selectDevice: selectDevice,

    refreshDevices: enumerateCameras,

    captureFrame: captureFrame,

    updatePreviewLayout:
      updatePreviewLayout

  };

})();
