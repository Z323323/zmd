#!/usr/bin/python3
"""zmd — minimal Markdown editor that renders while you type.

GTK 4 + libadwaita per la finestra, WebKitGTK 6 per l'editor (TipTap/ProseMirror,
in web/). Tutto ciò che serve è già nell'immagine di Fedora Silverblue.
"""

import json
import math
import os
import sys
import time

try:
    import gi

    gi.require_version("Gtk", "4.0")
    gi.require_version("Adw", "1")
    gi.require_version("WebKit", "6.0")
    from gi.repository import Adw, Gdk, Gio, GLib, Gtk, WebKit  # noqa: E402
except (ImportError, ValueError) as err:
    sys.exit(
        f"zmd: missing dependency ({err}).\n"
        "Needs Python GObject + GTK 4 + libadwaita (>= 1.5) + WebKitGTK 6.0. See README.md → Requirements."
    )

APP_ID = "dev.zmd.Zmd"
APP_NAME = "zmd"
VERSION = "1.2.5"
HERE = os.path.dirname(os.path.realpath(__file__))
WEB_INDEX = os.path.join(HERE, "web", "index.html")
CONFIG_DIR = os.path.join(GLib.get_user_config_dir(), "zmd")
CONFIG_FILE = os.path.join(CONFIG_DIR, "settings.json")
MD_SUFFIXES = (".md", ".markdown")

BG = {"light": "#faf9f5", "dark": "#262624"}

DEFAULTS = {"theme": "system", "font": "sans", "width": 960, "height": 820, "zoom": 1.0}


def load_settings():
    try:
        with open(CONFIG_FILE, encoding="utf-8") as f:
            data = json.load(f)
        return {**DEFAULTS, **{k: v for k, v in data.items() if k in DEFAULTS}}
    except (OSError, ValueError):
        return dict(DEFAULTS)


def save_settings(s):
    try:
        os.makedirs(CONFIG_DIR, exist_ok=True)
        tmp = CONFIG_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(s, f, indent=2)
        os.replace(tmp, CONFIG_FILE)
    except OSError:
        pass


def is_markdown(path):
    return path.lower().endswith(MD_SUFFIXES)


def pretty_dir(path):
    d = os.path.dirname(path)
    home = os.path.expanduser("~")
    if d == home or d.startswith(home + os.sep):
        d = "~" + d[len(home):]
    return d


CSS = """
window.zmd {
  --headerbar-bg-color: @zmd_bg;
  --headerbar-backdrop-color: @zmd_bg;
  --headerbar-shade-color: transparent;
  --window-bg-color: @zmd_bg;
}
window.zmd, window.zmd headerbar, window.zmd headerbar:backdrop, window.zmd searchbar > revealer > box {
  background-color: @zmd_bg;
  box-shadow: none;
}
window.zmd headerbar, window.zmd headerbar:backdrop, window.zmd toolbarview > .top-bar {
  background: @zmd_bg;
  background-image: none;
  border-bottom: none;
  box-shadow: none;
}
window.zmd searchbar > revealer > box { border-bottom: 1px solid alpha(currentColor, 0.1); }
"""


