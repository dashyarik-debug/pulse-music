"""Verify opt-in and queue behavior in Chromium. The YouTube adapter is simulated by default."""
import os
from playwright.sync_api import sync_playwright
root=os.getenv('PULSE_TEST_URL','http://127.0.0.1:3111')
live=os.getenv('PULSE_TEST_PUBLIC_EMBED')=='1'
tracks=[dict(id='it_'+str(i+1), title=name, duration=duration, artist="The Neighbourhood",
             album='(((((ultraSOUND)))))',source='itunes') for i,(name,duration) in enumerate([('Hula Girl',245),('OMG',183)])]
script="""
window.YT={Player:class {
  constructor(node,options){
    this.options=options; this.id=options.videoId;
    this.frame=document.createElement('iframe');node.replaceWith(this.frame);
    window.testPlayer=this;this.seconds=0;
    setTimeout(()=>options.events.onReady({target:this}),10);
  }
  playVideo(){this.active=true;setTimeout(()=>this.event(1),15)}
  pauseVideo(){if(this.active){this.active=false;this.event(2)}}
  event(data){this.options.events.onStateChange({target:this,data})}
  getCurrentTime(){return this.seconds}
  getDuration(){return ['_LcKRDJFS9U','MymuBmKpOPE'].includes(this.id)?183:245}
  setVolume(){}
  seekTo(n){this.seconds=n}
  destroy(){this.active=false; this.frame.remove()}
}};
window.onYouTubeIframeAPIReady()
"""
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('PULSE_CHROMIUM'),args=['--disable-dev-shm-usage'])
    c=browser.new_context(viewport={'width':375,'height':780},service_workers='block')
    page=c.new_page()
    page.set_default_timeout(22000)
    errors=[]
    calls=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.on('request',lambda r:calls.append(r.url.split('?')[0]))
    page.route('**/api/search?*',lambda r:r.fulfill(json={'tracks':tracks,'albums':[],'artists':[],'indieTracks':[],'radio':[]}))
    if live:
        page.on('requestfailed',lambda r:print('Network failure',r.url.split('?')[0][:75],r.failure) if 'youtube.com/' in r.url else None)
    if not live:
        page.route('https://www.youtube.com/embed/**',lambda r:r.fulfill(content_type='text/html',body='<html></html>'))
        page.route('https://www.youtube.com/iframe_api',lambda r:r.fulfill(content_type='application/javascript',body=script))
    page.goto(root+'/search?q=The+Neighbourhood+ultrasound',wait_until='domcontentloaded')
    btn=page.get_by_role('button',name='Слушать в плеере YouTube · 2')
    btn.wait_for()
    assert not [r for r in calls if 'youtube.com/' in r]
    assert page.evaluate('document.documentElement.scrollWidth<=375')
    btn.click()
    page.wait_for_selector('#video-slot iframe')
    if live:
        page.wait_for_timeout(12000)
        print('Live embed loaded',page.locator('#video-slot iframe').count(),page.locator('[role=dialog]').inner_text()[:170])
        print('Live playback progress',page.evaluate("JSON.parse(localStorage.getItem('pulse-queue-v1')).currentTime"))
        assert page.evaluate("JSON.parse(localStorage.getItem('pulse-queue-v1')).currentTime>0"), "Unconfirmed external playback"
        browser.close()
        raise SystemExit
    page.wait_for_function("window.testPlayer && testPlayer.id==='4Jq0ChdhGk4' && testPlayer.active")
    assert page.evaluate("!document.querySelector('audio').src")
    page.evaluate("testPlayer.event(0)")
    page.wait_for_function("testPlayer.id==='_LcKRDJFS9U' && testPlayer.active")
    page.evaluate("Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'))")
    page.wait_for_function("!testPlayer.active")
    page.evaluate("delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))")
    page.get_by_label('Свернуть плеер').click()
    page.wait_for_function("!document.querySelector('#video-slot iframe')")
    assert page.evaluate("document.querySelector('audio').paused")
    assert not [x for x in calls if '/api/stream/' in x or '/api/resolve' in x or 'onrender' in x]
    page.wait_for_function("!document.querySelector('[role=dialog]')")
    page.locator('button[aria-label="Открыть студийную запись «OMG» в плеере YouTube"]').click()
    page.wait_for_function("testPlayer.active && testPlayer.id==='_LcKRDJFS9U'")
    page.evaluate('testPlayer.options.events.onError({data:150})')
    page.wait_for_function("testPlayer.active && testPlayer.id==='MymuBmKpOPE'")
    page.evaluate('testPlayer.options.events.onError({data:150})')
    page.wait_for_function("document.body.innerText.includes('YouTube не разрешает встроенное')")
    page.get_by_label('Свернуть плеер').click()
    page.wait_for_function("!document.querySelector('[role=dialog]')")
    link=page.locator('a[aria-label="Открыть в YouTube · OMG"]')
    assert link.get_attribute('href')=='https://www.youtube.com/watch?v=_LcKRDJFS9U'
    print('PASS 150 yields an external link and removes blocked song from embedded queue')
    assert not errors,errors
    print('PASS explicit YouTube, visible frame, auto next, pause on hide, no audio leak or Render')
    browser.close()
