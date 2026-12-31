"""Local single-client bridge. Start with run.sh to allocate a private display."""
import asyncio
import ctypes as c
from http import HTTPStatus
import io
import json
import os
from pathlib import Path
import secrets
import subprocess
import time

from PIL import ImageGrab
from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

# Never capture an existing desktop. Only accept the separate Xvfb session.
display = os.environ['DISPLAY']
runtime = Path(os.environ['XDG_RUNTIME_DIR'])
if os.environ.get('WAYLAND_DISPLAY') != 'absent' or not (runtime / 'xvfb-display').exists():
    raise SystemExit('Start with npm run desktop.')
if (runtime / 'xvfb-display').read_text().strip() != display:
    raise SystemExit('Invalid display')
x11 = c.CDLL('libX11.so.6')
xt = c.CDLL('libXtst.so.6')
x11.XOpenDisplay.restype = c.c_void_p
dpy = c.c_void_p(x11.XOpenDisplay(display.encode()))
if not dpy:
    raise SystemExit('Missing Xvfb display')
width, height = ImageGrab.grab(xdisplay=display).size
client = Path('client.html').read_text()
secret = secrets.token_urlsafe(32)
held_keys, held_buttons = set(), set()
busy = False

def input_event(event):
    kind, *args = event
    if kind == 'reset':
        for button in list(held_buttons):
            input_event(['button', button, False])
        for code in list(held_keys):
            input_event(['key', code, False])
    elif kind == 'move':
        x, y = args
        xt.XTestFakeMotionEvent(dpy, 0, max(0,min(width-1,int(x))), max(0,min(height-1,int(y))), 0)
    elif kind == 'button':
        button, down = args
        if button not in range(1, 8):
            return
        (held_buttons.add if down else held_buttons.discard)(button)
        xt.XTestFakeButtonEvent(dpy, int(button), int(bool(down)), 0)
    elif kind == 'key':
        code, down = args
        key = x11.XKeysymToKeycode(dpy, x11.XStringToKeysym(code.encode('ascii')))
        if key:
            (held_keys.add if down else held_keys.discard)(code)
            xt.XTestFakeKeyEvent(dpy, key, int(bool(down)), 0)
    x11.XFlush(dpy)

def capture():
    return ImageGrab.grab(xdisplay=display)

def encode(image):
    data=io.BytesIO()
    image.save(data, 'PNG', compress_level=1)
    return data.getvalue()

async def frames(ws):
    previous = None
    while True:
        start=time.monotonic()
        frame=await asyncio.to_thread(capture)
        if frame != previous:
            previous=frame
            await ws.send(await asyncio.to_thread(encode, frame))
        await asyncio.sleep(max(0.001, 1/30 - (time.monotonic()-start)))

async def handle(ws):
    global busy
    try:
        token=await asyncio.wait_for(ws.recv(),timeout=5)
        if busy or not isinstance(token,str) or not secrets.compare_digest(token,secret):
            await ws.close(1008,'Invalid session or session already open')
            return
    except (ConnectionClosed,TimeoutError):
        return
    busy=True
    stream=asyncio.create_task(frames(ws))
    try:
        async for raw in ws:
            input_event(json.loads(raw))
    except (ConnectionClosed, ValueError, TypeError):
        pass
    finally:
        input_event(['reset'])
        stream.cancel()
        await asyncio.gather(stream,return_exceptions=True)
        busy=False

async def main():
    def route(ws, request):
        if request.headers.get('Host') != address:
            return ws.respond(HTTPStatus.FORBIDDEN,'Invalid host')
        if request.path=='/view' and request.headers.get('Origin')=='http://'+address:
            return None
        if request.path!='/':
            return ws.respond(HTTPStatus.NOT_FOUND,'Not found')
        r=ws.respond(HTTPStatus.OK,client)
        del r.headers['Content-Type']
        r.headers['Content-Type']='text/html; charset=utf-8'
        r.headers['Cache-Control']='no-store'
        r.headers['X-Frame-Options']='DENY'
        r.headers['Referrer-Policy']='no-referrer'
        r.headers['Content-Security-Policy']="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src ws://"+address
        return r
    async with serve(handle,'127.0.0.1',0,process_request=route,compression=None,max_size=1024) as server:
        address='127.0.0.1:'+str(server.sockets[0].getsockname()[1])
        print('Open this private local link in one browser tab')
        print('http://'+address+'/#'+secret)
        print('Save inside Blender before stopping this terminal. Closing the tab keeps Blender running.')
        process=subprocess.Popen(['blender','--disable-autoexec','-p','0','0',str(width),str(height)])
        try:
            while process.poll() is None:
                await asyncio.sleep(.5)
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait()
try:
    asyncio.run(main())
except KeyboardInterrupt:
    pass
finally:
    x11.XCloseDisplay(dpy)
