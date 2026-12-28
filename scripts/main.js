const MODULE_ID = "foundry-bluetooth-dice";
const FULFILLMENT_METHOD = "foundry-bluetooth-dice";
let CORE_DEFAULT_FULFILLMENT_METHOD = "";
const GODICE_API_URL = new URL("../godice.js", import.meta.url).href;

function registerFulfillmentMethod() {
  const fulfillment = CONFIG.Dice?.fulfillment;
  if (!fulfillment?.methods) return;
  CORE_DEFAULT_FULFILLMENT_METHOD ||= fulfillment.defaultMethod ?? "";
  fulfillment.methods[FULFILLMENT_METHOD] = {
    label: "GoDice Bluetooth",
    icon: "fas fa-dice-d20",
    interactive: false,
    handler: async (term, options = {}) => {
      const bridge = game.modules.get(MODULE_ID)?.api?.bridge;
      if (!bridge) return term.randomFace();
      return bridge.handleFulfillment(term, options);
    }
  };
  fulfillment.defaultMethod = game.settings.get(MODULE_ID, "nativeD20")
    ? FULFILLMENT_METHOD
    : CORE_DEFAULT_FULFILLMENT_METHOD;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"]/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;"
  })[character]);
}

function hexToRgb(hex) {
  const value = String(hex ?? "#00b4ff").replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(value)) return [0, 180, 255];
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

function registerSettings() {
  const settings = [
    ["initiativeBypass", { name: "Initiative bypass", hint: "When enabled, Foundry rolls initiative digitally instead of waiting for your GoDice.", scope: "client", config: true, type: Boolean, default: true }],
    ["nativeD20", { name: "Use GoDice for d20 rolls", hint: "When enabled and connected, normal d20 rolls request a physical GoDice result.", scope: "client", config: false, type: Boolean, default: true }],
    ["rollProfiles", { name: "GoDice dice effects", hint: "Configure GoDice effects in the Foundry Bluetooth D20 Configure window.", scope: "client", config: false, type: String, default: JSON.stringify({"rollRequest":{"animation":"blink","duration":800,"colors":["#0000ff"]},"confirmedRoll":{"animation":"pulse","duration":900,"colors":["#00ff00"]},"advantage":{"animation":"pulse","duration":900,"colors":["#0000ff","#ff00ff"]},"disadvantage":{"animation":"fade","duration":900,"colors":["#0000ff","#ffff00"]},"nat20":{"animation":"rainbow","duration":1000,"colors":["#ff00ff","#00ffff","#ffff00"]},"nat1":{"animation":"blink","duration":1000,"colors":["#ff0000"]}}) }]
  ];

  // Register visible settings first so a submenu registration issue cannot hide
  // the entire module category from Foundry's SettingsConfig sidebar.
  for (const [key, data] of settings) game.settings.register(MODULE_ID, key, data);

  registerFulfillmentMethod();

  try {
    game.settings.registerMenu(MODULE_ID, "controls", {
      name: "Foundry Bluetooth D20",
      label: "Configure",
      hint: "Connect your GoDice d20 and configure its roll effects.",
      icon: "fas fa-dice-d20",
      type: GoDiceSettingsApplication,
      restricted: false
    });
  } catch (error) {
    console.error(`[${MODULE_ID}] Settings submenu registration failed; visible module settings remain registered.`, error);
  }
}

class GoDiceSettingsApplication extends foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2) {
  static DEFAULT_OPTIONS = foundry.utils.mergeObject(super.DEFAULT_OPTIONS, {
    id: "foundry-bluetooth-d20-settings",
    window: {
      title: "Foundry Bluetooth D20",
      icon: "fas fa-dice-d20",
      resizable: true,
      minimizable: true
    },
    position: { width: 500, height: "auto" },
    classes: ["godice-settings-window"]
  });

  static PARTS = {
    main: { template: "modules/foundry-bluetooth-dice/templates/godice-settings.hbs" }
  };

  async _prepareContext(options) {
    const bridge = game.modules.get(MODULE_ID)?.api?.bridge;
    return {
      connected: Boolean(bridge?.connected),
      status: bridge?.connected ? "Connected" : "Disconnected",
      batteryLevel: bridge?.batteryLevel ?? null,
      batteryLabel: bridge?.batteryLevel == null ? "—" : `${bridge.batteryLevel}%`,
      initiativeBypass: Boolean(game.settings.get(MODULE_ID, "initiativeBypass"))
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const root = this.element;
    const bridge = game.modules.get(MODULE_ID)?.api?.bridge;

    root.querySelector("[data-godice-connect]")?.addEventListener("click", async event => {
      const button = event.currentTarget;
      if (button.disabled || bridge?.connecting) return;
      button.disabled = true;
      try { await bridge?.connect(); }
      finally { button.disabled = false; await this.render(); }
    });
    root.querySelector("[data-godice-disconnect]")?.addEventListener("click", async () => {
      await bridge?.disconnect();
      await this.render();
    });
    root.querySelector("#godice-initiative-bypass")?.addEventListener("change", async event => {
      const enabled = event.currentTarget.checked;
      await game.settings.set(MODULE_ID, "initiativeBypass", enabled);
      // Initiative bypass is read from the setting at roll time.
    });
    const effectSettings = root.querySelector("[data-godice-effect-settings]");
    if (effectSettings && bridge) {
      effectSettings.innerHTML = bridge.buildEffectEditorContent();
      bridge.activateEffectEditorListeners(effectSettings);
    }
  }
}

class FoundryBluetoothDice {
  constructor() {
    this.dice = null;
    this.apiLoaded = false;
    this.apiLoadPromise = null;
    this.connecting = false;
    this.status = "Disconnected";
    this.batteryLevel = null;
    this.lastRoll = null;

    this.rollQueue = [];
    this.activePhysicalRoll = null;
    this.ledAnimationTimer = null;
    this.confirmationPumpTimer = null;
    this.confirmationActive = false;
    this.criticalEffectActive = false;
    this.criticalEffectTimer = null;
    this.physicalRollStarted = false;
    this.ledResultTimeout = null;
  }

  get connected() {
    return Boolean(this.dice?.bluetoothDevice?.gatt?.connected);
  }

