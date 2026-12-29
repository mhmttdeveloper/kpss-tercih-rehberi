@echo off
cd /d "%~dp0"
echo KPSS 2026-3 SB Tercih Rehberi baslatiliyor...
python server.py --port 8765 --open
pause
