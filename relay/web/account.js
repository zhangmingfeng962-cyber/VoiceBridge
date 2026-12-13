import {validateNewPassword} from './password-policy.js';
import {requireLogin,accountApi,avatarPng,announceAccount} from './auth-client.js';import {savePreferences} from './preferences.js';
import {setLogoutBusy} from './uiverse-controls.js';
import {avatars} from './room-presets.js';
const el=id=>document.getElementById(id);let user,avatar;
let selectedPreset=null;
function show(){el('profileNickname').value=user.nickname;el('accountId').textContent='账号 '+user.shortId;el('profileInitial').textContent=[...user.nickname][0]||'友';el('profileInitial').hidden=!!user.avatarUrl;el('profileAvatar').hidden=!user.avatarUrl;if(user.avatarUrl)el('profileAvatar').src=user.avatarUrl;}
void requireLogin().then(value=>{if(value){user=value;show();}}).catch(error=>el('profileStatus').textContent=error.message);
function previewPicture(source){el('profileAvatar').src=source;el('profileAvatar').hidden=false;el('profileInitial').hidden=true;}
const presetButtons=[];
for(const [index,url] of avatars.entries()){
  const button=document.createElement('button'),image=document.createElement('img');
  button.type='button';button.setAttribute('aria-label','默认头像 '+(index+1));button.setAttribute('aria-pressed','false');
  image.src=url;image.alt='';button.append(image);presetButtons.push(button);el('avatarPresets').append(button);
  button.onclick=()=>{selectedPreset=url;avatar=null;for(const item of presetButtons)item.setAttribute('aria-pressed',String(item===button));previewPicture(url);};
}
el('profileFile').onchange=async()=>{try{const file=el('profileFile').files[0];if(!file)return;avatar=await avatarPng(file);selectedPreset=null;for(const item of presetButtons)item.setAttribute('aria-pressed','false');previewPicture('data:image/png;base64,'+avatar);}catch(error){el('profileStatus').textContent=error.message;}};
el('profileForm').onsubmit=async event=>{event.preventDefault();el('saveProfile').disabled=true;try{
  user=(await accountApi('/api/me',{nickname:el('profileNickname').value},'PATCH')).user;
  if(selectedPreset){const response=await fetch(selectedPreset);if(!response.ok)throw Error('头像加载失败，请重试');avatar=await avatarPng(await response.blob());}
  if(avatar)user=(await accountApi('/api/me/avatar',{png:avatar})).user;
  avatar=null;selectedPreset=null;savePreferences({nickname:user.nickname});show();el('profileStatus').textContent='资料已保存，房间中的资料也会同步。';
}catch(error){el('profileStatus').textContent=error.message;}finally{el('saveProfile').disabled=false;}};
el('passwordForm').onsubmit=async event=>{event.preventDefault();if(el('newPassword').value!==el('newPasswordAgain').value){el('profileStatus').textContent='两次输入的新密码不一致';return;}const policy=validateNewPassword(el('newPassword').value);if(policy.error){el('profileStatus').textContent=policy.error;return;}el('changePassword').disabled=true;try{await accountApi('/api/auth/password',{currentPassword:el('oldPassword').value,newPassword:el('newPassword').value});el('passwordForm').reset();el('profileStatus').textContent='密码已修改。其他设备需要使用新密码登录。';}catch(error){el('profileStatus').textContent=error.message;}finally{el('changePassword').disabled=false;}};
const logout=el('logout');
logout.onclick=async()=>{
  if(logout.disabled)return;
  setLogoutBusy(logout,true);el('profileStatus').textContent='';
  try{
    await accountApi('/api/auth/logout');
    announceAccount(null);
    location.replace('/login');
  }catch(error){
    setLogoutBusy(logout,false);el('profileStatus').textContent=error.message;
  }
};
