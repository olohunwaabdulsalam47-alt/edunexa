(() => {
  "use strict";
  const isInstalled = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./service-worker.js", { scope: "./" })
        .catch(error => console.error("EDUNEXA service worker registration failed:", error));
    }, { once: true });
  }
  if (isInstalled()) return;

  let deferredPrompt = null;
  const button = document.createElement("button");
  button.type = "button";
  button.id = "edunexaInstallButton";
  button.textContent = "Install EDUNEXA";
  Object.assign(button.style, {
    position: "fixed", right: "16px", bottom: "18px", zIndex: "99999",
    padding: "13px 18px", border: "2px solid #d6ad50", borderRadius: "28px",
    background: "#073d2b", color: "#fff", font: "700 14px Arial,sans-serif",
    boxShadow: "0 5px 20px rgba(0,0,0,.22)", cursor: "pointer"
  });
  const addButton = () => { if (document.body && !button.isConnected) document.body.appendChild(button); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", addButton, { once: true });
  else addButton();

  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    deferredPrompt = event;
    button.hidden = false;
  });
  button.addEventListener("click", async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      deferredPrompt = null;
      if (choice && choice.outcome === "accepted") button.remove();
      return;
    }
    const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    const isOperaMini = /Opera Mini|OPiOS/i.test(navigator.userAgent);
    let message;
    if (isIOS) message = "On iPhone or iPad, open EDUNEXA in Safari, tap Share, then Add to Home Screen.";
    else if (isOperaMini) message = "Opera Mini may not support app installation. Open this website in Google Chrome and use the browser menu to choose Install app or Add to Home screen if available.";
    else message = "In Chrome, open the three-dot menu and choose Install app. If you only see Add to Home screen, use that option. If neither appears, check that the latest EDUNEXA deployment has loaded over HTTPS.";
    window.alert(message);
  });
  window.addEventListener("appinstalled", () => { button.remove(); deferredPrompt = null; });
})();
