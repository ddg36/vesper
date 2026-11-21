#!/usr/bin/env python3
# Vesper's window: the UI the bundled backend serves, in a native GTK window
# with WebKitGTK (the engine Tauri uses on Linux) — no browser. Its cookies
# and storage persist in the given folder; links to other sites go to the
# system's handler; closing the window ends the app.
# Usage: window.py URL ICON DATA_DIR
# VESPER_INSPECT=9223 opens WebKit's remote inspector on 127.0.0.1:9223
# (open http://127.0.0.1:9223 in Epiphany or a WebKit browser) to profile this window.
import os
import sys
from urllib.parse import urlsplit

if os.environ.get('VESPER_INSPECT'):
    os.environ['WEBKIT_INSPECTOR_SERVER'] = f"127.0.0.1:{os.environ['VESPER_INSPECT']}"

import gi
gi.require_version('Gdk', '3.0')
gi.require_version('Gtk', '3.0')
gi.require_version('WebKit2', '4.1')
from gi.repository import Gdk, Gtk, WebKit2

url, icon, data = sys.argv[1:4]
home = urlsplit(url).netloc
os.makedirs(data, exist_ok=True)

Gdk.set_program_class('Vesper')
# WebKit drops caches and collects garbage on the page's main thread every poll
# once its web process passes this limit: at 600 MB (a chat of 20k+ elements is
# already there) that froze the window for 0.5-1 s every 15 s. It never kills the
# process, so the limit is generous; VESPER_WEBKIT_MEMORY_MB changes it.
pressure = WebKit2.MemoryPressureSettings.new()
pressure.set_memory_limit(int(os.environ.get('VESPER_WEBKIT_MEMORY_MB', 3000)))
pressure.set_poll_interval(15)
WebKit2.WebsiteDataManager.set_memory_pressure_settings(pressure)
manager = WebKit2.WebsiteDataManager(base_data_directory=f'{data}/data', base_cache_directory=f'{data}/cache')
context = WebKit2.WebContext(website_data_manager=manager, memory_pressure_settings=pressure)
context.get_cookie_manager().set_persistent_storage(f'{data}/cookies.sqlite', WebKit2.CookiePersistentStorage.SQLITE)

view = WebKit2.WebView.new_with_context(context)
settings = view.get_settings()
settings.set_enable_developer_extras(True)
settings.set_enable_media_stream(True)
settings.set_javascript_can_access_clipboard(True)


def local(uri):
    return urlsplit(uri).netloc == home


def on_policy(_view, decision, kind):
    # Vesper stays in the window; any other site opens outside it.
    if kind in (WebKit2.PolicyDecisionType.NAVIGATION_ACTION, WebKit2.PolicyDecisionType.NEW_WINDOW_ACTION):
        uri = decision.get_navigation_action().get_request().get_uri()
        if not local(uri) and uri.startswith(('http:', 'https:')):
            Gtk.show_uri_on_window(window, uri, Gdk.CURRENT_TIME)
            decision.ignore()
            return True
    return False


def on_permission(_view, request):
    # Microphone (dictation), notifications, clipboard: granted to Vesper itself only.
    if local(view.get_uri() or ''):
        request.allow()
    else:
        request.deny()
    return True


if os.environ.get('VESPER_PROBE_DIR'):
    import probe
    probe.attach(view, os.environ['VESPER_PROBE_DIR'], os.environ.get('VESPER_PROBE_LOGIN'))

view.connect('decide-policy', on_policy)
view.connect('permission-request', on_permission)

window = Gtk.Window(title='Vesper')
window.set_default_size(1400, 900)
window.set_icon_from_file(icon)
window.add(view)
window.connect('destroy', Gtk.main_quit)
view.connect('notify::title', lambda v, _p: window.set_title(v.get_title() or 'Vesper'))
view.load_uri(url)
window.show_all()
Gtk.main()
