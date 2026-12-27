const MODULE_ID = "foundry-bluetooth-dice";
const GODICE_API_URL = new URL("../godice.js", import.meta.url).href;

function hexToRgb(hex) {
  const value = String(hex ?? "#00b4ff").replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(value)) return [0, 180, 255];
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

function registerSettings() {
  game.settings.registerMenu(MODULE_ID, "controls", {
    name: "Foundry Bluetooth D20",
    label: "Configure",
    hint: "Connect your GoDice d20 and configure its roll effects.",
    icon: "fas fa-dice-d20",
    type: GoDiceSettingsApplication,
    restricted: false
  });
  const settings = [
    ["initiativeBypass", { name: "Initiative bypass", hint: "When enabled, Foundry rolls initiative digitally instead of waiting for your GoDice.", scope: "client", config: true, type: Boolean, default: true }],
    ["nativeD20", { name: "Use GoDice for d20 rolls", hint: "When enabled and connected, normal d20 rolls request a physical GoDice result.", scope: "client", config: false, type: Boolean, default: true }],
    ["colorNormal", { name: "LED color — normal roll", scope: "client", config: true, type: String, default: "#00dc64" }],
    ["colorNat20", { name: "LED color — natural 20", scope: "client", config: true, type: String, default: "#ff00ff" }],
    ["colorNat1", { name: "LED color — natural 1", scope: "client", config: true, type: String, default: "#ff0000" }],
    ["colorAdvantage", { name: "LED color — advantage", scope: "client", config: true, type: String, default: "#0050ff" }],
    ["colorDisadvantage", { name: "LED color — disadvantage", scope: "client", config: true, type: String, default: "#ff8c00" }],
    ["rollProfiles", { name: "GoDice roll effects", hint: "Open Configure GoDice from the Foundry Bluetooth D20 settings window.", scope: "client", config: false, type: String, default: JSON.stringify({"requestedRoll":{"animation":"blink","duration":800,"colors":["#00b4ff","#ffffff"]},"attack":{"animation":"blink","duration":800,"colors":["#ff3300","#ffcc00"]},"abilityCheck":{"animation":"fade","duration":1200,"colors":["#00dc64"]},"savingThrow":{"animation":"pulse","duration":900,"colors":["#0050ff"]},"skillCheck":{"animation":"fade","duration":1000,"colors":["#00dc64"]},"perception":{"animation":"pulse","duration":1000,"colors":["#ffff00","#00b4ff"]},"initiative":{"animation":"blink","duration":700,"colors":["#ff8c00"]},"deathSave":{"animation":"blink","duration":700,"colors":["#ff0000","#ffffff"]},"advantage":{"animation":"pulse","duration":900,"colors":["#0050ff"]},"disadvantage":{"animation":"blink","duration":900,"colors":["#ff8c00"]},"nat20":{"animation":"rainbow","duration":1000,"colors":["#ff00ff","#00ffff","#ffff00"]},"nat1":{"animation":"blink","duration":1000,"colors":["#ff0000","#ffffff"]}}) }]
  ];
  for (const [key, data] of settings) game.settings.register(MODULE_ID, key, data);
}

