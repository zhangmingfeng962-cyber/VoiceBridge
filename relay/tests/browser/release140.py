import json
import os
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
        download=landing.locator('a.vb-download')
        expect(download).to_have_attribute('href', 'https://github.com/zhangmingfeng962-cyber/VoiceBridge/releases/latest/download/VoiceBridgeSetup.exe')
        download.hover()
        landing.wait_for_function("""() => document.querySelector('.vb-download-sweep').getBoundingClientRect().width>50""")
        landing.screenshot(path=str(root/f'home-{width}.png'),full_page=True)
        landing.get_by_role('link',name='房间大厅',exact=True).click()
        expect(landing.locator('#rooms')).to_be_visible()
        expect(landing.locator('#invitation')).to_be_visible()
        entry=landing.locator('#openRoom')
        entry.focus()
        expect(entry).to_be_focused()
        expect(entry.locator('.vb-enter-clip')).to_have_css('border-top-color','rgb(39, 195, 159)')
        landing.context.close()
    report['homeWidths']=[390,768,1440]

    login = page(browser.new_context(viewport={'width':390,'height':850},reduced_motion='no-preference'))
    login.goto(origin+'/login')
    expect(login.get_by_role('heading',name='登录',exact=True)).to_be_visible()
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
        p=page(context)
        p.goto(origin+'/login')
        p.locator('#email').fill('player.one@example.com')
        p.locator('#password').fill(password)
        p.locator('#submitAuth').click()
        p.wait_for_url(origin+'/')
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
    assert a.evaluate("""() => {
      const ids=[...document.querySelectorAll('.vb-goo-art filter')].map(node=>node.id);
      return ids.length>4&&ids.length===new Set(ids).size;
    }""")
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
    expect(music.locator('.vb-goo-bg')).to_have_css('fill','rgb(24, 104, 227)')
    expect(a.locator('.memberStatus',has_text='正在共享 软件声音')).to_be_visible()
    assert screen.evaluate('window.fixtureSoundOptions.windowAudio==="window" && window.fixtureSoundOptions.systemAudio==="exclude"')
    music.click()
    expect(music).to_have_attribute('aria-checked','false')
    expect(music.locator('.vb-goo-bg')).to_have_css('fill','rgb(211, 211, 214)')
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
    report['pageErrors']=errors
    assert not errors,errors
    browser.close()
(root/'browser-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
print(json.dumps(report,ensure_ascii=False))
