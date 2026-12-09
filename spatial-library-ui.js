
/*************************************************
 * Mindspace Spatial Library UI V1.0.0
 *
 * STEP 04-C1 ~ C3
 *
 * 01 右側獨立素材庫收納籃
 * 02 Firebase 真實素材瀏覽
 * 03 角色與環境分類
 * 04 自動取得兒童語音命名
 * 05 免打字收藏
 * 06 多作品選擇
 * 07 雲端保存確認
 * 08 保留原有相機及 AI 姊姊功能
 *************************************************/

(function () {

  "use strict";

  if (window.MindspaceSpatialLibraryUI) return;

  const VERSION = "1.1.0";

  const $ = id => document.getElementById(id);

  const ICONS = {

    basket: `
      <svg viewBox="0 0 24 24">
        <path d="M3 10h18l-2 10H5L3 10Z"/>
        <path d="M7 10l5-7 5 7"/>
        <path d="M9 13v4M15 13v4"/>
      </svg>
    `,

    heart: `
      <svg viewBox="0 0 24 24">
        <path d="M20.8 5.6
          a5.5 5.5 0 0 0-7.8 0L12 6.7
          l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8
          L12 22l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/>
      </svg>
    `

  };

  const state = {

    initialized: false,

    open: false,

    mode: "browse",

    category: "all",

    loading: false,

    saving: false,

    renderVersion: 0,

    cloudAssets: [],

    currentAssets: [],

    selected: new Set(),

    savedKeys: new Set(),

    previewURLs: new Set()

  };

  let toolbarButton;

  let drawer;

  let grid;

  let status;

  let primary;

  let drawerObserver;


  /***********************************************
   * 01｜基本工具
   ***********************************************/

  function getLibrary() {

    const library =
      window.MindspaceSpatialLibrary;

    if (!library) {

      throw new Error("素材庫尚未準備完成");

    }

    return library;

  }


  function setStatus(message, error = false) {

    status.textContent = message;

    status.classList.toggle(
      "is-error",
      error
    );

  }


  function revokePreviews() {

    for (const url of state.previewURLs) {

      URL.revokeObjectURL(url);

    }

    state.previewURLs.clear();

  }


  function makeKey(item) {

    return item.type + ":" + item.id;

  }


  function getRoles() {

    const companion =
      window.MindspaceSpatialCompanion;

    if (

      !companion ||

      typeof companion.getRoles !== "function"

    ) {

      return [];

    }

    return companion.getRoles();

  }


  /***********************************************
   * 02｜取得原本語音命名
   *
   * 以角色 ID 精準對應。
   * 不以角色排列順序猜測名稱。
   ***********************************************/

  function getCharacterName(item) {

    const matches = getRoles().filter(
      function(role) {

        return (

          role.characterId != null &&

          String(role.characterId) ===
            String(item.id)

        );

      }
    );

    if (matches.length !== 1) return "";

    const role = matches[0];

    if (

      !role.progress ||

      !role.progress.name ||

      !role.name

    ) {

      return "";

    }

    return String(role.name).trim();

  }


  /***********************************************
   * 03｜建立右側獨立介面
   ***********************************************/

  function createUI() {

    const toolbar = $("ms-toolbar");

    const stage = $("stage");

    if (!toolbar || !stage) return false;

    toolbarButton =
      document.createElement("button");

    toolbarButton.id = "ms-library-toggle";

    toolbarButton.type = "button";

    toolbarButton.setAttribute(
      "aria-label",
      "想像素材庫"
    );

    toolbarButton.setAttribute(
      "aria-controls",
      "ms-library-drawer"
    );

    toolbarButton.setAttribute(
      "aria-expanded",
      "false"
    );

    toolbarButton.innerHTML =

      ICONS.basket +

      "<span>素材庫</span>";

    // 放在陪玩姊姊的下方。

    const companion = $("ms-companion");

    if (companion) {

      companion.after(toolbarButton);

    } else {

      toolbar.appendChild(toolbarButton);

    }

    drawer = document.createElement("aside");

    drawer.id = "ms-library-drawer";

    drawer.inert = true;

    drawer.setAttribute(
      "aria-hidden",
      "true"
    );

    drawer.setAttribute(
      "aria-label",
      "想像素材庫"
    );

    drawer.innerHTML = `

      <div class="msl-header">

        <strong>想像素材庫</strong>

        <button
          id="msl-close"
          class="msl-close"
          type="button"
          aria-label="關閉素材庫">
          ×
        </button>

      </div>

      <div class="msl-modes">

        <button
          class="msl-mode is-active"
          data-mode="browse"
          type="button">

          ${ICONS.basket}

          大家的作品

        </button>

        <button
          class="msl-mode"
          data-mode="save"
          type="button">

          ${ICONS.heart}

          收藏我的作品

        </button>

      </div>

      <div class="msl-filters">

        <button
          class="msl-filter is-active"
          data-category="all"
          type="button">

          全部

        </button>

        <button
          class="msl-filter"
          data-category="character"
          type="button">

          角色

        </button>

        <button
          class="msl-filter"
          data-category="environment"
          type="button">

          環境

        </button>

      </div>

      <div
        id="msl-status"
        class="msl-status"
        aria-live="polite">
      </div>

      <div class="msl-body">

        <div
          id="msl-grid"
          class="msl-grid">
        </div>

      </div>

      <div class="msl-footer">

        <button
          id="msl-primary"
          class="msl-primary"
          type="button">

          重新整理作品

        </button>

      </div>

    `;

    stage.appendChild(drawer);

    grid = $("msl-grid");

    status = $("msl-status");

    primary = $("msl-primary");

    return true;

  }


  /***********************************************
   * 04｜開啟與收合
   ***********************************************/

  function setOpen(open) {

    state.open = Boolean(open);

    if (state.open) {

      // 只收合原有操作資訊欄。
      // 不停止攝影機或 AI 姊姊。

      window.MindspaceSpatialUI
        ?.closeDrawer();

    }

    $("stage").classList.toggle(
      "ms-library-open",
      state.open
    );

    toolbarButton.classList.toggle(
      "is-active",
      state.open
    );

    toolbarButton.setAttribute(
      "aria-expanded",
      String(state.open)
    );

    drawer.setAttribute(
      "aria-hidden",
      String(!state.open)
    );

    drawer.inert = !state.open;

    if (state.open) {

      refresh();

    } else {

      state.renderVersion++;

      state.selected.clear();

      grid.replaceChildren();

      revokePreviews();

    }

  }


  /***********************************************
   * 05｜取得 Firebase 模組
   ***********************************************/

  async function waitForFirebase() {

    if (window.MindspaceSpatialFirebase) {

      return window.MindspaceSpatialFirebase;

    }

    return new Promise(function(resolve, reject) {

      const eventName =
        "mindspace-spatial-firebase-module-ready";

      let timer;

      function cleanup() {

        clearTimeout(timer);

        window.removeEventListener(
          eventName,
          ready
        );

      }

      function ready() {

        if (!window.MindspaceSpatialFirebase) {

          return;

        }

        cleanup();

        resolve(
          window.MindspaceSpatialFirebase
        );

      }

      window.addEventListener(
        eventName,
        ready
      );

      timer = setTimeout(function() {

        cleanup();

        reject(
          new Error("雲端素材庫載入逾時")
        );

      }, 10000);

      ready();

    });

  }


  /***********************************************
   * 06｜載入真實雲端素材
   ***********************************************/

  async function loadCloudAssets(version) {

    await waitForFirebase();

    const library = getLibrary();

    const assets = await library.listAssets({

      limit: 100

    });

    if (

      version !== state.renderVersion ||

      !state.open

    ) return;

    state.cloudAssets = assets.filter(
      function(item) {

        return (

          item.sourceWorld === "spatial" &&

          item.schemaVersion === 1 &&

          ["character", "environment"]
            .includes(item.type)

        );

      }
    );

    renderCards(state.cloudAssets);

    setStatus(

      state.cloudAssets.length

        ? "拖曳作品到世界，或點一下直接加入！"
        : "還沒有作品，來收藏第一個作品吧！"

    );

  }


  /***********************************************
   * 07｜取得目前世界的作品
   ***********************************************/

  function loadCurrentAssets() {

    const library = getLibrary();

    const characters =
      library.getAvailableCharacters()
        .map(function(item) {

          const name =
            getCharacterName(item);

          return {

            ...item,

            type: "character",

            name: name || "還沒取名字",

            canSave: Boolean(name)

          };

        });

    const environments =
      library.getAvailableEnvironments()
        .map(function(item) {

          const description = String(
            item.description || ""
          ).trim();

          return {

            ...item,

            type: "environment",

            name: description.slice(0, 100),

            canSave: Boolean(description)

          };

        });

    state.currentAssets = [

      ...characters,

      ...environments

    ];

    renderCards(state.currentAssets);

    setStatus(

      state.currentAssets.length

        ? "點選想收藏的作品"

        : "先創造一個屬於你的作品吧！"

    );

  }


  /***********************************************
   * 08｜素材圖片預覽
   ***********************************************/

  async function getPreview(item, mode) {

    if (mode === "browse") {

      const asset =
        await getLibrary().getAsset(item.id);

      if (!asset || !asset.imageURL) {

        throw new Error("圖片不存在");

      }

      return asset.imageURL;

    }

    if (item.type === "character") {

      const character =
        window.MindspaceSpatialCharacter
          ?.getCharacter(item.id, true);

      if (!character || !character.image) {

        throw new Error("角色圖片尚未完成");

      }

      if (character.image instanceof Blob) {

        return character.image;

      }

      if (typeof character.image === "string") {

        return character.image;

      }

      throw new Error("角色圖片格式不支援");

    }

    const environment =
      window.MindspaceSpatialEnvironment;

    const asset =
      await environment.exportLibraryAsset(
        item.id
      );

    return asset.image;

  }


  async function loadPreview(
    item,
    picture,
    mode,
    version
  ) {

    try {

      const source =
        await getPreview(item, mode);

      if (

        version !== state.renderVersion ||

        !picture.isConnected ||

        !state.open

      ) return;

      let url = source;

      if (source instanceof Blob) {

        url = URL.createObjectURL(source);

        state.previewURLs.add(url);

      }

      const image = new Image();

      image.alt = item.name || "作品";

      image.decoding = "async";

      image.draggable = false;

      image.onerror = function() {

        if (!picture.isConnected) return;

        picture.textContent = "圖片暫時無法載入";

      };

      picture.replaceChildren(image);

      image.src = url;

    } catch (error) {

      if (

        version === state.renderVersion &&

        picture.isConnected

      ) {

        picture.textContent =
          "圖片暫時無法載入";

      }

    }

  }


  /***********************************************
   * 09｜建立作品圖卡
   ***********************************************/

/***********************************************
 * LIBRARY｜手指與滑鼠拖曳
 ***********************************************/

let libraryDrag = null;

let libraryImporting = false;

let suppressLibraryClickUntil = 0;


/***********************************************
 * 顯示加入結果
 ***********************************************/

function showLibraryMessage(message, error = false) {

  let toast = $("ms-library-toast");

  if (!toast) {

    toast = document.createElement("div");

    toast.id = "ms-library-toast";

    Object.assign(toast.style, {

      position: "absolute",

      left: "50%",

      bottom: "24px",

      transform: "translateX(-50%)",

      padding: "12px 20px",

      borderRadius: "18px",

      color: "#ffffff",

      fontSize: "15px",

      fontWeight: "bold",

      textAlign: "center",

      maxWidth: "85%",

      zIndex: "12000",

      pointerEvents: "none"

    });

    $("stage").appendChild(toast);

  }

  toast.textContent = message;

  toast.style.background = error

    ? "#a95050"

    : "#47765e";

  toast.style.display = "block";

  clearTimeout(toast.hideTimer);

  toast.hideTimer = setTimeout(function() {

    toast.style.display = "none";

  }, 3500);

}


/***********************************************
 * 計算世界實際位置
 ***********************************************/

function getLibraryDropPosition(clientX, clientY) {

  const canvas = $("output");

  if (!canvas) return null;

  const rect = canvas.getBoundingClientRect();

  if (

    rect.width <= 0 ||

    rect.height <= 0 ||

    canvas.width <= 0 ||

    canvas.height <= 0

  ) return null;

  let left = rect.left;

  let top = rect.top;

  let width = rect.width;

  let height = rect.height;

  const fit = getComputedStyle(canvas).objectFit;

  if (fit === "contain") {

    const scale = Math.min(

      rect.width / canvas.width,

      rect.height / canvas.height

    );

    width = canvas.width * scale;

    height = canvas.height * scale;

    left += (rect.width - width) / 2;

    top += (rect.height - height) / 2;

  }

  const x = (clientX - left) / width;

  const y = (clientY - top) / height;

  if (

    x < 0 || x > 1 ||

    y < 0 || y > 1

  ) {

    return null;

  }

  return { x, y };

}


/***********************************************
 * 建立拖曳預覽
 ***********************************************/

function createLibraryGhost(card, item) {

  const ghost = document.createElement("div");

  Object.assign(ghost.style, {

    position: "absolute",

    width: "112px",

    height: "112px",

    borderRadius: "18px",

    background: "rgba(255,255,255,0.88)",

    boxShadow: "0 8px 24px rgba(0,0,0,0.25)",

    border: "2px solid #78a58b",

    pointerEvents: "none",

    zIndex: "12001",

    display: "flex",

    alignItems: "center",

    justifyContent: "center",

    overflow: "hidden",

    transform: "translate(-50%,-50%)"

  });

  const source = card.querySelector("img");

  if (source && source.complete && source.naturalWidth) {

    const image = source.cloneNode(false);

    image.draggable = false;

    Object.assign(image.style, {

      width: "100%",

      height: "100%",

      objectFit: "contain",

      pointerEvents: "none"

    });

    ghost.appendChild(image);

  } else {

    ghost.textContent = item.name || "素材";

    ghost.style.color = "#47765e";

  }

  $("stage").appendChild(ghost);

  return ghost;

}

function moveLibraryGhost(ghost, x, y) {

  const rect = $("stage").getBoundingClientRect();

  ghost.style.left = (x - rect.left) + "px";

  ghost.style.top = (y - rect.top) + "px";

}


/***********************************************
 * 執行真實雲端素材還原
 ***********************************************/

async function addLibraryItem(item, position) {

  if (libraryImporting) return;

  libraryImporting = true;

  showLibraryMessage("正在加入 " + item.name + "…");

  try {

    const library = getLibrary();

    const result = await library.importAsset(

      item.id,

      position

    );

    if (!result || !result.id) {

      throw new Error("素材沒有成功加入世界");

    }

    showLibraryMessage(

      item.name + " 已加入世界！"

    );

  } catch (error) {

    showLibraryMessage(

      error.message || "素材加入失敗",

      true

    );

  } finally {

    libraryImporting = false;

  }

}


/***********************************************
 * 結束拖曳
 ***********************************************/

function finishLibraryDrag(event, cancelled = false) {

  const drag = libraryDrag;

  if (

    !drag ||

    event.pointerId !== drag.pointerId

  ) return;

  libraryDrag = null;

  window.removeEventListener(

    "pointermove",

    handleLibraryDragMove,

    true

  );

  window.removeEventListener(

    "pointerup",

    handleLibraryDragEnd,

    true

  );

  window.removeEventListener(

    "pointercancel",

    handleLibraryDragCancel,

    true

  );

  if (drag.ghost) {

    drag.ghost.remove();

  }

  if (!drag.started) return;

  suppressLibraryClickUntil = Date.now() + 500;

  if (cancelled) return;

  event.preventDefault();

  event.stopPropagation();

  const target = document.elementFromPoint(

    event.clientX,

    event.clientY

  );

  if (

    target &&

    target.closest(

      "#ms-toolbar, #ms-library-drawer"

    )

  ) {

    showLibraryMessage("請將作品放在世界裡");

    return;

  }

  const position = getLibraryDropPosition(

    event.clientX,

    event.clientY

  );

  if (!position) {

    showLibraryMessage("請將作品放在世界裡");

    return;

  }

  addLibraryItem(drag.item, position);

}

function handleLibraryDragEnd(event) {

  finishLibraryDrag(event, false);

}

function handleLibraryDragCancel(event) {

  finishLibraryDrag(event, true);

}


/***********************************************
 * 拖曳移動
 ***********************************************/

function handleLibraryDragMove(event) {

  const drag = libraryDrag;

  if (

    !drag ||

    event.pointerId !== drag.pointerId

  ) return;

  const distance = Math.hypot(

    event.clientX - drag.startX,

    event.clientY - drag.startY

  );

  if (!drag.started && distance >= 8) {

    drag.started = true;

    drag.ghost = createLibraryGhost(

      drag.card,

      drag.item

    );

    // 收起素材庫，但保留拖曳中的資料。

    setOpen(false);

  }

  if (!drag.started) return;

  event.preventDefault();

  event.stopPropagation();

  moveLibraryGhost(

    drag.ghost,

    event.clientX,

    event.clientY

  );

}


/***********************************************
 * 綁定素材卡片
 ***********************************************/

function bindLibraryDrag(card, item) {

  card.style.touchAction = "none";

  card.style.userSelect = "none";

  card.style.webkitUserSelect = "none";

  card.style.cursor = "grab";

  card.draggable = false;

  card.addEventListener(

    "dragstart",

    function(event) {

      event.preventDefault();

    }

  );

  card.addEventListener(

    "pointerdown",

    function(event) {

      if (

        libraryImporting ||

        libraryDrag ||

        state.saving ||

        !event.isPrimary ||

        event.button !== 0

      ) return;

      event.stopPropagation();

      libraryDrag = {

        item: { ...item },

        card,

        pointerId: event.pointerId,

        startX: event.clientX,

        startY: event.clientY,

        started: false,

        ghost: null

      };

      window.addEventListener(

        "pointermove",

        handleLibraryDragMove,

        { capture: true, passive: false }

      );

      window.addEventListener(

        "pointerup",

        handleLibraryDragEnd,

        true

      );

      window.addEventListener(

        "pointercancel",

        handleLibraryDragCancel,

        true

      );

    }

  );

  // 保留點擊加入，降低幼兒操作門檻。

  card.addEventListener(

    "click",

    function(event) {

      if (

        Date.now() < suppressLibraryClickUntil ||

        libraryImporting

      ) return;

      event.stopPropagation();

      setOpen(false);

      addLibraryItem(item, {

        x: 0.5,

        y: 0.55

      });

    }

  );

}

  function createCard(item) {

    const mode = state.mode;

    const key = makeKey(item);

    const card =
      document.createElement("button");

    card.type = "button";

    card.className = "msl-card";

    const picture =
      document.createElement("div");

    picture.className = "msl-picture";

    const placeholder =
      document.createElement("span");

    placeholder.className =
      "msl-picture-placeholder";

    placeholder.textContent = "圖片載入中";

    picture.appendChild(placeholder);

    const name =
      document.createElement("div");

    name.className = "msl-name";

    name.textContent =
      item.name || "環境作品";

    const type =
      document.createElement("div");

    type.className = "msl-type";

    type.textContent =

      item.type === "character"

        ? "角色"

        : "環境";

    card.append(
      picture,
      name,
      type
    );

    if (mode === "save") {

      const check =
        document.createElement("span");

      check.className = "msl-check";

      card.appendChild(check);

      function syncSelected() {

        const selected =
          state.selected.has(key);

        card.classList.toggle(
          "is-selected",
          selected
        );

        card.setAttribute(
          "aria-pressed",
          String(selected)
        );

        check.textContent =
          selected ? "✓" : "";

      }

      syncSelected();

      if (!item.canSave) {

        card.disabled = true;

        type.textContent =

          item.type === "character"

            ? "先跟姊姊說名字"

            : "等待環境描述";

      }

      if (state.savedKeys.has(key)) {

        type.textContent = "已收藏過";

      }

      card.addEventListener(
        "click",
        function() {

          if (state.saving) return;

          if (state.selected.has(key)) {

            state.selected.delete(key);

          } else {

            state.selected.add(key);

          }

          syncSelected();

          syncPrimary();

        }
      );

   } else {

  bindLibraryDrag(card, item);

}

    return {

      card,

      picture,

      item

    };

  }


  /***********************************************
   * 10｜顯示作品
   ***********************************************/

  function renderCards(items) {

    const version = ++state.renderVersion;

    const mode = state.mode;

    grid.replaceChildren();

    revokePreviews();

    const filtered = items.filter(
      function(item) {

        return (

          state.category === "all" ||

          item.type === state.category

        );

      }
    );

    if (!filtered.length) {

      const empty =
        document.createElement("div");

      empty.className = "msl-empty";

      empty.textContent =

        mode === "browse"

          ? "這裡還沒有作品"

          : "目前沒有可以收藏的作品";

      grid.appendChild(empty);

      syncPrimary();

      return;

    }

    const jobs = [];

    for (const item of filtered) {

      const job = createCard(item);

      grid.appendChild(job.card);

      jobs.push(job);

    }

    // 最多同時載入三張圖片，
    // 避免平板瞬間處理大量 PNG。

    let index = 0;

    async function worker() {

      while (index < jobs.length) {

        if (

          version !== state.renderVersion ||

          !state.open

        ) return;

        const job = jobs[index++];

        await loadPreview(

          job.item,

          job.picture,

          mode,

          version

        );

      }

    }

    for (

      let i = 0;

      i < Math.min(3, jobs.length);

      i++

    ) {

      worker();

    }

    syncPrimary();

  }


  /***********************************************
   * 11｜更新按鈕狀態
   ***********************************************/

  function syncPrimary() {

    if (state.saving) {

      primary.disabled = true;

      primary.textContent = "正在收藏…";

      return;

    }

    if (state.loading) {

      primary.disabled = true;

      primary.textContent = "正在載入…";

      return;

    }

    if (state.mode === "browse") {

      primary.disabled = false;

      primary.textContent = "重新整理作品";

    } else {

      primary.disabled =
        state.selected.size === 0;

      primary.textContent =

        "收藏 " +

        state.selected.size +

        " 個作品";

    }

  }


  function syncTabs() {

    drawer.querySelectorAll(
      "[data-mode]"
    ).forEach(function(button) {

      const active =
        button.dataset.mode === state.mode;

      button.classList.toggle(
        "is-active",
        active
      );

      button.setAttribute(
        "aria-pressed",
        String(active)
      );

    });

    drawer.querySelectorAll(
      "[data-category]"
    ).forEach(function(button) {

      const active =

        button.dataset.category ===
          state.category;

      button.classList.toggle(
        "is-active",
        active
      );

      button.setAttribute(
        "aria-pressed",
        String(active)
      );

    });

  }


  /***********************************************
   * 12｜重新載入
   ***********************************************/

  async function refresh() {

    if (!state.open || state.saving) return;

    const version = ++state.renderVersion;

    state.loading = true;

    state.selected.clear();

    grid.replaceChildren();

    revokePreviews();

    setStatus("正在準備作品…");

    syncTabs();

    syncPrimary();

    try {

      if (state.mode === "browse") {

        await loadCloudAssets(version);

      } else {

        loadCurrentAssets();

      }

    } catch (error) {

      if (state.open) {

        setStatus(

          "暫時無法載入作品：" +
            error.message,

          true

        );

      }

    } finally {

      state.loading = false;

      syncPrimary();

    }

  }


  /***********************************************
   * 13｜免打字永久收藏
   ***********************************************/

  async function saveSelected() {

    if (

      state.saving ||

      state.loading ||

      !state.selected.size

    ) return;

    const items = state.currentAssets.filter(
      function(item) {

        return state.selected.has(
          makeKey(item)
        );

      }
    );

    state.saving = true;

    syncPrimary();

    let successCount = 0;

    const failures = [];

    try {

      await waitForFirebase();

      const library = getLibrary();

      // 逐一保存，降低同時上傳的負擔。

      for (const item of items) {

        const key = makeKey(item);

        try {

          // 儲存當下重新取得語音名稱，
          // 不使用過期名稱。

          const name =

            item.type === "character"

              ? getCharacterName(item)

              : item.name;

          if (!name) {

            throw new Error(
              "作品尚未完成命名"
            );

          }

          setStatus(
            "正在收藏「" + name + "」…"
          );

          const saved =

            item.type === "character"

              ? await library.saveCharacter(

                  item.id,

                  { name: name }

                )

              : await library.saveEnvironment(

                  item.id,

                  { name: name }

                );

          // saveAsset 已包含伺服器讀取確認。

          if (!saved || !saved.id) {

            throw new Error(
              "未取得雲端素材 ID"
            );

          }

          state.savedKeys.add(key);

          state.selected.delete(key);

          successCount++;

        } catch (error) {

          failures.push({

            name: item.name,

            message: error.message

          });

        }

      }

    } catch (error) {

      failures.push({

        name: "素材庫",

        message: error.message

      });

    } finally {

      state.saving = false;

      if (state.open) {

        renderCards(state.currentAssets);

        if (failures.length) {

          setStatus(

            "已收藏 " + successCount +

            " 個作品。" +

            failures.map(function(item) {

              return item.name +

                "：" + item.message;

            }).join("；"),

            true

          );

        } else {

          setStatus(

            "收藏成功！" +

            successCount +

            " 個作品已經放進素材庫。"

          );

        }

      }

      syncPrimary();

    }

  }


  /***********************************************
   * 14｜事件整合
   ***********************************************/

  function bindEvents() {

    toolbarButton.addEventListener(
      "click",
      function() {

        setOpen(!state.open);

      }
    );

    $("msl-close").addEventListener(
      "click",
      function() {

        toolbarButton.focus();

        setOpen(false);

      }
    );

    drawer.querySelectorAll(
      "[data-mode]"
    ).forEach(function(button) {

      button.addEventListener(
        "click",
        function() {

          if (state.saving || state.loading) {

            return;

          }

          state.mode = button.dataset.mode;

          state.category = "all";

          refresh();

        }
      );

    });

    drawer.querySelectorAll(
      "[data-category]"
    ).forEach(function(button) {

      button.addEventListener(
        "click",
        function() {

          if (state.saving || state.loading) {

            return;

          }

          state.category =
            button.dataset.category;

          syncTabs();

          renderCards(

            state.mode === "browse"

              ? state.cloudAssets

              : state.currentAssets

          );

        }
      );

    });

    primary.addEventListener(
      "click",
      function() {

        if (state.mode === "browse") {

          refresh();

        } else {

          saveSelected();

        }

      }
    );

    // 當原本操作資訊欄展開時，
    // 自動收合素材庫，避免兩欄重疊。

    drawerObserver = new MutationObserver(
      function() {

        if (

          state.open &&

          $("stage").classList.contains(
            "ms-drawer-open"
          )

        ) {

          setOpen(false);

        }

      }
    );

    drawerObserver.observe(

      $("stage"),

      {

        attributes: true,

        attributeFilter: ["class"]

      }

    );

    window.addEventListener(
      "pagehide",
      revokePreviews
    );

  }


  /***********************************************
   * 15｜初始化
   ***********************************************/

  function init() {

    if (state.initialized) return;

    if (!createUI()) return;

    bindEvents();

    state.initialized = true;

    console.info(

      "[Mindspace Library UI] V" +

      VERSION +

      " Ready"

    );

  }


  /***********************************************
   * 16｜公開接口
   ***********************************************/

  window.MindspaceSpatialLibraryUI = {

    version: VERSION,

    open: function() {

      if (state.initialized) setOpen(true);

    },

    close: function() {

      if (state.initialized) setOpen(false);

    },

    refresh: refresh,

    getStatus: function() {

      return {

        version: VERSION,

        initialized: state.initialized,

        open: state.open,

        mode: state.mode,

        category: state.category,

        loading: state.loading,

        saving: state.saving,

        cloudAssetCount:
          state.cloudAssets.length,

        currentAssetCount:
          state.currentAssets.length,

        selectedCount:
          state.selected.size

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