  async loadApi() {
    if (this.apiLoaded || typeof window.GoDice === "function") {
      this.apiLoaded = true;
      return true;
    }
    if (this.apiLoadPromise) return this.apiLoadPromise;
    this.apiLoadPromise = new Promise((resolve, reject) => {
      let script = document.querySelector('script[data-godice-api]');
      if (script && !window.GoDice) { script.remove(); script = null; }
      if (!script) {
        script = document.createElement("script");
        script.dataset.godiceApi = "true";
        script.src = GODICE_API_URL;
        script.async = true;
        document.head.appendChild(script);
      }
      let settled = false;
      const loaded = () => {
        if (settled) return;
        settled = true;
        this.apiLoaded = typeof window.GoDice === "function";
        this.apiLoadPromise = null;
        if (this.apiLoaded) resolve(true);
        else reject(new Error("GoDice API loaded, but GoDice class was not found."));
      };
      const failed = () => {
        if (settled) return;
        settled = true;
        this.apiLoadPromise = null;
        script.remove();
        reject(new Error("Could not load the GoDice JavaScript API. Check the module files and try Retry API."));
      };
      script.addEventListener("load", loaded, { once: true });
      script.addEventListener("error", failed, { once: true });
      if (typeof window.GoDice === "function") loaded();
    });
    return this.apiLoadPromise;
  }

  setStatus(message) {
    this.status = message;
    const statusText = this.connected ? "Connected" : "Disconnected";
    const settingsStatus = document.querySelector("#foundry-bluetooth-d20-settings [data-godice-status]");
    if (settingsStatus) settingsStatus.textContent = statusText;
    const battery = document.querySelector("#foundry-bluetooth-d20-settings [data-godice-battery]");
    if (battery) battery.textContent = this.batteryLevel == null ? "—" : `${this.batteryLevel}%`;
    this.updatePanel();
  }

  setResult(value, source = "stable") {
    this.lastRoll = Number(value);
    console.info(`[${MODULE_ID}] Physical GoDice roll (${source}): ${this.lastRoll}`);

    // A settled/movement callback alone is not a roll. Only accept free rolls
    // after the hardware emitted onRollStart; pending Foundry requests are explicit.
    if (!this.activePhysicalRoll && !this.physicalRollStarted) return;
    if (!this.activePhysicalRoll && !this.rollQueue.length && this.physicalRollStarted && Number.isInteger(this.lastRoll) && this.lastRoll >= 1 && this.lastRoll <= 20) {
      this.physicalRollStarted = false;
      this.createUnrequestedRollChat(this.lastRoll).catch(error => console.error("[foundry-bluetooth-dice] Could not post unrequested physical d20 roll:", error));
      this.setLedForConfirmation();
      this.setStatus("Roll captured: " + this.lastRoll);
    }

    if (this.activePhysicalRoll && Number.isInteger(this.lastRoll) && this.lastRoll >= 1 && this.lastRoll <= 20) {
      this.physicalRollStarted = false;
      const request = this.activePhysicalRoll;
      this.activePhysicalRoll = null;
      clearTimeout(request.timeout);
      request.fulfilled = true;
      if (request.context) {
        request.context.rolledCount = (Number(request.context.rolledCount) || 0) + 1;
      }
      request.resolve(this.lastRoll);
      this.deleteRollRequestMessage(request);
      // Confirm every accepted die. Critical effects may supersede this later.
      this.confirmationActive = false;
      const confirmationProfile = this.getRollProfiles().confirmedRoll;
      const confirmationDuration = Math.max(1000, Math.min(10000, Number(confirmationProfile?.duration) || 900), confirmationProfile?.animation === "pulse" ? 1360 : 0);
      this.applyRollEffect("confirmedRoll", { resultEffect: true });
      this.setStatus(source === "tilted" ? `Result registered (${this.lastRoll}); die settled tilted.` : `Result registered: ${this.lastRoll}`);
      clearTimeout(this.confirmationPumpTimer);
      this.confirmationPumpTimer = setTimeout(() => {
        this.confirmationActive = false;
      }, confirmationDuration);
      // Request the next physical die after feedback starts. Queue progression
      // never waits for the configured LED duration.
      this.pumpRollQueue();
    }
  }

  async connect() {
    if (this.connecting) return;
    if (!this.apiLoaded) {
      this.setStatus("API is still loading. Try again in a moment.");
      return;
    }
    if (this.connected) {
      this.setStatus("Already connected.");
      return;
    }

    this.connecting = true;
    this.dice = new window.GoDice();
    this.dice.setDieType(window.GoDice.diceTypes.D20);

    this.dice.onDiceConnected = (diceId) => {
      this.setStatus("Connected");
      this.setIdleLed();
      this.dice.getBatteryLevel();
      console.info(`[${MODULE_ID}] Connected GoDice device:`, diceId);
    };
    this.dice.onBatteryLevel = (_diceId, level) => {
      this.batteryLevel = Number(level);
      const battery = document.querySelector("#foundry-bluetooth-d20-settings [data-godice-battery]");
      if (battery) battery.textContent = `${this.batteryLevel}%`;
    };
    this.dice.onDiceDisconnected = () => {
      this.setStatus("Disconnected. Connect again to resume.");
      this.resolvePendingWithFallback("GoDice disconnected before the physical roll was received.");
    };
    this.dice.onRollStart = () => {
      this.physicalRollStarted = true;
      this.stopLedAnimation();
      this.setStatus(this.activePhysicalRoll ? "Rolling — waiting for the die to settle…" : "Rolling…");
      if (this.activePhysicalRoll) this.setLedForRollMode(this.activePhysicalRoll.context?.dieTerm);
    };
    this.dice.onStable = (_diceId, value) => {
      this.setResult(value);
    };
    this.dice.onFakeStable = (_diceId, value) => {
      this.lastRoll = Number(value);
      this.setStatus(`Movement detected (${value}); waiting for a confirmed roll.`);
    };
    this.dice.onTiltStable = (_diceId, _xyz, value) => {
      this.setResult(value, "tilted");
    };
    this.dice.onMoveStable = (_diceId, value) => {
      this.lastRoll = Number(value);
      this.setStatus(`Die moved (${value}); waiting for a confirmed roll.`);
    };

    this.setStatus("Choose your GoDice in the Bluetooth picker…");
    try {
      // Keep this call directly inside the button's click path for browser user-activation requirements.
      await this.dice.requestDevice();
    } catch (error) {
      console.error(`[${MODULE_ID}] Bluetooth connection failed:`, error);
      const message = error?.message || "Bluetooth connection failed or was cancelled.";
      this.setStatus(message);
      ui.notifications.error(`GoDice connection failed: ${message}`);
      this.dice = null;
    } finally {
      this.connecting = false;
    }
  }

