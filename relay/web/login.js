import {preview} from './release-channel.js';
import {validateNewPassword} from './password-policy.js';
import {accountApi,returnTarget,avatarPng,currentUser,announceAccount} from './auth-client.js';
import {readPreferences,savePreferences} from './preferences.js';
const el=id=>document.getElementById(id);let mode='login',stage='email',ticket=null,busy=false,sendingCode=false,avatar=null,cooldownUntil=0;
el('nickname').value=readPreferences().nickname==='朋友'?'':readPreferences().nickname;
function codeButton(){
  const seconds=Math.ceil((cooldownUntil-Date.now())/1000);
  el('sendCode').disabled=seconds>0||busy||sendingCode;
  el('sendCode').textContent=seconds>0?seconds+' 秒后重发':sendingCode?'正在发送…':'获取验证码';
}
function render(){
  const login=mode==='login',signup=mode==='register',verified=stage==='password';
  el('authTitle').textContent=login?'登录':signup?'创建账号':'找回密码';
  el('authHint').hidden=login;
  el('authHint').textContent=verified?'请设置你的新密码。':signup?'先验证邮箱，再设置密码和个人资料。':'验证注册邮箱后，设置新密码。';
  el('loginTab').hidden=login;el('registerTab').hidden=!login;el('forgotPassword').hidden=!login;
  for(const id of ['loginTab','registerTab','forgotPassword','submitAuth'])el(id).disabled=busy||sendingCode;
  el('codeStep').hidden=login||verified;
  el('previewInviteField').hidden=!preview||!signup||verified;
  el('previewInvite').required=!el('previewInviteField').hidden;
  el('passwordStep').hidden=!login&&!verified;el('setupFields').hidden=login;el('registerProfile').hidden=!signup;
  el('email').readOnly=verified;el('password').required=login||verified;
  el('password').autocomplete=login?'current-password':'new-password';
  el('password').placeholder=el('passwordLabel').textContent=login?'密码':'新密码';
  el('confirmPassword').required=verified;el('nickname').required=signup&&verified;el('code').required=!login&&!verified;
  el('submitAuth').textContent=busy?'正在处理…':login?'登录':!verified?'验证邮箱':signup?'注册并进入大厅':'保存新密码';
  codeButton();
}
function passwordVisibility(show){
  for(const id of ['password','confirmPassword'])el(id).type=show?'text':'password';
  el('showPassword').textContent=show?'隐藏':'显示';el('showPassword').setAttribute('aria-pressed',String(show));
  el('showPassword').setAttribute('aria-label',show?'隐藏密码':'显示密码');
}
function change(next){mode=next;stage='email';ticket=null;el('authError').textContent='';el('code').value='';el('password').value='';el('confirmPassword').value='';passwordVisibility(false);render();el('email').focus();}
el('loginTab').onclick=()=>change('login');el('registerTab').onclick=()=>change('register');el('forgotPassword').onclick=()=>change('reset');
el('showPassword').onclick=()=>passwordVisibility(el('password').type==='password');
el('avatar').onchange=async()=>{try{avatar=await avatarPng(el('avatar').files[0]);el('avatarPreview').src='data:image/png;base64,'+avatar;el('avatarPreview').hidden=false;}catch(error){avatar=null;el('authError').textContent=error.message;}};
el('sendCode').onclick=async()=>{
  if(busy||sendingCode||Date.now()<cooldownUntil)return;
  if(!el('email').reportValidity()||!el('previewInvite').reportValidity())return;
  sendingCode=true;render();el('authError').textContent='正在发送验证码…';
  try{
    await accountApi('/api/auth/code',{address:el('email').value,purpose:mode,...(preview&&mode==='register'?{previewInvite:el('previewInvite').value.trim()}: {})});
    cooldownUntil=Date.now()+60000;el('authError').textContent='验证码已发送，请查看邮箱。';el('code').focus();
  }catch(error){el('authError').textContent=error.message;}
  finally{sendingCode=false;render();}
};
setInterval(codeButton,500);
el('authForm').onsubmit=async event=>{event.preventDefault();if(busy||sendingCode)return;busy=true;render();el('authError').textContent='';try{
 if(mode!=='login'&&stage==='email'){const verified=await accountApi('/api/auth/verify',{address:el('email').value,code:el('code').value,purpose:mode});ticket=verified.verificationToken;stage='password';el('password').focus();return;}
 if(mode!=='login'){const policy=validateNewPassword(el('password').value);if(policy.error)throw Error(policy.error);if(el('password').value!==el('confirmPassword').value)throw Error('两次输入的密码不一致');}
 const result=mode==='login'?await accountApi('/api/auth/login',{address:el('email').value,password:el('password').value}):mode==='register'?await accountApi('/api/auth/register',{verificationToken:ticket,password:el('password').value,nickname:el('nickname').value}):await accountApi('/api/auth/reset',{verificationToken:ticket,password:el('password').value});
 if(mode==='reset'){change('login');el('authError').textContent='密码已更新，请使用新密码登录。';return;}
 if(result.user)savePreferences({nickname:result.user.nickname});if(avatar&&mode==='register'){try{await accountApi('/api/me/avatar',{png:avatar});}catch{sessionStorage.setItem('voicebridge.profileNotice','头像未能上传，可在个人资料里重试。');}}
 announceAccount(result.user?.id);location.replace(returnTarget());
 }catch(error){el('authError').textContent=error.message;}finally{busy=false;render();if(stage==='password'&&mode!=='login')el('password').focus();}};
render();void currentUser().then(()=>location.replace(returnTarget())).catch(()=>{});
