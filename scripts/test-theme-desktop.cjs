// Drive both themes through the real application using a disposable project and profile.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {app, BrowserWindow, nativeTheme, dialog} = require("electron");
const {createDocument, serializeProject} = require("../dist/core/model");
const {addComponent, addShape, addAnnotation, addWire} = require("../dist/core/editor");
const {parseDeviceLibrary, loadDeviceLibrary} = require("../dist/core/library");
const raw = require("../src/renderer/assets/device-libraries/drawic-built-in.drawiclib.json");
const library = loadDeviceLibrary(parseDeviceLibrary(raw));
const profile = fs.mkdtempSync(path.join(os.tmpdir(),"drawic-theme-"));
app.setPath("userData",profile);
let doc = createDocument({pageId:"page"});
const symbol = library.byId.get("resistor");
doc = addComponent(doc,"page",{id:"r1",symbol,showValue:true,point:{x:120,y:100}});
doc = addComponent(doc,"page",{id:"r2",symbol,showValue:true,point:{x:250,y:100}});
doc = addWire(doc,"page",{id:"w1",points:[{x:120,y:120},{x:120,y:160},{x:250,y:160},{x:250,y:120}],
  startAnchor:{deviceId:"r1",pinId:"2"},endAnchor:{deviceId:"r2",pinId:"2"}});
doc.pages[0].nets[0].color="#087e93";
doc=addShape(doc,"page",{id:"note",x:145,y:190,width:130,height:65,kind:"note"});
doc.pages[0].shapes[0].text = "Bias point\nVOUT = 2.5 V";
doc=addAnnotation(doc,"page",{id:"net",kind:"net",wireId:"w1",text:"VOUT",point:{x:165,y:154}});
doc=addAnnotation(doc,"page",{id:"label",kind:"text",text:"Bias network",point:{x:90,y:45}});
const file=path.join(profile,"workspace.drawic.json");
fs.writeFileSync(file,serializeProject(doc)); process.argv.push(file);
const recovery=path.join(profile,"recovery");
fs.mkdirSync(recovery);fs.copyFileSync(file,path.join(recovery,"previous.drawic.json"));
fs.writeFileSync(path.join(recovery,"latest.json"),JSON.stringify({file:"previous.drawic.json",savedAt:doc.modifiedAt,projectId:doc.id}));
const customRecord={...raw.devices[0],id:"custom-theme",title:"Bench symbol"};
const user={...raw,id:"drawic-user",devices:[customRecord]};
fs.mkdirSync(path.join(profile,"device-libraries"));
fs.writeFileSync(path.join(profile,"device-libraries","user.drawiclib.json"),JSON.stringify(user));
const incoming=path.join(profile,"incoming.drawiclib.json");
fs.writeFileSync(incoming,JSON.stringify({...user,devices:[{...customRecord,title:"Imported bench symbol"}]}));
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[incoming]});
require("../dist/main/main");
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,description) {
  for(let i=0;i<100;i++){const value=await fn();if(value)return value;await wait(40);}
  throw new Error("Timed out: "+description);
}

