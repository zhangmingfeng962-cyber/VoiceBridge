import {currentUser} from './auth-client.js';
import './uiverse-controls.js';

const notice = document.getElementById('releaseNotice');
if (notice && document.documentElement.dataset.channel === 'preview') {
  notice.hidden = false;
  notice.textContent = 'VoiceBridge 测试版 · ' + document.documentElement.dataset.version;
}
void currentUser().then(user => {
  const link = document.getElementById('accountLink');
  link.textContent = user.nickname;
  link.href = '/account';
}).catch(() => {});
