const MODULE_ID = "foundry-bluetooth-dice";
const GODICE_API_URL = new URL("../godice.js", import.meta.url).href;
const EVENT_KEYS=["straight","advantage","disadvantage","waiting","registered","nat20","nat1","error"];
const EVENT_LABELS={straight:"Straight Roll",advantage:"Advantage",disadvantage:"Disadvantage",waiting:"Expecting Roll",registered:"Registered Result",nat20:"Natural 20",nat1:"Natural 1",error:"Error / Reroll"};
const DEFAULT_LIGHTING=Object.fromEntries(EVENT_KEYS.map(k=>[k,{flash:false,speed:500,colorCount:k==="nat20"?4:1,colors:k==="nat20"?["#ff0000","#00ff00","#0000ff","#ff00ff"]:["#00b4ff","#00b4ff","#00b4ff","#00b4ff"]}]));
const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;
class GoDiceSettingsForm extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "godice-settings",
    classes: ["godice-settings"],
    window: { title: "GoDice Settings", resizable: true },
    position: { width: 620 },
    tag: "div",
    actions: { connect: GoDiceSettingsForm._onConnect, disconnect: GoDiceSettingsForm._onDisconnect, save: GoDiceSettingsForm._onSave }
  };
  static PARTS = { main: { template: "modules/" + MODULE_ID + "/templates/settings.html" } };

  static async _onConnect(_event, _target) {
    const bridge = game.modules.get(MODULE_ID)?.api?.bridge;
    if (!bridge) return ui.notifications.error("GoDice bridge is not ready.");
    await bridge.connect();
    await this.render({ force: true });
  }
  static async _onDisconnect(_event, _target) {
    const bridge = game.modules.get(MODULE_ID)?.api?.bridge;
    if (!bridge) return ui.notifications.error("GoDice bridge is not ready.");
    bridge.disconnect();
    await this.render({ force: true });
  }
  async _prepareContext(_options) {
    const bridge = game.modules.get(MODULE_ID)?.api?.bridge;
    if (!bridge) throw new Error("GoDice bridge is not ready.");
    return {
      events: EVENT_KEYS.map(key => ({ key, label: EVENT_LABELS[key], ...bridge.getLighting(key) })),
      connected: bridge.connected,
      battery: bridge.batteryLevel
    };
  }
  static async _onSave(_event, _target) {
    const root = this.element;
    if (!root) return ui.notifications.error("GoDice settings window is not rendered.");
    const lighting = {};
    for (const key of EVENT_KEYS) {
      const read = name => root.querySelector(`[name="${key}.${name}"]`);
      const flash = read("flash");
      const speed = read("speed");
      const count = read("colorCount");
      lighting[key] = {
        flash: Boolean(flash?.checked),
        speed: Math.max(80, Math.min(2000, Number(speed?.value) || 500)),
        colorCount: Math.max(1, Math.min(4, Number(count?.value) || 1)),
        colors: [1, 2, 3, 4].map(i => read("color" + i)?.value || DEFAULT_LIGHTING[key].colors[i - 1] || "#00b4ff")
      };
    }
    await game.settings.set(MODULE_ID, "lighting", lighting);
    game.modules.get(MODULE_ID)?.api?.bridge?.applyCurrentLed();
    ui.notifications.info("GoDice lighting preferences saved.");
  }
}

