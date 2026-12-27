const MODULE_ID = "foundry-bluetooth-dice";
const GODICE_API_URL = new URL("../godice.js", import.meta.url).href;

function hexToRgb(hex) {
  const value = String(hex ?? "#00b4ff").replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(value)) return [0, 180, 255];
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

function registerSettings() {
  const settings = [
    ["initiativeBypass", { name: "Initiative bypass", hint: "When enabled, Foundry rolls initiative digitally instead of waiting for your GoDice.", scope: "client", config: true, type: Boolean, default: true }],
    ["nativeD20", { name: "Use GoDice for d20 rolls", hint: "When enabled and connected, normal d20 rolls request a physical GoDice result.", scope: "client", config: false, type: Boolean, default: true }],
    ["rollProfiles", { name: "GoDice roll effects", hint: "Open Configure GoDice from the Foundry Bluetooth D20 settings window.", scope: "client", config: false, type: String, default: JSON.stringify({"requestedRoll":{"animation":"blink","duration":800,"colors":["#00b4ff","#ffffff"]},"attack":{"animation":"blink","duration":800,"colors":["#ff3300","#ffcc00"]},"abilityCheck":{"animation":"fade","duration":1200,"colors":["#00dc64"]},"savingThrow":{"animation":"pulse","duration":900,"colors":["#0050ff"]},"skillCheck":{"animation":"fade","duration":1000,"colors":["#00dc64"]},"perception":{"animation":"pulse","duration":1000,"colors":["#ffff00","#00b4ff"]},"initiative":{"animation":"blink","duration":700,"colors":["#ff8c00"]},"deathSave":{"animation":"blink","duration":700,"colors":["#ff0000","#ffffff"]},"advantage":{"animation":"pulse","duration":900,"colors":["#0050ff"]},"disadvantage":{"animation":"blink","duration":900,"colors":["#ff8c00"]},"nat20":{"animation":"rainbow","duration":1000,"colors":["#ff00ff","#00ffff","#ffff00"]},"nat1":{"animation":"blink","duration":1000,"colors":["#ff0000","#ffffff"]}}) }]
  ];

  // Register visible settings first so a submenu registration issue cannot hide
  // the entire module category from Foundry's SettingsConfig sidebar.
  for (const [key, data] of settings) game.settings.register(MODULE_ID, key, data);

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
    position: { width: 380, height: "auto" },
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
      initiativeBypass: Boolean(game.settings.get(MODULE_ID, "initiativeBypass"))
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const root = this.element;
    const bridge = game.modules.get(MODULE_ID)?.api?.bridge;

    root.querySelector("[data-godice-connect]")?.addEventListener("click", async () => {
      await bridge?.connect();
      await this.render();
    });
    root.querySelector("[data-godice-disconnect]")?.addEventListener("click", async () => {
      bridge?.disconnect();
      await this.render();
    });
    root.querySelector("#godice-initiative-bypass")?.addEventListener("change", async event => {
      const enabled = event.currentTarget.checked;
      await game.settings.set(MODULE_ID, "initiativeBypass", enabled);
      if (bridge) bridge.bypassInitiative = enabled;
    });
    root.querySelector("[data-godice-configure]")?.addEventListener("click", () => bridge?.renderEffectEditor());
  }
}

