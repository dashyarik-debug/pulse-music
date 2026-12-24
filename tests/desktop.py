"""Run against npm start. Real audio decoding with synthetic test signals. No real account needed."""
from playwright.sync_api import sync_playwright
from io import BytesIO
import wave
import os
import math
import re

root = os.getenv("PULSE_TEST_URL", "http://127.0.0.1:3111")
tracks = [dict(id="au_test"+str(i), source="audius", title="Signal "+str(i), artist="Fixture",
               duration=48, isFullAudio=True, downloadable=False) for i in range(3)]
audio = BytesIO()
with wave.open(audio, 'wb') as wav:
    wav.setparams((1, 1, 8000, 0, 'NONE', 'uncompressed'))
    wav.writeframes(bytes(128+int(5*math.sin(2*math.pi*220*i/8000)) for i in range(8000))*48)


def serve(route):
    data = audio.getvalue()
    header = route.request.headers.get('range')
    lo, hi = 0, len(data)-1
    if header:
        start, end = header[6:].split('-')
        lo, hi = int(start or 0), min(hi, int(end or hi))
    headers = {'Accept-Ranges':'bytes','Content-Type':'audio/wav','Content-Length':str(hi-lo+1)}
    if header:
        headers['Content-Range'] = f'bytes {lo}-{hi}/{len(data)}'
    route.fulfill(status=206 if header else 200, headers=headers, body=data[lo:hi+1])


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('PULSE_CHROMIUM'), args=['--disable-dev-shm-usage'])
    c = browser.new_context(viewport={'width':1366,'height':840},service_workers='block')
    p = c.new_page()
    p.set_default_timeout(16000)
    errors = []
    requests = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.on('request', lambda r: requests.append(r.url.split('?')[0]))
    p.route('**/api/listen',lambda r:r.fulfill(json={'tracks':tracks,'streams':{}}))
    p.route('**/api/trending?*',lambda r:r.fulfill(json={'tracks':tracks}))
    p.route('**/api/likes*',lambda r:r.fulfill(json={'likes':[]}))
    p.route('**/api/recommend*',lambda r:r.fulfill(json={'tracks':[]}))
    p.route('https://api.audius.co/v1/tracks/*/stream', serve)
    p.add_init_script("""
      window.actions={};
      const bind=navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
      navigator.mediaSession.setActionHandler=(name,cb)=>{actions[name]=cb;return bind(name,cb)};
      window.audio=()=>document.querySelector('audio');
      window.snapshot=()=>JSON.parse(localStorage.getItem('pulse-queue-v1'));
      document.addEventListener('click',()=>window.lastClick=performance.now(),true);
      document.addEventListener('playing',()=>window.latency=performance.now()-window.lastClick,true);
    """)
    p.route('**/api/listen?id=*',lambda r:r.fulfill(json={'tracks':tracks,'streams':{}}))
    p.goto(root,wait_until='domcontentloaded')
    p.locator('button.feature').click()
    p.wait_for_function('!audio().paused && audio().currentTime>0.3')
    print("Fixture start (ms)",round(p.evaluate('window.latency')))
    p.wait_for_function("performance.getEntriesByType('resource').some(r=>r.name.includes('/api/listen?id=au_test1'))")
    p.route('**/api/listen',lambda r:r.fulfill(status=503,json={'tracks':[]}))
    p.evaluate('''() => {
      Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
      document.dispatchEvent(new Event('visibilitychange'));
      const original=Date.now;
      Date.now=()=>original()+120000;
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
      Date.now=original;
    }''')
    p.wait_for_function("performance.getEntriesByType('resource').filter(r=>r.name.endsWith('/api/listen')).length>=2")
    p.wait_for_timeout(350)
    assert p.evaluate("!audio().paused && audio().currentTime>1 && JSON.parse(localStorage.getItem('pulse-open-metadata-v1')).tracks.length===3")
    print('Prefetch, simulated 2-minute absence, 503 keeps playback and saved list PASS')
    p.evaluate("actions.nexttrack({})")
    p.wait_for_function("snapshot().index===1 && audio().currentTime>0.3")
    p.evaluate("actions.seekto({seekTime:23})")
    p.wait_for_function("audio().currentTime>=23")
    p.evaluate("actions.pause({})")
    p.wait_for_function("audio().paused && snapshot().currentTime>=22")
    p.reload(wait_until='domcontentloaded')
    p.wait_for_selector('button:has-text("Продолжить с")')
    p.wait_for_timeout(600)
    assert p.evaluate("audio().paused && !audio().src && snapshot().index===1 && snapshot().queue.length===3")
    if os.getenv('PULSE_SCREEN'):
        p.screenshot(path=os.environ['PULSE_SCREEN'])
    p.locator('button:has-text("Продолжить с")').first.click()
    p.wait_for_function("!audio().paused && audio().currentTime>=23.3 && navigator.mediaSession.metadata.title==='Signal 1'")
    print('Restart and resume PASS')
    # Force an actual decoder error, signal offline, then restore connectivity.
    for cancel in (False,True):
        p.evaluate("""Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false});
          window.dispatchEvent(new Event('offline'));audio().src='data:audio/wav;base64,YQ==';audio().load()""")
        p.wait_for_function("document.body.innerText.includes('Жду подключения')")
        if cancel:
            p.evaluate('actions.pause({})')
        p.evaluate("delete navigator.onLine;window.dispatchEvent(new Event('online'))")
        if cancel:
            p.wait_for_timeout(800)
            assert p.evaluate('audio().paused')
        else:
            p.wait_for_function('!audio().paused && audio().currentTime>23.6')
    print('Reconnect and pause while offline PASS')
    p.evaluate('actions.stop({})')
    p.wait_for_function('!snapshot() && audio().paused')
    assert not errors, errors
    assert not [url for url in requests if re.search('youtube|onrender|api/resolve|api/keepalive',url)]
    print('Stop clears session, no iframe or Render PASS')
    browser.close()