class FlingFix:
    """Rimette in moto lo scorrimento a inerzia che WebKitGTK perde.

    Quando le dita lasciano il touchpad mentre si muovono ancora, l'evento di
    fine scorrimento porta con sé un ultimo spostamento. GtkEventControllerScroll
    lo passa a WebKit due volte: come movimento (che WebKit, vedendo il flag di
    fine, tratta già come fine gesto e avvia l'inerzia) e subito dopo come
    "scroll-end" senza spostamento, che ferma l'inerzia appena partita e la
    riavvia a velocità zero. Il testo si blocca. Solo in quel caso zmd calcola la
    velocità come WebKit (ScrollAnimationKinetic: ultimi 150 ms, decelerazione
    esponenziale con attrito 4) e fa scorrere la pagina da JS. Tutti gli altri
    scorrimenti restano di WebKit.
    """

    FRICTION = 4.0
    WINDOW_MS = 150
    GTK_MULTIPLIER = 2.5  # WebKitWebViewBase: delta di precisione × 2.5

    def __init__(self, web):
        self.web = web
        self.hist = []  # (ms, dy) del gesto in corso
        self.prev = None  # (inizio, velocità) dell'ultima inerzia di WebKit
        self.prev_at_start = None
        self.ours_until = 0.0
        c = Gtk.EventControllerLegacy()
        c.set_propagation_phase(Gtk.PropagationPhase.CAPTURE)
        c.connect("event", self.on_event)
        web.add_controller(c)

    def stop_ours(self):
        if self.ours_until > time.monotonic():
            self.ours_until = 0.0
            self.web.evaluate_javascript("zmd.stopFling()", -1, None, None, None, None, None)

    def decayed(self, prev):
        # velocità residua dell'inerzia precedente (PerAxisData::animateScroll)
        if not prev:
            return 0.0
        v = prev[1] * math.exp(-self.FRICTION * (time.monotonic() - prev[0]))
        return v if abs(v) >= 1 else 0.0

    @staticmethod
    def accumulate(v, prev):
        # ScrollAnimationKinetic::startAnimatedScrollWithInitialVelocity
        if prev and math.copysign(1, v) == math.copysign(1, prev) and abs(v) >= abs(prev * 0.33):
            lo, hi = prev * 0.33, prev * 1.0
            v += prev * min((v - lo) / (hi - lo), 6.0)
        return v

    def on_event(self, ctrl, event):
        ev = event or ctrl.get_current_event()  # PyGObject non sempre passa il GdkEvent
        if ev is None:
            return False
        etype = ev.get_event_type()
        if etype == Gdk.EventType.TOUCHPAD_HOLD:
            # dita appoggiate: WebKit ferma l'inerzia e ne dimentica la velocità
            if ev.get_gesture_phase() == Gdk.TouchpadGesturePhase.BEGIN:
                self.stop_ours()
                self.prev = None
                self.hist = []
            return False
        if etype != Gdk.EventType.SCROLL:
            return False
        self.stop_ours()
        if ev.get_direction() != Gdk.ScrollDirection.SMOOTH or ev.get_unit() != Gdk.ScrollUnit.SURFACE:
            self.hist, self.prev = [], None
            return False
        _dx, dy = ev.get_deltas()
        if not self.hist:
            self.prev_at_start = self.decayed(self.prev)
        self.hist.append((ev.get_time(), dy))
        if not ev.is_stop():
            return False
        hist, self.hist = self.hist, []
        last = hist[-1][0]
        recent = [(t, d) for t, d in hist if last - t <= self.WINDOW_MS]
        dt = (last - recent[0][0]) / 1000
        v = sum(d for _t, d in recent) * self.GTK_MULTIPLIER / dt if dt > 0 else 0.0
        if dy == 0 or not v:
            # fine gesto normale: l'inerzia è di WebKit (che ricorda la velocità
            # prima dell'accumulo, per il gesto successivo)
            self.prev = (time.monotonic(), v) if v else None
            return False
        v = self.accumulate(v, self.prev_at_start)
        # inerzia annullata da WebKit: la fa zmd, in px CSS
        self.prev = None  # WebKit ora ricorda velocità zero
        self.ours_until = time.monotonic() + math.log(max(abs(v), 2)) / self.FRICTION
        css_v = v / self.web.get_zoom_level()
        if os.environ.get("ZMD_DEBUG"):
            print(f"zmd: fling resumed, {v:.0f} px/s", file=sys.stderr)
        GLib.idle_add(lambda: self.web.evaluate_javascript(
            f"zmd.fling({css_v:.1f})", -1, None, None, None, None, None) and False)
        return False