class GoDiceSettingsApplication extends Application {
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      id: "foundry-bluetooth-d20-settings",
      title: "Foundry Bluetooth D20",
      template: null,
      width: 380,
      height: "auto",
      resizable: true,
      minimizable: true,
      classes: ["godice-settings-window"]
    });
  }

  async _renderInner() {
    const bridge = game.modules.get(MODULE_ID)?.api?.bridge;
    const connected = Boolean(bridge?.connected);
    const status = bridge?.status ?? "Disconnected";
    const content = document.createElement("div");
    content.className = "godice-settings-content";
    content.innerHTML = `
      <div class="godice-settings-actions">
        <button type="button" data-godice-connect ${connected ? "disabled" : ""}>Connect</button>
        <button type="button" data-godice-disconnect ${connected ? "" : "disabled"}>Disconnect</button>
      </div>
      <div class="godice-connection-status"><strong>Status:</strong> <span data-godice-status>${status}</span></div>
      <div class="form-group">
        <label for="godice-initiative-bypass">Initiative bypass</label>
        <input id="godice-initiative-bypass" type="checkbox" ${game.settings.get(MODULE_ID, "initiativeBypass") ? "checked" : ""}>
        <p class="hint">When checked, Foundry rolls initiative for you using digital dice.</p>
      </div>
      <div class="godice-settings-actions"><button type="button" data-godice-configure>Configure GoDice</button></div>
    `;
    return $(content);
  }

  activateListeners(html) {
    super.activateListeners(html);
    const root = html[0] ?? html;
    const bridge = game.modules.get(MODULE_ID)?.api?.bridge;
    root.querySelector("[data-godice-connect]")?.addEventListener("click", async () => {
      await bridge?.connect();
      this.render(false);
    });
    root.querySelector("[data-godice-disconnect]")?.addEventListener("click", () => {
      bridge?.disconnect();
      this.render(false);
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
    this.status = "API loading…";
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
    const statusEl = this.panel?.querySelector("[data-godice-status]");
    if (statusEl) statusEl.textContent = message;
    const settingsStatus = document.querySelector("#foundry-bluetooth-d20-settings [data-godice-status]");
    if (settingsStatus) settingsStatus.textContent = message;
    this.updatePanel();
  }

  setResult(value, source = "stable") {
    this.lastRoll = Number(value);
    const resultEl = this.panel?.querySelector("[data-godice-result]");
    if (resultEl) resultEl.textContent = String(this.lastRoll);
    console.info(`[${MODULE_ID}] Physical GoDice roll (${source}): ${this.lastRoll}`);

    if (this.activePhysicalRoll && Number.isInteger(this.lastRoll) && this.lastRoll >= 1 && this.lastRoll <= 20) {
      const request = this.activePhysicalRoll;
      this.activePhysicalRoll = null;
      clearTimeout(request.timeout);
      request.fulfilled = true;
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
      this.setStatus("Connected — GoDice d20 ready.");
      this.dice.setLed([0, 180, 255], [0, 180, 255]);
      console.info(`[${MODULE_ID}] Connected GoDice device:`, diceId);
    };
    this.dice.onDiceDisconnected = () => {
      this.setStatus("Disconnected. Connect again to resume.");
      this.resolvePendingWithFallback("GoDice disconnected before the physical roll was received.");
    };
    this.dice.onRollStart = () => {
      this.stopLedAnimation();
      this.setStatus(this.activePhysicalRoll ? "Rolling — waiting for the die to settle…" : "Rolling…");
      this.dice.pulseLed(3, 18, 12, [255, 150, 0]);
    };
    this.dice.onStable = (_diceId, value) => {
      this.setResult(value);
      if (this.activePhysicalRoll) this.setStatus(`Physical d20 result received: ${value}`);
      else this.setStatus(`Roll captured: ${value}`);
      this.dice.setLed([0, 180, 80], [0, 180, 80]);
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

  async notifyPrivateRollRequest(request) {
    if (!game.user?.id || typeof ChatMessage?.create !== "function") return;
    const context = request.context ?? {};
    const label = context.label || "d20 roll";
    const count = Number(context.rollCount) > 1 ? ` (0/${context.rollCount} rolled)` : "";
    const content = `
      <div class="godice-roll-request">
        <p><strong>Awaiting ${foundry.utils.escapeHTML(label)}${count}…</strong></p>
        <button type="button" class="godice-foundry-fallback" data-godice-fallback-roll>Foundry roll</button>
      </div>`;
    try {
      const message = await ChatMessage.create({
        content,
        whisper: [game.user.id],
        speaker: ChatMessage.getSpeaker({ user: game.user }),
        flags: { [MODULE_ID]: { physicalRollRequest: true } }
      });
      request.chatMessageId = message?.id;
      if (request.fulfilled) this.deleteRollRequestMessage(request);
    } catch (error) {
      console.warn(`[${MODULE_ID}] Could not create private roll-request message:`, error);
    }
  }

  async deleteRollRequestMessage(request) {
    const id = request?.chatMessageId;
    if (!id) return;
    request.chatMessageId = null;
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
    this.dice.setLed([255, 150, 0], [255, 150, 0]);
    this.updatePanel();
  }

  resolvePendingWithFallback(reason) {
    if (this.activePhysicalRoll) {
      const request = this.activePhysicalRoll;
      clearTimeout(request.timeout);
      this.activePhysicalRoll = null;
      request.fulfilled = true;
      this.deleteRollRequestMessage(request);
      try { request.resolve(request.fallbackRoll()); } catch (error) { request.reject(error); }
    }
    for (const request of this.rollQueue.splice(0)) {
      try { request.resolve(request.fallbackRoll()); } catch (error) { request.reject(error); }
    }
    if (this.activePhysicalRoll) { this.activePhysicalRoll.fulfilled = true; this.deleteRollRequestMessage(this.activePhysicalRoll); }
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
    const baseDie = CONFIG.Dice?.D20Die;
    if (!baseDie || this.originalD20Die) {
      console.warn(`[${MODULE_ID}] D&D5e D20Die class not found; native integration was not installed.`);
      return false;
    }

    this.originalD20Die = baseDie;
    const bridge = this;
    class GoDiceD20Die extends baseDie {
      async _roll(options = {}) {
        if (!bridge.nativeD20Enabled || !bridge.connected || this.__godiceInitiativeBypass || options.maximize || options.minimize) {
          return super._roll(options);
        }
        bridge.setLedForRollMode(this);
        const context = this.__godiceRollContext ?? { label: bridge.profileLabel(bridge.detectRollProfile(this)), rollCount: Number(this.number) || 1 };
        return bridge.requestPhysicalD20(() => super._roll(options), context);
      }
    }

    CONFIG.Dice.D20Die = GoDiceD20Die;
    console.info(`[${MODULE_ID}] Native Foundry/D&D5e d20 integration installed.`);
    this.updatePanel();
    return true;
  }

  useFoundryFallback() {
    const request = this.activePhysicalRoll;
    if (!request?.fallbackRoll) {
      this.setStatus("Backup is available while Foundry is waiting for a physical roll.");
      return;
    }
    clearTimeout(request.timeout);
    this.activePhysicalRoll = null;
    request.fulfilled = true;
    this.deleteRollRequestMessage(request);
    this.setStatus("Using Foundry's random roll as backup.");
    try {
      request.resolve(request.fallbackRoll());
    } catch (error) {
      request.reject(error);
      this.setStatus(`Backup roll failed: ${error.message}`);
    }
    this.dice?.setLed([255, 70, 70], [255, 70, 70]);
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
    if (die?.__godiceRollProfile) return die.__godiceRollProfile;
    const mods = Array.isArray(die?.modifiers) ? die.modifiers : [];
    if (Number(die?.number) >= 2 && mods.some(mod => /^(kh|adv)/i.test(mod))) return "advantage";
    if (Number(die?.number) >= 2 && mods.some(mod => /^(kl|dis)/i.test(mod))) return "disadvantage";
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

    const markConfig = (profile, config) => {
      if (!config || typeof config !== "object") return;
      config.__godiceRollProfile = profile;
      const actorName = config.actor?.name ?? config.actorName ?? "Character";
      const itemName = config.item?.name ?? config.itemName;
      const skill = String(config.skillId ?? config.skill ?? "").toLowerCase();
      const detail = profile === "perception" ? "perception check" :
        profile === "skillCheck" ? `${config.skillName ?? config.skillLabel ?? "skill"} check` :
        profile === "savingThrow" ? `${config.abilityName ?? config.ability ?? "saving"} throw` :
        profile === "abilityCheck" ? `${config.abilityName ?? config.ability ?? "ability"} check` :
        profile === "deathSave" ? "death save" : profile === "attack" ? "attack roll" : profile;
      config.__godiceRollContext = {
        label: [itemName, actorName !== "Character" ? actorName : null, detail].filter(Boolean).join(" "),
        rollCount: Number(config.roll?.number ?? config.number ?? (config.advantage ? 2 : 1)) || 1
      };
      if (profile === "perception" && skill) config.__godiceRollContext.label = `${actorName} perception check`;
    };
    Hooks.on("dnd5e.preRollAttack", config => markConfig("attack", config));
    Hooks.on("dnd5e.preRollAbilityCheck", config => markConfig("abilityCheck", config));
    Hooks.on("dnd5e.preRollSavingThrow", config => markConfig("savingThrow", config));
    Hooks.on("dnd5e.preRollSkill", config => {
      const skill = String(config?.skillId ?? config?.skill ?? config?.ability ?? "").toLowerCase();
      markConfig(skill === "prc" || skill.includes("perception") ? "perception" : "skillCheck", config);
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
            term.__godiceRollContext = config?.__godiceRollContext ?? { label: this.profileLabel(profile), rollCount: Number(term.number) || 1 };
          }
        }
      }
    });
  }

  stopLedAnimation() {
    if (this.ledAnimationTimer) clearInterval(this.ledAnimationTimer);
    this.ledAnimationTimer = null;
  }

  applyRollEffect(profileKey) {
    if (!this.dice) return;
    this.stopLedAnimation();
    const profile = this.getRollProfiles()[profileKey] ?? this.getRollProfiles().requestedRoll;
    const colors = (profile?.colors ?? ["#00b4ff"]).slice(0, 7).map(hexToRgb);
    const animation = profile?.animation ?? "none";
    const duration = Math.max(100, Math.min(10000, Number(profile?.duration) || 800));
    const c1 = colors[0] ?? [0, 180, 255];
    const c2 = colors[1] ?? c1;
    if (animation === "none") { this.dice.setLed(c1, c2); return; }
    if (animation === "blink" || animation === "pulse") {
      const count = Math.max(1, Math.min(255, Math.round(duration / 250)));
      const on = animation === "blink" ? 12 : 24;
      const off = Math.max(1, Math.min(255, Math.round((duration / count) / 10) - on));
      this.dice.pulseLed(count, on, off, c1);
      return;
    }
    if (animation === "fade") {
      // The GoDice firmware exposes pulse timing, not a true RGB fade curve.
      // Use a slower soft pulse rather than pretending a hardware fade exists.
      const count = Math.max(1, Math.min(255, Math.round(duration / 350)));
      this.dice.pulseLed(count, 22, 13, c1);
      return;
    }
    if (animation === "rainbow" || colors.length > 2) {
      const rainbow = colors.length > 1 ? colors : [[255,0,0],[255,127,0],[255,255,0],[0,255,0],[0,0,255],[75,0,130],[148,0,211]];
      let index = 0;
      this.dice.setLed(rainbow[0], rainbow[0]);
      this.ledAnimationTimer = setInterval(() => {
        if (!this.connected || !this.dice) { this.stopLedAnimation(); return; }
        index = (index + 1) % rainbow.length;
        this.dice.setLed(rainbow[index], rainbow[index]);
      }, Math.max(100, Math.min(1000, Math.round(duration / rainbow.length))));
      return;
    }
    this.dice.setLed(c1, c2);
  }

  setLedForRollMode(die) {
    this.applyRollEffect(this.detectRollProfile(die));
  }

  setLedForResult(value) {
    if (!this.dice || !Number.isInteger(value)) return;
    // Result profiles override the pre-roll profile. Keep all result behavior in
    // the same editable profile store; do not read an unregistered setting.
    if (value === 20) this.applyRollEffect("nat20");
    else if (value === 1) this.applyRollEffect("nat1");
    else this.applyRollEffect("requestedRoll");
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
    if (!this.panel) return;
    const connectButton = this.panel.querySelector("[data-godice-connect]");
    if (connectButton) connectButton.disabled = !this.apiLoaded || this.connected;
    const toggle = this.panel.querySelector("[data-godice-native]");
    if (toggle) {
      toggle.textContent = `Native d20: ${this.nativeD20Enabled ? "ON" : "OFF"}`;
      toggle.disabled = Boolean(this.activePhysicalRoll || this.rollQueue.length);
    }
    const initiative = this.panel.querySelector("[data-godice-initiative]");
    if (initiative) initiative.textContent = `Initiative bypass: ${this.bypassInitiative ? "ON" : "OFF"}`;
    const fallback = this.panel.querySelector("[data-godice-fallback]");
    if (fallback) fallback.disabled = !this.activePhysicalRoll;
    const pending = this.panel.querySelector("[data-godice-pending]");
    if (pending) {
      const count = this.rollQueue.length + (this.activePhysicalRoll ? 1 : 0);
      pending.textContent = count ? `Pending physical d20 rolls: ${count}` : "No pending rolls";
    }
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
      <div class="godice-editor-head"><strong>Roll Effect Settings</strong><button type="button" data-editor-close>Close</button></div>
      <label>Roll type<select data-profile>${Object.entries(profileNames).map(([key,label]) => `<option value="${key}">${label}</option>`).join("")}</select></label>
      <label>Color Animation<select data-animation><option value="none">None</option><option value="blink">Blink</option><option value="fade">Fade</option><option value="pulse">Pulse</option><option value="rainbow">Rainbow / Cycle</option></select></label>
      <label>Transition duration <input type="range" min="100" max="5000" step="100" data-duration><span data-duration-label></span></label>
      <div data-color-list></div>
      <div class="godice-actions"><button type="button" data-color-add>Add Color (+)</button><button type="button" data-editor-save>Save Profile</button></div>
      <small>Up to 7 colors per profile. Changes save locally for this Foundry client.</small>
    `;
    return editor.outerHTML;
  }

  activateEffectEditorListeners(root) {
    const editor = root.querySelector("[data-godice-editor]") ?? root;
    const profiles = this.getRollProfiles();
    const profileSelect=editor.querySelector("[data-profile]"), anim=editor.querySelector("[data-animation]"), dur=editor.querySelector("[data-duration]"), list=editor.querySelector("[data-color-list]");
    let colors=[];
    const renderColors=()=>{
      list.innerHTML="";
      colors.forEach((color,index)=>{
        const row=document.createElement("div"); row.className="godice-color-row";
        row.innerHTML=`<label>Color ${index+1}<input type="color" value="${color}" data-color-index="${index}"></label><button type="button" data-color-remove="${index}" ${colors.length===1?"disabled":""}>−</button>`;
        list.appendChild(row);
      });
      list.querySelectorAll("input[type=color]").forEach(input=>input.addEventListener("input",e=>{colors[Number(e.target.dataset.colorIndex)]=e.target.value;}));
      list.querySelectorAll("[data-color-remove]").forEach(button=>button.addEventListener("click",e=>{colors.splice(Number(e.currentTarget.dataset.colorRemove),1);renderColors();}));
      editor.querySelector("[data-color-add]").disabled=colors.length>=7;
    };
    const loadProfile=()=>{
      const profile=profiles[profileSelect.value]??{animation:"none",duration:800,colors:["#00b4ff"]};
      anim.value=profile.animation??"none";dur.value=profile.duration??800;
      editor.querySelector("[data-duration-label]").textContent=`${dur.value} ms`;
      colors=(profile.colors??["#00b4ff"]).slice(0,7); if(!colors.length)colors=["#00b4ff"]; renderColors();
    };
    profileSelect.addEventListener("change",loadProfile);
    anim.addEventListener("change",()=>{});
    dur.addEventListener("input",()=>editor.querySelector("[data-duration-label]").textContent=`${dur.value} ms`);
    editor.querySelector("[data-color-add]").addEventListener("click",()=>{if(colors.length<7){colors.push(colors[colors.length-1]??"#00b4ff");renderColors();}});
    editor.querySelector("[data-editor-save]").addEventListener("click",async()=>{
      profiles[profileSelect.value]={animation:anim.value,duration:Number(dur.value),colors:[...colors]};
      await game.settings.set(MODULE_ID,"rollProfiles",JSON.stringify(profiles));
      this.setStatus(`Saved ${profileNames[profileSelect.value]} LED profile.`);
    });
    editor.querySelector("[data-editor-close]")?.addEventListener("click",()=>this.effectEditor?.close());
    loadProfile();
  }

  renderPanel() {
    if (this.panel?.isConnected) return;
    const panel = document.createElement("section");
    panel.id = "foundry-bluetooth-dice-panel";
    panel.className = "application sheet item-sheet";
    panel.innerHTML = `
      <header class="window-header">
        <h4 class="window-title">Bluetooth Dice</h4>
        <button type="button" data-godice-close class="header-button" aria-label="Hide panel"><i class="fas fa-times"></i></button>
      </header>
      <div class="window-content">
      <div class="godice-status" data-godice-status>${this.status}</div>
      <div class="godice-result-wrap">
        <span>Last physical d20</span>
        <output data-godice-result>${this.lastRoll ?? "—"}</output>
      </div>
      <div class="godice-pending" data-godice-pending>No pending rolls</div>
      <div class="godice-actions">
        <button type="button" data-godice-connect ${this.apiLoaded ? "" : "disabled"}>Connect d20</button>
        <button type="button" data-godice-retry>Retry API</button>
        <button type="button" data-godice-disconnect>Disconnect</button>
      </div>
      <div class="godice-actions godice-fallback-actions">
        <button type="button" data-godice-fallback disabled>Use Foundry Roll (Backup)</button>
      </div>
      <div class="godice-actions godice-native-actions">
        <button type="button" data-godice-native>Native d20: ON</button>
      </div>
      <div class="godice-actions">
        <button type="button" data-godice-initiative>Initiative bypass: ON</button>
      </div>
      <div class="godice-actions">
        <button type="button" data-godice-configure>Configure GoDice</button>
      </div>
      <small>Direct Bluetooth · experimental</small>
      </div>
    `;
    document.body.appendChild(panel);
    this.panel = panel;

    panel.querySelector("[data-godice-connect]").addEventListener("click", () => this.connect());
    panel.querySelector("[data-godice-retry]").addEventListener("click", async () => {
      this.setStatus("Retrying GoDice API load…");
      try { await this.loadApi(); this.setStatus("API ready. Connect your GoDice d20."); }
      catch (error) { console.error(`[${MODULE_ID}] API retry failed:`, error); this.setStatus(error.message); }
      this.updatePanel();
    });
    panel.querySelector("[data-godice-disconnect]").addEventListener("click", () => this.disconnect());
    panel.querySelector("[data-godice-native]").addEventListener("click", () => this.toggleNativeD20());
    panel.querySelector("[data-godice-initiative]").addEventListener("click", () => {
      this.bypassInitiative = !this.bypassInitiative;
      game.settings.set(MODULE_ID, "initiativeBypass", this.bypassInitiative);
      this.setStatus(this.bypassInitiative ? "Initiative bypass enabled: initiative uses Foundry digital dice." : "Initiative bypass disabled: initiative uses GoDice when connected.");
      this.updatePanel();
    });
    panel.querySelector("[data-godice-fallback]").addEventListener("click", () => this.useFoundryFallback());
    panel.querySelector("[data-godice-configure]").addEventListener("click", () => this.renderEffectEditor());
    this.makePanelDraggable(panel);
    panel.querySelector("[data-godice-close]").addEventListener("click", () => {
      panel.remove();
      this.panel = null;
    });
    this.updatePanel();
  }
}

Hooks.once("init", registerSettings);

Hooks.once("ready", async () => {
  if (!game.modules.get(MODULE_ID)?.active) return;

  const bridge = new FoundryBluetoothDice();
  game.modules.get(MODULE_ID).api = {
    bridge,
    openPanel: () => game.settings.get(MODULE_ID, "controls") && new GoDiceSettingsApplication().render(true),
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

  Hooks.on("renderChatMessage", (message, html) => bridge.handleRollRequestChatMessage(message, html));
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
