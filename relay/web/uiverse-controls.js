/* From Uiverse.io by mrhyddenn - https://uiverse.io/mrhyddenn/tricky-baboon-12
   MIT License, Copyright (c) mrhyddenn
   From Uiverse.io by Navarog21 - https://uiverse.io/Navarog21/ordinary-rat-19
   MIT License, Copyright (c) Navarog21 (Arkiweez)
   From Uiverse.io by njesenberger - https://uiverse.io/njesenberger/friendly-otter-40
   MIT License, Copyright (c) njesenberger (Nicolas Jesenberger) */

const span=className=>Object.assign(document.createElement('span'),{className});

export function decorateRoomEntry(button,text=button.textContent.trim()){
  if(button.classList.contains('vb-enter')){
    button.querySelector('.vb-enter-label').textContent=text;
    return;
  }
  const label=span('vb-enter-label'),clip=span('vb-enter-clip');
  const arrows=['left','right'].map(side=>span('vb-enter-arrow vb-enter-arrow-'+side));
  label.textContent=text;
  clip.append(...['tl','tr','br','bl'].map(side=>span('vb-enter-corner vb-enter-'+side)));
  for(const visual of [clip,...arrows])visual.setAttribute('aria-hidden','true');
  button.classList.add('vb-enter');
  button.replaceChildren(label,clip,...arrows);
}

function decorateDownload(link){
  const panel=span('vb-download-panel'),sweep=span('vb-download-sweep'),label=span('vb-download-label');
  label.textContent=link.textContent.trim();
  sweep.setAttribute('aria-hidden','true');
  panel.append(sweep,label);
  link.classList.add('vb-download');
  link.replaceChildren(panel);
}

const switchArt=`
  <svg class="vb-goo-art" viewBox="0 0 292 142" aria-hidden="true" focusable="false">
    <defs>
      <filter>
        <feGaussianBlur stdDeviation="10" result="blur" in="SourceGraphic"/>
        <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -7" type="matrix" in="blur"/>
      </filter>
    </defs>
    <path class="vb-goo-bg" d="M71 142C31.7878 142 0 110.212 0 71C0 31.7878 31.7878 0 71 0C110.212 0 119 30 146 30C173 30 182 0 221 0C260 0 292 31.7878 292 71C292 110.212 260.212 142 221 142C181.788 142 173 112 146 112C119 112 110.212 142 71 142Z"/>
    <rect class="vb-goo-mark-on" rx="6" height="64" width="12" y="39" x="64"/>
    <path class="vb-goo-mark-off" fill-rule="evenodd" d="M221 91C232.046 91 241 82.0457 241 71C241 59.9543 232.046 51 221 51C209.954 51 201 59.9543 201 71C201 82.0457 209.954 91 221 91ZM221 103C238.673 103 253 88.6731 253 71C253 53.3269 238.673 39 221 39C203.327 39 189 53.3269 189 71C189 88.6731 203.327 103 221 103Z"/>
    <g fill="#fff">
      <rect class="vb-goo-bridge" rx="29" height="58" width="116" y="42" x="13"/>
      <rect class="vb-goo-knob vb-goo-left" rx="58" height="114" width="114" y="14" x="14"/>
      <rect class="vb-goo-knob vb-goo-right" rx="58" height="114" width="114" y="14" x="164"/>
    </g>
  </svg>`;
let filterNumber=0;
const toggleLabels=new WeakMap();
let switchTemplate;

export function setToggle(button,label,on){
  let caption=toggleLabels.get(button);
  if(!caption){
    if(!switchTemplate){
      switchTemplate=document.createElement('template');
      switchTemplate.innerHTML=switchArt;
    }
    const art=switchTemplate.content.firstElementChild.cloneNode(true),filter=art.querySelector('filter');
    filter.id='vb-goo-filter-'+(++filterNumber);
    art.querySelector('g').setAttribute('filter','url(#'+filter.id+')');
    caption=span('vb-goo-label');
    button.classList.add('vb-gooSwitch');
    button.setAttribute('role','switch');
    button.removeAttribute('aria-pressed');
    button.replaceChildren(art,caption);
    toggleLabels.set(button,caption);
  }
  if(caption.textContent!==label)caption.textContent=label;
  const checked=String(on);
  if(button.getAttribute('aria-checked')!==checked)button.setAttribute('aria-checked',checked);
}

if(typeof document!=='undefined'){
  document.querySelectorAll('[data-installer]').forEach(decorateDownload);
  document.querySelectorAll('[data-room-entry]').forEach(decorateRoomEntry);
}
