
"use strict";

/*************************************************
 * Mindspace Spatial Voice V1.0
 *
 * AI 陪玩姊姊語音系統
 *
 * 01 持續語音辨識
 * 02 台灣中文語音
 * 03 自動恢復收音
 * 04 防止 AI 聽見自己的聲音
 * 05 混合式 AI 陪玩整合
 * 06 防止重複語音請求
 * 07 語音狀態介面
 * 08 麥克風權限管理
 * 09 iPad 相容性處理
 * 10 停止與重新啟動
 *************************************************/

(function() {

  const CONFIG = {

    VERSION: "1.0.0",

    LANGUAGE: "zh-TW",

    RATE: 0.92,

    PITCH: 1.15,

    VOLUME: 1,

    RESTART_DELAY: 500,

    AFTER_SPEECH_DELAY: 650,

    DUPLICATE_WINDOW: 1800,

    MAX_TEXT_LENGTH: 1500,

    MAX_RETRIES: 5,

    MAX_SPEECH_QUEUE: 6

  };

  const Recognition =

    window.SpeechRecognition ||

    window.webkitSpeechRecognition ||

    null;

  const synthesis =

    window.speechSynthesis || null;

  const state = {

    enabled: false,

    listening: false,

    starting: false,

    speaking: false,

    thinking: false,

    generation: 0,

    lastTranscript: "",

    lastTranscriptTime: 0,

    lastReply: "",

    lastError: "",

    retries: 0,

    transcriptCount: 0,

    spokenCount: 0

  };

  let recognition = null;

  let restartTimer = null;

  let speechTimer = null;

  let currentUtterance = null;

  let speechQueue = [];

  let panel = null;

  let statusEl = null;

  let transcriptEl = null;

  let replyEl = null;

  let toggleButton = null;

  let indicator = null;

  let testInput = null;

  let initialized = false;


  /***********************************************
   * 01｜取得陪玩模組
   ***********************************************/

  function getCompanion() {

    return window.MindspaceSpatialCompanion || null;

  }

  function getAI() {

    return window.MindspaceSpatialAI || null;

  }


  /***********************************************
   * 02｜事件通訊
   ***********************************************/

  function emit(name, detail) {

    window.dispatchEvent(

      new CustomEvent(name, {

        detail: detail || {}

      })

    );

  }


  /***********************************************
   * 03｜檢查管理員授權
   ***********************************************/

  function isAuthorized() {

    const ai = getAI();

    return Boolean(

      ai &&

      typeof ai.isAuthorized === "function" &&

      ai.isAuthorized()

    );

  }


  /***********************************************
   * 04｜更新語音狀態
   ***********************************************/

  function setStatus(message, color) {

    if (statusEl) {

      statusEl.textContent = message;

    }

    if (indicator) {

      indicator.style.background =

        color || "#94a3b8";

    }

    emit(

      "mindspace:voice-status",

      {

        message: message,

        enabled: state.enabled,

        listening: state.listening,

        speaking: state.speaking,

        thinking: state.thinking

      }

    );

  }

  function updateButton() {

    if (!toggleButton) return;

    toggleButton.textContent =

      state.enabled

        ? "停止陪玩"

        : "啟動 AI 陪玩";

    toggleButton.style.background =

      state.enabled

        ? "#ef4444"

        : "#6366f1";

  }


  /***********************************************
   * 05｜清除重新收音計時器
   ***********************************************/

  function clearRestartTimer() {

    if (restartTimer !== null) {

      clearTimeout(restartTimer);

      restartTimer = null;

    }

  }


  /***********************************************
   * 06｜判斷是否允許收音
   ***********************************************/

  function canListen() {

    return Boolean(

      state.enabled &&

      !state.speaking &&

      !state.thinking &&

      !state.listening &&

      !state.starting &&

      speechQueue.length === 0 &&

      !document.hidden &&

      isAuthorized()

    );

  }


  /***********************************************
   * 07｜停止目前收音
   ***********************************************/

  function pauseListening() {

    clearRestartTimer();

    const current = recognition;

    recognition = null;

    state.listening = false;

    state.starting = false;

    if (!current) return;

    try {

      current.abort();

    } catch (error) {

      console.warn(

        "[Mindspace Voice] 暫停收音",

        error.message

      );

    }

  }


  /***********************************************
   * 08｜安排自動恢復收音
   ***********************************************/

  function scheduleListening(delay) {

    clearRestartTimer();

    if (!state.enabled) return;

    const generation = state.generation;

    restartTimer = setTimeout(function() {

      restartTimer = null;

      if (

        generation !== state.generation ||

        !canListen()

      ) {

        return;

      }

      startListening();

    }, delay || CONFIG.RESTART_DELAY);

  }


  /***********************************************
   * 09｜選擇中文語音
   ***********************************************/

  function chooseVoice() {

    if (!synthesis) return null;

    const voices = synthesis.getVoices();

    if (!voices.length) return null;

    const taiwanVoices = voices.filter(

      function(voice) {

        return /^zh[-_]TW/i.test(voice.lang);

      }

    );

    const preferred = taiwanVoices.find(

      function(voice) {

        return /female|hsiao|xiaoxiao|美佳|曉臻|曉曉|美麗|婷婷|yating|雅婷/i

          .test(voice.name);

      }

    );

    if (preferred) return preferred;

    if (taiwanVoices.length) {

      return taiwanVoices[0];

    }

    return voices.find(function(voice) {

      return /^zh/i.test(voice.lang);

    }) || null;

  }


  /***********************************************
   * 10｜完成一次語音播放
   ***********************************************/

  function finishSpeech(utterance, error) {

    if (currentUtterance !== utterance) {

      return;

    }

    if (speechTimer !== null) {

      clearTimeout(speechTimer);

      speechTimer = null;

    }

    currentUtterance = null;

    state.speaking = false;

    if (!state.enabled) return;

    if (error) {

      state.lastError = String(error);

      console.warn(

        "[Mindspace Voice] 語音播放失敗",

        error

      );

    } else {

      state.spokenCount++;

    }

    emit(

      "mindspace:voice-speaking-end",

      {

        error: error || null

      }

    );

    if (speechQueue.length) {

      playNextSpeech();

      return;

    }

    if (state.thinking) {

      setStatus(

        "姊姊正在理解你的想像…",

        "#a78bfa"

      );

    } else {

      setStatus(

        "準備繼續聆聽",

        "#22c55e"

      );

      scheduleListening(

        CONFIG.AFTER_SPEECH_DELAY

      );

    }

  }


  /***********************************************
   * 11｜播放下一句語音
   ***********************************************/

  function playNextSpeech() {

    if (

      !state.enabled ||

      state.speaking ||

      !speechQueue.length

    ) {

      return;

    }

    const message = speechQueue.shift();

    if (

      !synthesis ||

      typeof window.SpeechSynthesisUtterance

        !== "function"

    ) {

      setStatus(

        "此裝置不支援語音朗讀",

        "#f59e0b"

      );

      speechQueue = [];

      scheduleListening(

        CONFIG.AFTER_SPEECH_DELAY

      );

      return;

    }

    // 姊姊說話之前，先停止收音。

    pauseListening();

    state.speaking = true;

    setStatus(

      "姊姊正在說話…",

      "#818cf8"

    );

    const utterance =

      new SpeechSynthesisUtterance(message);

    utterance.lang = CONFIG.LANGUAGE;

    utterance.rate = CONFIG.RATE;

    utterance.pitch = CONFIG.PITCH;

    utterance.volume = CONFIG.VOLUME;

    const voice = chooseVoice();

    if (voice) {

      utterance.voice = voice;

    }

    currentUtterance = utterance;

    utterance.onend = function() {

      finishSpeech(utterance, null);

    };

    utterance.onerror = function(event) {

      finishSpeech(

        utterance,

        event.error || "speech-error"

      );

    };

    emit(

      "mindspace:voice-speaking-start",

      {

        text: message,

        voice: voice ? voice.name : "default"

      }

    );

    // 防止部分瀏覽器沒有正常觸發 onend。

    const timeout = Math.max(

      15000,

      Math.min(

        180000,

        message.length * 650 + 10000

      )

    );

    speechTimer = setTimeout(function() {

      if (currentUtterance !== utterance) {

        return;

      }

      try {

        synthesis.cancel();

      } catch (error) {}

      finishSpeech(

        utterance,

        "speech-timeout"

      );

    }, timeout);

    try {

      synthesis.resume();

      synthesis.speak(utterance);

    } catch (error) {

      finishSpeech(

        utterance,

        error.message

      );

    }

  }


  /***********************************************
   * 12｜加入語音播放佇列
   ***********************************************/

  function speak(text) {

    if (!state.enabled) return false;

    const message = String(

      text || ""

    ).trim();

    if (!message) return false;

    state.lastReply = message;

    if (replyEl) {

      replyEl.textContent = message;

    }

    if (

      speechQueue.length >=

      CONFIG.MAX_SPEECH_QUEUE

    ) {

      console.warn(

        "[Mindspace Voice] 語音佇列已滿"

      );

      return false;

    }

    speechQueue.push(message);

    playNextSpeech();

    return true;

  }


  /***********************************************
   * 13｜處理兒童說話內容
   ***********************************************/

  async function submitTranscript(
    value,
    source
  ) {

    if (

      !state.enabled ||

      state.speaking ||

      state.thinking

    ) {

      return null;

    }

    if (!isAuthorized()) {

      stop();

      return null;

    }

    const text = String(

      value || ""

    ).trim();

    if (

      !text ||

      text.length > CONFIG.MAX_TEXT_LENGTH

    ) {

      return null;

    }

    const now = Date.now();

    if (

      source !== "manual" &&

      text === state.lastTranscript &&

      now - state.lastTranscriptTime <

        CONFIG.DUPLICATE_WINDOW

    ) {

      return null;

    }

    const companion = getCompanion();

    if (

      !companion ||

      typeof companion.handleSpeech !== "function"

    ) {

      setStatus(

        "陪玩模組尚未載入",

        "#ef4444"

      );

      return null;

    }

    state.lastTranscript = text;

    state.lastTranscriptTime = now;

    state.transcriptCount++;

    state.thinking = true;

    state.lastError = "";

    const generation = state.generation;

    pauseListening();

    if (transcriptEl) {

      transcriptEl.textContent = text;

    }

    setStatus(

      "姊姊正在理解你的想像…",

      "#a78bfa"

    );

    emit(

      "mindspace:voice-transcript",

      {

        text: text,

        source: source || "microphone"

      }

    );

    try {

      const result =

        await companion.handleSpeech(text);

      if (

        generation !== state.generation ||

        !state.enabled

      ) {

        return null;

      }

      // 陪玩回應由 companion-reply 事件朗讀。
      // 不在這裡再次播放，避免重複說話。

      return result;

    } catch (error) {

      if (generation !== state.generation) {

        return null;

      }

      state.lastError = error.message;

      console.error(

        "[Mindspace Voice]",

        error

      );

      setStatus(

        "對話處理失敗：" + error.message,

        "#ef4444"

      );

      emit(

        "mindspace:voice-error",

        {

          message: error.message

        }

      );

      // 這是明確的本地錯誤提示，
      // 並不是假裝 OpenAI 已成功回覆。

      if (isAuthorized()) {

        speak(

          "剛剛沒有成功連線，你可以再跟我說一次。"

        );

      }

      return null;

    } finally {

      if (generation === state.generation) {

        state.thinking = false;

        if (

          state.enabled &&

          !state.speaking &&

          !speechQueue.length

        ) {

          scheduleListening(

            CONFIG.AFTER_SPEECH_DELAY

          );

        }

      }

    }

  }


  /***********************************************
   * 14｜建立語音辨識
   ***********************************************/

  function startListening() {

    if (!Recognition || !canListen()) {

      return false;

    }

    const current = new Recognition();

    recognition = current;

    const generation = state.generation;

    current.lang = CONFIG.LANGUAGE;

    current.continuous = true;

    current.interimResults = true;

    current.maxAlternatives = 1;

    state.starting = true;

    let handled = false;

    function isCurrent() {

      return Boolean(

        recognition === current &&

        generation === state.generation &&

        state.enabled

      );

    }

    current.onstart = function() {

      if (!isCurrent()) {

        try {

          current.abort();

        } catch (error) {}

        return;

      }

      state.starting = false;

      state.listening = true;

      setStatus(

        "正在聆聽，你可以直接說話",

        "#22c55e"

      );

      emit(

        "mindspace:voice-listening-start",

        {}

      );

    };

    current.onresult = function(event) {

      if (

        !isCurrent() ||

        handled ||

        state.speaking ||

        state.thinking

      ) {

        return;

      }

      let finalText = "";

      let interimText = "";

      for (

        let i = event.resultIndex;

        i < event.results.length;

        i++

      ) {

        const result = event.results[i];

        const alternative = result[0];

        if (!alternative) continue;

        if (result.isFinal) {

          finalText +=

            alternative.transcript + " ";

        } else {

          interimText +=

            alternative.transcript + " ";

        }

      }

      if (interimText && transcriptEl) {

        transcriptEl.textContent =

          interimText.trim();

      }

      finalText = finalText.trim();

      if (!finalText) return;

      handled = true;

      state.retries = 0;

      submitTranscript(

        finalText,

        "microphone"

      ).then(function() {

        if (

          isCurrent() &&

          !state.thinking &&

          !state.speaking

        ) {

          pauseListening();

          scheduleListening(

            CONFIG.RESTART_DELAY

          );

        }

      }).catch(console.error);

    };

    current.onerror = function(event) {

      if (!isCurrent()) return;

      const error =

        event.error || "unknown";

      state.lastError = error;

      state.starting = false;

      state.listening = false;

      recognition = null;

      try {

        current.abort();

      } catch (ignored) {}

      if (

        error === "not-allowed" ||

        error === "service-not-allowed" ||

        error === "audio-capture"

      ) {

        stop();

        setStatus(

          "無法使用麥克風，請檢查權限或裝置",

          "#ef4444"

        );

        return;

      }

      if (

        error === "no-speech" ||

        error === "aborted"

      ) {

        scheduleListening(800);

        return;

      }

      state.retries++;

      if (

        state.retries >= CONFIG.MAX_RETRIES

      ) {

        stop();

        setStatus(

          "語音辨識暫時無法使用，請重新啟動",

          "#ef4444"

        );

        return;

      }

      setStatus(

        "語音服務重新連線中…",

        "#f59e0b"

      );

      scheduleListening(

        Math.min(

          8000,

          state.retries * 1500

        )

      );

    };

    current.onend = function() {

      if (!isCurrent()) return;

      recognition = null;

      state.starting = false;

      state.listening = false;

      emit(

        "mindspace:voice-listening-end",

        {}

      );

      if (

        !state.speaking &&

        !state.thinking

      ) {

        scheduleListening(

          CONFIG.RESTART_DELAY

        );

      }

    };

    try {

      current.start();

      return true;

    } catch (error) {

      recognition = null;

      state.starting = false;

      state.listening = false;

      state.retries++;

      if (

        state.retries >= CONFIG.MAX_RETRIES

      ) {

        stop();

        setStatus(

          "無法啟動語音辨識：" +

          error.message,

          "#ef4444"

        );

      } else {

        scheduleListening(1500);

      }

      return false;

    }

  }


  /***********************************************
   * 15｜啟動 AI 陪玩語音
   ***********************************************/

  function start() {

    if (state.enabled) {

      return true;

    }

    if (!isAuthorized()) {

      setStatus(

        "請先完成管理員登入",

        "#f59e0b"

      );

      return false;

    }

    const companion = getCompanion();

    if (

      !companion ||

      typeof companion.start !== "function"

    ) {

      setStatus(

        "spatial-companion.js 尚未載入",

        "#ef4444"

      );

      return false;

    }

    state.generation++;

    state.enabled = true;

    state.retries = 0;

    state.lastError = "";

    state.lastTranscript = "";

    state.lastTranscriptTime = 0;

    speechQueue = [];

    updateButton();

    // 優先在成人點擊按鈕的事件中
    // 嘗試啟動瀏覽器語音辨識。

    if (Recognition) {

      startListening();

    }

    if (synthesis) {

      synthesis.cancel();

      synthesis.resume();

    }

    const result = companion.start();

    if (

      result &&

      result.alreadyStarted === true

    ) {

      speak(

        "我們繼續一起創造吧！"

      );

    }

    if (!Recognition) {

      setStatus(

        "此瀏覽器不支援語音辨識，可先使用文字測試",

        "#f59e0b"

      );

    }

    emit(

      "mindspace:voice-start",

      {}

    );

    return true;

  }


  /***********************************************
   * 16｜停止 AI 陪玩語音
   ***********************************************/

  function stop() {

    state.generation++;

    state.enabled = false;

    state.thinking = false;

    state.speaking = false;

    state.retries = 0;

    clearRestartTimer();

    pauseListening();

    speechQueue = [];

    currentUtterance = null;

    if (speechTimer !== null) {

      clearTimeout(speechTimer);

      speechTimer = null;

    }

    if (synthesis) {

      try {

        synthesis.cancel();

      } catch (error) {}

    }

    const companion = getCompanion();

    if (

      companion &&

      typeof companion.stop === "function"

    ) {

      companion.stop();

    }

    updateButton();

    setStatus(

      "AI 陪玩已停止",

      "#94a3b8"

    );

    emit(

      "mindspace:voice-stop",

      {}

    );

  }


  /***********************************************
   * 17｜取得語音系統狀態
   ***********************************************/

  function getStatus() {

    const voice = chooseVoice();

    return {

      version: CONFIG.VERSION,

      enabled: state.enabled,

      listening: state.listening,

      starting: state.starting,

      speaking: state.speaking,

      thinking: state.thinking,

      recognitionSupported:

        Boolean(Recognition),

      synthesisSupported:

        Boolean(synthesis),

      selectedVoice:

        voice ? voice.name : null,

      language: CONFIG.LANGUAGE,

      lastTranscript: state.lastTranscript,

      lastReply: state.lastReply,

      lastError: state.lastError,

      transcriptCount: state.transcriptCount,

      spokenCount: state.spokenCount,

      queuedSpeech: speechQueue.length

    };

  }


  /***********************************************
   * 18｜建立測試介面
   *
   * 後續正式展覽可隱藏此介面。
   ***********************************************/

  function createPanel() {

    if (panel) return;

    const style = document.createElement("style");

    style.textContent = `

      #mindspace-voice-panel {

        position: fixed;

        left: 18px;

        bottom: 18px;

        width: 310px;

        max-width: calc(100vw - 36px);

        box-sizing: border-box;

        z-index: 9999;

        padding: 16px;

        border: 1px solid rgba(255,255,255,.8);

        border-radius: 22px;

        background: rgba(255,255,255,.94);

        backdrop-filter: blur(16px);

        -webkit-backdrop-filter: blur(16px);

        box-shadow: 0 12px 40px rgba(0,0,0,.14);

        color: #334155;

        font-family: Arial, sans-serif;

        font-size: 13px;

      }

      #mindspace-voice-panel * {

        box-sizing: border-box;

      }

      #mindspace-voice-panel button {

        border: 0;

        cursor: pointer;

        font-size: 13px;

        font-weight: 600;

        border-radius: 12px;

        padding: 10px;

      }

      #mindspace-voice-panel input {

        width: 100%;

        min-width: 0;

        padding: 10px;

        border-radius: 10px;

        border: 1px solid #e2e8f0;

        background: white;

        color: #334155;

        font-size: 14px;

      }

      #mindspace-voice-panel .voice-box {

        background: #f1f5f9;

        border-radius: 12px;

        padding: 10px;

        margin-top: 8px;

        line-height: 1.6;

        overflow-wrap: anywhere;

      }

      #mindspace-voice-panel .voice-label {

        font-size: 11px;

        color: #64748b;

        margin-bottom: 4px;

      }

      #mindspace-voice-panel .voice-content {

        max-height: 110px;

        overflow-y: auto;

      }

    `;

    document.head.appendChild(style);

    panel = document.createElement("section");

    panel.id = "mindspace-voice-panel";

    panel.innerHTML = `

      <div style="
        display:flex;
        align-items:center;
        gap:9px;
        margin-bottom:12px;
      ">

        <span style="
          font-size:24px;
        ">✨</span>

        <div style="flex:1;">

          <div style="
            font-size:15px;
            font-weight:700;
          ">

            AI 陪玩姊姊

          </div>

          <div style="
            font-size:11px;
            color:#94a3b8;
          ">

            Mindspace Voice V1.0

          </div>

        </div>

        <button
          id="mindspace-voice-collapse"
          style="
            background:#f1f5f9;
            color:#64748b;
            padding:6px 10px;
          "
        >−</button>

      </div>

      <div id="mindspace-voice-body">

        <div style="
          display:flex;
          align-items:center;
          gap:8px;
          margin-bottom:12px;
        ">

          <span
            id="mindspace-voice-indicator"
            style="
              width:10px;
              height:10px;
              flex-shrink:0;
              border-radius:50%;
              background:#94a3b8;
            "
          ></span>

          <span id="mindspace-voice-status">

            等待啟動

          </span>

        </div>

        <button
          id="mindspace-voice-toggle"
          style="
            width:100%;
            color:white;
            background:#6366f1;
          "
        >

          啟動 AI 陪玩

        </button>

        <div class="voice-box">

          <div class="voice-label">

            兒童說的話

          </div>

          <div
            class="voice-content"
            id="mindspace-voice-transcript"
          >

            尚未收到語音

          </div>

        </div>

        <div
          class="voice-box"
          style="background:#eef2ff;"
        >

          <div class="voice-label">

            姊姊的回應

          </div>

          <div
            class="voice-content"
            id="mindspace-voice-reply"
          >

            等待陪玩開始

          </div>

        </div>

        <div style="
          display:flex;
          gap:6px;
          margin-top:10px;
        ">

          <input
            id="mindspace-voice-input"
            type="text"
            placeholder="文字測試（開發用）"
            autocomplete="off"
          >

          <button
            id="mindspace-voice-send"
            style="
              background:#e0e7ff;
              color:#4338ca;
              flex-shrink:0;
            "
          >

            送出

          </button>

        </div>

        <div style="
          margin-top:9px;
          font-size:10px;
          line-height:1.5;
          color:#94a3b8;
        ">

          語音辨識可能使用瀏覽器的雲端服務。
          自由想像文字將依需求交由 OpenAI 處理。

        </div>

      </div>

    `;

    document.body.appendChild(panel);

    statusEl = panel.querySelector(

      "#mindspace-voice-status"

    );

    indicator = panel.querySelector(

      "#mindspace-voice-indicator"

    );

    transcriptEl = panel.querySelector(

      "#mindspace-voice-transcript"

    );

    replyEl = panel.querySelector(

      "#mindspace-voice-reply"

    );

    toggleButton = panel.querySelector(

      "#mindspace-voice-toggle"

    );

    testInput = panel.querySelector(

      "#mindspace-voice-input"

    );

    toggleButton.addEventListener(

      "click",

      function() {

        if (state.enabled) {

          stop();

        } else {

          start();

        }

      }

    );

    function sendTest() {

      const value = testInput.value.trim();

      if (!value) return;

      if (!state.enabled) {

        setStatus(

          "請先啟動 AI 陪玩",

          "#f59e0b"

        );

        return;

      }

      if (

        state.speaking ||

        state.thinking

      ) {

        setStatus(

          "請等姊姊說完或完成理解",

          "#f59e0b"

        );

        return;

      }

      testInput.value = "";

      submitTranscript(

        value,

        "manual"

      ).catch(console.error);

    }

    panel.querySelector(

      "#mindspace-voice-send"

    ).addEventListener(

      "click",

      sendTest

    );

    testInput.addEventListener(

      "keydown",

      function(event) {

        if (event.key === "Enter") {

          event.preventDefault();

          sendTest();

        }

      }

    );

    const collapseButton =

      panel.querySelector(

        "#mindspace-voice-collapse"

      );

    const body = panel.querySelector(

      "#mindspace-voice-body"

    );

    let collapsed = false;

    collapseButton.addEventListener(

      "click",

      function() {

        collapsed = !collapsed;

        body.style.display =

          collapsed ? "none" : "block";

        collapseButton.textContent =

          collapsed ? "+" : "−";

      }

    );

  }


  /***********************************************
   * 19｜接收陪玩姊姊的回應
   ***********************************************/

  window.addEventListener(

    "mindspace:companion-reply",

    function(event) {

      if (

        !state.enabled ||

        !event.detail

      ) {

        return;

      }

      speak(event.detail.text);

    }

  );


  /***********************************************
   * 20｜陪玩模組停止
   ***********************************************/

  window.addEventListener(

    "mindspace:companion-stop",

    function() {

      if (state.enabled) {

        stop();

      }

    }

  );


  /***********************************************
   * 21｜管理員授權失效
   ***********************************************/

  window.addEventListener(

    "mindspace:spatial-ai-auth-changed",

    function(event) {

      if (

        event.detail &&

        event.detail.authorized === false

      ) {

        if (state.enabled) {

          stop();

        }

        setStatus(

          "請重新登入管理員",

          "#f59e0b"

        );

      }

    }

  );


  /***********************************************
   * 22｜離開網頁時停止麥克風
   ***********************************************/

  window.addEventListener(

    "pagehide",

    stop

  );

  document.addEventListener(

    "visibilitychange",

    function() {

      if (

        document.hidden &&

        state.enabled

      ) {

        stop();

        setStatus(

          "陪玩已暫停，返回後請重新啟動",

          "#94a3b8"

        );

      }

    }

  );


  /***********************************************
   * 23｜初始化
   ***********************************************/

  function init() {

    if (initialized) return;

    initialized = true;

    createPanel();

    if (synthesis) {

      synthesis.getVoices();

    }

    console.info(

      "[Mindspace Voice] V1.0 Ready",

      {

        recognitionSupported:

          Boolean(Recognition),

        synthesisSupported:

          Boolean(synthesis)

      }

    );

  }


  /***********************************************
   * 24｜公開功能
   ***********************************************/

  window.MindspaceSpatialVoice = {

    version: CONFIG.VERSION,

    init: init,

    start: start,

    stop: stop,

    speak: speak,

    submitTranscript: submitTranscript,

    getStatus: getStatus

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
