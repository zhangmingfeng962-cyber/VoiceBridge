export const covers = ['游戏开黑','一起听歌','深夜闲聊','咖啡时间','自习室','一起观影'].map((name,i)=>({id:'r'+(i+1),name}));
export const avatars = Array.from({length:12},(_,i)=>'/avatar-preset-p'+String(i+1).padStart(2,'0')+'.png');

export function coverUrl(id) { return /^r[1-6]$/.test(id||'') ? '/room-cover-'+id+'.jpg' : null; }

export function coverPicker(container) {
  const buttons=new Map();
  const controller={
    value:'',
    select(value) {
      this.value=buttons.has(value)?value:'';
      for(const [id,button] of buttons)button.setAttribute('aria-pressed',String(id===this.value));
    }
  };
  for(const {id,name} of [{id:'',name:'自动分配'},...covers]){
    const button=document.createElement('button');
    button.type='button';button.className='coverChoice';button.title=name;
    if(id){const image=document.createElement('img');image.src=coverUrl(id);image.alt='';button.append(image);}
    const label=document.createElement('span');label.textContent=name;button.append(label);
    button.onclick=()=>controller.select(id);
    container.append(button);buttons.set(id,button);
  }
  controller.select('');
  return controller;
}
