// Read the saved choice before the first paint, including in the offline app.
(() => {
  const key = 'relay-theme';
  const media = matchMedia('(prefers-color-scheme: dark)');
  const choices = ['light', 'dark', 'system'];
  const root = document.documentElement;
  const nativeApp = /RelayAndroid/.test(navigator.userAgent);
  let choice = 'dark';
  let nativeDark;
  if (nativeApp) window.addEventListener('relay-system-theme', event => {
    nativeDark = event.detail === 'dark';
    paint();
  });
  try {
    const saved = localStorage.getItem(key);
    if (choices.includes(saved)) choice = saved;
  } catch {}

  function paint() {
    const dark = choice === 'dark' || (choice === 'system' && (nativeDark ?? media.matches));
    root.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]').content = dark ? '#101d2a' : '#ffffff';
  }
  paint();
  media.addEventListener('change', paint);
  document.addEventListener('DOMContentLoaded', () => {
    const button = document.getElementById('appearance');
    const menu = document.getElementById('themes');
    const options = [...menu.querySelectorAll('[data-choice]')];
    const container = button.parentElement;
    function sendToAndroid() {
      location.href = 'relayapp://theme/' + choice;
    }
    if (nativeApp && document.readyState !== 'complete') {
      window.addEventListener('load',sendToAndroid,{once:true});
    }
    function update() {
      paint();
      for (const item of options) {
        const checked = item.dataset.choice === choice;
        item.setAttribute('aria-checked', String(checked));
        item.tabIndex = checked ? 0 : -1;
        if (checked) {
          button.innerHTML = item.querySelector('i').outerHTML;
          button.title = 'Theme · ' + item.textContent.trim();
          button.setAttribute('aria-label', button.title);
        }
      }
      if (nativeApp && document.readyState === 'complete') sendToAndroid();
    }
    function open() {
      menu.hidden = false;
      button.setAttribute('aria-expanded','true');
      menu.querySelector('[aria-checked=true]').focus({preventScroll:true});
    }
    function close(restoreFocus=false) {
      menu.hidden = true;
      button.setAttribute('aria-expanded','false');
      if (restoreFocus) button.focus({preventScroll:true});
    }
    button.onclick = () => menu.hidden ? open() : close();
    menu.onclick = e => {
      const option = e.target.closest('[data-choice]');
      if (!option) return;
      choice = option.dataset.choice;
      try { localStorage.setItem(key,choice); } catch {}
      update();
      close(true);
    };
    container.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !menu.hidden) {
        e.preventDefault();
        close(true);
      }
      if (!['ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
      e.preventDefault();
      if (menu.hidden) return open();
      const i = options.indexOf(document.activeElement);
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? options.length-1
        : (i+(e.key === 'ArrowUp' ? -1 : 1)+options.length)%options.length;
      options.forEach((item,index)=>item.tabIndex=index===next?0:-1);
      options[next].focus();
    });
    document.addEventListener('pointerdown',e=>{if(!container.contains(e.target))close()});
    document.addEventListener('focusin',e=>{if(!container.contains(e.target))close()});
    window.addEventListener('storage',e=>{
      if (e.key !== key) return;
      choice = choices.includes(e.newValue) ? e.newValue : 'dark';
      update();
    });
    update();
  });
})();
