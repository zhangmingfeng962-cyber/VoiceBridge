import {validateNewPassword} from './password-policy.js';
import {requireLogin,accountApi,avatarPng,announceAccount} from './auth-client.js';import {savePreferences} from './preferences.js';
import {setLogoutBusy} from './uiverse-controls.js';
const el=id=>document.getElementById(id);let user,avatar;
function show(){el('profileNickname').value=user.nickname;el('accountId').textContent='账号 '+user.shortId;el('profileInitial').textContent=[...user.nickname][0]||'友';el('profileInitial').hidden=!!user.avatarUrl;el('profileAvatar').hidden=!user.avatarUrl;if(user.avatarUrl)el('profileAvatar').src=user.avatarUrl;}
void requireLogin().then(value=>{if(value){user=value;show();}}).catch(error=>el('profileStatus').textContent=error.message);
el('profileFile').onchange=async()=>{try{avatar=await avatarPng(el('profileFile').files[0]);el('profileAvatar').src='data:image/png;base64,'+avatar;el('profileAvatar').hidden=false;el('profileInitial').hidden=true;}catch(error){el('profileStatus').textContent=error.message;}};
el('profileForm').onsubmit=async event=>{event.preventDefault();el('saveProfile').disabled=true;try{user=(await accountApi('/api/me',{nickname:el('profileNickname').value},'PATCH')).user;if(avatar)user=(await accountApi('/api/me/avatar',{png:avatar})).user;avatar=null;savePreferences({nickname:user.nickname});show();el('profileStatus').textContent='资料已保存，房间中的资料也会同步。';}catch(error){el('profileStatus').textContent=error.message;}finally{el('saveProfile').disabled=false;}};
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