class FoundryBluetoothDice {
  constructor() {
    this.dice = null;
    this.apiLoaded = false;
    this.apiLoadPromise = null;
    this.panel = null;
    this.status = "Disconnected";
    this.batteryLevel = null;
    this.requestContext = null;
    this.lastRoll = null;
    this.nativeD20Enabled = game.settings.get(MODULE_ID, "nativeD20");
    this.bypassInitiative = game.settings.get(MODULE_ID, "initiativeBypass");
    this.initiativeRollDepth = 0;
    this.rollQueue = [];
    this.activePhysicalRoll = null;
    this.originalD20Die = null;
    this.panelPosition = { left: 24, top: 120 };
    this.ledAnimationTimer = null;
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
      if (!script) {
        script = document.createElement("script");
        script.dataset.godiceApi = "true";
        script.src = GODICE_API_URL;
        script.async = true;
        document.head.appendChild(script);
      }
      const loaded = () => {
        this.apiLoaded = typeof window.GoDice === "function";
        this.apiLoadPromise = null;
        if (this.apiLoaded) resolve(true);
        else reject(new Error("GoDice API loaded, but GoDice class was not found."));
      };
      const failed = () => {
        this.apiLoadPromise = null;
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
    const statusEl = this.panel?.querySelector("[data-godice-status]");
    if (statusEl) statusEl.textContent = statusText;
    const settingsStatus = document.querySelector("#foundry-bluetooth-d20-settings [data-godice-status]");
    if (settingsStatus) settingsStatus.textContent = statusText;
    const battery = document.querySelector("#foundry-bluetooth-d20-settings [data-godice-battery]");
    if (battery) battery.textContent = this.batteryLevel == null ? "—" : `${this.batteryLevel}%`;
    this.updatePanel();
  }

  setResult(value, source = "stable") {
    this.lastRoll = Number(value);
    const resultEl = this.panel?.querySelector("[data-godice-result]");
    if (resultEl) resultEl.textContent = String(this.lastRoll);
    console.info(`[${MODULE_ID}] Physical GoDice roll (${source}): ${this.lastRoll}`);

    // A settled/movement callback alone is not a roll. Only accept free rolls
    // after the hardware emitted onRollStart; pending Foundry requests are explicit.
    if (!this.activePhysicalRoll && !this.physicalRollStarted) return;
    if (!this.activePhysicalRoll && this.physicalRollStarted && Number.isInteger(this.lastRoll) && this.lastRoll >= 1 && this.lastRoll <= 20) {
      this.physicalRollStarted = false;
      this.createUnrequestedRollChat(this.lastRoll);
      this.setLedForResult(this.lastRoll);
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
      this.setLedForResult(this.lastRoll);
      this.setStatus(source === "tilted" ? `Result registered (${this.lastRoll}); die settled tilted.` : `Result registered: ${this.lastRoll}`);
    }
  }

  async connect() {
    if (!this.apiLoaded) {
      this.setStatus("API is still loading. Try again in a moment.");
      return;
    }
    if (this.connected) {
      this.setStatus("Already connected.");
      return;
    }

    this.dice = new window.GoDice();
    this.dice.setDieType(window.GoDice.diceTypes.D20);

    this.dice.onDiceConnected = (diceId) => {
      this.setStatus("Connected");
      this.applyRollEffect("requestedRoll");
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
      this.setStatus(`Roll captured: ${value}`);
      this.pumpRollQueue();
    };
    this.dice.onFakeStable = (_diceId, value) => {
      this.lastRoll = Number(value);
      const resultEl = this.panel?.querySelector("[data-godice-result]");
      if (resultEl) resultEl.textContent = String(this.lastRoll);
      this.setStatus(`Movement detected (${value}); waiting for a confirmed roll.`);
    };
    this.dice.onTiltStable = (_diceId, _xyz, value) => {
      this.setResult(value, "tilted");
      this.setStatus(`Tilted settle reading accepted as Foundry roll: ${value}.`);
      this.setLedForResult(Number(value));
      this.pumpRollQueue();
    };
    this.dice.onMoveStable = (_diceId, value) => {
      this.lastRoll = Number(value);
      const resultEl = this.panel?.querySelector("[data-godice-result]");
      if (resultEl) resultEl.textContent = String(this.lastRoll);
      this.setStatus(`Die moved (${value}); waiting for a confirmed roll.`);
    };

    this.setStatus("Choose your GoDice in the Bluetooth picker…");
    try {
      // Keep this call directly inside the button's click path for browser user-activation requirements.
      await this.dice.requestDevice();
    } catch (error) {
      console.error(`[${MODULE_ID}] Bluetooth connection failed:`, error);
      this.setStatus(error?.message || "Bluetooth connection failed or was cancelled.");
      this.dice = null;
    }
  }

  disconnect() {
    this.stopLedAnimation();
    if (!this.dice) {
      this.setStatus("No die is connected.");
      return;
    }
    this.resolvePendingWithFallback("GoDice manually disconnected.");
    try {
      this.dice.setLed(null, null);
      this.dice.onDisconnectButtonClick();
    } catch (error) {
      console.warn(`[${MODULE_ID}] Disconnect issue:`, error);
    }
    this.dice = null;
    this.setStatus("Disconnected.");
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
        if (term instanceof CONFIG.Dice.D20Die || term?.constructor?.name?.includes("D20")) {
          term.results = [{ result: value, active: true, discarded: false }];
          term._evaluated = true;
        }
        return term;
      });
      roll._total = value;
      roll._evaluated = true;
      const content = await roll.render();
      await ChatMessage.create({
        roll, content,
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
    const label = context.label || "d20 roll";
    const expected = Number(context.rollCount) || 1;
    const completed = Number(context.rolledCount) || 0;
    const progress = expected > 1 ? ` (${completed}/${expected} rolled)` : "";
    return `
      <div class="godice-roll-request">
        <p><strong>Awaiting ${foundry.utils.escapeHTML(label)}${progress}…</strong></p>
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
    if (!message?.flags?.[MODULE_ID]?.physicalRollRequest) return;
    const root = html[0] ?? html;
    root.querySelector("[data-godice-fallback-roll]")?.addEventListener("click", () => {
      this.useFoundryFallback();
    });
  }

  pumpRollQueue() {
    if (this.activePhysicalRoll || !this.rollQueue.length) {
      this.updatePanel();
      return;
    }
    if (!this.connected) {
      this.rejectPendingRolls(new Error("GoDice is not connected."));
      return;
    }

    const request = this.rollQueue.shift();
    request.timeout = setTimeout(() => {
      if (this.activePhysicalRoll !== request) return;
      this.activePhysicalRoll = null;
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

  rejectPendingRolls(error) {
    if (this.activePhysicalRoll) {
      clearTimeout(this.activePhysicalRoll.timeout);
      this.activePhysicalRoll.reject(error);
      this.activePhysicalRoll = null;
    }
    for (const request of this.rollQueue.splice(0)) request.reject(error);
    this.updatePanel();
  }

  installInitiativeBypass() {
    const bridge = this;
    const markRoll = (roll) => {
      if (!bridge.bypassInitiative || !roll?.terms) return roll;
      for (const term of roll.terms) {
        if (term instanceof CONFIG.Dice.D20Die || term?.constructor?.name?.includes("D20")) term.__godiceInitiativeBypass = true;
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

  installNativeD20Integration() {
    const fulfillment = CONFIG.Dice?.fulfillment?.methods;
    if (!fulfillment) {
      console.warn(`[${MODULE_ID}] Foundry dice fulfillment API unavailable; integration not installed.`);
      return false;
    }
    const bridge = this;
    fulfillment.godice = {
      label: "GoDice Bluetooth",
      icon: "fas fa-dice-d20",
      interactive: false,
      handler: async (term, options = {}) => {
        if (!bridge.nativeD20Enabled || !bridge.connected || term.__godiceInitiativeBypass || options.maximize || options.minimize) {
          return term.randomFace();
        }
        bridge.setLedForRollMode(term);
        const mode = String(term.options?.advantageMode ?? "").toLowerCase();
        const isAdv = mode.includes("advantage") && !mode.includes("disadvantage");
        const isDis = mode.includes("disadvantage");
        const baseContext = term.__godiceRollContext ?? { label: bridge.profileLabel(bridge.detectRollProfile(term)) };
        const baseLabel = String(baseContext.label ?? "d20 roll").replace(/ with (?:Advantage|Disadvantage)$/i, "");
        const context = {
          ...baseContext,
          label: isAdv ? `${baseLabel} with Advantage` : isDis ? `${baseLabel} with Disadvantage` : baseLabel,
          rollCount: Math.max(1, Number(term.number) || 1),
          dieTerm: term,
          mode: isAdv ? "advantage" : isDis ? "disadvantage" : null
        };
        return bridge.requestPhysicalD20(() => term.randomFace(), context);
      }
    };
    this.originalD20Die = CONFIG.Dice.D20Die;
    console.info(`[${MODULE_ID}] Foundry dice fulfillment integration installed.`);
    this.updatePanel();
    return true;
  }

  useFoundryFallback() {
    const first = this.activePhysicalRoll;
    if (!first?.fallbackRoll) {
      this.setStatus("Backup is available while Foundry is waiting for a physical roll.");
      return;
    }
    const context = first.context;
    const queued = this.rollQueue.splice(0);
    const remaining = [first, ...queued.filter(request => request.context === context)];
    this.rollQueue.push(...queued.filter(request => request.context !== context));
    for (const request of remaining) {
      clearTimeout(request.timeout);
      request.fulfilled = true;
    }
    this.activePhysicalRoll = null;
    if (context) context.rolledCount = Number(context.rollCount) || remaining.length;
    this.deleteRollRequestMessage(first);
    this.setStatus("Using Foundry's digital dice for all remaining dice.");
    for (const request of remaining) {
      try { request.resolve(request.fallbackRoll()); }
      catch (error) { request.reject(error); this.setStatus(`Backup roll failed: ${error.message}`); }
    }
    this.setLedForResult(this.lastRoll);
    this.pumpRollQueue();
  }

  getRollProfiles() {
    try { return JSON.parse(game.settings.get(MODULE_ID, "rollProfiles")); }
    catch { return {"requestedRoll":{"animation":"blink","duration":800,"colors":["#00b4ff","#ffffff"]},"attack":{"animation":"blink","duration":800,"colors":["#ff3300","#ffcc00"]},"abilityCheck":{"animation":"fade","duration":1200,"colors":["#00dc64"]},"savingThrow":{"animation":"pulse","duration":900,"colors":["#0050ff"]},"skillCheck":{"animation":"fade","duration":1000,"colors":["#00dc64"]},"perception":{"animation":"pulse","duration":1000,"colors":["#ffff00","#00b4ff"]},"initiative":{"animation":"blink","duration":700,"colors":["#ff8c00"]},"deathSave":{"animation":"blink","duration":700,"colors":["#ff0000","#ffffff"]},"advantage":{"animation":"pulse","duration":900,"colors":["#0050ff"]},"disadvantage":{"animation":"blink","duration":900,"colors":["#ff8c00"]},"nat20":{"animation":"rainbow","duration":1000,"colors":["#ff00ff","#00ffff","#ffff00"]},"nat1":{"animation":"blink","duration":1000,"colors":["#ff0000","#ffffff"]}}; }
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
    const mode = String(die?.options?.advantageMode ?? "").toLowerCase();
    if (mode.includes("advantage") && !mode.includes("disadvantage")) return "advantage";
    if (mode.includes("disadvantage")) return "disadvantage";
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

    const actorNameFor = config => config?.subject?.actor?.name ?? config?.actor?.name ?? config?.actorName ?? "Character";
    const itemNameFor = config => config?.subject?.item?.name ?? config?.item?.name ?? config?.itemName;
    const skillNameFor = config => {
      const skillId = String(config?.skillId ?? config?.skill ?? config?.ability ?? "").toLowerCase();
      const skill = CONFIG.DND5E?.skills?.[skillId];
      return skill?.label ?? config?.skillName ?? config?.skillLabel ?? (skillId === "prc" ? "Perception" : skillId || "Skill");
    };
    const abilityNameFor = config => {
      const abilityId = String(config?.ability ?? config?.abilityId ?? "").toLowerCase();
      return CONFIG.DND5E?.abilities?.[abilityId]?.label ?? config?.abilityName ?? (abilityId ? abilityId.toUpperCase() : "Ability");
    };
    const markConfig = (profile, config) => {
      if (!config || typeof config !== "object") return;
      config.__godiceRollProfile = profile;
      const actorName = actorNameFor(config);
      const itemName = itemNameFor(config);
      const detail = profile === "perception" ? "perception check" :
        profile === "skillCheck" ? `${skillNameFor(config)} check` :
        profile === "savingThrow" ? `${abilityNameFor(config)} saving throw` :
        profile === "abilityCheck" ? `${abilityNameFor(config)} ability check` :
        profile === "deathSave" ? "death save" : profile === "attack" ? "attack roll" : profile;
      const label = profile === "attack" && itemName
        ? `${actorName} ${itemName} attack roll`
        : `${actorName} ${detail}`;
      config.__godiceRollContext = {
        label,
        rollCount: Number(config.roll?.number ?? config.number ?? (config.advantage ? 2 : 1)) || 1
      };
    };

    Hooks.on("dnd5e.preRollAttack", config => markConfig("attack", config));
    Hooks.on("dnd5e.preRollAbilityCheck", config => {
      // Skill checks (notably Perception) can emit this later in the hook chain.
      // Preserve the earlier, more specific category and user-facing label.
      if (config?.__godiceRollProfile === "perception" || config?.__godiceRollProfile === "skillCheck") return;
      markConfig("abilityCheck", config);
    });
    Hooks.on("dnd5e.preRollSavingThrow", config => markConfig("savingThrow", config));
    Hooks.on("dnd5e.preRollSkill", config => {
      const skillId = String(config?.skillId ?? config?.skill ?? config?.ability ?? "").toLowerCase();
      markConfig(skillId === "prc" || skillId.includes("perception") ? "perception" : "skillCheck", config);
    });
    Hooks.on("dnd5e.preRollDeathSave", config => markConfig("deathSave", config));
    Hooks.on("dnd5e.preRollInitiative", (_actor, roll) => {
      if (roll?.terms) for (const term of roll.terms) term.__godiceInitiativeBypass = this.bypassInitiative;
    });

    // dnd5e emits this after constructing roll terms and before evaluating them.
    // Carry the category directly on each die instance (not shared global state),
    // so overlapping rolls cannot accidentally borrow one another's LED profile.
    Hooks.on("dnd5e.postRollConfiguration", (rolls, config) => {
      const profile = config?.__godiceRollProfile;
      if (!profile || !Array.isArray(rolls)) return;
      for (const roll of rolls) {
        for (const term of roll?.terms ?? []) {
          if (term instanceof CONFIG.Dice.D20Die || term?.constructor?.name?.includes("D20")) {
            term.__godiceRollProfile = profile;
            term.method = "godice";
            term.__godiceRollContext = config?.__godiceRollContext ?? { label: this.profileLabel(profile), rollCount: 1 };
            term.__godiceRollContext.rollCount = Math.max(Number(term.__godiceRollContext.rollCount) || 1, Number(term.number) || 1);
          }
        }
      }
    });
  }
  stopLedAnimation() {
    if (this.ledAnimationTimer) clearInterval(this.ledAnimationTimer);
    if (this.ledResultTimeout) clearTimeout(this.ledResultTimeout);
    this.ledAnimationTimer = null;
    this.ledResultTimeout = null;
  }

  applyRollEffect(profileKey, { resultEffect = false } = {}) {
    if (!this.dice) return;
    this.stopLedAnimation();
    const profile = this.getRollProfiles()[profileKey] ?? this.getRollProfiles().requestedRoll;
    const colors = (profile?.colors ?? ["#00b4ff"]).slice(0, 7).map(hexToRgb);
    const animation = profile?.animation ?? "none";
    const duration = Math.max(100, Math.min(10000, Number(profile?.duration) || 800));
    const c1 = colors[0] ?? [0, 180, 255];
    const c2 = colors[1] ?? c1;
    const setPair = (a, b = a) => this.dice?.setLed(a, b);
    if (animation === "none") setPair(c1, c2);
    else if (animation === "blink" || animation === "pulse") {
      // Reissue the hardware pulse periodically so the selected effect loops
      // throughout the pending roll instead of stopping after one firmware burst.
      const on = animation === "blink" ? 12 : 24;
      const off = animation === "blink" ? 8 : 18;
      const cycle = Math.max(100, duration);
      const pulse = () => {
        if (!this.connected || !this.dice) { this.stopLedAnimation(); return; }
        const idx = Math.floor(Date.now() / cycle) % colors.length;
        this.dice.pulseLed(3, on, off, colors[idx]);
      };
      pulse();
      this.ledAnimationTimer = setInterval(pulse, cycle);
    } else if (animation === "fade") {
      // Interpolate RGB values between each selected palette color in software.
      let phase = 0;
      const tickMs = 50;
      const blend = (a, b, t) => a.map((channel, i) => Math.round(channel + (b[i] - channel) * t));
      const tick = () => {
        if (!this.connected || !this.dice) { this.stopLedAnimation(); return; }
        const segment = phase % colors.length;
        const next = (segment + 1) % colors.length;
        const t = (phase - Math.floor(phase)) ;
        const rgb = blend(colors[segment], colors[next], t);
        setPair(rgb, rgb);
        phase += tickMs / duration;
      };
      tick();
      this.ledAnimationTimer = setInterval(tick, tickMs);
    } else if (animation === "rainbow" || colors.length > 2) {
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
        this.applyRollEffect("requestedRoll");
      }, Math.max(1000, duration));
    }
  }

  setLedForRollMode(die) {
    this.applyRollEffect(this.detectRollProfile(die));
  }

  setLedForResult(value) {
    if (!this.dice || !Number.isInteger(value)) return;
    // Result profiles override the pre-roll profile. Keep all result behavior in
    // the same editable profile store; do not read an unregistered setting.
    if (value === 20) this.applyRollEffect("nat20", { resultEffect: true });
    else if (value === 1) this.applyRollEffect("nat1", { resultEffect: true });
    else this.applyRollEffect("requestedRoll", { resultEffect: true });
  }

  makePanelDraggable(panel) {
    const header = panel.querySelector("header");
    header.style.cursor = "move";
    header.style.userSelect = "none";
    header.addEventListener("pointerdown", (event) => {
      if (event.target.closest("button")) return;
      const rect = panel.getBoundingClientRect();
      const offsetX = event.clientX - rect.left;
      const offsetY = event.clientY - rect.top;
      panel.style.left = `${rect.left}px`;
      panel.style.top = `${rect.top}px`;
      panel.style.right = "auto";
      panel.style.bottom = "auto";
      header.setPointerCapture(event.pointerId);
      const move = (moveEvent) => {
        panel.style.left = `${Math.max(0, moveEvent.clientX - offsetX)}px`;
        panel.style.top = `${Math.max(0, moveEvent.clientY - offsetY)}px`;
      };
      const stop = () => {
        header.removeEventListener("pointermove", move);
        header.removeEventListener("pointerup", stop);
        header.removeEventListener("pointercancel", stop);
      };
      header.addEventListener("pointermove", move);
      header.addEventListener("pointerup", stop);
      header.addEventListener("pointercancel", stop);
    });
  }

  toggleNativeD20() {
    if (this.activePhysicalRoll || this.rollQueue.length) {
      this.setStatus("Finish the pending physical roll before changing this setting.");
      return;
    }
    this.nativeD20Enabled = !this.nativeD20Enabled;
    game.settings.set(MODULE_ID, "nativeD20", this.nativeD20Enabled);
    this.setStatus(this.nativeD20Enabled
      ? "Native d20 rolls will use the GoDice when connected."
      : "Native d20 rolls use Foundry's random dice.");
    this.updatePanel();
  }

  updatePanel() {
    const root = document.querySelector("#foundry-bluetooth-d20-settings");
    if (!root) return;
    const connect = root.querySelector("[data-godice-connect]");
    const disconnect = root.querySelector("[data-godice-disconnect]");
    if (connect) connect.disabled = !this.apiLoaded || this.connected;
    if (disconnect) disconnect.disabled = !this.connected;
    const status = root.querySelector("[data-godice-status]");
    if (status) status.textContent = this.connected ? "Connected" : "Disconnected";
    const battery = root.querySelector("[data-godice-battery]");
    if (battery) battery.textContent = this.batteryLevel == null ? "—" : `${this.batteryLevel}%`;
  }
  renderEffectEditor() {
    if (this.effectEditor?.rendered) {
      this.effectEditor.bringToFront();
      return;
    }
    const bridge = this;
    class GoDiceEffectEditor extends Application {
      static get defaultOptions() {
        return foundry.utils.mergeObject(super.defaultOptions, {
          id: "godice-effect-editor",
          title: "GoDice Roll Effects",
          template: null,
          width: 420,
          height: 620,
          resizable: true,
          classes: ["godice-effect-editor-window"],
          minimizable: true
        });
      }
      async _renderInner() {
        return $(bridge.buildEffectEditorContent());
      }
      activateListeners(html) {
        super.activateListeners(html);
        bridge.activateEffectEditorListeners(html[0] ?? html);
      }
    }
    this.effectEditor = new GoDiceEffectEditor();
    this.effectEditor.render(true);
  }

  buildEffectEditorContent() {
    const profiles = this.getRollProfiles();
    const editor = document.createElement("div");
    editor.dataset.godiceEditor = "true";
    editor.className = "godice-editor";
    const profileNames = {
      requestedRoll:"Requested Roll", attack:"Attack", abilityCheck:"Ability Check", savingThrow:"Saving Throw",
      skillCheck:"Skill Check", perception:"Perception", initiative:"Initiative", deathSave:"Death Save",
      advantage:"Advantage", disadvantage:"Disadvantage", nat20:"Natural 20", nat1:"Natural 1"
    };
    editor.innerHTML = `
      <div class="godice-editor-head"><strong>Roll Effect Settings</strong></div>
      <label>Roll type<select data-profile>${Object.entries(profileNames).map(([key,label]) => `<option value="${key}">${label}</option>`).join("")}</select></label>
      <label>Color Animation<select data-animation><option value="none">None</option><option value="blink">Blink</option><option value="fade">Fade</option><option value="pulse">Pulse</option><option value="rainbow">Rainbow / Cycle</option></select></label>
      <label>Transition duration <input type="range" min="100" max="5000" step="100" data-duration><span data-duration-label></span></label>
      <div data-color-list></div>
      <div class="godice-actions"><button type="button" data-color-add>Add Color</button><button type="button" data-editor-save>Save</button><button type="button" data-editor-close>Close</button></div>
      <small>Choose from the eight GoDice LED colors. Up to seven colors per profile.</small>
    `;
    return editor.outerHTML;
  }

  activateEffectEditorListeners(root) {
    const editor = root.querySelector("[data-godice-editor]") ?? root;
    const profiles = this.getRollProfiles();
    const profileSelect=editor.querySelector("[data-profile]"), anim=editor.querySelector("[data-animation]"), dur=editor.querySelector("[data-duration]"), list=editor.querySelector("[data-color-list]");
    const profileNames = {
      requestedRoll:"Requested Roll", attack:"Attack", abilityCheck:"Ability Check", savingThrow:"Saving Throw",
      skillCheck:"Skill Check", perception:"Perception", initiative:"Initiative", deathSave:"Death Save",
      advantage:"Advantage", disadvantage:"Disadvantage", nat20:"Natural 20", nat1:"Natural 1"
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
      this.setStatus(`Saved ${profileNames[profileSelect.value]} LED profile.`);
    });
    editor.querySelector("[data-editor-close]")?.addEventListener("click",()=>this.effectEditor?.close());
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
    setInitiativeBypass: (enabled) => { bridge.bypassInitiative = Boolean(enabled); game.settings.set(MODULE_ID, "initiativeBypass", bridge.bypassInitiative); bridge.updatePanel(); },
    setNativeD20Enabled: (enabled) => {
      bridge.nativeD20Enabled = Boolean(enabled);
      game.settings.set(MODULE_ID, "nativeD20", bridge.nativeD20Enabled);
      bridge.updatePanel();
    }
  };

  Hooks.on("renderChatMessageHTML", (message, html) => bridge.handleRollRequestChatMessage(message, html));
  try {
    await bridge.loadApi();
    bridge.setStatus("API ready. Connect your GoDice d20.");
  } catch (error) {
    console.error(`[${MODULE_ID}] API load failed:`, error);
    bridge.setStatus("API load failed. Check internet access and console.");
  }

  if (game.system.id === "dnd5e") {
    bridge.installInitiativeBypass();
    bridge.installNativeD20Integration();
    bridge.installDnd5eRollContextHooks();
  }
});