  async disconnect() {
    this.stopLedAnimation();
    if (!this.dice) {
      this.setStatus("No die is connected.");
      return;
    }
    this.resolvePendingWithFallback("GoDice manually disconnected.");
    const dice = this.dice;
    try { await dice.setLed(null, null); }
    catch (error) { console.warn("[foundry-bluetooth-dice] LEDs-off write failed during disconnect:", error); }
    finally {
      try { dice.onDisconnectButtonClick(); }
      catch (error) { console.warn("[foundry-bluetooth-dice] Bluetooth cleanup issue:", error); }
      if (this.dice === dice) this.dice = null;
      this.physicalRollStarted = false;
      this.setStatus("Disconnected.");
    }
  }

  requestPhysicalD20(fallbackRoll, context = {}) {
    if (!this.connected) return Promise.resolve().then(() => fallbackRoll());
    return new Promise((resolve, reject) => {
      this.rollQueue.push({ resolve, reject, fallbackRoll, context });
      this.pumpRollQueue();
    });
  }

  async createUnrequestedRollChat(value) {
    try {
      // Build a deterministic native d20 roll; never evaluate a random face first.
      const roll = new Roll("1d20");
      roll.terms = roll.terms.map(term => {
        if (Number(term?.faces) !== 20) return term;
        // Foundry's parsed 1d20 may be a generic BasicDie. Recreate it as
        // dnd5e's D20Die so the native d20 chat card recognizes the result.
        const D20Die = CONFIG.Dice.D20Die;
        const evaluatedDie = term instanceof D20Die ? term : new D20Die({
          ...term,
          number: 1,
          faces: 20,
          method: term.method,
          options: { ...(term.options ?? {}) }
        });
        evaluatedDie.results = [{ result: value, active: true, discarded: false }];
        evaluatedDie._total = value;
        evaluatedDie._evaluated = true;
        evaluatedDie.__godiceUsedPhysical = true;
        evaluatedDie.options = { ...(evaluatedDie.options ?? {}), __godiceUsedPhysical: true };
        return evaluatedDie;
      });
      roll._total = value;
      roll._evaluated = true;
      await roll.toMessage({
        speaker: ChatMessage.getSpeaker({ user: game.user }),
        flavor: "GoDice d20"
      });
    } catch (error) {
      console.error(`[${MODULE_ID}] Could not create custom physical d20 chat roll:`, error);
      ChatMessage.create({
        content: `<div class="dice-roll"><div class="dice-flavor">GoDice d20</div><div class="dice-total">${value}</div></div>`,
        speaker: ChatMessage.getSpeaker({ user: game.user })
      });
    }
  }
  buildRollRequestContent(context = {}) {
    const expected = Number(context.rollCount) || 1;
    const completed = Number(context.rolledCount) || 0;
    const progress = expected > 1 ? ` (${completed}/${expected} rolled)` : "";
    const label = escapeHtml(String(context.label ?? "d20 roll").trim());
    return `
      <div class="godice-roll-request">
        <p><strong>Awaiting ${label}${progress}…</strong></p>
        <button type="button" class="godice-foundry-fallback" data-godice-fallback-roll>Foundry roll</button>
      </div>`;
  }

  async notifyPrivateRollRequest(request) {
    if (!game.user?.id || typeof ChatMessage?.create !== "function") return;
    const context = request.context ?? {};
    const content = this.buildRollRequestContent(context);
    try {
      if (context.chatMessageId) {
        const existing = game.messages?.get(context.chatMessageId);
        if (existing) {
          await existing.update({ content });
          request.chatMessageId = context.chatMessageId;
          return;
        }
        context.chatMessageId = null;
      }
      const message = await ChatMessage.create({
        content,
        whisper: [game.user.id],
        speaker: ChatMessage.getSpeaker({ user: game.user }),
        flags: { [MODULE_ID]: { physicalRollRequest: true } }
      });
      context.chatMessageId = message?.id ?? null;
      request.chatMessageId = context.chatMessageId;
      if (request.fulfilled) this.deleteRollRequestMessage(request);
    } catch (error) {
      console.warn(`[${MODULE_ID}] Could not create private roll-request message:`, error);
    }
  }

  async deleteRollRequestMessage(request) {
    const context = request?.context ?? {};
    const expected = Number(context.rollCount) || 1;
    const completed = Number(context.rolledCount) || 0;
    const id = request?.chatMessageId ?? context.chatMessageId;
    if (!id) return;
    if (completed < expected) {
      const message = game.messages?.get(id);
      if (message) {
        try { await message.update({ content: this.buildRollRequestContent(context) }); }
        catch (error) { console.warn(`[${MODULE_ID}] Could not update roll request progress:`, error); }
      }
      return;
    }
    request.chatMessageId = null;
    context.chatMessageId = null;
    try { await ChatMessage.deleteDocuments([id]); }
    catch (error) { console.warn(`[${MODULE_ID}] Could not remove completed roll request:`, error); }
  }

  handleRollRequestChatMessage(message, html) {
    if (message?.flags?.[MODULE_ID]?.physicalRollRequest) {
      const root = html[0] ?? html;
      root.querySelector("[data-godice-fallback-roll]")?.addEventListener("click", () => {
        this.useFoundryFallback();
      });
      return;
    }

    // The dnd5e roll is now evaluated and the kept/discarded state is known.
    // Only trigger nat effects for dice actually supplied by the physical die.
    // Natural 1/20 effects are handled once by createChatMessage, not on
    // every chat-card render. This hook only wires private-request buttons.
  }

  pumpRollQueue() {
    if (this.activePhysicalRoll || !this.rollQueue.length) {
      this.updatePanel();
      return;
    }
    if (!this.connected) {
      // A Bluetooth disconnect can race queue insertion. Resolve digitally.
      const pending = this.rollQueue.splice(0);
      for (const request of pending) {
        request.fulfilled = true;
        try { request.resolve(request.fallbackRoll()); }
        catch (error) { request.reject(error); }
      }
      this.updatePanel();
      return;
    }

    const request = this.rollQueue.shift();
    request.timeout = setTimeout(() => {
      if (this.activePhysicalRoll !== request) return;
      this.activePhysicalRoll = null;
      this.physicalRollStarted = false;
      request.fulfilled = true;
      if (request.context) request.context.rolledCount = (Number(request.context.rolledCount) || 0) + 1;
      this.deleteRollRequestMessage(request);
      try {
        request.resolve(request.fallbackRoll());
        this.setStatus("Physical roll timed out. Completed with Foundry digital dice.");
      } catch (error) {
        request.reject(error);
        this.setStatus(`Physical roll timed out; digital fallback failed: ${error.message}`);
      }
      this.pumpRollQueue();
    }, 120000);
    this.activePhysicalRoll = request;
    this.setStatus("Foundry is waiting: roll your physical d20.");
    this.notifyPrivateRollRequest(request);
    this.setLedForRollMode(request.context?.dieTerm);
    this.updatePanel();
  }

