@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在啟動 饗省雷達 TasteRadar...
python serve.py 8765
pause
