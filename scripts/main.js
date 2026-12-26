const MODULE_ID = "foundry-bluetooth-dice";
const GODICE_API_URL = new URL("../godice.js", import.meta.url).href;

function hexToRgb(hex) {
  const value = String(hex ?? "#00b4ff").replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(value)) return [0, 180, 255];
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

function registerSettings() {
  const settings = [
    ["initiativeBypass", { name: "Initiative bypass", hint: "Use Foundry digital dice for initiative instead of waiting for physical rolls.", scope: "client", config: true, type: Boolean, default: true }],
    ["nativeD20", { name: "Use GoDice for d20 rolls", hint: "When enabled and connected, normal d20 rolls request a physical GoDice result.", scope: "client", config: true, type: Boolean, default: true }],
    ["colorNormal", { name: "LED color — normal roll", scope: "client", config: true, type: String, default: "#00dc64" }],
    ["colorNat20", { name: "LED color — natural 20", scope: "client", config: true, type: String, default: "#ff00ff" }],
    ["colorNat1", { name: "LED color — natural 1", scope: "client", config: true, type: String, default: "#ff0000" }],
    ["colorAdvantage", { name: "LED color — advantage", scope: "client", config: true, type: String, default: "#0050ff" }],
    ["colorDisadvantage", { name: "LED color — disadvantage", scope: "client", config: true, type: String, default: "#ff8c00" }],
    ["nat20Effect", { name: "Natural 20 LED effect", hint: "Choose a steady color, pulse, or a two-color rainbow-style LED split.", scope: "client", config: true, type: String, default: "rainbow", choices: { steady: "Steady", pulse: "Flash / pulse", rainbow: "Rainbow split" } }]
  ];
  for (const [key, data] of settings) game.settings.register(MODULE_ID, key, data);
}

class FoundryBluetoothDice {
  constructor() {
    this.dice = null;
    this.apiLoaded = false;
    this.panel = null;
    this.status = "API loading…";
    this.lastRoll = null;
    this.nativeD20Enabled = game.settings.get(MODULE_ID, "nativeD20");
    this.bypassInitiative = game.settings.get(MODULE_ID, "initiativeBypass");
    this.initiativeRollDepth = 0;
    this.rollQueue = [];
    this.activePhysicalRoll = null;
    this.originalD20Die = null;
    this.panelPosition = { left: 24, top: 120 };
  }

  get connected() {
    return Boolean(this.dice?.bluetoothDevice?.gatt?.connected);
  }

