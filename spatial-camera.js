
(function () {

  "use strict";

  const VERSION = "1.0.0";

  let THREE = null;
  let scene = null;
  let camera = null;
  let renderer = null;

  let video = null;
  let stream = null;
  let texture = null;
  let preview = null;

  let panel = null;
  let startButton = null;
  let stopButton = null;
  let switchButton = null;
  let previewButton = null;
  let statusLabel = null;

  let initialized = false;
  let starting = false;
  let running = false;
  let previewVisible = true;

  let generation = 0;

  let facingMode = "environment";

  let lastError = "";

  // ========================================
  // 01｜攝影機狀態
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

    previewButton.textContent =
      previewVisible
        ? "隱藏影像"
        : "顯示影像";

  }

  // ========================================
  // 02｜建立攝影機介面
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
      "gap:8px",
      "padding:12px",
      "max-width:calc(100vw - 40px)",
      "border-radius:18px",
      "background:rgba(255,255,255,.78)",
      "backdrop-filter:blur(12px)",
      "-webkit-backdrop-filter:blur(12px)",
      "font-family:Arial,sans-serif",
      "color:#41677b",
      "box-shadow:0 4px 20px rgba(0,0,0,.05)"

    ].join(";");

    const title = document.createElement("div");

    title.textContent = "即時實體影像";

    title.style.cssText =

      "font-size:13px;font-weight:600";

    panel.appendChild(title);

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
        "padding:9px 12px",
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
      createButton("切換鏡頭");

    previewButton =
      createButton("隱藏影像");

    panel.appendChild(row);

    statusLabel =
      document.createElement("div");

    statusLabel.style.cssText =

      "font-size:11px;max-width:280px;" +
      "line-height:1.5;overflow-wrap:anywhere";

    statusLabel.textContent =
      "攝影機尚未開啟";

    panel.appendChild(statusLabel);

    document.body.appendChild(panel);

    startButton.addEventListener(

      "click",

      function () {

        start();

      }

    );

    stopButton.addEventListener(

      "click",

      function () {

        stop();

      }

    );

    switchButton.addEventListener(

      "click",

      async function () {

        facingMode =

          facingMode === "environment"

            ? "user"

            : "environment";

        stop();

        await start();

      }

    );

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

    refreshButtons();

  }

  // ========================================
  // 03｜建立 Video 元件
  // ========================================

  function createVideo() {

    video = document.createElement("video");

    video.id = "spatial-live-video";

    video.autoplay = true;

    video.muted = true;

    video.defaultMuted = true;

    video.playsInline = true;

    video.setAttribute(
      "playsinline",
      ""
    );

    video.setAttribute(
      "webkit-playsinline",
      ""
    );

    video.setAttribute(
      "muted",
      ""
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

  }

  // ========================================
  // 04｜等待攝影機影像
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

            performance.now() -
            startTime > 12000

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
  // 05｜建立即時影像材質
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
  // 06｜建立 Three.js 影像預覽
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

    // 預覽固定在攝影機視野內。
    // 切換立體與俯視視角時，
    // 預覽仍然維持相同位置。

    camera.add(preview);

    updatePreviewLayout();

  }

  // ========================================
  // 07｜影像比例及畫面位置
  // ========================================

  function updatePreviewLayout() {

    if (!preview || !video) return;

    if (!video.videoWidth) return;

    const distance = 10;

    const fovRadians =
      THREE.MathUtils.degToRad(camera.fov);

    const viewHeight =

      2 *

      Math.tan(fovRadians / 2) *

      distance;

    const viewWidth =

      viewHeight * camera.aspect;

    const videoAspect =

      video.videoWidth /

      video.videoHeight;

    let width = Math.min(

      viewWidth * 0.34,

      viewHeight * 0.29 * videoAspect

    );

    let height = width / videoAspect;

    const margin =
      viewHeight * 0.035;

    preview.scale.set(

      width,
      height,
      1

    );

    // 固定於左下方，避開右上控制面板。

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
  // 08｜移除預覽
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
  // 09｜開啟攝影機
  // ========================================

  async function start() {

    if (!initialized) return false;

    if (starting || running) {

      return false;

    }

    if (

      !navigator.mediaDevices ||

      typeof navigator.mediaDevices
        .getUserMedia !== "function"

    ) {

      setStatus(

        "目前瀏覽器不支援攝影機，" +
        "請使用 HTTPS 網頁。"

      );

      return false;

    }

    starting = true;

    lastError = "";

    const activeGeneration =
      ++generation;

    setStatus("正在開啟攝影機...");

    refreshButtons();

    let newStream = null;

    try {

      newStream =

        await navigator.mediaDevices
          .getUserMedia({

            audio: false,

            video: {

              facingMode: {

                ideal: facingMode

              },

              width: {

                ideal: 1280

              },

              height: {

                ideal: 720

              },

              frameRate: {

                ideal: 30,

                max: 30

              }

            }

          });

      // 避免關閉攝影機後，
      // 延遲回傳的影像重新啟動。

      if (

        activeGeneration !== generation

      ) {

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

      if (

        activeGeneration !== generation

      ) {

        return false;

      }

      createVideoTexture();

      previewVisible = true;

      createPreview();

      running = true;

      starting = false;

      const videoTrack =
        stream.getVideoTracks()[0];

      if (videoTrack) {

        videoTrack.addEventListener(

          "ended",

          function () {

            if (

              activeGeneration === generation

            ) {

              stop();

              setStatus(
                "攝影機連線已中斷"
              );

            }

          }

        );

      }

      setStatus(

        "即時影像已連線 · " +

        video.videoWidth +

        " × " +

        video.videoHeight

      );

      refreshButtons();

      window.dispatchEvent(

        new CustomEvent(

          "mindspace:camera-started",

          {

            detail: {

              width: video.videoWidth,

              height: video.videoHeight,

              facingMode: facingMode

            }

          }

        )

      );

      return true;

    } catch (error) {

      if (

        activeGeneration !== generation

      ) {

        return false;

      }

      console.error(

        "[Mindspace Camera]",

        error

      );

      stop();

      lastError =
        error.message || String(error);

      if (

        error.name === "NotAllowedError"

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

          "攝影機可能正在被其他程式使用"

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
  // 10｜關閉攝影機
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

    setStatus("攝影機已關閉");

    refreshButtons();

    window.dispatchEvent(

      new CustomEvent(
        "mindspace:camera-stopped"
      )

    );

  }

  // ========================================
  // 11｜即時影像擷取接口
  // ========================================

  // 未來提供給背景分離、Roboflow、
  // OpenAI 角色辨識等模組。
  // 本身不會呼叫任何 AI API。

  function captureFrame(targetCanvas) {

    if (

      !running ||

      !video ||

      video.readyState < 2

    ) {

      return null;

    }

    const canvas =

      targetCanvas ||

      document.createElement("canvas");

    canvas.width = video.videoWidth;

    canvas.height = video.videoHeight;

    const ctx =
      canvas.getContext("2d");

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
  // 12｜取得影像來源
  // ========================================

  function getVideo() {

    return video;

  }

  function getTexture() {

    return texture;

  }

  function getStatus() {

    return {

      version: VERSION,

      initialized: initialized,

      running: running,

      starting: starting,

      previewVisible: previewVisible,

      facingMode: facingMode,

      width:

        video && running

          ? video.videoWidth

          : 0,

      height:

        video && running

          ? video.videoHeight

          : 0,

      lastError: lastError

    };

  }

  // ========================================
  // 13｜初始化模組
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

    // Three.js 攝影機必須位於場景中，
    // 才能渲染附著於攝影機的預覽物件。

    if (!camera.parent) {

      scene.add(camera);

    }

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

    initialized = true;

    console.log(

      "[Mindspace Camera] Ready",

      VERSION

    );

    return true;

  }

  // ========================================
  // 14｜公開模組接口
  // ========================================

  window.MindspaceSpatialCamera = {

    version: VERSION,

    init: init,

    start: start,

    stop: stop,

    getVideo: getVideo,

    getTexture: getTexture,

    getStatus: getStatus,

    captureFrame: captureFrame,

    updatePreviewLayout:
      updatePreviewLayout

  };

})();
