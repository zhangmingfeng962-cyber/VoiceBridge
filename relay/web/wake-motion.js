// The supplied WakeSlider uses a critically damped position spring and a slower velocity spring.
const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));

function spring(position,velocity,target,frequency,ratio,dt){
  const offset=position-target;
  if(ratio===1){
    const c=velocity+frequency*offset,weight=Math.exp(-frequency*dt);
    return [target+(offset+c*dt)*weight,(velocity-frequency*c*dt)*weight];
  }
  const delta=Math.sqrt(ratio*ratio-1),a=(-ratio+delta)*frequency,b=(-ratio-delta)*frequency;
  const c=(velocity-b*offset)/(a-b),d=offset-c,x=c*Math.exp(a*dt),y=d*Math.exp(b*dt);
  return [target+x+y,a*x+b*y];
}
export function advanceWake(state,target,seconds){
  const dt=clamp(seconds,0,.05);
  const [head,velocity]=spring(state.head,state.velocity,target,9.23/.3,1,dt);
  const [speed,acceleration]=spring(state.speed,state.acceleration,velocity,20,1.25,dt);
  return {head,velocity,speed,acceleration};
}
export function wakeLift(index,state,count){
  // Keep a detectable wake on short adjustments without increasing the resting bar height.
  const hold=clamp(Math.abs(state.speed)/200,0,1),amp=Math.sqrt(hold)*(0.68+0.32*hold);
  const distance=index-state.head/100*(count-1);
  const reach=2+(6-2)*amp;
  const radius=distance*(Math.sign(state.speed)||1)<0?reach*1.6:reach*.7;
  return Math.abs(distance)<radius?amp*Math.cos(Math.PI*distance/(2*radius))**2:0;
}
