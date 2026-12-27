@echo off
REM Start Library Desk backend (API + database + frontend hosting).
REM Usage: run.bat  (then open http://127.0.0.1:5500)
python "%~dp0backend\server.py" %*