  resolvePendingWithFallback(reason) {
    const pending = [];
    if (this.activePhysicalRoll) {
      clearTimeout(this.activePhysicalRoll.timeout);
      this.activePhysicalRoll.fulfilled = true;
      pending.push(this.activePhysicalRoll);
      this.activePhysicalRoll = null;
    }
    pending.push(...this.rollQueue.splice(0));
    const requestContexts = new Set(pending.map(request => request.context).filter(Boolean));
    for (const context of requestContexts) {
      context.rolledCount = Number(context.rollCount) || 1;
      const associated = pending.find(request => request.context === context);
      if (associated) this.deleteRollRequestMessage(associated);
    }
    for (const request of pending) {
      try { request.resolve(request.fallbackRoll()); }
      catch (error) { request.reject(error); }
    }
    this.setStatus(`${reason} Using Foundry digital dice for pending rolls.`);
    this.updatePanel();
  }

  installInitiativeBypass() {
    const bridge = this;
    const markRoll = (roll) => {
      if (!game.settings.get(MODULE_ID, "initiativeBypass") || !roll?.terms) return roll;
      for (const term of roll.terms) {
        if (Number(term?.faces) === 20 || (typeof CONFIG.Dice?.D20Die === "function" && term instanceof CONFIG.Dice.D20Die) || term?.constructor?.name?.toLowerCase().includes("d20")) term.__godiceInitiativeBypass = true;
      }
      return roll;
    };
    for (const documentClass of [CONFIG.Actor?.documentClass, CONFIG.Combatant?.documentClass]) {
      const proto = documentClass?.prototype;
      if (!proto?.getInitiativeRoll || proto.__godiceInitiativeWrapped) continue;
      const original = proto.getInitiativeRoll;
      proto.getInitiativeRoll = function(...args) {
        const roll = original.apply(this, args);
        return markRoll(roll);
      };
      proto.__godiceInitiativeWrapped = true;
    }
  }

  handleFulfillment(term, options = {}) {
    if (term?.__godiceDigitalFallback || term?.options?.__godiceDigitalFallback ||
        term?.__godiceFulfillmentContext?.digitalFallback || term?.options?.__godiceFulfillmentContext?.digitalFallback ||
        term?.__godiceRollContext?.digitalFallback || term?.options?.__godiceRollContext?.digitalFallback) {
      return term.randomFace();
    }
    // "d" is the denomination for every ordinary die (d4, d6, d20, etc.);
    // only a term actually representing twenty faces may use the physical d20.
    if (!term || typeof term.randomFace !== "function") return 1;
    const isD20 = Number(term.faces) === 20 || term.constructor?.name?.toLowerCase().includes("d20");
    const nativeEnabled = Boolean(game.settings.get(MODULE_ID, "nativeD20"));
    if (!isD20 || !nativeEnabled || !this.connected || term.__godiceInitiativeBypass ||
        options.maximize || options.minimize) {
      return term.randomFace();
    }

    const mode = Number(options.advantageMode ?? term.options?.advantageMode ?? 0);
    const isAdv = mode === 1;
    const isDis = mode === -1;
    const persistedProfile = term.options?.__godiceRollProfile;
    const profile = isAdv ? "advantage" : isDis ? "disadvantage" :
      (term.__godiceRollProfile ?? persistedProfile ?? this.detectRollProfile(term));
    const baseContext = term.__godiceRollContext ?? term.options?.__godiceRollContext ?? {
      label: this.profileLabel(profile),
      rollCount: Math.max(1, Number(term.number) || 1)
    };
    let context = term.__godiceFulfillmentContext;
    if (!context) {
      const label = String(baseContext.label ?? "d20 roll").trim();
      context = term.__godiceFulfillmentContext = {
        ...baseContext,
        label: isAdv ? (label.toLowerCase().includes("advantage") ? label : label + " with advantage") :
          isDis ? (label.toLowerCase().includes("disadvantage") ? label : label + " with disadvantage") : label,
        rollCount: Math.max(1, Number(term.number) || Number(baseContext.rollCount) || 1),
        rolledCount: Number(baseContext.rolledCount) || 0,
        chatMessageId: baseContext.chatMessageId ?? null,
        dieTerm: term,
        mode: isAdv ? "advantage" : isDis ? "disadvantage" : null
      };
    }
    this.applyRollEffect(isAdv ? "advantage" : isDis ? "disadvantage" : "rollRequest");
    return this.requestPhysicalD20(() => term.randomFace(), context).then(value => {
      term.__godiceUsedPhysical = true;
      term.options = { ...(term.options ?? {}), __godiceUsedPhysical: true };
      return value;
    });
  }

  useFoundryFallback() {
    const first = this.activePhysicalRoll;
    if (!first?.fallbackRoll) {
      this.setStatus("Backup is available while Foundry is waiting for a physical roll.");
      return;
    }
    const context = first.context;
    if (context) context.digitalFallback = true;
    const dieTerm = context?.dieTerm;
    if (dieTerm) {
      dieTerm.__godiceDigitalFallback = true;
      dieTerm.options = { ...(dieTerm.options ?? {}), __godiceDigitalFallback: true };
    }
    const queued = this.rollQueue.splice(0);
    const remaining = [first, ...queued.filter(request => request.context === context)];
    this.rollQueue.push(...queued.filter(request => request.context !== context));
    for (const request of remaining) {
      clearTimeout(request.timeout);
      request.fulfilled = true;
    }
    this.activePhysicalRoll = null;
    this.physicalRollStarted = false;
    if (context) context.rolledCount = Number(context.rollCount) || remaining.length;
    this.deleteRollRequestMessage(first);
    this.setStatus("Using Foundry's digital dice for all remaining dice.");
    for (const request of remaining) {
      try { request.resolve(request.fallbackRoll()); }
      catch (error) { request.reject(error); this.setStatus(`Backup roll failed: ${error.message}`); }
    }
    // Foundry fallback is digital; do not replay the previous physical result effect.
    this.pumpRollQueue();
  }

