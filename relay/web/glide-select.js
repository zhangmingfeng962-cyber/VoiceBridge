let nextId=0;
const instances=new WeakMap();
const reduced=matchMedia('(prefers-reduced-motion: reduce)');

export function enhanceGlideSelect(select){
  if(instances.has(select))return;
  const button=document.createElement('button');
  const label=document.createElement('span');
  const arrow=document.createElement('span');
  const id='vb-glide-'+(++nextId);
  button.type='button';
  button.className='glideSelect';
  button.setAttribute('role','combobox');
  button.setAttribute('aria-haspopup','listbox');
  button.setAttribute('aria-controls',id);
  button.setAttribute('aria-expanded','false');
  arrow.className='glideArrow';
  arrow.setAttribute('aria-hidden','true');
  button.append(label,arrow);
  const accessible=select.getAttribute('aria-label')||select.labels?.[0]?.textContent.trim()||'选择';
  button.setAttribute('aria-label',accessible);
  // Retain the select for existing option updates, change handlers and fallback without JS.
  select.after(button);
  select.classList.add('glideBase');
  select.tabIndex=-1;
  select.setAttribute('aria-hidden','true');
  if(select.labels)for(const item of select.labels)item.addEventListener('click',event=>{
    if(event.target!==item)return;
    event.preventDefault();
    button.focus();
  });

  let menu,rows=[],active=-1,signature='',highlight;
  const update=()=>{
    const option=select.options[select.selectedIndex];
    label.textContent=option?.textContent||'请选择';
    button.disabled=select.disabled;
    button.hidden=select.hidden;
    const next=[...select.options].map(item=>[item.value,item.textContent,item.disabled]).join('|');
    if(menu&&(next!==signature||button.disabled||button.hidden))close();
    signature=next;
  };
  const observer=new MutationObserver(update);
  observer.observe(select,{subtree:true,childList:true,attributes:true,characterData:true});
  select.addEventListener('change',update);
  instances.set(select,update);

  function close(focus=false){
    if(!menu)return;
    menu.remove();menu=null;rows=[];active=-1;
    button.setAttribute('aria-expanded','false');
    button.removeAttribute('aria-activedescendant');
    document.removeEventListener('pointerdown',outside,true);
    window.removeEventListener('resize',position);
    window.removeEventListener('scroll',position,true);
    if(focus&&button.isConnected)button.focus({preventScroll:true});
  }
  function outside(event){
    if(!button.isConnected||!menu.contains(event.target)&&!button.contains(event.target))close();
  }
  function position(){
    if(!menu||!button.isConnected){close();return;}
    const rect=button.getBoundingClientRect();
    const up=innerHeight-rect.bottom<Math.min(menu.scrollHeight+8,264)&&rect.top>innerHeight-rect.bottom;
    const room=up?rect.top:innerHeight-rect.bottom;
    menu.style.maxHeight=Math.min(264,Math.max(40,room-14))+'px';
    menu.style.width=Math.min(innerWidth-20,Math.max(rect.width,175))+'px';
    menu.style.left=Math.min(Math.max(8,rect.left),innerWidth-menu.offsetWidth-8)+'px';
    menu.style.top=(up?Math.max(8,rect.top-menu.offsetHeight-6):rect.bottom+6)+'px';
  }
  function focusRow(index,scroll=false){
    if(!rows[index]||select.options[index].disabled)return;
    active=index;
    for(const [i,row] of rows.entries())row.toggleAttribute('data-active',i===index);
    highlight.style.transform='translateY('+rows[index].offsetTop+'px)';
    highlight.style.height=rows[index].offsetHeight+'px';
    button.setAttribute('aria-activedescendant',rows[index].id);
    if(scroll)rows[index].scrollIntoView({block:'nearest'});
  }
  function pick(index){
    if(!select.options[index]||select.options[index].disabled)return;
    if(select.selectedIndex!==index){
      select.selectedIndex=index;
      select.dispatchEvent(new Event('change',{bubbles:true}));
    }
    close(true);
  }
  function open(){
    if(button.disabled||!select.options.length)return;
    menu=document.createElement('div');
    menu.id=id;
    menu.className='glideMenu';
    menu.setAttribute('role','listbox');
    menu.setAttribute('aria-label',accessible);
    highlight=document.createElement('div');
    highlight.className='glidePill';
    highlight.setAttribute('aria-hidden','true');
    menu.append(highlight);
    rows=[...select.options].map((item,index)=>{
      const row=document.createElement('div');
      row.id=id+'-'+index;
      row.className='glideOption';
      row.setAttribute('role','option');
      row.setAttribute('aria-selected',String(index===select.selectedIndex));
      if(item.disabled)row.setAttribute('aria-disabled','true');
      row.textContent=item.textContent;
      row.addEventListener('pointermove',()=>{if(index!==active)focusRow(index);});
      row.addEventListener('pointerdown',event=>event.preventDefault());
      row.addEventListener('click',()=>pick(index));
      menu.append(row);
      return row;
    });
    const layer=select.closest('dialog[open]')||document.body;
    layer.append(menu);
    if(menu.showPopover){menu.popover='manual';menu.showPopover();}
    position();
    button.setAttribute('aria-expanded','true');
    focusRow(Math.max(0,select.selectedIndex),true);
    if(!reduced.matches)menu.animate([{opacity:0,transform:'translateY(-4px)'},{opacity:1,transform:'translateY(0)'}],{duration:180,easing:'cubic-bezier(.22,1,.36,1)'});
    document.addEventListener('pointerdown',outside,true);
    window.addEventListener('resize',position);
    window.addEventListener('scroll',position,true);
  }

  button.onclick=()=>menu?close(true):open();
  button.onblur=()=>close();
  button.onkeydown=event=>{
    if(event.key==='Tab'){close();return;}
    if(!menu){
      if(['Enter',' ','ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();event.stopPropagation();open();}
      return;
    }
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(true);return;}
    if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();pick(active);return;}
    const options=[...select.options];
    if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
      event.preventDefault();event.stopPropagation();
      const reverse=event.key==='ArrowUp'||event.key==='End';
      const from=event.key==='End'?options.length-1:event.key==='Home'?0:active+(reverse?-1:1);
      for(let i=from;i>=0&&i<options.length;i+=reverse?-1:1)if(!options[i].disabled){focusRow(i,true);break;}
    }else if(event.key.length===1&&!event.ctrlKey&&!event.metaKey){
      for(let offset=1;offset<=options.length;offset++){
        const index=(Math.max(active,0)+offset)%options.length;
        if(!options[index].disabled&&options[index].textContent.trim().toLocaleLowerCase().startsWith(event.key.toLocaleLowerCase())){
          event.preventDefault();event.stopPropagation();focusRow(index,true);break;
        }
      }
    }
  };
  update();
}
export function refreshSelectEffects(root=document){
  root.querySelectorAll('select').forEach(select=>instances.get(select)?.());
}
