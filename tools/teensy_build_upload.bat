@echo off
rem Double-click to compile and upload SpaceDisplayCode to the Teensy.
rem Log: teensy_build_log.txt in this folder.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0teensy_build_upload.ps1"
timeout /t 8