  getRollProfiles() {
    const defaults = {
      rollRequest: { animation: "blink", duration: 800, colors: ["#0000ff"] },
      confirmedRoll: { animation: "pulse", duration: 900, colors: ["#00ff00"] },
      disadvantage: { animation: "fade", duration: 900, colors: ["#0000ff", "#ffff00"] },
      advantage: { animation: "pulse", duration: 900, colors: ["#0000ff", "#ff00ff"] },
      nat20: { animation: "rainbow", duration: 1000, colors: ["#ff00ff", "#00ffff", "#ffff00"] },
      nat1: { animation: "blink", duration: 1000, colors: ["#ff0000"] }
    };
    let stored = {};
    try { stored = JSON.parse(game.settings.get(MODULE_ID, "rollProfiles")) ?? {}; }
    catch { /* fall back to the defaults below */ }
    return {
      rollRequest: stored.rollRequest ?? stored.requestedRoll ?? defaults.rollRequest,
      confirmedRoll: stored.confirmedRoll ?? defaults.confirmedRoll,
      disadvantage: stored.disadvantage ?? defaults.disadvantage,
      advantage: stored.advantage ?? defaults.advantage,
      nat20: stored.nat20 ?? defaults.nat20,
      nat1: stored.nat1 ?? defaults.nat1
    };
  }

  profileLabel(profile) {
    const labels = {
      attack: "attack roll", abilityCheck: "ability check", savingThrow: "saving throw",
      skillCheck: "skill check", perception: "perception check", initiative: "initiative roll",
      deathSave: "death save", advantage: "roll with advantage", disadvantage: "roll with disadvantage",
      nat20: "natural 20", nat1: "natural 1", requestedRoll: "d20 roll"
    };
    return labels[profile] ?? "d20 roll";
  }

  detectRollProfile(die) {
    if (die?.__godiceInitiativeBypass) return "initiative";
    const mode = Number(die?.options?.advantageMode ?? 0);
    if (mode === 1) return "advantage";
    if (mode === -1) return "disadvantage";
    const mods = Array.isArray(die?.modifiers) ? die.modifiers : [];
    if (Number(die?.number) >= 2 && mods.some(mod => /^(kh|adv)/i.test(mod))) return "advantage";
    if (Number(die?.number) >= 2 && mods.some(mod => /^(kl|dis)/i.test(mod))) return "disadvantage";
    if (die?.__godiceRollProfile) return die.__godiceRollProfile;
    const opts = die?.options ?? {};
    const hint = String(opts.rollType ?? opts.type ?? opts.label ?? "").toLowerCase();
    if (hint.includes("attack")) return "attack";
    if (hint.includes("perception")) return "perception";
    if (hint.includes("save")) return "savingThrow";
    if (hint.includes("initiative")) return "initiative";
    if (hint.includes("death")) return "deathSave";
    if (hint.includes("skill")) return "skillCheck";
    if (hint.includes("ability")) return "abilityCheck";
    return "requestedRoll";
  }

