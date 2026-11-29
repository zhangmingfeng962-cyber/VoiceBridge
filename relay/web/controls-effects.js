import {enhanceGlideSelect,refreshSelectEffects} from './glide-select.js';
import {advanceWake,wakeLift} from './wake-motion.js';
export {refreshSelectEffects};
// SquishSwitch and WakeSlider interactions adapted to native controls.
const tracks=new WeakMap();
const switches='button:is(#microphone,#speakerToggle,#share,#shareTab,#noiseSuppression,#screenSound,#cameraStart,.memberListen)[aria-pressed]';
const reduced=matchMedia('(prefers-reduced-motion: reduce)');

function syncSwitch(button){
  if(!button.matches(switches))return;
  const pressed=button.getAttribute('aria-pressed');
  if(pressed===null)return;
  button.classList.add('squishSwitch');
  button.setAttribute('role','switch');
  button.setAttribute('aria-checked',pressed);
}

function paintWave(track){
  const index=Math.round(track.state.head/100*(track.bars.length-1));
  for(const [i,bar] of track.bars.entries()){
    bar.classList.toggle('filled',i<=index);
    bar.style.transform='scaleY('+(12/56+wakeLift(i,track.state,track.bars.length)*(1-12/56))+')';
  }
}
function renderWave(track,animated=false){
  const input=track.input,min=Number(input.min||0),max=Number(input.max||100);
  const target=Math.min(100,Math.max(0,(Number(input.value)-min)/(max-min)*100||0));
  if(target===track.target)return;
  track.target=target;track.handle.style.left=target+'%';
  if(!animated||reduced.matches||!track.state){
    cancelAnimationFrame(track.frame);track.frame=0;track.state={head:target,velocity:0,speed:0,acceleration:0};paintWave(track);return;
  }
  if(track.frame)return;
  let last=performance.now();
  const tick=now=>{
    track.frame=0;
    if(!input.isConnected)return;
    if(reduced.matches){track.state={head:track.target,velocity:0,speed:0,acceleration:0};paintWave(track);return;}
    track.state=advanceWake(track.state,track.target,(now-last)/1000);last=now;
    paintWave(track);
    if(Math.abs(track.state.head-track.target)>.015||Math.abs(track.state.speed)>.45)track.frame=requestAnimationFrame(tick);
  };
  track.frame=requestAnimationFrame(tick);
}
function mountWave(input){
  if(tracks.has(input))return;
  const root=document.createElement('span'),visual=document.createElement('span'),handle=document.createElement('span');
  const bars=Array.from({length:32},()=>document.createElement('i'));
  root.className='wakeSlider';visual.className='wakeBars';handle.className='wakeHandle';
  visual.setAttribute('aria-hidden','true');handle.setAttribute('aria-hidden','true');
  visual.append(...bars);
  input.before(root);root.append(visual,handle,input);
  const track={input,bars,handle};
  tracks.set(input,track);
  renderWave(track);
  input.addEventListener('input',()=>renderWave(track,track.pointerActive),true);
  input.addEventListener('pointerdown',()=>{track.pointerActive=true;});
  for(const type of ['pointerup','pointercancel','blur'])input.addEventListener(type,()=>{track.pointerActive=false;});
}

export function enhanceControls(root=document){
  if(root.matches?.('select'))enhanceGlideSelect(root);
  root.querySelectorAll?.('select').forEach(enhanceGlideSelect);
  if(root.matches?.(switches))syncSwitch(root);
  if(root.matches?.('input[type=range]'))mountWave(root);
  root.querySelectorAll?.(switches).forEach(syncSwitch);
  root.querySelectorAll?.('input[type=range]').forEach(mountWave);
}

export function refreshVolumeEffects(root=document){
  root.querySelectorAll('input[type=range]').forEach(input=>{
    const track=tracks.get(input);
    if(track)renderWave(track);
  });
}

export function installControlEffects(){
  enhanceControls();
  new MutationObserver(records=>{
    for(const record of records){
      if(record.type==='attributes')syncSwitch(record.target);
      else record.addedNodes.forEach(node=>enhanceControls(node));
    }
  }).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-pressed']});
}
