
/*************************************************
 * Mindspace Spatial World V1.0
 *
 * DAY 2 + DAY 3
 *
 * 整合真實 AI 多物件追蹤
 * 保留原本 tracking.html 世界
 *
 * 01 自動恢復 AI 授權
 * 02 自動積木辨識
 * 03 多物件光暈
 * 04 移動粒子
 * 05 能量漣漪
 * 06 遮擋與淡出
 * 07 保留環境與自主生命
 *************************************************/

(function () {

  "use strict";

  const AI = window.MindspaceSpatialAI;

  const Tracker = window.MindspaceSpatialTracker;

  const CONFIG = {

    VERSION: "2.3.0",

    PARTICLE_INTERVAL: 45,

    WAVE_INTERVAL: 650,

    PLANT_INTERVAL: 500,

    PARTICLE_SPEED: 20,

    WAVE_SPEED: 100,

    MAX_PARTICLES: 450,

    MAX_WAVES: 80,

    COLORS: [

      [255, 218, 145],

      [135, 235, 215],

      [183, 175, 255],

      [255, 173, 195],

      [155, 213, 255],

      [220, 245, 160]

    ]

  };


  /***********************************************
   * 01｜保留原始功能
   ***********************************************/

  const original = {

    startCamera,

    stopCamera,

    resetWorld,

    drawWorld,

    drawPlants,

    growEnvironment,

    updateCreatures

  };

  const startButton = $("start");

  const stopButton = $("stop");

  const trackStates = new Map();

  let activeTracks = [];

  let spatialParticles = [];

  let spatialWaves = [];

  let authorized = false;

  let initializing = false;

  let loggingIn = false;

  let cameraStarting = false;

  let cameraGeneration = 0;

  let pageActive = true;

  let lastInfoUpdate = 0;
  /***********************************************
 * V2.0.0｜獨立世界動畫狀態
 ***********************************************/

let worldFrameID = null;

let worldAnimationRunning = false;

  /***********************************************
   * 02｜確認必要模組
   ***********************************************/

  if (!AI || !Tracker) {

    startButton.disabled = true;

    setStatus(

      "找不到 AI 或 Tracker 模組，請確認 JS 檔案"

    );

    return;

  }


  /***********************************************
   * 03｜基本工具
   ***********************************************/

  function rgba(color, alpha) {

    return "rgba(" +

      color[0] + "," +

      color[1] + "," +

      color[2] + "," +

      clamp(alpha, 0, 1) +

      ")";

  }

  function getColor(id) {

    return CONFIG.COLORS[

      (id - 1) %

      CONFIG.COLORS.length

    ];

  }

  function radiusOf(track) {

    return clamp(

      Math.hypot(

        track.width,

        track.height

      ) * 0.5 + 18,

      28,

      Math.min(W, H) * 0.35

    );

  }


  /***********************************************
   * 04｜建立管理員登入介面
   ***********************************************/

  const loginPanel =

    document.createElement("div");

  loginPanel.id = "spatialLoginPanel";

  loginPanel.hidden = true;

  loginPanel.style.cssText = `

    padding:16px;

    margin:12px 0;

    background:#172a32;

    border:1px solid #36515a;

    border-radius:12px;

  `;

  loginPanel.innerHTML = `

    <form id="spatialLoginForm"

          autocomplete="off"

          style="display:flex;

                 flex-wrap:wrap;

                 align-items:center;

                 gap:10px;">

      <input

        id="spatialPassword"

        type="password"

        placeholder="管理員密碼"

        autocomplete="off"

        maxlength="512"

        required

        style="padding:12px;

               background:#0d1c23;

               border:1px solid #49616c;

               color:white;

               border-radius:8px;

               font-size:16px;"

      >

      <button

        id="spatialLoginButton"

        type="submit"

      >

        啟用 AI

      </button>

    </form>

  `;

  statusEl.insertAdjacentElement(

    "afterend",

    loginPanel

  );

  const passwordInput =

    $("spatialPassword");

  const loginButton =

    $("spatialLoginButton");


  /***********************************************
   * 05｜重新連線按鈕
   ***********************************************/

  const retryButton =

    document.createElement("button");

  retryButton.textContent = "重新連線";

  retryButton.hidden = true;

  startButton.insertAdjacentElement(

    "afterend",

    retryButton

  );


  /***********************************************
   * 06｜調整原本資訊區
   ***********************************************/

  const settings =

    document.querySelector(".settings");

  if (settings) {

    // 保留原始 HTML，
    // 但不再使用色彩辨識門檻。

    settings.style.display = "none";

  }

  const subtitle =

    document.querySelector("header p");

  if (subtitle) {

    subtitle.textContent =

      "即時心智空間 · Roboflow V3 · Spatial AI";

  }

  const infoLabels =

    document.querySelectorAll("#info .data span");

  const labels = [

    "追蹤作品數量",

    "AI 往返耗時",

    "今日辨識使用量",

    "最快移動速度"

  ];

  infoLabels.forEach((element, index) => {

    if (labels[index]) {

      element.textContent = labels[index];

    }

  });


  /***********************************************
   * 07｜更新控制狀態
   ***********************************************/

  function refreshControls() {

    authorized = AI.isAuthorized();

    startButton.disabled =

      !authorized ||

      initializing ||

      loggingIn ||

      cameraStarting ||

      running;

    stopButton.disabled =

      !running &&

      !cameraStarting;

    loginButton.disabled =

      initializing ||

      loggingIn ||

      !AI.getStatus().ready;

  }

  function showLogin() {

    loginPanel.hidden = false;

    passwordInput.value = "";

    refreshControls();

  }

  function hideLogin() {

    loginPanel.hidden = true;

    passwordInput.value = "";

    refreshControls();

  }


  /***********************************************
   * 08｜自動恢復授權
   ***********************************************/

  async function initializeAI() {

    if (

      initializing ||

      loggingIn ||

      !pageActive

    ) return;

    initializing = true;

    loginPanel.hidden = true;

    retryButton.hidden = true;

    refreshControls();

    try {

      setStatus("正在連接 AI 系統……");

      await AI.waitReady();

      if (!pageActive) return;

      const result =

        await AI.restoreAuthorization();

      if (!pageActive) return;

      if (

        result.success === true &&

        AI.isAuthorized()

      ) {

        hideLogin();

        setStatus(

          "AI 已啟用，請開啟攝影機"

        );

        return;

      }

      if (result.authRequired) {

        showLogin();

        setStatus(

          "請輸入管理員密碼以啟用 AI"

        );

        return;

      }

      retryButton.hidden = false;

      setStatus(

        result.message ||

        "AI 連線未完成，請重新連線"

      );

    } catch (error) {

      retryButton.hidden = false;

      setStatus(

        "AI 連線失敗：" + error.message

      );

    } finally {

      initializing = false;

      refreshControls();

    }

  }


  /***********************************************
   * 09｜首次管理員登入
   ***********************************************/

  $("spatialLoginForm").addEventListener(

    "submit",

    async function (event) {

      event.preventDefault();

      if (

        initializing ||

        loggingIn

      ) return;

      let password = passwordInput.value;

      if (!password) return;

      loggingIn = true;

      passwordInput.value = "";

      refreshControls();

      try {

        setStatus(

          "正在驗證管理員權限……"

        );

        const result =

          await AI.authorize(password);

        if (!pageActive) return;

        if (

          result.success !== true ||

          !AI.isAuthorized()

        ) {

          throw new Error(

            result.message ||

            "AI 授權失敗"

          );

        }

        hideLogin();

        retryButton.hidden = true;

        setStatus(

          "AI 已啟用，請開啟攝影機"

        );

      } catch (error) {

        if (!pageActive) return;

        showLogin();

        setStatus(

          "AI 連線失敗：" +

          error.message

        );

      } finally {

        password = "";

        passwordInput.value = "";

        loggingIn = false;

        refreshControls();

      }

    }

  );

  retryButton.addEventListener(

    "click",

    initializeAI

  );


  /***********************************************
   * 10｜每個作品的獨立視覺狀態
   ***********************************************/

  function getTrackState(track) {

    if (!trackStates.has(track.id)) {

      trackStates.set(track.id, {

        color: getColor(track.id),

        lastParticle: 0,

        lastWave: 0,

        lastPlant: 0,

        phase: random(0, Math.PI * 2)

      });

    }

    return trackStates.get(track.id);

  }


  /***********************************************
   * 11｜清除已消失的作品狀態
   ***********************************************/

  function cleanTrackStates() {

    const ids = new Set(

      activeTracks.map(track => track.id)

    );

    for (const id of trackStates.keys()) {

      if (!ids.has(id)) {

        trackStates.delete(id);

      }

    }

  }


  /***********************************************
   * 12｜將 AI 作品接入原本世界
   ***********************************************/

  function assignTarget(track) {

    if (!track) {

      target.visible = false;

      target.speed = 0;

      target.rect = null;

      target.area = 0;

      return;

    }

    target.visible = true;

    target.x = track.x;

    target.y = track.y;

    target.area = track.area;

    target.speed = track.speed;

    target.rect = track.rect;

    target.color = getColor(track.id);

  }


  /***********************************************
   * 13｜建立作品出生漣漪
   ***********************************************/

  function createWave(

    x,

    y,

    color,

    radius = 15,

    strength = 1

  ) {

    spatialWaves.push({

      x,

      y,

      color,

      radius,

      strength,

      age: 0,

      duration: 1.8

    });

    if (

      spatialWaves.length >

      CONFIG.MAX_WAVES

    ) {

      spatialWaves.shift();

    }

  }


  /***********************************************
   * 14｜新作品進入世界
   ***********************************************/

  function onTrackEnter(track) {

    const x = track.x * W;

    const y = track.y * H;

    const color = getColor(track.id);

    createWave(

      x,

      y,

      color,

      10,

      1

    );

    for (let i = 0; i < 24; i++) {

      const angle =

        random(0, Math.PI * 2);

      const speed = random(15, 55);

      spatialParticles.push({

        x,

        y,

        vx: Math.cos(angle) * speed,

        vy: Math.sin(angle) * speed,

        color,

        life: 1,

        decay: random(0.6, 1.1),

        size: random(1, 3)

      });

    }

  }


  /***********************************************
   * 15｜每個作品獨立光暈
   ***********************************************/

  function drawSpatialAura(track, time) {

    const visual = getTrackState(track);

    const color = visual.color;

    const x = track.x;

    const y = track.y;

    const alpha = track.alpha;

    if (alpha <= 0.001) return;

    const radius =

      radiusOf(track) +

      Math.sin(

        time * 2 + visual.phase

      ) * 3;

    ctx.save();

    try {

      // 外層柔和光暈

      const glow =

        ctx.createRadialGradient(

          x, y, radius * 0.2,

          x, y, radius * 2

        );

      glow.addColorStop(

        0,

        rgba(color, 0.03 * alpha)

      );

      glow.addColorStop(

        0.45,

        rgba(color, 0.22 * alpha)

      );

      glow.addColorStop(

        0.65,

        rgba(color, 0.09 * alpha)

      );

      glow.addColorStop(

        1,

        rgba(color, 0)

      );

      ctx.fillStyle = glow;

      ctx.fillRect(

        x - radius * 2,

        y - radius * 2,

        radius * 4,

        radius * 4

      );


      // 主要光環

      ctx.globalAlpha = alpha;

      ctx.strokeStyle = rgba(color, 0.95);

      ctx.shadowColor = rgba(color, 1);

      ctx.shadowBlur = 15;

      ctx.lineWidth = 1.8;

      ctx.beginPath();

      ctx.arc(

        x,

        y,

        radius,

        0,

        Math.PI * 2

      );

      ctx.stroke();


      // 內部細緻光環

      ctx.shadowBlur = 4;

      ctx.lineWidth = 0.8;

      ctx.strokeStyle = rgba(color, 0.3);

      ctx.beginPath();

      ctx.arc(

        x,

        y,

        radius - 5,

        0,

        Math.PI * 2

      );

      ctx.stroke();


      // 外圍旋轉光環

      ctx.strokeStyle = rgba(color, 0.65);

      ctx.setLineDash([12, 7, 2, 7]);

      ctx.lineDashOffset = -time * 12;

      ctx.beginPath();

      ctx.arc(

        x,

        y,

        radius + 9,

        0,

        Math.PI * 2

      );

      ctx.stroke();

      ctx.setLineDash([]);


      // 星光環繞

      for (let i = 0; i < 36; i++) {

        const angle =

          i * 2.399963 +

          time * 0.18 +

          visual.phase;

        const distance =

          radius +

          Math.sin(i + time) * 12;

        const px =

          x + Math.cos(angle) * distance;

        const py =

          y + Math.sin(angle) * distance;

        ctx.globalAlpha =

          alpha *

          (

            0.25 +

            Math.pow(

              Math.sin(time * 1.5 + i),

              2

            ) * 0.75

          );

        ctx.fillStyle = rgba(color, 1);

        ctx.beginPath();

        ctx.arc(

          px,

          py,

          0.7 + i % 4 * 0.4,

          0,

          Math.PI * 2

        );

        ctx.fill();

      }

    } finally {

      ctx.restore();

    }

  }


  /***********************************************
   * 16｜移動時產生粒子
   ***********************************************/

  function emitParticles(track, now) {

    if (

      track.state !== "detected" ||

      track.speed < CONFIG.PARTICLE_SPEED

    ) return;

    const visual = getTrackState(track);

    if (

      now - visual.lastParticle <

      CONFIG.PARTICLE_INTERVAL

    ) return;

    visual.lastParticle = now;

    const count = clamp(

      Math.ceil(track.speed / 65),

      1,

      8

    );

    const radius = radiusOf(track);

    for (let i = 0; i < count; i++) {

      const angle =

        random(0, Math.PI * 2);

      const distance =

        random(radius * 0.3, radius);

      spatialParticles.push({

        x:

          track.x +

          Math.cos(angle) * distance,

        y:

          track.y +

          Math.sin(angle) * distance,

        vx: random(-25, 25),

        vy: random(-25, 25),

        color: visual.color,

        life: 1,

        decay: random(0.65, 1.05),

        size: random(1, 3.2)

      });

    }

  }


  /***********************************************
   * 17｜更新全部粒子
   ***********************************************/

  function drawSpatialParticles(dt) {

    if (

      spatialParticles.length >

      CONFIG.MAX_PARTICLES

    ) {

      spatialParticles.splice(

        0,

        spatialParticles.length -

        CONFIG.MAX_PARTICLES

      );

    }

    ctx.save();

    try {

      for (const particle of spatialParticles) {

        particle.x += particle.vx * dt;

        particle.y += particle.vy * dt;

        particle.life -=

          dt * particle.decay;

        if (particle.life <= 0) continue;

        ctx.globalAlpha =

          clamp(particle.life, 0, 1);

        ctx.fillStyle =

          rgba(particle.color, 1);

        ctx.shadowColor =

          rgba(particle.color, 1);

        ctx.shadowBlur = 8;

        ctx.beginPath();

        ctx.arc(

          particle.x,

          particle.y,

          particle.size,

          0,

          Math.PI * 2

        );

        ctx.fill();

      }

    } finally {

      ctx.restore();

    }

    spatialParticles =

      spatialParticles.filter(

        particle => particle.life > 0

      );

  }


  /***********************************************
   * 18｜快速移動產生能量漣漪
   ***********************************************/

  function emitMovementWave(track, now) {

    if (

      track.state !== "detected" ||

      track.speed < CONFIG.WAVE_SPEED

    ) return;

    const visual = getTrackState(track);

    if (

      now - visual.lastWave <

      CONFIG.WAVE_INTERVAL

    ) return;

    visual.lastWave = now;

    createWave(

      track.x,

      track.y,

      visual.color,

      radiusOf(track) * 0.5,

      clamp(

        track.speed / 300,

        0.35,

        1

      )

    );

  }


  /***********************************************
   * 19｜繪製全部漣漪
   ***********************************************/

  function drawSpatialWaves(dt) {

    ctx.save();

    try {

      for (const wave of spatialWaves) {

        wave.age += dt;

        const progress =

          wave.age / wave.duration;

        if (progress >= 1) continue;

        const alpha =

          Math.pow(1 - progress, 2) *

          wave.strength;

        const radius =

          wave.radius +

          progress * 135;

        ctx.strokeStyle =

          rgba(wave.color, alpha);

        ctx.lineWidth =

          1.8 - progress;

        ctx.shadowColor =

          rgba(wave.color, alpha);

        ctx.shadowBlur = 8;

        ctx.beginPath();

        ctx.arc(

          wave.x,

          wave.y,

          radius,

          0,

          Math.PI * 2

        );

        ctx.stroke();


        // 第二層細光波

        if (progress > 0.12) {

          ctx.strokeStyle =

            rgba(wave.color, alpha * 0.4);

          ctx.lineWidth = 0.8;

          ctx.beginPath();

          ctx.arc(

            wave.x,

            wave.y,

            Math.max(1, radius - 12),

            0,

            Math.PI * 2

          );

          ctx.stroke();

        }

      }

    } finally {

      ctx.restore();

    }

    spatialWaves = spatialWaves.filter(

      wave => wave.age < wave.duration

    );

  }


  /***********************************************
   * 20｜保留原本植物生長
   *
   * 每個作品獨立觸發
   ***********************************************/

  function growSpatialEnvironment(track, now) {

    if (

      track.state !== "detected" ||

      track.speed > 100 ||

      track.alpha < 0.8

    ) return;

    const visual = getTrackState(track);

    if (

      now - visual.lastPlant <

      CONFIG.PLANT_INTERVAL

    ) return;

    visual.lastPlant = now;

    assignTarget(track);

    // 使用原本的植物生長函式，
    // 不重新製作原有植物效果。

    lastPlant = 0;

    original.growEnvironment(now);

  }


  /***********************************************
   * 21｜自主生命選擇最近的作品
   ***********************************************/

  function updateSpatialCreatures(dt, time) {

    const available = activeTracks.filter(

      track =>

        track.state === "detected" &&

        track.alpha > 0.5

    );

    for (const creature of creatures) {

      let nearest = null;

      let nearestDistance = Infinity;

      for (const track of available) {

        const distance = Math.hypot(

          track.x - creature.x,

          track.y - creature.y

        );

        if (distance < nearestDistance) {

          nearest = track;

          nearestDistance = distance;

        }

      }

      let vx =

        Math.cos(

          time * 0.4 + creature.phase

        ) * 15;

      let vy =

        Math.sin(

          time * 0.5 + creature.phase

        ) * 15;

      if (nearest && nearestDistance > 1) {

        const dx = nearest.x - creature.x;

        const dy = nearest.y - creature.y;

        const safeDistance =

          radiusOf(nearest) + 12;

        if (

          nearestDistance < safeDistance ||

          (

            nearest.speed > 250 &&

            nearestDistance < safeDistance + 70

          )

        ) {

          vx -=

            dx / nearestDistance * 90;

          vy -=

            dy / nearestDistance * 90;

        } else if (

          creature.personality === 0 &&

          nearestDistance < 300

        ) {

          vx +=

            dx / nearestDistance * 32;

          vy +=

            dy / nearestDistance * 32;

        } else if (

          creature.personality === 1 &&

          nearestDistance > safeDistance + 35

        ) {

          vx +=

            dx / nearestDistance * 22;

          vy +=

            dy / nearestDistance * 22;

        }

      }

      const smoothing =

        1 - Math.exp(-5 * dt);

      creature.vx +=

        (vx - creature.vx) * smoothing;

      creature.vy +=

        (vy - creature.vy) * smoothing;

      creature.x += creature.vx * dt;

      creature.y += creature.vy * dt;

      creature.x = clamp(

        creature.x,

        15,

        W - 15

      );

      creature.y = clamp(

        creature.y,

        15,

        H - 15

      );

      drawCreature(creature, time);

    }

  }


  /***********************************************
   * 22｜AI 多作品辨識框
   *
   * 只有鏡頭模式顯示
   ***********************************************/

  function drawSpatialTracking(track) {

    const rect = track.rect;

    if (!rect) return;

    ctx.save();

    try {

      ctx.globalAlpha = track.alpha;

      ctx.lineWidth = 1.5;

      ctx.strokeStyle =

        track.state === "detected"

          ? "#75ffc0"

          : "#ffe2a0";

      ctx.setLineDash([6, 4]);

      ctx.strokeRect(

        rect.x,

        rect.y,

        rect.width,

        rect.height

      );

      ctx.setLineDash([]);

      const label =

        "ID " + track.id +

        " · " +

        Math.round(track.confidence * 100) +

        "%";

      ctx.font = "13px Arial";

      ctx.textBaseline = "top";

      const labelWidth =

        ctx.measureText(label).width + 12;

      const labelX = clamp(

        rect.x,

        0,

        Math.max(0, W - labelWidth)

      );

      const labelY = Math.max(

        0,

        rect.y - 22

      );

      ctx.fillStyle = "rgba(8,24,20,0.8)";

      ctx.fillRect(

        labelX,

        labelY,

        labelWidth,

        21

      );

      ctx.fillStyle = "#b6ffdc";

      ctx.fillText(

        label,

        labelX + 6,

        labelY + 4

      );

    } finally {

      ctx.restore();

    }

  }


  /***********************************************
   * 23｜更新 AI 數據
   ***********************************************/

  function updateSpatialInfo() {

    const status = Tracker.getStatus();

    $("dataX").textContent =

      activeTracks.length;

    $("dataY").textContent =

      status.latency > 0

        ? status.latency + " ms"

        : "--";

    $("dataArea").textContent =

      status.usageToday +

      " / " +

      status.dailyLimit;

    const maxSpeed =

      activeTracks.reduce(

        (maximum, track) =>

          Math.max(maximum, track.speed),

        0

      );

    $("dataSpeed").textContent =

      Math.round(maxSpeed) + " px/s";

  }


  /***********************************************
   * 24｜停止即時心智空間
   ***********************************************/

  function stopSpatialCamera(

    message = "攝影機已停止"

  ) {

    cameraGeneration++;

    cameraStarting = false;

       Tracker.stop();
if (window.MindspaceSpatialMask) {

  window.MindspaceSpatialMask.reset();

}
    if (window.MindspaceSpatialScan) {

  window.MindspaceSpatialScan.reset();

}
    original.stopCamera();

    if (window.MindspaceSpatialAttachment) {

      window.MindspaceSpatialAttachment.hideAll();

    }

    activeTracks = [];

    spatialParticles = [];

    spatialWaves = [];

    trackStates.clear();

    assignTarget(null);

    updateSpatialInfo();

    setStatus(message);

    refreshControls();

  }


  /***********************************************
   * 25｜AI 授權失效
   ***********************************************/

  function handleAuthRequired() {

    stopSpatialCamera(

      "請輸入管理員密碼以啟用 AI"

    );

    showLogin();

  }


  /***********************************************
   * 26｜新的動畫循環
   *
   * AI 辨識與畫面更新分離
   ***********************************************/
  /***********************************************
 * V2.0.0｜世界動畫生命週期
 ***********************************************/

function startWorldAnimation() {

  if (worldAnimationRunning) return;

  worldAnimationRunning = true;

  lastFrame = performance.now();

  worldFrameID = requestAnimationFrame(
    spatialLoop
  );

}


function stopWorldAnimation() {

  worldAnimationRunning = false;

  if (worldFrameID !== null) {

    cancelAnimationFrame(worldFrameID);

    worldFrameID = null;

  }

}
 function spatialLoop(now) {

  worldFrameID = null;

  if (!worldAnimationRunning) return;

  try {

    /*******************************************
     * 01｜獨立世界時間
     *******************************************/

    const dt = clamp(

      (now - lastFrame) / 1000,

      0,

      0.05

    );

    lastFrame = now;

    const time = now / 1000;


    /*******************************************
     * 02｜攝影機授權檢查
     *******************************************/

    if (running && !AI.isAuthorized()) {

      handleAuthRequired();

    }


    /*******************************************
     * 03｜攝影機背景辨識
     *
     * 只有攝影機開啟時執行。
     *******************************************/

    if (running && AI.isAuthorized()) {

      Tracker.update(now);

      activeTracks = Tracker.getPixelTracks(

        W,

        H

      );

      cleanTrackStates();


      /*****************************************
       * 自動積木掃描
       *****************************************/

      if (window.MindspaceSpatialScan) {

        window.MindspaceSpatialScan.update(

          video,

          activeTracks,

          W,

          H,

          now

        );

      }

    } else {

      activeTracks = [];

      trackStates.clear();

    }


    /*******************************************
     * 04｜數位角色控制
     *
     * 不受攝影機開關限制。
     *******************************************/

    if (window.MindspaceSpatialCharacterControl) {

      window.MindspaceSpatialCharacterControl.update(

        video,

        activeTracks,

        W,

        H,

        now,

        true

      );

    }


    /*******************************************
     * 05｜AI 心智世界背景
     *******************************************/

   /*******************************************
 * 05｜AI 心智世界背景
 *
 * 柔和低飽和度背景
 * 保留角色原始色彩
 *******************************************/

ctx.save();

ctx.filter = "saturate(65%) brightness(108%) contrast(90%)";

const environmentDrawn =

  window.MindspaceSpatialEnvironment &&

  window.MindspaceSpatialEnvironment.draw(

    ctx,

    W,

    H,

    now

  );


if (!environmentDrawn) {

  original.drawWorld(time);

}

ctx.restore();


    /*******************************************
     * 06｜清除舊版實體視覺狀態
     *******************************************/

    assignTarget(null);


    /*******************************************
     * 07｜完整 AI 數位角色
     *
     * 即使攝影機關閉仍持續繪製。
     *******************************************/

    if (window.MindspaceSpatialCharacter) {

/***********************************************
 * STEP 03-B3
 * 自主生命活動更新
 *
 * 必須在實體追蹤控制之後，
 * 角色圖片繪製之前執行。
 ***********************************************/

if (

  window.MindspaceSpatialLife &&

  typeof window.MindspaceSpatialLife.update === "function"

) {

  window.MindspaceSpatialLife.update(

    W,

    H,

    now

  );

}

      window.MindspaceSpatialCharacter.draw(

        ctx,

        W,

        H,

        now

      );

    }

/***********************************************
 * V2.1.0｜真實 AI 角色誕生特效
 ***********************************************/

if (window.MindspaceSpatialBirth) {

  window.MindspaceSpatialBirth.draw(

    ctx,

    W,

    H,

    now,

    activeTracks

  );

}
    /***********************************************
 * V2.2.0｜AI 自由技能視覺效果
 ***********************************************/

if (window.MindspaceSpatialSkill) {

  window.MindspaceSpatialSkill.draw(

    ctx,

    W,

    H,

    now

  );

}
    /*******************************************
     * 08｜降低診斷資訊更新頻率
     *******************************************/

    if (now - lastInfoUpdate > 250) {

      updateSpatialInfo();

      lastInfoUpdate = now;

    }

  } catch (error) {

    console.error(

      "[Mindspace World] 世界更新失敗",

      error

    );

    stopWorldAnimation();

    if (running || cameraStarting) {

      stopSpatialCamera(

        "世界更新失敗：" + error.message

      );

    } else {

      setStatus(

        "世界更新失敗：" + error.message

      );

    }

  } finally {

    /*******************************************
     * 09｜獨立世界動畫循環
     *******************************************/

    if (

      worldAnimationRunning &&

      pageActive

    ) {

      worldFrameID = requestAnimationFrame(

        spatialLoop

      );

    }

  }

}


  /***********************************************
   * 27｜等待攝影機準備
   ***********************************************/

  function waitForCamera(timeout = 10000) {

    if (

      video.readyState >= 2 &&

      video.videoWidth > 0 &&

      video.videoHeight > 0

    ) {

      return Promise.resolve();

    }

    return new Promise((resolve, reject) => {

      let timer;

      function cleanup() {

        clearTimeout(timer);

        video.removeEventListener(

          "loadeddata",

          ready

        );

        video.removeEventListener(

          "error",

          failed

        );

      }

      function ready() {

        cleanup();

        resolve();

      }

      function failed() {

        cleanup();

        reject(

          new Error("攝影機載入失敗")

        );

      }

      video.addEventListener(

        "loadeddata",

        ready

      );

      video.addEventListener(

        "error",

        failed

      );

      timer = setTimeout(() => {

        cleanup();

        reject(

          new Error("攝影機載入逾時")

        );

      }, timeout);

    });

  }


  /***********************************************
   * 28｜開啟真實攝影機
   ***********************************************/

  async function startSpatialCamera() {

    if (

      running ||

      cameraStarting ||

      !AI.isAuthorized()

    ) return;

    cameraStarting = true;

    const session = ++cameraGeneration;

    let newStream = null;

    refreshControls();

    try {

      if (!navigator.mediaDevices?.getUserMedia) {

        throw new Error(

          "瀏覽器不支援攝影機"

        );

      }

      setStatus("正在開啟攝影機……");

     const cameraManager =
  window.MindspaceSpatialCameraManager;

if (cameraManager) {

  newStream =
    await cameraManager.acquireStream();

} else {

  newStream =
    await navigator.mediaDevices.getUserMedia({

      audio: false,

      video: {

        facingMode: {
          ideal: "environment"
        },

        width: {
          ideal: 1280
        },

        height: {
          ideal: 720
        },

        frameRate: {
          ideal: 30
        }

      }

    });

}

      if (

        session !== cameraGeneration ||

        !pageActive ||

        !AI.isAuthorized()

      ) {

        newStream.getTracks().forEach(

          track => track.stop()

        );

        return;

      }

      stream = newStream;

      video.srcObject = stream;

      await video.play();

      await waitForCamera();

      if (

        session !== cameraGeneration ||

        !pageActive ||

        !AI.isAuthorized()

      ) {

        newStream.getTracks().forEach(

          track => track.stop()

        );

        return;

      }


      // 配合攝影機比例

      W = 960;

      H = Math.round(

        W *

        video.videoHeight /

        video.videoWidth

      );

      canvas.width = W;

      canvas.height = H;


     /***********************************************
 * V2.0.0｜重新開啟攝影機時保留世界
 ***********************************************/

activeTracks = [];

trackStates.clear();

assignTarget(null);

      running = true;

      lastFrame = performance.now();

      lastInfoUpdate = 0;


      // 啟動真實 AI 自動辨識

      Tracker.start(video, {

        onStatus(data) {

          if (

            session === cameraGeneration &&

            running

          ) {

            setStatus(data.message);

          }

        },

       onEnter(track) {

  if (

    session === cameraGeneration &&

    running

  ) {

    getTrackState(track);

  }

},

        onAuthRequired() {

          if (

            session === cameraGeneration

          ) {

            handleAuthRequired();

          }

        },

        onLimit() {

          if (

            session === cameraGeneration

          ) {

            stopSpatialCamera(

              "已達今日 AI 辨識使用上限"

            );

          }

        },

        onError(error) {

          if (

            session === cameraGeneration

          ) {

            stopSpatialCamera(

              "AI 辨識已暫停：" +

              error.message

            );

          }

        }

      });


      // 攝影機意外中斷

      stream.getVideoTracks().forEach(track => {

        track.addEventListener(

          "ended",

          function () {

            if (

              session === cameraGeneration

            ) {

              stopSpatialCamera(

                "攝影機已中斷，請重新開啟"

              );

            }

          }

        );

      });

      setStatus(

        "AI 即時辨識已啟動，請放置積木"

      );

      startWorldAnimation();

    } catch (error) {

      if (newStream) {

        newStream.getTracks().forEach(

          track => track.stop()

        );

      }

      if (session === cameraGeneration) {

        stopSpatialCamera(

          "攝影機開啟失敗：" +

          error.message

        );

      }

    } finally {

      if (session === cameraGeneration) {

        cameraStarting = false;

      }

      refreshControls();

    }

  }


  /***********************************************
   * 29｜重置世界
   *
   * 不登出、不刪除雲端素材
   ***********************************************/

    function resetSpatialWorld() {

    original.resetWorld();

    if (window.MindspaceSpatialAttachment) {

      window.MindspaceSpatialAttachment.reset();

    }

    spatialParticles = [];

    spatialWaves = [];

    trackStates.clear();

    assignTarget(null);

    if (!running) {

      original.drawWorld(

        performance.now() / 1000

      );

    }

  }


  /***********************************************
   * 30｜替換原本按鈕事件
   *
   * 停用舊的色彩辨識動畫循環
   ***********************************************/

  startButton.removeEventListener(

    "click",

    original.startCamera

  );

  stopButton.removeEventListener(

    "click",

    original.stopCamera

  );

  $("reset").removeEventListener(

    "click",

    original.resetWorld

  );

  window.removeEventListener(

    "pagehide",

    original.stopCamera

  );

  startButton.addEventListener(

    "click",

    startSpatialCamera

  );

  stopButton.addEventListener(

    "click",

    function () {

      stopSpatialCamera();

    }

  );

  $("reset").addEventListener(

    "click",

    resetSpatialWorld

  );


  /***********************************************
   * 31｜授權狀態變更
   ***********************************************/

  window.addEventListener(

    "mindspace:spatial-ai-auth-changed",

    function (event) {

      if (!pageActive) return;

      if (event.detail?.authorized === true) {

        hideLogin();

        return;

      }

      if (loggingIn || initializing) {

        return;

      }

      handleAuthRequired();

    }

  );


  /***********************************************
   * 32｜其他分頁授權同步
   ***********************************************/

  window.addEventListener(

    "mindspace:spatial-ai-restore-needed",

    function () {

      if (!pageActive) return;

      initializeAI();

    }

  );


  /***********************************************
   * 33｜離開網頁
   ***********************************************/

 window.addEventListener(

  "pagehide",

  function () {

    pageActive = false;

    stopWorldAnimation();

    stopSpatialCamera();

    passwordInput.value = "";

  }

);

 window.addEventListener(

  "pageshow",

  function (event) {

    pageActive = true;

    startWorldAnimation();

    if (event.persisted) {

      initializeAI();

    }

  }

);


  /***********************************************
   * 34｜公開世界狀態
   ***********************************************/

  window.MindspaceSpatialWorld = {

    version: CONFIG.VERSION,

    start: startSpatialCamera,

    stop: stopSpatialCamera,

    reset: resetSpatialWorld,

    getStatus() {

      return {

       version: CONFIG.VERSION,

running,

cameraStarting,

worldAnimationRunning,

immersiveMode: true,

authorized: AI.isAuthorized(),
        trackCount: activeTracks.length,

        particleCount:

          spatialParticles.length,

        waveCount:

          spatialWaves.length,

        tracker: Tracker.getStatus()

      };

    }

  };


/***********************************************
 * 35｜初始化
 ***********************************************/

startButton.disabled = true;

worldMode = true;

updateSpatialInfo();

startWorldAnimation();

initializeAI();

})();