  async loadApi() {
    if (this.apiLoaded) return true;
    if (typeof window.GoDice === "function") {
      this.apiLoaded = true;
      return true;
    }

    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = GODICE_API_URL;
      script.async = true;
      script.onload = () => {
        this.apiLoaded = typeof window.GoDice === "function";
        if (this.apiLoaded) resolve(true);
        else reject(new Error("GoDice API loaded, but GoDice class was not found."));
      };
      script.onerror = () => reject(new Error("Could not load the GoDice JavaScript API."));
      document.head.appendChild(script);
    });
  }

  setStatus(message) {
    this.status = message;
    const statusEl = this.panel?.querySelector("[data-godice-status]");
    if (statusEl) statusEl.textContent = message;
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
      request.resolve(this.lastRoll);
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
    if (!this.dice) {
      this.setStatus("No die is connected.");
      return;
    }
    this.rejectPendingRolls(new Error("GoDice was disconnected."));
    try {
      this.dice.setLed(null, null);
      this.dice.onDisconnectButtonClick();
    } catch (error) {
      console.warn(`[${MODULE_ID}] Disconnect issue:`, error);
    }
    this.dice = null;
    this.setStatus("Disconnected.");
  }

  requestPhysicalD20(fallbackRoll) {
    if (!this.connected) return Promise.resolve().then(() => fallbackRoll());
    return new Promise((resolve, reject) => {
      this.rollQueue.push({ resolve, reject, fallbackRoll });
      this.pumpRollQueue();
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
    this.dice.setLed([255, 150, 0], [255, 150, 0]);
    this.updatePanel();
  }

  resolvePendingWithFallback(reason) {
    if (this.activePhysicalRoll) {
      const request = this.activePhysicalRoll;
      clearTimeout(request.timeout);
      this.activePhysicalRoll = null;
      try { request.resolve(request.fallbackRoll()); } catch (error) { request.reject(error); }
    }
    for (const request of this.rollQueue.splice(0)) {
      try { request.resolve(request.fallbackRoll()); } catch (error) { request.reject(error); }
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
        return bridge.requestPhysicalD20(() => super._roll(options));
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

  setLedForRollMode(die) {
    if (!this.dice) return;
    const mods = Array.isArray(die.modifiers) ? die.modifiers : [];
    const adv = game.settings.get(MODULE_ID, "colorAdvantage");
    const dis = game.settings.get(MODULE_ID, "colorDisadvantage");
    const normal = game.settings.get(MODULE_ID, "colorNormal");
    if (mods.some(mod => /^(kh|adv)/i.test(mod)) && Number(die.number) >= 2) {
      const rgb = hexToRgb(adv); this.dice.setLed(rgb, rgb);
    } else if (mods.some(mod => /^(kl|dis)/i.test(mod)) && Number(die.number) >= 2) {
      const rgb = hexToRgb(dis); this.dice.setLed(rgb, rgb);
    } else {
      const rgb = hexToRgb(normal); this.dice.setLed(rgb, rgb);
    }
  }

  setLedForResult(value) {
    if (!this.dice || !Number.isInteger(value)) return;
    if (value === 20) {
      const effect = game.settings.get(MODULE_ID, "nat20Effect");
      const rgb = hexToRgb(game.settings.get(MODULE_ID, "colorNat20"));
      if (effect === "pulse") this.dice.pulseLed(8, 22, 12, rgb);
      else if (effect === "rainbow") this.dice.setLed([255, 0, 0], [0, 255, 255]);
      else this.dice.setLed(rgb, rgb);
    } else if (value === 1) {
      const rgb = hexToRgb(game.settings.get(MODULE_ID, "colorNat1")); this.dice.setLed(rgb, rgb);
    } else {
      const rgb = hexToRgb(game.settings.get(MODULE_ID, "colorNormal")); this.dice.setLed(rgb, rgb);
    }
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
      <div class="window-content">\n      <div class="godice-status" data-godice-status>${this.status}</div>
      <div class="godice-result-wrap">
        <span>Last physical d20</span>
        <output data-godice-result>${this.lastRoll ?? "—"}</output>
      </div>
      <div class="godice-pending" data-godice-pending>No pending rolls</div>
      <div class="godice-actions">
        <button type="button" data-godice-connect>Connect d20</button>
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
    panel.querySelector("[data-godice-disconnect]").addEventListener("click", () => this.disconnect());
    panel.querySelector("[data-godice-native]").addEventListener("click", () => this.toggleNativeD20());
    panel.querySelector("[data-godice-initiative]").addEventListener("click", () => {
      this.bypassInitiative = !this.bypassInitiative;
      game.settings.set(MODULE_ID, "initiativeBypass", this.bypassInitiative);
      this.setStatus(this.bypassInitiative ? "Initiative bypass enabled: initiative uses Foundry digital dice." : "Initiative bypass disabled: initiative uses GoDice when connected.");
      this.updatePanel();
    });
    panel.querySelector("[data-godice-fallback]").addEventListener("click", () => this.useFoundryFallback());
    panel.querySelector("[data-godice-configure]").addEventListener("click", () => {
      const settingsSheet = game.settings.sheet;
      if (settingsSheet?.render) settingsSheet.render(true);
      else this.setStatus("Open Foundry Settings and select the Module Settings tab to configure GoDice.");
    });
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
    openPanel: () => bridge.renderPanel(),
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

  bridge.renderPanel();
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
  }
});
