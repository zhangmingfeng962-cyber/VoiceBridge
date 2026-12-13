/*
From Uiverse.io by vinodjangid07 - https://uiverse.io/vinodjangid07/thin-duck-22
MIT License, Copyright (c) vinodjangid07 (Vinod Jangid)

From Uiverse.io by vinodjangid07 - https://uiverse.io/vinodjangid07/wonderful-squid-57
MIT License, Copyright (c) vinodjangid07 (Vinod Jangid)

From Uiverse.io by mobinkakei - https://uiverse.io/mobinkakei/great-skunk-8
MIT License, Copyright (c) mobinkakei (Mobeen)

From Uiverse.io by vinodjangid07 - https://uiverse.io/vinodjangid07/average-jellyfish-29
MIT License, Copyright (c) vinodjangid07 (Vinod Jangid)

From Uiverse.io by reglobby - https://uiverse.io/reglobby/slimy-parrot-21
MIT License, Copyright (c) reglobby (murphyy)
*/

const icons={
  logout:`<svg viewBox="0 0 512 512"><path d="M377.9 105.9L500.7 228.7c7.2 7.2 11.3 17.1 11.3 27.3s-4.1 20.1-11.3 27.3L377.9 406.1c-6.4 6.4-15 9.9-24 9.9c-18.7 0-33.9-15.2-33.9-33.9l0-62.1-128 0c-17.7 0-32-14.3-32-32l0-64c0-17.7 14.3-32 32-32l128 0 0-62.1c0-18.7 15.2-33.9 33.9-33.9c9 0 17.6 3.6 24 9.9zM160 96L96 96c-17.7 0-32 14.3-32 32l0 256c0 17.7 14.3 32 32 32l64 0c17.7 0 32 14.3 32 32s-14.3 32-32 32l-64 0c-53 0-96-43-96-96L0 128C0 75 43 32 96 32l64 0c17.7 0 32 14.3 32 32s-14.3 32-32 32z"/></svg>`,
  download:`<svg viewBox="0 0 384 512" height="1em"><path d="M169.4 470.6c12.5 12.5 32.8 12.5 45.3 0l160-160c12.5-12.5 12.5-32.8 0-45.3s-32.8-12.5-45.3 0L224 370.8 224 64c0-17.7-14.3-32-32-32s-32 14.3-32 32l0 306.7L54.6 265.4c-12.5-12.5-32.8-12.5-45.3 0s-12.5 32.8 0 45.3l160 160z"/></svg>`,
  speaker:`<svg viewBox="0 0 75 75" stroke="#fff" stroke-width="5"><path d="M39.389 13.769 22.235 28.606H6v19.093h15.989l17.4 15.051z" fill="#fff" stroke-linejoin="round"/><path d="M48 27.6a19.5 19.5 0 0 1 0 21.4M55.1 20.5a30 30 0 0 1 0 35.6M61.6 14a38.8 38.8 0 0 1 0 48.6" fill="none" stroke-linecap="round"/></svg>`,
  muted:`<svg viewBox="0 0 75 75" stroke="#fff" stroke-width="5"><path d="m39 14-17 15H6v19h16l17 15z" fill="#fff" stroke-linejoin="round"/><path d="m49 26 20 24m0-24-20 24" fill="none" stroke-linecap="round"/></svg>`,
  login:`<svg viewBox="0 0 24 24"><path d="m15.626 11.769a6 6 0 1 0 -7.252 0 9.008 9.008 0 0 0 -5.374 8.231 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 9.008 9.008 0 0 0 -5.374-8.231zm-7.626-4.769a4 4 0 1 1 4 4 4 4 0 0 1 -4-4zm10 14h-12a1 1 0 0 1 -1-1 7 7 0 0 1 14 0 1 1 0 0 1 -1 1z"/></svg>`
};
const iconTemplates=new Map();
const span=(className,text='')=>Object.assign(document.createElement('span'),{className,textContent:text});
const decorative=element=>{element.setAttribute('aria-hidden','true');return element;};