  installDnd5eRollContextHooks() {
    if (this.dnd5eRollContextHooksInstalled || game.system.id !== "dnd5e") return;
    this.dnd5eRollContextHooksInstalled = true;

    const actorNameFor = (profile, config) => profile === "attack"
      ? config?.actor?.name ?? config?.subject?.actor?.name ?? config?.actorName ?? "Character"
      : config?.actor?.name ?? config?.subject?.name ?? config?.subject?.actor?.name ?? config?.actorName ?? "Character";
    const itemNameFor = config => config?.subject?.item?.name ?? config?.item?.name ?? config?.itemName ?? config?.subject?.name;
    const skillNameFor = config => {
      const skillId = String(config?.skillId ?? config?.skill ?? config?.ability ?? "").toLowerCase();
      const skill = CONFIG.DND5E?.skills?.[skillId];
      return skill?.label ?? config?.skillName ?? config?.skillLabel ?? (skillId === "prc" ? "Perception" : skillId || "Skill");
    };
    const abilityNameFor = config => {
      const abilityId = String(config?.ability ?? config?.abilityId ?? "").toLowerCase();
      return CONFIG.DND5E?.abilities?.[abilityId]?.label ?? config?.abilityName ?? (abilityId ? abilityId.toUpperCase() : "Ability");
    };
    const markConfig = (profile, config, actorArg = null, subjectArg = null) => {
      if (!config || typeof config !== "object") return;
      config.__godiceRollProfile = profile;
      // dnd5e process configs can have actor/subject in different positions
      // depending on whether this is an actor roll or an activity roll.
      const subject = config.subject ?? subjectArg ?? null;
      const actor = config.actor ?? actorArg ?? subject?.actor ?? (profile !== "attack" ? subject : null);
      const actorName = actor?.name ?? actorNameFor(profile, config);
      const itemName = itemNameFor(config) ?? subject?.name;
      const skillId = String(config.skillId ?? config.skill ?? config.ability ?? "").toLowerCase();
      const abilityId = String(config.ability ?? config.abilityId ?? "").toLowerCase();
      const detail = profile === "perception" || profile === "skillCheck" ? `${skillNameFor(config)} check` :
        profile === "savingThrow" ? `${abilityNameFor(config)} saving throw` :
        profile === "abilityCheck" ? `${abilityNameFor(config)} ability check` :
        profile === "deathSave" ? "death save" : profile === "attack" ? "attack roll" : profile;
      const label = profile === "attack" && itemName
        ? `${actorName} ${itemName} attack roll`
        : `${actorName} ${detail}`;
      config.__godiceRollContext = {
        label,
        rollCount: Number(config.roll?.number ?? config.number ?? (config.advantageMode ? 2 : config.advantage ? 2 : 1)) || 1
      };
    };

    Hooks.on("dnd5e.preRollAttack", (config, dialog) => markConfig("attack", config, dialog?.actor));
    Hooks.on("dnd5e.preRollAbilityCheck", (config, dialog) => {
      if (config?.__godiceRollProfile === "perception" || config?.__godiceRollProfile === "skillCheck") return;
      markConfig("abilityCheck", config, dialog?.actor);
    });
    Hooks.on("dnd5e.preRollSavingThrow", (config, dialog) => markConfig("savingThrow", config, dialog?.actor));
    Hooks.on("dnd5e.preRollSkill", (config, dialog) => {
      const skillId = String(config?.skillId ?? config?.skill ?? config?.ability ?? dialog?.skillId ?? "").toLowerCase();
      markConfig(skillId === "prc" || skillId.includes("perception") ? "perception" : "skillCheck", config, dialog?.actor);
    });
    Hooks.on("dnd5e.preRollDeathSave", (config, dialog) => markConfig("deathSave", config, dialog?.actor));
    Hooks.on("dnd5e.preRoll", (config, dialog, message) => {
      // General pre-roll hook captures process metadata when a specialized hook
      // did not populate it or specialized hook shape varies by dnd5e roll type.
      if (config?.__godiceRollContext) return;
      const subject = config?.subject ?? message?.subject ?? null;
      const actor = config?.actor ?? dialog?.actor ?? subject?.actor ?? subject;
      const label = subject?.name && subject !== actor
        ? `${actor?.name ?? "Character"} ${subject.name} attack roll`
        : `${actor?.name ?? "Character"} ${config?.label ?? "d20 roll"}`;
      config.__godiceRollContext = {
        label,
        rollCount: Number(config?.roll?.number ?? config?.number ?? (Number(config?.advantageMode) ? 2 : 1)) || 1
      };
    });
    Hooks.on("dnd5e.preRollInitiative", (actorArg, roll) => {
      const bypass = game.settings.get(MODULE_ID, "initiativeBypass");
      const actorName = actorArg?.name ?? roll?.actor?.name ?? roll?.subject?.name ?? roll?.combatant?.name ?? "Character";
      const context = { label: `${actorName} initiative roll`, rollCount: Math.max(1, Number(roll?.number) || 1) };
      if (roll?.terms) for (const term of roll.terms) {
        if (Number(term?.faces) !== 20 && !(term instanceof CONFIG.Dice.D20Die) && !term?.constructor?.name?.toLowerCase().includes("d20")) continue;
        term.__godiceInitiativeBypass = bypass;
        term.__godiceRollProfile = "initiative";
        term.__godiceRollContext = { ...context, rollCount: Math.max(context.rollCount, Number(term.number) || 1) };
        term.options = {
          ...(term.options ?? {}),
          __godiceInitiativeBypass: bypass,
          __godiceRollProfile: "initiative",
          __godiceRollContext: { ...term.__godiceRollContext }
        };
      }
    });

    // dnd5e emits this after constructing roll terms and before evaluating them.
    // Carry the category directly on each die instance (not shared global state),
    // so overlapping rolls cannot accidentally borrow one another's LED profile.
    Hooks.on("dnd5e.postRollConfiguration", (rolls, config = {}) => {
      if (!Array.isArray(rolls)) return;

      // dnd5e 6.x can rebuild its process configuration between preRoll hooks
      // and this hook. If our custom marker did not survive that rebuild,
      // recover the roll identity from the live configuration fields here.
      let profile = config.__godiceRollProfile;
      const skillId = String(config.skillId ?? config.skill ?? "").toLowerCase();
      const abilityId = String(config.abilityId ?? config.ability ?? "").toLowerCase();
      const rollHint = String(config.rollType ?? config.type ?? config.label ?? config.title ?? "").toLowerCase();
      if (!profile) {
        if (skillId) profile = skillId === "prc" || skillId.includes("perception") ? "perception" : "skillCheck";
        else if (rollHint.includes("attack") || config.subject?.attack) profile = "attack";
        else if (rollHint.includes("death")) profile = "deathSave";
        else if (rollHint.includes("save") || config.isSave === true) profile = "savingThrow";
        else if (abilityId && (rollHint.includes("check") || rollHint.includes("test"))) profile = "abilityCheck";
        else if (abilityId && config.subject === config.actor) profile = "savingThrow";
        else if (config.subject?.name && config.actor?.name && config.subject !== config.actor) profile = "attack";
      }

      const subject = config.subject ?? null;
      const actor = config.actor ?? subject?.actor ?? (subject?.name && subject !== config.actor ? subject : null);
      const actorName = actor?.name ?? "Character";
      let detail = profile ? this.profileLabel(profile) : String(config.label ?? config.title ?? "d20 roll").trim();
      if (profile === "perception" || profile === "skillCheck") {
        const id = skillId || (profile === "perception" ? "prc" : "");
        detail = `${CONFIG.DND5E?.skills?.[id]?.label ?? config.skillName ?? (id === "prc" ? "Perception" : id || "Skill")} check`;
      } else if (profile === "savingThrow" || profile === "abilityCheck") {
        const ability = CONFIG.DND5E?.abilities?.[abilityId]?.label ?? config.abilityName ?? (abilityId ? abilityId.toUpperCase() : "Ability");
        detail = profile === "savingThrow" ? `${ability} saving throw` : `${ability} ability check`;
      } else if (profile === "attack" && (subject?.item?.name ?? config.item?.name ?? subject?.name)) {
        detail = `${subject?.item?.name ?? config.item?.name ?? subject.name} attack roll`;
      }
      const context = config.__godiceRollContext ?? {
        label: `${actorName} ${detail}`,
        rollCount: Number(config.roll?.number ?? config.number ?? 1) || 1
      };

      for (const roll of rolls) {
        for (const term of roll?.terms ?? []) {
          if (Number(term?.faces) === 20 || term instanceof CONFIG.Dice.D20Die || term?.constructor?.name?.toLowerCase().includes("d20")) {
            const termContext = {
              ...context,
              rollCount: Math.max(Number(context.rollCount) || 1, Number(term.number) || 1)
            };
            if (profile) term.__godiceRollProfile = profile;
            term.__godiceRollContext = termContext;

            // Roll terms can be cloned/reconstructed between dnd5e's
            // post-configuration hook and the fulfillment handler. Persist the
            // custom routing metadata in the term options as well as on the
            // live instance so it survives those copies.
            term.options = {
              ...(term.options ?? {}),
              ...(profile ? { __godiceRollProfile: profile } : {}),
              __godiceRollContext: { ...termContext }
            };
          }
        }
      }
    });
  }
  stopLedAnimation() {
    if (this.ledAnimationTimer) clearInterval(this.ledAnimationTimer);
    if (this.ledResultTimeout) clearTimeout(this.ledResultTimeout);
    if (this.confirmationPumpTimer) clearTimeout(this.confirmationPumpTimer);
    if (this.criticalEffectTimer) clearTimeout(this.criticalEffectTimer);
    this.ledAnimationTimer = null;
    this.ledResultTimeout = null;
    this.confirmationPumpTimer = null;
    this.criticalEffectTimer = null;
    this.confirmationActive = false;
    this.criticalEffectActive = false;
  }

