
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

  const VERSION = "1.0.0";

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

        ? "一起延續大家的想像！"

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

      // 本階段只完成瀏覽與收藏。
      // 尚未建立角色還原，不假裝已加入世界。

      card.addEventListener(
        "click",
        function() {

          setStatus(
            "已選擇「" +
            item.name +
            "」，加入世界功能尚未開放。"
          );

        }
      );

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
