import {currentUser} from './auth-client.js';
import {showProfileLink} from './uiverse-controls.js';

const notice = document.getElementById('releaseNotice');
if (notice && document.documentElement.dataset.channel === 'preview') {
  notice.hidden = false;
  notice.textContent = 'VoiceBridge 测试版 · ' + document.documentElement.dataset.version;
}
void currentUser().then(user => {
  showProfileLink(document.getElementById('accountLink'), user.nickname);
}).catch(() => {});