// Inspect text against the painted ancestor backgrounds. Document ink, disabled
// controls and invisible contents are outside the chrome contrast check.
function auditText(selector) {
  const root=document.querySelector(selector);
  if(!root)throw new Error("Missing "+selector);
  // Chromium may serialize Radix colors as display-p3. Read sRGB pixels for WCAG luminance.
  const pixel = document.createElement("canvas").getContext("2d", {willReadFrequently:true});
  const colors = new Map();
  function color(value) {
    if (!colors.has(value)) {
      pixel.clearRect(0,0,1,1);
      pixel.fillStyle = value;
      pixel.fillRect(0,0,1,1);
      const [r,g,b,a] = pixel.getImageData(0,0,1,1).data;
      colors.set(value,[r,g,b,a/255]);
    }
    return colors.get(value);
  }
  const luminance=rgb=>rgb.slice(0,3).map(c=>c/255).map(c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4)
    .reduce((sum,value,i)=>sum+value*[0.2126,0.7152,0.0722][i],0);
  const failures=[];
  for(const el of [root,...root.querySelectorAll("*")]){
    if(!(el instanceof HTMLElement)||el.closest('svg,:disabled,.sr-only')||!el.getBoundingClientRect().height)continue;
    if(![...el.childNodes].some(n=>n.nodeType===3 && n.textContent.trim()) && !el.matches('input:not([type="color"]),textarea'))continue;
    let bg=[255,255,255], chain=[];
    for(let e=el;e;e=e.parentElement)chain.unshift(getComputedStyle(e));
    if(chain.some(s=>s.visibility==="hidden"||s.display==="none"||Number(s.opacity)<0.9))continue;
    for(const s of chain){const [r,g,b,a=1]=color(s.backgroundColor);if(r!==undefined)bg=[r,g,b].map((c,i)=>c*a+bg[i]*(1-a));}
    const style=getComputedStyle(el), fg=color(style.color), l1=luminance(fg),l2=luminance(bg);
    const ratio=(Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05);
    if(ratio<4.49)failures.push([el.tagName,el.className,el.textContent.slice(0,32),ratio.toFixed(2)]);
  }
  return failures.slice(0,8);
}
async function run() {
  await app.whenReady();
  const win=await until(()=>BrowserWindow.getAllWindows()[0],"window");
  win.webContents.setBackgroundThrottling(false);
  const js=code=>win.webContents.executeJavaScript(code);
  const exists=s=>until(()=>js("Boolean(document.querySelector("+JSON.stringify(s)+"))"),s);
  const click=async s=>{await exists(s);await js("document.querySelector("+JSON.stringify(s)+").click()");await wait(65);};
  const key=async k=>{await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{cancelable:true,key:"+JSON.stringify(k)+",bubbles:true}))");await wait(40);};
  const choose=async theme=>{
    if(await js("document.documentElement.dataset.theme")===theme && nativeTheme.themeSource!==theme) await click(".window-theme-button");
    if(await js("document.documentElement.dataset.theme")!==theme) await click(".window-theme-button");
    await until(()=>js("document.documentElement.dataset.theme==="+JSON.stringify(theme)),theme);
  };
  const clickText=async(scope,title)=>{
    await js(`(()=>{const button=Array.from(document.querySelector(${JSON.stringify(scope)}).querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(title)});if(!button)throw new Error('Missing button '+${JSON.stringify(title)});button.click()})()`);
    await wait(65);
  };
  const reload = async () => {
    const loaded = new Promise(resolve => win.webContents.once("did-finish-load", resolve));
    win.webContents.reload();
    await loaded;
  };
  const zoomLabel = () => js("document.querySelector('.status-bar .canvas-zoom-reset').textContent");
  async function fileCommand(title, theme) {
    await exists(".file-menu");
    await js("document.querySelector('.file-menu').focus()");
    await key("Enter");
    const menu = '[role="menu"][data-state="open"]';
    await exists(menu);
    if (theme) await inspect(theme + "-file-menu", menu);
    const commands = await js(`Array.from(document.querySelectorAll('${menu} [role=menuitem]'), el => el.textContent.trim())`);
    assert(commands.includes(title), "Missing File command " + title);
    await js(`document.querySelectorAll('${menu} [role=menuitem]')[${commands.indexOf(title)}].click()`);
    await until(() => js(`!document.querySelector('${menu}')`), "File menu closed");
  }
  const captureDir=process.env.DRAWIC_THEME_CAPTURE_DIR;
  const issues=[], seen=[];
  async function inspect(name,scope,capture=false){
    await exists(scope);
    // Inspect the fully painted surface, including the menu/dialog entrance transition.
    await js(`Promise.all(document.querySelector(${JSON.stringify(scope)}).getAnimations({subtree:true})
      .filter(animation => animation.effect.getTiming().iterations !== Infinity)
      .map(animation => animation.finished.catch(() => {}))).then(() => true)`);
    const findings=await js("("+auditText.toString()+")("+JSON.stringify(scope)+")");
    if(findings.length)issues.push([name,findings]);
    seen.push(name);
    if(capture && captureDir){fs.mkdirSync(captureDir,{recursive:true});fs.writeFileSync(path.join(captureDir,name+".png"),(await win.webContents.capturePage()).toPNG());}
  }
  async function pointer(selector,button=0) {
    await js(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}),r=el.getBoundingClientRect();
      for(const type of ['pointerdown','pointerup'])el.dispatchEvent(new PointerEvent(type,{bubbles:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2,pointerId:5,pointerType:'mouse',button:${button},buttons:type==='pointerup'?0:${button===2?2:1}}));})()`);
    await wait(60);
  }
  // Use Chromium hit testing. Dispatching straight to the SVG element misses
  // overlays and pointer-events rules that make original artwork unreachable.
  async function hitArtwork(selector, drag = 0) {
    await exists(selector);
    const {x, y, hit} = await js(`(() => {
      const e = document.querySelector(${JSON.stringify(selector)});
      const {x,y} = e.getPointAtLength(e.getTotalLength()*.3).matrixTransform(e.getScreenCTM());
      return {x,y,hit:document.elementFromPoint(x,y) === e};
    })()`);
    assert(hit, "visible artwork accepts pointer events: " + selector);
    const mouse=(type, dx, buttons)=>win.webContents.debugger.sendCommand("Input.dispatchMouseEvent", {
      type,x:x+dx,y,button:"left",buttons,clickCount:1,
    });
    await mouse("mousePressed",0,1);
    if (drag) await mouse("mouseMoved",drag,1);
    await mouse("mouseReleased",drag,0);
    await exists(".device-editor-art [data-svg-selected]");
  }
  async function shortcut(key) {
    const modifiers = process.platform === "darwin" ? 4 : 2;
    for (const type of ["keyDown","keyUp"]) {
      await win.webContents.debugger.sendCommand("Input.dispatchKeyEvent", {
        type,key,code:"Key"+key.toUpperCase(),modifiers,windowsVirtualKeyCode:key.toUpperCase().charCodeAt(0),
      });
    }
    await wait(60);
  }
  await exists('[data-node-id="r1"]');
  win.webContents.debugger.attach();
  const emulate = value => win.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", {
    features:[{name:"prefers-color-scheme",value}],
  });
  await js("localStorage.setItem('drawic.theme','system')");
  await reload();
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});
  await fileCommand("Open");
  await exists('[data-node-id="r1"]');
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:[incoming]});
  await emulate("light"); await until(()=>js("document.documentElement.dataset.theme==='light'"),"initial system theme");
  assert.equal(nativeTheme.themeSource,"system");
  assert.equal(await js("document.documentElement.dataset.theme"),"light");
  await emulate("dark");await until(()=>js("document.documentElement.dataset.theme==='dark'"),"system change");
  // Keep every review width reproducible even when the native display is smaller.
  async function viewport(width, height) {
    await win.webContents.debugger.sendCommand("Emulation.setDeviceMetricsOverride", {
      width, height, deviceScaleFactor: 1, mobile: false,
    });
    await until(() => js("innerWidth === " + width), "viewport " + width);
    await js("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
  }
  await viewport(1899,984);
  await choose("light");
  await inspect("light-recovery", ".recovery-banner");
  const recoveryCenters = await js(`Array.from(document.querySelectorAll(".recovery-banner button"), button => {
    const rect = button.getBoundingClientRect();
    return rect.top + rect.height / 2;
  })`);
  assert.equal(recoveryCenters.length, 2);
  assert(Math.abs(recoveryCenters[0] - recoveryCenters[1]) < 1, "recovery buttons share a centerline");
  await clickText(".recovery-banner", "Dismiss");
  await until(() => js("!document.querySelector('.recovery-banner')"), "recovery dismissed");
  await checkWorkspaceRows("wide-light");
  await inspect("wide-light-toolbar", ".app-toolbar", true);
  await viewport(1280,800);
  await checkWorkspaceRows("medium-light");
  const darkPaint = new Map();
  async function checkLibraryControl(theme, selector) {
    const paint = await js(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      const owner = el.closest(".radix-themes");
      return [owner?.classList.contains(${JSON.stringify(theme)}), getComputedStyle(el).color];
    })()`);
    assert(paint[0], selector + " inherits " + theme);
    if (theme === "dark") darkPaint.set(selector, paint[1]);
    else assert.notEqual(paint[1], darkPaint.get(selector), selector + " changes paint");
  }
  async function checkWorkspaceRows(name) {
    await click('[aria-label="Device filters"][aria-expanded=false]');
    await inspect(name + "-filters", ".device-filters");
    const geometry = await js(`(() => {
      const rect = el => {
        const {x,y,width,height,bottom,right} = el.getBoundingClientRect();
        return {x,y,width,height,bottom,right,center: y + height/2,
          label: el.getAttribute("aria-label") || el.className,
          reachable: el.disabled || el.contains(document.elementFromPoint(x + width/2, y + height/2))};
      };
      const all = selector => Array.from(document.querySelectorAll(selector), rect);
      return {
        width: innerWidth, height: innerHeight,
        title: rect(document.querySelector(".window-titlebar")),
        groups: all(".window-titlebar-drag, .app-toolbar .tool-group, .window-titlebar-actions"),
        buttons: all(".window-titlebar button"),
        tools: all(".app-toolbar .tool-button"),
        actions: all(".window-titlebar .agent-trigger, .window-titlebar .window-theme-button"),
        nativeControls: all(".window-theme-button, .window-control"),
        fields: all(".library-panel .rt-TextFieldRoot, .library-panel .filter-select"),
        filterLabelsFit: Array.from(document.querySelectorAll(".device-filters .filter-select"), trigger => {
          const range = document.createRange();
          const label = trigger.querySelector("span");
          range.selectNodeContents(label);
          const box = range.getBoundingClientRect(), bounds = trigger.getBoundingClientRect();
          return box.width > 0 && box.left >= bounds.left && box.right <= bounds.right &&
            box.height <= parseFloat(getComputedStyle(trigger).fontSize) * 1.8;
        }),
        footer: rect(document.querySelector(".status-bar")),
        footerGroups: all(".status-bar .page-bar, .status-bar .erc-trigger, .status-bar .console-toggle, .status-bar .canvas-controls"),
        pageControls: all(".status-bar .page-tab, .status-bar .page-add"),
        viewControls: all(".status-bar .canvas-controls button"),
        canvas: rect(document.querySelector(".schematic-canvas")),
        inspector: document.querySelector(".properties-panel") && rect(document.querySelector(".properties-panel")),
      };
    })()`);
    const {tools, fields, pageControls, title, footer, width, nativeControls} = geometry;
    function checkRow(row, bounds, clickable = false) {
      let previous;
      for (const item of row) {
        const reason = name + " at " + width + "px: " + item.label;
        assert(item.width > 0 && item.height > 0 && item.x >= 0 && item.right <= width + 0.5 &&
          item.y >= bounds.y && item.bottom <= bounds.bottom, reason + " is not fully visible");
        assert(!previous || previous.right <= item.x + 0.5, reason + " overlaps " + previous?.label);
        if (clickable) assert(item.reachable, reason + " is obscured");
        previous = item;
      }
    }
    assert.equal(geometry.groups.length, 5, "window drag area, three command groups, window actions");
    assert.equal(geometry.actions.length, 2, "Agent and theme actions are both present");
    checkRow(geometry.groups, title);
    checkRow(geometry.buttons, title, true);
    assert(tools.length >= 14, "all toolbar commands are present");
    // Captions and dropdown arrows use extra width, while icons share a baseline.
    for (const tool of tools) {
      assert(tool.width >= 28 && tool.height === tools[0].height &&
        Math.abs(tool.y - tools[0].y) < 1, "toolbar commands share an aligned hit area");
    }
    const [themeButton, ...windowButtons] = nativeControls;
    assert(themeButton.width >= 32 && themeButton.height >= 32, "theme button hit target");
    for (const button of windowButtons) {
      assert.deepEqual([button.width,button.height,button.y], [themeButton.width,themeButton.height,themeButton.y],
        "equal title-bar hit targets");
    }
    assert.equal(fields.length, 3);
    assert.deepEqual(geometry.filterLabelsFit, [true, true], "filter labels fit on a single line");
    assert(fields[1].y - fields[0].bottom >= 6 && fields[2].y - fields[1].bottom >= 6,
      "search and both library filters have breathing room");
    assert.equal(fields[1].x, fields[2].x, "filter triggers line up");
    assert.equal(geometry.footerGroups.length, 4, "pages, ERC, console and view controls share the footer");
    assert.equal(geometry.viewControls.length, 5);
    assert(pageControls.length >= 2);
    assert(Math.abs(footer.bottom - geometry.height) < 1 && geometry.canvas.bottom <= footer.y + 0.5,
      "footer sits below the canvas");
    if (geometry.inspector) assert(geometry.inspector.bottom <= footer.y + 0.5, "inspector obscures zoom controls");
    checkRow(geometry.footerGroups, footer);
    checkRow(pageControls, footer, true);
    checkRow(geometry.viewControls, footer, true);
    for (const control of pageControls) {
      assert(control.height === pageControls[0].height && Math.abs(control.center - footer.center) < 1,
        "page tabs and add button share a centerline and height");
    }
    await click('[aria-label="Device filters"][aria-expanded=true]');
    assert(await js("!document.querySelector('.device-filters')"), "device filters collapse");
  }
  async function checkTextControls(theme) {
    await pointer('[data-annotation-id="label"]');
    await exists('.properties-panel [aria-label="Editable text annotation"]');
    // Keep the emulated pointer off the inspector when sampling resting styles.
    await win.webContents.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
    await inspect(theme + "-text-controls", ".properties-panel", true);
    const { formats, stepper, parts } = await js(`(() => {
      const panel = document.querySelector(".properties-panel");
      const group = panel.querySelector('input[aria-label="Font size"]').closest(".number-stepper");
      const measure = el => {
        const { left, right, top, width, height } = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const radius = Math.min(...[style.borderTopLeftRadius, style.borderTopRightRadius,
          style.borderBottomLeftRadius, style.borderBottomRightRadius].map(parseFloat));
        return { tag: el.tagName, left, right, width, height, center: top + height / 2,
          radius, background: style.backgroundColor, pressed: el.getAttribute("aria-pressed") };
      };
      return {
        formats: Array.from(panel.querySelectorAll(".rich-text-toolbar button"), measure),
        stepper: measure(group),
        parts: Array.from(group.querySelectorAll("button, input"), measure),
      };
    })()`);
    assert.equal(formats.length, 4, theme + " text formatting actions");
    for (const button of formats) {
      assert.equal(button.width, 28, theme + " text formatting width");
      assert.equal(button.height, 28, theme + " text formatting height");
      assert(button.radius >= 5, theme + " text formatting corner radius");
      assert.equal(button.pressed, "false", theme + " plain text starts unformatted");
      assert.equal(button.background, "rgba(0, 0, 0, 0)", theme + " resting format background");
    }
    assert.equal(stepper.height, 32, theme + " font size stepper height");
    assert(stepper.radius >= 6, theme + " font size stepper corner radius");
    assert.deepEqual(parts.map(part => part.tag), ["BUTTON", "INPUT", "BUTTON"]);
    let edge = stepper.left;
    for (const part of parts) {
      assert(part.width > 0 && part.height > 0 && Math.abs(part.center - stepper.center) < 1,
        theme + " font size controls share one row");
      assert(part.left >= edge && part.right <= stepper.right, theme + " font size controls do not overlap");
      edge = part.right;
    }
    const bold = '.properties-panel .rich-text-toolbar [data-format="bold"]';
    await js('document.querySelector(".properties-panel .rich-text-content").focus()');
    await click(bold);
    await exists(bold + '[aria-pressed="true"]');
    const active = await js(`(() => {
      const button = document.querySelector('${bold}');
      const { left, width, height } = button.getBoundingClientRect();
      return { left, width, height, background: getComputedStyle(button).backgroundColor };
    })()`);
    assert.notEqual(active.background, formats[0].background, theme + " selected format has a visible fill");
    for (const key of ["left", "width", "height"]) {
      assert.equal(active[key], formats[0][key], theme + " format toggle preserves " + key);
    }
    await inspect(theme + "-text-active", ".properties-panel", true);
    await click(bold);
    await exists(bold + '[aria-pressed="false"]');
  }
  let wirePaint;
  for(const theme of ["dark","light"]){
    await choose(theme);
    assert.equal(nativeTheme.themeSource,theme);
    win.setSize(1440,865);
    await viewport(1440,865);
    assert(await js("!document.querySelector('.properties-panel')"), "inspector starts closed");
    await inspect(theme+"-shell",".app-shell",true);
    await checkWorkspaceRows(theme);
    const stroke=await js("getComputedStyle(document.querySelector('.wire-visible')).stroke");
    if(wirePaint)assert.equal(stroke,wirePaint); else wirePaint=stroke;
    await pointer('[data-node-id="r1"]',2);await inspect(theme+"-canvas-menu",".context-menu");await key("Escape");
    await pointer('[data-node-id="r1"]');await inspect(theme+"-quick-value",".canvas-context",true);
    assert.equal(await js("document.querySelector('.canvas-context input').labels[0].textContent"), "Value");
    await pointer('[data-wire-id="w1"]');await inspect(theme+"-quick-net",".canvas-context");
    assert.equal(await js("document.querySelector('.canvas-context input').labels[0].textContent"), "Net");
    await clickText(".canvas-context", "Select net");
    await shortcut("c");
    await click(".page-add"); await click(".modal-actions button[type=submit]");
    await shortcut("v");
    await inspect(theme+"-paste",".paste-status",true);
    await pointer(".schematic-canvas");
    assert.equal(await js("document.querySelectorAll('.component-node').length"),0);
    assert.equal(await js("document.querySelectorAll('.wire-visible').length"),1);
    await shortcut("v"); await exists(".circuit-preview");
    await key("Escape");
    assert(await js("!document.querySelector('.circuit-preview')"), "Escape cancels paste");
    await key("u");
    assert(await js("!document.querySelector('.wire-visible')"), "one undo removes the pasted net");
    await pointer(".schematic-canvas", 2);
    await exists(".context-menu [role=menuitem]");
    assert.equal(await js("document.querySelector('.context-menu [role=menuitem]').textContent"), "Paste");
    await click(".context-menu [role=menuitem]");
    await exists(".circuit-preview");
    await key("Escape");
    await click(".page-tab");
    await pointer('[data-node-id="r1"]');
    const zoom = await zoomLabel();
    await click('[aria-label="Show properties"]');
    await inspect(theme+"-properties",".properties-panel",true);
    assert.equal(await zoomLabel(), zoom, "opening properties preserves scale");
    assert(await js("!document.querySelector('.canvas-context')"), "inspector replaces quick edits");
    await checkTextControls(theme);
    await pointer('[data-shape-id="note"]');await inspect(theme+"-note-properties",".properties-panel");
    await pointer('[data-wire-id="w1"]');await inspect(theme+"-wire-properties",".properties-panel");
    await js("document.querySelector('.page-tab').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:360,clientY:180}))");
    await inspect(theme+"-page-menu",".context-menu");await key("Escape");await click(".page-add");
    await inspect(theme+"-name-dialog",".modal-card");await click(".modal-actions button");
    await click(".console-toggle");await inspect(theme+"-console",".editor-console");await click(".console-toggle");
    await click('.status-bar [aria-label="Run ERC"]');
    await inspect(theme+"-erc",".erc-panel");await click('[aria-label="Close ERC results"]');
    await click('.status-bar [aria-label="Run ERC"]');
    await click(".erc-panel li button:not(:disabled)");
    await exists(".diagnostic-pin");
    await clickText(".canvas-context", "Wire");await exists(".wire-draft");
    await key("Escape");
    assert(await js("!document.querySelector('.wire-draft, .diagnostic-pin')"), "Escape clears the diagnostic wire");
    await click(".page-add");await click(".modal-actions button[type=submit]");await fileCommand("New", theme);
    await inspect(theme+"-unsaved-dialog",".unsaved-dialog");await clickText(".unsaved-dialog","Cancel");await click(".page-tab");
    await click('[aria-label="Export"]');await inspect(theme+"-export",".export-dialog",true);
    await until(() => js("document.querySelector('.export-preview')?.naturalWidth > 0"), "offline export preview");
    await click('.export-dialog [aria-label="Close"]');
    await click('.agent-trigger');await inspect(theme+"-agent",".agent-settings");await clickText(".agent-settings","Enable Agent");
    await inspect(theme+"-agent-config",".agent-settings textarea");await clickText(".agent-settings","Disable Agent");await click('.export-dialog [aria-label="Close"]');
    await click(".library-manage");await inspect(theme+"-browse",".device-library-screen",true);
    await click('[data-device-id="capacitor"] button');
    await hitArtwork(".device-editor-art line", 32);
    await until(()=>js("document.querySelector('.device-editor-save-state').textContent==='Unsaved changes'"), "original plate dragged");
    assert(await js(`Number(document.querySelector('[aria-label="SVG x1"]').value) > 8.06`),
      "dragging the plate updates coordinates in the inspector");
    await inspect(theme+"-clone",".device-editor",true);
    await click(".device-editor-history");
    await click(".device-editor-back");
    await click(".device-maintenance summary");await click(".device-maintenance button");await inspect(theme+"-audit",".pin-audit-panel");
    await click(".device-library-tabs button:last-child");await inspect(theme+"-custom",".custom-workspace",true);
    await clickText(".custom-heading","Import library…");await inspect(theme+"-import-conflict",".device-import-dialog");await clickText(".device-import-dialog","Cancel");
    await checkLibraryControl(theme, ".custom-record button");
    await checkLibraryControl(theme, ".custom-filter input");
    await js(`(() => {
      const row = document.querySelector(".custom-record"), rect = row.getBoundingClientRect();
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2,
        clientX: rect.left + 220, clientY: rect.top + rect.height / 2 }));
    })()`);
    await exists(".rt-ContextMenuContent");
    await until(() => js('document.querySelector(".rt-ContextMenuContent").getBoundingClientRect().width > 0'), "menu positioned");
    await inspect(theme+"-library-menu", ".rt-ContextMenuContent", true);
    await checkLibraryControl(theme, ".rt-ContextMenuItem");
    await click('.rt-ContextMenuItem:last-child');
    await inspect(theme+"-delete-confirm","[role=alertdialog]",true);
    await checkLibraryControl(theme, "[role=alertdialog] h1, [role=alertdialog] h2");
    await clickText("[role=alertdialog]","Cancel");
    await clickText(".custom-record","Duplicate");await click('[aria-label="Close device library"]');
    await inspect(theme+"-library-unsaved","[role=alertdialog]");await clickText("[role=alertdialog]","Discard");
    await click(".library-manage");await click(".device-library-tabs button:last-child");await click(".custom-heading .custom-primary");
    await inspect(theme+"-editor",".device-editor",true);
    await js("(()=>{const el=Array.from(document.querySelectorAll('.device-editor-field')).find(l=>l.textContent.trim()==='Title').querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'Test draft');el.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await click(".device-draft-button");await inspect(theme+"-validation",".device-editor-errors");
    await click(".device-editor-back");await inspect(theme+"-leave-dialog",".device-editor-leave-dialog");
    await click(".device-editor-leave-dialog .modal-actions button:nth-child(2)");await click('[aria-label="Close device library"]');
    const libraryZoom = await zoomLabel();
    await click('[aria-label="Hide device library"]');await inspect(theme+"-collapsed",".app-toolbar");
    assert(await js("document.querySelector('.library-panel').getBoundingClientRect().width === 0"), "library frees its canvas space");
    assert.equal(await zoomLabel(), libraryZoom, "collapsing library preserves scale");
    await click('[aria-label="Show device library"]');
    const canvasFont = await js(`(() => {
      const text = getComputedStyle(document.querySelector('[data-annotation-id=label]'));
      return [text.fontFamily, text.fontSize];
    })()`);
    for (const selector of [".component-reference", ".component-value", ".annotation-net", ".note-text"]) {
      assert.equal(canvasFont[0], await js("getComputedStyle(document.querySelector(" + JSON.stringify(selector) + ")).fontFamily"),
        selector + " uses the document font");
    }
    await js("document.querySelector('[data-annotation-id=label]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))");
    await inspect(theme+"-inline-rich-text",".canvas-rich-inline-editor");
    await exists(".canvas-rich-inline-editor [data-lexical-text]");
    assert.deepEqual(await js(`(() => {
      const text = getComputedStyle(document.querySelector('.canvas-rich-inline-editor [data-lexical-text]'));
      return [text.fontFamily, text.fontSize];
    })()`), canvasFont, "inline text preserves the canvas family and size");
    await key("Escape");
    await click(".page-tab");
    win.setSize(920,660);await viewport(920,660);
    await checkWorkspaceRows("compact-" + theme);
    await inspect("compact-"+theme,".app-shell",true);
    await click('.app-toolbar [aria-label="Close inspector"]');
    assert(await js("!document.querySelector('.properties-panel')"), "compact inspector closes");
    assert.equal(await zoomLabel(), zoom, "resizing and closing properties preserve scale");
  }
  await click(".library-manage");
  await click('[data-device-id="voltage-source"] button');
  await hitArtwork(".device-editor-art circle");
  await js(`(() => {
    const el = document.querySelector('[aria-label="SVG r"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'13');
    el.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  await click(".device-draft-button");
  await until(()=>js("document.querySelector('.device-editor-save-state').textContent==='Saved'"), "clone on disk");
  const saved = JSON.parse(fs.readFileSync(path.join(profile,"device-libraries","user.drawiclib.json")));
  assert(saved.devices.some(item=>item.artwork.body.includes('r="13"')), "radius written without a second apply");
  await inspect("compact-saved-clone",".device-editor",true);
  await clickText(".device-editor-header-actions","Place");
  await pointer(".schematic-canvas");
  assert.equal(await js("document.querySelectorAll('.component-node').length"),3,"placed the new device");
  await win.webContents.debugger.sendCommand("Emulation.clearDeviceMetricsOverride");
  win.webContents.debugger.detach();
  await choose("light");win.setSize(920,660);await wait(160);
  await reload();
  await until(()=>js("document.documentElement.dataset.theme==='light'"),"persisted preference");
  assert(await js("!document.querySelector('.appearance-mode')"),"redundant appearance selector");
  assert(await js("document.documentElement.scrollWidth===innerWidth"),"window overflow");
  assert.deepEqual(issues,[], "Low contrast: "+JSON.stringify(issues));
  console.log("Verified "+seen.length+" surfaces; System followed the OS; document wire paint was stable.");
}
run().then(()=>app.exit(0),err=>{console.error(err);app.exit(1)});