  applyRollEffect(profileKey, { resultEffect = false } = {}) {
    if (!this.dice) return;
    this.stopLedAnimation();
    const profiles = this.getRollProfiles();
    const profile = profiles[profileKey] ?? profiles.rollRequest;
    const colors = (profile?.colors ?? []).slice(0, 7).map(hexToRgb);
    if (!colors.length) colors.push([0, 180, 255]);
    const animation = profile?.animation ?? "none";
    const duration = Math.max(100, Math.min(10000, Number(profile?.duration) || 800));
    let resultDisplayDuration = Math.max(1000, duration);
    const c1 = colors[0] ?? [0, 180, 255];
    const c2 = colors[1] ?? c1;
    const setPair = (a, b = a) => this.dice?.setLed(a, b);
    if (animation === "none") setPair(c1, c2);
    else if (animation === "blink" || animation === "pulse") {
      // Reissue the hardware pulse periodically so the selected effect loops
      // throughout the pending roll instead of stopping after one firmware burst.
      const on = animation === "blink" ? 12 : 24;
      const off = animation === "blink" ? 8 : 18;
      // A hardware pulse burst is three pulses. Let the whole burst finish
      // before changing colors or terminating a result effect.
      const burstDuration = (on + off) * 10 * 3;
      const cycle = burstDuration + 100;
      if (resultEffect) resultDisplayDuration = Math.max(resultDisplayDuration, duration);
      let colorIndex = 0;
      const pulse = () => {
        if (!this.connected || !this.dice) { this.stopLedAnimation(); return; }
        this.dice.pulseLed(3, on, off, colors[colorIndex % colors.length]);
        colorIndex += 1;
      };
      pulse();
      this.ledAnimationTimer = setInterval(pulse, cycle);
    } else if (animation === "fade") {
      // Interpolate RGB values between each selected palette color in software.
      const startedAt = Date.now();
      const tickMs = 50;
      const blend = (a, b, t) => a.map((channel, i) => Math.round(channel + (b[i] - channel) * t));
      const tick = () => {
        if (!this.connected || !this.dice) { this.stopLedAnimation(); return; }
        // Skip frames while a GATT write is still pending; elapsed time keeps the fade phase accurate.
        if (this.dice.bluetoothWritePending) return;
        const phase = ((Date.now() - startedAt) / duration) % colors.length;
        const segment = Math.floor(phase);
        const next = (segment + 1) % colors.length;
        const t = phase % 1;
        const rgb = blend(colors[segment], colors[next], t);
        setPair(rgb, rgb);
      };
      tick();
      this.ledAnimationTimer = setInterval(tick, tickMs);
    } else if (animation === "rainbow") {
      // Rainbow/cycle is explicit; a multi-color palette must not silently
      // override a user-selected blink, pulse, fade, or none animation.
      let index = 0;
      setPair(colors[0]);
      this.ledAnimationTimer = setInterval(() => {
        if (!this.connected || !this.dice) { this.stopLedAnimation(); return; }
        index = (index + 1) % colors.length;
        setPair(colors[index]);
      }, Math.max(100, Math.min(1000, Math.round(duration / colors.length))));
    } else setPair(c1, c2);

    if (resultEffect) {
      this.ledResultTimeout = setTimeout(() => {
        this.stopLedAnimation();
        if (this.activePhysicalRoll) this.setLedForRollMode(this.activePhysicalRoll.context?.dieTerm);
        else this.setIdleLed();
      }, resultDisplayDuration);
    }
  }

  setLedForRollMode(die) {
    const detected = this.detectRollProfile(die);
    const profile = detected === "advantage" || detected === "disadvantage" ? detected : "rollRequest";
    this.applyRollEffect(profile);
  }

  setLedForConfirmation() {
    this.applyRollEffect("confirmedRoll", { resultEffect: true });
  }

  setLedForResult(value) {
    if (!this.dice || !Number.isInteger(value)) return;
    if (value !== 20 && value !== 1) {
      this.setLedForConfirmation();
      return;
    }

    clearTimeout(this.confirmationPumpTimer);
    this.confirmationActive = false;
    clearTimeout(this.criticalEffectTimer);
    this.criticalEffectActive = true;
    const profileKey = value === 20 ? "nat20" : "nat1";
    const profile = this.getRollProfiles()[profileKey];
    const duration = Math.max(1000, Math.min(10000, Number(profile?.duration) || 1000), profile?.animation === "pulse" ? 1360 : 0);
    this.applyRollEffect(profileKey, { resultEffect: true });
    this.criticalEffectTimer = setTimeout(() => {
      this.criticalEffectActive = false;
      this.pumpRollQueue();
    }, duration);
  }

  setIdleLed() {
    if (!this.dice) return;
    const profile = this.getRollProfiles().rollRequest ?? {};
    const colors = (profile.colors ?? ["#0000ff"]).slice(0, 2).map(hexToRgb);
    const first = colors[0] ?? [0, 0, 255];
    const second = colors[1] ?? first;
    this.dice.setLed(first, second);
  }

  updatePanel() {
    const root = document.querySelector("#foundry-bluetooth-d20-settings");
    if (!root) return;
    const connect = root.querySelector("[data-godice-connect]");
    const disconnect = root.querySelector("[data-godice-disconnect]");
    if (connect) connect.disabled = !this.apiLoaded || this.connected || this.connecting;
    if (disconnect) disconnect.disabled = !this.connected;
    const status = root.querySelector("[data-godice-status]");
    if (status) status.textContent = this.connected ? "Connected" : "Disconnected";
    const battery = root.querySelector("[data-godice-battery]");
    if (battery) battery.textContent = this.batteryLevel == null ? "—" : `${this.batteryLevel}%`;
  }
  buildEffectEditorContent() {
    const profiles = this.getRollProfiles();
    const editor = document.createElement("div");
    editor.dataset.godiceEditor = "true";
    editor.className = "godice-editor";
    const profileNames = {
      rollRequest:"Roll Request", confirmedRoll:"Confirmed Roll",
      disadvantage:"Disadvantage", advantage:"Advantage", nat20:"Natural 20", nat1:"Natural 1"
    };
    editor.innerHTML = `
      <div class="godice-editor-head"><strong>Roll Effect Settings</strong></div>
      <label>Effect<select data-profile>${Object.entries(profileNames).map(([key,label]) => `<option value="${key}">${label}</option>`).join("")}</select></label>
      <label>Color Animation<select data-animation><option value="none">None</option><option value="blink">Blink</option><option value="fade">Fade</option><option value="pulse">Pulse</option><option value="rainbow">Rainbow / Cycle</option></select></label>
      <label>Transition duration <input type="range" min="100" max="5000" step="100" data-duration><span data-duration-label></span></label>
      <div data-color-list></div>
      <div class="godice-actions"><button type="button" data-color-add>Add Color</button><button type="button" data-editor-save>Save</button></div>
      <small>Choose from the eight GoDice LED colors. Up to seven colors per profile.</small>
    `;
    return editor.outerHTML;
  }

