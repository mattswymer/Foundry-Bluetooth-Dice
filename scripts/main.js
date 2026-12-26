const MODULE_ID = "foundry-bluetooth-dice";
const GODICE_API_URL = "https://raw.githubusercontent.com/ParticulaCode/GoDiceJavaScriptAPI/main/godice.js";

class FoundryBluetoothDice {
  constructor() {
    this.dice = null;
    this.apiLoaded = false;
    this.panel = null;
    this.status = "API loading…";
    this.lastRoll = null;
  }

  async loadApi() {
    if (this.apiLoaded) return true;
    if (typeof GoDice !== "undefined") {
      this.apiLoaded = true;
      return true;
    }

    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = GODICE_API_URL;
      script.async = true;
      script.onload = () => {
        this.apiLoaded = typeof GoDice !== "undefined";
        if (this.apiLoaded) resolve(true);
        else reject(new Error("GoDice API loaded, but GoDice class was not found."));
      };
      script.onerror = () => reject(new Error("Could not load the official GoDice JavaScript API."));
      document.head.appendChild(script);
    });
  }

  setStatus(message) {
    this.status = message;
    const statusEl = this.panel?.querySelector("[data-godice-status]");
    if (statusEl) statusEl.textContent = message;
  }

  setResult(value) {
    this.lastRoll = Number(value);
    const resultEl = this.panel?.querySelector("[data-godice-result]");
    if (resultEl) resultEl.textContent = String(this.lastRoll);
    console.info(`[${MODULE_ID}] Physical GoDice roll: ${this.lastRoll}`);
  }

  async connect() {
    if (!this.apiLoaded) {
      this.setStatus("API is still loading. Try again in a moment.");
      return;
    }
    if (this.dice?.bluetoothDevice?.gatt?.connected) {
      this.setStatus("Already connected.");
      return;
    }

    this.dice = new GoDice();
    this.dice.setDieType(GoDice.diceTypes.D20);

    this.dice.onDiceConnected = (diceId) => {
      this.setStatus("Connected — GoDice d20 ready.");
      this.dice.setLed([0, 180, 255], [0, 180, 255]);
      console.info(`[${MODULE_ID}] Connected GoDice device:`, diceId);
    };
    this.dice.onDiceDisconnected = () => {
      this.setStatus("Disconnected. Connect again to resume.");
    };
    this.dice.onRollStart = () => {
      this.setStatus("Rolling…");
      this.dice.pulseLed(3, 18, 12, [255, 150, 0]);
    };
    this.dice.onStable = (_diceId, value) => {
      this.setResult(value);
      this.setStatus(`Roll captured: ${value}`);
      this.dice.setLed([0, 180, 80], [0, 180, 80]);
    };
    this.dice.onFakeStable = (_diceId, value) => {
      this.setResult(value);
      this.setStatus(`Movement captured (not a confirmed roll): ${value}`);
    };
    this.dice.onTiltStable = (_diceId, _xyz, value) => {
      this.setResult(value);
      this.setStatus(`Die settled tilted: ${value}`);
    };
    this.dice.onMoveStable = (_diceId, value) => {
      this.setResult(value);
      this.setStatus(`Die moved: ${value}`);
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
    try {
      this.dice.setLed(null, null);
      this.dice.onDisconnectButtonClick();
    } catch (error) {
      console.warn(`[${MODULE_ID}] Disconnect issue:`, error);
    }
    this.dice = null;
    this.setStatus("Disconnected.");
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
      <div class="godice-actions">
        <button type="button" data-godice-connect>Connect d20</button>
        <button type="button" data-godice-disconnect>Disconnect</button>
      </div>
      <small>Direct Bluetooth · experimental</small>
    `;
    document.body.appendChild(panel);
    this.panel = panel;

    panel.querySelector("[data-godice-connect]").addEventListener("click", () => this.connect());
    panel.querySelector("[data-godice-disconnect]").addEventListener("click", () => this.disconnect());
    panel.querySelector("[data-godice-close]").addEventListener("click", () => panel.remove());
  }
}

Hooks.once("ready", async () => {
  if (!game.modules.get(MODULE_ID)?.active) return;

  const bridge = new FoundryBluetoothDice();
  game.modules.get(MODULE_ID).api = {
    openPanel: () => bridge.renderPanel(),
    connect: () => bridge.connect(),
    disconnect: () => bridge.disconnect(),
    getLastRoll: () => bridge.lastRoll
  };

  bridge.renderPanel();
  try {
    await bridge.loadApi();
    bridge.setStatus("API ready. Connect your GoDice d20.");
  } catch (error) {
    console.error(`[${MODULE_ID}] API load failed:`, error);
    bridge.setStatus("API load failed. Check internet access and console.");
  }
});
