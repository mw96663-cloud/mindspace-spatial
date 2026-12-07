/*************************************************
 * Mindspace Spatial UI V1.0.0
 *
 * 01 右側固定操作按鈕
 * 02 可開闔收納欄
 * 03 原有相機控制整合
 * 04 原有 AI 語音控制整合
 * 05 全螢幕操作
 * 06 共用相機預覽
 * 07 保留原有管理員功能
 *************************************************/

(function () {

  "use strict";

  const VERSION = "1.4.0";

  const $ = id => document.getElementById(id);

  let initialized = false;
  let drawerOpen = false;
  let previewFrame = null;
  let syncTimer = null;
  // 完整對話紀錄
const conversationHistory = [];

let conversationEventsBound = false;
  const ICONS = {

    camera: `
      <svg viewBox="0 0 24 24">
        <path d="M4 6h4l2-3h4l2 3h4
                 a2 2 0 0 1 2 2v11
                 a2 2 0 0 1-2 2H4
                 a2 2 0 0 1-2-2V8
                 a2 2 0 0 1 2-2z"/>
        <circle cx="12" cy="13" r="4"/>
      </svg>
    `,

    fullscreen: `
      <svg viewBox="0 0 24 24">
        <path d="M8 3H3v5M16 3h5v5
                 M21 16v5h-5M3 16v5h5"/>
      </svg>
    `,

    drawer: `
      <svg viewBox="0 0 24 24">
        <rect x="3" y="4" width="18"
              height="16" rx="3"/>
        <path d="M15 4v16M7 9l3 3-3 3"/>
      </svg>
    `,

    avatar: `
      <svg viewBox="0 0 100 100"
           xmlns="http://www.w3.org/2000/svg">

        <circle cx="50" cy="50" r="50"
                fill="#eee5f5"/>

        <path d="M19 40Q17 7 50 7
                 Q83 7 81 40L85 87
                 Q50 98 15 87Z"
              fill="#52392e"/>

        <path d="M20 100Q20 77 42 74
                 H58Q80 77 80 100"
              fill="#b6a0d4"/>

        <rect x="43" y="64" width="14"
              height="17" rx="6"
              fill="#edbea2"/>

        <ellipse cx="50" cy="47"
                 rx="27" ry="29"
                 fill="#f6d3b7"/>

        <path d="M22 35Q19 10 50 10
                 Q81 10 78 35Z"
              fill="#604235"/>

        <path d="M22 27L19 79L31 73L30 31Z
                 M78 27L81 79L69 73L70 31Z"
              fill="#604235"/>

        <ellipse cx="39" cy="47"
                 rx="4.5" ry="6"
                 fill="#44322b"/>

        <ellipse cx="61" cy="47"
                 rx="4.5" ry="6"
                 fill="#44322b"/>

        <circle cx="38" cy="45" r="1.5"
                fill="white"/>

        <circle cx="60" cy="45" r="1.5"
                fill="white"/>

        <ellipse cx="32" cy="58"
                 rx="5" ry="2.5"
                 fill="#eaa39b"/>

        <ellipse cx="68" cy="58"
                 rx="5" ry="2.5"
                 fill="#eaa39b"/>

        <path d="M44 61Q50 68 56 61"
              fill="none"
              stroke="#a65c59"
              stroke-width="2"
              stroke-linecap="round"/>

      </svg>
    `

  };


  /***********************************************
   * 01｜建立 UI
   ***********************************************/

  function createUI() {

    const stage = $("stage");

    const toolbar = document.createElement("nav");

    toolbar.id = "ms-toolbar";

    toolbar.innerHTML = `

      <button id="ms-camera"
              type="button"
              aria-label="相機"
              aria-pressed="false">

        ${ICONS.camera}

        <span>相機</span>

      </button>

      <button id="ms-companion"
              type="button"
              aria-label="陪玩姊姊"
              aria-pressed="false">

        <img class="ms-avatar"
             id="ms-companion-avatar"
             alt="陪玩姊姊">

        <span>陪玩姊姊</span>

      </button>

      <button id="ms-fullscreen"
              type="button"
              aria-label="全螢幕"
              aria-pressed="false">

        ${ICONS.fullscreen}

        <span>全螢幕</span>

      </button>

      <div class="ms-toolbar-divider"></div>

      <button id="ms-drawer-toggle"
              type="button"
              aria-label="操作收納欄"
              aria-controls="ms-drawer"
              aria-expanded="false">

        ${ICONS.drawer}

        <span>操作資訊</span>

      </button>

    `;

    const drawer = document.createElement("aside");

    drawer.id = "ms-drawer";

    drawer.setAttribute("aria-hidden", "true");

    drawer.inert = true;

    drawer.innerHTML = `

      <div class="ms-drawer-header">

        <strong>操作資訊</strong>

        <button id="ms-drawer-close"
                type="button">
          關閉
        </button>

      </div>

      <div class="ms-drawer-body">

        <section class="ms-section">

          <h2 class="ms-section-title">
            攝影機
          </h2>

          <div id="ms-camera-settings"></div>

        </section>

        <section class="ms-section">

          <h2 class="ms-section-title">
            即時辨識畫面
          </h2>

          <div id="ms-preview">

            <canvas id="ms-camera-preview"
                    width="640"
                    height="360">
            </canvas>

            <div id="ms-camera-placeholder">
              尚未開啟相機
            </div>

          </div>

        </section>

        <section class="ms-section">

          <h2 class="ms-section-title">
            陪玩姊姊
          </h2>

          <div id="ms-voice-container"></div>

<div class="ms-conversation-header">

  <span>對話紀錄</span>

  <span id="ms-conversation-count">
    0 則
  </span>

</div>

<div id="ms-conversation-history"
     role="log"
     aria-live="polite"
     aria-label="陪玩對話紀錄">

  <div id="ms-conversation-empty">

    啟動陪玩姊姊，一起開始想像吧！

  </div>

</div>

        </section>

        <section class="ms-section">

          <details id="ms-admin-details">

            <summary>
              系統設定
            </summary>

            <div id="ms-admin-tools"></div>

          </details>

        </section>

      </div>

    `;

    stage.appendChild(drawer);
    stage.appendChild(toolbar);

    const avatar = $("ms-companion-avatar");

    const fallbackAvatar =
      "data:image/svg+xml;charset=utf-8," +
      encodeURIComponent(ICONS.avatar);

    avatar.onerror = function () {

      avatar.onerror = null;
      avatar.src = fallbackAvatar;

    };

    avatar.src = "./companion-avatar.png";

  }


  /***********************************************
   * 02｜移動既有介面
   *
   * 使用原始 DOM 元件，
   * 保留原有事件及功能。
   ***********************************************/

  function moveElement(id, targetId) {

    const element = $(id);
    const destination = $(targetId);

    if (!element || !destination) return;

    if (element.parentElement !== destination) {

      destination.appendChild(element);

    }

  }


  function organizeExistingUI() {

    moveElement(
      "spatialCameraManager",
      "ms-camera-settings"
    );

    moveElement(
      "mindspace-voice-panel",
      "ms-voice-container"
    );

    moveElement(
      "status",
      "ms-admin-tools"
    );

    moveElement(
      "spatialLoginPanel",
      "ms-admin-tools"
    );

    moveElement(
      "info",
      "ms-admin-tools"
    );

    moveElement(
      "view",
      "ms-admin-tools"
    );

    moveElement(
      "reset",
      "ms-admin-tools"
    );

    const cameraPanel = $("spatialCameraManager");

    if (cameraPanel) {

      cameraPanel.open = true;

    }

    const start = $("start");

    if (start && start.parentElement) {

      const retry = Array.from(
        start.parentElement.children
      ).find(function (element) {

        return element.tagName === "BUTTON" &&
          element.textContent.trim() === "重新連線";

      });

      if (retry) {

        $("ms-admin-tools").appendChild(retry);

      }

    }

    const voiceBody = $("mindspace-voice-body");

    if (voiceBody) {

      voiceBody.style.display = "";

    }

  }


  /***********************************************
   * 03｜收納欄
   ***********************************************/

  function setDrawer(open) {

    drawerOpen = Boolean(open);

    $("stage").classList.toggle(
      "ms-drawer-open",
      drawerOpen
    );

    $("ms-drawer-toggle").setAttribute(
      "aria-expanded",
      String(drawerOpen)
    );

    $("ms-drawer").setAttribute(
      "aria-hidden",
      String(!drawerOpen)
    );

    $("ms-drawer").inert = !drawerOpen;

   if (drawerOpen) {

  startPreview();

  scrollConversationToBottom();

} else {

  stopPreview();

}

  }


  /***********************************************
   * 04｜共用原始相機
   *
   * 不建立第二個 MediaStream。
   * 不呼叫 getUserMedia。
   ***********************************************/

  function drawPreview() {

    if (!drawerOpen) {

      previewFrame = null;
      return;

    }

    const video = $("video");
    const preview = $("ms-camera-preview");
    const placeholder = $("ms-camera-placeholder");

    const context = preview.getContext("2d");

    const live = Boolean(

      video &&
      video.srcObject &&
      video.readyState >= 2 &&
      !video.paused &&
      video.videoWidth &&
      video.videoHeight &&
      video.srcObject.getVideoTracks().some(
        track => track.readyState === "live" &&
                 track.enabled
      )

    );

    if (live) {

      const width = 640;

      const height = Math.round(
        width * video.videoHeight / video.videoWidth
      );

      if (
        preview.width !== width ||
        preview.height !== height
      ) {

        preview.width = width;
        preview.height = height;

      }

      $("ms-preview").style.aspectRatio =
        width + " / " + height;

      context.drawImage(
        video,
        0,
        0,
        width,
        height
      );

     placeholder.hidden = true;

// 積木辨識框與光圈
drawTrackingOverlay(
  context,
  width,
  height
);

// MediaPipe 手部骨架
drawHands(
  context,
  width,
  height
);

    } else {

      context.clearRect(
        0,
        0,
        preview.width,
        preview.height
      );

      placeholder.hidden = false;

    }

    previewFrame =
      requestAnimationFrame(drawPreview);

  }

/***********************************************
 * 04.1｜積木辨識框與定位光圈
 *
 * 01 共用既有 Roboflow 追蹤資料
 * 02 不增加 AI API 呼叫
 * 03 每個作品獨立辨識框
 * 04 每個作品獨立定位光圈
 * 05 保留作品 ID 與辨識信心值
 ***********************************************/

const TRACK_COLORS = [

  "#ffda91",
  "#87ebd7",
  "#b7afff",
  "#ffadc3",
  "#9bd5ff",
  "#dcf5a0"

];

function drawTrackingOverlay(

  context,

  width,

  height

) {

  const tracker =

    window.MindspaceSpatialTracker;

  const identity =

    window.MindspaceSpatialIdentity;

  if (

    !tracker ||

    !tracker.getStatus().running

  ) {

    return;

  }

  const tracks = identity

    ? identity.getOverlayTracks(width, height)

    : tracker.getPixelTracks(width, height);

  if (!Array.isArray(tracks)) return;

  const now = performance.now();

  context.save();

  try {

    tracks.forEach(function(track) {

      if (

        !track.visible ||

        !track.rect ||

        track.alpha <= 0.1

      ) {

        return;

      }

      const rect = track.rect;

      const x = rect.x + rect.width / 2;

      const y = rect.y + rect.height / 2;

      const locked = Boolean(track.locked);

      const occluded =

        track.status === "OCCLUDED";

      const color = track.color ||

        TRACK_COLORS[

          Math.abs(Number(track.id) - 1) %

          TRACK_COLORS.length

        ] ||

        "#B58AF0";

      const radius = Math.max(

        18,

        Math.min(

          Math.hypot(

            rect.width,

            rect.height

          ) * 0.5 + 8,

          Math.min(width, height) * 0.35

        )

      );

      // 命名後固定光圈，不再呼吸閃爍。

      const pulse = locked

        ? 0

        : Math.sin(now * 0.003) * 2;

      context.save();

      try {

        context.globalAlpha = occluded

          ? 0.65

          : locked

            ? 1

            : Math.max(

                0.25,

                Math.min(1, track.alpha)

              );

        /*****************************************
         * A｜柔和光暈
         *****************************************/

        const gradient =

          context.createRadialGradient(

            x,

            y,

            radius * 0.4,

            x,

            y,

            radius * 1.5

          );

        gradient.addColorStop(

          0,

          color + "00"

        );

        gradient.addColorStop(

          0.65,

          color + "28"

        );

        gradient.addColorStop(

          1,

          color + "00"

        );

        context.fillStyle = gradient;

        context.beginPath();

        context.arc(

          x,

          y,

          radius * 1.5,

          0,

          Math.PI * 2

        );

        context.fill();


        /*****************************************
         * B｜固定身分光圈
         *****************************************/

        context.strokeStyle = color;

        context.lineWidth = locked ? 3 : 1.8;

        context.shadowColor = color;

        context.shadowBlur = locked ? 10 : 5;

        context.setLineDash(

          occluded ? [7, 6] : []

        );

        context.beginPath();

        context.arc(

          x,

          y,

          radius + pulse,

          0,

          Math.PI * 2

        );

        context.stroke();

        context.shadowBlur = 0;

        context.setLineDash([]);


        /*****************************************
         * C｜辨識定位框
         *****************************************/

        context.strokeStyle = color;

        context.lineWidth = 1;

        context.setLineDash([4, 4]);

        context.strokeRect(

          rect.x,

          rect.y,

          rect.width,

          rect.height

        );

        context.setLineDash([]);


        /*****************************************
         * D｜作品名稱
         *****************************************/

        const number =

          track.number || track.id;

        const name = locked

          ? String(track.name || "已命名作品")

              .slice(0, 18)

          : "作品 " + number;

        const statusText = occluded

          ? "暫時遮擋"

          : locked

            ? "已鎖定"

            : "辨識中";

        const label =

          name + " · " + statusText;

        context.font =

          "600 15px sans-serif";

        context.textAlign = "center";

        context.textBaseline = "middle";

        const labelWidth = Math.min(

          width - 8,

          context.measureText(label).width + 20

        );

        const labelX = Math.max(

          labelWidth / 2 + 4,

          Math.min(

            width - labelWidth / 2 - 4,

            x

          )

        );

        const labelY = Math.max(

          16,

          Math.min(

            height - 16,

            y + radius + 20

          )

        );

        context.fillStyle =

          "rgba(18, 25, 34, 0.88)";

        context.fillRect(

          labelX - labelWidth / 2,

          labelY - 13,

          labelWidth,

          26

        );

        context.strokeStyle = color;

        context.lineWidth = 1.2;

        context.strokeRect(

          labelX - labelWidth / 2,

          labelY - 13,

          labelWidth,

          26

        );

        context.fillStyle = "#FFFFFF";

        context.fillText(

          label,

          labelX,

          labelY,

          labelWidth - 10

        );

      } finally {

        context.restore();

      }

    });

  } finally {

    context.restore();

  }

}
  /***********************************************
   * 05｜MediaPipe 手部骨架
   ***********************************************/

  const CONNECTIONS = [

    [0,1], [1,2], [2,3], [3,4],

    [0,5], [5,6], [6,7], [7,8],

    [5,9], [9,10], [10,11], [11,12],

    [9,13], [13,14], [14,15], [15,16],

    [13,17], [17,18], [18,19], [19,20],

    [0,17]

  ];


  function drawHands(context, width, height) {

    const module = window.MindspaceSpatialHand;

    if (
      !module ||
      typeof module.getHands !== "function"
    ) return;

    const hands = module.getHands();

    if (!Array.isArray(hands)) return;

    context.save();

    hands.forEach(function (hand, index) {

      const points = hand.landmarks;

      if (!points || points.length < 21) return;

      const color = index === 0
        ? "#55ffbb"
        : "#ffcc55";

      context.strokeStyle = color;
      context.fillStyle = color;
      context.lineWidth = 2;

      CONNECTIONS.forEach(function (pair) {

        const a = points[pair[0]];
        const b = points[pair[1]];

        context.beginPath();

        context.moveTo(
          a.x * width,
          a.y * height
        );

        context.lineTo(
          b.x * width,
          b.y * height
        );

        context.stroke();

      });

      points.forEach(function (point) {

        context.beginPath();

        context.arc(
          point.x * width,
          point.y * height,
          3,
          0,
          Math.PI * 2
        );

        context.fill();

      });

      const tip = points[8];

      context.strokeStyle = "#ffe4a1";
      context.lineWidth = 2;

      context.beginPath();

      context.arc(
        tip.x * width,
        tip.y * height,
        11,
        0,
        Math.PI * 2
      );

      context.stroke();

    });

    context.restore();

  }


  function startPreview() {

    if (previewFrame !== null) return;

    previewFrame =
      requestAnimationFrame(drawPreview);

  }


  function stopPreview() {

    if (previewFrame !== null) {

      cancelAnimationFrame(previewFrame);

      previewFrame = null;

    }

  }


  /***********************************************
   * 06｜相機控制
   ***********************************************/

  function toggleCamera() {

    const world = window.MindspaceSpatialWorld;

    if (!world) return;

    const status = world.getStatus();

    if (status.running) {

      $("stop").click();

    } else if (!$("start").disabled) {

      $("start").click();

    }

    syncControls();

  }


  /***********************************************
   * 07｜陪玩姊姊控制
   ***********************************************/

  function toggleCompanion() {

    const originalButton =
      $("mindspace-voice-toggle");

    if (!originalButton) return;

    originalButton.click();

    syncControls();

  }


  /***********************************************
   * 08｜全螢幕
   ***********************************************/

  async function toggleFullscreen() {

    const stage = $("stage");

    if (document.fullscreenElement) {

      await document.exitFullscreen();

      stage.classList.remove("expanded");

    } else if (
      stage.classList.contains("expanded")
    ) {

      stage.classList.remove("expanded");

    } else {

      try {

        if (stage.requestFullscreen) {

          await stage.requestFullscreen();

        } else {

          stage.classList.add("expanded");

        }

      } catch (error) {

        stage.classList.add("expanded");

      }

    }

    syncControls();

  }


  /***********************************************
   * 09｜同步真實系統狀態
   ***********************************************/

  function syncControls() {

    const world = window.MindspaceSpatialWorld;

    const voice = window.MindspaceSpatialVoice;

    const ai = window.MindspaceSpatialAI;

    const cameraRunning = Boolean(

      world && world.getStatus().running

    );

    const companionEnabled = Boolean(

      voice && voice.getStatus().enabled

    );

    const fullscreen = Boolean(

      document.fullscreenElement ||

      $("stage").classList.contains("expanded")

    );

    const cameraButton = $("ms-camera");

    const companionButton = $("ms-companion");

    cameraButton.classList.toggle(
      "is-active",
      cameraRunning
    );

    cameraButton.setAttribute(
      "aria-pressed",
      String(cameraRunning)
    );

    cameraButton.disabled = cameraRunning

      ? $("stop").disabled

      : $("start").disabled;

    companionButton.classList.toggle(
      "is-active",
      companionEnabled
    );

    companionButton.setAttribute(
      "aria-pressed",
      String(companionEnabled)
    );

    companionButton.disabled =

      !companionEnabled &&

      (!ai || !ai.isAuthorized());

    $("ms-fullscreen").classList.toggle(
      "is-active",
      fullscreen
    );

    $("ms-fullscreen").setAttribute(
      "aria-pressed",
      String(fullscreen)
    );

   const loginPanel = $("spatialLoginPanel");

const loginRequired = Boolean(

  loginPanel &&
  !loginPanel.hidden &&
  (!ai || !ai.isAuthorized())

);

companionButton.title = loginRequired

  ? "請先至操作資訊的系統設定完成 AI 授權"

  : "開啟或關閉陪玩姊姊";
  }

  /***********************************************
 * 09.1｜Mindspace 完整對話紀錄
 *
 * 01 接收兒童真實語音
 * 02 接收陪玩姊姊真實回覆
 * 03 保留對話順序
 * 04 顯示對話時間
 * 05 自動捲動至最新訊息
 * 06 收納欄關閉後持續記錄
 * 07 不增加 OpenAI API 呼叫
 ***********************************************/

function formatConversationTime(timestamp) {

  return new Date(timestamp).toLocaleTimeString(
    "zh-TW",
    {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }
  );

}


function appendConversation(
  role,
  value,
  source
) {

  const message = String(
    value || ""
  ).trim();

  if (!message) return false;

  if (
    role !== "child" &&
    role !== "companion"
  ) {

    return false;

  }

  const entry = {

    id: conversationHistory.length + 1,

    role: role,

    text: message,

    source: source || "",

    timestamp: Date.now()

  };

  conversationHistory.push(entry);

  renderConversationEntry(entry);

  updateConversationCount();

  return true;

}


/***********************************************
 * 繪製單則對話
 ***********************************************/

function renderConversationEntry(entry) {

  const container =
    $("ms-conversation-history");

  if (!container) return;

  const empty =
    $("ms-conversation-empty");

  if (empty) {

    empty.hidden = true;

  }

  const isCompanion =

    entry.role === "companion";

  const row =
    document.createElement("div");

  row.className =

    "ms-message " +

    (
      isCompanion

        ? "ms-message-companion"

        : "ms-message-child"
    );


  /*********************************************
   * 陪玩姊姊頭像
   *********************************************/

  if (isCompanion) {

    const avatar =
      document.createElement("img");

    avatar.className =
      "ms-message-avatar";

    avatar.alt = "陪玩姊姊";

    const originalAvatar =
      $("ms-companion-avatar");

    if (originalAvatar) {

      avatar.src = originalAvatar.src;

    }

    avatar.onerror = function () {

      avatar.onerror = null;

      avatar.src =

        "data:image/svg+xml;charset=utf-8," +

        encodeURIComponent(ICONS.avatar);

    };

    row.appendChild(avatar);

  }


  /*********************************************
   * 訊息內容區
   *********************************************/

  const content =
    document.createElement("div");

  content.className =
    "ms-message-content";

  const meta =
    document.createElement("div");

  meta.className =
    "ms-message-meta";

  const name =
    document.createElement("span");

  name.textContent =

    isCompanion

      ? "陪玩姊姊"

      : "小小創作者";

  const time =
    document.createElement("time");

  time.dateTime =
    new Date(entry.timestamp).toISOString();

  time.textContent =
    formatConversationTime(
      entry.timestamp
    );

  meta.appendChild(name);

  meta.appendChild(time);


  /*********************************************
   * 對話泡泡
   *********************************************/

  const bubble =
    document.createElement("div");

  bubble.className =
    "ms-message-bubble";

  // 使用 textContent，
  // 避免語音文字被當成 HTML 執行。

  bubble.textContent =
    entry.text;

  content.appendChild(meta);

  content.appendChild(bubble);

  row.appendChild(content);

  container.appendChild(row);

  scrollConversationToBottom();

}


/***********************************************
 * 更新對話數量
 ***********************************************/

function updateConversationCount() {

  const counter =
    $("ms-conversation-count");

  if (!counter) return;

  counter.textContent =

    conversationHistory.length +

    " 則";

}


/***********************************************
 * 捲動至最新對話
 ***********************************************/

function scrollConversationToBottom() {

  const container =
    $("ms-conversation-history");

  if (!container || !drawerOpen) return;

  requestAnimationFrame(function () {

    container.scrollTop =
      container.scrollHeight;

  });

}


/***********************************************
 * 綁定真實語音事件
 ***********************************************/

function bindConversationEvents() {

  if (conversationEventsBound) return;

  conversationEventsBound = true;


  // 兒童語音辨識成功

  window.addEventListener(

    "mindspace:voice-transcript",

    function (event) {

      const detail =
        event.detail || {};

      appendConversation(

        "child",

        detail.text,

        detail.source || "microphone"

      );

    }

  );


  // AI 陪玩姊姊回覆

  window.addEventListener(

    "mindspace:companion-reply",

    function (event) {

      const detail =
        event.detail || {};

      const voice =
        window.MindspaceSpatialVoice;

      if (

        !voice ||

        !voice.getStatus().enabled

      ) {

        return;

      }

      appendConversation(

        "companion",

        detail.text,

        "companion"

      );

    }

  );

}


/***********************************************
 * 取得對話紀錄
 ***********************************************/

function getConversationHistory() {

  return conversationHistory.map(

    function (entry) {

      return {

        id: entry.id,

        role: entry.role,

        text: entry.text,

        source: entry.source,

        timestamp: entry.timestamp

      };

    }

  );

}
  /***********************************************
   * 10｜事件
   ***********************************************/

  function bindEvents() {

    $("ms-camera").addEventListener(
      "click",
      toggleCamera
    );

    $("ms-companion").addEventListener(
      "click",
      toggleCompanion
    );

    $("ms-fullscreen").addEventListener(
      "click",
      toggleFullscreen
    );

    $("ms-drawer-toggle").addEventListener(
      "click",
      function () {

        setDrawer(!drawerOpen);

      }
    );

    $("ms-drawer-close").addEventListener(
      "click",
      function () {

        $("ms-drawer-toggle").focus();

        setDrawer(false);

      }
    );

    document.addEventListener(
      "fullscreenchange",
      syncControls
    );

    window.addEventListener(
      "mindspace:voice-status",
      syncControls
    );

    window.addEventListener(
      "mindspace:spatial-ai-auth-changed",
      syncControls
    );

    window.addEventListener(
      "pagehide",
      function () {

        stopPreview();

        clearInterval(syncTimer);

        syncTimer = null;

      }
    );

    window.addEventListener(
      "pageshow",
      function () {

        if (syncTimer === null) {

          syncTimer =
            setInterval(syncControls, 500);

        }

        if (drawerOpen) {

          startPreview();

        }

      }
    );

  }


  /***********************************************
   * 11｜初始化
   ***********************************************/

  function init() {

    if (initialized) return;

    if (!$("stage") || !$("output")) return;

    initialized = true;

    createUI();

organizeExistingUI();

bindEvents();

bindConversationEvents();

    document.body.classList.add(
      "ms-ui-ready"
    );

    setDrawer(false);

    syncControls();

    syncTimer =
      setInterval(syncControls, 500);

    console.info(
      "[Mindspace UI] V" + VERSION + " Ready"
    );

  }


  /***********************************************
   * 12｜公開介面
   ***********************************************/

 window.MindspaceSpatialUI = {

  version: VERSION,

  getConversationHistory:
    getConversationHistory,

    openDrawer: function () {

      setDrawer(true);

    },

    closeDrawer: function () {

      setDrawer(false);

    },

    getStatus: function () {

      return {

        version: VERSION,

        initialized,

        drawerOpen,

        previewRunning:
          previewFrame !== null

      };

    }

  };


  if (document.readyState === "loading") {

    document.addEventListener(
      "DOMContentLoaded",
      init
    );

  } else {

    init();

  }

})();
