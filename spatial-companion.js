
"use strict";

/*************************************************
 * Mindspace Spatial Companion V1.0
 *
 * 混合式 AI 陪玩姊姊
 *
 * 01 本地基本引導
 * 02 角色名稱記憶
 * 03 自由語意理解
 * 04 指尖定位接口
 * 05 基本造型接口
 * 06 特殊造型 AI 生成
 * 07 場景與故事延伸
 * 08 對話歷史
 * 09 API 呼叫統計
 *
 * 注意：
 * 本模組為陪玩決策核心。
 * 語音收音、手部追蹤與 Three.js
 * 將於後續模組接入。
 *************************************************/

(function() {

  const CONFIG = {

    VERSION: "1.0.0",

    MAX_HISTORY: 30,

    MAX_CONTEXT_HISTORY: 6,

    MAX_CONTEXT_ROLES: 8,

    MAX_ROLES: 100,

    MAX_TEXT_LENGTH: 1500

  };

  const state = {

    enabled: false,

    busy: false,

    generation: 0,

    activeRoleId: null,

    pending: null,

    roles: new Map(),

    history: [],

    localReplies: 0,

    aiReplies: 0,

    lastReply: "",

    lastError: null

  };


  /***********************************************
   * 01｜取得 AI 通訊模組
   ***********************************************/

  function getAI() {

    return window.MindspaceSpatialAI || null;

  }


  /***********************************************
   * 02｜事件通訊
   ***********************************************/

  function emit(name, detail) {

    window.dispatchEvent(

      new CustomEvent(

        name,

        {

          detail: detail || {}

        }

      )

    );

  }


  /***********************************************
   * 03｜文字處理
   ***********************************************/

  function cleanText(value) {

    return String(

      value == null ? "" : value

    ).trim();

  }

  function compactText(value) {

    return cleanText(value)

      .replace(

        /[\s，。！？、,.!?～~]/g,

        ""

      );

  }


  /***********************************************
   * 04｜對話紀錄
   ***********************************************/

  function addHistory(
    speaker,
    text,
    source
  ) {

    state.history.push({

      speaker: speaker,

      text: cleanText(text).slice(0, 500),

      source: source || "local",

      time: Date.now()

    });

    while (

      state.history.length >

      CONFIG.MAX_HISTORY

    ) {

      state.history.shift();

    }

  }


  /***********************************************
   * 05｜發送陪玩回應
   *
   * local：本地回應
   * OpenAI：真實 AI 回應
   ***********************************************/

  function reply(
    text,
    source,
    extra
  ) {

    const message = cleanText(text);

    const provider = source || "local";

    if (!message) return null;

    state.lastReply = message;

    if (provider === "OpenAI") {

      state.aiReplies++;

    } else {

      state.localReplies++;

    }

    addHistory(

      "assistant",

      message,

      provider

    );

    const result = Object.assign(

      {},

      extra || {},

      {

        text: message,

        source: provider,

        roleId: state.activeRoleId

      }

    );

    emit(

      "mindspace:companion-reply",

      result

    );

    console.info(

      "[Mindspace Companion]",

      result

    );

    return result;

  }


  /***********************************************
   * 06｜取得目前角色
   ***********************************************/

  function getActiveRole() {

    if (!state.activeRoleId) {

      return null;

    }

    return state.roles.get(

      state.activeRoleId

    ) || null;

  }


  /***********************************************
   * 07｜註冊實體作品
   *
   * 後續由追蹤模組呼叫。
   ***********************************************/

  function registerRole(
    trackId,
    information
  ) {

    const id = cleanText(trackId);

    if (!id) {

      throw new Error(
        "缺少實體作品識別碼"
      );

    }

    let role = state.roles.get(id);

    if (!role) {

      if (

        state.roles.size >= CONFIG.MAX_ROLES

      ) {

        throw new Error(
          "目前角色記憶已達上限"
        );

      }

      role = {

        id: id,

        name: "",

        kind: "UNKNOWN",

        description: "",

        attachments: [],

        abilities: [],

        createdAt: Date.now()

      };

      state.roles.set(id, role);

    }

    const info = information || {};

    if (typeof info.name === "string") {

      role.name = info.name.slice(0, 100);

    }

    if (typeof info.kind === "string") {

      role.kind = info.kind.slice(0, 30);

    }

    if (

      typeof info.description === "string"

    ) {

      role.description =

        info.description.slice(0, 500);

    }

    return role;

  }


  /***********************************************
   * 08｜選擇目前互動作品
   ***********************************************/

  function selectRole(trackId) {

    if (state.busy) {

      return false;

    }

    const id = cleanText(trackId);

    if (!state.roles.has(id)) {

      return false;

    }

    if (state.activeRoleId !== id) {

      state.pending = null;

    }

    state.activeRoleId = id;

    emit(

      "mindspace:companion-role-selected",

      {

        roleId: id

      }

    );

    return true;

  }


  /***********************************************
   * 09｜啟動陪玩姊姊
   ***********************************************/

  function start() {

    if (state.enabled) {

      return {

        success: true,

        alreadyStarted: true

      };

    }

    state.enabled = true;

    state.generation++;

    reply(

      "哈囉！我是陪你一起創造的姊姊，今天想做些什麼呢？",

      "local"

    );

    return {

      success: true

    };

  }


  /***********************************************
   * 10｜停止陪玩
   ***********************************************/

  function stop() {

    state.enabled = false;

    state.generation++;

    state.pending = null;

    emit(

      "mindspace:companion-stop",

      {}

    );

  }


  /***********************************************
   * 11｜發現新積木
   *
   * 同一作品不重複詢問。
   * 這個步驟不呼叫 OpenAI。
   ***********************************************/

  function onNewCreation(
    trackId,
    information
  ) {

    const id = cleanText(trackId);

    const existed = state.roles.has(id);

    const role = registerRole(

      id,

      information

    );

    if (

      !state.enabled ||

      existed ||

      state.busy ||

      state.pending

    ) {

      return role;

    }

    selectRole(role.id);

    state.pending = {

      type: "DESCRIPTION",

      roleId: role.id

    };

    reply(

      "哇！我看到一個新的作品，你創造了什麼呀？",

      "local"

    );

    return role;

  }


  /***********************************************
   * 12｜詢問角色名稱
   ***********************************************/

  function askName() {

    const role = getActiveRole();

    if (

      !state.enabled ||

      state.busy ||

      !role

    ) {

      return null;

    }

    state.pending = {

      type: "NAME",

      roleId: role.id

    };

    return reply(

      "你想幫它取什麼名字呢？",

      "local"

    );

  }


  /***********************************************
   * 13｜詢問部位位置
   *
   * part 可為任意部位。
   * 不限制眼睛、嘴巴或翅膀。
   ***********************************************/

  function askPartPosition(part, style) {

    const role = getActiveRole();

    const partName = cleanText(part);

    if (

      !state.enabled ||

      state.busy ||

      !role ||

      !partName

    ) {

      return null;

    }

    state.pending = {

      type: "ANCHOR",

      roleId: role.id,

      part: partName,

      style: cleanText(style) || "basic"

    };

    emit(

      "mindspace:companion-anchor-request",

      Object.assign({}, state.pending)

    );

    return reply(

      "你可以用手指告訴我，" +

      partName +

      "想長在哪裡嗎？",

      "local"

    );

  }


  /***********************************************
   * 14｜接收手指指定位置
   *
   * x、y 是相對於作品的局部座標。
   *
   * 不使用 OpenAI 計算位置。
   ***********************************************/

  function confirmAnchor(position) {

    const pending = state.pending;

    if (

      !state.enabled ||

      !pending ||

      pending.type !== "ANCHOR"

    ) {

      return false;

    }

    if (

      !position ||

      cleanText(position.roleId) !== pending.roleId ||

      !Number.isFinite(position.x) ||

      !Number.isFinite(position.y)

    ) {

      return false;

    }

    const role = state.roles.get(

      pending.roleId

    );

    if (!role) {

      return false;

    }

    const attachment = {

      id: role.id + "-part-" +

        Date.now() + "-" +

        role.attachments.length,

      part: pending.part,

      style: pending.style,

      anchor: {

        x: position.x,

        y: position.y

      },

      status: "pending-render",

      createdAt: Date.now()

    };

    role.attachments.push(attachment);

    state.pending = null;

    emit(

      "mindspace:companion-attachment-request",

      {

        roleId: role.id,

        attachment: attachment,

        source: "local"

      }

    );

    reply(

      "好，我記住你指定的位置了！",

      "local"

    );

    return attachment;

  }


  /***********************************************
   * 15｜建立精簡 AI 世界資訊
   *
   * 不傳送完整對話歷史。
   * 不傳送每一幀攝影機畫面。
   ***********************************************/

  function buildContext() {

    const role = getActiveRole();

    const roles = Array.from(

      state.roles.values()

    ).slice(-CONFIG.MAX_CONTEXT_ROLES)

      .map(function(item) {

        return {

          id: item.id,

          name: item.name,

          kind: item.kind,

          description:

            item.description.slice(0, 160),

          abilities:

            item.abilities.slice(-5)

        };

      });

    const context = {

      mode: "hybrid-companion",

      activeRoleId: state.activeRoleId,

      activeRole: role

        ? {

            id: role.id,

            name: role.name,

            kind: role.kind,

            description: role.description

          }

        : null,

      pending: state.pending,

      roles: roles,

      recentConversation:

        state.history

          .slice(-CONFIG.MAX_CONTEXT_HISTORY)

          .map(function(item) {

            return {

              speaker: item.speaker,

              text: item.text.slice(0, 200)

            };

          }),

      principles: [

        "兒童是創作者",

        "沒有標準答案",

        "不要限制兒童的想像",

        "每次最多提出一個問題",

        "保留原始實體積木",

        "基本部位可使用本地造型",

        "特殊想像可使用AI生成",

        "不要假裝已完成尚未執行的動作"

      ]

    };

    while (

      JSON.stringify(context).length > 5800 &&

      context.recentConversation.length

    ) {

      context.recentConversation.shift();

    }

    while (

      JSON.stringify(context).length > 5800 &&

      context.roles.length

    ) {

      context.roles.shift();

    }

    return context;

  }


  /***********************************************
   * 16｜本地對話判斷
   *
   * 只處理明確且簡單的情境。
   * 其他內容交給真正的 OpenAI。
   ***********************************************/

  function handleLocalSpeech(text) {

    const normalized = compactText(text);

    const pending = state.pending;

    const role = getActiveRole();

    // 單純問候

    if (

      /^(你好|哈囉|嗨|hello|hi)$/i

        .test(normalized)

    ) {

      return reply(

        "你好呀！我們一起創造吧！",

        "local"

      );

    }

    // 單純感謝

    if (

      /^(謝謝|謝謝你|謝謝姊姊|謝謝姐姐)$/

        .test(normalized)

    ) {

      return reply(

        "不客氣！",

        "local"

      );

    }

    // 兒童拒絕目前的提問

    if (

      pending &&

      /^(不要|不用|不想|先不要|不知道)$/

        .test(normalized)

    ) {

      state.pending = null;

      return reply(

        "沒關係，你可以繼續做自己想做的東西。",

        "local"

      );

    }

    // 記錄簡單且明確的角色名稱

    if (

      pending &&

      pending.type === "NAME" &&

      role &&

      role.id === pending.roleId

    ) {

      const name = text

        .replace(

          /^(我想叫它|我想叫牠|它叫做|牠叫做|它叫|牠叫|叫做|叫)/,

          ""

        )

        .trim();

      const simpleName =

        name.length > 0 &&

        name.length <= 12 &&

        !/[，。！？、,.!?]/.test(name) &&

        !/(然後|而且|因為|我想要|可以|幫我|變成|不要|不是)/.test(name);

      if (simpleName) {

        role.name = name;

        state.pending = null;

        emit(

          "mindspace:companion-role-updated",

          {

            roleId: role.id,

            name: role.name

          }

        );

        return reply(

          "好呀！它的名字叫" +

          role.name +

          "，我記住了。",

          "local"

        );

      }

    }

    // 明確的基本部位需求
    // 不攔截帶有特殊描述的自由想像。

    if (role) {

      const basicPart = normalized.match(

        /^(?:我想要|我要|我想加|幫它加|幫牠加|加上)(?:一雙|一個|一對|兩個)?(眼睛|嘴巴|鼻子|耳朵|翅膀|觸角|尾巴)$/

      );

      if (basicPart) {

        return askPartPosition(

          basicPart[1],

          "basic"

        );

      }

    }

    // 等待手指定位

    if (

      pending &&

      pending.type === "ANCHOR" &&

      /^(這裡|這邊|這個地方|就是這裡)$/

        .test(normalized)

    ) {

      emit(

        "mindspace:companion-anchor-confirm-request",

        {

          roleId: pending.roleId,

          part: pending.part

        }

      );

      return reply(

        "好，我來看看你指的位置。",

        "local"

      );

    }

    // 不確定語意時，不使用假回應。

    return null;

  }


  /***********************************************
   * 17｜處理兒童語音
   ***********************************************/

  async function handleSpeech(value) {

    const text = cleanText(value);

    if (!state.enabled) {

      throw new Error(
        "陪玩姊姊尚未啟動"
      );

    }

    if (!text) {

      return null;

    }

    if (text.length > CONFIG.MAX_TEXT_LENGTH) {

      throw new Error(
        "語音文字過長"
      );

    }

    if (state.busy) {

      return {

        success: false,

        busy: true

      };

    }

    addHistory(

      "child",

      text,

      "speech"

    );

    // 優先處理明確的本地情境。

    const localResult = handleLocalSpeech(

      text

    );

    if (localResult) {

      return localResult;

    }

    // 其他自由想像交給真正的 OpenAI。

    const ai = getAI();

    if (

      !ai ||

      typeof ai.understand !== "function"

    ) {

      throw new Error(
        "OpenAI 通訊模組尚未載入"
      );

    }

    const generation = state.generation;

    const roleId = state.activeRoleId;

    const previousPending = state.pending;

    state.busy = true;

    state.lastError = null;

    emit(

      "mindspace:companion-thinking",

      {

        roleId: roleId

      }

    );

    try {

      const result = await ai.understand(

        text,

        buildContext()

      );

      if (

        generation !== state.generation ||

        !state.enabled

      ) {

        return null;

      }

      const command = result.command;

      const role = state.roles.get(roleId);

      // 保存 AI 已理解的作品資訊。

      if (

        role &&

        (

          command.intent === "CHARACTER" ||

          command.intent === "ENVIRONMENT"

        )

      ) {

        role.kind = command.intent;

        if (command.name) {

          role.name = cleanText(

            command.name

          ).slice(0, 100);

        }

        if (command.description) {

          role.description = cleanText(

            command.description

          ).slice(0, 500);

        }

        emit(

          "mindspace:companion-role-updated",

          {

            roleId: role.id,

            kind: role.kind,

            name: role.name,

            description: role.description

          }

        );

      }

      // 保留尚未完成的定位情境。
      // 只有作品描述完成才清除描述等待狀態。

      if (

        previousPending &&

        previousPending.type === "DESCRIPTION" &&

        (

          command.intent === "CHARACTER" ||

          command.intent === "ENVIRONMENT"

        )

      ) {

        state.pending = null;

      }

      // AI 回傳的創作指令交給後續世界模組。
      // 不在此處直接自動生圖。

      emit(

        "mindspace:companion-command",

        {

          roleId: roleId,

          command: command,

          provider: "OpenAI",

          responseId: result.responseId,

          requestId: result.requestId

        }

      );

      if (cleanText(command.reply)) {

        return reply(

          command.reply,

          "OpenAI",

          {

            command: command,

            responseId: result.responseId

          }

        );

      }

      return {

        source: "OpenAI",

        command: command,

        responseId: result.responseId

      };

    } catch (error) {

      state.lastError = error.message;

      emit(

        "mindspace:companion-error",

        {

          message: error.message

        }

      );

      throw error;

    } finally {

      state.busy = false;

      emit(

        "mindspace:companion-thinking-end",

        {}

      );

    }

  }


  /***********************************************
   * 18｜執行真正需要的 AI 圖片生成
   *
   * 由世界模組確認需求後呼叫。
   ***********************************************/

  async function generateForCommand(
    command,
    options
  ) {

    if (

      !state.enabled ||

      !command ||

      command.needsImage !== true

    ) {

      return null;

    }

    const ai = getAI();

    if (

      !ai ||

      typeof ai.generateImage !== "function"

    ) {

      throw new Error(
        "AI 圖片生成模組尚未載入"
      );

    }

    const kind = cleanText(

      command.intent

    ).toUpperCase();

    const allowed = [

      "ATTACHMENT",

      "CHARACTER",

      "CREATURE",

      "ENVIRONMENT"

    ];

    if (!allowed.includes(kind)) {

      return null;

    }

    const prompt = cleanText(

      command.imagePrompt

    );

    if (!prompt) {

      throw new Error(
        "AI 沒有提供圖片生成描述"
      );

    }

    const generation = state.generation;

    const roleId = state.activeRoleId;

    const result = await ai.generateImage(

      prompt,

      kind,

      options || {}

    );

    if (

      generation !== state.generation ||

      !state.enabled

    ) {

      return null;

    }

    emit(

      "mindspace:companion-image-ready",

      {

        roleId: roleId,

        kind: kind,

        command: command,

        image: result.image,

        provider: "OpenAI",

        cached: result.cached === true,

        responseId: result.responseId,

        requestId: result.requestId

      }

    );

    return result;

  }


  /***********************************************
   * 19｜取得陪玩狀態
   ***********************************************/

  function getStatus() {

    const ai = getAI();

    return {

      version: CONFIG.VERSION,

      enabled: state.enabled,

      busy: state.busy,

      activeRoleId: state.activeRoleId,

      pending: state.pending

        ? Object.assign({}, state.pending)

        : null,

      roleCount: state.roles.size,

      localReplies: state.localReplies,

      aiReplies: state.aiReplies,

      lastReply: state.lastReply,

      lastError: state.lastError,

      openai:

        ai &&

        typeof ai.getImaginationStatus === "function"

          ? ai.getImaginationStatus()

          : null

    };

  }


  /***********************************************
   * 20｜取得角色與對話記憶
   ***********************************************/

  function getRoles() {

    return JSON.parse(

      JSON.stringify(

        Array.from(state.roles.values())

      )

    );

  }

  function getHistory() {

    return state.history.map(

      function(item) {

        return Object.assign({}, item);

      }

    );

  }


  /***********************************************
   * 21｜授權失效時停止陪玩
   ***********************************************/

  window.addEventListener(

    "mindspace:spatial-ai-auth-changed",

    function(event) {

      if (

        event.detail &&

        event.detail.authorized === false

      ) {

        stop();

      }

    }

  );

  window.addEventListener(

    "pagehide",

    stop

  );


  /***********************************************
   * 22｜公開陪玩功能
   ***********************************************/

  window.MindspaceSpatialCompanion = {

    version: CONFIG.VERSION,

    start: start,

    stop: stop,

    registerRole: registerRole,

    selectRole: selectRole,

    onNewCreation: onNewCreation,

    askName: askName,

    askPartPosition: askPartPosition,

    confirmAnchor: confirmAnchor,

    handleSpeech: handleSpeech,

    generateForCommand: generateForCommand,

    getStatus: getStatus,

    getRoles: getRoles,

    getHistory: getHistory

  };

  console.info(

    "[Mindspace Companion] V1.0 Ready"

  );

})();