class FoundryBluetoothDice {
  constructor() {
    this.dice = null;
    this.batteryLevel = null;
    this.sessions = new WeakMap();
    this.chatSession = null;
    this.ledTimer = null;
    this.currentLedEvent = "straight";
    this.apiLoaded = false;
    this.panel = null;
    this.status = "API loading…";
    this.lastRoll = null;
    this.nativeD20Enabled = true;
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
      if (request.session) { request.session.received++; this.updateWaitCard(request.session); }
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
    const originalSendMessage = this.dice.sendMessage.bind(this.dice);
    this.dice._writeQueue = Promise.resolve();
    this.dice.sendMessage = (bytes) => {
      const queued = this.dice._writeQueue.then(() => originalSendMessage(bytes));
      this.dice._writeQueue = queued.catch(error => console.warn("[GoDice] Bluetooth write failed:", error));
      this.dice._lastSendPromise = queued;
      return queued;
    };
    const originalSetLed = this.dice.setLed.bind(this.dice);
    this.dice.setLed = (led1, led2) => { originalSetLed(led1, led2); return this.dice._lastSendPromise; };
    this.dice.setDieType(window.GoDice.diceTypes.D20);

    this.dice.onDiceConnected = (diceId) => {
      this.setStatus("Connected — GoDice d20 ready.");
      this.applyLed("straight");
      this.dice.getBatteryLevel();
      console.info(`[${MODULE_ID}] Connected GoDice device:`, diceId);
    };
    this.dice.onBatteryLevel = (_diceId, level) => { this.batteryLevel = Number(level); this.setStatus("Connected · battery " + this.batteryLevel + "%"); };
    this.dice.onDiceDisconnected = () => {
      this.setStatus("Disconnected. Connect again to resume.");
      this.rejectPendingRolls(new Error("GoDice disconnected before the physical roll was received."));
    };
    this.dice.onRollStart = () => {
      this.setStatus(this.activePhysicalRoll ? "Rolling — waiting for the die to settle…" : "Rolling…");
      this.applyLed("waiting");
    };
    this.dice.onStable = (_diceId, value) => {
      this.setResult(value);
      if (this.activePhysicalRoll) this.setStatus(`Physical d20 result received: ${value}`);
      else this.setStatus(`Roll captured: ${value}`);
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

  requestPhysicalD20(fallbackRoll, session) {
    if (session?.fallback || !this.connected) return Promise.resolve().then(() => fallbackRoll());
    return new Promise((resolve, reject) => {
      this.rollQueue.push({ resolve, reject, fallbackRoll, session });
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
      this.failRollSession(request.session, "Timed out waiting for the die.");
      this.applyLed("error");
      this.setStatus("Physical roll timed out. Try the Foundry roll again.");
      this.pumpRollQueue();
    }, 120000);
    this.activePhysicalRoll = request;
    this.setStatus("Foundry is waiting: roll your physical d20.");
    this.applyLed("waiting");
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
      async _roll(options = {}) {
        if (!bridge.nativeD20Enabled || !bridge.connected || options.maximize || options.minimize) {
          return super._roll(options);
        }
        bridge.setLedForRollMode(this);
        const mods = Array.isArray(this.modifiers) ? this.modifiers : [];
        const eventKey = mods.some(mod => /^kh/.test(mod)) && Number(this.number) >= 2 ? "advantage" : mods.some(mod => /^kl/.test(mod)) && Number(this.number) >= 2 ? "disadvantage" : "straight";
        let session = bridge.sessions.get(this);
        if (!session || session.closed) { session = await bridge.createRollSession(this, eventKey); bridge.sessions.set(this, session); }
        const result = await bridge.requestPhysicalD20(() => super._roll(options), session);
        session.completed++;
        bridge.updateWaitCard(session);
        if (session.completed >= session.expected) { session.closed = true; if (bridge.chatSession === session) bridge.chatSession = null; bridge.applyLed("registered"); }
        return result;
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
      request.session && (request.session.fallback = true);
      request.resolve(request.fallbackRoll());
    } catch (error) {
      request.reject(error);
      this.setStatus(`Backup roll failed: ${error.message}`);
    }
    this.applyLed("error");
    this.pumpRollQueue();
  }

  setLedForRollMode(die) {
    if (!this.dice) return;
    const mods = Array.isArray(die.modifiers) ? die.modifiers : [];
    if (mods.some(mod => /^kh/.test(mod)) && Number(die.number) >= 2) {
      this.applyLed("advantage"); // advantage
    } else if (mods.some(mod => /^kl/.test(mod)) && Number(die.number) >= 2) {
      this.applyLed("disadvantage"); // disadvantage
    } else {
      this.applyLed("straight"); // straight
    }
  }

  setLedForResult(value) {
    if (!this.dice || !Number.isInteger(value)) return;
    this.applyLed(value === 20 ? "nat20" : value === 1 ? "nat1" : "registered");
  }

  getLighting(key) { const saved=game.settings.get(MODULE_ID,"lighting")||{}; return {...DEFAULT_LIGHTING[key],...(saved[key]||{}),colors:[...(saved[key]?.colors||DEFAULT_LIGHTING[key].colors)]}; }
  hexToRgb(hex) { const h=String(hex||"#00b4ff").replace("#","");const f=h.length===3?h.split("").map(x=>x+x).join(""):h;return [parseInt(f.slice(0,2),16)||0,parseInt(f.slice(2,4),16)||0,parseInt(f.slice(4,6),16)||0]; }
  stopLedAnimation() { if(this.ledTimer!==null){clearTimeout(this.ledTimer);this.ledTimer=null;} }
  applyCurrentLed() { this.applyLed(this.currentLedEvent); }
  applyLed(key) { if(!this.dice||!this.connected)return;this.currentLedEvent=key;this.stopLedAnimation();const cfg=this.getLighting(key),colors=cfg.colors.slice(0,cfg.colorCount).map(x=>this.hexToRgb(x));if(!colors.length)return;if(!cfg.flash){this.dice.setLed(colors[0],colors[0]);return;}let i=0;const speed=Math.max(80,Number(cfg.speed)||500);const pulse=()=>{if(!this.dice||!this.connected||this.ledTimer===null)return;const color=colors[i++%colors.length];Promise.resolve(this.dice.setLed(color,color)).finally(()=>{if(this.ledTimer!==null)this.ledTimer=setTimeout(pulse,speed);});};this.ledTimer=-1;pulse();}
  async createRollSession(die,eventKey) {
    const expected=Math.max(1,Math.min(4,Number(die.number)||1));
    const s={id:foundry.utils.randomID(),expected,received:0,completed:0,eventKey,fallback:false,closed:false,message:null};
    const prior=this.chatSession;
    if(prior&&!prior.closed){
      s.fallback=true;
      await ChatMessage.create({content:"<p>GoDice is already waiting on another check. This overlapping roll was handled by Foundry.</p>",whisper:[game.user.id],speaker:ChatMessage.getSpeaker()});
      return s;
    }
    this.chatSession=s;this.applyLed("waiting");
    const content='<section class="godice-wait-card"><h3>Waiting for '+EVENT_LABELS[eventKey]+'</h3><p data-godice-progress>Waiting for '+expected+' physical roll'+(expected===1?"":"s")+' · 0 / '+expected+' received</p><p><button type="button" data-godice-fallback="'+s.id+'">Use Foundry Roll</button> <button type="button" data-godice-cancel="'+s.id+'">Cancel</button></p></section>';
    s.message=await ChatMessage.create({content,whisper:[game.user.id],speaker:ChatMessage.getSpeaker()});
    return s;
  }
  updateWaitCard(s) { if(!s?.message)return;const progress=s.received+" / "+s.expected+" physical rolls received";const content=s.message.content.replace(/<p data-godice-progress>.*?<\/p>/, '<p data-godice-progress>'+progress+'</p>');s.message.update({content}); }
  failRollSession(s,message) { if(!s||s.closed)return;s.closed=true;if(this.chatSession===s)this.chatSession=null;this.setStatus(message); }
  useFoundryFallback(id) { const s=this.chatSession;if(!s||s.id!==id)return;s.fallback=true;if(this.activePhysicalRoll?.session===s){const r=this.activePhysicalRoll;clearTimeout(r.timeout);this.activePhysicalRoll=null;r.resolve(r.fallbackRoll());}for(const r of this.rollQueue.filter(x=>x.session===s))r.resolve(r.fallbackRoll());this.rollQueue=this.rollQueue.filter(x=>x.session!==s);this.applyLed("error");this.setStatus("Using Foundry's random roll for this check."); }
  cancelRollSession(id) { const s=this.chatSession;if(!s||s.id!==id)return;s.closed=true;const err=new Error("Physical roll cancelled.");if(this.activePhysicalRoll?.session===s){clearTimeout(this.activePhysicalRoll.timeout);this.activePhysicalRoll.reject(err);this.activePhysicalRoll=null;}for(const r of this.rollQueue.filter(x=>x.session===s))r.reject(err);this.rollQueue=this.rollQueue.filter(x=>x.session!==s);this.chatSession=null;this.setStatus("Roll cancelled.");this.pumpRollQueue(); }
  installChatRollActions() { Hooks.on("renderChatMessage",(message,html)=>{html.find("[data-godice-fallback]").on("click",e=>{e.preventDefault();this.useFoundryFallback(e.currentTarget.dataset.godiceFallback);});html.find("[data-godice-cancel]").on("click",e=>{e.preventDefault();this.cancelRollSession(e.currentTarget.dataset.godiceCancel);});}); }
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
      <small>Direct Bluetooth · experimental</small>
    `;
    document.body.appendChild(panel);
    this.panel = panel;

    panel.querySelector("[data-godice-connect]").addEventListener("click", () => this.connect());
    panel.querySelector("[data-godice-disconnect]").addEventListener("click", () => this.disconnect());
    panel.querySelector("[data-godice-native]").addEventListener("click", () => this.toggleNativeD20());
    panel.querySelector("[data-godice-fallback]").addEventListener("click", () => this.useFoundryFallback());
    this.makePanelDraggable(panel);
    panel.querySelector("[data-godice-close]").addEventListener("click", () => {
      panel.remove();
      this.panel = null;
    });
    this.updatePanel();
  }
}

Hooks.once("init",()=>{game.settings.register(MODULE_ID,"lighting",{scope:"world",config:false,type:Object,default:DEFAULT_LIGHTING});game.settings.register(MODULE_ID,"nativeD20",{scope:"world",config:true,type:Boolean,default:true,name:"Use GoDice for native d20 rolls",hint:"When enabled and connected, physical d20 faces feed native D&D5e rolls."});game.settings.registerMenu(MODULE_ID,"configure",{name:"GoDice lighting and device",label:"Configure GoDice",hint:"Connection, battery, and per-event LED colors/animations.",icon:"fas fa-dice-d20",type:GoDiceSettingsForm,restricted:true});});
Hooks.once("ready", async () => {
  if (!game.modules.get(MODULE_ID)?.active) return;

  const bridge = new FoundryBluetoothDice();
  bridge.nativeD20Enabled = game.settings.get(MODULE_ID,"nativeD20");
  game.modules.get(MODULE_ID).api = {
    bridge,
    openPanel: () => ui.notifications.info("GoDice controls are now in Settings → Configure GoDice."),
    connect: () => bridge.connect(),
    disconnect: () => bridge.disconnect(),
    getLastRoll: () => bridge.lastRoll,
    getPendingRollCount: () => bridge.rollQueue.length + (bridge.activePhysicalRoll ? 1 : 0),
    setNativeD20Enabled: (enabled) => { bridge.nativeD20Enabled = Boolean(enabled); game.settings.set(MODULE_ID,"nativeD20",bridge.nativeD20Enabled); }
  };

  bridge.installChatRollActions();
  try {
    await bridge.loadApi();
    bridge.setStatus("API ready. Open Settings → Configure GoDice to connect.");
  } catch (error) {
    console.error(`[${MODULE_ID}] API load failed:`, error);
    bridge.setStatus("API load failed. Check internet access and console.");
  }

  if (game.system.id === "dnd5e") bridge.installNativeD20Integration();
});
