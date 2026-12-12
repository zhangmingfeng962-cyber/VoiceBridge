import json
import os
from secrets import token_hex
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

root=Path(os.environ.get('VB_BROWSER_EVIDENCE','artifacts/browser-verify'))
root.mkdir(parents=True,exist_ok=True)
fixture=json.loads(Path('relay/artifacts/account-browser/fixture-info.json').read_text())
room=fixture['room']
origin='http://localhost:4102'
password='VoiceBridge synthetic test 2026!'
fake_capture="""
() => {
  const mic=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  const devices=navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices);
  navigator.mediaDevices.enumerateDevices=async()=>[
    ...await devices(),
    {kind:'videoinput',deviceId:'test-one',label:'合成摄像头 A'},
    {kind:'videoinput',deviceId:'test-two',label:'合成摄像头 B'}
  ];
  navigator.mediaDevices.getUserMedia=options=>{
    if(options.video){
      if(window.rejectNextCamera){window.rejectNextCamera=false;return Promise.reject(new DOMException('Synthetic denied','NotAllowedError'));}
      return Promise.resolve(window.fixtureVideo(options.video.deviceId?.exact||'合成摄像头','#28425f'));
    }
    return mic(options);
  };
}
"""
report={}
with sync_playwright() as playwright:
    browser=playwright.chromium.launch(channel=os.environ.get('VB_BROWSER_CHANNEL') or ('msedge' if os.name=='nt' else None),headless=True,args=['--disable-features=WebRtcHideLocalIpsWithMdns'])
    errors=[]
    def page(context):
        item=context.new_page()
        item.add_init_script("""document.addEventListener('DOMContentLoaded',()=>{
          const style=document.createElement('style');
          style.textContent='body > button, #fixtureCaptureNotice {display:none!important}';
          document.head.append(style);
        });""")
        if os.environ.get('VB_REQUIRE_RELAY'):
            item.add_init_script('''(() => {
              const Native=window.RTCPeerConnection;
              window.RTCPeerConnection=class extends Native {
                constructor(config){super({...config,iceTransportPolicy:'relay'});}
              };
            })();''')
        item.on('pageerror',lambda error: errors.append(str(error)))
        return item
    for width in (390,768,1440):
        landing=page(browser.new_context(viewport={'width':width,'height':880},reduced_motion='reduce' if width==390 else 'no-preference'))
        landing.goto(origin,wait_until='networkidle')
        expect(landing.get_by_role('heading',name='VoiceBridge')).to_be_visible()
        expect(landing.locator('#rooms')).to_have_count(0)
        expect(landing.locator('#invitation')).to_have_count(0)
        assert landing.evaluate('document.querySelector("#homeDots").getBoundingClientRect().height===innerHeight')
        assert landing.evaluate('document.documentElement.scrollWidth===innerWidth')
        if width!=390:
            expect(landing.locator('.techTextReady')).to_be_visible()
        download=landing.get_by_role('link',name='下载 Windows 安装版')
        expect(download).to_have_attribute('href', 'https://github.com/zhangmingfeng962-cyber/VoiceBridge/releases/latest/download/VoiceBridgeSetup.exe')
        expect(download.locator('.vb-download-label')).to_be_visible()
        download.hover()
        expect(download.locator('.vb-download-arrow')).to_have_css('animation-name','none' if width==390 else 'vb-download-slide-in')
        download_bounds=download.bounding_box()
        assert download_bounds['x']>=0 and download_bounds['x']+download_bounds['width']<=width
        expect(landing.locator('#accountLink.vb-login')).to_have_attribute('href','/login')
        if width==390:
            expect(download).to_have_css('transition-duration','0s')
            expect(landing.locator('#accountLink.vb-login')).to_have_css('transition-duration','0s')
        landing.screenshot(path=str(root/f'home-{width}.png'),full_page=True)
        landing.get_by_role('link',name='房间大厅',exact=True).click()
        expect(landing.locator('#rooms')).to_be_visible()
        expect(landing.locator('#invitation')).to_be_visible()
        entry=landing.locator('#openRoom')
        entry.focus()
        expect(entry).to_be_focused()
        expect(entry).to_have_text('进入房间')
        expect(entry.locator('.vb-slide-track')).to_be_visible()
        expect(landing.get_by_role('button',name='网页加入',exact=True)).to_be_enabled()
        expect(landing.locator('#accountLink.vb-login')).to_have_attribute('href','/login')
        if width==1440:
            landing.get_by_role('link',name='登录 / 注册',exact=True).press('Enter')
            expect(landing).to_have_url(origin+'/login')
        landing.context.close()
    report['homeWidths']=[390,768,1440]

    touch=page(browser.new_context(viewport={'width':320,'height':740},is_mobile=True,has_touch=True,device_scale_factor=1))
    touch.goto(origin)
    assert touch.evaluate('matchMedia("(hover: none) and (pointer: coarse)").matches && document.documentElement.scrollWidth===innerWidth')
    expect(touch.locator('.vb-download')).to_be_visible()
    touch.locator('#accountLink').tap()
    expect(touch).to_have_url(origin+'/login')
    touch.context.close()
    report['touchNavigationAt320']=True

    login = page(browser.new_context(viewport={'width':390,'height':850},reduced_motion='no-preference'))
    login.goto(origin+'/login')
    expect(login.get_by_role('heading',name='登录',exact=True)).to_be_visible()
    expect(login.locator('.vb-login')).to_have_count(0)
    expect(login.get_by_role('textbox',name='邮箱')).to_be_visible()
    form = login.locator('.vbMooseForm')
    form.hover()
    login.wait_for_function("""() => Number(new DOMMatrix(getComputedStyle(document.querySelector('.vbMooseForm')).transform).a)>1.025""")
    login.emulate_media(reduced_motion='reduce')
    expect(form).to_have_css('transform','none')
    login.screenshot(path=str(root/'login-390.png'))
    login.locator('#forgotPassword').click()
    expect(login.get_by_role('heading',name='找回密码')).to_be_visible()
    expect(login.locator('#sendCode')).to_be_visible()
    login.locator('#loginTab').click()
    expect(login.locator('#password')).to_be_visible()
    login.context.close()
    report['loginFormAndReducedMotion']=True

    def sign_in(context,address):
        p=page(context)
        p.goto(origin+'/login')
        p.locator('#email').fill(address)
        p.locator('#password').fill(password)
        p.locator('#submitAuth').click()
        p.wait_for_url(origin+'/')
        return p

    ui=sign_in(browser.new_context(viewport={'width':1000,'height':820}),'capacity.6@example.com')
    for route in ('/','/lobby'):
        ui.goto(origin+route)
        expect(ui.locator('#accountLink')).to_have_text('合成容量成员 6')
        expect(ui.locator('#accountLink')).to_have_attribute('href','/account')
        expect(ui.locator('#accountLink.vb-login')).to_have_count(0)
    public_entry=ui.get_by_role('button',name='网页加入',exact=True)
    stalled=[]
    ui.route('**/api/me',lambda route: stalled.append(route))
    with ui.expect_request('**/api/me'):
        public_entry.press('Enter')
    busy_entry=ui.get_by_role('button',name='正在加入…',exact=True)
    expect(busy_entry).to_be_disabled()
    expect(busy_entry).to_have_attribute('aria-busy','true')
    ui.locator('#invitation').fill(room)
    ui.locator('#invitation').press('Enter')
    assert len(stalled)==1
    stalled[0].fulfill(status=503,json={'error':'暂时无法加入，请重试'})
    expect(ui.locator('#joinStatus')).to_have_text('暂时无法加入，请重试')
    expect(public_entry).to_be_enabled()
    expect(public_entry).not_to_have_attribute('aria-busy','true')
    ui.unroute('**/api/me')
    public_entry.click()
    expect(ui).to_have_url(room)
    expect(ui.locator('#join')).to_have_text('进入房间')
    expect(ui.locator('#join.vb-enter')).to_be_enabled()
    ui.locator('#join').press('Enter')
    expect(ui.locator('#connectionBadge')).to_have_text('已连接')
    ui.locator('#leave').click()
    expect(ui.locator('#connectionBadge')).to_have_text('尚未连接')

    made=ui.context.request.post(origin+'/api/rooms',data={'name':'合成邀请验证','public':False})
    assert made.ok
    invitation=made.json()
    private_url=origin+'/room/'+invitation['id']+'#'+invitation['listenToken']+'.'+token_hex(32)
    ui.goto(origin+'/lobby')
    invite=ui.locator('#invitation')
    invite.fill('无效邀请')
    invite.press('Enter')
    expect(ui.locator('#joinStatus')).to_have_text('请粘贴完整房间邀请')
    expect(ui.locator('#openRoom')).to_be_enabled()
    invite.fill(private_url)
    ui.locator('#openRoom').press('Enter')
    expect(ui).to_have_url(private_url)
    ui.locator('#join').click()
    expect(ui.locator('#connectionBadge')).to_have_text('已连接')
    ui.locator('#leave').click()
    expect(ui.locator('#connectionBadge')).to_have_text('尚未连接')
    report['publicAndInvitationEntry']=True

    ui.goto(origin+'/account')
    expect(ui.locator('#profileNickname')).to_have_value('合成容量成员 6')
    logout=ui.get_by_role('button',name='退出登录')
    expect(logout).to_have_css('width','45px')
    logout.focus()
    expect(logout).to_be_focused()
    expect(logout).to_have_css('width','125px')
    expect(logout.locator('.vb-logout-label')).to_have_css('opacity','1')
    ui.screenshot(path=str(root/'account-logout.png'))
    pending_logout=[]
    ui.route('**/api/auth/logout',lambda route: pending_logout.append(route))
    with ui.expect_request('**/api/auth/logout'):
        logout.press('Space')
    expect(ui.locator('#logout')).to_be_disabled()
    expect(ui.locator('#logout')).to_have_text('正在退出…')
    ui.locator('#logout').evaluate('el=>el.click()')
    assert len(pending_logout)==1
    pending_logout[0].fulfill(status=503,json={'error':'暂时无法退出，请重试'})
    expect(ui.locator('#profileStatus')).to_have_text('暂时无法退出，请重试')
    expect(logout).to_be_enabled()
    ui.unroute('**/api/auth/logout')
    logout.click()
    expect(ui).to_have_url(origin+'/login')
    ui.goto(origin+'/account')
    expect(ui).to_have_url(origin+'/login')
    ui.context.close()
    report['loginNavigationAndLogout']=True

    def fresh_member(index,deny=False):
        context=browser.new_context(viewport={'width':1440,'height':900})
        p=page(context)
        p.goto(room)
        p.wait_for_url('**/login')
        p.locator('#registerTab').click()
        address=f'release140.{index}@example.com'
        p.locator('#email').fill(address)
        p.locator('#sendCode').click()
        expect(p.locator('#authError')).to_contain_text('验证码已发送')
        code=context.request.get(origin+'/__fixture-mail',headers={'X-Test-Address':address}).json()['code']
        p.locator('#code').fill(code)
        p.locator('#submitAuth').click()
        expect(p.locator('#confirmPassword')).to_be_visible()
        p.locator('#password').fill('开黑验证12')
        p.locator('#confirmPassword').fill('开黑验证12')
        p.locator('#nickname').fill(f'新成员{index}')
        p.locator('#submitAuth').click()
        p.wait_for_url(room)
        p.evaluate(fake_capture)
        if deny:
            p.evaluate("""() => {
              const capture=navigator.mediaDevices.getUserMedia;
              let first=true;
              navigator.mediaDevices.getUserMedia=options=>{
                if(options.audio&&first){first=false;return Promise.reject(new DOMException('Synthetic denied','NotAllowedError'));}
                return capture(options);
              };
            }""")
        p.locator('#join').click()
        expect(p.locator('#connectionBadge')).to_have_text('已连接')
        if deny:
            expect(p.locator('#status')).to_contain_text('权限未开启')
            p.locator('#microphone').click()
        expect(p.locator('#microphone')).to_have_attribute('aria-checked','true')
        return p

    # Place an already registered user in the screen slot to fit the fixture's isolated mail quota.
    def viewer():
        context=browser.new_context(viewport={'width':1440,'height':900})
        p=sign_in(context,'player.one@example.com')
        p.goto(room)
        p.evaluate(fake_capture)
        p.locator('#join').click()
        expect(p.locator('#connectionBadge')).to_have_text('已连接')
        expect(p.locator('#microphone')).to_have_attribute('aria-checked','true')
        return p

    a=fresh_member(1,True)
    expect(a.locator('#screenPanel')).to_be_hidden()
    expect(a.locator('#audioDock #cameraStart')).to_be_visible()
    expect(a.locator('#audioDock #screenStart')).to_be_visible()
    expect(a.locator('#cameraStart')).to_have_css('background-color','rgba(0, 0, 0, 0)')
    expect(a.locator('#microphone .vb-slide-indicator')).to_be_visible()
    a.locator('#microphone').click()
    expect(a.locator('#microphone')).to_have_attribute('aria-checked','false')
    a.locator('#microphone').click()
    expect(a.locator('#microphone')).to_have_attribute('aria-checked','true')
    a.locator('#audioSettings').click()
    mic_menu=a.get_by_role('combobox',name='真实麦克风',exact=True)
    mic_menu.press('ArrowDown')
    expect(a.get_by_role('option',name='系统默认麦克风')).to_be_visible()
    mic_menu.press('Escape')
    expect(a.get_by_role('listbox',name='真实麦克风')).to_have_count(0)
    a.locator('#closeSettings').click()
    b=fresh_member(2)
    screen=viewer()
    expect(a.locator('#onlineCount')).to_have_text('4 / 8 人')
    duplicate=page(a.context)
    duplicate.goto(room)
    duplicate.locator('#join').click()
    expect(duplicate.locator('#status')).to_contain_text('此账号已在')
    expect(duplicate.locator('#join')).to_have_text('进入房间')
    expect(duplicate.locator('#join')).to_be_enabled()
    expect(a.locator('#connectionBadge')).to_have_text('已连接')
    duplicate.close()
    report['newRegistrationMicrophoneAndDuplicate']=True

    screen.locator('#micGain').evaluate("""el=>{
      for(let i=0;i<450;i++){
        el.value=i%401;
        el.dispatchEvent(new Event('input',{bubbles:true}));
      }
      el.value=175;el.dispatchEvent(new Event('input',{bubbles:true}));
      el.dispatchEvent(new Event('change',{bubbles:true}));
    }""")
    expect(screen.locator('#micGainValue')).to_have_text('175%')
    screen.wait_for_timeout(1800)
    expect(screen.locator('#connectionBadge')).to_have_text('已连接')
    report['rapidVolumeChanges']=450

    def wake_peak(page, selector):
        return page.evaluate("""sel=>Math.max(...[...document.querySelectorAll(sel)].map(bar=>new DOMMatrix(getComputedStyle(bar).transform).d))""",selector)

    a.emulate_media(reduced_motion='no-preference')
    bars='.wakeSlider:has(#speakerGain) .wakeBars i'
    assert wake_peak(a,bars) <= .201
    a.locator('#speakerUp').click()
    expect(a.locator('#speakerGainValue')).to_have_text('110%')
    a.wait_for_function("""sel=>[...document.querySelectorAll(sel)].some(bar=>new DOMMatrix(getComputedStyle(bar).transform).d>.25)""",arg=bars)
    a.wait_for_function("""sel=>[...document.querySelectorAll(sel)].every(bar=>new DOMMatrix(getComputedStyle(bar).transform).d<.201)""",arg=bars)
    a.emulate_media(reduced_motion='reduce')
    a.locator('#speakerDown').click()
    expect(a.locator('#speakerGainValue')).to_have_text('100%')
    assert wake_peak(a,bars) <= .201
    a.emulate_media(reduced_motion='no-preference')
    report['visibleVolumeWakeAndReducedMotion']=True

    total=a.locator('#speakerToggle')
    expect(total.locator('.vb-speaker-waves')).to_have_css('opacity','1')
    total.press('Space')
    expect(total).to_have_attribute('aria-checked','false')
    expect(total.locator('.vb-speaker-muted')).to_have_css('opacity','1')
    expect(a.locator('#speakerGainValue')).to_have_text('0%')
    total.click()
    expect(a.locator('#speakerGainValue')).to_have_text('100%')
    member=a.locator('.member').filter(has=a.locator('.memberName',has_text='新成员2'))
    individual=member.locator('.memberListen')
    expect(individual).to_have_css('background-color','rgba(0, 0, 0, 0)')
    expect(individual.locator('.vb-speaker-disc')).to_have_css('width','50px')
    individual.click()
    expect(individual.locator('.vb-speaker-muted')).to_have_css('opacity','1')
    expect(member.locator('[data-value="0"]')).to_have_text('0%')
    expect(total).to_have_attribute('aria-checked','true')
    individual.click()
    expect(individual.locator('.vb-speaker-waves')).to_have_css('opacity','1')
    for control,switch in [(a.locator('#speakerGain'),total),(member.locator('input[data-kind="0"]'),individual)]:
        control.evaluate("""el=>{el.value='0';el.dispatchEvent(new Event('input',{bubbles:true}));}""")
        expect(switch).to_have_attribute('aria-checked','false')
        expect(switch.locator('.vb-speaker-muted')).to_have_css('opacity','1')
        switch.click()
        expect(switch).to_have_attribute('aria-checked','true')
    report['independentSpeakerIconsAndZeroVolume']=True

    screen.evaluate("""() => {
      const capture=navigator.mediaDevices.getDisplayMedia;
      navigator.mediaDevices.getDisplayMedia=async options=>{
        if(!options.audio)return capture(options);
        window.fixtureSoundOptions=options;
        const stream=window.fixtureVideo();
        const sound=window.fixtureSound().getAudioTracks()[0];
        Object.defineProperty(sound,'label',{value:window.nextWindowAudio||'Application Audio'});
        stream.addTrack(sound);
        window.fixtureLastShare=stream;
        return stream;
      };
    }""")
    music=screen.locator('#share')
    music.click()
    expect(music).to_have_attribute('aria-checked','true')
    screen.wait_for_function("""()=>new DOMMatrix(getComputedStyle(document.querySelector('#share .vb-slide-indicator')).transform).m41>0""")
    expect(a.locator('.memberStatus',has_text='正在共享 软件声音')).to_be_visible()
    assert screen.evaluate('window.fixtureSoundOptions.windowAudio==="window" && window.fixtureSoundOptions.systemAudio==="exclude"')
    music.click()
    expect(music).to_have_attribute('aria-checked','false')
    screen.wait_for_function("""()=>new DOMMatrix(getComputedStyle(document.querySelector('#share .vb-slide-indicator')).transform).m41<0""")
    screen.evaluate('window.nextWindowAudio="System Audio"')
    music.click()
    expect(screen.locator('#sourceStatus')).to_contain_text('只有系统音频')
    expect(music).to_have_attribute('aria-checked','false')
    assert screen.evaluate('window.fixtureLastShare.getTracks().every(track=>track.readyState==="ended")')
    report['programAudioOnlyAndSystemFallbackRejected']=True

    a.evaluate('window.rejectNextCamera=true')
    a.locator('#cameraStart').click()
    expect(a.locator('#cameraStatus')).to_contain_text('摄像头未获授权')
    expect(a.locator('#microphone')).to_have_attribute('aria-checked','true')
    a.locator('#cameraStart').click()
    b.locator('#cameraStart').click()
    screen.locator('#screenStart').click()
    expect(a.locator('#cameraPreview')).to_be_visible(timeout=9000)
    expect(a.locator('#cameraStart')).to_have_attribute('aria-checked','true')
    expect(screen.locator('#screenStart')).to_have_attribute('aria-checked','true')
    expect(b.locator('#cameraPreview')).to_be_visible(timeout=9000)
    expect(b.locator('#cameraDevice option[value=test-two]')).to_have_count(1)
    b.evaluate('window.previousCamera=document.querySelector("#cameraPreview").srcObject.getVideoTracks()[0]')
    b.locator('#videoSettings').click()
    b.get_by_role('combobox',name='摄像头设备').click()
    b.get_by_role('option',name='合成摄像头 B').click()
    b.wait_for_function('()=>window.previousCamera.readyState==="ended"')
    b.locator('#closeVideoSettings').click()
    expect(b.locator('#cameraPreview')).to_be_visible()
    expect(screen.locator('#screenVideo')).to_be_visible(timeout=9000)
    a.wait_for_function('()=>document.querySelector("#screenVideo").videoWidth>0',timeout=25000)
    screen.wait_for_function('()=>[...document.querySelectorAll(".cameraTile video")].filter(v=>v.videoWidth>0).length===2',timeout=25000)
    expect(screen.locator('.memberVisual .memberCamera .cameraTile video:visible')).to_have_count(2)
    expect(a.locator('.memberVisual #cameraPreview')).to_be_visible()
    for p in (a,screen):
        assert p.evaluate("""() => [...document.querySelectorAll('.memberVisual:has(video:not([hidden]))')].every(visual=>{
          const video=visual.querySelector('video').getBoundingClientRect();
          const avatar=visual.querySelector('.memberIdentity').getBoundingClientRect();
          const info=visual.nextElementSibling.getBoundingClientRect();
          return avatar.left>video.left&&avatar.left-video.left<14&&avatar.bottom<video.bottom&&video.bottom-avatar.bottom<14&&info.left>=video.right;
        })""")
    for p, selector in [(a,'#cameraLocalStage'),(screen,'.memberCamera .cameraStage'),(a,'#screenZoom')]:
        thumbnail=p.locator(selector).first
        width=thumbnail.bounding_box()['width']
        assert width>112,(selector,width)
        thumbnail.click()
        expect(p.locator('#mediaZoom')).to_be_visible()
        expect(thumbnail).to_have_attribute('aria-expanded','true')
        assert p.locator('#mediaZoomVideo').bounding_box()['width'] > width
        assert p.evaluate("""sel=>document.querySelector('#mediaZoomVideo').srcObject===document.querySelector(sel+' video').srcObject""",selector)
        p.locator('#mediaZoomToggle').click()
        expect(p.locator('#mediaZoom')).to_be_hidden()
        expect(thumbnail).to_have_attribute('aria-expanded','false')
    a.locator('#screenZoom').focus()
    a.locator('#screenZoom').press('Enter')
    expect(a.locator('#mediaZoom')).to_be_visible()
    a.keyboard.press('Escape')
    expect(a.locator('#mediaZoom')).to_be_hidden()
    expect(a.locator('#screenZoom')).to_be_focused()
    report['selfCameraRemoteCameraScreenClickToZoom']=True
    screen.screenshot(path=str(root/'room-1440.png'),full_page=True)
    assert screen.evaluate("""() => {
      const workspace=document.querySelector('#roomWorkspace'),dock=document.querySelector('#audioDock');
      return workspace.getBoundingClientRect().bottom<=dock.getBoundingClientRect().top;
    }""")
    screen.locator('#screenStage').scroll_into_view_if_needed()
    screen.screenshot(path=str(root/'room-screen-1440.png'))
    for width in (768,390):
        screen.set_viewport_size({'width':width,'height':850})
        screen.screenshot(path=str(root/f'room-{width}.png'),full_page=True)
        assert screen.evaluate('document.documentElement.scrollWidth===innerWidth')
    report['concurrentCameraAndDisplay']={'cameras':2,'displays':1,'transport':'TURN relay only' if os.environ.get('VB_REQUIRE_RELAY') else 'local WebRTC'}

    screen.locator('#cameraStart').click()
    expect(screen.locator('#cameraPreview')).to_be_visible(timeout=12000)
    expect(a.locator('#screenVideo')).to_be_hidden()
    screen.locator('#cameraStart').click()
    expect(screen.locator('#cameraPreview')).to_be_hidden()
    expect(screen.locator('#connectionBadge')).to_have_text('已连接')
    report['atomicCameraSwitch']=True
    assert screen.context.request.post(origin+'/__fill').ok
    expect(screen.locator('#onlineCount')).to_have_text('8 / 8 人')
    capacity=page(screen.context)
    capacity.goto(origin+'/lobby')
    full=capacity.get_by_role('button',name='已满',exact=True)
    expect(full).to_be_disabled()
    expect(full.locator('.vb-slide-track')).to_be_visible()
    capacity.close()
    report['fullRoomEntryDisabled']=True
    before=screen.context.request.get(origin+'/__stats').json()['testMembers'][0]['id']
    assert screen.context.request.post(origin+'/__drop').ok
    expect(screen.locator('#status')).to_contain_text('连接已恢复',timeout=15000)
    after=screen.context.request.get(origin+'/__stats').json()['testMembers'][0]['id']
    assert before==after
    report['fullRoomRecovery']=True
    if os.environ.get('VB_REQUIRE_RELAY'):
        expect(a.locator('#screenRelay')).to_contain_text('服务器中继')
    stats=screen.context.request.get(origin+'/__stats').json()
    assert stats['frames']>0,stats
    report['syntheticAudioFrames']=stats['frames']

    # Exercise the real one-time handoff from a website and then a .controls URL
    # built by the same desktop connection. Both use the original member seat.
    screen.get_by_role('combobox',name='音乐来源').click()
    screen.get_by_role('option',name='Windows 程序列表').click()
    expect(music).to_be_hidden()
    program=screen.locator('#programLaunch')
    expect(program).not_to_have_attribute('aria-disabled','true',timeout=12000)
    link=urlsplit(program.get_attribute('href'))
    result=screen.context.request.post(origin+'/__desktop-transfer',data={'ticket':link.path.rsplit('/',1)[1]})
    assert result.ok,result.json()
    expect(screen.locator('#sourceHint')).to_contain_text('本机检测到 2 个音源',timeout=15000)
    assert screen.context.request.get(origin+'/__stats').json()['testMembers'][0]['id']==before
    expect(screen.locator('#onlineCount')).to_have_text('8 / 8 人')
    screen.get_by_role('combobox',name='音乐来源').click()
    screen.get_by_role('option',name='合成播放器 A · 正在发声').click()
    expect(music).to_be_enabled()
    music.click()
    expect(a.locator('.memberStatus',has_text='合成播放器 A')).to_be_visible()
    assert screen.evaluate('window.fixtureSoundOptions.windowAudio==="window"')
    opened=page(screen.context)
    opened.goto(result.json()['url'])
    opened.evaluate(fake_capture)
    expect(opened.locator('#sourceHint')).to_contain_text('本机检测到 2 个音源')
    expect(opened.locator('#cameraStart')).to_be_enabled()
    expect(opened.locator('#screenStart')).to_be_enabled()
    opened.locator('#cameraStart').click()
    expect(opened.locator('#cameraPreview')).to_be_visible()
    expect(a.locator('.memberCamera .cameraTile video')).not_to_have_count(0)
    opened.locator('#screenStart').click()
    expect(opened.locator('#screenVideo')).to_be_visible()
    a.wait_for_function('()=>document.querySelector("#screenVideo").videoWidth>0',timeout=25000)
    expect(opened.locator('#microphone')).to_have_attribute('aria-checked','true')
    expect(a.locator('.memberStatus',has_text='合成播放器 A')).to_be_visible()
    opened.locator('#screenStart').click()
    expect(a.locator('#screenPanel')).to_be_hidden()
    report['desktopOpenedBrowserAndNativeSources']=True

    desktop_url=result.json()['url']
    parsed=urlsplit(desktop_url)
    member_id=parsed.fragment.split('.')[3]
    attachment=screen.context.request.post(origin+'/api/auth/desktop-ticket',data={
        'roomId':parsed.path.rsplit('/',1)[1],'memberId':member_id,
    })
    assert attachment.ok
    embedded=page(browser.new_context(viewport={'width':480,'height':760},reduced_motion='reduce'))
    embedded.add_init_script("""(() => {
      const bridge=new EventTarget(),ticket="""+json.dumps(attachment.json()['ticket'])+""";
      bridge.postMessage=message=>{
        if(message.type==='refreshAttachment'){
          queueMicrotask(()=>bridge.dispatchEvent(new MessageEvent('message',{data:{type:'attachment',ticket}})));
        }
        if(message.type==='memberGains')window.fixtureMemberGains=message.gains;
      };
      window.chrome ||= {};
      window.chrome.webview=bridge;
    })();""")
    embedded.goto(desktop_url.removesuffix('.controls')+'.embedded.media')
    embedded.evaluate(fake_capture)
    expect(embedded.locator('#connectionBadge')).to_have_text('已连接')
    embedded.wait_for_function("""()=>!document.getElementById('videoActivate').hidden||!document.getElementById('cameraStart').disabled""")
    if embedded.locator('#videoActivate').is_visible():
        embedded.locator('#videoActivate').click()
    expect(embedded.locator('#cameraStart')).to_be_enabled()
    expect(embedded.locator('#cameraStart .vb-slide-indicator')).to_have_css('transition-duration','0s')
    embedded.locator('#cameraStart').click()
    expect(embedded.locator('#cameraPreview')).to_be_visible()
    speaker=embedded.locator('.memberListen:visible').first
    speaker.click()
    expect(speaker).to_have_attribute('aria-checked','false')
    expect(speaker.locator('.vb-speaker-muted')).to_have_css('opacity','1')
    embedded.wait_for_function("""()=>Object.values(window.fixtureMemberGains?.memberVoice||{}).includes(0)""")
    embedded.set_viewport_size({'width':320,'height':700})
    assert embedded.evaluate('document.documentElement.scrollWidth===innerWidth')
    embedded.screenshot(path=str(root/'room-embedded-320.png'),full_page=True)
    embedded.context.close()
    report['embeddedCameraAndSpeakerControls']=True

    report['pageErrors']=errors
    assert not errors,errors
    browser.close()
(root/'browser-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
print(json.dumps(report,ensure_ascii=False))
