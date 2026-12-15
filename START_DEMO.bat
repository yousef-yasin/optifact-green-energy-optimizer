@echo off
rem Starts OPTIFACT on a new disposable database. Options: see scripts\start_demo.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start_demo.ps1" %*
if errorlevel 1 pause