  activateEffectEditorListeners(root) {
    const editor = root.querySelector("[data-godice-editor]") ?? root;
    const profiles = this.getRollProfiles();
    const profileSelect=editor.querySelector("[data-profile]"), anim=editor.querySelector("[data-animation]"), dur=editor.querySelector("[data-duration]"), list=editor.querySelector("[data-color-list]");
    const profileNames = {
      rollRequest:"Roll Request", confirmedRoll:"Confirmed Roll",
      disadvantage:"Disadvantage", advantage:"Advantage", nat20:"Natural 20", nat1:"Natural 1"
    };
    const palette = [["Red","#ff0000"],["Green","#00ff00"],["Blue","#0000ff"],["Cyan","#00ffff"],["Pink","#ff00ff"],["Yellow","#ffff00"],["Orange","#ff5000"],["Purple","#8c00ff"]];
    let colors=[];
    const renderColors=()=>{
      list.innerHTML="";
      colors.forEach((color,index)=>{
        const row=document.createElement("div"); row.className="godice-color-row";
        row.innerHTML=`<label>Color ${index+1}<select data-color-index="${index}">${palette.map(([name,hex])=>`<option value="${hex}" ${hex.toLowerCase()===String(color).toLowerCase()?"selected":""}>${name}</option>`).join("")}</select></label><button type="button" data-color-remove="${index}" title="Remove color" ${colors.length===1?"disabled":""}>×</button>`;
        list.appendChild(row);
      });
      list.querySelectorAll("select[data-color-index]").forEach(input=>input.addEventListener("change",e=>{colors[Number(e.target.dataset.colorIndex)]=e.target.value;}));
      list.querySelectorAll("[data-color-remove]").forEach(button=>button.addEventListener("click",e=>{colors.splice(Number(e.currentTarget.dataset.colorRemove),1);renderColors();}));
      editor.querySelector("[data-color-add]").disabled=colors.length>=7;
    };
    const loadProfile=()=>{
      const profile=profiles[profileSelect.value]??{animation:"none",duration:800,colors:["#00b4ff"]};
      anim.value=profile.animation??"none";dur.value=profile.duration??800;
      editor.querySelector("[data-duration-label]").textContent=`${dur.value} ms`;
      colors=(profile.colors??["#ff0000"]).slice(0,7).map(color=>{
        const rgb=hexToRgb(color);
        return palette.reduce((best,[name,hex])=>{
          const candidate=hexToRgb(hex);
          const distance=rgb.reduce((sum,channel,i)=>sum+Math.pow(channel-candidate[i],2),0);
          return distance<best.distance?{hex,distance}:best;
        },{hex:"#ff0000",distance:Infinity}).hex;
      }); if(!colors.length)colors=["#ff0000"]; renderColors();
    };
    profileSelect.addEventListener("change",loadProfile);
    anim.addEventListener("change",()=>{});
    dur.addEventListener("input",()=>editor.querySelector("[data-duration-label]").textContent=`${dur.value} ms`);
    editor.querySelector("[data-color-add]").addEventListener("click",()=>{if(colors.length<7){colors.push("#ff0000");renderColors();}});
    editor.querySelector("[data-editor-save]").addEventListener("click",async()=>{
      profiles[profileSelect.value]={animation:anim.value,duration:Number(dur.value),colors:[...colors]};
      await game.settings.set(MODULE_ID,"rollProfiles",JSON.stringify(profiles));
      ui.notifications.info(`Saved ${profileNames[profileSelect.value]} GoDice effect.`);
    });

    loadProfile();
  }


}

Hooks.once("init", registerSettings);

Hooks.once("ready", async () => {
  if (!game.modules.get(MODULE_ID)?.active) return;

  const bridge = new FoundryBluetoothDice();
  game.modules.get(MODULE_ID).api = {
    bridge,
    openPanel: () => new GoDiceSettingsApplication().render(true),
    connect: () => bridge.connect(),
    disconnect: () => bridge.disconnect(),
    getLastRoll: () => bridge.lastRoll,
    getPendingRollCount: () => bridge.rollQueue.length + (bridge.activePhysicalRoll ? 1 : 0),
    setInitiativeBypass: async (enabled) => { await game.settings.set(MODULE_ID, "initiativeBypass", Boolean(enabled)); bridge.updatePanel(); },
    setNativeD20Enabled: async (enabled) => {
      const isEnabled = Boolean(enabled);
      await game.settings.set(MODULE_ID, "nativeD20", isEnabled);
      if (CONFIG.Dice?.fulfillment) {
        if (isEnabled) CONFIG.Dice.fulfillment.defaultMethod = FULFILLMENT_METHOD;
        else if (CORE_DEFAULT_FULFILLMENT_METHOD) CONFIG.Dice.fulfillment.defaultMethod = CORE_DEFAULT_FULFILLMENT_METHOD;
      }
      bridge.updatePanel();
    }
  };

  Hooks.on("renderChatMessageHTML", (message, html) => bridge.handleRollRequestChatMessage(message, html));
  Hooks.on("createChatMessage", message => {
    // Foundry v14 may expose author as either the User document or its id.
    const authorId = message?.author?.id ?? message?.user?.id ?? message?.user;
    if (authorId !== game.user.id) return;
    const rolls = Array.isArray(message.rolls) ? message.rolls : [];
    for (const roll of rolls) {
      for (const term of roll?.terms ?? []) {
        if (!term?.__godiceUsedPhysical && !term?.options?.__godiceUsedPhysical &&
            !roll?.options?.__godiceUsedPhysical) continue;
        const kept = (term.results ?? []).filter(result => result.active && !result.discarded);
        for (const result of kept) {
          const face = Number(result.result);
          if (face === 20 || face === 1) bridge.setLedForResult(face);
        }
      }
    }
  });
  try {
    await bridge.loadApi();
    bridge.setStatus("API ready. Connect your GoDice d20.");
  } catch (error) {
    console.error(`[${MODULE_ID}] API load failed:`, error);
    bridge.setStatus("API load failed. Check internet access and console.");
  }

  if (game.system.id === "dnd5e") {
    bridge.installInitiativeBypass();
    // The fulfillment handler is registered during init; there is no bridge method by this name.
    bridge.installDnd5eRollContextHooks();
  }
});