class ZmdWindow(Adw.ApplicationWindow):
    def __init__(self, app, path=None):
        super().__init__(application=app)
        self.app = app
        self.path = None
        self.dirty = False
        self.ready = False
        self.pending = None  # (markdown, basedir) da caricare quando il JS è pronto
        self.crlf = False
        self.last_saved_text = None
        self.monitor = None
        self.close_after_save = False
        self.force_close = False

        s = app.settings
        self.set_default_size(s["width"], s["height"])
        self.add_css_class("zmd")
        self.set_icon_name("zmd")

        # ---- WebView ----
        ucm = WebKit.UserContentManager()
        ucm.register_script_message_handler("zmd", None)
        ucm.connect("script-message-received::zmd", self.on_js_message)
        self.web = WebKit.WebView(user_content_manager=ucm)
        ws = self.web.get_settings()
        ws.set_allow_file_access_from_file_urls(True)
        ws.set_allow_universal_access_from_file_urls(True)
        ws.set_enable_developer_extras(bool(os.environ.get("ZMD_DEBUG")))
        ws.set_enable_back_forward_navigation_gestures(False)
        ws.set_javascript_can_access_clipboard(True)
        self.web.set_zoom_level(s["zoom"])
        self.web.set_vexpand(True)
        self.web.connect("decide-policy", self.on_decide_policy)
        self.web.connect("context-menu", self.on_context_menu)
        self.fling_fix = FlingFix(self.web)

        # ---- Header bar ----
        self.wtitle = Adw.WindowTitle(title="Untitled", subtitle="")
        header = Adw.HeaderBar()
        header.set_title_widget(self.wtitle)

        open_btn = Gtk.Button(icon_name="document-open-symbolic", tooltip_text="Open (Ctrl+O)")
        open_btn.set_action_name("app.open")
        header.pack_start(open_btn)
        new_btn = Gtk.Button(icon_name="tab-new-symbolic", tooltip_text="New (Ctrl+N)")
        new_btn.set_action_name("app.new")
        header.pack_start(new_btn)

        menu_btn = Gtk.MenuButton(icon_name="open-menu-symbolic", tooltip_text="Main Menu")
        menu_btn.set_menu_model(app.main_menu)
        menu_btn.set_primary(True)
        header.pack_end(menu_btn)
        save_btn = Gtk.Button(icon_name="document-save-symbolic", tooltip_text="Save (Ctrl+S)")
        save_btn.set_action_name("win.save")
        header.pack_end(save_btn)
        for b in (open_btn, new_btn, menu_btn, save_btn):
            b.add_css_class("flat")

        # ---- Ricerca ----
        self.search_entry = Gtk.SearchEntry(placeholder_text="Find in document", hexpand=True)
        self.search_entry.set_size_request(320, -1)
        self.search_entry.connect("search-changed", self.on_search_changed)
        self.search_entry.connect("activate", lambda *_: self.find_next())
        self.search_entry.connect("next-match", lambda *_: self.find_next())
        self.search_entry.connect("previous-match", lambda *_: self.find_prev())
        self.search_entry.connect("stop-search", lambda *_: self.close_search())
        prev_b = Gtk.Button(icon_name="go-up-symbolic", tooltip_text="Previous (Shift+Enter)")
        prev_b.connect("clicked", lambda *_: self.find_prev())
        next_b = Gtk.Button(icon_name="go-down-symbolic", tooltip_text="Next (Enter)")
        next_b.connect("clicked", lambda *_: self.find_next())
        self.match_label = Gtk.Label(css_classes=["dim-label", "caption"])
        sbox = Gtk.Box(spacing=6)
        sbox.append(self.search_entry)
        sbox.append(prev_b)
        sbox.append(next_b)
        sbox.append(self.match_label)
        self.search_bar = Gtk.SearchBar(child=sbox, show_close_button=True)
        self.search_bar.connect_entry(self.search_entry)
        self.search_bar.connect("notify::search-mode-enabled", self.on_search_mode)
        sk = Gtk.EventControllerKey()
        sk.connect("key-pressed", self.on_search_key)
        self.search_entry.add_controller(sk)
        self.finder = self.web.get_find_controller()
        self.finder.connect("counted-matches", self.on_counted)
        self.finder.connect("failed-to-find-text", lambda *_: self.match_label.set_text("No results"))

        # ---- Banner per modifiche esterne ----
        self.banner = Adw.Banner(title="The file was changed by another program.", button_label="Reload")
        self.banner.connect("button-clicked", lambda *_: self.reload_from_disk())

        self.toasts = Adw.ToastOverlay(child=self.web)
        content = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        content.append(self.search_bar)
        content.append(self.banner)
        content.append(self.toasts)

        tv = Adw.ToolbarView()
        tv.add_top_bar(header)
        tv.set_top_bar_style(Adw.ToolbarStyle.FLAT)
        tv.set_content(content)
        self.set_content(tv)

        # ---- Azioni della finestra ----
        self._action("save", self.save)
        self._action("save-as", self.save_as)
        self._action("close", lambda: self.close())
        self._action("find", self.open_search)
        self._action("print", self.print_doc)
        self._action("zoom-in", lambda: self.zoom(0.1))
        self._action("zoom-out", lambda: self.zoom(-0.1))
        self._action("zoom-reset", lambda: self.zoom(None))
        src = Gio.SimpleAction.new_stateful("source", None, GLib.Variant.new_boolean(False))
        src.connect("activate", self.on_toggle_source)
        self.add_action(src)
        self.source_action = src

        self.connect("close-request", self.on_close_request)
        self.apply_theme()
        # tema e carattere già nell'indirizzo: la pagina nasce con i colori giusti
        theme = "dark" if Adw.StyleManager.get_default().get_dark() else "light"
        self.web.load_uri(f"{GLib.filename_to_uri(WEB_INDEX)}#theme={theme}&font={s['font']}")

        if path:
            self.load_file(path)
        else:
            self.update_title()

    # ------------------------------------------------------------ utilità
    def _action(self, name, cb):
        a = Gio.SimpleAction.new(name, None)
        a.connect("activate", lambda *_: cb())
        self.add_action(a)

    def js(self, code, callback=None):
        def done(web, res):
            try:
                val = web.evaluate_javascript_finish(res)
                result = val.to_string() if val is not None and not val.is_undefined() else None
            except GLib.Error as e:
                print("zmd: JS error:", e.message, file=sys.stderr)
                result = None
            if callback:
                callback(result)
        self.web.evaluate_javascript(code, -1, None, None, None, done)

    def toast(self, text):
        self.toasts.add_toast(Adw.Toast(title=text, timeout=3))

    def is_blank(self):
        return self.path is None and not self.dirty

    # ------------------------------------------------------------ tema
    def apply_theme(self):
        dark = Adw.StyleManager.get_default().get_dark()
        name = "dark" if dark else "light"
        rgba = Gdk.RGBA()
        rgba.parse(BG[name])
        self.web.set_background_color(rgba)
        if self.ready:
            self.js(f"zmd.setTheme({json.dumps(name)}); zmd.setFont({json.dumps(self.app.settings['font'])})")

    # ------------------------------------------------------------ messaggi dal JS
    def on_js_message(self, _ucm, value):
        try:
            msg = json.loads(value.to_string())
        except (ValueError, TypeError):
            return
        t = msg.get("type")
        if t == "ready":
            self.ready = True
            self.apply_theme()
            if self.pending is not None:
                md, base = self.pending
                self.pending = None
                self.js(f"zmd.setMarkdown({json.dumps(md)}, {json.dumps(base)})")
        elif t == "dirty":
            self.dirty = bool(msg.get("value"))
            self.update_title()
        elif t == "open-link":
            href = msg.get("href") or ""
            self.open_link(href)

    def open_link(self, href):
        if not href:
            return
        if "://" not in href and not href.startswith("mailto:"):
            base = os.path.dirname(self.path) if self.path else os.path.expanduser("~")
            target = os.path.normpath(os.path.join(base, GLib.uri_unescape_string(href.split("#")[0], None) or ""))
            if is_markdown(target) and os.path.isfile(target):
                self.app.open_path(target)
                return
            href = GLib.filename_to_uri(target)
        Gtk.UriLauncher.new(href).launch(self, None, None)

    # ------------------------------------------------------------ navigazione / drop
    def on_decide_policy(self, _web, decision, dtype):
        if dtype != WebKit.PolicyDecisionType.NAVIGATION_ACTION:
            return False
        uri = decision.get_navigation_action().get_request().get_uri()
        if uri.split("#")[0] == GLib.filename_to_uri(WEB_INDEX):
            return False
        decision.ignore()
        if uri.startswith("file://"):
            path, _ = GLib.filename_from_uri(uri)
            if is_markdown(path):
                self.app.open_path(path, self)
            else:
                self.toast("zmd opens only Markdown files (.md)")
        elif uri.startswith(("http://", "https://", "mailto:")):
            Gtk.UriLauncher.new(uri).launch(self, None, None)
        return True

    def on_context_menu(self, _web, menu, _hit):
        drop = {
            WebKit.ContextMenuAction.RELOAD, WebKit.ContextMenuAction.STOP,
            WebKit.ContextMenuAction.GO_BACK, WebKit.ContextMenuAction.GO_FORWARD,
            WebKit.ContextMenuAction.OPEN_LINK_IN_NEW_WINDOW, WebKit.ContextMenuAction.DOWNLOAD_LINK_TO_DISK,
            WebKit.ContextMenuAction.OPEN_IMAGE_IN_NEW_WINDOW, WebKit.ContextMenuAction.DOWNLOAD_IMAGE_TO_DISK,
            WebKit.ContextMenuAction.OPEN_LINK, WebKit.ContextMenuAction.OPEN_FRAME_IN_NEW_WINDOW,
        }
        if not os.environ.get("ZMD_DEBUG"):
            drop.add(WebKit.ContextMenuAction.INSPECT_ELEMENT)
        for item in list(menu.get_items()):
            if item.get_stock_action() in drop:
                menu.remove(item)
        return False

    # ------------------------------------------------------------ titolo
    def update_title(self):
        name = os.path.basename(self.path) if self.path else "Untitled.md"
        self.wtitle.set_title(("• " if self.dirty else "") + name)
        self.wtitle.set_subtitle(pretty_dir(self.path) if self.path else "")
        self.set_title(f"{'• ' if self.dirty else ''}{name} — {APP_NAME}")

    # ------------------------------------------------------------ apertura
    def read_file(self, path):
        with open(path, "rb") as f:
            raw = f.read()
        text = raw.decode("utf-8", errors="replace")
        if text.startswith("﻿"):
            text = text[1:]
        self.crlf = "\r\n" in text
        return text.replace("\r\n", "\n")

    def load_file(self, path):
        path = os.path.abspath(path)
        if os.path.exists(path):
            try:
                text = self.read_file(path)
            except OSError as e:
                self.toast(f"Could not open the file: {e.strerror}")
                return
        else:
            text = ""  # file nuovo: verrà creato al primo salvataggio
        self.path = path
        self.last_saved_text = text
        self.dirty = False
        self.banner.set_revealed(False)
        self.set_markdown(text)
        self.watch()
        self.update_title()
        if os.path.exists(path):
            Gtk.RecentManager.get_default().add_item(GLib.filename_to_uri(path))

    def set_markdown(self, text):
        base = os.path.dirname(self.path) if self.path else None
        if self.ready:
            self.js(f"zmd.setMarkdown({json.dumps(text)}, {json.dumps(base)})")
        else:
            self.pending = (text, base)

    def watch(self):
        if self.monitor:
            self.monitor.cancel()
            self.monitor = None
        if self.path:
            self.monitor = Gio.File.new_for_path(self.path).monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, None)
            self.monitor.connect("changed", self.on_file_changed)

    def on_file_changed(self, _mon, _f, _other, event):
        if event not in (Gio.FileMonitorEvent.CHANGES_DONE_HINT, Gio.FileMonitorEvent.CREATED,
                         Gio.FileMonitorEvent.RENAMED, Gio.FileMonitorEvent.MOVED_IN):
            return
        try:
            text = self.read_file(self.path)
        except OSError:
            return
        if text == self.last_saved_text:
            return
        if self.dirty:
            self.banner.set_revealed(True)
        else:
            self.last_saved_text = text
            self.set_markdown(text)
            self.toast("Reloaded: the file changed on disk")

    def reload_from_disk(self):
        self.banner.set_revealed(False)
        if self.path and os.path.exists(self.path):
            self.load_file(self.path)

    # ------------------------------------------------------------ salvataggio
    def save(self, then=None):
        if not self.path:
            self.save_as(then)
            return
        self.js("zmd.getMarkdown()", lambda md: self.write_file(self.path, md, then))

    def save_as(self, then=None):
        dlg = Gtk.FileDialog(title="Save As", modal=True)
        dlg.set_filters(self.app.md_filters())
        dlg.set_default_filter(self.app.md_filter)
        if self.path:
            dlg.set_initial_file(Gio.File.new_for_path(self.path))
        else:
            dlg.set_initial_name("Untitled.md")
            docs = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOCUMENTS)
            if docs and os.path.isdir(docs):
                dlg.set_initial_folder(Gio.File.new_for_path(docs))

        def done(d, res):
            try:
                f = d.save_finish(res)
            except GLib.Error:
                self.close_after_save = False
                return
            path = f.get_path()
            if not is_markdown(path):
                path += ".md"
            self.js("zmd.getMarkdown()", lambda md: self.write_file(path, md, then))
        dlg.save(self, None, done)

    def write_file(self, path, md, then=None):
        if md is None:
            self.toast("Error: could not read the editor content")
            return
        data = md.replace("\n", "\r\n") if self.crlf else md
        try:
            target = os.path.realpath(path)
            tmp = os.path.join(os.path.dirname(target), f".{os.path.basename(target)}.zmd-tmp")
            with open(tmp, "w", encoding="utf-8", newline="") as f:
                f.write(data)
                f.flush()
                os.fsync(f.fileno())
            if os.path.exists(target):
                os.chmod(tmp, os.stat(target).st_mode & 0o7777)
            os.replace(tmp, target)
        except OSError as e:
            self.toast(f"Could not save: {e.strerror}")
            self.close_after_save = False
            return
        changed_path = path != self.path
        self.path = path
        self.last_saved_text = md
        self.dirty = False
        self.banner.set_revealed(False)
        if changed_path:
            self.watch()
            self.js(f"document.getElementById('base').href = {json.dumps(GLib.filename_to_uri(os.path.dirname(path)) + '/')}")
        self.js("zmd.markSaved()")
        self.update_title()
        Gtk.RecentManager.get_default().add_item(GLib.filename_to_uri(path))
        if then:
            then()
        elif self.close_after_save:
            self.force_close = True
            self.close()

    # ------------------------------------------------------------ chiusura
    def on_close_request(self, _w):
        if self.force_close or not self.dirty:
            self.remember_size()
            if self.monitor:
                self.monitor.cancel()
            return False
        name = os.path.basename(self.path) if self.path else "Untitled.md"
        dlg = Adw.AlertDialog(heading="Save changes?",
                              body=f"Changes to “{name}” will be lost if you don't save them.")
        dlg.add_response("cancel", "Cancel")
        dlg.add_response("discard", "Don't Save")
        dlg.add_response("save", "Save")
        dlg.set_response_appearance("discard", Adw.ResponseAppearance.DESTRUCTIVE)
        dlg.set_response_appearance("save", Adw.ResponseAppearance.SUGGESTED)
        dlg.set_default_response("save")
        dlg.set_close_response("cancel")

        def resp(_d, r):
            if r == "discard":
                self.force_close = True
                self.close()
            elif r == "save":
                self.close_after_save = True
                self.save()
            else:
                self.app.quitting = False
        dlg.connect("response", resp)
        dlg.present(self)
        return True

    def remember_size(self):
        if not self.is_maximized():
            w, h = self.get_default_size()
            self.app.settings.update(width=w, height=h)
        self.app.settings["zoom"] = round(self.web.get_zoom_level(), 2)
        save_settings(self.app.settings)

    # ------------------------------------------------------------ sorgente, ricerca, zoom, stampa
    def on_toggle_source(self, action, _param):
        on = not action.get_state().get_boolean()
        action.set_state(GLib.Variant.new_boolean(on))
        self.js(f"zmd.setSource({'true' if on else 'false'})")

    def open_search(self):
        self.search_bar.set_search_mode(True)
        self.search_entry.grab_focus()
        self.search_entry.select_region(0, -1)

    def close_search(self):
        self.search_bar.set_search_mode(False)

    def on_search_mode(self, bar, _p):
        if not bar.get_search_mode():
            self.finder.search_finish()
            self.match_label.set_text("")
            self.js("zmd.focus()")

    def on_search_key(self, _c, keyval, _code, state):
        if keyval in (Gdk.KEY_Return, Gdk.KEY_KP_Enter) and state & Gdk.ModifierType.SHIFT_MASK:
            self.find_prev()
            return True
        return False

    def find_opts(self):
        return WebKit.FindOptions.CASE_INSENSITIVE | WebKit.FindOptions.WRAP_AROUND

    def on_search_changed(self, entry):
        text = entry.get_text()
        if not text:
            self.finder.search_finish()
            self.match_label.set_text("")
            return
        self.finder.count_matches(text, self.find_opts(), 10000)
        self.finder.search(text, self.find_opts(), 10000)

    def on_counted(self, _f, n):
        self.match_label.set_text("No results" if n == 0 else f"{n} result{'' if n == 1 else 's'}")

    def find_next(self):
        if self.search_entry.get_text():
            self.finder.search_next()

    def find_prev(self):
        if self.search_entry.get_text():
            self.finder.search_previous()

    def zoom(self, delta):
        z = 1.0 if delta is None else min(3.0, max(0.5, self.web.get_zoom_level() + delta))
        self.web.set_zoom_level(z)
        self.app.settings["zoom"] = round(z, 2)

    def print_doc(self):
        # formule e diagrammi fuori dallo schermo si disegnano solo quando
        # servono: prima di stampare si disegna tutto
        def done(web, res):
            try:
                web.call_async_javascript_function_finish(res)
            except GLib.Error as e:
                print(f"zmd: renderAll: {e.message}", file=sys.stderr)
            WebKit.PrintOperation.new(self.web).run_dialog(self)

        self.web.call_async_javascript_function("await zmd.renderAll()", -1, None, None, None, None, done)