function icon(name,className){
  let template=iconTemplates.get(name);
  if(!template){
    template=document.createElement('template');
    template.innerHTML=icons[name];
    iconTemplates.set(name,template);
  }
  const svg=decorative(template.content.firstElementChild.cloneNode(true));
  svg.setAttribute('class',className);
  svg.setAttribute('focusable','false');
  return svg;
}

function slideTrack(){
  const track=decorative(span('vb-slide-track'));
  track.append(span('vb-slide-indicator'));
  return track;
}

const entryViews=new WeakMap();
// Motion reference from Uiverse.io by gharsh11032000 - https://uiverse.io/gharsh11032000/loud-chicken-53/
// MIT License, Copyright (c) 2026 gharsh11032000 (Harsh Gupta)
export function decorateRoomEntry(button,text){
  let view=entryViews.get(button);
  if(!view){
    view={caption:span('vb-slide-label'),title:button.textContent.trim()};
    entryViews.set(button,view);
    button.classList.add('vb-enter');
    const glyph=decorative(span('vb-entry-glyph'));
    glyph.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h15m-6-6 6 6-6 6"/></svg>';
    button.replaceChildren(view.caption,glyph);
  }
  if(text!==undefined)view.title=text;
  view.caption.textContent=button.getAttribute('aria-busy')==='true'?'正在加入…':view.title;
}

export function setRoomEntryBusy(button,busy){
  if(busy)button.setAttribute('aria-busy','true');
  else button.removeAttribute('aria-busy');
  decorateRoomEntry(button);
}

function decorateDownload(link){
  const glyph=decorative(span('vb-download-icon'));
  glyph.append(icon('download','vb-download-arrow'),span('vb-download-tray'));
  const label=span('vb-download-label','下载');
  label.append(span('vb-download-platform',' Windows 安装版'));
  link.classList.add('vb-download');
  link.setAttribute('aria-label','下载 Windows 安装版');
  link.replaceChildren(glyph,label);
}

function decorateLogin(link){
  const content=span('vb-login-inner');
  content.append(icon('login','vb-login-icon'),span('vb-login-label',link.textContent.trim()));
  link.classList.add('vb-login');
  link.replaceChildren(content);
}

export function showProfileLink(link,nickname){
  link.classList.remove('vb-login');
  link.href='/account';
  link.textContent=nickname;
}

function decorateLogout(button){
  const sign=decorative(span('vb-logout-sign'));
  sign.append(icon('logout','vb-logout-icon'));
  const label=span('vb-logout-label',button.textContent.trim());
  button.classList.add('vb-logout');
  button.replaceChildren(sign,label);
}

export function setLogoutBusy(button,busy){
  button.disabled=busy;
  if(busy)button.setAttribute('aria-busy','true');
  else button.removeAttribute('aria-busy');
  button.querySelector('.vb-logout-label').textContent=busy?'正在退出…':'退出登录';
}

const toggleLabels=new WeakMap();
function mountToggle(button,variant){
  const label=span('vb-switch-label');
  let art;
  if(variant==='speaker'){
    art=decorative(span('vb-speaker-disc'));
    art.append(icon('speaker','vb-speaker-waves'),icon('muted','vb-speaker-muted'));
    button.classList.add('vb-speaker-switch');
  }else{
    art=slideTrack();
    button.classList.add('vb-slide-switch');
  }
  button.setAttribute('role','switch');
  button.removeAttribute('aria-pressed');
  button.replaceChildren(art,label);
  toggleLabels.set(button,label);
  return label;
}

export function setToggle(button,label,on,variant='slide'){
  const caption=toggleLabels.get(button)||mountToggle(button,variant);
  if(caption.textContent!==label)caption.textContent=label;
  const checked=String(on);
  if(button.getAttribute('aria-checked')!==checked)button.setAttribute('aria-checked',checked);
}

if(typeof document!=='undefined'){
  document.querySelectorAll('[data-installer]').forEach(decorateDownload);
  document.querySelectorAll('[data-room-entry]').forEach(button=>decorateRoomEntry(button));
  document.querySelectorAll('[data-login-entry]').forEach(decorateLogin);
  document.querySelectorAll('[data-logout]').forEach(decorateLogout);
}
