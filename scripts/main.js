const MODULE_ID = "foundry-bluetooth-dice";
const GODICE_API_URL = new URL("../godice.js", import.meta.url).href;

class FoundryBluetoothDice {
  constructor() {
    this.dice = null;
    this.apiLoaded = false;
    this.panel = null;
    this.status = "API loading…";
    this.lastRoll = null;
    this.nativeD20Enabled = true;
    this.rollQueue = [];
    this.activePhysicalRoll = null;
    this.originalD20Die = null;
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

  setResult(value) {
    this.lastRoll = Number(value);
    const resultEl = this.panel?.querySelector("[data-godice-result]");
    if (resultEl) resultEl.textContent = String(this.lastRoll);
    console.info(`[${MODULE_ID}] Physical GoDice roll: ${this.lastRoll}`);

    if (this.activePhysicalRoll && Number.isInteger(this.lastRoll) && this.lastRoll >= 1 && this.lastRoll <= 20) {
      const request = this.activePhysicalRoll;
      this.activePhysicalRoll = null;
      clearTimeout(request.timeout);
      request.resolve({ result: this.lastRoll, active: true });
      this.pumpRollQueue();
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
      this.rejectPendingRolls(new Error("GoDice disconnected before the physical roll was received."));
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
    };
    this.dice.onFakeStable = (_diceId, value) => {
      this.lastRoll = Number(value);
      const resultEl = this.panel?.querySelector("[data-godice-result]");
      if (resultEl) resultEl.textContent = String(this.lastRoll);
      this.setStatus(`Movement detected (${value}); waiting for a confirmed roll.`);
    };
    this.dice.onTiltStable = (_diceId, _xyz, value) => {
      this.lastRoll = Number(value);
      const resultEl = this.panel?.querySelector("[data-godice-result]");
      if (resultEl) resultEl.textContent = String(this.lastRoll);
      this.setStatus(`Die settled tilted (${value}); waiting for a flat roll.`);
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

  requestPhysicalD20() {
    if (!this.connected) return Promise.reject(new Error("Connect the GoDice d20 first."));
    return new Promise((resolve, reject) => {
      this.rollQueue.push({ resolve, reject });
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
      request.reject(new Error("Timed out waiting for a confirmed physical d20 roll."));
      this.setStatus("Physical roll timed out. Try the Foundry roll again.");
      this.pumpRollQueue();
    }, 120000);
    this.activePhysicalRoll = request;
    this.setStatus("Foundry is waiting: roll your physical d20.");
    this.dice.setLed([255, 150, 0], [255, 150, 0]);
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

  installNativeD20Integration() {
    const baseDie = CONFIG.Dice?.D20Die;
    if (!baseDie || this.originalD20Die) {
      console.warn(`[${MODULE_ID}] D&D5e D20Die class not found; native integration was not installed.`);
      return false;
    }

    this.originalD20Die = baseDie;
    const bridge = this;
    class GoDiceD20Die extends baseDie {
      async roll(options = {}) {
        if (!bridge.nativeD20Enabled || !bridge.connected || options.maximize || options.minimize) {
          return super.roll(options);
        }
        const count = Math.max(1, Number(this.number) || 1);
        const results = [];
        for (let i = 0; i < count; i++) {
          results.push(await bridge.requestPhysicalD20());
        }
        return results.length === 1 ? results[0] : results;
      }
    }

    CONFIG.Dice.D20Die = GoDiceD20Die;
    console.info(`[${MODULE_ID}] Native Foundry/D&D5e d20 integration installed.`);
    this.updatePanel();
    return true;
  }

  toggleNativeD20() {
    if (this.activePhysicalRoll || this.rollQueue.length) {
      this.setStatus("Finish the pending physical roll before changing this setting.");
      return;
    }
    this.nativeD20Enabled = !this.nativeD20Enabled;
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
    panel.innerHTML = `
      <header>
        <strong>Bluetooth Dice</strong>
        <button type="button" data-godice-close aria-label="Hide panel">×</button>
      </header>
      <div class="godice-status" data-godice-status>${this.status}</div>
      <div class="godice-result-wrap">
        <span>Last physical d20</span>
        <output data-godice-result>${this.lastRoll ?? "—"}</output>
      </div>
      <div class="godice-pending" data-godice-pending>No pending rolls</div>
      <div class="godice-actions">
        <button type="button" data-godice-connect>Connect d20</button>
        <button type="button" data-godice-disconnect>Disconnect</button>
      </div>
      <div class="godice-actions godice-native-actions">
        <button type="button" data-godice-native>Native d20: ON</button>
      </div>
      <small>Direct Bluetooth · experimental</small>
    `;
    document.body.appendChild(panel);
    this.panel = panel;

    panel.querySelector("[data-godice-connect]").addEventListener("click", () => this.connect());
    panel.querySelector("[data-godice-disconnect]").addEventListener("click", () => this.disconnect());
    panel.querySelector("[data-godice-native]").addEventListener("click", () => this.toggleNativeD20());
    panel.querySelector("[data-godice-close]").addEventListener("click", () => {
      panel.remove();
      this.panel = null;
    });
    this.updatePanel();
  }
}

Hooks.once("ready", async () => {
  if (!game.modules.get(MODULE_ID)?.active) return;

  const bridge = new FoundryBluetoothDice();
  game.modules.get(MODULE_ID).api = {
    openPanel: () => bridge.renderPanel(),
    connect: () => bridge.connect(),
    disconnect: () => bridge.disconnect(),
    getLastRoll: () => bridge.lastRoll,
    getPendingRollCount: () => bridge.rollQueue.length + (bridge.activePhysicalRoll ? 1 : 0),
    setNativeD20Enabled: (enabled) => {
      bridge.nativeD20Enabled = Boolean(enabled);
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

  if (game.system.id === "dnd5e") bridge.installNativeD20Integration();
});
