from __future__ import annotations

import subprocess
import sys
import threading

from werkzeug.serving import make_server

from app import create_app


WINDOW_TITLE = "打工小助手"


def show_error(message: str) -> None:
    if sys.platform == "win32":
        from ctypes import windll

        windll.user32.MessageBoxW(None, message, WINDOW_TITLE, 0x10)
    elif sys.platform == "darwin":
        escaped_title = WINDOW_TITLE.replace("\\", "\\\\").replace('"', '\\"')
        escaped_message = message.replace("\\", "\\\\").replace('"', '\\"')
        subprocess.run(
            [
                "osascript",
                "-e",
                f'display alert "{escaped_title}" message "{escaped_message}" as critical',
            ],
            check=False,
        )
    else:
        print(message, file=sys.stderr)


def main() -> int:
    server = None
    server_thread = None

    try:
        flask_app = create_app()
        server = make_server("127.0.0.1", 0, flask_app, threaded=True)
        server_thread = threading.Thread(
            target=server.serve_forever,
            name="work-assistant-server",
            daemon=True,
        )
        server_thread.start()

        import webview

        webview.create_window(
            WINDOW_TITLE,
            f"http://127.0.0.1:{server.server_port}/",
            width=1440,
            height=900,
            min_size=(960, 640),
            text_select=True,
        )
        webview.start(debug=False, private_mode=False)
        return 0
    except Exception as exc:
        show_error(f"启动失败：{exc}")
        return 1
    finally:
        if server is not None:
            server.shutdown()
            server.server_close()
        if server_thread is not None:
            server_thread.join(timeout=5)


if __name__ == "__main__":
    raise SystemExit(main())