class ZmdApp(Adw.Application):
    def __init__(self):
        super().__init__(application_id=APP_ID, flags=Gio.ApplicationFlags.HANDLES_OPEN)
        GLib.set_application_name(APP_NAME)
        self.settings = load_settings()
        self.quitting = False

    # ---------------------------------------------------------------- avvio
    def do_startup(self):
        Adw.Application.do_startup(self)
        Gtk.Window.set_default_icon_name("zmd")

        self.provider = Gtk.CssProvider()
        Gtk.StyleContext.add_provider_for_display(
            Gdk.Display.get_default(), self.provider, Gtk.STYLE_PROVIDER_PRIORITY_USER)

        sm = Adw.StyleManager.get_default()
        sm.connect("notify::dark", lambda *_: self.on_dark_changed())

        self.md_filter = Gtk.FileFilter(name="Markdown Documents")
        for suf in MD_SUFFIXES:
            self.md_filter.add_suffix(suf[1:])
        self.md_filter.add_mime_type("text/markdown")

        for name, cb in (("new", self.on_new), ("open", self.on_open), ("quit", self.on_quit),
                         ("about", self.on_about), ("shortcuts", self.on_shortcuts)):
            a = Gio.SimpleAction.new(name, None)
            a.connect("activate", lambda *_a, cb=cb: cb())
            self.add_action(a)

        theme = Gio.SimpleAction.new_stateful("theme", GLib.VariantType.new("s"),
                                              GLib.Variant.new_string(self.settings["theme"]))
        theme.connect("activate", self.on_theme)
        self.add_action(theme)
        font = Gio.SimpleAction.new_stateful("font", GLib.VariantType.new("s"),
                                             GLib.Variant.new_string(self.settings["font"]))
        font.connect("activate", self.on_font)
        self.add_action(font)

        accels = {
            "app.new": ["<Ctrl>n"], "app.open": ["<Ctrl>o"], "app.quit": ["<Ctrl>q"],
            "app.shortcuts": ["<Ctrl>question"],
            "win.save": ["<Ctrl>s"], "win.save-as": ["<Ctrl><Shift>s"], "win.close": ["<Ctrl>w"],
            "win.find": ["<Ctrl>f"], "win.print": ["<Ctrl>p"], "win.source": ["<Ctrl>u"],
            "win.zoom-in": ["<Ctrl>plus", "<Ctrl>equal", "<Ctrl>KP_Add"],
            "win.zoom-out": ["<Ctrl>minus", "<Ctrl>KP_Subtract"], "win.zoom-reset": ["<Ctrl>0"],
        }
        for act, keys in accels.items():
            self.set_accels_for_action(act, keys)

        self.main_menu = self.build_menu()
        self.apply_scheme()

    def build_menu(self):
        m = Gio.Menu()
        s1 = Gio.Menu()
        s1.append("New", "app.new")
        s1.append("Open…", "app.open")
        s1.append("Save", "win.save")
        s1.append("Save As…", "win.save-as")
        m.append_section(None, s1)
        s2 = Gio.Menu()
        s2.append("Find…", "win.find")
        s2.append("Show Markdown Source", "win.source")
        s2.append("Print…", "win.print")
        m.append_section(None, s2)
        s3 = Gio.Menu()
        th = Gio.Menu()
        th.append("Follow System", "app.theme::system")
        th.append("Light", "app.theme::light")
        th.append("Dark", "app.theme::dark")
        s3.append_submenu("Theme", th)
        fo = Gio.Menu()
        fo.append("Sans Serif", "app.font::sans")
        fo.append("Serif", "app.font::serif")
        s3.append_submenu("Font", fo)
        m.append_section(None, s3)
        s4 = Gio.Menu()
        s4.append("Keyboard Shortcuts", "app.shortcuts")
        s4.append("About zmd", "app.about")
        m.append_section(None, s4)
        return m

    def md_filters(self):
        store = Gio.ListStore.new(Gtk.FileFilter)
        store.append(self.md_filter)
        return store

    # ---------------------------------------------------------------- tema
    def apply_scheme(self):
        sm = Adw.StyleManager.get_default()
        sm.set_color_scheme({
            "light": Adw.ColorScheme.FORCE_LIGHT,
            "dark": Adw.ColorScheme.FORCE_DARK,
        }.get(self.settings["theme"], Adw.ColorScheme.PREFER_LIGHT))
        self.on_dark_changed()

    def on_dark_changed(self):
        dark = Adw.StyleManager.get_default().get_dark()
        bg = BG["dark" if dark else "light"]
        css = f"@define-color zmd_bg {bg};\n" + CSS
        if hasattr(self.provider, "load_from_string"):
            self.provider.load_from_string(css)
        else:
            self.provider.load_from_data(css, -1)
        for w in self.get_windows():
            if isinstance(w, ZmdWindow):
                w.apply_theme()

    def on_theme(self, action, value):
        action.set_state(value)
        self.settings["theme"] = value.get_string()
        save_settings(self.settings)
        self.apply_scheme()

    def on_font(self, action, value):
        action.set_state(value)
        self.settings["font"] = value.get_string()
        save_settings(self.settings)
        for w in self.get_windows():
            if isinstance(w, ZmdWindow) and w.ready:
                w.js(f"zmd.setFont({json.dumps(self.settings['font'])})")

    # ---------------------------------------------------------------- finestre
    def do_activate(self):
        win = self.get_active_window()
        if win is None:
            win = ZmdWindow(self)
        win.present()

    def do_open(self, files, _n, _hint):
        for f in files:
            path = f.get_path()
            if path:
                self.open_path(path)

    def find_window(self, path):
        for w in self.get_windows():
            if isinstance(w, ZmdWindow) and w.path and os.path.realpath(w.path) == os.path.realpath(path):
                return w
        return None

    def open_path(self, path, prefer=None):
        path = os.path.abspath(path)
        if os.path.isdir(path):
            self.reject(f"“{os.path.basename(path)}” is a folder.")
            return
        if not is_markdown(path):
            self.reject(f"“{os.path.basename(path)}” is not a Markdown file. zmd opens only .md files.")
            return
        existing = self.find_window(path)
        if existing:
            existing.present()
            return
        target = prefer if prefer is not None and prefer.is_blank() else None
        if target is None:
            active = self.get_active_window()
            if isinstance(active, ZmdWindow) and active.is_blank():
                target = active
        if target is not None:
            target.load_file(path)
        else:
            target = ZmdWindow(self, path)
        target.present()

    def reject(self, msg):
        win = self.get_active_window()
        dlg = Adw.AlertDialog(heading="Unsupported File", body=msg)
        dlg.add_response("ok", "OK")
        if win is None:
            win = ZmdWindow(self)
            win.present()
        dlg.present(win)

    def on_new(self):
        active = self.get_active_window()
        if isinstance(active, ZmdWindow) and active.is_blank():
            active.present()
            return
        ZmdWindow(self).present()

    def on_open(self):
        dlg = Gtk.FileDialog(title="Open Markdown Document", modal=True)
        dlg.set_filters(self.md_filters())
        dlg.set_default_filter(self.md_filter)
        active = self.get_active_window()
        if isinstance(active, ZmdWindow) and active.path:
            dlg.set_initial_folder(Gio.File.new_for_path(os.path.dirname(active.path)))

        def done(d, res):
            try:
                files = d.open_multiple_finish(res)
            except GLib.Error:
                return
            for i in range(files.get_n_items()):
                p = files.get_item(i).get_path()
                if p:
                    self.open_path(p)
        dlg.open_multiple(active, None, done)

    def on_quit(self):
        for w in list(self.get_windows()):
            w.close()

    def on_about(self):
        about = Adw.AboutDialog(
            application_name=APP_NAME,
            application_icon="zmd",
            version=VERSION,
            comments="Minimal Markdown editor that renders while you type.",
            developer_name="Z323323",
            website="https://github.com/Z323323/zmd",
            license_type=Gtk.License.MIT_X11,
        )
        about.add_credit_section("Built with", ["GTK 4 and libadwaita", "WebKitGTK", "TipTap / ProseMirror"])
        about.present(self.get_active_window())

    def on_shortcuts(self):
        if not hasattr(Adw, "ShortcutsDialog"):  # libadwaita < 1.8
            body = ("Ctrl+N new · Ctrl+O open · Ctrl+S save · Ctrl+Shift+S save as\n"
                    "Ctrl+F find · Ctrl+U source · Ctrl+P print · Ctrl+W close · Ctrl+Q quit\n"
                    "Ctrl+B bold · Ctrl+I italic · Ctrl+E code · Ctrl+K link · Ctrl+click opens a link\n"
                    "Tab / Shift+Tab indent or outdent a list item")
            d = Adw.AlertDialog(heading="Keyboard Shortcuts", body=body)
            d.add_response("ok", "OK")
            d.present(self.get_active_window())
            return
        dlg = Adw.ShortcutsDialog()
        groups = [
            ("File", [("New", "<Ctrl>n"), ("Open", "<Ctrl>o"), ("Save", "<Ctrl>s"),
                      ("Save As", "<Ctrl><Shift>s"), ("Print", "<Ctrl>p"),
                      ("Close Window", "<Ctrl>w"), ("Quit", "<Ctrl>q")]),
            ("View", [("Find", "<Ctrl>f"), ("Show Markdown Source", "<Ctrl>u"),
                       ("Zoom In", "<Ctrl>plus"), ("Zoom Out", "<Ctrl>minus"), ("Actual Size", "<Ctrl>0")]),
            ("Formatting", [("Bold", "<Ctrl>b"), ("Italic", "<Ctrl>i"),
                               ("Code", "<Ctrl>e"), ("Link", "<Ctrl>k"),
                               ("Heading 1–3", "<Ctrl><Alt>1"), ("Normal Text", "<Ctrl><Alt>0"),
                               ("Bulleted List", "<Ctrl><Shift>8"), ("Numbered List", "<Ctrl><Shift>7"),
                               ("Task List", "<Ctrl><Shift>9"), ("Quote", "<Ctrl><Shift>b"),
                               ("Code Block", "<Ctrl><Alt>c"), ("Indent List Item", "Tab"), ("Outdent List Item", "<Shift>Tab"), ("Undo", "<Ctrl>z"),
                               ("Redo", "<Ctrl><Shift>z")]),
            ("Markdown While You Type", [("# space → heading, - space → list, [ ] → task", ""),
                                        ("``` → code, $…$ → math, > → quote, --- → rule", ""),
                                        ("Ctrl+click a link to open it", "")]),
        ]
        for title, items in groups:
            sec = Adw.ShortcutsSection(title=title)
            for label, accel in items:
                sec.add(Adw.ShortcutsItem(title=label, accelerator=accel))
            dlg.add(sec)
        dlg.present(self.get_active_window())


def main():
    app = ZmdApp()
    return app.run(sys.argv)


if __name__ == "__main__":
    sys.exit(main())
