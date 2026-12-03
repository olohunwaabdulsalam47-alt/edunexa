(function(){
  if(document.getElementById("edunexa-live-clock")) return;
  const clock=document.createElement("div");
  clock.id="edunexa-live-clock";
  clock.setAttribute("role","timer");
  clock.setAttribute("aria-live","off");
  clock.innerHTML='<span class="edunexa-clock-date"></span><strong class="edunexa-clock-time"></strong><small>WAT · Nigeria</small>';
  const style=document.createElement("style");
  style.textContent='#edunexa-live-clock{position:fixed;right:12px;bottom:12px;z-index:9998;display:flex;align-items:center;gap:9px;padding:9px 12px;border:1px solid #dce7df;border-radius:12px;background:rgba(255,255,255,.96);box-shadow:0 4px 18px rgba(0,0,0,.12);color:#174b35;font:12px Arial,sans-serif;backdrop-filter:blur(8px)}#edunexa-live-clock .edunexa-clock-date{font-size:11px;color:#617268}#edunexa-live-clock strong{font-size:14px;font-variant-numeric:tabular-nums}#edunexa-live-clock small{font-size:9px;color:#7a887f;border-left:1px solid #dce7df;padding-left:8px}@media(max-width:480px){#edunexa-live-clock{right:8px;bottom:8px;padding:7px 9px;gap:6px}#edunexa-live-clock .edunexa-clock-date{display:none}}';
  document.head.appendChild(style);document.body.appendChild(clock);
  const date=clock.querySelector('.edunexa-clock-date'),time=clock.querySelector('.edunexa-clock-time');
  function tick(){const now=new Date();date.textContent=new Intl.DateTimeFormat('en-NG',{weekday:'short',day:'numeric',month:'short',timeZone:'Africa/Lagos'}).format(now);time.textContent=new Intl.DateTimeFormat('en-NG',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:true,timeZone:'Africa/Lagos'}).format(now);}
  tick();window.setInterval(tick,1000);
})();
