@echo off
cd /d "%~dp0"
echo Open http://127.0.0.1:18935 in your browser.
echo Keep this window open while using the app. Press Ctrl+C to stop.
python -m http.server 18935 --bind 127.0.0.1
pause
